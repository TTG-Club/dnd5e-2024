/**
 * Раскладка окна эффекта: какие шаги показывать там, откуда окно открыто.
 *
 * Один и тот же `ActiveEffect` живёт в разных местах — на персонаже, в
 * предмете, в оружии, в зоне, в записи состояния, — и в каждом месте работает
 * своё подмножество полей. Окно, показывающее все поля везде, и было причиной
 * путаницы: спасбросок на пассивной черте, длительность на кольце, «цель» у
 * зоны молча ничего не делали. Здесь, по месту и текущим настройкам эффекта,
 * решается, что имеет смысл, — чистыми функциями, которые проверяет тест.
 *
 * Правила сверены с рантаймом: пассивный сбор (`collectActiveEffects`),
 * наложение при попадании (`useTargetEffectResolution`), зоны и ауры
 * (`positionalEffects`), тики хода (`turnEffects`).
 */

import type {
  ActiveEffect,
  AreaEffectTrigger,
  EffectActivation,
  EffectActivationMode,
  EffectAura,
  EffectCharges,
  EffectEscape,
  EffectEscapeCheck,
  EffectSave,
  EffectSaveOutcome,
  EffectUseArea,
} from './activeEffectTypes.js';
import type { EffectPay, EffectPrice } from './effectPayTypes.js';
import type {
  EffectActionCost,
  EffectTrigger,
  EffectTriggerAction,
  EffectTriggerApplyConditionAction,
  EffectTriggerChoice,
  EffectTriggerEvent,
  EffectTriggerSave,
  EffectTriggerTurnOwner,
  EffectTriggerVariant,
  NestedEffectTrigger,
} from './effectTriggerTypes.js';
import type { AbilityType, SkillType } from './types.js';

import {
  DEFAULT_ACTIVATION_AMOUNT,
  DEFAULT_EFFECT_CHANGE_PRIORITY,
  EFFECT_ACTIVATION_MODES,
  isUseActivatedEffect,
  MAX_EFFECT_CHARGES,
  MIN_ACTIVATION_RANGE,
  MIN_ESCAPE_SKILL_DC,
  parseFormNumber,
  SOURCE_SAVE_DC,
  useAreaHasWidth,
} from './activeEffectTypes.js';
import { hasLastingEffectPayload } from './effectAutomation.js';
import { EffectCastRuleSchema } from './effectCastRuleTypes.js';
import { priceHasAmount } from './effectPayTypes.js';
import { mapEffectSaveDcs } from './effectSaveDc.js';
import { applyEffectStage, resolveEffectStageIndex } from './effectStages.js';
import {
  createEffectTriggerId,
  listEffectListTriggers,
  upgradeStaySaveEffect,
  writeEffectTriggers,
} from './effectTriggers.js';
import {
  AREA_RECIPIENT_TRIGGER_EVENTS,
  AREA_TRIGGER_RECIPIENT,
  CHOICE_RECIPIENT_TRIGGER_EVENTS,
  CHOICE_TRIGGER_RECIPIENT,
  CONDITION_LOST_TRIGGER_EVENTS,
  DAMAGE_DATA_TRIGGER_EVENTS,
  DAMAGE_TRIGGER_EVENTS,
  DEFAULT_EFFECT_TAG,
  DEFAULT_TRIGGER_AREA_RADIUS,
  DEFAULT_TRIGGER_ATTACK_ROLE,
  DEFAULT_TRIGGER_CHOICE_COUNT,
  DEFAULT_TRIGGER_CHOICE_RADIUS,
  DEFAULT_TRIGGER_VARIANT_LABEL,
  EFFECT_TRIGGER_TURN_OWNERS,
  HEALING_TRIGGER_EVENTS,
  isEffectTag,
  listTriggerBranches,
  MAX_TRIGGER_CHOICE_COUNT,
  MIN_TRIGGER_LIMIT_MAX,
  MOVEMENT_TRIGGER_EVENTS,
  NESTED_TRIGGER_EVENTS,
  OTHER_PARTY_TRIGGER_EVENTS,
  OWN_DEED_TRIGGER_EVENTS,
  PRESENCE_TRIGGER_EVENTS,
  SPELL_CAST_TRIGGER_EVENTS,
  triggerHasVariants,
  TURN_TRIGGER_EVENTS,
  WITNESS_TRIGGER_EVENTS,
} from './effectTriggerTypes.js';
import { writeTriggerCondition } from './triggerConditions.js';

/** Места, откуда открывается окно эффекта */
export const EFFECT_FORM_CONTEXTS = [
  'ownEffects',
  'feature',
  'item',
  'weapon',
  'spell',
  'creatureAction',
  'creatureTrait',
  'zone',
  'condition',
  'generic',
] as const;

/**
 * Место, откуда открыто окно эффекта:
 * - `ownEffects` — «Свои эффекты» персонажа или существа;
 * - `feature` — черта, предыстория, класс, вид (эффект копируется на персонажа,
 *   аура умения — «Аура защиты» паладина — излучается уже с него);
 * - `item` — снаряжение и инструменты (действует, пока надето, либо
 *   накладывается применением — зелье, стрела);
 * - `weapon` — оружие: на владельце или на цели при попадании;
 * - `spell` — заклинание: на цели, на заклинателе, аурой или зоной на месте
 *   шаблона;
 * - `creatureAction` — действие существа (на цели);
 * - `creatureTrait` — черта существа (на самом существе);
 * - `zone` — зона на сцене;
 * - `condition` — запись состояния мира;
 * - `generic` — место неизвестно (окно открыто без места): видно всё.
 */
export type EffectFormContext = (typeof EFFECT_FORM_CONTEXTS)[number];

/** Куда эффект доставляется */
export type EffectDelivery = 'carrier' | 'aura' | 'target' | 'zone';

/**
 * Что происходит при УСПЕШНОМ спасброске — одна настройка вместо трёх полей
 * (`applySave.onSuccess`, `applyOnSuccess`, `applyOnSuccessOnly`).
 */
export const EFFECT_SUCCESS_OUTCOMES = [
  'nothing',
  'halfDamage',
  'halfDamageWithEffect',
  'effectWithoutDamage',
  'onlyOnSuccess',
] as const;

/** Исход успешного спасброска */
export type EffectSuccessOutcome = (typeof EFFECT_SUCCESS_OUTCOMES)[number];

/** Почему спасбросок в текущей настройке недоступен */
export type EffectSaveUnavailableReason = 'stayTrigger' | 'onCarrier';

/** Поля, которые в месте окна ничего не делают */
export type InertEffectField =
  | 'activation'
  | 'landingCondition'
  | 'variant'
  | 'effectTarget'
  | 'aura'
  | 'areaTrigger'
  | 'applySave'
  | 'successOutcome'
  | 'damageParts'
  | 'recurringDamage'
  | 'recurringSave'
  | 'consumeOn'
  | 'duration'
  | 'conditionImmunities'
  | 'charges'
  | 'saveOverride'
  | 'pay'
  | 'triggers';

/** Вид действия срабатывания */
export type EffectTriggerActionType = EffectTriggerAction['type'];

/** Что ещё, кроме места, влияет на раскладку */
export interface EffectFormLayoutOptions {
  /**
   * Есть ли у заклинания область: без неё зоне на месте шаблона взяться неоткуда.
   * Не задано — считается, что есть (окно без этого знания доставку не прячет).
   */
  zoneAvailable?: boolean;
}

/** Раскладка окна эффекта для текущего места и настройки */
export interface EffectFormLayout {
  /** Место окна */
  context: EffectFormContext;
  /** Текущая доставка эффекта */
  delivery: EffectDelivery;
  /** Текущий момент срабатывания зоны или ауры */
  trigger: AreaEffectTrigger;
  /** Доступные доставки; одна — выбора нет */
  deliveryOptions: readonly EffectDelivery[];
  /** Выбор «пока внутри / при входе / при выходе» */
  showTrigger: boolean;
  /** Радиус и цели ауры */
  showAuraSettings: boolean;
  /** Спасбросок эффекта */
  showSave: boolean;
  /** Почему спасбросок недоступен (шаг показывается с подсказкой) */
  saveUnavailableReason: EffectSaveUnavailableReason | null;
  /** Варианты «при успехе»; пусто — выбор не показывается */
  successOutcomes: readonly EffectSuccessOutcome[];
  /** Выбор «при успехе» относится к спасброску действия, а не эффекта */
  successOutcomeForActionSave: boolean;
  /** Урон срабатывания */
  showTriggerDamage: boolean;
  /** Урон каждый ход */
  showRecurringDamage: boolean;
  /** Кнопка «Шаблон состояния» */
  showConditionPreset: boolean;
  /** Иммунитеты к состояниям */
  showConditionImmunities: boolean;
  /** Длительность */
  showDuration: boolean;
  /** Повторный спасбросок хода */
  showRecurringSave: boolean;
  /** Снятие после атаки */
  showConsumeOn: boolean;
  /**
   * События, на которые здесь работают срабатывания списка «Срабатывания»;
   * пусто — шага нет
   */
  triggerEvents: readonly EffectTriggerEvent[];
  /** Действия срабатываний списка, которые здесь работают */
  triggerActions: readonly EffectTriggerActionType[];
  /**
   * Чей ход выбирается у срабатываний начала и конца хода; один вариант —
   * выбора нет
   */
  triggerTurnOwners: readonly EffectTriggerTurnOwner[];
  /**
   * Условие наложения: эффект ложится ударом, заклинанием или входом в зону
   * и может не лечь
   */
  showLandingCondition: boolean;
  /** Вариант: эффект — одна из альтернатив каста или действия */
  showVariant: boolean;
  /**
   * Способы применения или включения эффекта в этом месте; пусто — эффект
   * здесь действует только постоянно
   */
  activationModes: readonly EffectActivationMode[];
  /** Применение или включение тратит счётчик листа */
  showActivationCounter: boolean;
  /**
   * Цена ресурсом: её платит тот, кто применяет, включает или колдует, —
   * поэтому она есть у заклинания, применения и переключателя. Эффект,
   * который действует постоянно, никто не «запускает», и платить некому
   */
  showPay: boolean;
  /**
   * Дальность применения «на цель»: эффект накладывается применением, и
   * цель можно выбрать дальше касания
   */
  showActivationRange: boolean;
  /** Эффект накладывается применением: доставки подписаны «при применении» */
  useActivated: boolean;
  /**
   * Переключатель «Работает» в шапке. У шаблона применения на листе и в умении
   * его нет: такой шаблон лежит выключенным всегда
   */
  showStatusToggle: boolean;
  /**
   * Ступени эффекта: каждая со своими модификаторами и флагами. Есть смысл
   * там, где эффект лежит на существе и живёт своей жизнью
   */
  showStages: boolean;
  /**
   * Действие, снимающее эффект («вырваться»). Есть смысл там же, где ступени:
   * снимать нечего у эффекта, который на существе не лежит
   */
  showEscape: boolean;
  /**
   * Заряды эффекта. Есть смысл там, где у эффекта вообще бывают срабатывания
   * и он ложится экземпляром на существо: заряд списывают из самого эффекта
   */
  showCharges: boolean;
  /**
   * «Провал спасброска — вместо этого успех» за ресурс. Работает там, где
   * эффект действует на своего носителя: его читает сбор эффектов носителя
   */
  showSaveOverride: boolean;
  /** Минимальная Сл спасброска (0 — «Сл источника») */
  minSaveDc: number;
  /** Есть где появиться зоне на месте шаблона (у заклинания есть область) */
  zoneAvailable: boolean;
}

