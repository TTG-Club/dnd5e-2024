/**
 * Вкладки окна эффекта. Шаги раскладки (`listEffectFormSteps`) решает движок;
 * здесь — только то, как шаги разложены по вкладкам и что вкладка показывает
 * отметкой, не открываясь.
 *
 * Шаг раскладки `trigger` в окне делится надвое: главные выборы (как
 * действует, на кого ложится, в какой момент) стоят над вкладками, потому что
 * от них зависит сам набор вкладок, а их подробности — на вкладке
 * «Применение».
 */

import type {
  ActiveEffect,
  EffectFormLayout,
  EffectFormStep,
  InertEffectField,
} from '@vtt/shared/system/dnd.js';

import { listEffectListTriggers } from '@vtt/shared/system/dnd.js';

/** Вкладки окна эффекта в порядке показа */
export const EFFECT_FORM_TAB_KEYS = [
  'application',
  'save',
  'changes',
  'duration',
  'events',
  'description',
] as const;

/**
 * Вкладка окна эффекта:
 * - `application` — подробности применения, ауры и цена ресурсом;
 * - `save` — спасбросок и урон при срабатывании;
 * - `changes` — что эффект меняет;
 * - `duration` — срок и способ снять эффект;
 * - `events` — срабатывания по событиям и заряды;
 * - `description` — описание и редкие настройки окна.
 */
export type EffectFormTabKey = (typeof EFFECT_FORM_TAB_KEYS)[number];

/** Подписи вкладок: короткие, чтобы ряд помещался в капсулу */
export const EFFECT_FORM_TAB_LABELS: Record<EffectFormTabKey, string> = {
  application: 'Применение',
  save: 'Спасбросок',
  changes: 'Что меняет',
  duration: 'Срок',
  events: 'События',
  description: 'Описание',
};

/** Подпись вкладки `save`, когда спасброска в этом месте нет и остался урон */
export const EFFECT_FORM_DAMAGE_TAB_LABEL = 'Урон';

/** Подпись вкладки `application`, когда на ней только настройки ауры */
export const EFFECT_FORM_AURA_TAB_LABEL = 'Аура';

/** Значок вкладки `application`, когда на ней только настройки ауры */
export const EFFECT_FORM_AURA_TAB_ICON = 'tabler:circle-dashed';

/** Значки вкладок */
export const EFFECT_FORM_TAB_ICONS: Record<EffectFormTabKey, string> = {
  application: 'tabler:bolt',
  save: 'tabler:shield-half',
  changes: 'tabler:adjustments',
  duration: 'tabler:hourglass',
  events: 'tabler:repeat',
  description: 'tabler:notes',
};

/** Значок вкладки `save`, когда на ней только урон */
export const EFFECT_FORM_DAMAGE_TAB_ICON = 'tabler:flame';

/** Вкладка, которая есть в любом месте окна: с неё окно открывается, если других нет */
export const EFFECT_FORM_FALLBACK_TAB: EffectFormTabKey = 'description';

/** Подпись и значок вкладки */
export interface EffectFormTabAppearance {
  label: string;
  icon: string;
}

/** Шаги раскладки, которые лежат на вкладке; пусто — вкладка есть всегда */
const TAB_STEPS: Record<EffectFormTabKey, readonly EffectFormStep[]> = {
  application: ['trigger'],
  save: ['save', 'damage'],
  changes: ['modifiers'],
  duration: ['duration'],
  events: ['triggers'],
  description: [],
};

/** Срок «пока не снимут»: у такого эффекта отметки срока на вкладке нет */
const PERMANENT_DURATION_TYPE = 'permanent';

/** Вкладка, на которой правят поле, не работающее в этом месте */
export const INERT_FIELD_TABS: Record<InertEffectField, EffectFormTabKey> = {
  activation: 'application',
  landingCondition: 'application',
  variant: 'application',
  effectTarget: 'application',
  aura: 'application',
  areaTrigger: 'application',
  pay: 'application',
  applySave: 'save',
  successOutcome: 'save',
  damageParts: 'save',
  conditionImmunities: 'changes',
  saveOverride: 'changes',
  duration: 'duration',
  recurringDamage: 'events',
  recurringSave: 'events',
  consumeOn: 'events',
  charges: 'events',
  triggers: 'events',
};

/**
 * Отметка вкладки: число — сколько записей в списке вкладки, `true` — раздел
 * включён или заполнен, `false` и `0` — отметки нет.
 */
export type EffectFormTabMark = number | boolean;

/**
 * Есть ли над вкладками хотя бы один главный выбор: способ действия, доставка
 * или момент срабатывания зоны и ауры.
 *
 * @param layout - раскладка окна
 * @returns `true`, если выбирать есть из чего
 */
export function hasEffectDeliveryChoice(layout: EffectFormLayout): boolean {
  return (
    layout.activationModes.length > 0
    || layout.deliveryOptions.length > 1
    || layout.showTrigger
  );
}

/**
 * Настроено ли применение или аура: то, ради чего вкладку «Применение»
 * открывают первой. Цена ресурсом, условие наложения и вариант к такому не
 * относятся — они нужны редко.
 *
 * @param layout - раскладка окна
 * @param effect - черновик эффекта
 * @returns `true`, если на вкладке есть главные настройки
 */
export function hasEffectApplicationDetails(
  layout: EffectFormLayout,
  effect: ActiveEffect,
): boolean {
  const hasActivation =
    layout.activationModes.length > 0
    && (layout.showActivationCounter || effect.activation !== undefined);

  return (
    hasActivation || (layout.showAuraSettings && effect.aura !== undefined)
  );
}

/**
 * Есть ли что показать на вкладке «Применение».
 *
 * @param layout - раскладка окна
 * @param effect - черновик эффекта
 * @returns `true`, если на вкладке есть хотя бы одна настройка
 */
