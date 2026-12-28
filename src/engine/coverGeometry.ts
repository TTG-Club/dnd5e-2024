/**
 * Степень укрытия по лучам сцены — правило сетки из DMG 2024 («Cover», раздел
 * о миниатюрах).
 *
 * Правило: берут угол места атакующего (или точку начала области) и ведут
 * линии ко всем углам ОДНОЙ клетки цели. Закрыты одна-две линии — укрытие
 * наполовину; три-четыре, но атака всё же достаёт цель, — на три четверти.
 * Угол и клетку крупной цели выбирает атакующий, поэтому берётся худшее для
 * цели сочетание. Не достаёт ни одна линия — укрытие полное.
 *
 * **Высота.** В книге линии плоские, а у стен сцены есть высота, поэтому линия
 * ведётся к двум отметкам тела: к середине (закрыта — спрятана хотя бы
 * половина тела) и к трём четвертям роста (закрыта — спрятано не меньше трёх
 * четвертей). Число закрытых линий к середине решает «наполовину», к трём
 * четвертям роста — «на три четверти». Стена в 3 фута перед средним существом
 * даёт половину, в 4 фута — три четверти, сплошная считается ровно по книге.
 *
 * Откуда выходит линия по высоте: из глаз над СЕРЕДИНОЙ места атакующего
 * (0,9 роста), и у края места она уже немного снизилась. Поэтому через
 * низкую стенку, к которой стрелок стоит вплотную, он стреляет поверх — цель
 * вдали укрытия не получает; а тот, кто прижался к стенке с другой стороны,
 * укрыт и от стрелка, и от соседа через стенку.
 *
 * **Существа** на линии — тоже преграда, но дают не больше половины: по
 * таблице укрытия три четверти даёт только предмет. Укрытия не складываются.
 *
 * Углы утоплены внутрь места на долю клетки (`TOKEN_SPACE_EDGE_INSET_RATIO`
 * ядра): стена по самой линии сетки иначе то задевала бы угол, то нет. Число
 * общее с линией взгляда — «вижу» и «укрыт» считаются от одних углов.
 *
 * На гексах фишка сцены остаётся квадратной, и правило то же, что на клетках.
 *
 * @module system/dnd/coverGeometry
 */

import type {
  CustomArea,
  FloorPlanPoint,
  PreparedSight3d,
  ScenePoint3d,
  VerticalRange,
} from '@vtt/shared';

import type { CoverDegree } from './cover.js';
import type {
  LevelDistance,
  LevelSceneInput,
  LevelTokenSubject,
  PlanFootprint,
} from './sceneLevels.js';

import {
  getMovementRestriction,
  hasLineOfSight3d,
  isOpenThroughFloors,
  isOpenWall,
  normalizeFloorId,
  resolveGridCellSize,
  TOKEN_SPACE_EDGE_INSET_RATIO,
} from '@vtt/shared';

import { COVER_DEGREES } from './cover.js';
import {
  buildLevelSight,
  isLevelPathOpen,
  measureLevelDistance,
  resolveFootprint,
  resolveLevelTokenRange,
} from './sceneLevels.js';

/** Доля роста, на которой глаза атакующего */
const EYE_HEIGHT_RATIO = 0.9;

/** Доля роста цели, закрытая вместе со своей линией, — «половина тела» */
const HALF_BODY_RATIO = 0.5;

/** Доля роста цели, закрытая вместе со своей линией, — «три четверти тела» */
const THREE_QUARTERS_BODY_RATIO = 0.75;

/** Со скольких закрытых линий укрытие наполовину */
const HALF_COVER_LINES = 1;

/** Со скольких закрытых линий укрытие на три четверти */
const THREE_QUARTERS_COVER_LINES = 3;

/** Меньше этого доля луча вдоль оси считается нулевой: луч оси параллелен */
const RAY_PARALLEL_EPSILON = 1e-9;

/** Откуда исходит атака или эффект: фишка либо точка начала области */
export type CoverOrigin =
  | { kind: 'token'; subject: LevelTokenSubject }
  | { kind: 'point'; point: ScenePoint3d; floorId?: string };

/** Сцена, готовая к расчёту укрытия */
export interface CoverScene {
  /** Стены и этажи для лучей ({@link buildCoverSight}) */
  sight: PreparedSight3d;
  /** Существа, которые могут закрыть цель; атакующего и цели здесь нет */
  creatures: readonly LevelTokenSubject[];
}

