/** Что форме предмета делать при закрытии её окна */
export interface ItemFormCloseActions {
  /** Правится ли уже существующая запись, а не создаётся новая */
  isEditing: () => boolean;
  /** Сохраняет запись и закрывает форму */
  save: () => void;
  /** Закрывает форму без сохранения */
  discard: () => void;
}

/**
 * Собирает обработчик закрытия окна формы крестиком: правка записи при этом
 * сохраняется, а недосозданная запись отбрасывается.
 *
 * @param actions - действия формы
 * @returns обработчик нового состояния открытости окна
 */
export function createItemFormCloseHandler(
  actions: ItemFormCloseActions,
): (isModalOpen: boolean) => void {
  return (isModalOpen) => {
    if (isModalOpen) {
      return;
    }

    if (actions.isEditing()) {
      actions.save();
    } else {
      actions.discard();
    }
  };
}
