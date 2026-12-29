/**
 * Включённый вид перемещения фишки в согласии с эффектами сущности.
 *
 * Какой вид включён — знает только ядро (`Token.activeMovementModeId`,
 * VTTG 0.9.780): сущность состояния «в полёте» не хранит, у неё бывает
 * несколько фишек. Правила лишь просят ядро сменить вид
 * (`SystemTriggerContext.setTokenMovementMode`):
 * - «Левитация» (флаг `movement.levitate`) поднимает цель сама — вид
 *   включается, как только флаг появился;
 * - вид, которого у сущности больше нет (кончился «Полёт», сняли
 *   левитацию), выключается — фишку без опоры ядро уронит;
 * - на стене, стремянке или канате (постройка ядра «Подъём») фишка лезет:
 *   «Лазание» включается, как только она оторвалась от опоры, и выключается,
 *   когда сошла, — путь по стене меряется Скоростью лазания.
 *
 * Взлёт по Скорости полёта — выбор самого летуна (кнопка полки), эффект
 * «Полёт» только даёт Скорость. Смену вида ядро даёт только серверному
 * контексту правил; без неё сверка молчит.
 *
 * @module system/dnd/movementModeSync
 */

import type {
  SceneVerticalModel,
  SystemTokenMovement,
  SystemTriggerContext,
  Token,
} from '@vtt/shared';

import type { DnDSceneEntity } from './dndEntities.js';

import {
  getTokenHeightAboveSupport,
  isTokenOnClimb,
  resolveTokenScale,
  VERTICAL_EPSILON,
} from '@vtt/shared';

import { resolveActorStats } from './effectPipeline.js';
import {
  buildVerticalMovementModes,
  BURROW_MOVEMENT_MODE_ID,
  CLIMB_MOVEMENT_MODE_ID,
  FLY_MOVEMENT_MODE_ID,
  LEVITATE_MOVEMENT_MODE_ID,
  resolveMovementModesState,
  SWIM_MOVEMENT_MODE_ID,
} from './movementModes.js';
import { buildLevelModel } from './sceneLevels.js';

/** Виды системы, которые включаются состоянием фишки */
const PERSISTENT_MODE_IDS: ReadonlySet<string> = new Set([
  FLY_MOVEMENT_MODE_ID,
  LEVITATE_MOVEMENT_MODE_ID,
  SWIM_MOVEMENT_MODE_ID,
  CLIMB_MOVEMENT_MODE_ID,
  BURROW_MOVEMENT_MODE_ID,
]);

/**
 * Какой вид должен быть включён у фишки по эффектам: левитация включается
 * сама, пропавший вид выключается, остальное остаётся как выбрал игрок.
 *
 * @param entity - сущность
 * @param activeModeId - включённый вид фишки
 * @returns новый вид (`null` — по умолчанию) либо `undefined` — не менять
 */
export function resolveMovementModeChange(
  entity: DnDSceneEntity,
  activeModeId: string | undefined,
): string | null | undefined {
  const state = resolveMovementModesState(entity, resolveActorStats(entity));

  if (state.levitating) {
    return activeModeId === LEVITATE_MOVEMENT_MODE_ID
      ? undefined
      : LEVITATE_MOVEMENT_MODE_ID;
  }

  if (!activeModeId || !PERSISTENT_MODE_IDS.has(activeModeId)) {
    return undefined;
  }

  const offered = buildVerticalMovementModes(state).some(
    (mode) => mode.id === activeModeId,
  );

  return offered ? undefined : null;
}

/**
 * Приводит включённый вид фишки сущности в согласие с её эффектами.
 * Вызывается после каждого срабатывания правил, которое могло наложить или
 * снять эффект; повторный вызов безвреден.
 *
 * @param entity - сущность
 * @param context - контекст правил; без смены вида (клиент) сверка молчит
 */
export function reconcileMovementMode(
  entity: DnDSceneEntity,
  context: SystemTriggerContext | undefined,
): void {
  // Смену вида даёт только серверный контекст правил: клиентский её не несёт
  if (!context?.setTokenMovementMode) {
    return;
  }

  const token = context.getSceneSurroundings?.(entity)?.token;

  if (!token) {
    return;
  }

  const change = resolveMovementModeChange(entity, token.activeMovementModeId);

  if (change !== undefined) {
    context.setTokenMovementMode(token.id, change);
  }
}

/**
 * Висит ли фишка на «Подъёме»: её держит стена, стремянка или канат, а не
 * пол. У подножия и наверху она стоит на опоре — это ходьба, а не лазание.
 *
 * @param model - модель вертикали сцены
 * @param token - фишка
 * @param scale - масштаб фишки с учётом сущности
 * @returns true, если фишка лезет
 */
function isTokenClimbing(
  model: SceneVerticalModel,
  token: Token,
  scale: number,
): boolean {
  return (
    isTokenOnClimb(model, token, scale)
    && getTokenHeightAboveSupport(model, token, scale) > VERTICAL_EPSILON
  );
}

/**
 * Включает фишке «Лазание», пока она висит на «Подъёме», и выключает, когда
 * сошла с него. Зовётся после каждого перемещения фишки, в том числе по одной
 * высоте.
 *
 * Полёт, левитацию и другой вид, включённый у фишки, не трогает: летун рядом
 * со стеной летит, а не лезет. Выключает только на сходе со стены: «Лазание»,
 * включённое вне её, — не дело этой сверки.
 *
 * @param entity - сущность фишки
 * @param movement - перемещение: фишка до и после
 * @param context - контекст правил; без смены вида (клиент) сверка молчит
 */
export function reconcileClimbingMode(
  entity: DnDSceneEntity,
  movement: Pick<SystemTokenMovement, 'from' | 'to' | 'gridSettings'>,
  context: SystemTriggerContext | undefined,
): void {
  const { from, to, gridSettings } = movement;
  const activeModeId = to.activeMovementModeId;

  if (
    !context?.setTokenMovementMode
    || (activeModeId && activeModeId !== CLIMB_MOVEMENT_MODE_ID)
  ) {
    return;
  }

  const surroundings = context.getSceneSurroundings?.(entity);

  // Без построек лезть не по чему — модель вертикали на обычный ход не строим
  if (!surroundings?.structures?.length) {
    return;
  }

  // У сущности бывают фишки на нескольких сценах, и «сцена вокруг» — не
  // всегда сцена хода; сетка у ядра — один объект на сцену, по ней и узнаём
  if (gridSettings && gridSettings !== surroundings.gridSettings) {
    return;
  }

  const model = buildLevelModel({
    gridSettings: surroundings.gridSettings,
    floors: surroundings.floors,
    structures: surroundings.structures,
    customAreas: surroundings.areas,
  });

  const scale = resolveTokenScale(to, entity);

  if (isTokenClimbing(model, to, scale)) {
    if (!activeModeId) {
      context.setTokenMovementMode(to.id, CLIMB_MOVEMENT_MODE_ID);
    }

    return;
  }

  if (activeModeId && isTokenClimbing(model, from, scale)) {
    context.setTokenMovementMode(to.id, null);
  }
}