/** Линия одного угла: из какой точки, на каком этаже, где её середина места */
interface OriginCorner {
  /** Точка на плане */
  plan: FloorPlanPoint;
  /** Высота линии у угла для цели на расстоянии `planDistance` пикселей */
  heightTowards: (planDistance: number) => number;
}

/** Существо-преграда: коробка на плане и отрезок по высоте */
interface CreatureBox {
  footprint: PlanFootprint;
  range: VerticalRange;
}

/** Цель: клетки её места и две отметки тела */
interface CoverTarget {
  cells: FloorPlanPoint[][];
  halfZ: number;
  threeQuartersZ: number;
  floorId: string;
}

/**
 * Сцена для удара и снаряда: закрытое окно — сплошное. Взгляд стекло
 * пропускает, а пройти сквозь него нельзя — по правилам это полное укрытие.
 * Окно, которому мастер разрешил движение (бойница без стекла), остаётся
 * проёмом. Невидимые стены «только движение» (край обрыва) преградой не
 * становятся: снаряд над обрывом летит.
 *
 * Меняется копия данных: стены сцены принадлежат ядру.
 *
 * @param scene - сетка, этажи, постройки, стены и области сцены
 * @returns та же сцена с закрытыми окнами-преградами
 */
function withSolidWindows(scene: LevelSceneInput): LevelSceneInput {
  if (!scene.drawings?.some((drawing) => drawing.type === 'window')) {
    return scene;
  }

  return {
    ...scene,
    drawings: scene.drawings.map((drawing) =>
      drawing.type === 'window'
      && !isOpenWall(drawing)
      && getMovementRestriction(drawing) !== 'none'
        ? { ...drawing, vision: 'normal' }
        : drawing,
    ),
  };
}

/**
 * Готовит луч по сцене с её туманом: стены, закрытые окна и области,
 * закрывающие обзор. Нужен там, где цель надо видеть.
 *
 * @param scene - сетка, этажи, постройки, стены и области сцены
 * @returns подготовленная сцена
 */
export function buildStrikeSight(scene: LevelSceneInput): PreparedSight3d {
  return buildLevelSight(withSolidWindows(scene));
}

/**
 * Сцена, в которой области «закрывает обзор» (туман, тьма) лучу не мешают: они
 * прячут цель, но не прикрывают её.
 *
 * @param scene - сетка, этажи, постройки, стены и области сцены
 * @param isIgnored - какие из них не мешают; нет — все
 * @returns та же сцена без этих областей на пути взгляда
 */
export function withoutObscuringAreas(
  scene: LevelSceneInput,
  isIgnored: (area: CustomArea) => boolean = () => true,
): LevelSceneInput {
  return {
    ...scene,
    customAreas: scene.customAreas?.map((area) =>
      area.blocksVision && isIgnored(area)
        ? { ...area, blocksVision: false }
        : area,
    ),
  };
}

/**
 * Закрывает ли область обзор тьмой: её, в отличие от тумана, истинное зрение
 * видит насквозь. Прежние области и ядро до VTTG 1.0.221 вида не называют —
 * они непрозрачны.
 *
 * @param area - область сцены
 * @returns `true` для тьмы
 */
export function isDarknessArea(
  area: Pick<CustomArea, 'blocksVision' | 'visionCover'>,
): boolean {
  return area.blocksVision && area.visionCover === 'darkness';
}

/**
 * Готовит лучи укрытия: стены и закрытые окна, а туман и тьма не в счёт
 * ({@link withoutObscuringAreas}).
 *
 * @param scene - сетка, этажи, постройки, стены и области сцены
 * @returns подготовленная сцена
 */
export function buildCoverSight(scene: LevelSceneInput): PreparedSight3d {
  return buildStrikeSight(withoutObscuringAreas(scene));
}

/**
 * Сужает отпечаток со всех сторон.
 *
 * @param footprint - отпечаток, пиксели
 * @param inset - отступ внутрь, пиксели
 * @returns суженный отпечаток
 */
