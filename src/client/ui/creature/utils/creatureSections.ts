/**
 * Разделы действий статблока: где лежат записи и вводный текст каждого.
 * Легендарные и мифические действия хранятся внутри своих блоков, остальные —
 * списками на корне.
 */

import type {
  CreatureAction,
  CreatureActionSectionKey,
  CreatureSystem,
} from '@vtt/shared/system/dnd.js';

/**
 * Записи раздела.
 *
 * @param system - данные существа
 * @param key - раздел
 * @returns записи; блока мифических у большинства существ нет — тогда пусто
 */
export function getCreatureSectionActions(
  system: CreatureSystem,
  key: CreatureActionSectionKey,
): CreatureAction[] {
  if (key === 'legendary') {
    return system.legendary.actions;
  }

  if (key === 'mythic') {
    return system.mythic?.actions ?? [];
  }

  return system[key];
}

/**
 * Вводный текст раздела.
 *
 * @param system - данные существа
 * @param key - раздел
 * @returns текст; у раздела без него — пустая строка
 */
export function getCreatureSectionDescription(
  system: CreatureSystem,
  key: CreatureActionSectionKey,
): string {
  if (key === 'legendary') {
    return system.legendary.description ?? '';
  }

  if (key === 'mythic') {
    return system.mythic?.description ?? '';
  }

  return '';
}
