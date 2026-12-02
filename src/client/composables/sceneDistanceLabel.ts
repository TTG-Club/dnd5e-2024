/**
 * Подписи расстояний правил на сцене: число футов правил, переведённое в
 * единицу сцены, которую сейчас смотрит участник, с короткой подписью этой
 * единицы. Для подсказок, которые описывают то, что произойдёт на сцене
 * (прыжок, левитация, «рядом»): на сцене 1,5 м на клетку «до 20 фт» читается
 * «до 6 м». Справка по правилам вне сцены (лист, карточка заклинания)
 * идёт в единице мира — `worldDistance.ts`.
 *
 * Пересчёт тот же, каким система переводит свои пороги
 * (`toSceneFeetLimit`), а ядро — расстояния правил: на сцене 1,5 м на клетку
 * футы правил сопоставляются клеткам.
 *
 * @module composables/sceneDistanceLabel
 */

import { useWorldMeasureStore } from '@/stores/worldMeasureStore';
import { useWorldStore } from '@/stores/worldStore';
import { formatDistance, listWorldMeasureUnitLabels } from '@vtt/shared';
import {
  RULES_DISTANCE_UNIT,
  toSceneFeetLimit,
} from '@vtt/shared/system/dnd.js';

/**
 * Расстояние правил в футах подписью в единицах текущей сцены.
 *
 * @param feet - расстояние, футы правил
 * @returns подпись вида «6 м»; без сцены — в футах
 */
export function formatRulesFeetOnScene(feet: number): string {
  const gridSettings = useWorldStore().currentScene?.gridSettings;
  const unit = gridSettings?.units ?? RULES_DISTANCE_UNIT;

  // Единица сцены — из пары системы мер мира: её подписи своих единиц
  // (шаги, лиги) берутся оттуда
  return formatDistance(
    toSceneFeetLimit(feet, gridSettings ?? RULES_DISTANCE_UNIT),
    unit,
    listWorldMeasureUnitLabels(useWorldMeasureStore().measure),
  );
}
