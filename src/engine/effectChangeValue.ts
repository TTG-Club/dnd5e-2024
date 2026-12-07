/**
 * Проверка значения строки эффекта — одна на окно эффекта и на сервер.
 *
 * Значение читается по ключу строки: у замены свойства оружия это кость или
 * слово из списка (`weapon.damageDice`, `weapon.attackAbility`,
 * `weapon.damageType`), у типа урона заклинаний, спасброска «Смертельного
 * удара» и типа существа — слово из списка, у ключа броска —
 * кость, у остальных — формула строки эффекта (без Сл владельца и итогов
 * навыков: их у листа нет).
 * Проверка идёт тем же разбором, каким значение читает движок, поэтому окно
 * эффекта не пропустит битую строку, а сервер не назовёт битой рабочую.
 *
 * @module system/dnd/effectChangeValue
 */

import type { EffectChange } from './activeEffectTypes.js';

import { isOptionValueKey } from './activeEffectTypes.js';
import { isDiceFormulaValue, isRollTimeDiceKey } from './effectPipeline.js';
import { findFormulaPlaceError } from './formulaParser.js';
import { validateChangeOptionValue } from './weaponOverrides.js';

/** Ошибки значения строки, которые не про синтаксис формулы */
export const EFFECT_CHANGE_VALUE_ERRORS = {
  diceNotRolled:
    'Здесь кость никто не бросит: она работает только у атак, спасбросков, '
    + 'проверок, навыков и урона. Укажите число.',
  diceMode: 'Кость работает только в режимах «Добавить (+)» и «Вычесть (−)».',
} as const;

/**
 * Ошибка значения строки эффекта — подписью под полем окна и строкой журнала
 * сервера. Строка без ключа заведена ради условия: значения у неё ещё нет.
 *
 * @param change - строка эффекта
 * @param change.key - ключ строки
 * @param change.value - значение строки
 * @param change.mode - режим строки
 * @returns текст ошибки либо `undefined`, если движок значение прочитает
 */
export function findEffectChangeValueError(
  change: Pick<EffectChange, 'key' | 'value' | 'mode'>,
): string | undefined {
  if (change.key === '') {
    return undefined;
  }

  // Замена свойства оружия, тип урона заклинаний, характеристика спасброска,
  // тип существа — не формула: кость или слово из списка
  if (isOptionValueKey(change.key)) {
    return validateChangeOptionValue(change.key, change.value);
  }

  // Кость числом не считается: её катает бросок — если он у ключа вообще
  // есть. Кость в «Классе доспеха» движок молча пропустил бы
  if (isDiceFormulaValue(change.value)) {
    if (!isRollTimeDiceKey(change.key)) {
      return EFFECT_CHANGE_VALUE_ERRORS.diceNotRolled;
    }

    return change.mode === 'add'
      ? undefined
      : EFFECT_CHANGE_VALUE_ERRORS.diceMode;
  }

  // Формула строки эффекта: синтаксис и токены, которых у листа нет (Сл
  // владельца, итог навыка), — тем же текстом, что назовёт расчёт
  return findFormulaPlaceError(change.value, 'effectChange');
}
