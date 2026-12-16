/**
 * Боеприпасы, которые сущность несёт в мешках: стрелы в колчане, болты в
 * подсумке.
 *
 * Содержимое мешков хранит ядро (хранилища), а не лист, поэтому стрелковое
 * оружие видит их только через этот запас: инвентарь листа плюс предметы
 * мешков на любой глубине. Тратится такой боеприпас тоже у ядра — командой
 * «потратить из хранилища», лист его не переписывает.
 */

import type { ItemStorage } from '@vtt/shared';
import type { DnDGameItem } from '@vtt/shared/system/dnd.js';

import { getItemStorageService } from '@/core/api/itemStorageService';
import { buildItemStorageFailureToast } from '@/core/itemStorageRequest';
import {
  isDnDGameItem,
  listCarriedStorageItems,
} from '@vtt/shared/system/dnd.js';

import { useSystemToastStore } from '../stores/systemToastStore';
import { EQUIPMENT_MENU_LABELS } from '../ui/actor/constants';

/** Предмет D&D из мешка сущности вместе с мешком */
interface CarriedBagItem {
  item: DnDGameItem;
  storage: ItemStorage;
}

/**
 * Предметы D&D из мешков сущности. Предмет с тем же id, что и в инвентаре,
 * пропускается: боеприпас ищется по id, и двойник подменил бы собой
 * предмет листа.
 *
 * @param entityId - сущность, которая несёт мешки
 * @param equipment - её инвентарь
 * @returns предметы мешков в порядке обхода
 */
function readCarriedBagItems(
  entityId: string,
  equipment: readonly DnDGameItem[],
): CarriedBagItem[] {
  const service = getItemStorageService();
  const inventoryIds = new Set(equipment.map((entry) => entry.id));

  return listCarriedStorageItems(equipment, entityId, (storageId) =>
    service.getStorage(storageId),
  ).flatMap(({ item, storage }) =>
    isDnDGameItem(item) && !inventoryIds.has(item.id)
      ? [{ item, storage }]
      : [],
  );
}

/**
 * Запас боеприпасов сущности: инвентарь, а за ним — всё из её мешков. Отдавать
 * функциям движка, которые ищут боеприпас (`listLoadableAmmunition`,
 * `findWeaponAmmunition`, …). Записывать в лист — только инвентарь: предметы
 * мешков в нём не лежат.
 *
 * @param entityId - сущность
 * @param equipment - её инвентарь
 * @returns инвентарь и предметы мешков
 */
export function buildAmmunitionPool(
  entityId: string,
  equipment: readonly DnDGameItem[],
): DnDGameItem[] {
  return [
    ...equipment,
    ...readCarriedBagItems(entityId, equipment).map(({ item }) => item),
  ];
}

/**
 * Мешок, в котором лежит боеприпас, — для подписи в меню и для траты.
 *
 * @param entityId - сущность
 * @param equipment - её инвентарь
 * @param itemId - боеприпас
 * @returns хранилище мешка либо `undefined`, если боеприпас в инвентаре или
 *   его нет
 */
export function findAmmunitionBag(
  entityId: string,
  equipment: readonly DnDGameItem[],
  itemId: string,
): ItemStorage | undefined {
  return readCarriedBagItems(entityId, equipment).find(
    ({ item }) => item.id === itemId,
  )?.storage;
}

/**
 * Тратит один боеприпас из мешка у ядра. Отказ (мешок заперли, стрелу
 * забрали другим окном) — уведомлением: выстрел уже сделан, а стрела не
 * списалась.
 *
 * @param storageId - мешок
 * @param itemId - боеприпас
 */
export async function consumeBagAmmunition(
  storageId: string,
  itemId: string,
): Promise<void> {
  const outcome = await getItemStorageService().consumeItem({
    storageId,
    itemId,
    quantity: 1,
  });

  if (!outcome.ok) {
    useSystemToastStore().add(
      buildItemStorageFailureToast(
        outcome,
        EQUIPMENT_MENU_LABELS.ammunitionSpendRefused,
      ),
    );
  }
}
