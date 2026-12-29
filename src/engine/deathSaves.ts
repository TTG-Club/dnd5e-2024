/**
 * Спасброски от смерти (PHB 2024).
 *
 * Персонаж на 0 хитов в начале своего хода бросает к20 против Сл 10: успех или
 * провал копятся до трёх. Три успеха — стабилен, три провала — мёртв. 20 на
 * кости — 1 хит, 1 — два провала. Урон на 0 хитов — провал (крит — два), урон
 * не меньше максимума хитов — смерть.
 *
 * Счётчики живут в `system.deathSaves` персонажа и имеют смысл, только пока
 * хиты на нуле: подъём хитов их сбрасывает, новое падение до нуля начинает
 * серию заново. Сброс — пустые счётчики, а не удалённое поле: `undefined`
 * выпадает при рассылке, и клиент оставил бы старую серию. Существа статблока
 * спасбросков не бросают — у них метка смерти по хитам (`deathState.ts`).
 *
 * @module system/dnd/deathSaves
 */

import type { ActiveEffect } from './activeEffectTypes.js';
import type { AttackRollMode } from './attackUtils.js';
import type { DnDActor, DnDSceneEntity } from './dndEntities.js';

import { z } from 'zod';

import { combineRollMode, D20_SIDES } from './attackUtils.js';
import { DEATH_CONDITION_KEY } from './conditionKeys.js';
import {
  buildConditionActiveEffect,
  resolveEffectConditionKey,
} from './conditionTemplates.js';
import { isDndActor } from './entityGuards.js';
import { resolveEntityCurrentHp, resolveEntityMaxHp } from './hitPoints.js';

/** Сложность спасброска от смерти */
export const DEATH_SAVE_DC = 10;

/** Сколько успехов или провалов решают серию */
export const DEATH_SAVES_TO_RESOLVE = 3;

/** Натуральная кость, которая возвращает 1 хит */
export const DEATH_SAVE_REVIVE_ROLL = D20_SIDES;

/** Натуральная кость, которая считается двумя провалами */
export const DEATH_SAVE_DOUBLE_FAILURE_ROLL = 1;

/** Хиты после 20 на кости */
export const DEATH_SAVE_REVIVED_HP = 1;

/** Провалов у 1 на кости и у критического удара по лежащему */
const DEATH_SAVE_HEAVY_FAILURES = 2;

/** Флаг преимущества на спасброски от смерти («Стойкий») */
export const DEATH_SAVE_ADVANTAGE_FLAG = 'save.advantage.death';

/** Флаг помехи на спасброски от смерти */
export const DEATH_SAVE_DISADVANTAGE_FLAG = 'save.disadvantage.death';

/** Счётчики серии спасбросков от смерти */
export interface DeathSavesState {
  /** Успехи: 0–3 */
  successes: number;
  /** Провалы: 0–3 */
  failures: number;
  /** Три успеха: стабилен, больше не бросает */
  stable?: true;
  /**
   * Отчего погиб. По этому кнопки под уроном узнают, жив ли персонаж без
   * одного из ударов; нет — жив, погиб до появления поля или отмечен руками
   */
  death?: DeathCause;
}

/** Отчего погиб персонаж */
export interface DeathCause {
  /** Провалы без среза тремя: крит при двух провалах — четыре */
  failures: number;
  /** Сколько ударов нанесли урон не меньше максимума хитов: убивает и один */
  massiveHits: number;
}

/** Чем кончился спасбросок или урон на нуле хитов */
export type DeathSaveOutcome =
  'success' | 'failure' | 'stable' | 'dead' | 'revived';

/** Итог спасброска от смерти */
export interface DeathSaveResult {
  /** Счётчики после броска */
  state: DeathSavesState;
  /** Что случилось */
  outcome: DeathSaveOutcome;
}

/** Пустая серия */
export const EMPTY_DEATH_SAVES: DeathSavesState = Object.freeze({
  successes: 0,
  failures: 0,
});

/**
 * Идёт ли серия: есть успехи, провалы или отметка «стабилен».
 *
 * @param state - счётчики из записи
 * @returns `true`, если серию есть что сбрасывать
 */
function hasDeathSaveProgress(state: DeathSavesState | undefined): boolean {
  return Boolean(
    state && (state.successes > 0 || state.failures > 0 || state.stable),
  );
}