/** Известные места окна — для проверки значения пропа */
const KNOWN_EFFECT_FORM_CONTEXTS: ReadonlySet<unknown> = new Set(
  EFFECT_FORM_CONTEXTS,
);

/** Доставки по месту окна: первая — доставка нового эффекта */
const CONTEXT_DELIVERIES: Record<EffectFormContext, readonly EffectDelivery[]> =
  {
    ownEffects: ['carrier', 'aura'],
    feature: ['carrier', 'aura'],
    item: ['carrier', 'aura'],
    weapon: ['carrier', 'target', 'aura'],
    spell: ['target', 'carrier', 'aura', 'zone'],
    creatureAction: ['target', 'carrier'],
    creatureTrait: ['carrier', 'aura'],
    zone: ['zone'],
    condition: ['carrier'],
    generic: ['carrier', 'target', 'aura'],
  };

/**
 * Доставки эффекта, который накладывается применением: копия ложится на
 * применившего (в том числе аурой) либо на выбранную цель.
 */
const USE_DELIVERIES: readonly EffectDelivery[] = ['carrier', 'target', 'aura'];

/** Доставки применения с областью: ещё и зона на месте шаблона */
const USE_AREA_DELIVERIES: readonly EffectDelivery[] = [
  ...USE_DELIVERIES,
  'zone',
];

/**
 * Способы применения и включения по месту окна. Эффект листа, умения и
 * предмета применяют кнопкой или включают переключателем.
 */
const CONTEXT_ACTIVATION_MODES: Partial<
  Record<EffectFormContext, readonly EffectActivationMode[]>
> = {
  ownEffects: EFFECT_ACTIVATION_MODES,
  feature: EFFECT_ACTIVATION_MODES,
  // Предмет применяют (зелье, стрела) и включают («Язык пламени» пылает по
  // командному слову) — пунктами меню предмета
  item: EFFECT_ACTIVATION_MODES,
  weapon: EFFECT_ACTIVATION_MODES,
  generic: EFFECT_ACTIVATION_MODES,
};

/** Места, где применение и включение тратят счётчик листа, а не заряды */
const ACTIVATION_COUNTER_CONTEXTS: ReadonlySet<EffectFormContext> = new Set([
  'ownEffects',
  'feature',
  'generic',
]);

/**
 * Способы применения и включения эффекта в месте окна.
 *
 * @param context - место окна
 * @returns способы; пусто — эффект здесь только постоянный
 */
export function listEffectActivationModes(
  context: EffectFormContext,
): readonly EffectActivationMode[] {
  return CONTEXT_ACTIVATION_MODES[context] ?? [];
}

/**
 * Накладывается ли эффект в этом месте применением.
 *
 * @param effect - эффект
 * @param context - место окна
 * @returns `true`, если применение здесь работает и выбрано
 */
function isUsedInContext(
  effect: ActiveEffect,
  context: EffectFormContext,
): boolean {
  return (
    isUseActivatedEffect(effect)
    && listEffectActivationModes(context).includes('use')
  );
}

/**
 * Доставки эффекта в месте окна: у применяемого — свои.
 *
 * @param effect - эффект
 * @param context - место окна
 * @returns доставки; первая — доставка нового эффекта
 */
function resolveContextDeliveries(
  effect: ActiveEffect,
  context: EffectFormContext,
): readonly EffectDelivery[] {
  if (!isUsedInContext(effect, context)) {
    return CONTEXT_DELIVERIES[context];
  }

  // Применение с областью может оставить зону на месте шаблона
  return effect.activation?.area ? USE_AREA_DELIVERIES : USE_DELIVERIES;
}

/**
 * Применение или включение для записи: пустой счётчик не пишется, расход — от
 * единицы, а без счётчика расход не нужен.
 *
 * @param activation - применение из черновика
 * @returns применение либо `undefined`
 */
function normalizeDraftActivation(
  activation: EffectActivation | undefined,
): EffectActivation | undefined {
  if (!activation) {
    return undefined;
  }

  const counter = activation.counter?.trim() || undefined;

  const amount = Math.trunc(
    parseFormNumber(activation.amount) ?? DEFAULT_ACTIVATION_AMOUNT,
  );

  const range = Math.trunc(parseFormNumber(activation.range) ?? 0);
  const exclusive = activation.exclusive?.trim() || undefined;
  const area = normalizeDraftUseArea(activation.area);

  return {
    mode: activation.mode,
    counter,
    amount: counter && amount > DEFAULT_ACTIVATION_AMOUNT ? amount : undefined,
    // Имя включения — только у переключателя: применение ничего не держит
    ...(activation.mode === 'toggle' && exclusive ? { exclusive } : {}),
    // Дальность — только у применения: переключатель ни на кого не ложится
    ...(activation.mode === 'use' && range >= MIN_ACTIVATION_RANGE
      ? { range }
      : {}),
    ...(activation.cost ? { cost: activation.cost } : {}),
    // Область — тоже только у применения
    ...(activation.mode === 'use' && area ? { area } : {}),
    // Концентрация — у применения: переключатель держится сам
    ...(activation.mode === 'use' && activation.concentration
      ? { concentration: true }
      : {}),
  };
}

/**
 * Область применения для записи: без размера области нет, ширина — только у
 * линии.
 *
 * @param area - область из черновика
 * @returns область либо `undefined`
 */
function normalizeDraftUseArea(
  area: EffectUseArea | undefined,
): EffectUseArea | undefined {
  const size = Math.trunc(parseFormNumber(area?.size) ?? 0);

  if (!area || size < 1) {
    return undefined;
  }

  const width = Math.trunc(parseFormNumber(area.width) ?? 0);

  return {
    shape: area.shape,
    size,
    ...(useAreaHasWidth(area.shape) && width >= 1 ? { width } : {}),
  };
}

/**
 * Места, где эффект «на носителе» лежит в `activeEffects` и проживает свою
 * жизнь: тикает длительность, бросается повторный спасбросок, снимается после
 * атаки. У предмета и черты эффект вложен в запись и этого не делает, а у
 * выданной черты повторный спасбросок и снятие удалили бы саму черту.
 */
const LIVING_CARRIER_CONTEXTS: ReadonlySet<EffectFormContext> = new Set([
  'ownEffects',
  'spell',
  'creatureAction',
]);

/**
 * Места, где эффект «на носителе» не лежит в `activeEffects`, но срабатывания
 * хода у него работают: черта существа лечит и бьёт на его ходу
 * («Регенерация»). Снять саму черту срабатывание не может.
 */
const TICKING_CARRIER_CONTEXTS: ReadonlySet<EffectFormContext> = new Set([
  'creatureTrait',
]);

/**
 * Места, где эффект «на носителе» не лежит в `activeEffects` сам (или лежит
 * копией умения), но действует вместе с носителем и слышит его поступки —
 * бросок атаки, отдых, путь, снятое состояние, поверженную цель
 * (`listCarrierEventSources`): умение, надетый и настроенный предмет, оружие в
 * руке, черта статблока.
 */
const ACTING_CARRIER_CONTEXTS: ReadonlySet<EffectFormContext> = new Set([
  'feature',
  'item',
  'weapon',
  'creatureTrait',
]);

/**
 * Места, где эффект на носителе слышит урон по нему: лежит на существе, на
 * работающем предмете или в черте статблока (`settleDamageEvents`).
 */
const DAMAGE_EVENT_CONTEXTS: ReadonlySet<EffectFormContext> = new Set([
  'ownEffects',
  'spell',
  'feature',
  'item',
  'creatureAction',
  'creatureTrait',
]);

/**
 * Места, где эффект «на носителе» кладёт каст: условие наложения проверяется
 * на заклинателе.
 */
const LANDING_CARRIER_CONTEXTS: ReadonlySet<EffectFormContext> = new Set([
  'spell',
  'creatureAction',
]);

/**
 * Места, где эффекты — часть одного каста или действия и могут быть
 * альтернативами: выбор делается при броске.
 */
const VARIANT_CONTEXTS: ReadonlySet<EffectFormContext> = new Set([
  'spell',
  'weapon',
  'creatureAction',
]);

/**
 * Места со спасброском самого действия — к нему относится выбор «при успехе»,
 * если у эффекта своего спасброска нет.
 */
const ACTION_SAVE_CONTEXTS: ReadonlySet<EffectFormContext> = new Set([
  'spell',
  'creatureAction',
]);

/** Аура нового эффекта по умолчанию */
const DEFAULT_EFFECT_AURA: EffectAura = {
  radius: 10,
  target: 'allies',
  applyToSelf: true,
  visible: true,
};

/** Сложность спасброска нового эффекта по умолчанию */
export const DEFAULT_EFFECT_SAVE_DC = 13;

/** Характеристика спасброска нового эффекта по умолчанию */
export const DEFAULT_EFFECT_SAVE_ABILITY: AbilityType = 'wisdom';

/** Минимальная Сл, когда подставить Сл источника нечем */
const FIXED_MIN_SAVE_DC = 1;

/** Минимальная Сл, когда 0 значит «Сл источника» */
const SOURCE_MIN_SAVE_DC = SOURCE_SAVE_DC;

