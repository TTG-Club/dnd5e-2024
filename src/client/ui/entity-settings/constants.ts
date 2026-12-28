import type { TokenDispositionSetting } from '@vtt/shared';
import type { FeatSenseKind, HpDisplayMode } from '@vtt/shared/system/dnd.js';

import { TOKEN_SIZE_OPTIONS } from '@/core/tokenConsts';

import {
  TOKEN_SETTINGS_LABELS,
  TOKEN_VISION_ANGLE_MAX,
  TOKEN_VISION_ANGLE_PRESETS,
} from '../actor/constants';

/** Цвет выбранного сегмента: обычный выбор либо смысловой (отношение токена) */
export type SegmentedTone = 'primary' | 'success' | 'warning' | 'danger';

/** Вариант сегментного выбора */
export interface SegmentedOption<TValue> {
  value: TValue;
  label: string;
  /** Пояснение по наведению: то, что не влезло в короткую подпись */
  description?: string;
  /** Цвет выбранного сегмента; не задан — основной */
  tone?: SegmentedTone;
}

/** Классы выбранного сегмента по его цвету */
export const SEGMENT_ACTIVE_CLASSES: Record<SegmentedTone, string> = {
  primary: 'border-primary/60 bg-primary/15 text-primary',
  success: 'border-success/60 bg-success/15 text-success-muted',
  warning: 'border-warning/60 bg-warning/15 text-warning-muted',
  danger: 'border-danger/60 bg-danger/15 text-danger-muted',
};

/** Классы невыбранного сегмента */
export const SEGMENT_INACTIVE_CLASS =
  'border-default/50 bg-elevated/30 text-muted hover:border-accented hover:text-toned';

/** Сегменты набором по содержимому: переносятся, когда не влезают */
export const SEGMENT_FLOW_CLASS = 'flex flex-wrap gap-1';

/**
 * Сегменты ровной сеткой: три в ряд в узком окне и шесть в широком. Ширину
 * меряем у строки настройки (контейнерный запрос), а не у экрана — окно
 * настроек растягивают и сужают независимо от размера экрана
 */
export const SEGMENT_GRID_CLASS =
  'grid w-full grid-cols-3 gap-1 @md:grid-cols-6';

/**
 * Рамка группы настроек. Одна на группу строк, блок вкладки и карточку списка:
 * окна системы должны читаться одним столбцом одинаковых блоков
 */
export const SETTINGS_FRAME_CLASS =
  'rounded-lg border border-default/50 bg-elevated/20';

/** Разделители между строками внутри рамки группы настроек */
export const SETTINGS_GROUP_DIVIDER_CLASS = 'divide-y divide-default/50';

/** Вкладка окна настроек: подпись, значок и имя слота с содержимым */
export interface EntitySettingsTab {
  label: string;
  icon: string;
  slot: 'main' | 'appearance' | 'image' | 'vision' | 'light';
}

/**
 * Вкладки окна настроек — одни у персонажа и существа. Каждая про одно:
 * правила листа, вид токена на сцене, его картинка, зрение и свет.
 */
export const ENTITY_SETTINGS_TABS: EntitySettingsTab[] = [
  {
    label: TOKEN_SETTINGS_LABELS.tabMain,
    icon: 'tabler:adjustments-horizontal',
    slot: 'main',
  },
  {
    label: TOKEN_SETTINGS_LABELS.tabAppearance,
    icon: 'tabler:chess',
    slot: 'appearance',
  },
  {
    label: TOKEN_SETTINGS_LABELS.tabImage,
    icon: 'tabler:photo',
    slot: 'image',
  },
  {
    label: TOKEN_SETTINGS_LABELS.tabVision,
    icon: 'tabler:eye',
    slot: 'vision',
  },
  {
    label: TOKEN_SETTINGS_LABELS.tabLighting,
    icon: 'tabler:bulb',
    slot: 'light',
  },
];

/**
 * Окно настроек. Тело само не прокручивается: шапка и ряд вкладок стоят на
 * месте, листается только содержимое вкладки (`ENTITY_SETTINGS_TABS_UI`).
 * Минимальной высоты у тела нет: с ней в низком окне оно не сжималось и
 * вылезало за рамку
 */
export const ENTITY_SETTINGS_MODAL_UI = {
  content: 'max-w-2xl',
  body: 'flex flex-col overflow-hidden',
};

/** Колонка внутри тела окна: шапка, вкладки и растянутое содержимое */
export const ENTITY_SETTINGS_COLUMN_CLASS = 'flex min-h-0 flex-1 flex-col';

/**
 * Содержимое вкладки занимает остаток высоты окна и листается само. Отступ
 * справа — под полосу прокрутки, чтобы она не лежала на рамках групп
 */
export const ENTITY_SETTINGS_TABS_UI = {
  content: 'min-h-0 flex-1 overflow-y-auto pr-1',
};