/** Счётчик серии из записи: целое 0–3, мусор — ноль */
const DeathSaveCountSchema = z
  .number()
  .finite()
  .catch(0)
  .transform((count) =>
    Math.max(0, Math.min(DEATH_SAVES_TO_RESOLVE, Math.trunc(count))),
  );

/** Серия из записи персонажа: поле приходит из данных мира, как есть */
export const DeathSavesStateSchema = z.object({
  successes: DeathSaveCountSchema,
  failures: DeathSaveCountSchema,
  stable: z.literal(true).optional().catch(undefined),
  death: z
    .object({
      failures: z.number().int().nonnegative(),
      massiveHits: z.number().int().nonnegative(),
    })
    .optional()
    .catch(undefined),
});

/**
 * Счётчики серии персонажа. Вне нуля хитов серии нет.
 *
 * @param actor - персонаж
 * @returns счётчики
 */
export function readDeathSaves(actor: DnDActor): DeathSavesState {
  const parsed = DeathSavesStateSchema.safeParse(actor.system.deathSaves);

  if (!parsed.success || resolveEntityCurrentHp(actor) > 0) {
    return EMPTY_DEATH_SAVES;
  }

  const { successes, failures, stable, death } = parsed.data;

  return {
    successes,
    failures,
    ...(stable ? { stable } : {}),
    // Провалов меньше трёх — жив: причина осталась от прежней записи, правка
    // со старой копии листа меняет только счётчик
    ...(death && failures >= DEATH_SAVES_TO_RESOLVE ? { death } : {}),
  };
}

/** Номер падения из записи персонажа: целое не меньше нуля, мусор — ноль */
const FallNumberSchema = z.number().int().safe().nonnegative().catch(0);

/**
 * Записанный номер падения персонажа до нуля хитов: нечётный — лежит, чётный —
 * на ногах.
 *
 * @param actor - персонаж
 * @returns номер; мусор и нет поля — ноль
 */
function readFallNumber(actor: DnDActor): number {
  return FallNumberSchema.parse(actor.system.deathSaveFall);
}

/**
 * Номер падения, приведённый к хитам: лежащему — нечётный, стоящему — чётный.
 *
 * @param actor - персонаж
 * @returns номер
 */
function resolveFallNumber(actor: DnDActor): number {
  const recorded = readFallNumber(actor);
  const isDown = resolveEntityCurrentHp(actor) <= 0;

  return (recorded % 2 === 1) === isDown ? recorded : recorded + 1;
}

/**
 * К какому падению относится удар: лежащего — к нынешнему, стоящего — к
 * следующему. Между падениями хиты были выше нуля, и серия началась заново:
 * удар прежнего падения новую серию не трогает.
 *
 * @param actor - персонаж
 * @returns номер падения
 */
export function resolveHitFall(actor: DnDActor): number {
  const current = resolveFallNumber(actor);

  return current % 2 === 1 ? current : current + 1;
}

/**
 * Приводит номер падения к хитам. МУТИРУЕТ персонажа.
 *
 * Зовётся на каждой записи персонажа, поэтому видит падение и подъём любым
 * путём: ударом, срабатыванием, окном хитов, отдыхом.
 *
 * @param actor - персонаж
 */
export function syncFallNumber(actor: DnDActor): void {
  const current = resolveFallNumber(actor);

  if (current !== readFallNumber(actor)) {
    actor.system.deathSaveFall = current;
  }
}

/**
 * Лежит ли сущность на нуле хитов (при заданном максимуме).
 *
 * @param entity - сущность
 * @returns `true`, если хиты на нуле
 */
export function isEntityAtZeroHp(entity: DnDSceneEntity): boolean {
  return resolveEntityMaxHp(entity) > 0 && resolveEntityCurrentHp(entity) === 0;
}

/**
 * Опознаёт метку смерти.
 *
 * @param effect - эффект
 * @returns `true` для метки «Мёртв»
 */
function isDeathMark(effect: ActiveEffect): boolean {
  return resolveEffectConditionKey(effect) === DEATH_CONDITION_KEY;
}

/**
 * Мёртв ли персонаж по серии: на нём метка «Мёртв».
 *
 * @param actor - персонаж
 * @returns `true`, если персонаж мёртв
 */
export function isActorDead(actor: DnDActor): boolean {
  return (actor.activeEffects ?? []).some(isDeathMark);
}

