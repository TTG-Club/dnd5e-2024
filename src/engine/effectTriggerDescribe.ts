/**
 * Фраза срабатывания для сводки эффекта.
 *
 * Срабатывания, которые выражает старое поле (урон каждый ход, повторный
 * спасбросок, снятие после атаки), описываются прежними фразами — сводка
 * существующих эффектов не меняется. Остальные собираются из частей: когда,
 * при каком условии, какой спасбросок, что при провале и успехе, как часто.
 */

import type { EffectDuration } from '@vtt/shared';

import type { SaveDcSource } from './effectSaveDc.js';
import type {
  EffectTempHpMode,
  EffectTrigger,
  EffectTriggerAction,
  EffectTriggerAreaShiftKind,
  EffectTriggerAreaTarget,
  EffectTriggerChoice,
  EffectTriggerEvent,
  EffectTriggerLimitPeriod,
  EffectTriggerMoveKind,
  EffectTriggerRestType,
  EffectTriggerSaveMode,
} from './effectTriggerTypes.js';
import type {
  TriggerAttackKind,
  TriggerConditionKind,
} from './triggerConditions.js';
import type { WorldDistanceMeasure } from './worldDistance.js';

import {
  CONDITION_OR_JOINER,
  describeConditionName,
  describeEffectChangeCondition,
  describeEffectDamageParts,
  describeEffectDuration,
  formatEffectSaveDc,
  prettifyFormula,
} from './activeEffectDescribe.js';
import {
  joinConditionGroups,
  splitConditionGroups,
} from './activeEffectTypes.js';
import {
  ABILITY_GENITIVE_LABELS,
  ABILITY_LABELS,
  CREATURE_CATEGORIES,
  CREATURE_SIZE_LABELS,
  FEET_SHORT_LABEL,
  isAbilityType,
  isCreatureCategory,
  isCreatureSize,
} from './consts.js';
import { getShortDamageTypeLabel } from './damageConstants.js';
import { describeEffectPay, EFFECT_PRICE_LABELS } from './effectPayTypes.js';
import {
  classifyLegacyTrigger,
  isTurnTriggerEvent,
  resolveTriggerActionGate,
  triggerEventHasPathFeet,
  triggerEventHasRestType,
} from './effectTriggers.js';
import {
  AREA_TRIGGER_RECIPIENT,
  CHOICE_TRIGGER_RECIPIENT,
  DEFAULT_CAST_OWNER,
  DEFAULT_TEMP_HP_MODE,
  DEFAULT_TRIGGER_AREA_TARGET,
  DEFAULT_TRIGGER_CHOICE_COUNT,
  DEFAULT_TRIGGER_CHOOSER,
  DEFAULT_TRIGGER_MOVE_DISTANCE,
  DEFAULT_TRIGGER_REST_TYPE,
  MAX_HP_REDUCTION_NEVER_ENDS,
  MIN_REVIVE_HP,
  resolveTriggerVariant,
  SOURCE_TRIGGER_RECIPIENT,
} from './effectTriggerTypes.js';
import { EVENT_DAMAGE_VARIABLE } from './formulaParser.js';
import { describeSaveAbilitiesGenitive } from './saveAbilityChoice.js';
import { MIN_SPELL_SLOT_LEVEL } from './spellSlotTable.js';
import {
  DEFAULT_TAG_COUNT_THRESHOLD,
  isTriggerAttackKind,
  joinCreatureTypeList,
  readTriggerConditionParts,
  splitCreatureTypeList,
} from './triggerConditions.js';
import { formatRulesFeetInWorld } from './worldDistance.js';

/** Что даёт успех спасброска против урона каждый ход */
const RECURRING_DAMAGE_SUCCESS_LABELS = {
  negate: 'без урона',
  half: 'половина урона',
} as const;

/** Снятие после атаки — продолжением перечисления */
const CONSUME_ON_LABELS = {
  attacker: 'снимается после своей атаки',
  target: 'снимается после атаки по носителю',
} as const;

/** Когда срабатывает — по событию */
const TRIGGER_EVENT_LABELS: Record<EffectTriggerEvent, string> = {
  turnStart: 'в начале хода',
  turnEnd: 'в конце хода',
  enter: 'при входе',
  exit: 'при выходе',
  applied: 'при наложении',
  attackRoll: 'при броске атаки',
  damageTaken: 'при получении урона',
  healed: 'когда носителя лечат',
  hpZero: 'когда хиты падают до 0',
  downedOther: 'когда носитель сваливает цель',
  damageDealt: 'когда носитель наносит урон',
  allyHurt: 'когда на глазах носителя ранят союзника',
  conditionLost: 'когда состояние снимается',
  rest: 'после отдыха',
  activate: 'при включении',
  castEnd: 'когда заклинание заканчивается',
  spellCast: 'когда носитель накладывает заклинание',
  moved: 'когда носитель проходит путь',
};