/** Размеры токена: подпись короткая, клетки — в пояснении по наведению */
export const TOKEN_SIZE_SEGMENTS: ReadonlyArray<SegmentedOption<number>> =
  TOKEN_SIZE_OPTIONS.map((option) => ({
    value: option.value,
    label: option.label,
    description: option.description,
  }));

/** Отношение токена; цвет сегмента тот же, что у кольца токена на сцене */
export const TOKEN_DISPOSITION_SEGMENTS: ReadonlyArray<
  SegmentedOption<TokenDispositionSetting>
> = [
  {
    value: 'friendly',
    label: TOKEN_SETTINGS_LABELS.dispositionFriendly,
    tone: 'success',
  },
  {
    value: 'neutral',
    label: TOKEN_SETTINGS_LABELS.dispositionNeutral,
    tone: 'warning',
  },
  {
    value: 'hostile',
    label: TOKEN_SETTINGS_LABELS.dispositionHostile,
    tone: 'danger',
  },
];

/**
 * Виды ХП над токеном — одни и те же у персонажа и существа. `undefined` —
 * свой вид не выбран, токен показывает ХП как задано для мира.
 */
export const TOKEN_HP_DISPLAY_SEGMENTS: ReadonlyArray<
  SegmentedOption<HpDisplayMode | undefined>
> = [
  {
    value: undefined,
    label: TOKEN_SETTINGS_LABELS.hpWorld,
  },
  {
    value: 'bar',
    label: TOKEN_SETTINGS_LABELS.hpBar,
  },
  {
    value: 'text',
    label: TOKEN_SETTINGS_LABELS.hpState,
  },
  {
    value: 'none',
    label: TOKEN_SETTINGS_LABELS.hpHidden,
  },
];

/** Быстрые углы обзора; полный круг подписан словом, а не числом */
export const TOKEN_VISION_ANGLE_SEGMENTS: ReadonlyArray<
  SegmentedOption<number>
> = TOKEN_VISION_ANGLE_PRESETS.map((preset) => ({
  value: preset,
  label:
    preset >= TOKEN_VISION_ANGLE_MAX
      ? TOKEN_SETTINGS_LABELS.visionAngleFull
      : `${preset}°`,
}));

/** Шаг ползунка масштаба картинки внутри токена */
export const TOKEN_TEXTURE_SCALE_STEP = 0.05;

/**
 * Размеры превью на вкладке картинки: меньше, чем у приложения, — превью
 * делит вкладку с ползунками, и «Громадный» токен обязан влезать в поле целиком
 */
export const TOKEN_IMAGE_PREVIEW_SIZE = { base: 110, max: 180 };

/** Сторона мини-токена в шапке окна настроек, px */
export const HEADER_TOKEN_SIZE = 60;

/**
 * Точечный фон превью картинки: на нём видно прозрачные места. Цвет точек —
 * переменная темы, классом Tailwind его не задать
 */
export const TOKEN_IMAGE_PREVIEW_BACKDROP_STYLE = {
  backgroundImage: 'radial-gradient(var(--ui-text-muted) 1px, transparent 1px)',
  backgroundSize: '10px 10px',
};

/** Поле схемы угла обзора в её собственных единицах */
export const VISION_DIAL_VIEW_BOX = '0 0 48 48';

/** Центр схемы угла обзора в её собственных единицах */
export const VISION_DIAL_CENTER = 24;

/** Радиус круга обзора на схеме */
export const VISION_DIAL_RADIUS = 20;

/** Сектор на схеме смотрит вверх: «вперёд» — это вверх */
export const VISION_DIAL_FORWARD_DEGREES = -90;

/** Радиус точки-наблюдателя в центре схемы */
export const VISION_DIAL_EYE_RADIUS = 2.5;

/** Плотность заливки видимого сектора на схеме */
export const VISION_DIAL_FILL_OPACITY = 0.35;

/** Значки кнопки обозревателя файлов: свернуть и открыть */
export const TOKEN_IMAGE_BROWSER_ICONS = {
  opened: 'tabler:chevron-up',
  closed: 'tabler:folder-open',
};

/** Сторона схемы угла обзора, px */
export const VISION_DIAL_SIZE = 48;

/** Пояснения к особым чувствам вкладки «Зрение» */
export const SENSE_HINTS: Record<FeatSenseKind, string> = {
  blindsight:
    'Видит без глаз: в темноте, сквозь туман, невидимых и спрятавшихся, даже '
    + 'ослеплённым. Мешает только полное укрытие. Действует в бросках атаки, при '
    + 'поиске и показывает фишки на карте; само место вокруг них не открывает',
  truesight:
    'Видит в темноте, сквозь магическую тьму и невидимых. Стены, туман и '
    + 'слепота ему мешают. Действует в бросках атаки, при поиске и показывает '
    + 'фишки на карте; само место вокруг них не открывает',
  tremorsense:
    'Чувствует, где стоит существо на той же поверхности. Зрением по правилам '
    + 'не считается: в бросках не участвует, это справка на листе',
};