/** Хиты нового действия «Хиты становятся»: «вместо 0 хитов — 1 хит» */
export const DEFAULT_SET_HP_VALUE = 1;

/**
 * Проверяет, что значение — известное место окна эффекта.
 *
 * @param value - произвольное значение пропа
 * @returns `true` для известного места
 */
export function isEffectFormContext(
  value: unknown,
): value is EffectFormContext {
  return KNOWN_EFFECT_FORM_CONTEXTS.has(value);
}

/**
 * Место окна из пропа `context`. Ядро передаёт его всегда (окно зоны —
 * `zone`); неизвестное или пустое значение — общее окно.
 *
 * @param context - проп `context`
 * @returns место окна
 */
export function resolveEffectFormContext(context: unknown): EffectFormContext {
  return isEffectFormContext(context) ? context : 'generic';
}

/**
 * Доставка эффекта, как её видит окно в этом месте.
 *
 * @param effect - эффект
 * @param context - место окна
 * @returns доставка
 */
export function readEffectDelivery(
  effect: ActiveEffect,
  context: EffectFormContext,
): EffectDelivery {
  const options = resolveContextDeliveries(effect, context);

  // Зона мастера — единственная доставка своего места; у заклинания зона лишь
  // одна из доставок, и её выбирает поле эффекта
  if (
    (options.length === 1 && options[0] === 'zone')
    || (effect.effectTarget === 'zone' && options.includes('zone'))
  ) {
    return 'zone';
  }

  if (effect.aura && options.includes('aura')) {
    return 'aura';
  }

  if (effect.effectTarget === 'target' && options.includes('target')) {
    return 'target';
  }

  return options.includes('carrier') ? 'carrier' : options[0];
}

/**
 * Меняет доставку эффекта. Аура и цель атаки взаимоисключающие: аура
 * излучается носителем, а эффект «на цели» ложится на того, по кому попали.
 *
 * @param effect - эффект
 * @param delivery - новая доставка
 * @returns новый эффект
 */
export function writeEffectDelivery(
  effect: ActiveEffect,
  delivery: EffectDelivery,
): ActiveEffect {
  switch (delivery) {
    case 'aura':
      return {
        ...effect,
        effectTarget: 'self',
        aura: effect.aura ?? { ...DEFAULT_EFFECT_AURA },
      };
    case 'target':
      return {
        ...effect,
        effectTarget: 'target',
        aura: undefined,
        areaTrigger: undefined,
      };
    case 'zone':
      return { ...effect, effectTarget: 'zone', aura: undefined };
    case 'carrier':
    default:
      return {
        ...effect,
        effectTarget: 'self',
        aura: undefined,
        areaTrigger: undefined,
      };
  }
}

/**
 * Момент срабатывания зоны или ауры; без поля — «пока внутри».
 *
 * @param effect - эффект
 * @returns момент срабатывания
 */
export function readEffectTrigger(effect: ActiveEffect): AreaEffectTrigger {
  return effect.areaTrigger ?? 'stay';
}

/**
 * Черновик окна из сохранённого эффекта: старая зона или аура «пока внутри» со
 * спасброском открывается уже «при входе», как она теперь и срабатывает, — и
 * после сохранения так и записывается.
 *
 * @param effect - сохранённый эффект
 * @param context - место окна
 * @returns эффект для черновика
 */
export function upgradeEffectDraft(
  effect: ActiveEffect,
  context: EffectFormContext,
): ActiveEffect {
  const delivery = readEffectDelivery(effect, context);

  return delivery === 'zone' || delivery === 'aura'
    ? upgradeStaySaveEffect(effect)
    : effect;
}

/**
 * Меняет момент срабатывания. «Пока внутри» — поведение по умолчанию, поле для
 * него не хранится.
 *
 * @param effect - эффект
 * @param trigger - новый момент
 * @returns новый эффект
 */
export function writeEffectTrigger(
  effect: ActiveEffect,
  trigger: AreaEffectTrigger,
): ActiveEffect {
  return { ...effect, areaTrigger: trigger === 'stay' ? undefined : trigger };
}

/**
 * Новый эффект для места окна: доставка по умолчанию уже выбрана.
 *
 * @param context - место окна
 * @param id - идентификатор нового эффекта
 * @param name - название по умолчанию
 * @returns новый эффект
 */
export function createEffectForContext(
  context: EffectFormContext,
  id: string,
  name: string,
): ActiveEffect {
  const effect: ActiveEffect = {
    id,
    name,
    description: '',
    disabled: false,
    origin: 'manual',
    transfer: false,
    duration: { type: 'permanent' },
    changes: [],
    flags: [],
  };

  return writeEffectDelivery(effect, CONTEXT_DELIVERIES[context][0]);
}

/**
 * Исход успешного спасброска по полям эффекта.
 *
 * @param effect - эффект
 * @returns исход
 */
export function readEffectSuccessOutcome(
  effect: ActiveEffect,
): EffectSuccessOutcome {
  if (effect.applyOnSuccessOnly) {
    return 'onlyOnSuccess';
  }

  const halfDamage = effect.applySave?.onSuccess === 'half';

  if (effect.applyOnSuccess) {
    return halfDamage ? 'halfDamageWithEffect' : 'effectWithoutDamage';
  }

  return halfDamage ? 'halfDamage' : 'nothing';
}

/**
 * Записывает исход успешного спасброска в поля эффекта.
 *
 * @param effect - эффект
 * @param outcome - исход
 * @returns новый эффект
 */
export function writeEffectSuccessOutcome(
  effect: ActiveEffect,
  outcome: EffectSuccessOutcome,
): ActiveEffect {
  const onSuccess: EffectSaveOutcome =
    outcome === 'halfDamage' || outcome === 'halfDamageWithEffect'
      ? 'half'
      : 'negate';

  const effectAnyway =
    outcome === 'halfDamageWithEffect' || outcome === 'effectWithoutDamage';

  return {
    ...effect,
    applySave: effect.applySave
      ? { ...effect.applySave, onSuccess }
      : undefined,
    applyOnSuccess: effectAnyway ? true : undefined,
    applyOnSuccessOnly: outcome === 'onlyOnSuccess' ? true : undefined,
  };
}

/**
 * Варианты «при успехе», осмысленные для настройки эффекта. Половина урона —
 * только при уроне срабатывания, наложение при успехе — только если есть что
 * накладывать. Текущий исход остаётся в списке, даже если стал неуместен: иначе
 * выбор показал бы не то, что записано.
 *
 * @param effect - эффект
 * @param forActionSave - выбор относится к спасброску действия
 * @returns варианты в порядке показа
 */
function listSuccessOutcomes(
  effect: ActiveEffect,
  forActionSave: boolean,
): EffectSuccessOutcome[] {
  const hasDamage = !forActionSave && (effect.damageParts?.length ?? 0) > 0;
  const hasPayload = hasLastingEffectPayload(effect);
  const current = readEffectSuccessOutcome(effect);

  return EFFECT_SUCCESS_OUTCOMES.filter((outcome) => {
    if (outcome === current || outcome === 'nothing') {
      return true;
    }

    switch (outcome) {
      case 'halfDamage':
        return hasDamage;
      case 'halfDamageWithEffect':
        return hasDamage && hasPayload;
      default:
        return hasPayload;
    }
  });
}

/**
 * Раскладка окна эффекта: что показывать для места и текущей настройки.
 *
 * @param context - место окна
 * @param effect - эффект в окне
 * @returns раскладка
 */
