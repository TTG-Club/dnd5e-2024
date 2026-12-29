/**
 * Авто-описание активного эффекта.
 *
 * Чистая функция `describeActiveEffect` собирает человекочитаемое описание
 * эффекта из его настроек (модификаторы, флаги, спасбросок, урон, длительность
 * и т.д.), переиспользуя единые локализованные подписи системы. Используется
 * в редакторе эффекта (предпросмотр + кнопка «Сгенерировать») и пригодна для
 * любого read-only отображения.
 *
 * `buildActiveEffectDetails` собирает то же самое разделами — для карточки
 * просмотра эффекта, где одной строкой уже не обойтись.
 *
 * Сознательно не трогает поле `name` и не зависит от рантайма актора —
 * описывает только то, «как настроен эффект».
 */

import type {
  ActiveEffect,
  EffectChange,
  EffectDuration,
  EffectEscape,
  EffectLight,
  EffectSave,
  EffectSaveOverride,
  SaveOverridePeriod,
} from './activeEffectTypes.js';
import type { SaveDcSource } from './effectSaveDc.js';
import type { DamageTypeChoiceMode, HealKind } from './formulaTokens.js';
import type { DamagePart } from './types.js';
import type { WorldDistanceMeasure } from './worldDistance.js';

import {
  AREA_TRIGGER_LABELS,
  DEFAULT_ESCAPE_ACTOR,
  EFFECT_ATTACK_TRIGGER_LABELS,
  EFFECT_CHANGE_MODE_LABELS,
  EFFECT_CONDITION_SUGGESTIONS,
  EFFECT_DURATION_LABELS,
  EFFECT_FLAG_LABELS,
  EFFECT_TARGET_SUGGESTIONS,
  isCreatureTypeChangeKey,
  isUseActivatedEffect,
  splitConditionGroups,
} from './activeEffectTypes.js';
import { getConditionEntry } from './conditionTemplates.js';
import {
  ABILITY_LABELS,
  FEET_SHORT_LABEL,
  labelFormulaVariable,
  labelFormulaVariables,
  ROUND_PLURAL_FORMS,
} from './consts.js';
import {
  describeCreatureTypeCondition,
  parseAnyCreatureTypeCondition,
} from './creatureTypeCondition.js';
import { getShortDamageTypeLabel } from './damageConstants.js';
import { renderReadableDiceExpressions } from './diceCountExpressions.js';
import { describeCastRule } from './effectCastRule.js';
import {
  describeEscapeChecks,
  EFFECT_ESCAPE_ACTOR_LABELS,
  EFFECT_ESCAPE_ROLL_MODE_LABELS,
  formatEffectActionCost,
  listEscapeChecks,
} from './effectEscape.js';
import {
  describeEffectPaid,
  describeEffectPay,
  EFFECT_PRICE_LABELS,
} from './effectPayTypes.js';
import { isDiceFormulaValue } from './effectPipeline.js';
import { describeEffectTimeLeft } from './effectTimeLeft.js';
import { renderReadableFormula } from './formulaParser.js';
import {
  detectFormulaDamageType,
  detectFormulaHealKind,
  hasDamageTypeToken,
  hasHealToken,
  hasTargetToken,
  readDamageTypeChoiceToken,
  stripDamageTypeTokens,
  stripHealTokens,
} from './formulaTokens.js';
import { describeSaveAbilities } from './saveAbilityChoice.js';
import { describeSaveSourceCondition } from './saveSourceTraits.js';
import { AREA_SHAPE_LABELS, SPELL_SCHOOL_OPTIONS } from './spellTypes.js';
import { describeChangeOptionValue } from './weaponOverrides.js';
import { formatRulesFeetInWorld, localizeFeetLabel } from './worldDistance.js';

/** Подпись ключа модификатора (`armorClass` → «Класс доспеха (AC)»). */
const TARGET_LABELS = new Map(
  EFFECT_TARGET_SUGGESTIONS.map((entry) => [entry.value, entry.label]),
);

/** Между группами условия, соединёнными «или» */
export const CONDITION_OR_JOINER = ' или ';

/** Подпись кода-условия (`roll.isCritical === true` → «… Крит»). */
const CONDITION_LABELS = new Map(
  EFFECT_CONDITION_SUGGESTIONS.map((entry) => [entry.value, entry.label]),
);

/**
 * Подпись флага (`attack.disadvantage` → «Помеха на все атаки»). Через `Map`,
 * чтобы безопасно искать по произвольной строке (флаги бывают кастомные) без
 * `as`-каста по ключу Record.
 */
const FLAG_LABELS = new Map<string, string>(Object.entries(EFFECT_FLAG_LABELS));

/** Подписи цели ауры (кого она задевает). */
const AURA_TARGET_LABELS: Record<'allies' | 'enemies' | 'all', string> = {
  allies: 'союзники',
  enemies: 'враги',
  all: 'все существа',
};

/**
 * Русское название состояния по ключу — канонного или заведённого в мире.
 *
 * @param conditionKey - ключ состояния
 * @returns название; незнакомый ключ отдаётся как есть
 */
export function describeConditionName(conditionKey: string): string {
  return getConditionEntry(conditionKey)?.nameRu ?? conditionKey;
}

/**
 * Подпись ключа модификатора (`armorClass` → «Класс доспеха (AC)»). Подпись
 * с футами («Досягаемость…, фт») в метрическом мире — с метрами.
 *
 * @param key - ключ строки модификатора
 * @param measure - система мер мира; нет — футы
 * @returns подпись; незнакомый ключ отдаётся как есть
 */
