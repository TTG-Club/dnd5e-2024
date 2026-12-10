/**
 * Заклинание компендиума как вариант окна выбора.
 *
 * Одно на все пикеры заклинаний мастеров: выбор в умении, список класса и
 * замена заклинания показывают заклинание одинаково — с английским названием,
 * кругом плашкой, книгой-источником и самой записью для карточки. Разойдись
 * они, одно и то же заклинание выглядело бы в соседних полях по-разному.
 */

import type { Spell } from '@vtt/shared/system/dnd.js';

import type { ChoicePickerOption } from '../ChoicePickerModal.vue';

import { spellCircleLabel } from './spellCircleLabel';

/**
 * Вариант окна выбора по заклинанию.
 *
 * @param spell - запись заклинания компендиума
 * @param name - подпись вместо названия записи (снимок из выбора черты); нет —
 * название записи
 * @returns вариант пикера; значение — id записи компендиума
 */
export function spellPickerOption(
  spell: Spell,
  name: string = spell.name,
): ChoicePickerOption {
  return {
    value: spell.id,
    name,
    nameEn: spell.nameEn,
    badge: spellCircleLabel(spell.level),
    sourceKey: spell.sourceKey,
    source: spell.source,
    spell,
  };
}
