/**
 * Что значит закрыть окно спасброска: отказ по цели (только у своего окна без
 * запроса, и тогда — с подтверждением), возврат к карточке запроса или
 * обычное закрытие.
 *
 * @module system/dnd/client/saveWindowClose
 */

/** Откуда открыто окно спасброска */
export type SaveWindowOrigin =
  /** Своё окно без запроса: закрыть его — отказаться от спасброска цели */
  | 'own'
  /**
   * Окно по чужому запросу (с карточки или «за адресата»): закрыть — только
   * спрятать, запрос ждёт на карточке
   */
  | 'request';

/** Что делает закрытие окна спасброска */
export type SaveWindowCloseMeaning = 'declineAfterConfirm' | 'keepRequest';

/**
 * Что делает закрытие окна спасброска по тому, откуда оно открыто.
 *
 * @param origin - откуда открыто окно
 * @returns отказ после подтверждения либо возврат к карточке
 */
export function resolveSaveWindowCloseMeaning(
  origin: SaveWindowOrigin,
): SaveWindowCloseMeaning {
  return origin === 'own' ? 'declineAfterConfirm' : 'keepRequest';
}

/** Как окно броска отвечает на попытку закрыться (крестик, Escape, щелчок мимо) */
export type RollWindowCloseStep =
  /** Закрыться как обычно */
  | 'close'
  /** Не закрываться, а спросить подтверждение отказа */
  | 'askConfirm'
  /** Подтверждение уже открыто: закрытие значит «вернуться к броску» */
  | 'backToRoll';

/** Состояние окна броска в момент попытки закрыться */
export interface RollWindowCloseState {
  /** Закрытие окна — отказ, и он требует подтверждения */
  confirmRequired: boolean;
  /** Бросок уже сделан (или исход засчитан) — отказа нет */
  hasRolled: boolean;
  /** Отказ или отмена уже приняты (кнопка «Отказаться», подтверждение) */
  closeAccepted: boolean;
  /** Подтверждение отказа сейчас на экране */
  confirming: boolean;
}

/**
 * Решает, что делать с попыткой закрыть окно броска. Явные кнопки
 * («Отказаться», бросок) закрывают окно сами и подтверждения не ждут; оно
 * нужно только там, где отказ неочевиден, — у закрытия своего окна
 * спасброска.
 *
 * @param state - состояние окна
 * @returns закрыться, спросить подтверждение или вернуться к броску
 */
export function resolveRollWindowCloseStep(
  state: RollWindowCloseState,
): RollWindowCloseStep {
  if (!state.confirmRequired || state.hasRolled || state.closeAccepted) {
    return 'close';
  }

  // Escape или крестик на открытом подтверждении — «вернуться к броску»
  return state.confirming ? 'backToRoll' : 'askConfirm';
}