/**
 * Шаг пути в фразе события перемещения.
 *
 * @param feet - шаг в футах
 * @param measure - система мер мира; нет — футы
 * @returns «за каждые 5 фт пути»
 */
function describePathStep(
  feet: number,
  measure: WorldDistanceMeasure | undefined,
): string {
  return `за каждые ${formatRulesFeetInWorld(feet, measure)} пути`;
}

/** Бросок атаки — по роли субъекта */
const ATTACK_ROLE_EVENT_LABELS = {
  attacker: 'после своей атаки',
  target: 'после атаки по носителю',
} as const;

/** Период лимита — «не чаще … за ход» */
const LIMIT_PERIOD_LABELS: Record<EffectTriggerLimitPeriod, string> = {
  turn: 'ход',
  round: 'раунд',
  shortRest: 'короткий отдых',
  longRest: 'долгий отдых',
};

/** Части фраз срабатывания */
const TRIGGER_LABELS = {
  everyTurnPrefix: 'каждый ход ',
  startOfTurn: ' в начале хода',
  endOfTurn: ' в конце хода',
  sourceTurnSuffix: ' источника',
  damageSaveSuccess: ': успех — ',
  recurringSavePrefix: 'повторный спасбросок ',
  recurringSaveSuffix: ' снимает эффект',
  savePrefix: 'спасбросок ',
  failurePrefix: 'провал — ',
  successPrefix: 'успех — ',
  conditionPrefix: ', если ',
  halfDamage: 'половина урона',
  effect: 'эффект',
  removeSelf: 'эффект снимается',
  refreshDuration: 'срок эффекта начинается заново',
  tagPrefix: 'отметка ',
  conditionJoiner: ' и ',
  setHpPrefix: 'хиты становятся ',
  setHpMax: 'хиты восстанавливаются полностью',
  removeConditionPrefix: 'снимается состояние ',
  moveUpToPrefix: 'до ',
  removeConditionFromTypes: ', наложенное существом типа: ',
  removeAllConditions: 'снимаются все состояния',
  kill: 'получатель умирает',
  revivePrefix: 'получатель возвращается к жизни с ',
  reviveFull: 'получатель возвращается к жизни с полным запасом хитов',
  dropHeld: 'получатель роняет то, что держит',
  restoreSlotPrefix: 'возвращается ячейка круга ',
  restoreCounterPrefix: 'возвращается ресурс ',
  dispelPrefix: 'рассеиваются заклинания до круга ',
  grantInspiration: 'получатель получает вдохновение',
  endRecipientCast: 'каст получателя заканчивается',
  notifyPrefix: 'сообщение ',
  nextStage: 'эффект переходит на следующую ступень',
  actionJoiner: ', ',
  endCast: 'каст заканчивается',
  damageVariable: 'урон',
  recipientOther: ', на другую сторону',
  recipientSource: ', на наложившего',
  endsOnExitSuffix: ' до выхода из зоны',
  recipientAreaPrefix: ', на ',
  recipientAreaSuffix: ' вокруг',
  recipientChoicePrefix: ', на ',
  recipientChoiceTargetPrefix: ' из ',
  recipientChoiceSuffix: ' вокруг по выбору',
  recipientChoiceChooser: ' наложившего',
  recipientChoiceOptional: ' (можно отказаться)',
  recipientChoiceConditionPrefix: ', только ',
  nothing: 'ничего',
  listJoiner: ', ',
  clauseJoiner: '; ',
  restoreAmountPrefix: ' ×',
  restoreSetPrefix: ' становится ',
  setHpFormulaPrefix: 'хиты становятся ',
  limitPrefix: ', не чаще ',
  limitOnce: 'одного раза',
  limitTimes: ' раз',
  limitPeriodPrefix: ' за ',
  stackSuffix: ' +1',
  maxHpPrefix: 'максимум хитов −',
  saveModeAdvantage: ' с преимуществом',
  saveModeDisadvantage: ' с помехой',
  variantsPrefix: 'на выбор: ',
  variantLabelJoiner: ' — ',
} as const;

/** Сколько возвращает «Вернуть ресурс» без поля `amount` — в фразе */
const DEFAULT_RESTORE_AMOUNT_TEXT = '1';

/** Как двигает действие «Переместить» — в фразе */
const MOVE_KIND_PHRASES: Record<EffectTriggerMoveKind, string> = {
  push: 'отталкивает на ',
  pull: 'притягивает на ',
  teleport: 'переносит на ',
  bring: 'переносит вплотную к опоре',
  choose: 'отталкивает или притягивает (на выбор применившего) на ',
};

/** Как сдвигается зона — в фразе */
const AREA_SHIFT_PHRASES: Record<EffectTriggerAreaShiftKind, string> = {
  away: 'сдвигает зону от получателя на ',
  toward: 'сдвигает зону к получателю на ',
  follow: 'зона идёт за носителем',
  point: 'переносит зону в выбранную точку, до ',
};

