/**
 * Мешки в инвентаре листа: открыть окно хранилища и показать заполненность.
 *
 * Хранилища — сущность ядра: окно, стор и сервер у хоста. Система решает
 * только, какой предмет — мешок (`isContainerItem`), и как его заполненность
 * читается по правилам D&D (вместимость, «содержимое не весит»).
 */

import type { BaseGameItem } from '@vtt/shared';

import { getItemStorageService } from '@/core/api/itemStorageService';
import { buildItemStorageFailureToast } from '@/core/itemStorageRequest';
import { useItemStorageStore } from '@/stores/itemStorageStore';
import { isStorageItem } from '@vtt/shared';
import {
  formatContainerFill,
  isContainerItem,
} from '@vtt/shared/system/dnd.js';

import { useSystemToastStore } from '../stores/systemToastStore';
import {
  EQUIPMENT_CONTAINER_LABELS,
  EQUIPMENT_KIT_LABELS,
  EQUIPMENT_KIT_LEFT_OUTSIDE_ICON,
} from '../ui/actor/constants';

/**
 * Мешок ли предмет: уже есть хранилище или предмет — контейнер по правилам.
 *
 * @param item - предмет инвентаря
 * @returns `true`, если у предмета есть «Открыть»
 */
export function isContainerRow(item: BaseGameItem): boolean {
  return isStorageItem(item, isContainerItem);
}

/**
 * Открытие мешков и подпись их заполненности для листа.
 *
 * @returns подпись заполненности и открытие мешка
 */
export function useContainerItems(): {
  getContainerFillLabel: (item: BaseGameItem) => string;
  openContainer: (entityId: string, itemId: string) => Promise<void>;
  stowIntoContainer: (
    entityId: string,
    bagItemId: string,
    items: readonly BaseGameItem[],
  ) => Promise<void>;
} {
  const itemStorageStore = useItemStorageStore();
  const toastStore = useSystemToastStore();

  /**
   * Подпись «12 / 30» для плитки мешка. Хранилища ещё нет — мешок пуст.
   *
   * @param item - предмет-мешок
   * @returns подпись в фунтах
   */
  function getContainerFillLabel(item: BaseGameItem): string {
    const storage = item.storageId
      ? itemStorageStore.getStorage(item.storageId)
      : undefined;

    return formatContainerFill(item, storage);
  }

  /**
   * Открывает окно мешка. Хранилище, если его ещё нет, заводит сервер; отказ
   * показывается тостом словами ядра или пояснением системы.
   *
   * @param entityId - сущность, в чьём инвентаре мешок
   * @param itemId - предмет-мешок
   */
  async function openContainer(
    entityId: string,
    itemId: string,
  ): Promise<void> {
    const outcome = await getItemStorageService().openContainerItem(
      entityId,
      itemId,
    );

    if (!outcome.ok) {
      toastStore.add(
        buildItemStorageFailureToast(
          outcome,
          EQUIPMENT_CONTAINER_LABELS.openRefusedTitle,
        ),
      );
    }
  }

  /**
   * Складывает предметы инвентаря в мешок из того же инвентаря и открывает его
   * окно — игрок сразу видит, что внутри.
   *
   * Хранилище мешка заводит сервер при открытии, другого пути у ядра нет,
   * поэтому сначала «открыть», потом переносы. Предметы идут по одному и по
   * порядку: что не влезло по вместимости, сервер не пускает, и оно остаётся в
   * инвентаре — об этом одно уведомление на всё, а не по тосту на предмет.
   *
   * @param entityId - сущность, в чьём инвентаре мешок и предметы
   * @param bagItemId - предмет-мешок
   * @param items - что положить в мешок
   */
  async function stowIntoContainer(
    entityId: string,
    bagItemId: string,
    items: readonly BaseGameItem[],
  ): Promise<void> {
    const service = getItemStorageService();
    const opened = await service.openContainerItem(entityId, bagItemId);

    if (!opened.ok) {
      toastStore.add(
        buildItemStorageFailureToast(
          opened,
          EQUIPMENT_CONTAINER_LABELS.openRefusedTitle,
        ),
      );

      return;
    }

    const storageId = opened.storageId;

    if (storageId === undefined) {
      return;
    }

    const leftOutside: string[] = [];

    for (const item of items) {
      const outcome = await service.moveItem({
        from: { kind: 'entity', entityId },
        to: { kind: 'storage', storageId },
        itemId: item.id,
      });

      if (!outcome.ok) {
        leftOutside.push(item.name);
      }
    }

    if (leftOutside.length > 0) {
      toastStore.add({
        title: EQUIPMENT_KIT_LABELS.leftOutsideTitle,
        description: `${EQUIPMENT_KIT_LABELS.leftOutsidePrefix}${leftOutside.join(', ')}`,
        color: 'warning',
        icon: EQUIPMENT_KIT_LEFT_OUTSIDE_ICON,
      });
    }
  }

  return { getContainerFillLabel, openContainer, stowIntoContainer };
}