export function hasEffectApplicationSettings(
  layout: EffectFormLayout,
  effect: ActiveEffect,
): boolean {
  return (
    hasEffectApplicationDetails(layout, effect)
    || layout.showPay
    || layout.showLandingCondition
    || layout.showVariant
  );
}

/**
 * На вкладке «Применение» только настройки ауры: тогда она так и называется.
 *
 * @param layout - раскладка окна
 * @param effect - черновик эффекта
 * @returns `true`, если вкладку стоит назвать «Аура»
 */
export function isEffectAuraTab(
  layout: EffectFormLayout,
  effect: ActiveEffect,
): boolean {
  return (
    layout.showAuraSettings
    && effect.aura !== undefined
    && effect.activation === undefined
    && !layout.showPay
  );
}

/**
 * Вкладки, которые есть смысл показать при этих шагах раскладки. Вкладка без
 * единого шага не показывается, как раньше не показывался сам шаг.
 *
 * @param steps - шаги раскладки в порядке показа
 * @param hasApplication - есть ли настройки на вкладке «Применение»: у шага
 *   `trigger` бывают одни главные выборы, а они стоят над вкладками
 * @returns вкладки в порядке показа
 */
export function listEffectFormTabs(
  steps: readonly EffectFormStep[],
  hasApplication: boolean,
): EffectFormTabKey[] {
  return EFFECT_FORM_TAB_KEYS.filter((tab) => {
    if (tab === 'application' && !hasApplication) {
      return false;
    }

    const tabSteps = TAB_STEPS[tab];

    return (
      tabSteps.length === 0 || tabSteps.some((step) => steps.includes(step))
    );
  });
}

/**
 * Вкладки, с которых окно открывать не стоит: первым экраном они ничего не
 * говорят об эффекте. «Применение» — когда на нём одна цена ресурсом и редкие
 * настройки; «Спасбросок» — когда спасброска и урона в этом месте нет и
 * вкладка только объясняет, как их получить.
 *
 * @param layout - раскладка окна
 * @param effect - черновик эффекта
 * @returns вкладки, которые при открытии пропускаются
 */
export function listSecondaryEffectFormTabs(
  layout: EffectFormLayout,
  effect: ActiveEffect,
): EffectFormTabKey[] {
  const secondary: EffectFormTabKey[] = [];

  if (!hasEffectApplicationDetails(layout, effect)) {
    secondary.push('application');
  }

  if (!layout.showSave && !layout.showTriggerDamage) {
    secondary.push('save');
  }

  return secondary;
}

/**
 * Вкладка, с которой открывается окно: первая из тех, что говорят об эффекте
 * по существу.
 *
 * @param tabs - вкладки в порядке показа
 * @param secondaryTabs - вкладки, с которых окно открывать не стоит
 * @returns вкладка либо `undefined`, если вкладок нет
 */
export function resolveInitialEffectFormTab(
  tabs: readonly EffectFormTabKey[],
  secondaryTabs: readonly EffectFormTabKey[],
): EffectFormTabKey | undefined {
  return tabs.find((tab) => !secondaryTabs.includes(tab)) ?? tabs[0];
}

/**
 * Отметки вкладок: что в эффекте уже настроено. По ним видно содержимое окна,
 * не открывая каждую вкладку.
 *
 * @param effect - черновик эффекта
 * @returns отметка каждой вкладки
 */
export function resolveEffectFormTabMarks(
  effect: ActiveEffect,
): Record<EffectFormTabKey, EffectFormTabMark> {
  return {
    application: false,
    save:
      effect.applySave !== undefined || (effect.damageParts ?? []).length > 0,
    changes: effect.changes.length + effect.flags.length,
    duration: effect.duration.type !== PERMANENT_DURATION_TYPE,
    events: listEffectListTriggers(effect).length,
    description: effect.description.trim() !== '',
  };
}

/**
 * Отметка вкладки числом: сколько записей в её списке.
 *
 * @param mark - отметка вкладки
 * @returns число либо `null`, если отметка не число или записей нет
 */
export function readEffectFormTabCount(mark: EffectFormTabMark): number | null {
  return typeof mark === 'number' && mark > 0 ? mark : null;
}

/**
 * Подпись и значок вкладки. Две вкладки называются по тому, что на них
 * осталось: «Спасбросок» без спасброска — «Урон», «Применение» с одной
 * аурой — «Аура».
 *
 * @param tab - вкладка
 * @param isDamageOnly - на вкладке `save` только урон
 * @param isAuraOnly - на вкладке `application` только настройки ауры
 * @returns подпись и значок
 */
export function resolveEffectFormTabAppearance(
  tab: EffectFormTabKey,
  isDamageOnly: boolean,
  isAuraOnly: boolean,
): EffectFormTabAppearance {
  if (tab === 'save' && isDamageOnly) {
    return {
      label: EFFECT_FORM_DAMAGE_TAB_LABEL,
      icon: EFFECT_FORM_DAMAGE_TAB_ICON,
    };
  }

  if (tab === 'application' && isAuraOnly) {
    return {
      label: EFFECT_FORM_AURA_TAB_LABEL,
      icon: EFFECT_FORM_AURA_TAB_ICON,
    };
  }

  return {
    label: EFFECT_FORM_TAB_LABELS[tab],
    icon: EFFECT_FORM_TAB_ICONS[tab],
  };
}

/**
 * Вкладки, на которых лежат неработающие в этом месте настройки.
 *
 * @param fields - неработающие поля
 * @returns вкладки с предупреждением
 */
export function listEffectFormTabWarnings(
  fields: readonly InertEffectField[],
): Set<EffectFormTabKey> {
  return new Set(fields.map((field) => INERT_FIELD_TABS[field]));
}