/** Что делает действие с временными хитами — в фразе */
const TEMP_HP_PHRASES: Record<EffectTempHpMode, string> = {
  set: 'временные хиты ',
  add: 'временные хиты +',
  spend: 'временные хиты −',
};

/** Кого задевает «всем в радиусе» — в фразе */
const AREA_TARGET_PHRASES: Record<EffectTriggerAreaTarget, string> = {
  all: 'всех',
  allies: 'союзников',
  enemies: 'врагов',
  allWithSelf: 'всех и себя',
  alliesWithSelf: 'союзников и себя',
};

/**
 * Кому достаются действия — часть фразы.
 *
 * @param trigger - срабатывание
 * @param measure - система мер мира; нет — футы
 * @returns часть фразы; субъект — пусто
 */
function describeTriggerRecipient(
  trigger: EffectTrigger,
  measure: WorldDistanceMeasure | undefined,
): string {
  if (trigger.recipient === 'other') {
    return TRIGGER_LABELS.recipientOther;
  }

  if (trigger.recipient === SOURCE_TRIGGER_RECIPIENT) {
    return TRIGGER_LABELS.recipientSource;
  }

  if (trigger.recipient === CHOICE_TRIGGER_RECIPIENT && trigger.choice) {
    return describeTriggerChoice(trigger.choice, measure);
  }

  if (trigger.recipient !== AREA_TRIGGER_RECIPIENT || !trigger.area) {
    return '';
  }

  const target =
    AREA_TARGET_PHRASES[trigger.area.target ?? DEFAULT_TRIGGER_AREA_TARGET];

  return `${TRIGGER_LABELS.recipientAreaPrefix}${target} в ${formatRulesFeetInWorld(trigger.area.radius, measure)}${TRIGGER_LABELS.recipientAreaSuffix}`;
}

/**
 * Получатель «по выбору» — часть фразы: «, на 1 из союзников в 30 фт вокруг по
 * выбору наложившего».
 *
 * @param choice - блок «по выбору»
 * @param measure - система мер мира; нет — футы
 * @returns часть фразы
 */
function describeTriggerChoice(
  choice: EffectTriggerChoice,
  measure: WorldDistanceMeasure | undefined,
): string {
  const {
    recipientChoicePrefix,
    recipientChoiceTargetPrefix,
    recipientChoiceSuffix,
    recipientChoiceChooser,
    recipientChoiceOptional,
    recipientChoiceConditionPrefix,
  } = TRIGGER_LABELS;

  const count = choice.count ?? DEFAULT_TRIGGER_CHOICE_COUNT;

  const target =
    AREA_TARGET_PHRASES[choice.target ?? DEFAULT_TRIGGER_AREA_TARGET];

  const chooser =
    (choice.chooser ?? DEFAULT_TRIGGER_CHOOSER) === 'source'
      ? recipientChoiceChooser
      : '';

  const condition = choice.condition
    ? `${recipientChoiceConditionPrefix}${describeTriggerCondition(choice.condition, measure)}`
    : '';

  return [
    recipientChoicePrefix,
    count,
    recipientChoiceTargetPrefix,
    target,
    ' в ',
    formatRulesFeetInWorld(choice.radius, measure),
    recipientChoiceSuffix,
    chooser,
    condition,
    choice.optional ? recipientChoiceOptional : '',
  ].join('');
}

/** Отдых срабатывания «после отдыха» */
const REST_EVENT_LABELS: Record<EffectTriggerRestType, string> = {
  long: 'после долгого отдыха',
  short: 'после короткого отдыха',
  any: 'после любого отдыха',
};

/** До какого отдыха держится уменьшение максимума хитов */
const REST_UNTIL_LABELS: Record<EffectTriggerRestType, string> = {
  long: ' до долгого отдыха',
  short: ' до короткого отдыха',
  any: ' до отдыха',
};

/** Настройки фразы */
export interface EffectTriggerDescribeOptions {
  /** Подпись Сл (0 — Сл источника по месту окна, формула — словами) */
  formatDc: (save: SaveDcSource) => string;
  /** Система мер мира: расстояния в её единице; нет — футы */
  measure?: WorldDistanceMeasure;
}

/**
 * Предел «наложивший в пределах» подписью в единице мира. Значение условия —
 * строка: пустое или не число (испорченная запись) выводится как записано, с
 * подписью футов, а не «NaN фт».
 *
 * @param value - значение условия, футы правил
 * @param measure - система мер мира; нет — футы
 * @returns расстояние с подписью единицы
 */
function describeSourceWithinDistance(
  value: string,
  measure: WorldDistanceMeasure | undefined,
): string {
  const feet = Number(value);

  return value.trim() !== '' && Number.isFinite(feet)
    ? formatRulesFeetInWorld(feet, measure)
    : `${value} ${FEET_SHORT_LABEL}`;
}