export function resolveEffectFormLayout(
  context: EffectFormContext,
  effect: ActiveEffect,
  options: EffectFormLayoutOptions = {},
): EffectFormLayout {
  const delivery = readEffectDelivery(effect, context);
  const contextDeliveries = resolveContextDeliveries(effect, context);

  // Без области у заклинания зоне негде появиться: такой доставки не
  // предлагаем, а уже выбранная остаётся видна — её покажет плашка
  const deliveryOptions =
    options.zoneAvailable === false && context !== 'zone' && delivery !== 'zone'
      ? contextDeliveries.filter((option) => option !== 'zone')
      : contextDeliveries;

  const trigger = readEffectTrigger(effect);
  const isGeneric = context === 'generic';

  const hasTrigger = delivery === 'zone' || delivery === 'aura';
  const isOneShot = hasTrigger && trigger !== 'stay';
  const isOnTarget = delivery === 'target';
  const isAuraStay = delivery === 'aura' && trigger === 'stay';
  const activationModes = listEffectActivationModes(context);

  // Применённая копия ложится на применившего или цель и живёт своей жизнью
  const isUsed = isUsedInContext(effect, context);

  const isToggled =
    effect.activation?.mode === 'toggle' && activationModes.includes('toggle');

  const livesOnCarrier = LIVING_CARRIER_CONTEXTS.has(context) || isUsed;
  const isLivingCarrier = delivery === 'carrier' && livesOnCarrier;

  const isTickingCarrier =
    delivery === 'carrier' && TICKING_CARRIER_CONTEXTS.has(context);

  // Спасбросок эффекта бросает тот, на кого эффект ложится в момент
  // срабатывания: цель попадания или вошедший в зону/ауру
  const showSave = isGeneric || isOnTarget || isOneShot;

  let saveUnavailableReason: EffectSaveUnavailableReason | null = null;

  if (!showSave && hasTrigger) {
    saveUnavailableReason = 'stayTrigger';
  } else if (!showSave && deliveryOptions.includes('target')) {
    saveUnavailableReason = 'onCarrier';
  }

  const successOutcomeForActionSave =
    !effect.applySave && isOnTarget && ACTION_SAVE_CONTEXTS.has(context);

  const successOutcomes =
    (showSave && effect.applySave) || successOutcomeForActionSave
      ? listSuccessOutcomes(effect, successOutcomeForActionSave)
      : [];

  // Длящаяся копия на цели, на вошедшем в зону или ауру, на живом носителе
  const livesOnItsOwn = isGeneric || isOnTarget || isOneShot || isLivingCarrier;

  // Урон каждый ход тикает и у эффекта «пока в зоне» (копия лежит на
  // сущности), и у ауры «пока в ауре» — на ходу того, кого она накрыла, и у
  // черты существа — на его ходу
  const showRecurringDamage =
    livesOnItsOwn || (trigger === 'stay' && hasTrigger) || isTickingCarrier;

  const triggerList = resolveTriggerListLayout({
    showRecurringDamage,
    canRemoveSelf: livesOnItsOwn,
    hasPresence: delivery === 'zone' || delivery === 'aura',
    // Эффект на цели лежит на ней и слышит урон по ней, как свой
    hearsDamage:
      (delivery === 'carrier' && DAMAGE_EVENT_CONTEXTS.has(context))
      || isAuraStay
      || isOnTarget,
    hasSource: !isTickingCarrier,
    endsWithCast: context === 'spell' && livesOnItsOwn,
    // Применённая копия тоже «ложится»: зелье лечит при наложении. Эффект
    // заклинания на самом заклинателе уходит тем же боевым снимком, что и
    // эффект на цели, — «при наложении» слышит и он («Связь с иным планом»)
    landsOnTarget:
      isOnTarget || isUsed || (context === 'spell' && delivery === 'carrier'),
    switchesOn: isToggled,
    // Действующее заклинание на существе несёт свою кнопку действия: «пока
    // заклинание действует, действием можешь…»
    hasActiveAction: context === 'spell' && livesOnItsOwn,
    hasStages: livesOnItsOwn,
    // Эффект умения скопирован на персонажа, эффект предмета и черты собран с
    // записи — все они действуют вместе с носителем: срабатывания слышат его
    // атаку, путь и отдых. Снять сам себя такой эффект не может — это сняло бы
    // выданную черту или свойство предмета
    actsWithCarrier:
      livesOnItsOwn
      || (delivery === 'carrier' && ACTING_CARRIER_CONTEXTS.has(context)),
    // «Шипастая поросль»: урон за каждые 5 футов, пройденные в области
    hearsAreaPath: delivery === 'zone' && trigger === 'stay',
  });

  return {
    context,
    delivery,
    trigger,
    deliveryOptions,
    showTrigger: hasTrigger,
    showAuraSettings: delivery === 'aura',
    showSave,
    saveUnavailableReason,
    successOutcomes,
    successOutcomeForActionSave,
    showTriggerDamage: showSave,
    showRecurringDamage,
    showConditionPreset: context !== 'condition',
    // Иммунитет ауры «пока в ауре» получают все, кого она накрывает
    // («Аура отваги»)
    showConditionImmunities: true,
    // Длительность самой ауры на живом носителе тоже тикает
    showDuration: livesOnItsOwn || (isAuraStay && livesOnCarrier) || isToggled,
    showRecurringSave: livesOnItsOwn,
    showConsumeOn: livesOnItsOwn,
    ...triggerList,
    showLandingCondition:
      isGeneric
      || isOnTarget
      || isOneShot
      || isUsed
      || (delivery === 'carrier' && LANDING_CARRIER_CONTEXTS.has(context)),
    // Варианты переключателя выбирают при включении («Ярость диких земель»)
    showVariant:
      isGeneric || isUsed || isToggled || VARIANT_CONTEXTS.has(context),
    activationModes,
    showActivationCounter:
      effect.activation !== undefined
      && ACTIVATION_COUNTER_CONTEXTS.has(context),
    showPay: isGeneric || context === 'spell' || isUsed || isToggled,
    showActivationRange: isUsed,
    useActivated: isUsed,
    showStatusToggle: !(isUsed && ACTIVATION_COUNTER_CONTEXTS.has(context)),
    showStages: livesOnItsOwn,
    // Вырваться можно из того, что лежит на существе: черту и зону не снять
    showEscape: livesOnItsOwn,
    // Заряд списывают из экземпляра эффекта, и списывать его должно чему:
    // срабатывания в этом месте обязаны работать
    showCharges: livesOnItsOwn && triggerList.triggerEvents.length > 0,
    showSaveOverride:
      isGeneric
      || (delivery === 'carrier' && DAMAGE_EVENT_CONTEXTS.has(context)),
    minSaveDc: acceptsSourceSaveDc(context, delivery, isUsed)
      ? SOURCE_MIN_SAVE_DC
      : FIXED_MIN_SAVE_DC,
    zoneAvailable: options.zoneAvailable !== false,
  };
}

/** Только ход носителя */
const TURN_OWNERS_SUBJECT: readonly EffectTriggerTurnOwner[] = ['subject'];

/**
 * Что умеет список «Срабатывания» в месте окна. Правила сверены с рантаймом:
 * ход — там, где эффект тикает на существе (`processTurnEffects`), вход и выход
 * — у зоны и ауры (`syncActorAreaEffects`, `applyAuraTriggerEffects`), бросок
 * атаки и поступки носителя — у всего, что действует вместе с ним
 * (`listCarrierEventSources`): эффекта, лежащего на существе, эффекта умения,
 * скопированного на персонажа, надетого предмета и черты статблока. Снять
 * эффект можно только лежащий на существе сам: черту, умение, свойство
 * предмета, ауру чужого токена и зону срабатывание не снимает.
 *
 * Ход наложившего выбирается у эффекта, который кто-то накладывает; у черты
 * существа наложившего нет.
 *
 * @param place - что известно о месте
 * @param place.showRecurringDamage - эффект тикает на ходу существа
 * @param place.canRemoveSelf - эффект лежит на существе сам
 * @param place.hasPresence - эффект зоны или ауры: в него входят и выходят
 * @param place.hearsDamage - эффект слышит урон по носителю
 * @param place.hasSource - у эффекта бывает наложивший
 * @param place.endsWithCast - эффект заклинания лежит на существе и уходит
 *   с кастом
 * @param place.landsOnTarget - эффект ложится ударом, заклинанием или
 *   применением
 * @param place.switchesOn - эффект включают переключателем
 * @param place.hasActiveAction - у действующего эффекта бывает своя кнопка
 *   действия («действием можешь переместить сферу»)
 * @param place.hasStages - у эффекта бывают ступени
 * @param place.actsWithCarrier - эффект лежит на живом носителе и слышит его
 *   поступки: атаку, путь, отдых, снятое состояние
 * @param place.hearsAreaPath - зона «пока внутри»: слышит путь внутри себя
 * @returns события, действия и выбор хода списка
 */
function resolveTriggerListLayout(place: {
  showRecurringDamage: boolean;
  canRemoveSelf: boolean;
  hasPresence: boolean;
  hearsDamage: boolean;
  hasSource: boolean;
  endsWithCast: boolean;
  landsOnTarget: boolean;
  switchesOn: boolean;
  hasActiveAction: boolean;
  hasStages: boolean;
  actsWithCarrier: boolean;
  hearsAreaPath: boolean;
}): Pick<
  EffectFormLayout,
  'triggerEvents' | 'triggerActions' | 'triggerTurnOwners'
> {
  const ticks = place.showRecurringDamage || place.canRemoveSelf;

  const triggerEvents: EffectTriggerEvent[] = [
    ...(place.landsOnTarget ? (['applied'] as const) : []),
    ...(place.switchesOn || place.hasActiveAction
      ? (['activate'] as const)
      : []),
    ...(ticks ? TURN_TRIGGER_EVENTS : []),
    ...(place.hasPresence ? PRESENCE_TRIGGER_EVENTS : []),
    ...(place.actsWithCarrier ? (['attackRoll'] as const) : []),
    ...(place.hearsDamage ? DAMAGE_TRIGGER_EVENTS : []),
    // Лечат того, у кого меняются хиты, — там же, где слышен урон
    ...(place.hearsDamage ? HEALING_TRIGGER_EVENTS : []),
    // «Состояние снялось» и «свалил цель» — про живого носителя, который
    // действует и с которого что-то снимают
    ...(place.actsWithCarrier ? CONDITION_LOST_TRIGGER_EVENTS : []),
    ...(place.actsWithCarrier ? OWN_DEED_TRIGGER_EVENTS : []),
    // «Накладывает заклинание» — тоже поступок живого носителя
    ...(place.actsWithCarrier ? SPELL_CAST_TRIGGER_EVENTS : []),
    // «На глазах ранили союзника» — про носителя с фишкой: кого он видит,
    // знает только сцена
    ...(place.actsWithCarrier ? WITNESS_TRIGGER_EVENTS : []),
    // «Прошёл N футов» — про носителя, у которого есть фишка и путь, и про
    // зону: она считает пройденное внутри себя
    ...(place.actsWithCarrier || place.hearsAreaPath
      ? MOVEMENT_TRIGGER_EVENTS
      : []),
    ...(place.endsWithCast ? (['castEnd'] as const) : []),
    ...(place.actsWithCarrier ? (['rest'] as const) : []),
  ];

  if (triggerEvents.length === 0) {
    return { triggerEvents, triggerActions: [], triggerTurnOwners: [] };
  }

  return {
    triggerEvents,
    triggerActions: [
      'damage',
      'applyCondition',
      'applyTag',
      'reduceMaxHp',
      ...(place.hearsDamage ? (['setHp'] as const) : []),
      'tempHp',
      'move',
      // Сдвинуть можно зону своего каста: её оставляет заклинание, которое
      // живёт вместе с кастом
      ...(place.endsWithCast ? (['moveArea'] as const) : []),
      'removeCondition',
      'kill',
      'revive',
      'dropHeld',
      'restore',
      'dispel',
      'grantInspiration',
      'notify',
      ...(place.hasStages ? (['nextStage'] as const) : []),
      ...(place.canRemoveSelf
        ? (['endCast', 'removeSelf'] as const)
        : (['endCast'] as const)),
      // Продлить можно только свой идущий срок: у включённого переключателя
      // и у эффекта, лежащего на носителе
      ...(place.switchesOn || place.canRemoveSelf
        ? (['refreshDuration'] as const)
        : []),
    ],
    triggerTurnOwners: place.hasSource
      ? EFFECT_TRIGGER_TURN_OWNERS
      : TURN_OWNERS_SUBJECT,
  };
}

/**
 * Можно ли отдать действия срабатывания «всем в радиусе».
 *
 * @param event - событие
 * @returns `true` для событий, которые выполняет сервер со сценой
 */
export function triggerEventAcceptsArea(event: EffectTriggerEvent): boolean {
  return AREA_RECIPIENT_TRIGGER_EVENTS.includes(event);
}

/**
 * Можно ли отдать действия срабатывания наложившему эффект.
 *
 * Те же события, что и у «всем в радиусе»: получателя, кроме субъекта, ищет
 * только путь событий (`effectDamageEvents`). На границе хода действия идут
 * прямо на носителя, и «наложившему» там молча било бы не того.
 *
 * @param event - событие
 * @returns `true` для событий, которые выполняет сервер
 */