export function describeEffectChangeKey(
  key: string,
  measure?: WorldDistanceMeasure,
): string {
  const label = TARGET_LABELS.get(key);

  return label ? localizeFeetLabel(label, measure) : key;
}

/** Приставки ключей модификаторов, значение которых — расстояние в футах */
const DISTANCE_CHANGE_KEY_PREFIXES: readonly string[] = [
  'movement.',
  'jump.',
  'sense.',
];

/**
 * Расстояние ли значение модификатора (скорость, прыжок, чувство): его число
 * показывается в единице мира.
 *
 * @param key - ключ строки модификатора
 * @returns `true` для скоростей, прыжков и чувств
 */
export function isDistanceEffectChangeKey(key: string): boolean {
  return DISTANCE_CHANGE_KEY_PREFIXES.some((prefix) => key.startsWith(prefix));
}

/**
 * Подпись флага эффекта (`attack.disadvantage` → «Помеха на все атаки»).
 *
 * @param flag - ключ флага
 * @returns подпись; незнакомый флаг отдаётся как есть
 */
export function describeEffectFlag(flag: string): string {
  return FLAG_LABELS.get(flag) ?? flag;
}

/** Русская плюрализация: pluralize(2, ['раунд', 'раунда', 'раундов']). */
function pluralize(count: number, forms: [string, string, string]): string {
  const abs = Math.abs(count) % 100;
  const last = abs % 10;

  if (abs > 10 && abs < 20) {
    return forms[2];
  }

  if (last > 1 && last < 5) {
    return forms[1];
  }

  if (last === 1) {
    return forms[0];
  }

  return forms[2];
}

/**
 * Заглавная первая буква — строки собираются из разных источников.
 *
 * @param text - строка
 * @returns строка с заглавной первой буквой
 */
export function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Проверка, что строка — «голое» число (с опциональным знаком). */
function isNumeric(value: string): boolean {
  return /^[+-]?\d+(?:\.\d+)?$/.test(value.trim());
}

/**
 * Между подписью ключа и значением, которое режима не читает: «Тип существа:
 * нежить»
 */
const MODELESS_VALUE_JOINER = ': ';

/** Приставка подписи сложности: «Сл 13», «Сл 8 + бонус мастерства» */
const SAVE_DC_PREFIX = 'Сл ';

/**
 * Подпись Сл спасброска: формула словами («Сл 8 + бонус мастерства + мод.
 * Силы»), `0` у эффектов заклинаний и действий — «Сл заклинателя».
 *
 * @param save - Сл из эффекта
 * @returns подпись сложности
 */
export function formatEffectSaveDc(save: SaveDcSource): string {
  if (save.dcFormula) {
    const readable = prettifyFormula(save.dcFormula);

    // Подпись токена Сл сама начинается со «Сл» («Сл захвата и толчка»,
    // «Сл заклинаний»): вторая приставка читалась бы «Сл Сл …»
    return readable.startsWith(SAVE_DC_PREFIX)
      ? readable
      : `${SAVE_DC_PREFIX}${readable}`;
  }

  return save.dc === 0
    ? `${SAVE_DC_PREFIX}заклинателя`
    : `${SAVE_DC_PREFIX}${save.dc}`;
}

/** Что даёт успешный спасбросок против урона каждый ход */
const RECURRING_DAMAGE_SAVE_SUCCESS_LABELS: Record<
  EffectSave['onSuccess'],
  string
> = {
  negate: 'при успехе без урона',
  half: 'при успехе урон вдвое',
};

/**
 * Подпись спасброска против урона каждый ход: «спасбросок (Телосложение,
 * Сл 13), при успехе без урона».
 *
 * @param save - спасбросок против урона
 * @returns подпись
 */
export function describeRecurringDamageSave(save: EffectSave): string {
  return `спасбросок (${ABILITY_LABELS[save.ability]}, ${formatEffectSaveDc(save)}), ${RECURRING_DAMAGE_SAVE_SUCCESS_LABELS[save.onSuccess]}`;
}

/**
 * Формула словами. Чистая арифметика разбирается парсером — функции
 * `floor`/`min`/`steps` читаются словами, а не кодом; формула с токенами урона
 * описывается как часть урона; кости с выражением в числе или грани —
 * рядом правил («1к6, +1к6 на 3 и 5 уровнях в классе»); прочее — заменой
 * токенов.
 *
 * @param value - формула
 * @returns читаемая запись
 */
export function prettifyFormula(value: string): string {
  const readable = renderReadableFormula(value, labelFormulaVariable);

  if (readable !== null) {
    return readable;
  }

  if (
    hasDamageTypeToken(value)
    || hasHealToken(value)
    || hasTargetToken(value)
  ) {
    return describeEffectDamageParts([{ formula: value }]);
  }

  return (
    renderReadableDiceExpressions(value, labelFormulaVariable)
    ?? labelFormulaVariables(value)
  );
}

/**
 * Форматирует значение одного модификатора в духе «+5 фт» / «×2».
 *
 * Режим подписывается своим словом, а не сводится к прибавке: «заменить 60» и
 * «+60» дают разный итог, и окна настройки листа показывают строку эффекта
 * именно этой подписью — общей с описанием самого эффекта, чтобы две подписи
 * одного и того же не разошлись.
 *
 * Расстояние (скорость, прыжок, чувство) в метрическом мире — в метрах:
 * число пересчитывается, формула остаётся в футах правил и подписывается
 * футами — движок считает её в футах.
 *
 * @param change - строка модификатора эффекта
 * @param measure - система мер мира; нет — футы
 * @returns подпись значения со знаком, множителем или словом режима
 */