/**
 * Подписи частей условия срабатывания; значение — тип урона, существа, отметка,
 * размер, состояние или число, `amount` — порог счётчика отметок.
 */
const TRIGGER_CONDITION_PHRASES: Record<
  TriggerConditionKind,
  (
    value: string,
    amount: number,
    measure: WorldDistanceMeasure | undefined,
  ) => string
> = {
  damageType: (value) => `урон ${getShortDamageTypeLabel(value)}`,
  damageTypeNot: (value) => `урон не ${getShortDamageTypeLabel(value)}`,
  damageCritical: () => 'критическое попадание',
  damageNotCritical: () => 'не критическое попадание',
  selfBloodied: () => 'у носителя не больше половины хитов',
  selfWounded: () => 'носитель ранен',
  selfCreatureType: (value) => `носитель — ${describeCreatureType(value)}`,
  selfCreatureTypeNot: (value) =>
    `носитель — ${describeCreatureTypeNot(value)}`,
  selfTag: (value) => `на носителе отметка «${value}»`,
  selfTagNot: (value) => `на носителе нет отметки «${value}»`,
  rollAdvantage: () => 'атака с преимуществом',
  rollDisadvantage: () => 'атака с помехой',
  otherCreatureType: (value) =>
    `другая сторона — ${describeCreatureType(value)}`,
  otherCreatureTypeNot: (value) =>
    `другая сторона — ${describeCreatureTypeNot(value)}`,
  otherMarkedBySelf: () => 'другая сторона помечена носителем',
  otherGrappledBySelf: () => 'другая сторона схвачена носителем',
  selfHpAtMost: (value) => `у носителя не больше ${value} хитов`,
  selfHpAtLeast: (value) => `у носителя не меньше ${value} хитов`,
  selfHpMaxAtMost: (value) => `максимум хитов носителя не больше ${value}`,
  selfSizeAtMost: (value) =>
    `носитель размером не больше «${describeCreatureSize(value)}»`,
  selfSizeAtLeast: (value) =>
    `носитель размером не меньше «${describeCreatureSize(value)}»`,
  selfCondition: (value) =>
    `носитель в состоянии «${describeConditionName(value)}»`,
  selfConditionNot: (value) =>
    `носитель не в состоянии «${describeConditionName(value)}»`,
  selfTagCountAtLeast: (value, amount) =>
    `отметок «${value}» на носителе не меньше ${amount}`,
  selfTagFromSource: (value) => `на носителе отметка «${value}» от наложившего`,
  selfTagFromSourceNot: (value) =>
    `на носителе нет отметки «${value}» от наложившего`,
  sourceWeaponMastery: () => 'наложивший владеет приёмом оружия',
  selfTempHpZero: () => 'у носителя нет временных хитов',
  selfGrounded: () => 'носитель не летит',
  selfSpecies: (value) => `вид носителя — «${value}»`,
  selfSpeciesNot: (value) => `вид носителя — не «${value}»`,
  otherSpecies: (value) => `вид другой стороны — «${value}»`,
  otherSpeciesNot: (value) => `вид другой стороны — не «${value}»`,
  damageTypeChosen: (value) => `урон типа из выбора владельца (${value})`,
  otherCreatureTypeChosen: (value) =>
    `другая сторона — тип из выбора владельца (${value})`,
  selfAbilityAtMost: (value, amount) =>
    `${describeAbilityName(value)} носителя не больше ${amount}`,
  selfAbilityAtLeast: (value, amount) =>
    `${describeAbilityName(value)} носителя не меньше ${amount}`,
  otherIsSource: () => 'другая сторона — тот, кто наложил эффект',
  otherIsSourceSide: () => 'другая сторона — наложивший эффект или его союзник',
  otherBloodied: () => 'у другой стороны не больше половины хитов',
  otherHpAtMost: (value) => `у другой стороны не больше ${value} хитов`,
  damageAtLeast: (value) => `урон не меньше ${value}`,
  sourceWithin: (value, _amount, measure) =>
    `наложивший в пределах ${describeSourceWithinDistance(value, measure)}`,
  attackKind: (value) => `атака ${describeAttackKind(value)}`,
  attackAbility: (value) =>
    `атака считается характеристикой «${describeAbilityName(value)}»`,
  attackLanded: () => 'атака попала',
  attackMissed: () => 'атака промахнулась',
  attackSneakAttack: () => 'урон нанесён Скрытой атакой',
  attackFlurry: () => 'удар из запаса «Шквала ударов»',
  combatRoundIs: (value) => `на ${value}-м раунде боя`,
  combatRoundAtLeast: (value) => `с ${value}-го раунда боя`,
  movementOwn: () => 'носитель шёл сам',
  movementForced: () => 'носителя переставили толчком или переносом',
  selfSeesOther: () => 'носитель видит другую сторону',
  selfSeesOtherNot: () => 'носитель не видит другую сторону',
  otherSeesSelf: () => 'другая сторона видит носителя',
  otherSeesSelfNot: () => 'другая сторона не видит носителя',
  selfInDarkness: () => 'носитель в темноте',
  selfInLight: () => 'носитель на свету',
  otherInDarkness: () => 'другая сторона в темноте',
  otherInLight: () => 'другая сторона на свету',
  spellVerbal: () => 'у заклинания вербальный компонент',
  selfTurn: () => 'в ход носителя',
};

