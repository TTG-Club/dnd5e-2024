/**
 * Кому виден бросок. Видимость в приложении — общие переключатели чата, а не
 * свойство сообщения. Пока сервер бросает кубики, переключатели могли
 * вернуться на место, поэтому выбранное запоминается и ставится на время
 * отправки.
 *
 * @module client/composables/rollVisibility
 */

/** Переключатели видимости броска в сторе чата */
export interface RollVisibilitySwitches {
  isPrivateRoll: boolean;
  isGmOnlyRoll: boolean;
}

/**
 * Запоминает нынешние переключатели.
 *
 * @param chatStore - стор чата
 * @returns копия переключателей
 */
export function readRollVisibility(
  chatStore: RollVisibilitySwitches,
): RollVisibilitySwitches {
  return {
    isPrivateRoll: chatStore.isPrivateRoll,
    isGmOnlyRoll: chatStore.isGmOnlyRoll,
  };
}

/**
 * Выполняет отправку с нужной видимостью и возвращает переключатели на место.
 *
 * @param chatStore - стор чата
 * @param visibility - какой должна быть видимость
 * @param send - синхронная отправка
 * @returns что вернула отправка
 */
export function withRollVisibility<Result>(
  chatStore: RollVisibilitySwitches,
  visibility: RollVisibilitySwitches,
  send: () => Result,
): Result {
  const previous = readRollVisibility(chatStore);

  chatStore.isPrivateRoll = visibility.isPrivateRoll;
  chatStore.isGmOnlyRoll = visibility.isGmOnlyRoll;

  try {
    return send();
  } finally {
    chatStore.isPrivateRoll = previous.isPrivateRoll;
    chatStore.isGmOnlyRoll = previous.isGmOnlyRoll;
  }
}
