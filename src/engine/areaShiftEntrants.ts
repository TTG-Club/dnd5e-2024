/**
 * Кого накрыла зона, перенесённая правилами («Лунный луч»): по правилам 2024
 * существо, на которое перевели луч, входит в него.
 *
 * Ядро после сдвига (`moveArea`) вход не проигрывает — сверяет только эффекты
 * «пока внутри», и просьба к нему записана в README, § «Чего не хватает для
 * полноценного SDK», п. 7. До тех пор накрытых находит система, поэтому правило
 * «стоит ли фишка в зоне» здесь то же, что у ядра при движении фишки:
 * разойдись они, одна и та же фишка входила бы в зону дважды или ни разу.
 *
 * @module system/dnd/areaShiftEntrants
 */

import type {
  CustomArea,
  GridSettings,
  SceneVerticalModel,
  SystemSceneSurroundings,
  Token,
  VerticalRange,
} from '@vtt/shared';

import type { AreaShiftOffset } from './areaShift.js';
import type { DnDSceneEntity } from './dndEntities.js';
import type { ScenePosition } from './forcedMovement.js';

import {
  isPointInPolygon,
  isRangeInAreaVertically,
  normalizeFloorId,
} from '@vtt/shared';

import { isDndSceneEntity } from './entityGuards.js';
import { resolveTokenAnchor } from './forcedMovement.js';
import { buildLevelModel } from './sceneLevels.js';

/** Сдвиги зон одного события: id зоны → смещение */
export type AreaShifts = ReadonlyMap<string, AreaShiftOffset>;

/** Кого накрыла передвинутая зона и в каких зонах он теперь стоит */
export interface AreaShiftEntrant {
  entity: DnDSceneEntity;
  /** Зоны, в которых он стоял и до сдвига */
  previousAreaIds: Set<string>;
  /** Зоны, в которых он стоит после сдвига */
  currentAreaIds: Set<string>;
  /** Его фишки, на которые зона наехала: по ним решается, кому виден итог */
  coveredTokens: Token[];
}

/** Чем кончился сдвиг зон для стоящих на сцене */
export interface AreaShiftEntrants {
  /** Зоны сцены на новых местах */
  areas: CustomArea[];
  /** Накрытые: один раз на сущность, сколько бы фишек у неё ни было */
  entrants: AreaShiftEntrant[];
}

/** В каких зонах стоит фишка до и после сдвига */
interface TokenPlace {
  entity: DnDSceneEntity;
  token: Token;
  before: string[];
  after: string[];
}

/**
 * Зона на новом месте — такой, какой её сделает ядро: вершины сдвинуты, а зона
 * заклинания переходит на этаж заклинателя (зона на весь диапазон этажей — нет).
 *
 * @param area - зона
 * @param offset - смещение
 * @param surroundings - сцена вокруг заклинателя
 * @param casterId - заклинатель
 * @returns зона после сдвига
 */
function shiftSceneArea(
  area: CustomArea,
  offset: AreaShiftOffset,
  surroundings: SystemSceneSurroundings,
  casterId: string,
): CustomArea {
  const followsCasterFloor =
    area.source?.entityId === casterId && !area.floorSpan;

  return {
    ...area,
    points: area.points.map((point) => ({
      x: point.x + offset.dx,
      y: point.y + offset.dy,
    })),
    ...(followsCasterFloor
      ? { floorId: normalizeFloorId(surroundings.token.floorId) }
      : {}),
  };
}

/**
 * Накрывает ли зона точку, где стоит фишка: точка внутри контура, а отрезок
 * фишки достаёт до зоны по высоте.
 *
 * @param point - центр фишки
 * @param range - вертикальный отрезок фишки от ядра; нет — только план
 * @param area - зона
 * @param model - модель вертикали сцены
 * @returns `true`, если фишка в этой точке стоит в зоне
 */
export function isPointInSceneArea(
  point: ScenePosition,
  range: VerticalRange | undefined,
  area: CustomArea,
  model: SceneVerticalModel,
): boolean {
  return (
    isPointInPolygon(point.x, point.y, area.points)
    && (range === undefined
      || isRangeInAreaVertically(model, area, range, point))
  );
}