/**
 * Подписи видов атаки в фразе условия. Окно показывает их же с заглавной
 * буквы — таблица одна
 */
export const TRIGGER_ATTACK_KIND_PHRASES: Record<TriggerAttackKind, string> = {
  melee: 'рукопашная',
  ranged: 'дальнобойная',
  weapon: 'оружием',
  spell: 'заклинанием',
  unarmed: 'безоружная',
};

/**
 * Подпись вида атаки.
 *
 * @param value - ключ вида
 * @returns подпись либо ключ
 */
function describeAttackKind(value: string): string {
  return isTriggerAttackKind(value)
    ? TRIGGER_ATTACK_KIND_PHRASES[value]
    : value;
}

/**
 * Подпись характеристики.
 *
 * @param value - ключ характеристики
 * @returns подпись либо ключ
 */
function describeAbilityName(value: string): string {
  return isAbilityType(value) ? ABILITY_LABELS[value] : value;
}

/**
 * Подпись размера существа.
 *
 * @param value - ключ размера
 * @returns подпись либо ключ
 */
function describeCreatureSize(value: string): string {
  return isCreatureSize(value) ? CREATURE_SIZE_LABELS[value] : value;
}

/**
 * Подпись типа существа.
 *
 * @param value - ключ типа
 * @returns подпись либо ключ
 */
function describeCreatureType(value: string): string {
  return splitCreatureTypeList(value)
    .map((type) =>
      isCreatureCategory(type) ? CREATURE_CATEGORIES[type] : type,
    )
    .join(' или ');
}

/**
 * Типы «не из списка» словами: «не нежить и не исчадие».
 *
 * @param value - список типов через запятую
 * @returns подпись
 */
function describeCreatureTypeNot(value: string): string {
  return splitCreatureTypeList(value)
    .map(
      (type) =>
        `не ${isCreatureCategory(type) ? CREATURE_CATEGORIES[type] : type}`,
    )
    .join(' и ');
}

/**
 * Подпись условия срабатывания: части словаря срабатываний — фразой, остальные
 * — как у модификаторов (незнакомая часть остаётся кодом).
 *
 * @param condition - условие срабатывания
 * @param measure - система мер мира; нет — футы
 * @returns подпись
 */
export function describeTriggerCondition(
  condition: string,
  measure?: WorldDistanceMeasure,
): string {
  return splitConditionGroups(condition)
    .map((group) =>
      readTriggerConditionParts(joinConditionGroups([group]))
        .map((part) =>
          typeof part === 'string'
            ? describeEffectChangeCondition(part)
            : TRIGGER_CONDITION_PHRASES[part.kind](
                part.value ?? '',
                part.amount ?? DEFAULT_TAG_COUNT_THRESHOLD,
                measure,
              ),
        )
        .join(TRIGGER_LABELS.conditionJoiner),
    )
    .join(CONDITION_OR_JOINER);
}

/**
 * Подпись наложенного со сроком, если он задан: «„Отравлен“ на 1 раунд».
 *
 * @param name - подпись наложенного
 * @param duration - срок; без него — до снятия или срок по умолчанию
 * @returns подпись
 */
function withDurationSuffix(
  name: string,
  duration: EffectDuration | undefined,
): string {
  const suffix = duration ? describeEffectDuration(duration) : null;

  return suffix ? `${name} ${suffix}` : name;
}

/**
 * Подпись действия.
 *
 * @param action - действие
 * @param options - настройки
 * @returns подпись либо пустая строка, если описывать нечего
 */