/**
 * Бросает ли персонаж спасброски от смерти сейчас: хиты на нуле, не стабилен и
 * не мёртв.
 *
 * @param entity - сущность
 * @returns `true`, если серия идёт
 */
export function needsDeathSaves(entity: DnDSceneEntity): boolean {
  if (!isDndActor(entity)) {
    return false;
  }

  return (
    isEntityAtZeroHp(entity)
    && !readDeathSaves(entity).stable
    && !isActorDead(entity)
  );
}

/**
 * Провалы серии без среза тремя.
 *
 * @param state - серия
 * @returns провалы
 */
function countFailures(state: DeathSavesState): number {
  return state.death?.failures ?? state.failures;
}

/**
 * Сколько ударов серии нанесли урон не меньше максимума хитов.
 *
 * @param state - серия
 * @returns число ударов
 */
function countMassiveHits(state: DeathSavesState): number {
  return state.death?.massiveHits ?? 0;
}

/**
 * Собирает серию по счёту: три провала или урон не меньше максимума — смерть.
 *
 * @param successes - успехи
 * @param failures - провалы без среза тремя
 * @param massiveHits - сколько ударов нанесли урон не меньше максимума
 * @returns серия
 */
function buildDeathSavesState(
  successes: number,
  failures: number,
  massiveHits = 0,
): DeathSavesState {
  return massiveHits > 0 || failures >= DEATH_SAVES_TO_RESOLVE
    ? {
        successes,
        failures: DEATH_SAVES_TO_RESOLVE,
        death: { failures, massiveHits },
      }
    : { successes, failures };
}

/**
 * Совпадают ли две серии спасбросков от смерти.
 *
 * @param left - серия
 * @param right - серия
 * @returns `true`, если счётчики, отметка «стабилен» и причина смерти равны
 */
export function isSameDeathSaves(
  left: DeathSavesState,
  right: DeathSavesState,
): boolean {
  return (
    left.successes === right.successes
    && left.failures === right.failures
    && Boolean(left.stable) === Boolean(right.stable)
    && left.death?.failures === right.death?.failures
    && countMassiveHits(left) === countMassiveHits(right)
  );
}

/**
 * Серия без одного удара. Серия с удара не менялась — прежняя целиком;
 * менялась (бросили спасбросок, ударили ещё) — уходит только вклад этого
 * удара: его провалы и смерть от его урона.
 *
 * @param current - серия сейчас
 * @param before - серия до удара
 * @param after - серия после удара
 * @returns серия, какой она была бы без удара
 */
export function withoutHitInSeries(
  current: DeathSavesState,
  before: DeathSavesState,
  after: DeathSavesState,
): DeathSavesState {
  if (isSameDeathSaves(current, after)) {
    return { ...before };
  }

  // У стабильного удар начинал серию заново, и все провалы новой серии — его
  const added = before.stable
    ? countFailures(after)
    : Math.max(0, countFailures(after) - countFailures(before));

  // Урон не меньше максимума мог нанести и другой удар — тогда смерть остаётся
  const massiveHits = Math.max(
    0,
    countMassiveHits(current)
      - Math.max(0, countMassiveHits(after) - countMassiveHits(before)),
  );

  const failures = Math.max(0, countFailures(current) - added);

  return current.stable
    ? { ...current, failures }
    : buildDeathSavesState(current.successes, failures, massiveHits);
}

/**
 * Серия с ударом по лежащему, каким бы он ни был по счёту: в отличие от
 * {@link settleDeathSaveDamage}, считает и у погибшего — его могли убить
 * другие удары.
 *
 * @param state - серия без удара
 * @param damage - удар
 * @param maxHp - максимум хитов
 * @returns серия с ударом
 */
export function withHitInSeries(
  state: DeathSavesState,
  damage: DeathSaveDamage,
  maxHp: number,
): DeathSavesState {
  const next = resolveDeathSaveDamage(state, damage, maxHp).state;

  // Обычный удар не отменяет смерти от прежнего урона не меньше максимума
  return countMassiveHits(state) > countMassiveHits(next)
    ? buildDeathSavesState(
        next.successes,
        countFailures(next),
        countMassiveHits(state),
      )
    : next;
}

/**
 * Итог серии после прибавки успехов или провалов.
 *
 * @param state - счётчики до
 * @param successes - прибавка успехов
 * @param failures - прибавка провалов
 * @returns итог
 */
