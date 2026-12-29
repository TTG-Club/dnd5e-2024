/**
 * Путь фишки внутри зон: «за каждые 5 футов, которые существо преодолевает в
 * области» («Шипастая поросль»).
 *
 * Ядро сообщает о перемещении целиком: длину всего пути и центры пройденных
 * клеток. Копия эффекта зоны на существе слышала бы этот путь как свой: вошёл
 * в шипы последним шагом — урон за всю пробежку, пробежал насквозь — копии уже
 * нет, и урона нет вовсе. Поэтому путь внутри каждой зоны считается здесь по
 * клеткам, а в зону — той же проверкой, что и вход в неё.
 *
 * @module system/dnd/areaPath
 */

import type {
  CustomArea,
  DiagonalRule,
  GridSettings,
  SystemSceneSurroundings,
  SystemTokenMovement,
} from '@vtt/shared';

import type { ActiveEffect } from './activeEffectTypes.js';
import type { DnDSceneEntity } from './dndEntities.js';
import type { ScenePosition } from './forcedMovement.js';

import {
  calculatePathDistances,
  calculatePolylineDistances,
  isGridless,
  resolveGridCellSize,
  resolveGridUnitsPerCell,
} from '@vtt/shared';

import { isEffectDormant } from './activeEffectTypes.js';
import { isPointInSceneArea } from './areaShiftEntrants.js';
import { listEffectEventTriggers } from './effectTriggers.js';
import { resolveTokenAnchor } from './forcedMovement.js';
import { listZoneEffects } from './positionalEffects.js';
import { buildLevelModel } from './sceneLevels.js';
import { passesLandingCondition } from './triggerConditions.js';

/** Сколько фишка прошла внутри одной зоны */
export interface AreaPath {
  /** Id зоны: по нему вход в неё и путь по ней делят лимит «раз в ход» */
  areaId: string;
  /** Эффекты зоны, которые слышат путь */
  effects: ActiveEffect[];
  /** Длина пути внутри зоны, единицы сцены */
  distance: number;
}

/** Перемещение в объёме, нужном расчёту */
export type AreaPathMovement = Pick<
  SystemTokenMovement,
  'from' | 'to' | 'distance' | 'steps' | 'gridSettings'
>;

/**
 * Правила диагоналей, которыми ядро могло посчитать длину пути: система
 * получает только итог, а правило назначает сцена, настройка мира или модуль
 */
const DIAGONAL_RULES: readonly DiagonalRule[] = [
  'chebyshev',
  'alternating',
  'euclidean',
];

/** Путь по точкам: где прошла фишка и сколько набралось к каждой точке */
interface MeasuredPath {
  /** Точки пути, начало — первой */
  points: ScenePosition[];
  /** Накопленные длины по одной на точку, единицы сцены */
  distances: number[];
}

/** Допуск на дробный шум координат, доля клетки */
const CELL_EPSILON = 1e-6;

/**
 * Эффекты зоны, которые слышат путь стоящего в ней: действующие, «пока
 * внутри» и со срабатыванием «прошёл путь».
 *
 * @param area - зона
 * @param entity - кто шёл
 * @returns эффекты зоны
 */
function listPathEffects(
  area: CustomArea,
  entity: DnDSceneEntity,
): ActiveEffect[] {
  if (area.effectsEnabled === false) {
    return [];
  }

  return listZoneEffects(area).filter(
    (effect) =>
      !isEffectDormant(effect)
      && (effect.areaTrigger ?? 'stay') === 'stay'
      && listEffectEventTriggers(effect, 'moved').length > 0
      && passesLandingCondition(effect, entity),
  );
}

/**
 * Делит путь на отрезки не длиннее клетки. Толчок и перемещение по прямой
 * приходят одним шагом через несколько клеток, и по одной конечной точке не
 * узнать, сколько из них пройдено в зоне.
 *
 * @param points - точки пути, начало — первой
 * @param cellSize - размер клетки, px
 * @returns точки пути с промежуточными
 */
function splitPathByCells(
  points: readonly ScenePosition[],
  cellSize: number,
): ScenePosition[] {
  return points.flatMap((point, pointIndex) => {
    const previous = points.at(pointIndex - 1);

    if (pointIndex === 0 || !previous) {
      return [point];
    }

    const deltaX = point.x - previous.x;
    const deltaY = point.y - previous.y;

    const cellCount = Math.max(
      1,
      Math.ceil(
        Math.max(Math.abs(deltaX), Math.abs(deltaY)) / cellSize - CELL_EPSILON,
      ),
    );

    return Array.from({ length: cellCount }, (_cell, cellIndex) => {
      const share = (cellIndex + 1) / cellCount;

      return { x: previous.x + deltaX * share, y: previous.y + deltaY * share };
    });
  });
}

