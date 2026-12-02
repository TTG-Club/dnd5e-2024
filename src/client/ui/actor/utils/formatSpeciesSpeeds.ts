import type {
  SpeciesDefinition,
  WorldDistanceMeasure,
} from '@vtt/shared/system/dnd.js';

import { formatRulesFeetInWorld } from '@vtt/shared/system/dnd.js';

import { SPECIES_DETAIL_LABELS } from '../constants';

/** Разделитель видов скорости в строке: «Ходьба 30 фт., Полет 30 фт.» */
const SPEED_PARTS_SEPARATOR = ', ';

/**
 * Скорости вида одной строкой в единице мира: «Ходьба 30 фт., Плавание
 * 30 фт.» либо «Ходьба 9 м, Плавание 9 м». Ходьба есть всегда, остальные
 * виды — если заданы.
 *
 * @param speed - скорости вида, футы правил
 * @param measure - система мер мира
 * @returns строка скоростей
 */
export function formatSpeciesSpeeds(
  speed: SpeciesDefinition['speed'],
  measure: WorldDistanceMeasure,
): string {
  /**
   * Одна скорость подписью в единице мира.
   *
   * @param label - название вида скорости
   * @param feet - скорость, футы правил
   * @returns «Ходьба 30 фт.» либо «Ходьба 9 м»
   */
  const formatPart = (label: string, feet: number): string =>
    `${label} ${formatRulesFeetInWorld(feet, measure, SPECIES_DETAIL_LABELS.speedUnit)}`;

  const parts = [formatPart(SPECIES_DETAIL_LABELS.speedWalk, speed.walk)];

  if (speed.fly) {
    parts.push(formatPart(SPECIES_DETAIL_LABELS.speedFly, speed.fly));
  }

  if (speed.swim) {
    parts.push(formatPart(SPECIES_DETAIL_LABELS.speedSwim, speed.swim));
  }

  if (speed.climb) {
    parts.push(formatPart(SPECIES_DETAIL_LABELS.speedClimb, speed.climb));
  }

  if (speed.burrow) {
    parts.push(formatPart(SPECIES_DETAIL_LABELS.speedBurrow, speed.burrow));
  }

  return parts.join(SPEED_PARTS_SEPARATOR);
}