export function describeChangeValue(
  change: EffectChange,
  measure?: WorldDistanceMeasure,
): string {
  const isDistance = isDistanceEffectChangeKey(change.key);
  const feetUnit = isDistance ? ` ${FEET_SHORT_LABEL}` : '';

  /**
   * Число значения: расстояние — в единице мира; формулу пересчитать нельзя,
   * она остаётся в футах с подписью футов.
   *
   * @param value - число строки модификатора
   * @returns число, у расстояния — с подписью единицы мира
   */
  const formatNumber = (value: number): string =>
    isDistance ? formatRulesFeetInWorld(value, measure) : `${value}`;

  // Характеристика и тип урона оружия — слова из списка, а не формула
  const optionLabel = describeChangeOptionValue(change.key, change.value);

  if (optionLabel) {
    // Тип существа заменяется или добавляется по ключу, режим строки он не
    // читает — «добавить: нежить» обещало бы то, чего нет
    return isCreatureTypeChangeKey(change.key)
      ? optionLabel.toLowerCase()
      : `${EFFECT_CHANGE_MODE_LABELS[change.mode].toLowerCase()}: ${optionLabel}`;
  }

  if (change.mode === 'add') {
    if (isNumeric(change.value)) {
      const numeric = Number(change.value);
      const sign = numeric < 0 ? '−' : '+';

      return `${sign}${formatNumber(Math.abs(numeric))}`;
    }

    // Вычитаемая кость («−1к4» к броску) читается минусом, а не «+-1к4»
    const formula = change.value.trim();

    return formula.startsWith('-')
      ? `−${prettifyFormula(formula.slice(1).trim())}${feetUnit}`
      : `+${prettifyFormula(formula)}${feetUnit}`;
  }

  if (change.mode === 'multiply') {
    return `×${change.value}`;
  }

  const modeLabel = EFFECT_CHANGE_MODE_LABELS[change.mode].toLowerCase();

  return isNumeric(change.value)
    ? `${modeLabel} ${formatNumber(Number(change.value))}`
    : `${modeLabel} ${prettifyFormula(change.value)}${feetUnit}`;
}

/**
 * Расшифровка значения строки для подписи под полем: «Значение: +2 + (уровень
 * в классе / 4, с округлением вниз)». Число или кость и так понятны — для них
 * пустая строка, чтобы подпись не повторяла поле.
 *
 * @param change - строка модификатора
 * @param measure - система мер мира; нет — футы
 * @returns расшифровка либо пустая строка
 */
export function describeEffectChangeValueHint(
  change: EffectChange,
  measure?: WorldDistanceMeasure,
): string {
  const value = change.value.trim();

  // Число и кость без переменных понятны и так — подпись повторила бы поле
  const isSelfExplanatory =
    value === ''
    || isNumeric(value)
    || (isDiceFormulaValue(value) && !value.includes('@'));

  if (isSelfExplanatory) {
    return '';
  }

  return describeChangeValue(change, measure);
}

/**
 * Описывает один модификатор: «Класс доспеха (AC) +5 (только: …)».
 *
 * @param change - строка модификатора эффекта
 * @param measure - система мер мира; нет — футы
 * @returns подпись модификатора с условием
 */
export function describeEffectChange(
  change: EffectChange,
  measure?: WorldDistanceMeasure,
): string {
  const keyLabel = describeEffectChangeKey(change.key, measure);

  const joiner = isCreatureTypeChangeKey(change.key)
    ? MODELESS_VALUE_JOINER
    : ' ';

  const base = `${keyLabel}${joiner}${describeChangeValue(change, measure)}`;

  const condition = change.condition?.trim();

  if (!condition) {
    return base;
  }

  return `${base} (только: ${describeEffectChangeCondition(condition)})`;
}

/**
 * Название школы заклинаний по ключу; незнакомый ключ отдаётся как есть.
 *
 * @param key - ключ школы (`divination`)
 * @returns название в нижнем регистре
 */
function describeSpellSchoolKey(key: string): string {
  const found = SPELL_SCHOOL_OPTIONS.find((option) => option.value === key);

  return found ? found.label.toLowerCase() : key;
}

/**
 * Подпись условия, в том числе составного: части, соединённые `&&`, читаются
 * как «… и …». Незнакомая часть отдаётся кодом — лучше показать автору
 * непонятную строку, чем скрыть от него условие целиком.
 *
 * @param condition - строка условия
 * @returns человекочитаемая подпись
 */
export function describeEffectChangeCondition(condition: string): string {
  // Условие целиком из словаря (Скрытая атака по правилам) — его подписью:
  // четыре ветки «или» по частям читались бы хуже
  const groups = splitConditionGroups(condition);

  const wholeLabel =
    groups.length > 1 ? CONDITION_LABELS.get(condition.trim()) : undefined;

  if (wholeLabel) {
    return wholeLabel;
  }

  return groups
    .map((group) => describeConditionGroup(group))
    .join(CONDITION_OR_JOINER);
}

/**
 * Подпись одной группы «и»: части через «и».
 *
 * @param group - части группы
 * @returns подпись группы
 */
