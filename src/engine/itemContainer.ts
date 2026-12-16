/**
 * Контейнеры D&D: что считается мешком и сколько в него влезает.
 *
 * Само содержимое мешка хранит ядро (хранилище `ItemStorage`), а система
 * отвечает только на правила 2024 года: предмет — контейнер или нет, и
 * поместится ли в него ещё один предмет по весу.
 *
 * @module system/dnd/itemContainer
 */

import type {
  BaseGameItem,
  ItemStorage,
  ItemStorageFitInput,
  ItemStorageVerdict,
} from '@vtt/shared';

import type { ItemContainer } from './dndEntities.js';

import { z } from 'zod';

import { generateId, isRecord } from '@vtt/shared';

import { formatWeight } from './carryingCapacity.js';

/**
 * Допуск сравнения весов: дробные фунты складываются с хвостом плавающей точки
 * (0,1 × 3 = 0,30000000000000004), и ровно полный мешок иначе считался бы
 * переполненным.
 */
const WEIGHT_EPSILON = 1e-9;

/**
 * Схема поля `container` предмета. Числа через `coerce`: паки компендиума
 * хранят числа и строками (`"30"`), как и вес предмета.
 */
export const ItemContainerSchema = z.object({
  capacityWeight: z.coerce.number().nonnegative().optional(),
  weightless: z.boolean().optional(),
});

/**
 * Мешок набора снаряжения: без вместимости. Набор — это рюкзак вместе с тем,
 * что к нему приторочено, и всё его содержимое обязано в него лечь.
 */
const KIT_CONTAINER: ItemContainer = {};

/**
 * Есть ли у предмета состав набора («Набор путешественника»). Такой предмет —
 * мешок и без поля `container`: открывается окном, а внутри лежит его состав.
 * Проверяется только наличие списка — сами позиции разбирает `readKitContents`.
 *
 * @param item - предмет в сырой форме
 * @returns `true`, если у предмета непустой состав
 */
function hasKitContents(item: object): boolean {
  return (
    'contents' in item
    && Array.isArray(item.contents)
    && item.contents.length > 0
  );
}

/**
 * Читает поле контейнера у предмета в нейтральной форме.
 *
 * @param item - предмет
 * @returns описание контейнера либо `undefined`, если предмет не контейнер
 *   или поле испорчено
 */
export function readItemContainer(
  item: BaseGameItem,
): ItemContainer | undefined {
  if ('container' in item) {
    const parsed = ItemContainerSchema.safeParse(item.container);

    if (parsed.success) {
      return parsed.data;
    }
  }

  return hasKitContents(item) ? KIT_CONTAINER : undefined;
}

/**
 * Может ли предмет стать мешком (у него есть поле контейнера).
 *
 * @param item - предмет
 * @returns `true`, если предмет — контейнер
 */
export function isContainerItem(item: BaseGameItem): boolean {
  return readItemContainer(item) !== undefined;
}

/** Префикс id хранилища мешка */
const STORAGE_ID_PREFIX = 'storage';

/**
 * Выдаёт `storageId` каждому контейнеру в инвентаре, у которого его ещё нет.
 *
 * Зачем: ядро открывает мешок без `storageId` через «взять + положить», а
 * «положить» снимает «надет» — надетый рюкзак слетел бы при первом открытии.
 * С готовым `storageId` ядро просто заводит хранилище и лист не трогает.
 *
 * id выводится из id предмета, а не случаен: нормализация идёт и на сервере
 * перед записью, и на клиенте над копией, и случайный id расходился бы между
 * ними. У предмета без id (черновик формы) — случайный.
 *
 * Мутирует список на месте — так устроена нормализация сущности (контракт
 * `VttSystem.normalizeActor` / `normalizeCreature`).
 *
 * @param equipment - инвентарь сущности в сырой форме (не массив — ничего не делает)
 */
