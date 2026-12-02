/**
 * Круг ячейки до шаблона — у заклинания, чья область растёт от круга
 * («Туманное облако»). Поставленный шаблон ядро не растягивает, поэтому круг
 * спрашивается раньше: плашка со списком кругов «3-й круг — 40 фт», дальше
 * шаблон ставится нужного размера, а окно броска закрепляет тот же круг
 * (`engine/spellAreaScaling.ts`).
 */

import type { Spell } from '@vtt/shared/system/dnd.js';

import { resolveDistanceUnitShort } from '@vtt/shared';
import {
  AREA_CAST_LEVEL_LABELS,
  formatAreaSizeAtLevel,
  recordDistanceToWorld,
  resolveWorldRecordUnit,
  spellAreaScalesWithLevel,
} from '@vtt/shared/system/dnd.js';

import { askCastLevel } from './castLevelPrompt';
import { readWorldDistanceMeasure } from './worldDistance';

/**
 * Выбирает круг до шаблона, если от него растёт область; иначе продолжает
 * сразу, без закреплённого круга (его выберут в окне броска, как всегда).
 * Закрытая плашка отменяет каст.
 *
 * @param spell - заклинание
 * @param availableLevels - круги, которыми можно наложить
 * @param proceed - продолжение каста с закреплённым кругом
 */
export function chooseAreaCastLevel(
  spell: Spell,
  availableLevels: readonly number[],
  proceed: (castLevel?: number) => void,
): void {
  const { areaOfEffect } = spell;

  if (!areaOfEffect || !spellAreaScalesWithLevel(spell)) {
    proceed();

    return;
  }

  // Один доступный круг — выбирать не из чего, но закрепить его надо: окно
  // броска иначе предложит круг, под который шаблон не рассчитан
  if (availableLevels.length <= 1) {
    proceed(availableLevels[0]);

    return;
  }

  // Размер области — в единице мира: запись в футах, мир может мерить метрами
  const measure = readWorldDistanceMeasure();

  /**
   * Размер области в единице мира.
   *
   * @param size - размер в единице области
   * @returns размер в единице мира
   */
  const toWorld = (size: number): number =>
    recordDistanceToWorld(size, areaOfEffect.unit, measure).value;

  const unitLabel = resolveDistanceUnitShort(
    resolveWorldRecordUnit(areaOfEffect.unit, measure),
  );

  askCastLevel({
    sourceName: spell.name,
    question: AREA_CAST_LEVEL_LABELS.question,
    levels: availableLevels,
    describeLevel: (castLevel) =>
      formatAreaSizeAtLevel(spell, castLevel, unitLabel, toWorld),
    onChoose: proceed,
  });
}