function describeConditionGroup(group: readonly string[]): string {
  return group
    .map((part) => {
      // Школа и типы урона источника спасброска — свои значения автора:
      // раньше словаря, иначе образец из подсказок отдал бы свою подпись
      const sourceLabel = describeSaveSourceCondition(
        part,
        describeSpellSchoolKey,
        getShortDamageTypeLabel,
      );

      if (sourceLabel) {
        return sourceLabel;
      }

      const label = CONDITION_LABELS.get(part);

      if (label) {
        return label;
      }

      // Список типов и «не из списка» в словаре подсказок поимённо не лежат
      const typeCondition = parseAnyCreatureTypeCondition(part);

      return typeCondition
        ? describeCreatureTypeCondition(
            typeCondition.subject,
            typeCondition.condition,
          )
        : part;
    })
    .join(' и ');
}

/** Подписи условия по цели в формуле урона (токен `@target.<cond>`). */
const DAMAGE_TARGET_LABELS: Record<string, string> = {
  full: 'по цели с полным HP',
  notFull: 'по раненой цели',
};

/** Приставки типа урона на выбор в описании части: `@dmg.choice`/`@dmg.random` */
const DAMAGE_TYPE_CHOICE_PREFIXES: Record<DamageTypeChoiceMode, string> = {
  choose: 'на выбор: ',
  random: 'случайно: ',
};

/**
 * Подпись типа урона части: тип на выбор (`@dmg.choice`), поле `type` либо
 * токен `@dmg.<тип>` в формуле.
 *
 * @param part - часть урона
 * @param formula - формула части без крайних пробелов
 * @returns подпись с ведущим пробелом; пустая строка — типа нет
 */
function describePartTypeLabel(part: DamagePart, formula: string): string {
  const typeChoice = readDamageTypeChoiceToken(formula);

  if (typeChoice) {
    const options = typeChoice.options
      .map((option) => getShortDamageTypeLabel(option))
      .join('/');

    return ` ${DAMAGE_TYPE_CHOICE_PREFIXES[typeChoice.mode]}${options}`;
  }

  const typeKey = part.type ?? detectFormulaDamageType(formula);

  const typeLabel = typeKey ? getShortDamageTypeLabel(typeKey) : '';

  return typeLabel ? ` ${typeLabel}` : '';
}

/** Подписи лечения в описании части: `@heal` и `@heal.temp` */
const HEAL_KIND_LABELS: Record<HealKind, string> = {
  hp: 'лечения',
  temp: 'временных хитов',
};

/**
 * Описывает части урона: «2к8 ядом + 1к6 огненный», «10 лечения». Разбирает
 * токены формулы `@dmg.<тип>` (тип урона), `@heal` (лечение) и
 * `@target.<условие>` (условие по цели), очищая их из отображаемой формулы,
 * чтобы в описании не торчали сырые токены.
 *
 * @param parts - части урона эффекта
 * @returns подпись урона; пустая строка, если формул нет
 */
export function describeEffectDamageParts(parts: DamagePart[]): string {
  return parts
    .filter((part) => part.formula?.trim())
    .map((part) => {
      const formula = part.formula.trim();

      const typeLabel = describePartTypeLabel(part, formula);
      const healKind = detectFormulaHealKind(formula);
      const healLabel = healKind ? ` ${HEAL_KIND_LABELS[healKind]}` : '';

      // Условие по цели: токен @target.<cond>
      const targetToken = formula.match(/@target\.(\w+)/);

      const targetLabel = targetToken
        ? ` (${DAMAGE_TARGET_LABELS[targetToken[1]] ?? targetToken[1]})`
        : '';

      // Чистим формулу от токенов и подставляем подписи @mod.* / @prof / @level
      const cleanFormula = prettifyFormula(
        stripDamageTypeTokens(stripHealTokens(formula))
          .replace(/@target\.\w+/gi, '')
          .trim(),
      );

      return `${cleanFormula}${typeLabel}${healLabel}${targetLabel}`;
    })
    .join(' + ');
}

/**
 * Описывает длительность: «на 1 раунд», «постоянно».
 *
 * @param duration - длительность эффекта
 * @param turnCurrent - срок по ходу кончается с концом ТЕКУЩЕГО хода якоря
 * @returns подпись либо `null`, если сказать нечего («особое», пустое число)
 */
export function describeEffectDuration(
  duration: EffectDuration,
  turnCurrent = false,
): string | null {
  switch (duration.type) {
    case 'permanent':
      return 'постоянно';
    case 'rounds':
    case 'minutes':
    case 'hours':
    case 'days': {
      const value = duration.value ?? 0;

      if (value <= 0) {
        return null;
      }

      const forms: Record<typeof duration.type, [string, string, string]> = {
        rounds: ROUND_PLURAL_FORMS,
        minutes: ['минуту', 'минуты', 'минут'],
        hours: ['час', 'часа', 'часов'],
        days: ['день', 'дня', 'дней'],
      };

      return `на ${value} ${pluralize(value, forms[duration.type])}`;
    }
    case 'turn': {
      const when =
        (duration.turnTiming ?? 'end') === 'end' ? 'конца' : 'начала';

      const whose =
        (duration.turnAnchor ?? 'carrier') === 'source'
          ? 'источника'
          : 'носителя';

      // «До конца текущего хода»: наложенный в ход якоря кончается с ним
      const which = turnCurrent && when === 'конца' ? 'текущего' : 'следующего';

      return `до ${when} ${which} хода ${whose}`;
    }
    case 'special':
    default:
      return null;
  }
}

