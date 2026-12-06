/**
 * Круглая кнопка в шапке окна системы. Повторяет кнопки «свернуть» и «закрыть»,
 * которые ядро рисует в той же шапке (`UDraggableModal`), один в один: кнопки
 * стоят в одном ряду, и любая разница в размере, форме или подложке бросается
 * в глаза.
 */
export const WINDOW_HEADER_BUTTON_CLASS =
  'flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-default/50 bg-elevated/30 text-muted transition-colors hover:bg-accented/50 hover:text-highlighted';

/** Значок внутри круглой кнопки шапки окна — того же размера, что у ядра */
export const WINDOW_HEADER_ICON_CLASS = 'h-5 w-5';

/** Подпись кнопки «Поделиться в чат» в шапке окна — та же, что у ядра */
export const SHARE_TO_CHAT_LABEL = 'Поделиться в чат';

/** Значок кнопки «Поделиться в чат» — тот же, что у ядра */
export const SHARE_TO_CHAT_ICON = 'tabler:message-share';
