/**
 * Группы инвентаря: под каким заголовком лист показывает предмет.
 *
 * Группа выводится из самого предмета — дальности оружия, категории, типа
 * боеприпаса, — а не хранится в нём: записи компендиума и старые листы
 * раскладываются без правки данных.
 *
 * @module system/dnd/inventoryGroups
 */

import type { DnDGameItem } from './dndEntities.js';

import { resolveArmorCategory } from './armorProficiency.js';
import {
  FOOD_EQUIPMENT_CATEGORY,
  POTION_EQUIPMENT_CATEGORY,
} from './consts.js';
import { isAmmunitionItem } from './effectActivation.js';
import { isRangedWeapon } from './itemIcon.js';

/** Ключи групп инвентаря в порядке показа на листе */
export const INVENTORY_GROUPS = [
  'meleeWeapon',
  'rangedWeapon',
  'armor',
  'ammunition',
  'consumable',
  'gear',
  'tool',
] as const;

/** Группа инвентаря */
export type InventoryGroup = (typeof INVENTORY_GROUPS)[number];

/**
 * Тратится ли предмет: отмечен расходуемым либо это зелье или еда — у них
 * отметка бывает не проставлена. Эффекта «при применении» мало: он есть и у
 * жезла с зарядами, а жезл остаётся у персонажа.
 *
 * @param item - предмет инвентаря
 * @returns `true` у расходника
 */
function isConsumableItem(item: DnDGameItem): boolean {
  return (
    Boolean(item.consumable)
    || item.equipmentCategory === POTION_EQUIPMENT_CATEGORY
    || item.equipmentCategory === FOOD_EQUIPMENT_CATEGORY
  );
}

/**
 * Группа, в которой лист показывает предмет. Одно правило и для раскладки, и
 * для перестановки: предмет двигают только внутри своей группы.
 *
 * Боеприпасы проверяются раньше оружия: магические стрелы приходят
 * записью-оружием.
 *
 * @param item - предмет инвентаря
 * @returns ключ группы
 */
export function getInventoryGroup(item: DnDGameItem): InventoryGroup {
  if (isAmmunitionItem(item)) {
    return 'ammunition';
  }

  if (item.type === 'weapon') {
    return isRangedWeapon(item) ? 'rangedWeapon' : 'meleeWeapon';
  }

  if (item.type === 'tool') {
    return 'tool';
  }

  if (item.type === 'equipment' && resolveArmorCategory(item)) {
    return 'armor';
  }

  return isConsumableItem(item) ? 'consumable' : 'gear';
}