/**
 * Собирает человекочитаемое описание эффекта из его настроек.
 *
 * Возвращает пустую строку, если описывать нечего (нет модификаторов, флагов,
 * урона и т.п.) — вызывающий код сам решает, что показать вместо неё.
 *
 * @param effect - активный эффект
 * @param measure - система мер мира: расстояния в её единице; нет — футы
 * @returns описание одной строкой
 */
export function describeActiveEffect(
  effect: ActiveEffect,
  measure?: WorldDistanceMeasure,
): string {
  const clauses: string[] = [];

  // 1. Числовые модификаторы
  for (const change of effect.changes) {
    if (change.value?.trim()) {
      clauses.push(describeEffectChange(change, measure));
    }
  }

  // 2. Булевы флаги
  for (const flag of effect.flags) {
    clauses.push(FLAG_LABELS.get(flag) ?? flag);
  }

  // 3. Состояние — канонное или заведённое в мире
  if (effect.conditionKey) {
    const condition = getConditionEntry(effect.conditionKey);

    if (condition) {
      clauses.push(`Состояние: ${condition.nameRu}`);
    }
  }

  // 4. Спасбросок при наложении
  if (effect.applySave) {
    const ability = describeSaveAbilities(effect.applySave);

    const onSuccess =
      effect.applySave.onSuccess === 'half'
        ? 'при успехе урон вдвое'
        : 'при успехе эффект отменяется';

    clauses.push(
      `спасбросок (${ability}, ${formatEffectSaveDc(effect.applySave)}${describeSharedSave(effect.applySave)}), ${describeSaveFailThreshold(effect.applySave)}${onSuccess}`,
    );
  }

  // 5. Урон при наложении
  if (effect.damageParts && effect.damageParts.length > 0) {
    const damage = describeEffectDamageParts(effect.damageParts);

    if (damage) {
      clauses.push(`урон при наложении: ${damage}`);
    }
  }

  // 6. Периодический урон (DoT)
  if (effect.recurringDamage && effect.recurringDamage.damageParts.length > 0) {
    const damage = describeEffectDamageParts(
      effect.recurringDamage.damageParts,
    );

    const timing =
      effect.recurringDamage.timing === 'startOfTurn'
        ? 'в начале хода'
        : 'в конце хода';

    if (damage) {
      const save = effect.recurringDamage.save
        ? `; ${describeRecurringDamageSave(effect.recurringDamage.save)}`
        : '';

      clauses.push(`урон каждый ход (${timing}): ${damage}${save}`);
    }
  }

  // 7. Периодический спасбросок снимает эффект
  if (effect.recurringSave) {
    const ability = ABILITY_LABELS[effect.recurringSave.ability];

    const timing =
      effect.recurringSave.timing === 'startOfTurn'
        ? 'в начале хода'
        : 'в конце хода';

    clauses.push(
      `повторный спасбросок (${ability}, ${formatEffectSaveDc(effect.recurringSave)}) ${timing} снимает эффект`,
    );
  }

  // 8. Аура
  if (effect.aura) {
    const auraTarget = AURA_TARGET_LABELS[effect.aura.target];

    clauses.push(
      `аура ${formatRulesFeetInWorld(effect.aura.radius, measure)} (${auraTarget})`,
    );
  }

  // 9. Триггер области/ауры (кроме поведения по умолчанию «пока внутри»)
  if (effect.areaTrigger && effect.areaTrigger !== 'stay') {
    clauses.push(AREA_TRIGGER_LABELS[effect.areaTrigger].toLowerCase());
  }

  // 10. Иммунитет к состояниям
  if (effect.conditionImmunities && effect.conditionImmunities.length > 0) {
    const names = effect.conditionImmunities
      .map(describeConditionName)
      .join(', ');

    clauses.push(`иммунитет к состояниям: ${names}`);
  }

  // 10a. Провал спасброска — вместо этого успех
  if (effect.saveOverride) {
    clauses.push(describeSaveOverride(effect.saveOverride));
  }

  // 10b. Свет носителя
  if (effect.light) {
    clauses.push(describeEffectLight(effect.light, measure));
  }

  // 11. Только при успешном спасброске уровня действия
  if (effect.applyOnSuccessOnly) {
    clauses.push('только при успешном спасброске');
  }

  // 12. Одноразовость на броске атаки
  if (effect.consumeOn) {
    clauses.push(EFFECT_ATTACK_TRIGGER_LABELS[effect.consumeOn].toLowerCase());
  }

  // 13. Длительность (добавляем в конце, если есть что описывать)
  const duration = describeEffectDuration(
    effect.duration,
    effect.turnCurrent === true,
  );

  if (duration && clauses.length > 0) {
    clauses.push(duration);
  }

  if (clauses.length === 0) {
    return '';
  }

  // Капитализируем первую букву и завершаем точкой.
  const text = clauses.join('; ');
  const capitalized = capitalize(text);

  return capitalized.endsWith('.') ? capitalized : `${capitalized}.`;
}

/**
 * Свет эффекта словами: «излучает яркий свет 20 фт и тусклый ещё 20 фт».
 *
 * @param light - свет эффекта
 * @param measure - система мер мира; нет — футы
 * @returns фраза со строчной буквы
 */