function describeAction(
  action: EffectTriggerAction,
  options: EffectTriggerDescribeOptions,
): string {
  switch (action.type) {
    case 'damage':
      return describeEffectDamageParts(action.parts);
    case 'applySelf':
      return TRIGGER_LABELS.effect;
    case 'applyCondition': {
      const named = `«${describeConditionName(action.conditionKey)}»`;

      const condition = action.endsOnExit
        ? `${named}${TRIGGER_LABELS.endsOnExitSuffix}`
        : withDurationSuffix(named, action.duration);

      if (!action.recurringSave) {
        return condition;
      }

      const { ability, timing } = action.recurringSave;

      const moment =
        timing === 'startOfTurn'
          ? TRIGGER_LABELS.startOfTurn
          : TRIGGER_LABELS.endOfTurn;

      return `${condition} (${TRIGGER_LABELS.recurringSavePrefix}${ABILITY_GENITIVE_LABELS[ability]} ${options.formatDc(action.recurringSave)}${moment}${TRIGGER_LABELS.recurringSaveSuffix})`;
    }
    case 'applyTag':
      return withDurationSuffix(
        `${TRIGGER_LABELS.tagPrefix}«${action.label ?? action.tag}»${action.stack ? TRIGGER_LABELS.stackSuffix : ''}`,
        action.duration,
      );
    case 'reduceMaxHp': {
      const amount = action.amount.replaceAll(
        `@${EVENT_DAMAGE_VARIABLE}`,
        TRIGGER_LABELS.damageVariable,
      );

      const endsOnRest = action.endsOnRest ?? DEFAULT_TRIGGER_REST_TYPE;

      return `${TRIGGER_LABELS.maxHpPrefix}${amount}${endsOnRest === MAX_HP_REDUCTION_NEVER_ENDS ? '' : REST_UNTIL_LABELS[endsOnRest]}`;
    }
    case 'setHp': {
      if (action.toMax) {
        return TRIGGER_LABELS.setHpMax;
      }

      return action.formula
        ? `${TRIGGER_LABELS.setHpFormulaPrefix}${prettifyFormula(action.formula)}`
        : `${TRIGGER_LABELS.setHpPrefix}${action.value}`;
    }
    case 'tempHp':
      return `${TEMP_HP_PHRASES[action.mode ?? DEFAULT_TEMP_HP_MODE]}${action.amount}`;
    case 'removeCondition': {
      const removed = action.conditionKey
        ? `${TRIGGER_LABELS.removeConditionPrefix}«${describeConditionName(action.conditionKey)}»`
        : TRIGGER_LABELS.removeAllConditions;

      return action.fromCreatureTypes?.length
        ? `${removed}${TRIGGER_LABELS.removeConditionFromTypes}${describeCreatureType(joinCreatureTypeList(action.fromCreatureTypes))}`
        : removed;
    }
    case 'kill':
      return TRIGGER_LABELS.kill;
    case 'revive':
      return action.full
        ? TRIGGER_LABELS.reviveFull
        : `${TRIGGER_LABELS.revivePrefix}${action.hp ?? MIN_REVIVE_HP}`;
    case 'dropHeld':
      return TRIGGER_LABELS.dropHeld;
    case 'restore': {
      if (action.what === 'spellSlot') {
        return `${TRIGGER_LABELS.restoreSlotPrefix}${action.level ?? MIN_SPELL_SLOT_LEVEL}`;
      }

      const counter = `«${action.counter ?? ''}»`;

      const amount =
        action.amount === undefined ? '' : prettifyFormula(action.amount);

      if (action.set) {
        return `${counter}${TRIGGER_LABELS.restoreSetPrefix}${amount || DEFAULT_RESTORE_AMOUNT_TEXT}`;
      }

      return `${TRIGGER_LABELS.restoreCounterPrefix}${counter}${amount ? `${TRIGGER_LABELS.restoreAmountPrefix}${amount}` : ''}`;
    }
    case 'dispel':
      return `${TRIGGER_LABELS.dispelPrefix}${
        action.maxLevelFormula
          ? prettifyFormula(action.maxLevelFormula)
          : action.maxLevel
      }`;
    case 'grantInspiration':
      return TRIGGER_LABELS.grantInspiration;
    case 'move':
      // Перенос вплотную расстояния не читает
      return action.kind === 'bring'
        ? MOVE_KIND_PHRASES.bring
        : `${MOVE_KIND_PHRASES[action.kind]}${action.upTo ? TRIGGER_LABELS.moveUpToPrefix : ''}${formatRulesFeetInWorld(action.distance, options.measure)}`;
    case 'moveArea':
      return action.kind === 'follow'
        ? AREA_SHIFT_PHRASES.follow
        : `${AREA_SHIFT_PHRASES[action.kind]}${formatRulesFeetInWorld(action.distance ?? DEFAULT_TRIGGER_MOVE_DISTANCE, options.measure)}`;
    case 'notify':
      return `${TRIGGER_LABELS.notifyPrefix}«${action.text}»`;
    case 'nextStage':
      return TRIGGER_LABELS.nextStage;
    case 'endCast':
      return (action.whose ?? DEFAULT_CAST_OWNER) === 'recipient'
        ? TRIGGER_LABELS.endRecipientCast
        : TRIGGER_LABELS.endCast;
    case 'removeSelf':
      return TRIGGER_LABELS.removeSelf;
    case 'refreshDuration':
      return TRIGGER_LABELS.refreshDuration;
    default:
      return '';
  }
}

