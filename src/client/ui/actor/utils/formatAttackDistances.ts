import type { DistanceUnit } from '@vtt/shared';
import type { WorldDistanceMeasure } from '@vtt/shared/system/dnd.js';

import { resolveDistanceUnitShort } from '@vtt/shared';
import {
  recordDistanceToWorld,
  resolveRecordReach,
  resolveWorldRecordUnit,
} from '@vtt/shared/system/dnd.js';

/** Дистанция дальнобойной атаки: обычная и максимальная */
export interface AttackRange {
  normal: number;
  long?: number;
}

/** Досягаемость и дистанция атаки, которой можно и ударить, и бросить */
export interface AttackDistances {
  /** Досягаемость рукопашной атаки */
  reach: number;
  /** Дистанция дальнобойной атаки */
  range?: AttackRange;
  /** Короткая единица расстояния («фт.») */
  unitLabel: string;
}

/** Разделитель досягаемости и дистанции: «5 фт. / 30/120 фт.» */
const REACH_RANGE_SEPARATOR = ' / ';

/**
 * Дистанция атаки: «30/120 фт.» или «120 фт.».
 *
 * @param range - обычная и максимальная дистанция
 * @param unitLabel - короткая единица расстояния
 * @returns подпись дистанции
 */
export function formatAttackRange(
  range: AttackRange,
  unitLabel: string,
): string {
  const long = range.long ? `/${range.long}` : '';

  return `${range.normal}${long} ${unitLabel}`;
}

/**
 * Обе дальности атаки «рукопашная или дальнобойная»: «5 фт. / 30/120 фт.».
 * Без дистанции — только досягаемость.
 *
 * @param distances - досягаемость, дистанция и единица
 * @returns подпись дальностей
 */
export function formatMeleeOrRangedDistances(
  distances: AttackDistances,
): string {
  const reach = `${distances.reach} ${distances.unitLabel}`;

  return distances.range
    ? `${reach}${REACH_RANGE_SEPARATOR}${formatAttackRange(distances.range, distances.unitLabel)}`
    : reach;
}

/**
 * Дистанция атаки в другой единице (единице мира): обе границы — одним
 * пересчётом.
 *
 * @param range - дистанция в единице записи; нет — нет и результата
 * @param convert - пересчёт числа записи в единицу мира
 * @returns дистанция в единице мира
 */
export function convertAttackRange(
  range: AttackRange | undefined,
  convert: (value: number) => number,
): AttackRange | undefined {
  if (!range) {
    return undefined;
  }

  return {
    normal: convert(range.normal),
    long: range.long === undefined ? undefined : convert(range.long),
  };
}

/** Запись атаки с расстояниями в своей единице: оружие, действие существа */
export interface AttackDistanceRecord {
  /** Досягаемость в единице записи; нет — 5 футов правил */
  reach?: number;
  /** Дистанция в единице записи */
  range?: AttackRange;
  /** Единица записи; нет — футы */
  distanceUnit?: DistanceUnit;
}

/**
 * Досягаемость и дистанция записи в единице мира с короткой подписью
 * единицы: запись в футах, мир может мерить метрами («5 фт.» — «1,5 м»).
 *
 * @param record - оружие либо действие существа
 * @param measure - система мер мира
 * @returns досягаемость, дистанция и подпись единицы мира
 */
export function resolveRecordAttackDistances(
  record: AttackDistanceRecord,
  measure: WorldDistanceMeasure,
): AttackDistances {
  /**
   * Число записи в единице мира.
   *
   * @param value - число в единице записи
   * @returns число в единице мира
   */
  const toWorld = (value: number): number =>
    recordDistanceToWorld(value, record.distanceUnit, measure).value;

  return {
    reach: toWorld(resolveRecordReach(record)),
    range: convertAttackRange(record.range, toWorld),
    unitLabel: resolveDistanceUnitShort(
      resolveWorldRecordUnit(record.distanceUnit, measure),
    ),
  };
}