export function triggerEventAcceptsSource(event: EffectTriggerEvent): boolean {
  return AREA_RECIPIENT_TRIGGER_EVENTS.includes(event);
}

/**
 * Можно ли отдать действия срабатывания выбранным человеком.
 *
 * @param event - событие
 * @returns `true` для событий, где выбор успевают спросить
 */
export function triggerEventAcceptsChoice(event: EffectTriggerEvent): boolean {
  return CHOICE_RECIPIENT_TRIGGER_EVENTS.includes(event);
}

/**
 * Получатель срабатывания, который работает у события.
 *
 * @param trigger - срабатывание
 * @returns получатель либо `undefined` — субъект
 */
function resolveDraftRecipient(
  trigger: EffectTrigger,
): EffectTrigger['recipient'] {
  switch (trigger.recipient) {
    case 'other':
      return triggerEventHasOtherParty(trigger.event) ? 'other' : undefined;
    case 'source':
      return triggerEventAcceptsSource(trigger.event) ? 'source' : undefined;
    case 'area':
      return triggerEventAcceptsArea(trigger.event) ? 'area' : undefined;
    case 'choice':
      return triggerEventAcceptsChoice(trigger.event) ? 'choice' : undefined;
    default:
      return undefined;
  }
}

/**
 * Читает ли Сл формулой урон события — у событий урона есть `@damage`. Сама
 * Сл формулой (по владельцу эффекта) есть у любого события.
 *
 * @param event - событие
 * @returns `true`, если в формуле Сл работает `@damage`
 */
export function triggerEventAcceptsDamageDc(
  event: EffectTriggerEvent,
): boolean {
  return DAMAGE_DATA_TRIGGER_EVENTS.includes(event);
}

/**
 * Есть ли у события другая сторона, которой можно отдать действия: у урона —
 * тот, кто его нанёс, у броска атаки — противник.
 *
 * @param event - событие
 * @returns `true`, если получателя можно выбрать
 */
export function triggerEventHasOtherParty(event: EffectTriggerEvent): boolean {
  return OTHER_PARTY_TRIGGER_EVENTS.includes(event);
}

/**
 * Выбирается ли у события роль субъекта: атакует он или атакуют его.
 *
 * @param event - событие
 * @returns `true` для броска атаки
 */
export function triggerEventHasRole(event: EffectTriggerEvent): boolean {
  return event === 'attackRoll';
}

/**
 * События, у которых работает «Хиты становятся»: хиты упали до 0 («вместо 0
 * хитов — 1», Неутомимость) и наложение («восстанавливает все хиты», Слово
 * силы: Исцеление). На остальных событиях ставить хиты числом правилам не
 * нужно: лечение и урон — отдельные действия.
 */
const SET_HP_TRIGGER_EVENTS: readonly EffectTriggerEvent[] = [
  'hpZero',
  'applied',
];

/**
 * Действия, которые работают у срабатывания на это событие в месте окна.
 * «Хиты становятся» — только на нуле хитов и при наложении.
 *
 * @param layout - раскладка окна
 * @param event - событие срабатывания
 * @returns действия
 */
export function listTriggerActionTypes(
  layout: EffectFormLayout,
  event: EffectTriggerEvent,
): EffectTriggerActionType[] {
  return layout.triggerActions.filter(
    (type) => type !== 'setHp' || SET_HP_TRIGGER_EVENTS.includes(event),
  );
}

/**
 * Действия вложенного срабатывания — того, что несёт наложенное состояние.
 * Зоны наложенное состояние не оставляет, и сдвигать ему нечего.
 *
 * @param layout - раскладка окна
 * @param event - событие вложенного срабатывания
 * @returns виды действий
 */
export function listNestedTriggerActionTypes(
  layout: EffectFormLayout,
  event: EffectTriggerEvent,
): EffectTriggerActionType[] {
  return listTriggerActionTypes(layout, event).filter(
    (type) => type !== 'moveArea',
  );
}

/** Готовые срабатывания списка */
export const EFFECT_TRIGGER_PRESETS = [
  'recurringDamage',
  'recurringSave',
  'consumeOn',
  'hpZeroToOne',
  'tagOnDamage',
  'custom',
] as const;

/**
 * Готовое срабатывание:
 * - `recurringDamage` — урон каждый ход;
 * - `recurringSave` — повторный спасбросок снимает эффект;
 * - `consumeOn` — снять после своей атаки;
 * - `hpZeroToOne` — вместо 0 хитов 1 хит раз в долгий отдых;
 * - `tagOnDamage` — отметка от урона огнём (до начала следующего хода);
 * - `custom` — своё.
 */
export type EffectTriggerPreset = (typeof EFFECT_TRIGGER_PRESETS)[number];

/**
 * Готовые срабатывания, которые работают в месте окна.
 *
 * @param layout - раскладка окна
 * @returns пресеты в порядке показа
 */
export function listEffectTriggerPresets(
  layout: EffectFormLayout,
): EffectTriggerPreset[] {
  const { triggerEvents, triggerActions } = layout;

  const available: Record<EffectTriggerPreset, boolean> = {
    recurringDamage:
      triggerEvents.includes('turnStart') && triggerActions.includes('damage'),
    recurringSave:
      triggerEvents.includes('turnEnd')
      && triggerActions.includes('removeSelf'),
    consumeOn:
      triggerEvents.includes('attackRoll')
      && triggerActions.includes('removeSelf'),
    hpZeroToOne:
      triggerEvents.includes('hpZero') && triggerActions.includes('setHp'),
    tagOnDamage:
      triggerEvents.includes('damageTaken')
      && triggerActions.includes('applyTag'),
    custom: triggerEvents.length > 0,
  };

  return EFFECT_TRIGGER_PRESETS.filter((preset) => available[preset]);
}

/** Тип урона нового пресета «Отметка от урона»: огонь «Регенерации» тролля */
const DEFAULT_TAG_DAMAGE_TYPE = 'fire';

/**
 * Новое срабатывание по пресету. Спасбросок берёт характеристику и Сл
 * спасброска эффекта: повторный почти всегда повторяет исходный.
 *
 * @param preset - пресет
 * @param effect - эффект в окне
 * @param layout - раскладка окна
 * @returns срабатывание
 */
export function createEffectTriggerPreset(
  preset: EffectTriggerPreset,
  effect: ActiveEffect,
  layout: EffectFormLayout,
): EffectTrigger {
  const id = createEffectTriggerId();

  switch (preset) {
    case 'recurringDamage':
      return {
        id,
        event: 'turnStart',
        actions: [{ type: 'damage', parts: [] }],
      };
    case 'recurringSave':
      return {
        id,
        event: 'turnEnd',
        save: {
          ability: effect.applySave?.ability ?? DEFAULT_EFFECT_SAVE_ABILITY,
          dc: effect.applySave?.dc ?? defaultSaveDc(layout),
        },
        actions: [{ type: 'removeSelf', on: 'saved' }],
      };
    case 'consumeOn':
      return {
        id,
        event: 'attackRoll',
        role: DEFAULT_TRIGGER_ATTACK_ROLE,
        actions: [{ type: 'removeSelf', on: 'always' }],
      };
    case 'hpZeroToOne':
      return {
        id,
        event: 'hpZero',
        actions: [{ type: 'setHp', value: DEFAULT_SET_HP_VALUE }],
        limit: { max: MIN_TRIGGER_LIMIT_MAX, per: 'longRest' },
      };
    case 'tagOnDamage':
      return {
        id,
        event: 'damageTaken',
        condition: writeTriggerCondition([
          { kind: 'damageType', value: DEFAULT_TAG_DAMAGE_TYPE },
        ]),
        actions: [{ type: 'applyTag', tag: DEFAULT_EFFECT_TAG }],
      };
    default:
      return { id, event: layout.triggerEvents[0] ?? 'turnStart', actions: [] };
  }
}

/**
 * Записывает строку списка «Срабатывания»: заменяет, добавляет в конец или
 * убирает. Запись — «сначала старые поля» (`writeEffectTriggers`).
 *
 * @param effect - эффект в окне
 * @param index - номер строки; за концом списка — добавление
 * @param trigger - новая строка; `null` — убрать
 * @returns новый эффект
 */
export function writeEffectTriggerRow(
  effect: ActiveEffect,
  index: number,
  trigger: EffectTrigger | null,
): ActiveEffect {
  const rows = [...listEffectListTriggers(effect)];

  if (trigger === null) {
    rows.splice(index, 1);
  } else {
    rows[Math.min(index, rows.length)] = trigger;
  }

  return writeEffectTriggers(effect, rows);
}

/**
 * Переключатель окна, после которого событие срабатывания начинает наступать:
 * способ «При применении», «Переключателем» или доставка «На цели».
 */
export type EffectTriggerEventSwitch = 'use' | 'toggle' | 'target';

/** Срабатывание, которое в месте окна не работает, и что именно мешает */
export interface UnsupportedEffectTrigger {
  /** Само срабатывание */
  trigger: EffectTrigger;
  /** Его событие здесь не наступает — тогда не работает целиком */
  eventUnavailable: boolean;
  /**
   * Что можно выбрать в этом же окне, чтобы событие наступало. Пусто — в
   * этом месте событие не наступит ни при какой настройке.
   */
  eventSwitches: EffectTriggerEventSwitch[];
  /** Действия, которых на этом событии здесь нет */
  unavailableActions: EffectTriggerActionType[];
}

/**
 * Что в окне включает событие, которого сейчас нет. «При наложении» — у
 * эффекта, который накладывают: применением или на цель
 * (`landsOnTarget` в раскладке). «При действии или включении» — у включаемого
 * переключателем (`switchesOn`). Предлагается только то, что в этом месте
 * есть: у заклинания переключателя нет, и советовать его нельзя.
 *
 * @param event - событие срабатывания
 * @param layout - раскладка окна
 * @returns переключатели в порядке показа
 */
function listTriggerEventSwitches(
  event: EffectTriggerEvent,
  layout: EffectFormLayout,
): EffectTriggerEventSwitch[] {
  switch (event) {
    case 'applied':
      return [
        ...(layout.activationModes.includes('use') ? (['use'] as const) : []),
        ...(layout.deliveryOptions.includes('target')
          ? (['target'] as const)
          : []),
      ];
    case 'activate':
      return layout.activationModes.includes('toggle') ? ['toggle'] : [];
    default:
      return [];
  }
}