/**
 * Подпись действий, которые выполнятся при данном исходе спасброска.
 *
 * @param trigger - срабатывание
 * @param saved - пройден ли спасбросок
 * @param options - настройки
 * @returns перечисление либо «ничего»
 */
function describeOutcomeActions(
  trigger: EffectTrigger,
  saved: boolean,
  options: EffectTriggerDescribeOptions,
): string {
  const parts = trigger.actions.flatMap((action) => {
    const gate = resolveTriggerActionGate(trigger, action);

    if (gate === (saved ? 'failed' : 'saved')) {
      return [];
    }

    if (saved && action.type === 'damage' && action.halfOnSave) {
      return [TRIGGER_LABELS.halfDamage];
    }

    const label = describeAction(action, options);

    return label ? [label] : [];
  });

  return parts.length > 0
    ? parts.join(TRIGGER_LABELS.listJoiner)
    : TRIGGER_LABELS.nothing;
}

/**
 * Когда срабатывает.
 *
 * @param trigger - срабатывание
 * @param measure - система мер мира; нет — футы
 * @returns подпись момента
 */
function describeMoment(
  trigger: EffectTrigger,
  measure: WorldDistanceMeasure | undefined,
): string {
  if (trigger.event === 'attackRoll' && trigger.role) {
    return ATTACK_ROLE_EVENT_LABELS[trigger.role];
  }

  if (triggerEventHasRestType(trigger.event)) {
    return REST_EVENT_LABELS[trigger.restType ?? DEFAULT_TRIGGER_REST_TYPE];
  }

  if (triggerEventHasPathFeet(trigger.event) && trigger.everyFeet) {
    return describePathStep(trigger.everyFeet, measure);
  }

  const label = TRIGGER_EVENT_LABELS[trigger.event];

  return isTurnTriggerEvent(trigger.event) && trigger.turnOf === 'source'
    ? `${label}${TRIGGER_LABELS.sourceTurnSuffix}`
    : label;
}

/**
 * Прежняя фраза срабатывания, которое выражает старое поле.
 *
 * @param trigger - срабатывание
 * @param options - настройки
 * @returns фраза, пустая строка (описывать нечего) либо `null`, если это не
 *   старое поле
 */
function describeLegacyShape(
  trigger: EffectTrigger,
  options: EffectTriggerDescribeOptions,
): string | null {
  const kind = classifyLegacyTrigger(trigger);
  const [action] = trigger.actions;

  const timing =
    trigger.event === 'turnStart'
      ? TRIGGER_LABELS.startOfTurn
      : TRIGGER_LABELS.endOfTurn;

  if (kind === 'recurringDamage' && action.type === 'damage') {
    const damage = describeEffectDamageParts(action.parts);

    if (!damage) {
      return '';
    }

    const { save } = trigger;

    const saveClause = save
      ? ` (${TRIGGER_LABELS.savePrefix}${describeSaveAbilitiesGenitive(save)}, ${options.formatDc(save)}${TRIGGER_LABELS.damageSaveSuccess}${RECURRING_DAMAGE_SUCCESS_LABELS[action.halfOnSave ? 'half' : 'negate']})`
      : '';

    return `${TRIGGER_LABELS.everyTurnPrefix}${damage}${timing}${saveClause}`;
  }

  if (kind === 'recurringSave' && trigger.save) {
    const { ability } = trigger.save;

    return `${TRIGGER_LABELS.recurringSavePrefix}${ABILITY_GENITIVE_LABELS[ability]} ${options.formatDc(trigger.save)}${timing}${TRIGGER_LABELS.recurringSaveSuffix}`;
  }

  if (kind === 'consumeOn' && trigger.role) {
    return CONSUME_ON_LABELS[trigger.role];
  }

  return null;
}

/**
 * Подпись режима спасброска.
 *
 * @param mode - режим
 * @returns продолжение фразы либо пустая строка
 */
function describeSaveMode(mode: EffectTriggerSaveMode | undefined): string {
  if (mode === 'advantage') {
    return TRIGGER_LABELS.saveModeAdvantage;
  }

  return mode === 'disadvantage' ? TRIGGER_LABELS.saveModeDisadvantage : '';
}

/**
 * Цена ресурсом срабатывания.
 *
 * @param trigger - срабатывание
 * @returns продолжение фразы либо пустая строка
 */
function describeTriggerPay(trigger: EffectTrigger): string {
  return trigger.pay
    ? `${EFFECT_PRICE_LABELS.payClausePrefix}${describeEffectPay(trigger.pay)}`
    : '';
}

/**
 * Лимит «не чаще N раз за период».
 *
 * @param trigger - срабатывание
 * @returns продолжение фразы либо пустая строка
 */