export function describeEffectLight(
  light: EffectLight,
  measure?: WorldDistanceMeasure,
): string {
  const format = (feet: number): string =>
    formatRulesFeetInWorld(feet, measure);

  const parts = [
    ...(light.bright > 0 ? [`яркий свет ${format(light.bright)}`] : []),
    ...(light.dim > 0
      ? [`тусклый ${light.bright > 0 ? 'ещё ' : ''}${format(light.dim)}`]
      : []),
  ];

  return `излучает ${parts.join(' и ')}`;
}

/** Период своего счётчика «провал в успех» — родительным падежом */
const SAVE_OVERRIDE_PERIOD_TEXT: Record<SaveOverridePeriod, string> = {
  shortRest: 'короткого',
  longRest: 'долгого',
};

/**
 * «Провал в успех» словами: «провал спасброска — вместо этого успех, 3 раза
 * до долгого отдыха» или «… за ресурс «luck»».
 *
 * @param override - блок эффекта
 * @returns фраза со строчной буквы
 */
export function describeSaveOverride(override: EffectSaveOverride): string {
  const head = 'провал спасброска — вместо этого успех';

  if (override.counter) {
    return `${head} за ресурс «${override.counter}»`;
  }

  if (!override.limit) {
    return head;
  }

  const { max, per } = override.limit;

  return `${head}, ${max} ${pluralize(max, ['раз', 'раза', 'раз'])} до ${SAVE_OVERRIDE_PERIOD_TEXT[per]} отдыха`;
}

// ── Разбор эффекта разделами (карточка просмотра) ─────────────

/**
 * Раздел разбора эффекта. Ключ нужен показу: по нему подбирается значок
 * раздела — сами значки живут в UI, движок о них не знает.
 */
export type ActiveEffectDetailSectionKey =
  | 'changes'
  | 'flags'
  | 'condition'
  | 'conditionImmunities'
  | 'applySave'
  | 'damage'
  | 'recurringDamage'
  | 'recurringSave'
  | 'aura'
  | 'areaTrigger'
  | 'application'
  | 'duration';

/** Раздел разбора эффекта: заголовок и готовые к показу строки */
export interface ActiveEffectDetailSection {
  /** Ключ раздела */
  key: ActiveEffectDetailSectionKey;
  /** Заголовок раздела */
  title: string;
  /** Строки раздела — уже человекочитаемые, показывать как есть */
  lines: string[];
}

/**
 * Заголовки разделов разбора. Живут рядом с самим разбором: заголовок и
 * строки под ним пишутся одной формулировкой, и разносить их по файлам значило
 * бы править перевод в двух местах.
 */
const DETAIL_SECTION_TITLES: Record<ActiveEffectDetailSectionKey, string> = {
  changes: 'Модификаторы',
  flags: 'Флаги',
  condition: 'Состояние',
  conditionImmunities: 'Иммунитет к состояниям',
  applySave: 'Спасбросок при наложении',
  damage: 'Урон при наложении',
  recurringDamage: 'Периодический урон',
  recurringSave: 'Периодический спасбросок',
  aura: 'Аура',
  areaTrigger: 'Триггер области',
  application: 'Применение',
  duration: 'Длительность',
};

/**
 * Подписи цели эффекта. Только `target`: `self` — поведение по умолчанию, и в
 * разборе оно не упоминается (см. `applicationLines`).
 */
const EFFECT_TARGET_DETAIL_LABELS = {
  target: 'Накладывается на цель при попадании атакой',
  /** Применяемый эффект ложится на цель не ударом, а применением */
  usedOnTarget: 'Копия ложится на выбранную цель',
} as const;

/** Как эффект начинает действовать: применение или переключатель */
const EFFECT_ACTIVATION_DETAIL_LABELS = {
  use: 'Сам не действует — только при применении',
  toggle: 'Включается переключателем',
} as const;

/** Трата хода и область применения */
const EFFECT_ACTIVATION_EXTRA_DETAIL_LABELS = {
  cost: 'трата хода: ',
  area: 'область: ',
  concentration: 'требует концентрации',
} as const;

/** Строка карточки эффекта, который складывается с одноимёнными */
const EFFECT_STACKABLE_DETAIL_LABEL = 'складывается с одноимёнными';

/** Цена ресурсом и потраченное — в разделе «Применение» карточки */
const EFFECT_PAY_DETAIL_LABELS = {
  pay: EFFECT_PRICE_LABELS.payTitle,
  paid: 'потрачено: ',
} as const;

/** Части фразы о действии «вырваться» */
const ESCAPE_DETAIL_LABELS = {
  prefix: 'можно вырваться: ',
  noCheck: 'без проверки',
  unknownDc: 'проверка против Сл источника',
  aftermathPrefix: '; после освобождения — «',
  aftermathSuffix: '»',
  failDamagePrefix: '; при провале — ',
  partJoiner: ', ',
} as const;

/**
 * Действие «вырваться» словами: кто действует, чем платит, какой проверкой и
 * что бывает после.
 *
 * @param escape - блок действия
 * @param measure - система мер мира; нет — футы
 * @returns фраза для карточки эффекта
 */
