/**
 * Дополнительный опыт за существо: в его логове либо за мифическое
 * столкновение. Обычный опыт задаёт показатель опасности (`CR_TABLE`), а этот
 * статблок называет рядом: «Опыт 10 000 или 30 000 в логове».
 *
 * Лежит он в своём блоке — логове или мифических действиях, — так его и отдаёт
 * выгрузка сайта. Статблок называет только одно такое число, поэтому лист
 * правит их одним полем с выбором, за что оно.
 *
 * @module system/dnd/creatureExtraExperience
 */

import type { CreatureSystem } from './creatureTypes.js';

import { patchCreatureMythic } from './creatureMythic.js';

/** За что дополнительный опыт: бой в логове или мифическое столкновение */
export type CreatureExtraExperienceKind = 'lair' | 'mythic';

/** Дополнительный опыт существа */
export interface CreatureExtraExperience {
  /** За что он */
  kind: CreatureExtraExperienceKind;
  /** Сколько опыта — вместо обычного, а не сверх него */
  value: number;
}

/** Блоки статблока, в которых лежит дополнительный опыт */
type ExtraExperienceBlocks = Pick<CreatureSystem, 'lair' | 'mythic'>;

/**
 * Годится ли значение в опыт: ноль и нечисло — это «опыта нет».
 *
 * @param value - значение из блока или из формы
 * @returns `true` для положительного числа
 */
export function isExtraExperienceValue(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/**
 * Опыт строкой: «10 000 XP».
 *
 * @param value - сколько опыта
 * @returns число с разделителем тысяч и единицей
 */
export function formatExperience(value: number): string {
  return `${value.toLocaleString('ru-RU')} XP`;
}

/**
 * Дополнительный опыт существа.
 *
 * @param system - блок `system` существа
 * @returns опыт и за что он либо `null`, если его нет
 */
export function readCreatureExtraExperience(
  system: ExtraExperienceBlocks,
): CreatureExtraExperience | null {
  const mythicValue = system.mythic?.experience;

  if (isExtraExperienceValue(mythicValue)) {
    return { kind: 'mythic', value: mythicValue };
  }

  const lairValue = system.lair?.experience;

  return isExtraExperienceValue(lairValue)
    ? { kind: 'lair', value: lairValue }
    : null;
}

/**
 * Блок без опыта — остальное в нём не меняется.
 *
 * @param block - логово или мифические действия
 * @returns копия блока без поля опыта
 */
function omitExperience<Block extends { experience?: number }>(
  block: Block,
): Omit<Block, 'experience'> {
  const { experience: _experience, ...rest } = block;

  return rest;
}

/**
 * Правка блоков существа под новый дополнительный опыт: он записывается в свой
 * блок, а из другого убирается. Блока ещё нет — заводится пустым.
 *
 * @param system - блок `system` существа
 * @param extraExperience - новый опыт; `null` — убрать
 * @returns изменившиеся блоки — частичная правка `system`
 */
export function buildExtraExperienceUpdate(
  system: ExtraExperienceBlocks,
  extraExperience: CreatureExtraExperience | null,
): Partial<ExtraExperienceBlocks> {
  const update: Partial<ExtraExperienceBlocks> = {};

  if (extraExperience?.kind === 'mythic') {
    update.mythic = patchCreatureMythic(system.mythic, {
      experience: extraExperience.value,
    });
  } else if (system.mythic?.experience !== undefined) {
    update.mythic = omitExperience(system.mythic);
  }

  if (extraExperience?.kind === 'lair') {
    update.lair = {
      ...(system.lair ?? { name: '', description: null, effects: [] }),
      experience: extraExperience.value,
    };
  } else if (system.lair?.experience !== undefined) {
    update.lair = omitExperience(system.lair);
  }

  return update;
}
