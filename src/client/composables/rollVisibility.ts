/**
 * Кому виден бросок. Видимость в приложении — общие переключатели чата, а не
 * свойство сообщения. Пока сервер бросает кубики, переключатели могли
 * вернуться на место, поэтому выбранное запоминается и ставится на время
 * отправки.
 *
 * @module client/composables/rollVisibility
 */

import type { ChatSendOptions } from '@vtt/shared';

import type { RollVisibility } from '../ui/actor/diceRollTypes';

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
 * Переключатели чата для выбора в окне броска.
 *
 * @param choice - кому виден бросок
 * @returns переключатели
 */
export function toRollVisibilitySwitches(
  choice: RollVisibility,
): RollVisibilitySwitches {
  return {
    isPrivateRoll: choice === 'private',
    isGmOnlyRoll: choice === 'gm',
  };
}

/**
 * Выбор окна броска по переключателям: спасбросок после скрытого каста
 * открывается тоже скрытым.
 *
 * @param visibility - переключатели
 * @returns кому виден бросок
 */
export function toRollVisibilityChoice(
  visibility: RollVisibilitySwitches,
): RollVisibility {
  if (visibility.isGmOnlyRoll) {
    return 'gm';
  }

  return visibility.isPrivateRoll ? 'private' : 'public';
}

/**
 * Видимость текстового сообщения. Переключатели приложение применяет только к
 * броскам, поэтому строка об итоге скрытого броска скрывается сама: её видят
 * автор и мастера.
 *
 * @param visibility - какой должна быть видимость
 * @returns параметры отправки текста
 */
export function buildTextVisibilityOptions(
  visibility: RollVisibilitySwitches,
): Pick<ChatSendOptions, 'gmOnly'> {
  return visibility.isGmOnlyRoll || visibility.isPrivateRoll
    ? { gmOnly: true }
    : {};
}

/**
 * Контекст действия с видимостью. Разбор целей идёт через ожидания, а
 * переключатели окна стоят на месте, только пока зовётся его обработчик, —
 * видимость запоминается на входе.
 *
 * @param context - контекст действия
 * @param chatStore - стор чата
 * @returns контекст, видимость в котором уже не изменится
 */
export function withContextVisibility<
  Context extends { visibility?: RollVisibilitySwitches },
>(
  context: Context,
  chatStore: RollVisibilitySwitches,
): Context & { visibility: RollVisibilitySwitches } {
  return {
    ...context,
    visibility: context.visibility ?? readRollVisibility(chatStore),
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