/**
 * Оставляет у эффекта только нужные срабатывания; пустой список в данных не
 * пишется.
 *
 * @param effect - эффект
 * @param keep - оставить ли срабатывание
 * @returns новый эффект
 */
function keepEffectTriggers(
  effect: ActiveEffect,
  keep: (trigger: EffectTrigger) => boolean,
): ActiveEffect {
  const kept = (effect.triggers ?? []).filter(keep);

  return { ...effect, triggers: kept.length > 0 ? kept : undefined };
}

/**
 * Что мешает явному срабатыванию работать в месте окна: событие здесь не
 * наступает или действие окно на этом событии не предлагает. Иначе рецепт
 * считался бы собираемым, хотя действие в списке окна не найти.
 *
 * @param trigger - срабатывание
 * @param layout - раскладка окна
 * @returns помеха либо `null`, если срабатывание работает целиком
 */
function explainUnsupportedTrigger(
  trigger: EffectTrigger,
  layout: EffectFormLayout,
): UnsupportedEffectTrigger | null {
  if (!layout.triggerEvents.includes(trigger.event)) {
    return {
      trigger,
      eventUnavailable: true,
      eventSwitches: listTriggerEventSwitches(trigger.event, layout),
      unavailableActions: [],
    };
  }

  const actions = listTriggerActionTypes(layout, trigger.event);

  const unavailableActions = [
    ...new Set(
      listTriggerBranches(trigger)
        .flatMap((branch) => branch.actions)
        .map((action) => action.type)
        .filter((type) => !actions.includes(type)),
    ),
  ];

  return unavailableActions.length > 0
    ? {
        trigger,
        eventUnavailable: false,
        eventSwitches: [],
        unavailableActions,
      }
    : null;
}

/**
 * Работает ли явное срабатывание в месте окна целиком.
 *
 * @param trigger - срабатывание
 * @param layout - раскладка окна
 * @returns `true`, если срабатывание здесь работает
 */
export function isEffectTriggerSupported(
  trigger: EffectTrigger,
  layout: EffectFormLayout,
): boolean {
  return explainUnsupportedTrigger(trigger, layout) === null;
}

/**
 * Явные срабатывания эффекта, которые в месте окна не работают, с причиной:
 * плашка называет каждое, а не «срабатывания не для этого места».
 *
 * @param effect - эффект
 * @param layout - раскладка окна
 * @returns неработающие срабатывания в порядке списка
 */
export function listUnsupportedEffectTriggers(
  effect: ActiveEffect,
  layout: EffectFormLayout,
): UnsupportedEffectTrigger[] {
  return (effect.triggers ?? []).flatMap((trigger) => {
    const unsupported = explainUnsupportedTrigger(trigger, layout);

    return unsupported ? [unsupported] : [];
  });
}

/**
 * Убирает у эффекта одно срабатывание — из строки плашки, чтобы не сносить
 * заодно остальные неработающие.
 *
 * @param effect - эффект
 * @param triggerId - id срабатывания
 * @returns новый эффект
 */
export function removeEffectTrigger(
  effect: ActiveEffect,
  triggerId: string,
): ActiveEffect {
  return keepEffectTriggers(effect, (trigger) => trigger.id !== triggerId);
}

/**
 * Можно ли Сл 0 — «Сл источника». У заклинания Сл заклинателя проставляется
 * при любом наложении: цели — в момент броска, заклинателю и в зону — до того,
 * как эффект уйдёт жить отдельно. У действия существа — только цели. У зоны
 * мастера и у предмета источника нет. Применённое умение бросает против Сл
 * применившего.
 *
 * @param context - место окна
 * @param delivery - доставка эффекта
 * @param isUsed - эффект накладывается применением
 * @returns `true`, если 0 значит «Сл источника»
 */
function acceptsSourceSaveDc(
  context: EffectFormContext,
  delivery: EffectDelivery,
  isUsed: boolean,
): boolean {
  switch (context) {
    case 'ownEffects':
    case 'feature':
      return isUsed && delivery === 'target';
    case 'generic':
    case 'spell':
      return true;
    case 'creatureAction':
    case 'weapon':
      return delivery === 'target';
    default:
      return false;
  }
}

/** Шаги окна эффекта в порядке показа */
export const EFFECT_FORM_STEPS = [
  'trigger',
  'save',
  'damage',
  'modifiers',
  'duration',
  'triggers',
] as const;

/**
 * Шаг окна эффекта:
 * - `trigger` — когда и на кого срабатывает;
 * - `save` — спасбросок;
 * - `damage` — урон при срабатывании;
 * - `modifiers` — что эффект меняет;
 * - `duration` — длительность;
 * - `triggers` — срабатывания: урон каждый ход, повторный спасбросок, снятие
 *   после атаки и свои.
 */
export type EffectFormStep = (typeof EFFECT_FORM_STEPS)[number];

/**
 * Шаги, которые есть смысл показать при этой раскладке. Шаг без единого
 * работающего поля не показывается вовсе — нумерация идёт по оставшимся.
 *
 * @param layout - раскладка окна
 * @returns шаги в порядке показа
 */
export function listEffectFormSteps(
  layout: EffectFormLayout,
): EffectFormStep[] {
  const visibility: Record<EffectFormStep, boolean> = {
    trigger:
      layout.deliveryOptions.length > 1
      || layout.showTrigger
      || layout.activationModes.length > 0
      || layout.showLandingCondition
      || layout.showVariant,
    save:
      layout.showSave
      || layout.saveUnavailableReason !== null
      || layout.successOutcomeForActionSave,
    damage: layout.showTriggerDamage,
    modifiers: true,
    duration: layout.showDuration,
    triggers: layout.triggerEvents.length > 0,
  };

  return EFFECT_FORM_STEPS.filter((step) => visibility[step]);
}

/**
 * Сложность нового спасброска: там, где есть источник, — его Сл, иначе Сл по
 * умолчанию.
 *
 * @param layout - раскладка окна
 * @returns сложность
 */
function defaultSaveDc(layout: EffectFormLayout): number {
  return layoutAcceptsSourceSaveDc(layout)
    ? SOURCE_MIN_SAVE_DC
    : DEFAULT_EFFECT_SAVE_DC;
}

/**
 * Подставляет ли место окна Сл источника: 0 в поле Сл значит «Сл источника»,
 * и поле показывает «Авто».
 *
 * @param layout - раскладка окна
 * @returns `true`, если Сл источника подставляется
 */
export function layoutAcceptsSourceSaveDc(layout: EffectFormLayout): boolean {
  return layout.minSaveDc === SOURCE_MIN_SAVE_DC;
}

/**
 * Спасбросок, который получает строка, когда его включают.
 *
 * @param layout - раскладка окна
 * @returns спасбросок по умолчанию для места окна
 */
export function createDefaultEffectSave(
  layout: EffectFormLayout,
): EffectTriggerSave {
  return { ability: DEFAULT_EFFECT_SAVE_ABILITY, dc: defaultSaveDc(layout) };
}

/** Цена нового действия «вырваться»: правила обычно просят действие */
const NEW_ESCAPE_COST: EffectActionCost = 'action';

/** Навык проверки нового действия «вырваться» */
export const NEW_ESCAPE_CHECK_SKILL: SkillType = 'athletics';

/**
 * Проверка нового действия «вырваться». Сложность — Сл источника («Авто»)
 * там, где источник есть, иначе своё число: ноль без источника был бы мёртвым
 * полем — сохранение всё равно подняло бы его до наименьшей допустимой Сл.
 *
 * @param autoDcAllowed - у места окна бывает Сл источника
 * @returns проверка навыка
 */
export function createDefaultEscapeCheck(
  autoDcAllowed: boolean,
): EffectEscapeCheck {
  return {
    skill: NEW_ESCAPE_CHECK_SKILL,
    dc: autoDcAllowed ? SOURCE_SAVE_DC : DEFAULT_EFFECT_SAVE_DC,
  };
}

/**
 * Новое действие «вырваться»: действием, проверкой навыка.
 *
 * @param autoDcAllowed - у места окна бывает Сл источника
 * @returns блок действия
 */
export function createDefaultEscape(autoDcAllowed: boolean): EffectEscape {
  return {
    cost: NEW_ESCAPE_COST,
    check: createDefaultEscapeCheck(autoDcAllowed),
  };
}

/**
 * Включает или выключает спасбросок эффекта.
 *
 * Выключенный спасбросок забирает с собой и выбор «при успехе»: без спасброска
 * «только при успехе» у зоны или оружия значило бы «никогда». Исключение — эффект
 * на цели заклинания или действия: там выбор относится к их собственному
 * спасброску и остаётся.
 *
 * @param effect - эффект
 * @param enabled - нужен ли спасбросок
 * @param layout - раскладка окна
 * @returns новый эффект
 */
export function writeEffectSaveEnabled(
  effect: ActiveEffect,
  enabled: boolean,
  layout: EffectFormLayout,
): ActiveEffect {
  if (enabled) {
    const save: EffectSave = effect.applySave ?? {
      ...createDefaultEffectSave(layout),
      onSuccess: 'negate',
    };

    return { ...effect, applySave: save };
  }

  const keepsActionSaveOutcome =
    layout.delivery === 'target' && ACTION_SAVE_CONTEXTS.has(layout.context);

  if (keepsActionSaveOutcome) {
    return { ...effect, applySave: undefined };
  }

  return {
    ...effect,
    applySave: undefined,
    applyOnSuccess: undefined,
    applyOnSuccessOnly: undefined,
  };
}

/**
 * Заполняет эффект данными состояния из шаблона. Берётся то, ЧТО состояние
 * делает (название, модификаторы, флаги, иммунитеты, ключ состояния); как и
 * когда эффект срабатывает (доставка, момент, спасбросок, урон, длительность),
 * остаётся от автора — иначе шаблон «Отравленный» стёр бы у зоны вход и
 * спасбросок.
 *
 * @param effect - эффект в окне
 * @param condition - эффект состояния, собранный движком
 * @returns новый эффект
 */
export function applyConditionPresetToEffect(
  effect: ActiveEffect,
  condition: ActiveEffect,
): ActiveEffect {
  return {
    ...effect,
    name: condition.name,
    description: condition.description,
    icon: condition.icon,
    conditionKey: condition.conditionKey,
    changes: condition.changes,
    flags: condition.flags,
    conditionImmunities: condition.conditionImmunities,
    exhaustionLevel: condition.exhaustionLevel,
  };
}

