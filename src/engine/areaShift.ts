/**
 * Сдвиг зоны заклинания по правилам: «Облако смерти» уходит на 10 футов от
 * заклинателя в начале его хода, «Тьма» на предмете в руке идёт за носителем,
 * «Лунный луч» заклинатель действием переносит в точку на карте.
 *
 * Считает смещение система — здесь, по вершинам зоны, фишке получателя или
 * выбранной точке и сетке сцены; переносит вершины ядро
 * (`SystemTriggerContext.moveArea`, VTTG 0.9.533+). Форма зоны не меняется.
 * Границы сцены и препятствия не учитываются — как и у толчка фишки
 * ({@link module:system/dnd/forcedMovement}).
 *
 * Вход тех, на кого зона наехала, ядро после сдвига не проигрывает: оно
 * сверяет только эффекты «пока внутри». Для переноса в выбранную точку его
 * считает система ({@link module:system/dnd/areaShiftEntrants}).
 *
 * @module system/dnd/areaShift
 */

import type { CustomArea, GridSettings, Token } from '@vtt/shared';

import type { EffectTriggerMoveAreaAction } from './effectTriggerTypes.js';
import type { SceneOffset, ScenePosition } from './forcedMovement.js';

import { resolveGridPixelsPerUnit } from '@vtt/shared';

import {
  isWithinSceneLimit,
  toRulesFeet,
  toSceneFeetLimit,
} from './attackUtils.js';
import {
  DEFAULT_TRIGGER_MOVE_DISTANCE,
  POINT_AREA_SHIFT_KINDS,
} from './effectTriggerTypes.js';
import {
  resolveGridLengthMeasure,
  resolveTokenAnchor,
  shiftAlongLine,
} from './forcedMovement.js';

/** Смещение зоны в координатах сцены, px */
export type AreaShiftOffset = SceneOffset;

/** Что известно для сдвига зоны */
export interface AreaShiftScene {
  /** Фишка получателя: от неё и к ней сдвигается зона */
  recipient?: Token;
  /** Смещение фишки носителя за это перемещение — у события пути */
  movementOffset?: AreaShiftOffset;
  /** Точка, которую выбрал нажавший кнопку «При действии» */
  point?: ScenePosition;
  /** Сетка сцены */
  gridSettings: GridSettings;
}

/**
 * Середина зоны: среднее вершин. Зоны заклинаний — выпуклые фигуры шаблона
 * (круг, конус, луч), и для них среднее вершин лежит внутри.
 *
 * @param area - зона
 * @returns середина либо `null`, если вершин нет
 */
export function resolveAreaCenter(area: CustomArea): ScenePosition | null {
  if (area.points.length === 0) {
    return null;
  }

  const sum = area.points.reduce(
    (total, point) => ({ x: total.x + point.x, y: total.y + point.y }),
    { x: 0, y: 0 },
  );

  return { x: sum.x / area.points.length, y: sum.y / area.points.length };
}

/**
 * Зона, которую оставил каст. Каст связывает зону с эффектом на заклинателе:
 * у зоны `source.castId`, у эффекта — `castId`.
 *
 * @param areas - зоны сцены
 * @param castId - каст эффекта; нет — эффект не от каста, и зоны у него нет
 * @returns зона каста либо `undefined`
 */
export function findCastArea(
  areas: readonly CustomArea[] | undefined,
  castId: string | undefined,
): CustomArea | undefined {
  return castId === undefined
    ? undefined
    : areas?.find((area) => area.source?.castId === castId);
}

/**
 * Габарит зоны в футах правил: от середины до самой дальней вершины. Им
 * меряется круг, которым человек показывает новое место зоны.
 *
 * @param area - зона
 * @param gridSettings - сетка сцены
 * @returns радиус в футах; `0` — вершин нет
 */
