/**
 * Порядок предметов в инвентаре.
 *
 * Своего поля порядка у предмета нет: порядок — это место предмета в массиве
 * `equipment` листа. Лист показывает предметы группами, но внутри группы они
 * идут так же, как в массиве, поэтому перестановка в массиве и есть
 * перестановка в списке.
 */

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
