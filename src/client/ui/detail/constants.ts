import { ITEM_TYPE_ICONS, SPELL_ICON } from '@vtt/shared/system/dnd.js';

import { WINDOW_TAB_CONTENT_CLASS } from '../actor/constants';

/** Вид записи в окне просмотра и в форме правки */
export interface DetailKind {
  /** Значок (`tabler:…`) на месте картинки, когда её нет; в шапке не стоит */
  icon: string;
  /** Подпись над названием: «Оружие», «Заклинание» */
  label: string;
}

/** Виды записей, у которых есть окно просмотра */
export const DETAIL_KINDS = {
  weapon: { icon: 'tabler:sword', label: 'Оружие' },
  equipment: { icon: 'tabler:shield', label: 'Снаряжение' },
  tool: { icon: ITEM_TYPE_ICONS.tool, label: 'Инструмент' },
  spell: { icon: SPELL_ICON, label: 'Заклинание' },
  species: { icon: 'tabler:user', label: 'Вид' },
  subspecies: { icon: 'tabler:user', label: 'Подвид' },
  class: { icon: 'tabler:users-group', label: 'Класс' },
  background: { icon: 'tabler:book-2', label: 'Предыстория' },
  feat: { icon: 'tabler:star', label: 'Черта' },
  feature: { icon: 'tabler:list-details', label: 'Умение' },
  speciesTrait: { icon: 'tabler:user', label: 'Особенность вида' },
  glossary: { icon: 'tabler:vocabulary', label: 'Глоссарий' },
  condition: { icon: 'tabler:activity-heartbeat', label: 'Состояние' },
  effect: { icon: 'tabler:bolt', label: 'Эффект' },
  creatureAction: { icon: 'tabler:swords', label: 'Действие' },
  creatureTrait: { icon: 'tabler:list-details', label: 'Особенность' },
} as const satisfies Record<string, DetailKind>;

/** Название в шапке, пока у новой записи его не ввели */
export const DETAIL_UNTITLED = 'Без названия';

/** Бейдж «контент из SRD» в шапке окна */
export const DETAIL_SRD_LABEL = 'SRD';

/**
 * Тело окна: шапка и вкладки стоят на месте, листается только содержимое.
 * Потолок высоты поднят до высоты экрана: шапка и кнопки у окна записи лежат
 * в теле, и со штатными 90% высоты под кнопками высокого окна оставалась бы
 * пустота. За экран окно не выйдет — это ограничивает само приложение.
 */
export const DETAIL_WINDOW_UI = {
  body: 'flex max-h-[100vh] flex-col overflow-hidden p-0',
};

/** Элементы шапки, двойной клик по которым не сворачивает окно */
export const HEADER_CONTROLS_SELECTOR =
  'button, input, textarea, select, [contenteditable]';

/** Рамка с подложкой слева от названия: отделяет картинку от фона окна */
export const DETAIL_IMAGE_FRAME_CLASS =
  'flex size-14 shrink-0 items-center justify-center rounded-lg border border-primary/30 bg-elevated p-1 text-primary';

/** Колонка, занимающая остаток высоты окна */
export const DETAIL_COLUMN_CLASS = 'flex min-h-0 flex-1 flex-col';

/**
 * Прокручиваемое содержимое окна. Отступ справа — под полосу прокрутки, чтобы
 * она не лежала на рамках плиток.
 */
export const DETAIL_SCROLL_CLASS = `min-h-0 flex-1 pr-1 ${WINDOW_TAB_CONTENT_CLASS}`;

/** Вкладки окна записи: ряд закреплён, под ним листается содержимое */
export const DETAIL_TABS_UI = {
  list: 'mb-3',
  content: DETAIL_SCROLL_CLASS,
};

/** Тон значения в плитке показателя */
export type DetailStatTone =
  'default' | 'primary' | 'danger' | 'healing' | 'info' | 'magic';

/** Цвет значения плитки по тону */
export const DETAIL_STAT_TONE_CLASS: Record<DetailStatTone, string> = {
  default: 'text-highlighted',
  primary: 'text-primary',
  danger: 'text-danger-muted',
  healing: 'text-healing',
  info: 'text-info-muted',
  magic: 'text-magic-muted',
};