function advanceDeathSaves(
  state: DeathSavesState,
  successes: number,
  failures: number,
): DeathSaveResult {
  const next = buildDeathSavesState(
    Math.min(DEATH_SAVES_TO_RESOLVE, state.successes + successes),
    state.failures + failures,
  );

  if (next.death) {
    return { state: next, outcome: 'dead' };
  }

  if (next.successes >= DEATH_SAVES_TO_RESOLVE) {
    return { state: { ...next, stable: true }, outcome: 'stable' };
  }

  return { state: next, outcome: successes > 0 ? 'success' : 'failure' };
}

/**
 * Итог спасброска от смерти.
 *
 * @param state - счётчики до броска
 * @param natural - натуральная кость
 * @param total - итог с прибавками
 * @returns итог
 */
export function resolveDeathSave(
  state: DeathSavesState,
  natural: number,
  total: number,
): DeathSaveResult {
  if (natural >= DEATH_SAVE_REVIVE_ROLL) {
    return { state: EMPTY_DEATH_SAVES, outcome: 'revived' };
  }

  if (natural <= DEATH_SAVE_DOUBLE_FAILURE_ROLL) {
    return advanceDeathSaves(state, 0, DEATH_SAVE_HEAVY_FAILURES);
  }

  return total >= DEATH_SAVE_DC
    ? advanceDeathSaves(state, 1, 0)
    : advanceDeathSaves(state, 0, 1);
}

/** Удар по персонажу, лежащему на нуле хитов */
export interface DeathSaveDamage {
  /** Урон удара */
  amount: number;
  /** Урон до среза хитами — если известен, считается он */
  dealt?: number;
  /** Хиты прямо перед этим уроном; нет — считаются по предыдущим ударам */
  hpBefore?: number;
  /** Критический удар — два провала */
  critical: boolean;
}

/**
 * Итог урона по персонажу на нуле хитов: провал (крит — два), урон не меньше
 * максимума хитов — смерть.
 *
 * @param state - счётчики до урона
 * @param damage - удар
 * @param maxHp - максимум хитов
 * @returns итог
 */
export function resolveDeathSaveDamage(
  state: DeathSavesState,
  damage: DeathSaveDamage,
  maxHp: number,
): DeathSaveResult {
  if (damage.amount >= maxHp) {
    return {
      state: {
        ...state,
        ...buildDeathSavesState(
          state.successes,
          countFailures(state),
          countMassiveHits(state) + 1,
        ),
      },
      outcome: 'dead',
    };
  }

  // Стабильный от урона теряет стабильность и начинает серию заново
  const base = state.stable
    ? EMPTY_DEATH_SAVES
    : { successes: state.successes, failures: countFailures(state) };

  return advanceDeathSaves(
    base,
    0,
    damage.critical ? DEATH_SAVE_HEAVY_FAILURES : 1,
  );
}

/**
 * Эффекты персонажа с меткой смерти или без неё.
 *
 * @param effects - эффекты персонажа
 * @param dead - мёртв ли
 * @returns новые эффекты
 */
export function withActorDeathMark(
  effects: readonly ActiveEffect[],
  dead: boolean,
): ActiveEffect[] {
  const living = effects.filter((effect) => !isDeathMark(effect));

  if (!dead) {
    return living;
  }

  const deathMark = buildConditionActiveEffect(DEATH_CONDITION_KEY);

  return deathMark ? [...living, deathMark] : living;
}

/** Поля персонажа, которые меняет итог серии */
export interface DeathSavePatch {
  /** Данные системы: серия и хиты */
  system: DnDActor['system'];
  /** Эффекты: метка смерти */
  activeEffects: ActiveEffect[];
}

/**
 * Поля персонажа после итога серии: счётчики, 1 хит у поднявшегося, метка
 * смерти у погибшего. Персонажа не меняет.
 *
 * @param actor - персонаж
 * @param result - итог спасброска или урона
 * @returns новые поля
 */
export function buildDeathSavePatch(
  actor: DnDActor,
  result: DeathSaveResult,
): DeathSavePatch {
  const effects = actor.activeEffects ?? [];

  if (result.outcome === 'revived') {
    return {
      system: {
        ...actor.system,
        deathSaves: { ...EMPTY_DEATH_SAVES },
        hitPoints: {
          ...actor.system.hitPoints,
          current: DEATH_SAVE_REVIVED_HP,
        },
      },
      activeEffects: effects,
    };
  }

  return {
    system: { ...actor.system, deathSaves: result.state },
    activeEffects:
      result.outcome === 'dead' ? withActorDeathMark(effects, true) : effects,
  };
}