export function assignContainerStorageIds(equipment: unknown): void {
  if (!Array.isArray(equipment)) {
    return;
  }

  for (const entry of equipment) {
    if (
      !isRecord(entry)
      || typeof entry.storageId === 'string'
      || !(
        ItemContainerSchema.safeParse(entry.container).success
        || hasKitContents(entry)
      )
    ) {
      continue;
    }

    entry.storageId =
      typeof entry.id === 'string' && entry.id.length > 0
        ? `${STORAGE_ID_PREFIX}_${entry.id}`
        : generateId(STORAGE_ID_PREFIX);
  }
}

/**
 * Вес стопки предмета в фунтах. Испорченный вес или количество считаются
 * нулём: иначе один `NaN` сделал бы мешок «бездонным» — любое сравнение с ним
 * ложно.
 *
 * @param item - предмет
 * @returns вес × количество
 */
function getStackWeight(item: BaseGameItem): number {
  const total = item.weight * item.quantity;

  return Number.isFinite(total) && total > 0 ? total : 0;
}

/** Поиск хранилища по id: стор хранилищ хоста на клиенте */
export type ItemStorageLookup = (storageId: string) => ItemStorage | undefined;

/**
 * Вес предметов, лежащих прямо в хранилище (без содержимого вложенных
 * мешков): столько занято его вместимости. Тем же счётом берётся вес мешков
 * из состава набора (`planKitFill`) — правило «испорченный вес — ноль» одно.
 *
 * @param items - предметы хранилища либо любой другой список предметов
 * @returns сумма «вес × количество»
 */
export function getStorageItemsWeight(items: readonly BaseGameItem[]): number {
  return items.reduce((sum, item) => sum + getStackWeight(item), 0);
}

/**
 * Хранилища мешков, которые несёт сущность, вглубь: мешок в рюкзаке, колчан
 * в мешке. Каждое хранилище — один раз: у копии персонажа мешки могут
 * ссылаться на то же хранилище, что и у оригинала. Верхний мешок засчитывается,
 * только если его хранилище и правда у этой сущности — иначе копия несла бы
 * чужой груз. Запертое хранилище хост отдаёт без содержимого, и внутрь него
 * обход не заглядывает сам собой.
 *
 * @param items - инвентарь сущности
 * @param carrierId - id сущности, которая несёт мешки
 * @param lookup - поиск хранилища по id
 * @param skipBag - мешок, в который не заходить (вместе со всем вложенным)
 * @returns хранилища в порядке обхода
 */
function collectCarriedStorages(
  items: readonly BaseGameItem[],
  carrierId: string,
  lookup: ItemStorageLookup,
  skipBag: (bag: BaseGameItem) => boolean,
): ItemStorage[] {
  const visited = new Set<string>();
  const reached: ItemStorage[] = [];

  /**
   * Заходит в мешки из списка, вглубь.
   *
   * @param bagItems - предметы, среди которых ищутся мешки
   * @param isTopLevel - список — инвентарь сущности, а не хранилище
   */
  function enterBags(
    bagItems: readonly BaseGameItem[],
    isTopLevel: boolean,
  ): void {
    for (const item of bagItems) {
      const storageId = item.storageId;

      if (storageId === undefined || visited.has(storageId) || skipBag(item)) {
        continue;
      }

      const storage = lookup(storageId);

      if (!storage) {
        continue;
      }

      const isCarriedHere =
        storage.location.kind === 'entity'
        && storage.location.entityId === carrierId;

      if (isTopLevel && !isCarriedHere) {
        continue;
      }

      visited.add(storageId);
      reached.push(storage);
      enterBags(storage.items, false);
    }
  }

  enterBags(items, true);

  return reached;
}

