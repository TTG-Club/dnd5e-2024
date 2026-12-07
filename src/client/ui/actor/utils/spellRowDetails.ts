import type {
  CreatureSpellIgnoredComponents,
  Spell,
  SpellComponentKey,
  SpellComponents,
} from '@vtt/shared/system/dnd.js';

import {
  CASTING_TIME_LABELS,
  SPELL_COMPONENT_KEYS,
  SPELL_COMPONENT_SHORT_LABELS,
} from '@vtt/shared/system/dnd.js';

import {
  SPELL_COMPONENT_BADGE_HINTS,
  SPELL_DETAIL_LABELS,
  SPELL_ROW_CASTING_TIME_LABELS,
  SPELL_ROW_DETAIL_LABELS,
} from '../constants';

/** Значок компонента в строке заклинания */
export interface SpellComponentBadge {
  key: SpellComponentKey;
  label: string;
  hint: string;
}

/**
 * Подсказка материального компонента: что нужно, сколько стоит и расходуется
 * ли. Игроку это важнее самой буквы «М» — по ней видно, нужен ли мешочек или
 * фокусировка его не заменит.
 *
 * @param components - компоненты заклинания
 * @returns подсказка значка «М»
 */
function describeMaterialHint(components: SpellComponents): string {
  const details: string[] = [];

  if (components.materialDescription) {
    details.push(components.materialDescription);
  }

  if (components.materialCost) {
    details.push(
      `${components.materialCost}${SPELL_DETAIL_LABELS.materialCostSuffix}`,
    );
  }

  const hint = SPELL_COMPONENT_BADGE_HINTS.material;

  const consumed = components.materialConsumed
    ? SPELL_DETAIL_LABELS.materialConsumed
    : '';

  return details.length
    ? `${hint}: ${details.join(SPELL_ROW_DETAIL_LABELS.listSeparator)}${consumed}`
    : hint;
}

/**
 * Значки компонентов заклинания в порядке В, С, М. Компонент, который блоку
 * существа не нужен, не показывается: строка говорит, что требуется при
 * накладывании, а не что написано в книге.
 *
 * @param components - компоненты заклинания
 * @param ignored - компоненты, которые блок существа не требует; нет — нужны все
 * @returns значки по порядку; пусто — компонентов нет
 */
export function listSpellComponentBadges(
  components: SpellComponents,
  ignored?: CreatureSpellIgnoredComponents,
): SpellComponentBadge[] {
  return SPELL_COMPONENT_KEYS.filter(
    (key) => components[key] && !ignored?.[key],
  ).map((key) => ({
    key,
    label: SPELL_COMPONENT_SHORT_LABELS[key],
    hint:
      key === 'material'
        ? describeMaterialHint(components)
        : SPELL_COMPONENT_BADGE_HINTS[key],
  }));
}

/**
 * Время накладывания для строки листа — коротко. «Бонусное действие после
 * попадания» в книге — целое предложение; в строке — короткая подпись, которая
 * всё же отличает кару от обычного бонусного заклинания, а полная фраза — в
 * подсказке ({@link describeSpellRowCastingTimeHint}) и в карточке.
 *
 * @param spell - заклинание
 * @returns «Действие» / «Реакция» / «10 мин» / «8 ч» / «Бонусное действие после попадания»
 */
export function formatSpellRowCastingTime(spell: Spell): string {
  switch (spell.castingTimeUnit) {
    case 'minute':
      return `${spell.castingTimeValue}${SPELL_ROW_DETAIL_LABELS.minuteSuffix}`;
    case 'hour':
      return `${spell.castingTimeValue}${SPELL_ROW_DETAIL_LABELS.hourSuffix}`;
    default:
      // Единица из записи компендиума может быть незнакомой — показываем как есть
      return (
        SPELL_ROW_CASTING_TIME_LABELS[spell.castingTimeUnit]
        ?? CASTING_TIME_LABELS[spell.castingTimeUnit]
        ?? spell.castingTimeUnit
      );
  }
}

/**
 * Подсказка над временем накладывания в строке листа: полная фраза книги, если
 * строка показывает её сокращённой.
 *
 * @param spell - заклинание
 * @returns полная фраза; пусто — строка показывает время целиком
 */
export function describeSpellRowCastingTimeHint(spell: Spell): string {
  return SPELL_ROW_CASTING_TIME_LABELS[spell.castingTimeUnit]
    ? CASTING_TIME_LABELS[spell.castingTimeUnit]
    : '';
}
