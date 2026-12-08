/**
 * Запрет «Применить» в окнах со своими бонусами.
 *
 * Строка с формулой, которая не разбирается, при следующем чтении записи
 * выпала бы (`parseCustomBonuses`), поэтому каждое окно со строками бонусов
 * гасит кнопку по одной общей проверке движка (`findCustomBonusSaveError`),
 * не пишет при ошибке и показывает причину (`CustomBonusSaveError.vue`).
 * Связка одна на все окна — здесь, а не копией в каждом.
 */

import type { ComputedRef } from 'vue';

import type { DnDCustomBonus } from '@vtt/shared/system/dnd.js';

import { computed } from 'vue';

import { findCustomBonusSaveError } from '@vtt/shared/system/dnd.js';

/** Причина запрета записи и сам запрет */
export interface CustomBonusSaveGate {
  /** Причина словами по первой ошибочной строке; записать можно — `undefined` */
  saveError: ComputedRef<string | undefined>;
  /** Записывать нельзя: кнопка «Применить» гаснет, применение ничего не пишет */
  isSaveBlocked: ComputedRef<boolean>;
}

/**
 * Запрет записи своих бонусов окна по общей проверке движка.
 *
 * Списки отдаются функцией, а не значением: у навыков, спасбросков и скорости
 * их по строке на навык или вид, и набор меняется вместе с черновиком.
 *
 * @param readBonusLists - все списки своих бонусов окна
 * @returns причина запрета и признак запрета
 */
export function useCustomBonusSaveError(
  readBonusLists: () => ReadonlyArray<readonly DnDCustomBonus[]>,
): CustomBonusSaveGate {
  const saveError = computed(() =>
    findCustomBonusSaveError(...readBonusLists()),
  );

  const isSaveBlocked = computed(() => saveError.value !== undefined);

  return { saveError, isSaveBlocked };
}