/**
 * Поля эффекта, которые заданы, но в этом месте ничего не делают. Окно
 * показывает их плашкой с кнопкой «Убрать», а не стирает молча: запись могла
 * прийти из старого редактора, и решать за автора нельзя.
 *
 * @param effect - эффект
 * @param layout - раскладка окна
 * @returns неработающие поля
 */
export function listInertEffectFields(
  effect: ActiveEffect,
  layout: EffectFormLayout,
): InertEffectField[] {
  if (layout.context === 'generic') {
    return [];
  }

  const { context, deliveryOptions } = layout;

  const checks: Array<[InertEffectField, boolean]> = [
    [
      'activation',
      effect.activation !== undefined
        && !layout.activationModes.includes(effect.activation.mode),
    ],
    [
      'effectTarget',
      // У предмета и черты существа эффект «на цели» отсекается сбором, у
      // умения копируется на персонажа и ложится на него самого — кроме
      // применяемого: его копия ложится на выбранную цель. «В зону» работает
      // только там, где зона — одна из доставок, и у заклинания с областью
      ((context === 'item'
        || context === 'creatureTrait'
        || context === 'feature')
        && effect.effectTarget === 'target'
        && !deliveryOptions.includes('target'))
        || (effect.effectTarget === 'zone'
          && context !== 'zone'
          && (!deliveryOptions.includes('zone') || !layout.zoneAvailable)),
    ],
    ['aura', Boolean(effect.aura) && !deliveryOptions.includes('aura')],
    [
      'areaTrigger',
      !layout.showTrigger
        && effect.areaTrigger !== undefined
        && effect.areaTrigger !== 'stay',
    ],
    ['applySave', !layout.showSave && effect.applySave !== undefined],
    [
      'successOutcome',
      layout.successOutcomes.length === 0
        && (effect.applyOnSuccess === true
          || effect.applyOnSuccessOnly === true),
    ],
    [
      'damageParts',
      !layout.showTriggerDamage && (effect.damageParts?.length ?? 0) > 0,
    ],
    [
      'recurringDamage',
      !layout.showRecurringDamage && effect.recurringDamage !== undefined,
    ],
    [
      'recurringSave',
      !layout.showRecurringSave && effect.recurringSave !== undefined,
    ],
    ['consumeOn', !layout.showConsumeOn && effect.consumeOn !== undefined],
    ['pay', !layout.showPay && effect.pay !== undefined],
    [
      'landingCondition',
      !layout.showLandingCondition && effect.landingCondition !== undefined,
    ],
    ['variant', !layout.showVariant && effect.variant !== undefined],
    ['duration', !layout.showDuration && effect.duration.type !== 'permanent'],
    ['charges', !layout.showCharges && effect.charges !== undefined],
    [
      'saveOverride',
      !layout.showSaveOverride && effect.saveOverride !== undefined,
    ],
    [
      'conditionImmunities',
      !layout.showConditionImmunities
        && (effect.conditionImmunities?.length ?? 0) > 0,
    ],
    [
      'triggers',
      (effect.triggers ?? []).some(
        (trigger) => !isEffectTriggerSupported(trigger, layout),
      ),
    ],
  ];

  return checks.filter(([, isInert]) => isInert).map(([field]) => field);
}

/**
 * Заряды черновика: целые числа, остаток не больше исходного. Нового эффекта
 * это не касается — автор задаёт «сколько всего», а остаток форма держит
 * равным ему.
 *
 * @param charges - заряды из окна
 * @returns заряды либо `undefined`, если их нет
 */
function normalizeDraftCharges(
  charges: EffectCharges | undefined,
): EffectCharges | undefined {
  if (!charges) {
    return undefined;
  }

  const max = Math.min(
    MAX_EFFECT_CHARGES,
    Math.max(1, Math.trunc(parseFormNumber(charges.max) ?? 1)),
  );

  return {
    ...charges,
    max,
    current: Math.min(
      max,
      Math.max(0, Math.trunc(parseFormNumber(charges.current) ?? max)),
    ),
  };
}

/**
 * Убирает у эффекта неработающие поля.
 *
 * @param effect - эффект
 * @param fields - поля, которые убрать
 * @param context - место окна (задаёт цель, которая здесь работает)
 * @returns новый эффект
 */
export function clearInertEffectFields(
  effect: ActiveEffect,
  fields: readonly InertEffectField[],
  context: EffectFormContext,
): ActiveEffect {
  return fields.reduce<ActiveEffect>((cleared, field) => {
    switch (field) {
      case 'effectTarget':
        return {
          ...cleared,
          effectTarget:
            CONTEXT_DELIVERIES[context][0] === 'target' ? 'target' : 'self',
        };
      case 'successOutcome':
        return {
          ...writeEffectSuccessOutcome(cleared, 'nothing'),
          applyOnSuccess: undefined,
          applyOnSuccessOnly: undefined,
        };
      case 'duration':
        return { ...cleared, duration: { type: 'permanent' } };
      case 'charges':
        return { ...cleared, charges: undefined };
      case 'triggers': {
        // Убираются только срабатывания, которые здесь не работают
        const layout = resolveEffectFormLayout(context, cleared);

        return keepEffectTriggers(cleared, (trigger) =>
          isEffectTriggerSupported(trigger, layout),
        );
      }
      default:
        return { ...cleared, [field]: undefined };
    }
  }, effect);
}

/**
 * Сложность спасброска не ниже допустимой. Пустое поле там, где 0 значит «Сл
 * источника», — Сл источника; там, где подставить нечего, — Сл по умолчанию, а
 * не минимум: Сл 1 проходил бы любой.
 *
 * @param dc - сложность из поля
 * @param minDc - минимум места
 * @returns сложность
 */
function clampSaveDc(dc: unknown, minDc: number): number {
  const fallback =
    minDc === SOURCE_MIN_SAVE_DC ? SOURCE_MIN_SAVE_DC : DEFAULT_EFFECT_SAVE_DC;

  return Math.max(minDc, Math.trunc(parseFormNumber(dc) ?? fallback));
}

/**
 * Вложенные срабатывания наложенного состояния для записи: без действий и на
 * чужом событии они не пишутся — состояние их всё равно не отработает.
 *
 * @param triggers - вложенные срабатывания черновика
 * @returns срабатывания либо `undefined`
 */
function normalizeNestedTriggers(
  triggers: readonly NestedEffectTrigger[] | undefined,
): NestedEffectTrigger[] | undefined {
  const kept = (triggers ?? []).filter(
    (trigger) =>
      trigger.actions.length > 0
      && NESTED_TRIGGER_EVENTS.includes(trigger.event),
  );

  return kept.length > 0 ? kept : undefined;
}

/**
 * Блок «по выбору» для записи: радиус и число целей — числами, пустое условие
 * не пишется.
 *
 * @param choice - блок черновика
 * @returns блок записи
 */
function normalizeDraftChoice(
  choice: EffectTriggerChoice | undefined,
): EffectTriggerChoice {
  const count = Math.trunc(
    parseFormNumber(choice?.count) ?? DEFAULT_TRIGGER_CHOICE_COUNT,
  );

  return {
    ...choice,
    radius: Math.max(
      0,
      parseFormNumber(choice?.radius) ?? DEFAULT_TRIGGER_CHOICE_RADIUS,
    ),
    count: Math.min(
      MAX_TRIGGER_CHOICE_COUNT,
      Math.max(DEFAULT_TRIGGER_CHOICE_COUNT, count),
    ),
    condition: choice?.condition?.trim() || undefined,
  };
}

/**
 * Цена для записи: формулы без пробелов по краям, пустая формула — отсутствием
 * поля (одна единица), платёж счётчиком без ключа не пишется вовсе — разбор
 * записи его всё равно отбросит. Пустая цена — отсутствием поля.
 *
 * @param pay - цена из черновика
 * @returns цена либо `undefined`
 */
export function normalizeDraftPay(
  pay: EffectPay | undefined,
): EffectPay | undefined {
  const prices = (pay ?? []).flatMap((price): EffectPrice[] => {
    if (!priceHasAmount(price)) {
      return [price];
    }

    const amount = price.amount?.trim() || undefined;
    const max = price.max?.trim() || undefined;

    if (price.kind !== 'counter') {
      return [{ kind: price.kind, amount, max }];
    }

    const counter = price.counter.trim();

    return counter ? [{ kind: 'counter', counter, amount, max }] : [];
  });

  return prices.length > 0 ? prices : undefined;
}

/**
 * Действие «наложить состояние» для записи: вложенные срабатывания, «вырваться»
 * и флаги наложенного состояния — без пустых полей.
 *
 * @param action - действие из окна
 * @param minDc - минимум Сл места
 * @returns действие для сохранения
 */
function normalizeDraftConditionAction(
  action: EffectTriggerApplyConditionAction,
  minDc: number,
): EffectTriggerApplyConditionAction {
  const { escape: draftEscape, flags: draftFlags, ...rest } = action;
  const escape = normalizeDraftEscape(draftEscape, minDc);

  return {
    ...rest,
    triggers: normalizeNestedTriggers(action.triggers),
    ...(escape ? { escape } : {}),
    ...(draftFlags?.length ? { flags: draftFlags } : {}),
  };
}

/**
 * Поле цены срабатывания для записи: пустая цена — без поля вовсе, чтобы у
 * срабатывания без цены не появлялся пустой ключ.
 *
 * @param pay - цена из черновика
 * @returns поле `pay` либо ничего
 */
function withDraftPay(pay: EffectPay | undefined): { pay?: EffectPay } {
  const normalized = normalizeDraftPay(pay);

  return normalized ? { pay: normalized } : {};
}

/**
 * Явные срабатывания для записи: без действий — не пишутся (разбор записи их
 * всё равно отбросит), Сл — не ниже допустимой, лимит — от одного раза.
 *
 * @param triggers - срабатывания черновика
 * @param minDc - минимум Сл места
 * @returns срабатывания либо `undefined`
 */