function shrinkFootprint(
  footprint: PlanFootprint,
  inset: number,
): PlanFootprint {
  return {
    x: { min: footprint.x.min + inset, max: footprint.x.max - inset },
    y: { min: footprint.y.min + inset, max: footprint.y.max - inset },
  };
}

/**
 * Углы отпечатка.
 *
 * @param footprint - отпечаток, пиксели
 * @returns четыре угла
 */
function listCorners(footprint: PlanFootprint): FloorPlanPoint[] {
  const { x, y } = footprint;

  return [
    { x: x.min, y: y.min },
    { x: x.max, y: y.min },
    { x: x.min, y: y.max },
    { x: x.max, y: y.max },
  ];
}

/**
 * Углы каждой клетки, которую занимает цель. Место меньше клетки — одна
 * «клетка» его размера.
 *
 * @param footprint - отпечаток цели
 * @param cellSize - размер клетки, пиксели
 * @param inset - отступ углов внутрь, пиксели
 * @returns по четыре угла на клетку
 */
function listCellCorners(
  footprint: PlanFootprint,
  cellSize: number,
  inset: number,
): FloorPlanPoint[][] {
  const side = footprint.x.max - footprint.x.min;
  const cellCount = Math.max(1, Math.round(side / cellSize));
  const cellSide = side / cellCount;
  const steps = Array.from({ length: cellCount }, (_unused, step) => step);

  return steps.flatMap((row) =>
    steps.map((column) => {
      const left = footprint.x.min + column * cellSide;
      const top = footprint.y.min + row * cellSide;

      return listCorners(
        shrinkFootprint(
          {
            x: { min: left, max: left + cellSide },
            y: { min: top, max: top + cellSide },
          },
          inset,
        ),
      );
    }),
  );
}

/**
 * Высота на доле роста.
 *
 * @param range - отрезок фишки
 * @param ratio - доля роста
 * @returns высота, единицы сцены
 */
function heightAt(range: VerticalRange, ratio: number): number {
  return range.bottom + (range.top - range.bottom) * ratio;
}

/**
 * Откуда ведутся линии: углы места атакующего либо точка начала области.
 *
 * @param scene - сцена укрытия
 * @param origin - источник
 * @param inset - отступ углов внутрь, пиксели
 * @returns углы с высотой линии
 */
function listOriginCorners(
  scene: CoverScene,
  origin: CoverOrigin,
  inset: number,
): OriginCorner[] {
  if (origin.kind === 'point') {
    const { x, y, z } = origin.point;

    return [{ plan: { x, y }, heightTowards: () => z }];
  }

  const { model } = scene.sight;
  const range = resolveLevelTokenRange(model, origin.subject);
  const footprint = resolveFootprint(model, origin.subject);
  const eye = heightAt(range, EYE_HEIGHT_RATIO);
  const middle = heightAt(range, HALF_BODY_RATIO);
  const reachToEdge = (footprint.x.max - footprint.x.min) / 2;

  return listCorners(shrinkFootprint(footprint, inset)).map((plan) => ({
    plan,
    // Глаза — над серединой места, а линия начинается у его края: до края она
    // успевает снизиться тем сильнее, чем ближе цель
    heightTowards: (planDistance) =>
      middle
      + (eye - middle) * (planDistance / (planDistance + reachToEdge || 1)),
  }));
}

/**
 * Проходит ли отрезок луча сквозь коробку существа.
 *
 * @param from - начало
 * @param to - конец
 * @param box - существо
 * @returns `true`, если луч задевает тело
 */
function crossesCreature(
  from: ScenePoint3d,
  to: ScenePoint3d,
  box: CreatureBox,
): boolean {
  const axes = [
    { start: from.x, end: to.x, ...box.footprint.x },
    { start: from.y, end: to.y, ...box.footprint.y },
    { start: from.z, end: to.z, min: box.range.bottom, max: box.range.top },
  ];

  let enter = 0;
  let leave = 1;

  for (const { start, end, min, max } of axes) {
    const length = end - start;

    if (Math.abs(length) < RAY_PARALLEL_EPSILON) {
      if (start <= min || start >= max) {
        return false;
      }

      continue;
    }

    const first = (min - start) / length;
    const second = (max - start) / length;

    enter = Math.max(enter, Math.min(first, second));
    leave = Math.min(leave, Math.max(first, second));
  }

  return enter < leave;
}