export function describeEffectEscape(
  escape: EffectEscape,
  measure?: WorldDistanceMeasure,
): string {
  const checks = listEscapeChecks(escape);

  let check: string = ESCAPE_DETAIL_LABELS.noCheck;

  if (escape.check) {
    check =
      checks.length > 0
        ? describeEscapeChecks(checks)
        : ESCAPE_DETAIL_LABELS.unknownDc;
  }

  const mode = escape.check?.mode
    ? EFFECT_ESCAPE_ROLL_MODE_LABELS[escape.check.mode].toLowerCase()
    : '';

  const parts = [
    EFFECT_ESCAPE_ACTOR_LABELS[escape.by ?? DEFAULT_ESCAPE_ACTOR].toLowerCase(),
    formatEffectActionCost(
      escape.cost,
      escape.moveCostFeet,
      measure,
    ).toLowerCase(),
    mode ? `${check} (${mode})` : check,
  ];

  const aftermath = escape.onSuccessApply
    ? `${ESCAPE_DETAIL_LABELS.aftermathPrefix}${describeConditionName(escape.onSuccessApply)}${ESCAPE_DETAIL_LABELS.aftermathSuffix}`
    : '';

  const failDamage = escape.onFailDamage?.length
    ? `${ESCAPE_DETAIL_LABELS.failDamagePrefix}${describeEffectDamageParts(escape.onFailDamage)}`
    : '';

  return `${ESCAPE_DETAIL_LABELS.prefix}${parts.join(ESCAPE_DETAIL_LABELS.partJoiner)}${aftermath}${failDamage}`;
}

/**
 * Строки длительности для карточки: в отличие от однострочного описания,
 * здесь длительность есть всегда — «постоянно» тоже ответ. Остаток раундов
 * показывается отдельно: он живёт на конкретном наложении эффекта, а не в его
 * настройке.
 */
function durationLines(
  duration: EffectDuration,
  turnCurrent: boolean,
  worldTime: number | null,
): string[] {
  const lines = [
    describeEffectDuration(duration, turnCurrent)
      ?? EFFECT_DURATION_LABELS[duration.type],
  ];

  // Срок по игровым часам: остаток — временем, он идёт и вне боя
  const timeLeft = describeEffectTimeLeft(duration, worldTime);

  if (timeLeft) {
    lines.push(`осталось ${timeLeft}`);

    return lines;
  }

  // Остаток минут и часов тоже в раундах: в бою они тикают раундами
  if (
    (duration.type === 'rounds'
      || duration.type === 'minutes'
      || duration.type === 'hours')
    && duration.remaining !== undefined
  ) {
    lines.push(
      `осталось ${duration.remaining} ${pluralize(duration.remaining, ROUND_PLURAL_FORMS)}`,
    );
  }

  return lines;
}

/**
 * Приписка об общем спасброске.
 *
 * @param save - спасбросок эффекта
 * @returns приписка либо пустая строка
 */
export function describeSharedSave(save: Pick<EffectSave, 'shared'>): string {
  return save.shared ? ', общий с другими эффектами' : '';
}

/**
 * Оговорка о пороге провала.
 *
 * @param save - спасбросок эффекта
 * @returns оговорка с запятой либо пустая строка
 */
function describeSaveFailThreshold(save: Pick<EffectSave, 'failBy'>): string {
  return save.failBy === undefined
    ? ''
    : `только при провале на ${save.failBy} или больше, `;
}

/** Строки раздела «Спасбросок при наложении» вместе с оговорками об исходе. */
function applySaveLines(effect: ActiveEffect): string[] {
  const lines: string[] = [];

  if (effect.applySave) {
    const ability = describeSaveAbilities(effect.applySave);

    const onSuccess =
      effect.applySave.onSuccess === 'half'
        ? 'при успехе урон вдвое'
        : 'при успехе эффект отменяется';

    lines.push(
      `${ability}, ${formatEffectSaveDc(effect.applySave)}${describeSharedSave(effect.applySave)} — ${describeSaveFailThreshold(effect.applySave)}${onSuccess}`,
    );
  }

  if (effect.applyOnSuccess) {
    lines.push('накладывается даже при успешном спасброске');
  }

  if (effect.applyOnSuccessOnly) {
    lines.push('накладывается только при успешном спасброске');
  }

  return lines;
}

/**
 * Строки раздела «Аура»: радиус, кого задевает и что с источником.
 *
 * @param effect - активный эффект
 * @param measure - система мер мира; нет — футы
 * @returns строки раздела
 */
function auraLines(
  effect: ActiveEffect,
  measure?: WorldDistanceMeasure,
): string[] {
  if (!effect.aura) {
    return [];
  }

  const lines = [
    `радиус ${formatRulesFeetInWorld(effect.aura.radius, measure)}`,
    `задевает: ${AURA_TARGET_LABELS[effect.aura.target]}`,
  ];

  if (effect.aura.applyToSelf) {
    lines.push('действует и на источник ауры');
  }

  if (effect.aura.visible) {
    lines.push('круг ауры виден на сцене');
  }

  return lines;
}

/** Начало строки правила каста в карточке эффекта */
const CAST_RULE_DETAIL_PREFIX = 'Колдовство носителя — ';

/**
 * Строки раздела «Применение»: на кого ложится, переносится ли, когда спадает.
 *
 * Цель `self` не упоминается намеренно: это поведение по умолчанию, и строкой
 * «применяется к владельцу» раздел появлялся бы у каждого эффекта, ничего при
 * этом не сообщая.
 *
 * @param effect - активный эффект
 * @param measure - система мер мира; нет — футы
 * @returns строки раздела
 */
