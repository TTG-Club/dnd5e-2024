/**
 * Наборы снаряжения: «Набор путешественника», «Набор исследователя подземелий».
 *
 * Набор в компендиуме — один предмет с перечнем того, что в нём лежит
 * (`contents`). На листе он открывается как мешок, и при первом открытии его
 * состав ложится внутрь — игрок видит рюкзак с вещами, а не строку с
 * описанием. Достать всё разом можно кнопкой окна хранилища.
 *
 * Здесь только правила: что считать набором и каким станет инвентарь. Сами
 * предметы по позициям собирает клиент из компендиума, а в мешок их кладёт
 * ядро (хранилища — его сущность).
 *
 * @module system/dnd/itemKit
 */

import type { BaseGameItem } from '@vtt/shared';

import type { DnDGameItem } from './dndEntities.js';
import type { StartingEquipmentItem } from './startingEquipment.js';

import { z } from 'zod';

import { generateId } from '@vtt/shared';

import { getStorageItemsWeight, isContainerItem } from './itemContainer.js';

/**
 * Позиция состава набора. Формат тот же, что у стартового снаряжения: сайт
 * выгружает оба списка одним кодом. Количество через `coerce` — паки хранят
 * числа и строками.
 */
const KitContentSchema = z.object({
  url: z.string().optional(),
  name: z.string().min(1),
  quantity: z.coerce.number().optional(),
  note: z.string().optional(),
  description: z.string().optional(),
});

/**
 * Читает состав набора у предмета.
 *
 * Испорченная позиция пропускается, а не роняет весь состав: одна строка без
 * названия не должна оставить игрока без остальных предметов набора.
 *
 * @param item - предмет
 * @returns позиции состава; пусто — предмет не набор либо уже наполнен
 */
export function readKitContents(item: BaseGameItem): StartingEquipmentItem[] {
  if (!('contents' in item) || !Array.isArray(item.contents)) {
    return [];
  }

  const contents: StartingEquipmentItem[] = [];

  for (const entry of item.contents) {
    const parsed = KitContentSchema.safeParse(entry);

    if (parsed.success) {
      contents.push(parsed.data);
    }
  }

  return contents;
}

/**
 * Набор ли предмет, который ещё не наполнен (у него есть состав). После
 * первого открытия состав с предмета снимается, и он остаётся обычным мешком.
 *
 * @param item - предмет
 * @returns `true`, если при открытии в предмет надо положить его состав
 */
export function isKitItem(item: BaseGameItem): boolean {
  return readKitContents(item).length > 0;
}

/** Каким станет инвентарь, когда набор откроют в первый раз */
export interface KitFillPlan {
  /** Новый инвентарь: набор стал мешком, его предметы стоят следом */
  equipment: DnDGameItem[];
  /** Набор-мешок, который надо открыть (у набора из стопки id новый) */
  kitItemId: string;
  /** Предметы, которые надо переложить из инвентаря в набор */
  contentItems: DnDGameItem[];
}

/**
 * Считает инвентарь для первого открытия набора.
 *
 * - Набор становится мешком без вместимости и теряет состав: второй раз
 *   наполнять его нечем.
 * - Мешок из состава (рюкзак) отдельным предметом не появляется: мешок в мешок
 *   ядро не кладёт, а рюкзаком служит сам набор. Его вес и остаётся весом
 *   набора — книжный вес набора считает и содержимое, а оно теперь весит само.
 * - Из стопки наборов открывается один: у каждого мешка своё хранилище.
 *
 * Предметы состава встают в инвентарь сразу за набором; в хранилище их
 * переносит клиент.
 *
 * @param equipment - инвентарь сущности
 * @param kitId - id набора в инвентаре
 * @param unpacked - предметы набора, уже собранные по его составу
 * @returns план либо `undefined`, если набора нет или он уже наполнен
 */
export function planKitFill(
  equipment: readonly DnDGameItem[],
  kitId: string,
  unpacked: readonly DnDGameItem[],
): KitFillPlan | undefined {
  const kitIndex = equipment.findIndex((owned) => owned.id === kitId);
  const kit = equipment[kitIndex];

  if (!kit || !isKitItem(kit)) {
    return undefined;
  }

  const bags = unpacked.filter((entry) => isContainerItem(entry));
  const contentItems = unpacked.filter((entry) => !isContainerItem(entry));
  const isStack = kit.quantity > 1;

  const opened: DnDGameItem = {
    ...kit,
    id: isStack ? generateId('eq') : kit.id,
    quantity: 1,
    weight: getStorageItemsWeight(bags),
    container: {},
  };

  Reflect.deleteProperty(opened, 'contents');

  // Хранилище по id предмета выдаёт нормализация: у отделённого от стопки
  // набора id новый, и унаследованный id хранилища связал бы его со стопкой
  if (isStack) {
    Reflect.deleteProperty(opened, 'storageId');
  }

  const remainingStack = isStack
    ? [{ ...kit, quantity: kit.quantity - 1 }]
    : [];

  return {
    equipment: [
      ...equipment.slice(0, kitIndex),
      ...remainingStack,
      opened,
      ...contentItems,
      ...equipment.slice(kitIndex + 1),
    ],
    kitItemId: opened.id,
    contentItems,
  };
}
