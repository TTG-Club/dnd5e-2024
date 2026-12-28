/**
 * Чувства персонажа и существа для показа: тёмное, слепое и истинное зрение,
 * чувство вибрации — названия, иконки и список того, что у сущности есть. Числа
 * считает конвейер эффектов (`ResolvedActorStats.senses`): своё значение, черты
 * и эффекты вместе.
 *
 * Слепое и истинное зрение действуют в правиле «видит» (`sceneSight.ts`): бросок
 * атаки, условия `canSee`, поиск спрятавшихся. Но зрение токена в контракте
 * приложения знает только обычное и тёмное, поэтому на туман и на то, какие
 * фишки нарисованы, эти чувства не влияют. Чувство вибрации и телепатия —
 * справка. См. README, § «Чего не хватает для полноценного SDK», п. 1.
 *
 * @module system/dnd/entitySenses
 */

import type { SenseType } from './activeEffectTypes.js';
import type { FeatSenseKind } from './featTypes.js';

import { OWN_SENSE_KINDS } from './baseSenses.js';

/** Чувства, которые показываются по названию: тёмное зрение и особые */
export type VisionSenseKind = 'darkvision' | FeatSenseKind;

/** Чувство с итоговой дистанцией */
export interface EntitySense {
  type: VisionSenseKind;
  /** Дистанция в футах */
  range: number;
}

/** Чувства в порядке показа */
const VISION_SENSE_KINDS: readonly VisionSenseKind[] = [
  'darkvision',
  ...OWN_SENSE_KINDS,
];

/** Русские названия чувств — те же, что в справочнике TTG Club. */
export const SENSE_LABELS: Record<VisionSenseKind, string> = {
  darkvision: 'Тёмное зрение',
  blindsight: 'Слепое зрение',
  truesight: 'Истинное зрение',
  tremorsense: 'Чувство вибрации',
};

/** Иконки чувств для значка зрения на портрете листа. */
export const SENSE_ICONS: Record<VisionSenseKind, string> = {
  darkvision: 'tabler:moon',
  blindsight: 'tabler:eye-off',
  truesight: 'tabler:eye-star',
  tremorsense: 'tabler:waves-electricity',
};

/**
 * Чувства, которые у сущности есть, — в порядке показа.
 *
 * @param senses - итоговые дальности чувств (`ResolvedActorStats.senses`)
 * @returns чувства с дальностью больше нуля
 */
export function listEntitySenses(
  senses: Readonly<Record<SenseType, number>>,
): EntitySense[] {
  return VISION_SENSE_KINDS.filter((type) => senses[type] > 0).map((type) => ({
    type,
    range: senses[type],
  }));
}