/**
 * Записывает итог серии в персонажа. МУТИРУЕТ персонажа — так серверные правила
 * пишут в сущность, которую отдало ядро.
 *
 * @param actor - персонаж
 * @param result - итог спасброска или урона
 */
export function applyDeathSaveResult(
  actor: DnDActor,
  result: DeathSaveResult,
): void {
  const patch = buildDeathSavePatch(actor, result);

  actor.system = patch.system;
  actor.activeEffects = patch.activeEffects;
}

/**
 * Снимает состояние смерти у персонажа с хитами выше нуля: закрывает серию
 * спасбросков от смерти и убирает метку «Мёртв». МУТИРУЕТ персонажа — только
 * перезаписью `system.deathSaves` и `activeEffects`, поэтому годится и для
 * копии с новым `system`.
 *
 * Хиты поднимают не только боем: окно хитов листа, отдых, правка листа, кнопки
 * у фишки пишут персонажа мимо боевого снимка. Без этого серия оставалась в
 * записи и всплывала прежним счётом, а метка смерти переживала подъём — и
 * при следующем падении до нуля персонаж сразу считался выбывшим.
 *
 * @param entity - сущность
 * @returns `true`, если серия или метка были и сняты
 */
export function clearDeathStateAboveZeroHp(entity: DnDSceneEntity): boolean {
  if (!isDndActor(entity) || resolveEntityCurrentHp(entity) <= 0) {
    return false;
  }

  const hadSeries = hasDeathSaveProgress(entity.system.deathSaves);
  const wasDead = isActorDead(entity);

  if (hadSeries) {
    entity.system.deathSaves = { ...EMPTY_DEATH_SAVES };
  }

  if (wasDead) {
    entity.activeEffects = withActorDeathMark(
      entity.activeEffects ?? [],
      false,
    );
  }

  return hadSeries || wasDead;
}

/**
 * Приводит серию к хитам после их изменения. МУТИРУЕТ персонажа.
 *
 * - хиты выше нуля — серии нет, метка смерти снимается (персонажа подняли);
 * - хиты только что упали до нуля — серия начинается заново.
 *
 * @param entity - сущность после изменения
 * @param hpBefore - хиты до изменения
 * @returns `true`, если персонаж изменился
 */
export function syncDeathSavesWithHp(
  entity: DnDSceneEntity,
  hpBefore: number,
): boolean {
  if (!isDndActor(entity)) {
    return false;
  }

  if (resolveEntityCurrentHp(entity) > 0) {
    return clearDeathStateAboveZeroHp(entity);
  }

  if (hpBefore > 0 && hasDeathSaveProgress(entity.system.deathSaves)) {
    entity.system.deathSaves = { ...EMPTY_DEATH_SAVES };

    return true;
  }

  return false;
}

/**
 * Урон по персонажу: провалы спасбросков от смерти у лежащего на нуле и смерть
 * от урона не меньше максимума. МУТИРУЕТ персонажа.
 *
 * @param entity - сущность с уже записанным уроном
 * @param hpBefore - хиты до урона
 * @param hits - удары
 * @returns итог последнего удара, если серия изменилась
 */
export function settleDeathSaveDamage(
  entity: DnDSceneEntity,
  hpBefore: number,
  hits: readonly DeathSaveDamage[],
): DeathSaveResult | null {
  if (!isDndActor(entity) || resolveEntityCurrentHp(entity) > 0) {
    return null;
  }

  const maxHp = resolveEntityMaxHp(entity);

  if (maxHp <= 0 || isActorDead(entity)) {
    return null;
  }

  let hpLeft = hpBefore;
  let result: DeathSaveResult | null = null;

  for (const hit of hits) {
    const amount = hit.dealt ?? hit.amount;

    if (amount <= 0) {
      continue;
    }

    const state = result?.state ?? readDeathSaves(entity);
    const hpAtHit = hit.hpBefore ?? hpLeft;

    // Удар, опустивший хиты до нуля, серию не двигает; убивает только остаток
    // урона не меньше максимума
    const overflow = hpAtHit > 0 ? amount - hpAtHit : amount;

    hpLeft = Math.max(0, hpAtHit - amount);

    if (hpAtHit > 0 && overflow < maxHp) {
      continue;
    }

    result = resolveDeathSaveDamage(
      state,
      { amount: overflow, critical: hit.critical },
      maxHp,
    );

    if (result.outcome === 'dead') {
      break;
    }
  }

  if (result) {
    applyDeathSaveResult(entity, result);
  }

  return result;
}