export function resolveAreaRadiusFeet(
  area: CustomArea,
  gridSettings: GridSettings,
): number {
  const center = resolveAreaCenter(area);
  const perUnit = resolveGridPixelsPerUnit(gridSettings);

  if (!center || perUnit <= 0) {
    return 0;
  }

  const radius = Math.max(
    ...area.points.map((point) =>
      Math.hypot(point.x - center.x, point.y - center.y),
    ),
  );

  return Math.round(toRulesFeet(radius / perUnit, gridSettings));
}

/**
 * Насколько далеко сдвигает действие, в единицах сцены: футы действия
 * переводятся тем же пересчётом, что у толчка фишки.
 *
 * @param action - действие «Сдвинуть зону»
 * @param gridSettings - сетка сцены
 * @returns расстояние в единицах сцены
 */
function resolveShiftDistance(
  action: EffectTriggerMoveAreaAction,
  gridSettings: GridSettings,
): number {
  return toSceneFeetLimit(
    action.distance ?? DEFAULT_TRIGGER_MOVE_DISTANCE,
    gridSettings,
  );
}

/**
 * На сколько сдвинуть зону.
 *
 * «Идёт за носителем» повторяет смещение его фишки. «От получателя» и «к
 * получателю» идут по прямой между серединой зоны и центром фишки получателя;
 * «к получателю» не проходит дальше его фишки. «В выбранную точку» ведёт
 * середину зоны к точке: ближе предела — ровно в неё, дальше — на предел в её
 * сторону. Предел меряется счётом сетки, как толчок фишки: 60 футов наискось —
 * те же 12 клеток, что и по прямой. Направления нет (середина зоны уже там) или
 * нет данных — зона стоит.
 *
 * @param action - действие «Сдвинуть зону»
 * @param area - зона
 * @param scene - фишка получателя, смещение носителя, выбранная точка и сетка
 * @returns смещение либо `null`, если сдвигать некуда
 */
export function resolveAreaShift(
  action: EffectTriggerMoveAreaAction,
  area: CustomArea,
  scene: AreaShiftScene,
): AreaShiftOffset | null {
  if (action.kind === 'follow') {
    const offset = scene.movementOffset;

    return offset && (offset.dx !== 0 || offset.dy !== 0) ? offset : null;
  }

  const perUnit = resolveGridPixelsPerUnit(scene.gridSettings);
  const distance = resolveShiftDistance(action, scene.gridSettings);
  const center = resolveAreaCenter(area);
  const isTowardPoint = POINT_AREA_SHIFT_KINDS.includes(action.kind);

  const recipientAnchor =
    scene.recipient && resolveTokenAnchor(scene.recipient, scene.gridSettings);

  const anchor = isTowardPoint ? scene.point : recipientAnchor;

  if (!anchor || !center || perUnit <= 0 || distance <= 0) {
    return null;
  }

  // «К получателю» и «в точку» останавливаются на месте, а не проходят мимо
  return shiftAlongLine(
    center,
    anchor,
    distance * perUnit,
    isTowardPoint || action.kind === 'toward',
    isTowardPoint ? resolveGridLengthMeasure(scene.gridSettings) : undefined,
  );
}

/**
 * Дальше ли выбранная точка, чем зона может уйти за одно перемещение. Тогда
 * зона встаёт не в точку, а на предел в её сторону, и человеку об этом говорят.
 *
 * @param action - действие «Сдвинуть зону»
 * @param area - зона
 * @param point - выбранная точка
 * @param gridSettings - сетка сцены
 * @returns `true`, если точка за пределом
 */
export function isAreaPointOutOfReach(
  action: EffectTriggerMoveAreaAction,
  area: CustomArea,
  point: ScenePosition,
  gridSettings: GridSettings,
): boolean {
  const center = resolveAreaCenter(area);
  const perUnit = resolveGridPixelsPerUnit(gridSettings);

  if (!center || perUnit <= 0) {
    return false;
  }

  const measure = resolveGridLengthMeasure(gridSettings);

  return !isWithinSceneLimit(
    measure(point.x - center.x, point.y - center.y) / perUnit,
    resolveShiftDistance(action, gridSettings),
  );
}
