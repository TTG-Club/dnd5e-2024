import { SPELL_COMPONENT_SHORT_LABELS } from '@vtt/shared/system/dnd.js';

/**
 * Маппинг редкости предмета на CSS-класс рамки карточки.
 * Используется в EquipmentCardContent и ToolCardContent.
 */
export const RARITY_BORDER_CLASSES: Record<string, string> = {
  'common': 'border-accented/50',
  'uncommon': 'border-success/40',
  'rare': 'border-info/40',
  'very-rare': 'border-primary/40',
  'legendary': 'border-warning/40',
  'artifact': 'border-error/40',
};

/** Класс рамки по умолчанию (нет редкости или «none») */
export const RARITY_BORDER_DEFAULT = 'border-accented/50';

/** Подписи карточки заклинания в чате */
export const SPELL_CARD_LABELS = {
  /** Значок концентрации — буквой, ряд от него не растёт */
  concentrationBadge: 'К',
  /** Значок ритуала */
  ritualBadge: 'Р',
  /** Приставка длительности, когда заклинание требует концентрации */
  concentrationPrefix: 'Концентрация, ',
  /** Компоненты по-русски: вербальный, соматический, материальный */
  componentVerbal: SPELL_COMPONENT_SHORT_LABELS.verbal,
  componentSomatic: SPELL_COMPONENT_SHORT_LABELS.somatic,
  componentMaterial: SPELL_COMPONENT_SHORT_LABELS.material,
  castingTimePrefix: 'Время:',
  durationPrefix: 'Длительность:',
  componentsPrefix: 'Компоненты:',
  damagePrefix: 'Урон:',
  higherLevelsPrefix: 'На высших кругах:',
  error: 'Ошибка отображения карточки заклинания',
} as const;

/**
 * Подписи карточки особенности в чате. Карточка одна на два вида записи —
 * черту и особенность, и мета-строка называет, какая из них пришла в чат.
 */
export const FEATURE_CARD_LABELS = {
  kindFeat: 'Черта',
  kindFeature: 'Особенность',
  error: 'Ошибка отображения карточки особенности',
} as const;

/** Подписи карточки предыстории в чате */
export const BACKGROUND_CARD_LABELS = {
  kind: 'Предыстория',
  error: 'Ошибка отображения карточки предыстории',
} as const;