/**
 * Делят ли два отпечатка место: всадник и конь, схваченный внутри великана.
 * Такое существо друг другу не преграда.
 *
 * @param first - один отпечаток
 * @param second - другой отпечаток
 * @returns `true`, если пересекаются
 */
function overlaps(first: PlanFootprint, second: PlanFootprint): boolean {
  return (
    first.x.min < second.x.max
    && second.x.min < first.x.max
    && first.y.min < second.y.max
    && second.y.min < first.y.max
  );
}

/**
 * Существа, которые вообще могут встать на линии: не делят место ни с
 * атакующим, ни с целью.
 *
 * @param scene - сцена укрытия
 * @param inset - отступ внутрь, пиксели
 * @param occupied - места атакующего и цели
 * @returns коробки существ
 */
function listCreatureBoxes(
  scene: CoverScene,
  inset: number,
  occupied: readonly PlanFootprint[],
): CreatureBox[] {
  const { model } = scene.sight;

  return scene.creatures.flatMap((creature) => {
    const footprint = shrinkFootprint(resolveFootprint(model, creature), inset);

    return occupied.some((place) => overlaps(footprint, place))
      ? []
      : [{ footprint, range: resolveLevelTokenRange(model, creature) }];
  });
}

/**
 * Открыта ли линия: ни стены, ни перекрытия этажа.
 *
 * @param sight - подготовленная сцена
 * @param sameFloor - концы на одном этаже: перекрытию мешать нечем
 * @param from - начало
 * @param to - конец
 * @returns `true`, если линия доходит
 */
function isLineOpen(
  sight: PreparedSight3d,
  sameFloor: boolean,
  from: ScenePoint3d,
  to: ScenePoint3d,
): boolean {
  return (
    (sameFloor || isOpenThroughFloors(sight.model, from, to, 'movement'))
    && hasLineOfSight3d(sight, from, to)
  );
}

/** Линии из одного угла к одной клетке цели */
interface CornerLines {
  /** Степень укрытия по этим линиям */
  degree: CoverDegree;
  /** Доходит ли до цели хоть одна линия */
  reaches: boolean;
}

/**
 * Считает линии из одного угла к четырём углам клетки цели.
 *
 * @param sight - подготовленная сцена
 * @param boxes - существа-преграды
 * @param corner - угол атакующего
 * @param cell - углы клетки цели
 * @param target - отметки тела цели
 * @param sameFloor - атакующий и цель на одном этаже
 * @returns степень и достижимость
 */
function measureCornerLines(
  sight: PreparedSight3d,
  boxes: readonly CreatureBox[],
  corner: OriginCorner,
  cell: readonly FloorPlanPoint[],
  target: CoverTarget,
  sameFloor: boolean,
): CornerLines {
  let halfBlocked = 0;
  let threeQuartersBlocked = 0;
  let creatureBlocked = false;
  let reaches = false;

  for (const point of cell) {
    const from: ScenePoint3d = {
      ...corner.plan,
      z: corner.heightTowards(
        Math.hypot(point.x - corner.plan.x, point.y - corner.plan.y),
      ),
    };

    const toHalf = { ...point, z: target.halfZ };
    const toThreeQuarters = { ...point, z: target.threeQuartersZ };
    const halfOpen = isLineOpen(sight, sameFloor, from, toHalf);

    const threeQuartersOpen = isLineOpen(
      sight,
      sameFloor,
      from,
      toThreeQuarters,
    );

    halfBlocked += halfOpen ? 0 : 1;
    threeQuartersBlocked += threeQuartersOpen ? 0 : 1;
    reaches ||= halfOpen || threeQuartersOpen;
    creatureBlocked ||= boxes.some((box) => crossesCreature(from, toHalf, box));
  }

  if (threeQuartersBlocked >= THREE_QUARTERS_COVER_LINES) {
    return { degree: 'threeQuarters', reaches };
  }

  return {
    degree:
      creatureBlocked || halfBlocked >= HALF_COVER_LINES ? 'half' : 'none',
    reaches,
  };
}

/**
 * Собирает всё о цели, что нужно лучам.
 *
 * @param sight - подготовленная сцена
 * @param target - цель
 * @returns клетки, отметки тела, этаж
 */