/**
 * В каких зонах стоит фишка: выключенная зона и зона без действующих эффектов
 * не в счёт.
 *
 * @param token - фишка
 * @param range - вертикальный отрезок фишки от ядра; нет — только план
 * @param areas - зоны сцены
 * @param model - модель вертикали сцены
 * @param gridSettings - сетка сцены
 * @returns id зон
 */
function listAreaIdsAtToken(
  token: Token,
  range: VerticalRange | undefined,
  areas: readonly CustomArea[],
  model: SceneVerticalModel,
  gridSettings: GridSettings,
): string[] {
  const center = resolveTokenAnchor(token, gridSettings);

  return areas
    .filter(
      (area) =>
        area.effectsEnabled !== false
        && (area.effects ?? []).some((effect) => !effect.disabled)
        && isPointInSceneArea(center, range, area, model),
    )
    .map((area) => area.id);
}

/**
 * Где стоят фишки сцены до и после сдвига зон.
 *
 * @param surroundings - сцена вокруг заклинателя до сдвига, со всеми этажами
 * @param caster - заклинатель: его фишка в соседях не значится
 * @param areas - зоны сцены на новых местах
 * @returns место каждой фишки сущности D&D
 */
function listTokenPlaces(
  surroundings: SystemSceneSurroundings,
  caster: DnDSceneEntity,
  areas: CustomArea[],
): TokenPlace[] {
  const { gridSettings } = surroundings;

  const model = buildLevelModel({
    gridSettings,
    floors: surroundings.floors,
    structures: surroundings.structures,
    customAreas: areas,
  });

  const occupants = [
    {
      token: surroundings.token,
      entity: caster,
      verticalRange: surroundings.verticalRange,
    },
    ...surroundings.neighbors,
  ];

  return occupants.flatMap(({ token, entity, verticalRange }) => {
    if (!isDndSceneEntity(entity)) {
      return [];
    }

    const listAt = (sceneAreas: readonly CustomArea[]): string[] =>
      listAreaIdsAtToken(token, verticalRange, sceneAreas, model, gridSettings);

    return [
      {
        entity,
        token,
        before: listAt(surroundings.areas ?? []),
        after: listAt(areas),
      },
    ];
  });
}

/**
 * Вход одной сущности по всем её фишкам. Копии одного существа — одна сущность:
 * стояла в зоне хоть одна из них — это не вход.
 *
 * @param places - места фишек сущности
 * @returns накрытая сущность; пусто — зона никого из её фишек не накрыла
 */
function toEntrants(places: readonly TokenPlace[]): AreaShiftEntrant[] {
  const before = new Set(places.flatMap((place) => place.before));
  const after = new Set(places.flatMap((place) => place.after));

  const covered = places.filter((place) =>
    place.after.some((areaId) => !before.has(areaId)),
  );

  const [firstCovered] = covered;

  if (!firstCovered) {
    return [];
  }

  return [
    {
      entity: firstCovered.entity,
      previousAreaIds: new Set(
        [...before].filter((areaId) => after.has(areaId)),
      ),
      currentAreaIds: after,
      coveredTokens: covered.map((place) => place.token),
    },
  ];
}

/**
 * Кого накрыли передвинутые зоны: кто на новом месте внутри, а на старом не
 * стоял.
 *
 * Выход из-под ушедшей зоны не считается: «при выходе» — про того, кто вышел
 * сам. Эффекты «пока внутри» с таких снимет сверка ядра после сдвига.
 *
 * @param surroundings - сцена вокруг заклинателя до сдвига, со всеми этажами
 * @param caster - заклинатель
 * @param shifts - сдвиги зон
 * @returns зоны на новых местах и накрытые сущности
 */
export function listAreaShiftEntrants(
  surroundings: SystemSceneSurroundings,
  caster: DnDSceneEntity,
  shifts: AreaShifts,
): AreaShiftEntrants {
  const areas = (surroundings.areas ?? []).map((area) => {
    const offset = shifts.get(area.id);

    return offset
      ? shiftSceneArea(area, offset, surroundings, caster.id)
      : area;
  });

  const placesByEntity = listTokenPlaces(surroundings, caster, areas).reduce(
    (groups, place) =>
      groups.set(place.entity.id, [
        ...(groups.get(place.entity.id) ?? []),
        place,
      ]),
    new Map<string, TokenPlace[]>(),
  );

  return { areas, entrants: [...placesByEntity.values()].flatMap(toEntrants) };
}
