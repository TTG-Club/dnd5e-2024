/**
 * Значок предмета — один на строку инвентаря, кнопку панели быстрого доступа
 * и значок предмета, брошенного на карту.
 *
 * Живёт в движке, а не в UI: лист рисует его сам, а значок на карте рисует
 * ядро через контракт (`VttSystem.getItemIcon`). Две копии правила разошлись
 * бы, и предмет на земле выглядел бы не так, как в инвентаре.
 *
 * @module system/dnd/itemIcon
 */

import type { BaseGameItem } from '@vtt/shared';

import type { DnDGameItem, WeaponRangeType } from './dndEntities.js';

import {
  getEquipmentCategoryIcon,
  POTION_EQUIPMENT_CATEGORY,
} from './consts.js';
import { hasItemUseEffects } from './effectActivation.js';
import { isDnDGameItem } from './itemSchemas.js';
import weaponBaseTypes from './weapon-base-types.json';

/** Значок предмета с эффектами применения (свиток, масло) */
export const ITEM_USE_ICON = 'tabler:flask';

/**
 * Значки записей по типу предмета. Оружия и снаряжения здесь нет: у оружия
 * значок по дальности боя (`resolveWeaponIcon`), а у снаряжения его выбирает
 * категория (`getEquipmentCategoryIcon`).
 */
export const ITEM_TYPE_ICONS: Record<string, string> = {
  'trinket': 'tabler:diamond',
  'rod': 'tabler:wand',
  'ring': 'tabler:circle-dotted',
  'clothing': 'tabler:hanger',
  'wand': 'tabler:wand',
  'wondrous': 'tabler:sparkles',
  'vehicle-equipment': 'tabler:horse',
  'tool': 'tabler:tools',
  'spell': 'tabler:sparkles',
};

/**
 * Значок записи неизвестного типа. У снаряжения заглушка своя
 * (`getEquipmentCategoryIcon`): там она отвечает за категорию, а не за тип.
 */
export const DEFAULT_ITEM_TYPE_ICON = 'tabler:box';

/** Значок заклинания: строка листа, форма и кнопка панели быстрого доступа */
export const SPELL_ICON = 'tabler:wand';

/** Значок оружия ближнего боя: мечи, кинжалы, топоры, алебарды и прочее */
export const MELEE_WEAPON_ICON = 'tabler:sword';

/** Значок дальнобойного оружия: луки, арбалеты, пращи, огнестрел */
export const RANGED_WEAPON_ICON = 'tabler:bow';

/** Дальность боя по базовому типу — из справочника видов оружия */
const WEAPON_BASE_TYPE_RANGES = new Map(
  weaponBaseTypes.map((baseType) => [baseType.key, baseType.rangeType]),
);

/** Оружие, по которому выбирается значок: своя дальность и базовый тип */
export interface WeaponIconSource {
  /** Дальность боя самого оружия */
  rangeType?: WeaponRangeType;
  /** Базовый тип оружия — по нему дальность, если своей нет */
  baseType?: string;
}

/**
 * Значок предмета, не оружия. Предмет с эффектами применения (свиток, масло)
 * берёт значок применения: по категории он — «снаряжение приключенца» с
 * рюкзаком, и его было не узнать. Зелье с категорией «Зелье» узнаётся и так.
 *
 * @param item - предмет листа
 * @returns имя иконки в формате `tabler:*`
 */
export function resolveItemIcon(item: DnDGameItem): string {
  if (
    hasItemUseEffects(item)
    && item.equipmentCategory !== POTION_EQUIPMENT_CATEGORY
  ) {
    return ITEM_USE_ICON;
  }

  return item.type === 'equipment'
    ? getEquipmentCategoryIcon(item.equipmentCategory)
    : (ITEM_TYPE_ICONS[item.type] ?? DEFAULT_ITEM_TYPE_ICON);
}

/**
 * Дальнобойное ли оружие. Дальность берётся у самого оружия, а если её нет —
 * у его базового типа; неизвестная дальность считается ближним боем.
 *
 * @param weapon - дальность и базовый тип оружия
 * @returns `true` у лука, арбалета, пращи, огнестрела
 */
export function isRangedWeapon(weapon: WeaponIconSource): boolean {
  const rangeType =
    weapon.rangeType
    ?? (weapon.baseType
      ? WEAPON_BASE_TYPE_RANGES.get(weapon.baseType)
      : undefined);

  return rangeType === 'ranged';
}

/**
 * Значок оружия. Всего два: меч для ближнего боя и лук для дальнобойного
 * ({@link isRangedWeapon}).
 *
 * @param weapon - дальность и базовый тип оружия
 * @returns имя иконки в формате `tabler:*`
 */
export function resolveWeaponIcon(weapon: WeaponIconSource): string {
  return isRangedWeapon(weapon) ? RANGED_WEAPON_ICON : MELEE_WEAPON_ICON;
}

/**
 * Чем нарисовать запись на кнопке панели быстрого доступа: своя картинка, а
 * без неё значок. Слот ядра принимает и адрес картинки, и имя значка, а сам
 * адрес проверяет и приводит к полному ядро.
 *
 * @param record - предмет или заклинание
 * @param record.image - своя картинка записи
 * @param icon - значок записи без картинки
 * @returns адрес картинки либо имя значка
 */
export function resolveHotbarIcon(
  record: { image?: string },
  icon: string,
): string {
  return record.image?.trim() || icon;
}

/**
 * Значок предмета для ядра — тот же, что у строки инвентаря. Реализация
 * `VttSystem.getItemIcon`: ядро зовёт её на каждой перерисовке значков на
 * карте, поэтому только поиск по готовым таблицам.
 *
 * @param item - предмет в нейтральной форме
 * @returns имя иконки `tabler:*` либо `undefined` для предмета чужой системы
 */
export function getSceneItemIcon(item: BaseGameItem): string | undefined {
  if (!isDnDGameItem(item)) {
    return undefined;
  }

  return item.type === 'weapon'
    ? resolveWeaponIcon(item)
    : resolveItemIcon(item);
}
