/**
 * Смена своей картинки предмета и заклинания по просьбе модуля мира.
 *
 * У персонажа и существа предметы лежат в `equipment`, а заклинания — в
 * `spells`; у предмета с заклинанием внутри (запись «Мастерской», свиток)
 * картинка есть и у обёртки, и у самого заклинания. Приложение этих полей не
 * знает и зовёт методы контракта `setEntityItemImage` и `setItemImage`.
 *
 * Вход не мутируется: записи приезжают из сторов хоста.
 *
 * @module system/dnd/itemImage
 */

import type { BaseGameItem, SceneEntity } from '@vtt/shared';

import type { DnDGameItem } from './dndEntities.js';

import { hasInventory, isDndSceneEntity } from './entityGuards.js';
import { isDnDGameItem } from './itemSchemas.js';

/**
 * Копия предмета D&D с новой картинкой. Заклинание внутри предмета меняется
 * вместе с ним: иначе после сброса строка показала бы прежнюю картинку.
 *
 * @param item - предмет
 * @param image - адрес; `undefined` — убрать картинку
 * @returns копия предмета
 */
function withDndItemImage(
  item: DnDGameItem,
  image: string | undefined,
): DnDGameItem {
  return {
    ...item,
    image,
    ...(item.spellData ? { spellData: { ...item.spellData, image } } : {}),
  };
}

/**
 * Копия записи «Мастерской» с новой картинкой.
 *
 * @param item - запись
 * @param image - адрес; `undefined` — убрать картинку
 * @returns копия записи
 */
export function withItemImage(
  item: BaseGameItem,
  image: string | undefined,
): BaseGameItem {
  return isDnDGameItem(item)
    ? withDndItemImage(item, image)
    : { ...item, image };
}

/**
 * Копия персонажа или существа, где у предмета либо заклинания новая картинка.
 *
 * @param entity - сущность сцены
 * @param itemId - id предмета или заклинания в листе
 * @param image - адрес; `undefined` — убрать картинку
 * @returns копия сущности либо `null`, если такой записи в листе нет
 */
export function withEntityItemImage(
  entity: SceneEntity,
  itemId: string,
  image: string | undefined,
): SceneEntity | null {
  if (
    hasInventory(entity)
    && entity.equipment.some((item) => item.id === itemId)
  ) {
    const updatedEntity: typeof entity = {
      ...entity,
      equipment: entity.equipment.map((item) =>
        item.id === itemId ? withDndItemImage(item, image) : item,
      ),
    };

    return updatedEntity;
  }

  if (
    isDndSceneEntity(entity)
    && entity.spells?.some((spell) => spell.id === itemId)
  ) {
    const updatedEntity: SceneEntity & { spells: typeof entity.spells } = {
      ...entity,
      spells: entity.spells.map((spell) =>
        spell.id === itemId ? { ...spell, image } : spell,
      ),
    };

    return updatedEntity;
  }

  return null;
}