function describeTarget(
  sight: PreparedSight3d,
  target: LevelTokenSubject,
): CoverTarget {
  const cellSize = resolveGridCellSize(sight.model.gridSettings);
  const range = resolveLevelTokenRange(sight.model, target);

  return {
    cells: listCellCorners(
      resolveFootprint(sight.model, target),
      cellSize,
      cellSize * TOKEN_SPACE_EDGE_INSET_RATIO,
    ),
    halfZ: heightAt(range, HALF_BODY_RATIO),
    threeQuartersZ: heightAt(range, THREE_QUARTERS_BODY_RATIO),
    floorId: normalizeFloorId(target.token.floorId),
  };
}

/**
 * Достаёт ли атака до цели телом к телу — той же проверкой, что у дальности.
 * У точки области своего тела нет: ей хватает линий к углам.
 *
 * @param sight - подготовленная сцена
 * @param origin - источник
 * @param target - цель
 * @returns `true`, если путь открыт
 */
function isBodyPathOpen(
  sight: PreparedSight3d,
  origin: CoverOrigin,
  target: LevelTokenSubject,
): boolean {
  return (
    origin.kind === 'token'
    && isLevelPathOpen(
      sight.model,
      origin.subject,
      resolveLevelTokenRange(sight.model, origin.subject),
      target,
      resolveLevelTokenRange(sight.model, target),
      sight,
    )
  );
}

/**
 * Степень укрытия цели от атаки или эффекта.
 *
 * @param scene - сцена укрытия: лучи и существа на ней
 * @param origin - атакующий либо точка начала области
 * @param target - цель
 * @returns степень укрытия
 */
export function resolveCoverDegree(
  scene: CoverScene,
  origin: CoverOrigin,
  target: LevelTokenSubject,
): CoverDegree {
  const { sight } = scene;
  const { model } = sight;

  const inset =
    resolveGridCellSize(model.gridSettings) * TOKEN_SPACE_EDGE_INSET_RATIO;

  const targetFootprint = resolveFootprint(model, target);

  const originFootprint =
    origin.kind === 'token'
      ? resolveFootprint(model, origin.subject)
      : {
          x: { min: origin.point.x, max: origin.point.x },
          y: { min: origin.point.y, max: origin.point.y },
        };

  // Источник в месте самой цели: между ними ничего нет
  if (overlaps(shrinkFootprint(targetFootprint, inset), originFootprint)) {
    return 'none';
  }

  const described = describeTarget(sight, target);

  const boxes = listCreatureBoxes(scene, inset, [
    targetFootprint,
    originFootprint,
  ]);

  const sameFloor =
    normalizeFloorId(
      origin.kind === 'token' ? origin.subject.token.floorId : origin.floorId,
    ) === described.floorId;

  let best: CoverDegree = 'threeQuarters';
  let reaches = false;

  for (const corner of listOriginCorners(scene, origin, inset)) {
    for (const cell of described.cells) {
      const lines = measureCornerLines(
        sight,
        boxes,
        corner,
        cell,
        described,
        sameFloor,
      );

      if (lines.degree === 'none') {
        return 'none';
      }

      reaches ||= lines.reaches;

      if (COVER_DEGREES.indexOf(lines.degree) < COVER_DEGREES.indexOf(best)) {
        best = lines.degree;
      }
    }
  }

  return reaches || isBodyPathOpen(sight, origin, target) ? best : 'total';
}

/**
 * Расстояние удара между фишками по правилу углов: 3D-мера, а преграда — лишь
 * когда закрыты и путь тел, и все линии из углов. Выглянуть из-за угла стены
 * по правилам можно, а луч «от ближайшей точки к ближайшей» такого не видел.
 *
 * @param sight - луч удара ({@link buildCoverSight}, {@link buildStrikeSight})
 * @param attacker - атакующий
 * @param target - цель
 * @returns расстояние и признак преграды
 */
export function measureStrikeDistance(
  sight: PreparedSight3d,
  attacker: LevelTokenSubject,
  target: LevelTokenSubject,
): LevelDistance {
  const measured = measureLevelDistance(sight.model, attacker, target, sight);

  return measured.blocked
    ? {
        ...measured,
        blocked:
          resolveCoverDegree(
            { sight, creatures: [] },
            { kind: 'token', subject: attacker },
            target,
          ) === 'total',
      }
    : measured;
}
