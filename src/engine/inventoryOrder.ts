/**
 * Порядок предметов в инвентаре.
 *
 * Своего поля порядка у предмета нет: порядок — это место предмета в массиве
 * `equipment` листа. Лист показывает предметы группами, но внутри группы они
 * идут так же, как в массиве, поэтому перестановка в массиве и есть
 * перестановка в списке.
 */

import type { DnDGameItem } from './dndEntities.js';

import { itemCostInCopper } from './purchase.js';

/** Куда встаёт перенесённый предмет относительно предмета-ориентира */
export type InventoryDropPosition = 'before' | 'after';

/**
 * Переставляет предмет инвентаря к другому предмету — перед ним или после.
 *
 * Остальные предметы порядка не меняют. Массив собирается заново, исходный не
 * трогается: инвентарь приходит из стора хоста.
 *
 * @param equipment - инвентарь листа
 * @param itemId - предмет, который переносят
 * @param targetItemId - предмет-ориентир
 * @param position - встать перед ориентиром или после него
 * @returns инвентарь в новом порядке; `undefined`, если переставлять нечего —
 *   предмета или ориентира нет, это один и тот же предмет либо он уже стоит
 *   на этом месте
 */
export function moveInventoryItem<Item extends { id: string }>(
  equipment: readonly Item[],
  itemId: string,
  targetItemId: string,
  position: InventoryDropPosition,
): Item[] | undefined {
  if (itemId === targetItemId) {
    return undefined;
  }

  const moved = equipment.find((item) => item.id === itemId);

  if (!moved) {
    return undefined;
  }

  const rest = equipment.filter((item) => item.id !== itemId);
  const targetIndex = rest.findIndex((item) => item.id === targetItemId);

  if (targetIndex === -1) {
    return undefined;
  }

  const insertIndex = position === 'before' ? targetIndex : targetIndex + 1;

  const reordered = [
    ...rest.slice(0, insertIndex),
    moved,
    ...rest.slice(insertIndex),
  ];

  const isSameOrder = reordered.every(
    (item, index) => item.id === equipment[index]?.id,
  );

  return isSameOrder ? undefined : reordered;
}

/** Порядок показа инвентаря; `manual` — как предметы расставил игрок */
export const INVENTORY_SORT_MODES = [
  'manual',
  'name',
  'weight',
  'cost',
] as const;

/** Порядок показа инвентаря */
export type InventorySortMode = (typeof INVENTORY_SORT_MODES)[number];

/** Сравнение названий: по-русски, без учёта регистра, числа — по величине */
const NAME_COLLATOR = new Intl.Collator('ru', {
  numeric: true,
  sensitivity: 'base',
});

/**
 * Раскладывает предметы для показа: по имени — от А до Я, по весу и цене — от
 * большего к меньшему. Вес и цена берутся за единицу, как в строке листа:
 * иначе строка прыгала бы под курсором при каждом «плюс один».
 *
 * Это только вид списка — сам инвентарь не меняется, и ручной порядок
 * возвращается вместе с режимом `manual`. Равные предметы остаются в нём же.
 *
 * @param items - предметы одной группы в порядке инвентаря
 * @param mode - порядок показа
 * @param getWeight - вес, показанный в строке предмета
 * @returns новый массив в нужном порядке
 */
export function sortInventoryItems<
  Item extends Pick<DnDGameItem, 'name' | 'cost'>,
>(
  items: readonly Item[],
  mode: InventorySortMode,
  getWeight: (item: Item) => number,
): Item[] {
  switch (mode) {
    case 'name':
      return [...items].sort((left, right) =>
        NAME_COLLATOR.compare(left.name, right.name),
      );
    case 'weight':
      return [...items].sort(
        (left, right) => getWeight(right) - getWeight(left),
      );
    case 'cost':
      return [...items].sort(
        (left, right) =>
          itemCostInCopper(right.cost) - itemCostInCopper(left.cost),
      );
    default:
      return [...items];
  }
}
