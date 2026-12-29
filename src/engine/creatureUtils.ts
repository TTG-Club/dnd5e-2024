/**
 * Утилиты для работы с данными существ (Бестиарий) D&D 5e.
 *
 * Содержит чистые функции для преобразования полей существ
 * (например, склейку абзацев описания действий в Markdown).
 */

import type {
  CreatureAction,
  CreatureActionRangeType,
} from './creatureTypes.js';

/** Разделитель абзацев Markdown в описаниях действий существ. */
const ACTION_DESCRIPTION_PARAGRAPH_SEPARATOR = '\n\n';

/**
 * Требует ли действие существа спасбросок. Пустой `saveType` и `none` значат
 * одно и то же — «спасброска нет»: старые записи пишут одно, окно правки
 * другое. Правило нужно листу, окну действия и макросу хотбара сразу, поэтому
 * живёт здесь, а не тремя копиями у них.
 *
 * @param action - действие существа
 * @returns `true`, если по действию бросают спасбросок
 */
export function creatureActionHasSave(action: CreatureAction): boolean {
  return !!action.saveType && action.saveType !== 'none';
}

/**
 * Сл спасброска действия существа, у которого своя Сл не задана: базовая Сл
 * 10, как у проверки без указанной сложности.
 */
export const CREATURE_ACTION_FALLBACK_SAVE_DC = 10;

/**
 * Сл спасброска действия существа.
 *
 * @param action - действие существа
 * @returns своя Сл действия либо {@link CREATURE_ACTION_FALLBACK_SAVE_DC}
 */
export function resolveCreatureActionSaveDc(action: CreatureAction): number {
  return action.saveDC ?? CREATURE_ACTION_FALLBACK_SAVE_DC;
}

/**
 * Бросает ли действие существа попадание. Спасбросок и область заменяют
 * бросок попадания, автопопадание отменяет его. Иначе атакой считается любая
 * запись с бонусом атаки или уроном — даже без записанного бонуса: пустой
 * бонус значит +0 (см. {@link resolveCreatureActionAttackBonus}).
 *
 * @param action - действие существа
 * @returns `true`, если по действию бросают попадание
 */
export function creatureActionHasAttackRoll(action: CreatureAction): boolean {
  if (
    creatureActionHasSave(action)
    || action.areaOfEffect !== undefined
    || action.autoHit === true
  ) {
    return false;
  }

  return (
    action.attackBonus !== undefined || (action.damageParts?.length ?? 0) > 0
  );
}

/**
 * Вид атаки действия существа. Атака, у которой нет ни вида, ни дальности, —
 * рукопашная. У спасброска, области и записи без броска вида нет, и подставлять
 * его нельзя: рукопашной дальность не положена, и «Ужасный облик» банши (60
 * футов) потерял бы её. По той же причине без вида остаётся запись с уроном и
 * дальностью: проверка дистанции (`checkCreatureActionRange`) и так берёт
 * записанный предел.
 *
 * @param action - действие существа
 * @returns вид атаки либо `undefined`, если запись его не называет
 */
export function resolveCreatureActionRangeType(
  action: CreatureAction,
): CreatureActionRangeType | undefined {
  if (action.rangeType) {
    return action.rangeType;
  }

  return creatureActionHasAttackRoll(action) && !action.range
    ? 'melee'
    : undefined;
}

/**
 * Бонус к попаданию действия существа: записанный либо +0, если бонуса в
 * данных нет.
 *
 * @param action - действие существа
 * @returns бонус атаки; `undefined` — у действия нет броска попадания
 */
export function resolveCreatureActionAttackBonus(
  action: CreatureAction,
): number | undefined {
  return creatureActionHasAttackRoll(action)
    ? (action.attackBonus ?? 0)
    : undefined;
}

/**
 * Есть ли у действия существа что бросать: атака, урон или спасбросок.
 * Правило нужно и входу действия (окно или применение сразу), и листу
 * существа (значок броска в строке), поэтому живёт здесь.
 *
 * @param action - действие
 * @returns `true`, если действие идёт окном броска
 */
export function hasCreatureActionRoll(action: CreatureAction): boolean {
  return (
    action.attackBonus !== undefined
    || (action.damageParts?.length ?? 0) > 0
    || creatureActionHasSave(action)
  );
}

/**
 * Объединяет абзацы описания действия существа в единую Markdown-строку.
 * @param action - действие существа
 * @returns описание действия в формате Markdown
 */
export function getActionDescriptionMarkdown(action: CreatureAction): string {
  return action.description.join(ACTION_DESCRIPTION_PARAGRAPH_SEPARATOR);
}

/**
 * Преобразует Markdown-описание из редактора в массив абзацев,
 * совместимый с моделью `CreatureAction`.
 * @param description - описание из редактора
 * @returns массив описаний для действия существа
 */
export function buildActionDescription(description: string): string[] {
  const trimmedDescription = description.trim();

  return trimmedDescription ? [trimmedDescription] : [];
}

/**
 * Синонимы типа дальности действия существа. Ключи — значение источника в
 * нижнем регистре без разделителей: так `MELEE_OR_RANGE` из перечисления
 * сайта и наш `meleeOrRanged` сходятся в одну запись.
 */
const CREATURE_RANGE_TYPE_ALIASES: Record<string, CreatureActionRangeType> = {
  melee: 'melee',
  ranged: 'ranged',
  range: 'ranged',
  meleeorranged: 'meleeOrRanged',
  meleeorrange: 'meleeOrRanged',
};

/**
 * Приводит тип дальности действия существа из компендиума или старого мира
 * к канону. Нормализация терпимая: незнакомое значение остаётся как есть —
 * бросок читает его рукопашной, как и раньше.
 *
 * @param value - значение поля `rangeType` записи
 * @returns канонический тип либо исходное значение, если оно незнакомое
 */
export function normalizeCreatureActionRangeType(value: unknown): unknown {
  if (typeof value !== 'string') {
    return value;
  }

  return (
    CREATURE_RANGE_TYPE_ALIASES[value.toLowerCase().replace(/[_\s-]/g, '')]
    ?? value
  );
}