/**
 * Вес содержимого мешков, которые несёт сущность, — то, что добавляется к
 * весу самого инвентаря.
 *
 * Обход свой, а не «всё вглубь» из стора хоста: содержимое мешка с
 * «Содержимое не весит» (Сумка хранения) не весит ни на каком уровне
 * вложенности, а сам такой мешок весит как обычный предмет.
 *
 * @param items - инвентарь сущности
 * @param carrierId - id сущности, которая несёт мешки
 * @param lookup - поиск хранилища по id
 * @returns вес содержимого в фунтах
 */
export function getCarriedContainersWeight(
  items: readonly BaseGameItem[],
  carrierId: string,
  lookup: ItemStorageLookup,
): number {
  return collectCarriedStorages(
    items,
    carrierId,
    lookup,
    (bag) => readItemContainer(bag)?.weightless === true,
  ).reduce((sum, storage) => sum + getStorageItemsWeight(storage.items), 0);
}

/** Предмет, который лежит в мешке сущности, вместе с этим мешком */
export interface CarriedStorageItem {
  /** Предмет */
  item: BaseGameItem;
  /** Хранилище, где он лежит прямо сейчас */
  storage: ItemStorage;
}

/**
 * Всё, что сущность несёт в мешках, на любой глубине: стрелы в колчане, колчан
 * в рюкзаке. Нужно тому, что берётся «из сумки» без переноса в инвентарь, —
 * боеприпасам выстрела. Мешки «Содержимое не весит» сюда входят: вес тут ни
 * при чём, предметы в них при себе.
 *
 * @param items - инвентарь сущности
 * @param carrierId - id сущности, которая несёт мешки
 * @param lookup - поиск хранилища по id
 * @returns предметы из мешков в порядке обхода
 */
export function listCarriedStorageItems(
  items: readonly BaseGameItem[],
  carrierId: string,
  lookup: ItemStorageLookup,
): CarriedStorageItem[] {
  return collectCarriedStorages(items, carrierId, lookup, () => false).flatMap(
    (storage) => storage.items.map((item) => ({ item, storage })),
  );
}

/**
 * Подпись заполненности мешка: «12 / 30» или «12» без вместимости.
 *
 * @param item - предмет-мешок
 * @param storage - его хранилище; нет — мешок ещё не открывали, он пуст
 * @returns подпись в фунтах без единицы измерения
 */
export function formatContainerFill(
  item: BaseGameItem,
  storage: ItemStorage | undefined,
): string {
  const used = formatWeight(storage ? getStorageItemsWeight(storage.items) : 0);

  const capacity = readItemContainer(item)?.capacityWeight;

  return capacity === undefined ? used : `${used} / ${formatWeight(capacity)}`;
}

/**
 * Влезет ли предмет в хранилище по весу.
 *
 * Считается вес всего, что уже лежит в хранилище, плюс вес кладущейся стопки
 * против вместимости мешка. Пускать ли мешок в мешок, решает ядро
 * (`canStorageHoldStorages`) до этого вызова, здесь это не повторяется. Если
 * пустило, вложенный мешок считается весом самого мешка: его содержимое лежит
 * в другом хранилище, а читать хранилища на сервере хост системам пока не
 * даёт. Нет мешка или
 * вместимости — влезает всё: сундук и куча на земле не ограничены.
 *
 * @param input - хранилище, предмет-мешок и кладущийся предмет
 * @returns `{ ok: true }` или отказ с причиной для игрока
 */
export function canStoreItem(input: ItemStorageFitInput): ItemStorageVerdict {
  const capacity = input.container
    ? readItemContainer(input.container)?.capacityWeight
    : undefined;

  if (capacity === undefined) {
    return { ok: true };
  }

  const totalWeight =
    getStorageItemsWeight(input.storage.items) + getStackWeight(input.item);

  if (totalWeight <= capacity + WEIGHT_EPSILON) {
    return { ok: true };
  }

  return {
    ok: false,
    reason: `«${input.item.name}» не влезет в «${input.storage.name}»: будет ${formatWeight(totalWeight)} фнт. при вместимости ${formatWeight(capacity)} фнт.`,
  };
}