function describeLimit(trigger: EffectTrigger): string {
  if (!trigger.limit) {
    return '';
  }

  const { max, per } = trigger.limit;

  const times =
    max === 1 ? TRIGGER_LABELS.limitOnce : `${max}${TRIGGER_LABELS.limitTimes}`;

  return `${TRIGGER_LABELS.limitPrefix}${times}${TRIGGER_LABELS.limitPeriodPrefix}${LIMIT_PERIOD_LABELS[per]}`;
}

/**
 * Настройки сводки по умолчанию: Сл — общей подписью, расстояния — в футах.
 */
const DEFAULT_DESCRIBE_OPTIONS: EffectTriggerDescribeOptions = {
  formatDc: formatEffectSaveDc,
};

/**
 * Фраза срабатывания для сводки — продолжение перечисления со строчной буквы.
 *
 * @param trigger - срабатывание
 * @param options - настройки; нет — Сл общей подписью, расстояния в футах
 * @returns фраза либо пустая строка, если описывать нечего
 */
export function describeEffectTrigger(
  trigger: EffectTrigger,
  options: EffectTriggerDescribeOptions = DEFAULT_DESCRIBE_OPTIONS,
): string {
  const legacy = describeLegacyShape(trigger, options);

  if (legacy !== null) {
    return legacy;
  }

  const condition = trigger.condition
    ? `${TRIGGER_LABELS.conditionPrefix}${describeTriggerCondition(trigger.condition, options.measure)}`
    : '';

  const recipient = describeTriggerRecipient(trigger, options.measure);

  const moment = `${describeMoment(trigger, options.measure)}${condition}${recipient}`;
  const limit = `${describeTriggerPay(trigger)}${describeLimit(trigger)}`;

  const { variants } = trigger;

  if (variants && variants.length > 0) {
    const choices = variants
      .map((variant) => {
        const branch = resolveTriggerVariant(trigger, variant);

        const variantCondition = variant.condition
          ? `${TRIGGER_LABELS.conditionPrefix}${describeTriggerCondition(variant.condition, options.measure)}`
          : '';

        return `${variant.label}${variantCondition}${TRIGGER_LABELS.variantLabelJoiner}${describeTriggerBody(branch, options, TRIGGER_LABELS.listJoiner)}${describeTriggerPay(branch)}`;
      })
      .join(TRIGGER_LABELS.clauseJoiner);

    return `${moment}: ${TRIGGER_LABELS.variantsPrefix}${choices}${limit}`;
  }

  return `${moment}: ${describeTriggerBody(trigger, options, TRIGGER_LABELS.clauseJoiner)}${limit}`;
}

/**
 * Что делает срабатывание после момента: спасбросок с исходами либо действия.
 *
 * @param trigger - срабатывание (ветка без вариантов)
 * @param options - настройки
 * @param joiner - чем разделять спасбросок, провал и успех
 * @returns фраза
 */
function describeTriggerBody(
  trigger: EffectTrigger,
  options: EffectTriggerDescribeOptions,
  joiner: string,
): string {
  if (!trigger.save) {
    return describeOutcomeActions(trigger, false, options);
  }

  const { ability, mode } = trigger.save;

  const dcLabel = options.formatDc(trigger.save);

  return [
    `${TRIGGER_LABELS.savePrefix}${ABILITY_GENITIVE_LABELS[ability]}${describeSaveMode(mode)}, ${dcLabel}`,
    `${TRIGGER_LABELS.failurePrefix}${describeOutcomeActions(trigger, false, options)}`,
    `${TRIGGER_LABELS.successPrefix}${describeOutcomeActions(trigger, true, options)}`,
  ].join(joiner);
}

/**
 * Что случится по выбору одного варианта — подсказка в вопросе владельцу:
 * спасбросок с исходами либо действия, и цена.
 *
 * @param trigger - срабатывание выбранного варианта
 * @param measure - система мер мира; нет — футы
 * @returns фраза
 */
export function describeTriggerOutcome(
  trigger: EffectTrigger,
  measure?: WorldDistanceMeasure,
): string {
  return `${describeTriggerBody(trigger, { formatDc: formatEffectSaveDc, measure }, TRIGGER_LABELS.listJoiner)}${describeTriggerPay(trigger)}`;
}

/**
 * Короткая сводка действий срабатывания — для вопроса человеку: «что будет,
 * если согласиться».
 *
 * Отличается от {@link describeEffectTrigger} тем, что не разбирает момент,
 * условие и спасбросок: в окне вопроса важно только, что случится.
 *
 * @param trigger - срабатывание
 * @param measure - система мер мира; нет — футы
 * @returns перечисление действий; пустая строка, если описывать нечего
 */
export function describeTriggerActions(
  trigger: EffectTrigger,
  measure?: WorldDistanceMeasure,
): string {
  return trigger.actions
    .map((action) =>
      describeAction(action, { formatDc: formatEffectSaveDc, measure }),
    )
    .filter((text) => text.length > 0)
    .join(TRIGGER_LABELS.actionJoiner);
}