function applicationLines(
  effect: ActiveEffect,
  measure?: WorldDistanceMeasure,
): string[] {
  const lines: string[] = [];

  if (effect.activation) {
    lines.push(EFFECT_ACTIVATION_DETAIL_LABELS[effect.activation.mode]);

    const { cost, area, concentration } = effect.activation;

    if (concentration) {
      lines.push(EFFECT_ACTIVATION_EXTRA_DETAIL_LABELS.concentration);
    }

    if (cost) {
      lines.push(
        `${EFFECT_ACTIVATION_EXTRA_DETAIL_LABELS.cost}${formatEffectActionCost(cost, undefined, measure).toLowerCase()}`,
      );
    }

    if (area) {
      lines.push(
        `${EFFECT_ACTIVATION_EXTRA_DETAIL_LABELS.area}${AREA_SHAPE_LABELS[area.shape].toLowerCase()} ${formatRulesFeetInWorld(area.size, measure)}`,
      );
    }
  }

  if (effect.pay) {
    lines.push(
      `${EFFECT_PAY_DETAIL_LABELS.pay}${describeEffectPay(effect.pay)}`,
    );
  }

  const paid = describeEffectPaid(effect.paid);

  if (paid) {
    lines.push(`${EFFECT_PAY_DETAIL_LABELS.paid}${paid}`);
  }

  if (effect.escape) {
    lines.push(describeEffectEscape(effect.escape, measure));
  }

  if (effect.castRule) {
    lines.push(
      ...describeCastRule(effect.castRule).map(
        (line) => `${CAST_RULE_DETAIL_PREFIX}${line}`,
      ),
    );
  }

  if (effect.effectTarget === 'target') {
    lines.push(
      isUseActivatedEffect(effect)
        ? EFFECT_TARGET_DETAIL_LABELS.usedOnTarget
        : EFFECT_TARGET_DETAIL_LABELS.target,
    );
  }

  if (effect.transfer) {
    lines.push('переносится с предмета на владельца при экипировке');
  }

  if (effect.consumeOn) {
    lines.push(EFFECT_ATTACK_TRIGGER_LABELS[effect.consumeOn]);
  }

  return lines;
}

/**
 * Разбирает эффект на разделы для карточки просмотра: что он меняет, чем
 * гейтится, как долго держится. Пустые разделы не возвращаются — показывать
 * нечего, значит и заголовка быть не должно.
 *
 * От `describeActiveEffect` отличается только формой: та собирает ту же
 * механику одной строкой (описание эффекта, тултип), эта — списком по темам.
 *
 * @param effect - активный эффект
 * @param worldTime - текущее игровое время (секунды): с ним остаток срока по
 *   часам показывается временем; `null` — часов нет, остаток в раундах
 * @param measure - система мер мира: расстояния в её единице; нет — футы
 * @returns разделы разбора в порядке показа
 */
export function buildActiveEffectDetails(
  effect: ActiveEffect,
  worldTime: number | null = null,
  measure?: WorldDistanceMeasure,
): ActiveEffectDetailSection[] {
  const exhaustionSuffix =
    effect.exhaustionLevel && effect.exhaustionLevel > 0
      ? ` (степень ${effect.exhaustionLevel})`
      : '';

  const sections: Array<{
    key: ActiveEffectDetailSectionKey;
    lines: string[];
  }> = [
    {
      key: 'changes',
      lines: effect.changes
        .filter((change) => change.value?.trim())
        .map((change) => describeEffectChange(change, measure)),
    },
    {
      key: 'flags',
      lines: effect.flags.map((flag) => FLAG_LABELS.get(flag) ?? flag),
    },
    {
      key: 'condition',
      lines: effect.conditionKey
        ? [`${describeConditionName(effect.conditionKey)}${exhaustionSuffix}`]
        : [],
    },
    {
      key: 'conditionImmunities',
      lines: (effect.conditionImmunities ?? []).map(describeConditionName),
    },
    { key: 'applySave', lines: applySaveLines(effect) },
    {
      key: 'damage',
      lines: effect.damageParts?.length
        ? [describeEffectDamageParts(effect.damageParts)].filter(Boolean)
        : [],
    },
    {
      key: 'recurringDamage',
      lines: effect.recurringDamage?.damageParts.length
        ? [
            `${describeEffectDamageParts(effect.recurringDamage.damageParts)} — ${
              effect.recurringDamage.timing === 'startOfTurn'
                ? 'в начале хода'
                : 'в конце хода'
            }`,
            ...(effect.recurringDamage.save
              ? [describeRecurringDamageSave(effect.recurringDamage.save)]
              : []),
          ]
        : [],
    },
    {
      key: 'recurringSave',
      lines: effect.recurringSave
        ? [
            `${ABILITY_LABELS[effect.recurringSave.ability]}, ${formatEffectSaveDc(
              effect.recurringSave,
            )} ${
              effect.recurringSave.timing === 'startOfTurn'
                ? 'в начале хода'
                : 'в конце хода'
            } — успех снимает эффект`,
          ]
        : [],
    },
    { key: 'aura', lines: auraLines(effect, measure) },
    {
      key: 'areaTrigger',
      lines: effect.areaTrigger
        ? [AREA_TRIGGER_LABELS[effect.areaTrigger]]
        : [],
    },
    { key: 'application', lines: applicationLines(effect, measure) },
    {
      key: 'duration',
      lines: [
        ...durationLines(
          effect.duration,
          effect.turnCurrent === true,
          worldTime,
        ),
        ...(effect.stackable ? [EFFECT_STACKABLE_DETAIL_LABEL] : []),
      ],
    },
  ];

  return sections
    .filter((section) => section.lines.length > 0)
    .map((section) => ({
      key: section.key,
      title: DETAIL_SECTION_TITLES[section.key],
      lines: section.lines.map(capitalize),
    }));
}
