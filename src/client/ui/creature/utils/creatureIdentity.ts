/**
 * Кто это существо — словами: вид, опасность, дополнительный опыт. Подписи
 * общие для шапки листа существа и карточки у фишки.
 */

import type { CreatureSystem, DnDCreature } from '@vtt/shared/system/dnd.js';

import {
  CR_OPTIONS,
  CREATURE_TYPE_LABELS,
  formatCreatureSizeLabel,
  formatExperience,
  getAlignmentLabel,
  readCreatureExtraExperience,
} from '@vtt/shared/system/dnd.js';

import {
  CREATURE_EXTRA_EXPERIENCE_LABELS,
  CREATURE_HEADER_LABELS,
  CREATURE_NO_ALIGNMENT,
} from '../constants';

/** Вид существа по частям: лист красит их порознь */
export interface CreatureKindLabels {
  size: string;
  type: string;
  alignment: string;
}

/**
 * Размер, тип и мировоззрение существа.
 *
 * @param creature - существо
 * @returns подписи; пока размер не выбран — оба, «Маленький или Средний»
 */
export function describeCreatureKind(
  creature: Pick<DnDCreature, 'system'>,
): CreatureKindLabels {
  const { type, alignment } = creature.system;

  return {
    size: formatCreatureSizeLabel(creature),
    type: CREATURE_TYPE_LABELS[type],
    // Локализация, а без неё — сырой ключ либо пометка «нет»
    alignment:
      getAlignmentLabel(alignment) || alignment || CREATURE_NO_ALIGNMENT,
  };
}

/**
 * Показатель опасности с опытом: «1/4 (50 XP)».
 *
 * @param challengeRating - показатель опасности
 * @returns подпись; незнакомый показатель — как записан
 */
export function formatCreatureChallenge(challengeRating: string): string {
  return (
    CR_OPTIONS.find((option) => option.value === challengeRating)?.label
    ?? challengeRating
  );
}

/**
 * Дополнительный опыт словами: «или 30 000 XP в логове».
 *
 * @param system - данные существа
 * @returns подпись; пусто — дополнительного опыта нет
 */
export function formatCreatureExtraExperience(system: CreatureSystem): string {
  const extraExperience = readCreatureExtraExperience(system);

  return extraExperience
    ? [
        CREATURE_HEADER_LABELS.extraExperiencePrefix,
        formatExperience(extraExperience.value),
        CREATURE_EXTRA_EXPERIENCE_LABELS[extraExperience.kind],
      ].join(' ')
    : '';
}