/**
 * Режим спасброска от смерти по флагам.
 *
 * @param flags - флаги персонажа
 * @returns режим броска
 */
export function resolveDeathSaveRollMode(
  flags: ReadonlySet<string>,
): AttackRollMode {
  return combineRollMode(
    flags.has(DEATH_SAVE_ADVANTAGE_FLAG),
    flags.has(DEATH_SAVE_DISADVANTAGE_FLAG),
  );
}

/** Итоги серии в чате */
export const DEATH_SAVE_OUTCOME_LABELS: Record<DeathSaveOutcome, string> = {
  success: 'успех',
  failure: 'провал',
  stable: 'три успеха — стабилен',
  dead: 'погибает',
  revived: `${DEATH_SAVE_REVIVE_ROLL} на кости — приходит в себя с ${DEATH_SAVE_REVIVED_HP} хитом`,
};

/** Откуда итог серии: бросок спасброска или урон по лежащему */
export type DeathSaveSource = 'roll' | 'damage';

/** Части строки чата о серии */
const DEATH_SAVE_SUMMARY_LABELS = {
  prefix: ': спасбросок от смерти — ',
  damagePrefix: ': урон на 0 хитов — ',
  successes: ' (успехи ',
  failures: ', провалы ',
  close: ')',
  /** Серия после отмены или смены режима урона */
  shiftedPrefix: ': спасброски от смерти теперь — ',
  countersPrefix: 'успехи ',
  stable: 'стабилен',
  closed: ': хиты выше нуля — спасброски от смерти сброшены',
} as const;

/**
 * Счёт серии: «0/3, провалы 1/3» — подпись успехов ставит вызывающий.
 *
 * @param state - серия
 * @returns счёт
 */
function formatDeathSaveCounters(state: DeathSavesState): string {
  return `${state.successes}/${DEATH_SAVES_TO_RESOLVE}${DEATH_SAVE_SUMMARY_LABELS.failures}${state.failures}/${DEATH_SAVES_TO_RESOLVE}`;
}

/**
 * Что стало с серией после отмены урона или смены его режима. Прежнюю строку
 * («урон на 0 хитов — провал») написал сервер отдельным сообщением, и заменить
 * её нечем: новое состояние называет сама карточка урона.
 *
 * @param name - имя персонажа для общего текста
 * @param state - серия; `null` — хиты выше нуля, серия закрыта
 * @returns строка
 */
export function formatShiftedDeathSaves(
  name: string,
  state: DeathSavesState | null,
): string {
  const labels = DEATH_SAVE_SUMMARY_LABELS;

  if (!state) {
    return `${name}${labels.closed}`;
  }

  if (state.failures >= DEATH_SAVES_TO_RESOLVE) {
    return `${name}: ${DEATH_SAVE_OUTCOME_LABELS.dead}`;
  }

  return `${name}${labels.shiftedPrefix}${
    state.stable
      ? labels.stable
      : `${labels.countersPrefix}${formatDeathSaveCounters(state)}`
  }`;
}

/**
 * Строка чата об итоге серии.
 *
 * @param name - имя персонажа
 * @param result - итог
 * @param source - бросок или урон
 * @returns строка
 */
export function formatDeathSaveSummary(
  name: string,
  result: DeathSaveResult,
  source: DeathSaveSource,
): string {
  const prefix =
    source === 'damage'
      ? DEATH_SAVE_SUMMARY_LABELS.damagePrefix
      : DEATH_SAVE_SUMMARY_LABELS.prefix;

  const counters =
    result.outcome === 'success' || result.outcome === 'failure'
      ? `${DEATH_SAVE_SUMMARY_LABELS.successes}${formatDeathSaveCounters(result.state)}${DEATH_SAVE_SUMMARY_LABELS.close}`
      : '';

  return `${name}${prefix}${DEATH_SAVE_OUTCOME_LABELS[result.outcome]}${counters}`;
}