function normalizeDraftTriggers(
  triggers: readonly EffectTrigger[] | undefined,
  minDc: number,
): EffectTrigger[] | undefined {
  const normalized = (triggers ?? [])
    .map(({ pay: draftPay, variants: draftVariants, ...trigger }) => ({
      ...trigger,
      ...withDraftPay(draftPay),
      ...withDraftVariants(draftVariants, minDc),
      // Получатель — только у событий, где он работает
      recipient: resolveDraftRecipient(trigger),
      area:
        resolveDraftRecipient(trigger) === AREA_TRIGGER_RECIPIENT
          ? {
              ...trigger.area,
              radius: Math.max(
                0,
                parseFormNumber(trigger.area?.radius)
                  ?? DEFAULT_TRIGGER_AREA_RADIUS,
              ),
            }
          : undefined,
      choice:
        resolveDraftRecipient(trigger) === CHOICE_TRIGGER_RECIPIENT
          ? normalizeDraftChoice(trigger.choice)
          : undefined,
      actions: normalizeDraftActions(trigger.actions, minDc),
      save: normalizeDraftSave(trigger.save, minDc),
      limit: trigger.limit
        ? {
            ...trigger.limit,
            max: Math.max(
              MIN_TRIGGER_LIMIT_MAX,
              Math.trunc(
                parseFormNumber(trigger.limit.max) ?? MIN_TRIGGER_LIMIT_MAX,
              ),
            ),
          }
        : undefined,
    }))
    .filter(
      (trigger) => trigger.actions.length > 0 || triggerHasVariants(trigger),
    );

  return normalized.length > 0 ? normalized : undefined;
}

/**
 * Действия срабатывания или варианта для записи. Отметку без годного ключа
 * схема записи выбросила бы вместе со всем срабатыванием — выбрасывается
 * только само действие.
 *
 * @param actions - действия черновика
 * @param minDc - минимум Сл места
 * @returns действия для записи
 */
function normalizeDraftActions(
  actions: readonly EffectTriggerAction[],
  minDc: number,
): EffectTriggerAction[] {
  return actions
    .filter((action) => action.type !== 'applyTag' || isEffectTag(action.tag))
    .map((action) =>
      action.type === 'applyCondition'
        ? normalizeDraftConditionAction(action, minDc)
        : action,
    );
}

/**
 * Спасбросок срабатывания или варианта для записи: Сл не ниже допустимой.
 * Сл 0 рядом с формулой остаётся нулём: число считает формула по владельцу,
 * а не посчиталась — срабатывание не выполняется со строкой в сводку. Иначе
 * окно подменяло бы ноль единицей, и при сбое формулы спасбросок проходил бы
 * у любого, а «открыл → сохранил» меняло бы запись.
 *
 * @param save - спасбросок черновика
 * @param minDc - минимум Сл места
 * @returns спасбросок либо `undefined`
 */
function normalizeDraftSave(
  save: EffectTriggerSave | undefined,
  minDc: number,
): EffectTriggerSave | undefined {
  if (!save) {
    return undefined;
  }

  const keepsFormulaDc =
    save.dc === SOURCE_SAVE_DC && Boolean(save.dcFormula?.trim());

  return keepsFormulaDc ? save : { ...save, dc: clampSaveDc(save.dc, minDc) };
}

/**
 * Варианты срабатывания «на выбор» для записи: подпись без пробелов по
 * краям, пустое условие и пустая цена не пишутся, действия и Сл — как у
 * самого срабатывания. Вариант без действий не пишется — разбор записи
 * отбросил бы всё срабатывание. Пустой список — без поля.
 *
 * @param variants - варианты черновика
 * @param minDc - минимум Сл места
 * @returns поле `variants` либо ничего
 */
function withDraftVariants(
  variants: readonly EffectTriggerVariant[] | undefined,
  minDc: number,
): { variants?: EffectTriggerVariant[] } {
  const kept = (variants ?? []).flatMap((variant): EffectTriggerVariant[] => {
    const actions = normalizeDraftActions(variant.actions, minDc);
    const save = normalizeDraftSave(variant.save, minDc);
    const pay = normalizeDraftPay(variant.pay);
    const condition = variant.condition?.trim();

    return actions.length > 0
      ? [
          {
            id: variant.id,
            label: variant.label.trim() || DEFAULT_TRIGGER_VARIANT_LABEL,
            ...(condition ? { condition } : {}),
            ...(save ? { save } : {}),
            actions,
            ...(pay ? { pay } : {}),
          },
        ]
      : [];
  });

  return kept.length > 0 ? { variants: kept } : {};
}

/**
 * Действие «вырваться» к виду данных: Сл не ниже допустимой в этом месте,
 * пустая подпись — отсутствием поля.
 *
 * @param escape - блок действия из окна
 * @param minSaveDc - наименьшая Сл места окна
 * @returns блок для сохранения либо `undefined`
 */
function normalizeDraftEscape(
  escape: EffectEscape | undefined,
  minSaveDc: number,
): EffectEscape | undefined {
  if (!escape) {
    return undefined;
  }

  const onFailDamage = (escape.onFailDamage ?? []).filter(
    (part) => part.formula.trim().length > 0,
  );

  return {
    ...escape,
    label: escape.label?.trim() || undefined,
    check: escape.check
      ? normalizeDraftEscapeCheck(escape.check, minSaveDc)
      : undefined,
    onSuccessApply: escape.onSuccessApply || undefined,
    onFailDamage: onFailDamage.length > 0 ? onFailDamage : undefined,
  };
}

/**
 * Проверка «вырваться» к виду данных: первый навык списка — он же `skill`
 * (по нему проверку читают версии системы без списка), своя Сл навыка — от
 * единицы, список из одного навыка без своих настроек — отсутствием поля.
 *
 * @param check - проверка из окна
 * @param minSaveDc - наименьшая Сл места окна
 * @returns проверка для сохранения
 */
function normalizeDraftEscapeCheck(
  check: EffectEscapeCheck,
  minSaveDc: number,
): EffectEscapeCheck {
  const skills = (check.skills ?? []).map((option) => {
    const dc = Math.trunc(parseFormNumber(option.dc) ?? 0);
    const label = option.label?.trim();

    return {
      skill: option.skill,
      ...(dc >= MIN_ESCAPE_SKILL_DC ? { dc } : {}),
      ...(option.by ? { by: option.by } : {}),
      ...(label ? { label } : {}),
    };
  });

  const [first] = skills;

  const isPlain =
    skills.length <= 1 && (!first || Object.keys(first).length === 1);

  return {
    ...check,
    skill: first?.skill ?? check.skill,
    dc: clampSaveDc(check.dc, minSaveDc),
    skills: isPlain ? undefined : skills,
    mode: check.mode || undefined,
  };
}

/**
 * Приводит черновик к записи перед сохранением: числа из полей — числами,
 * Сл — не ниже допустимой, пустые списки — отсутствием поля.
 *
 * @param draft - черновик окна
 * @param layout - раскладка окна
 * @returns эффект для сохранения
 */
export function normalizeEffectDraft(
  draft: ActiveEffect,
  layout: EffectFormLayout,
): ActiveEffect {
  // Ступень должна действовать, а не лежать списком: строки и флаги эффекта
  // берутся из действующей ступени, иначе правка ступени ни на что не влияла бы
  const effect = applyEffectStage(draft);

  const durationValue = parseFormNumber(effect.duration.value);

  const landingCondition = effect.landingCondition?.trim();
  const variantGroup = effect.variant?.group.trim();
  const variantLabel = effect.variant?.label.trim();

  // Шаблон применения на своём листе лежит выключенным (withActivationDefaults)
  const disabled =
    layout.context === 'ownEffects' && isUseActivatedEffect(effect)
      ? true
      : effect.disabled;

  const normalized: ActiveEffect = {
    ...effect,
    disabled,
    name: effect.name.trim(),
    landingCondition: landingCondition || undefined,
    rollCondition: effect.rollCondition?.trim() || undefined,
    savedRoll: effect.savedRoll?.trim() || undefined,
    charges: normalizeDraftCharges(effect.charges),
    durationFormula: effect.durationFormula?.trim() || undefined,
    activation: normalizeDraftActivation(effect.activation),
    pay: normalizeDraftPay(effect.pay),
    variant:
      effect.variant && variantGroup && variantLabel
        ? { ...effect.variant, group: variantGroup, label: variantLabel }
        : undefined,
    duration: {
      ...effect.duration,
      value:
        durationValue === undefined
          ? undefined
          : Math.max(0, Math.trunc(durationValue)),
    },
    changes: effect.changes.map((change) => ({
      ...change,
      priority: Math.trunc(
        parseFormNumber(change.priority) ?? DEFAULT_EFFECT_CHANGE_PRIORITY,
      ),
    })),
    aura: effect.aura
      ? {
          ...effect.aura,
          radius: Math.max(0, parseFormNumber(effect.aura.radius) ?? 0),
          radiusFormula: effect.aura.radiusFormula?.trim() || undefined,
          whileCapable: effect.aura.whileCapable || undefined,
        }
      : undefined,
    applySave: effect.applySave
      ? {
          ...effect.applySave,
          dc: clampSaveDc(effect.applySave.dc, layout.minSaveDc),
        }
      : undefined,
    recurringSave: effect.recurringSave
      ? {
          ...effect.recurringSave,
          dc: clampSaveDc(effect.recurringSave.dc, layout.minSaveDc),
        }
      : undefined,
    recurringDamage: effect.recurringDamage
      ? {
          ...effect.recurringDamage,
          save: effect.recurringDamage.save
            ? {
                ...effect.recurringDamage.save,
                dc: clampSaveDc(
                  effect.recurringDamage.save.dc,
                  layout.minSaveDc,
                ),
              }
            : undefined,
        }
      : undefined,
    damageParts: effect.damageParts?.length ? effect.damageParts : undefined,
    conditionImmunities: effect.conditionImmunities?.length
      ? effect.conditionImmunities
      : undefined,
    triggers: normalizeDraftTriggers(effect.triggers, layout.minSaveDc),
    stages: effect.stages?.length ? effect.stages : undefined,
    stageIndex: effect.stages?.length
      ? resolveEffectStageIndex(effect)
      : undefined,
    escape: normalizeDraftEscape(effect.escape, layout.minSaveDc),
    // Пустое правило каста — его отсутствие; разбор сам выбрасывает негодное
    castRule: EffectCastRuleSchema.parse(effect.castRule),
  };

  // Пустая формула Сл — её отсутствие: спасбросок остаётся с числом
  return mapEffectSaveDcs(normalized, (save) => ({
    ...save,
    dcFormula: save.dcFormula?.trim() || undefined,
  }));
}
