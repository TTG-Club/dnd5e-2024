/** Классы слотов вкладок Nuxt UI, которые задаёт стиль */
export interface SystemTabsUi {
  root?: string;
  list?: string;
  indicator?: string;
  trigger?: string;
  label?: string;
  content?: string;
}

/**
 * Фирменный стиль вкладок приложения: золотая капсула с подсветкой выбранной
 * вкладки, в узком месте ряд листается вбок. Классы повторяют `BRAND_TABS_UI`
 * хоста (`@/shared_ui/components/brandTabsConsts`): сам компонент `BrandTabs`
 * в контракт хоста не входит (README, § «Чего не хватает», п. 7), а вкладки
 * окон системы должны выглядеть как вкладки «Настроить сцену». При правке
 * сверять с хостом — иначе окна системы и приложения разойдутся.
 */
export const BRAND_TABS_UI = {
  root: '@container',
  list: 'scrollbar-hide shrink-0 scroll-px-10 gap-1 overflow-x-auto rounded-full border border-primary/25 bg-default/50 p-1 backdrop-blur-sm',
  indicator:
    'rounded-full bg-primary/15 shadow-none ring-1 ring-primary/50 ring-inset',
  trigger:
    'min-w-fit flex-1 shrink-0 justify-center rounded-full px-3 font-serif tracking-wider whitespace-nowrap text-muted hover:text-default data-[state=active]:text-primary @lg:px-4 @3xl:px-6',
  label: 'text-clip',
} as const satisfies SystemTabsUi;

/**
 * Обычный стиль вкладок Nuxt UI с одной добавкой: в узком месте ряд
 * листается вбок, а не сжимает подписи до «Осн…»
 */
export const PLAIN_TABS_UI = {
  list: 'scrollbar-hide overflow-x-auto',
  trigger: 'min-w-fit shrink-0',
} as const satisfies SystemTabsUi;

/** Слоты, которые стиль может задавать, — по ним складываются классы */
export const SYSTEM_TABS_UI_SLOTS = [
  'root',
  'list',
  'indicator',
  'trigger',
  'label',
  'content',
] as const satisfies ReadonlyArray<keyof SystemTabsUi>;

/** Селектор выбранной вкладки внутри ряда (разметка Reka UI) */
export const TABS_ACTIVE_TAB_SELECTOR = '[role="tab"][data-state="active"]';

/** Допуск в пикселях при проверке «ряд долистан до края»: размеры бывают дробными */
export const TABS_SCROLL_EDGE_TOLERANCE = 1;

/** Доля видимой ширины ряда, на которую листает стрелка */
export const TABS_SCROLL_STEP = 0.7;

/** Подписи стрелок прокрутки ряда вкладок (для экранного диктора) */
export const TABS_SCROLL_LABELS = {
  start: 'Прокрутить вкладки влево',
  end: 'Прокрутить вкладки вправо',
} as const;

/** Иконки стрелок прокрутки ряда вкладок */
export const TABS_SCROLL_ICONS = {
  start: 'tabler:chevron-left',
  end: 'tabler:chevron-right',
} as const;

/**
 * Классы стрелок прокрутки — те же, что у `BrandTabs` хоста
 * (`BRAND_TABS_SCROLL_UI`). Обёртка — липкий элемент нулевой ширины внутри
 * ряда: прилипает к краю видимой части и не сдвигает вкладки, когда стрелка
 * появляется или пропадает. Кнопка лежит на градиенте под цвет капсулы,
 * чтобы вкладки под ней гасли.
 */
export const TABS_SCROLL_UI = {
  startHolder: 'sticky left-0 z-10 -mr-1 w-0 shrink-0 self-stretch',
  endHolder: 'sticky right-0 z-10 -ml-1 w-0 shrink-0 self-stretch',
  startFade:
    'absolute -inset-y-1 -left-1 flex items-center bg-linear-to-r from-default from-60% to-transparent pr-6 pl-1',
  endFade:
    'absolute -inset-y-1 -right-1 flex items-center justify-end bg-linear-to-l from-default from-60% to-transparent pr-1 pl-6',
  button:
    'flex size-7 items-center justify-center rounded-full text-primary transition-colors hover:bg-primary/15',
  icon: 'size-4',
} as const;