/**
 * Накопленные длины тем правилом диагоналей, при котором полная длина ближе
 * всего к посчитанной ядром.
 *
 * @param total - длина всего пути от ядра, единицы сцены
 * @param measureBy - накопленные длины по правилу диагоналей
 * @returns накопленные длины
 */
function measureLikeHost(
  total: number,
  measureBy: (rule: DiagonalRule) => number[],
): number[] {
  const missOf = (distances: readonly number[]): number =>
    Math.abs((distances.at(-1) ?? 0) - total);

  return DIAGONAL_RULES.map(measureBy).reduce((best, distances) =>
    missOf(distances) < missOf(best) ? distances : best,
  );
}

/**
 * Точки пути и длина, набранная к каждой, — тем же счётом, что у ядра
 * (`measureTokenMovement`).
 *
 * По маршруту каждый шаг — в соседнюю клетку и стоит клетку, где бы ни стоял
 * центр фишки: у крупного существа начало пути и середина нарисованной фишки
 * расходятся, и счёт по координатам терял бы полклетки. Перемещение без
 * маршрута и отрезки на сцене без сетки меряются по прямой, и их приходится
 * делить на части.
 *
 * @param movement - перемещение от ядра
 * @param gridSettings - сетка сцены
 * @returns путь с накопленными длинами
 */
function measureMovementPath(
  movement: AreaPathMovement,
  gridSettings: GridSettings,
): MeasuredPath {
  const points = [
    resolveTokenAnchor(movement.from, gridSettings),
    ...movement.steps,
  ];

  if (movement.steps.length > 1 && !isGridless(gridSettings)) {
    const unitsPerCell = resolveGridUnitsPerCell(gridSettings);

    return {
      points,
      distances: measureLikeHost(movement.distance, (rule) =>
        calculatePathDistances(points, gridSettings, undefined, rule).map(
          (cells) => cells * unitsPerCell,
        ),
      ),
    };
  }

  const splitPoints = splitPathByCells(
    points,
    resolveGridCellSize(gridSettings),
  );

  return {
    points: splitPoints,
    distances: measureLikeHost(movement.distance, (rule) =>
      calculatePolylineDistances(splitPoints, gridSettings, rule),
    ),
  };
}

/**
 * Та ли это сцена, по которой шла фишка. Ядро собирает сцену вокруг сущности, а
 * не вокруг фишки: у копий одного существа фишка там может быть другая, а у
 * сущности на двух сценах — и сцена тоже. Сетка сверяется ссылкой: у одной
 * сцены ядро отдаёт один и тот же объект, а размеры клеток у двух сцен могут и
 * совпасть.
 *
 * @param surroundings - сцена вокруг сущности
 * @param movement - перемещение
 * @returns `true`, если зоны сцены можно сверять с путём
 */
function isMovementScene(
  surroundings: SystemSceneSurroundings,
  movement: AreaPathMovement,
): boolean {
  return (
    surroundings.token.id === movement.to.id
    || surroundings.gridSettings === movement.gridSettings
  );
}

/**
 * Сколько фишка прошла внутри каждой зоны, которая слышит путь.
 *
 * Клетка входит в счёт, если фишка в неё вошла: шаг снаружи в зону — уже путь
 * в зоне, а шаг из неё наружу — нет. Высота считается по месту, где фишка
 * встала; у другой копии существа её не узнать, и зона сверяется только по
 * плану.
 *
 * @param entity - кто шёл
 * @param surroundings - сцена вокруг него
 * @param movement - перемещение от ядра
 * @returns пути по зонам, где пройдена хоть одна клетка
 */
export function listAreaPaths(
  entity: DnDSceneEntity,
  surroundings: SystemSceneSurroundings,
  movement: AreaPathMovement,
): AreaPath[] {
  if (!isMovementScene(surroundings, movement)) {
    return [];
  }

  const { areas = [], gridSettings } = surroundings;

  const listening = areas
    .map((area) => ({ area, effects: listPathEffects(area, entity) }))
    .filter(({ effects }) => effects.length > 0);

  if (listening.length === 0) {
    return [];
  }

  const { points, distances } = measureMovementPath(movement, gridSettings);

  const model = buildLevelModel({
    gridSettings,
    floors: surroundings.floors,
    structures: surroundings.structures,
    customAreas: areas,
  });

  const verticalRange =
    surroundings.token.id === movement.to.id
      ? surroundings.verticalRange
      : undefined;

  return listening
    .map(({ area, effects }) => ({
      areaId: area.id,
      effects,
      distance: points.reduce(
        (inside, point, pointIndex) =>
          pointIndex > 0
          && isPointInSceneArea(point, verticalRange, area, model)
            ? inside + distances[pointIndex] - distances[pointIndex - 1]
            : inside,
        0,
      ),
    }))
    .filter(({ distance }) => distance > 0);
}
