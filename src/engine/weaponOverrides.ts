/**
 * Замены свойств оружия от эффектов: кость урона, характеристика атаки и тип
 * урона («Дубинка» — дубинка и боевой посох бьют к8 заклинательной
 * характеристикой).
 *
 * Конвейер складывает строки `weapon.*` в `ResolvedActorStats.weaponOverrides`,
 * не зная, о каком оружии речь. Здесь каждое оружие выбирает свои: по виду из
 * условия `weapon.baseType` и по предмету, на котором лежит эффект.
 *
 * @module system/dnd/weaponOverrides
 */

import type {
  EffectChange,
  EffectChangeMode,
  ResolvedActorStats,
  WeaponOverrideEntry,
  WeaponTraitCondition,
} from './activeEffectTypes.js';
import type { DnDGameItem } from './dndEntities.js';
import type { AbilityType, DamagePart, DefensibleDamageType } from './types.js';

import {
  isCreatureTypeChangeKey,
  isMultiOptionValueKey,
  isOptionValueKey,
  joinWeaponOverrideList,
  SNEAK_ATTACK_SAVE_DOUBLE_KEY,
  SPELL_DAMAGE_TYPE_KEY,
  splitWeaponOverrideList,
  WEAPON_ATTACK_ABILITY_KEY,
  WEAPON_DAMAGE_DICE_KEY,
  WEAPON_DAMAGE_TYPE_KEY,
  WEAPON_OWN_DAMAGE_TYPE_LABEL,
  WEAPON_OWN_DAMAGE_TYPE_VALUE,
  WEAPON_SPELL_ABILITY_LABEL,
  WEAPON_SPELL_ABILITY_VALUE,
} from './activeEffectTypes.js';
import { isVersatileTwoHandedGrip } from './calculations.js';
import {
  ABILITY_OPTIONS,
  CREATURE_CATEGORY_OPTIONS,
  isAbilityType,
} from './consts.js';
import {
  DAMAGE_TYPE_LABELS,
  isDefensibleDamageType,
} from './damageConstants.js';
import { estimateDiceAverage } from './diceFormula.js';
import {
  buildDamageTypeChoiceToken,
  detectFormulaDamageType,
  stripDamageTypeTokens,
} from './formulaTokens.js';
import { isUnarmedStrikeWeapon } from './unarmedStrike.js';
import {
  buildWeaponConditionFacts,
  weaponTraitHolds,
} from './weaponConditions.js';

/** Итоговые замены одного оружия */
export interface WeaponOverride {
  /** Кость урона базовой части (`1к8`) */
  damageDice?: string;
  /** Характеристика атаки и урона */
  attackAbility?: AbilityType;
  /**
   * Характеристики «лучшая из»: берётся та, у которой модификатор больше, —
   * вместе со своей характеристикой оружия (или заменённой
   * {@link WeaponOverride.attackAbility}). Выбирает расчёт оружия: ему
   * известны характеристики владельца
   */
  attackAbilityChoices?: AbilityType[];
  /** Тип урона базовой части */
  damageType?: DefensibleDamageType;
  /**
   * Типы урона базовой части на выбор бьющего: в формулу ложится
   * `@dmg.choice(…)`, и окно броска спрашивает тип.
   * {@link WEAPON_OWN_DAMAGE_TYPE_VALUE} — свой тип оружия
   */
  damageTypeChoices?: string[];
  /** Названия эффектов, давших замены, — для подписи в разборе */
  sourceNames: string[];
}

/** Разделитель слагаемых формулы урона */
const FORMULA_TERM_SEPARATOR = '+';

/**
 * Есть ли у оружия свойство из условия замены.
 *
 * @param weapon - оружие
 * @param trait - категория, свойство или дальность
 * @returns `true`, если совпадает
 */
function weaponHasTrait(
  weapon: DnDGameItem,
  trait: WeaponTraitCondition,
): boolean {
  return weaponTraitHolds(trait, buildWeaponConditionFacts(weapon));
}

/**
 * Касается ли запись этого оружия.
 *
 * @param entry - запись замены
 * @param weapon - оружие
 * @returns `true`, если вид и предмет подходят
 */
function entryReachesWeapon(
  entry: WeaponOverrideEntry,
  weapon: DnDGameItem,
): boolean {
  if (entry.itemId !== undefined && entry.itemId !== weapon.id) {
    return false;
  }

  // Категория, свойства и дальность из условия — должны совпасть все
  const traits = entry.weaponTraits ?? [];

  if (!traits.every((trait) => weaponHasTrait(weapon, trait))) {
    return false;
  }

  // Замена без вида касается любого оружия, но не кулака: безоружный удар —
  // не оружие, и «кость любого оружия» его не меняет. Удар замена находит
  // только по его виду — `weapon.baseType === "unarmed-strike"`
  if (entry.baseTypes === undefined) {
    return !isUnarmedStrikeWeapon(weapon);
  }

  return (
    weapon.baseType !== undefined && entry.baseTypes.includes(weapon.baseType)
  );
}

/** Режим строки «Повысить до»: берётся лучшее из своего и данного */
const UPGRADE_MODE: EffectChangeMode = 'upgrade';

/** Число без костей — у удара кулаком «кость» урона `1` */
const FLAT_NUMBER_PATTERN = /^\d+(?:\.\d+)?$/;

/**
 * Средний урон слагаемого кости: `1к8` — 4.5, число `1` — 1. По нему
 * сравниваются кости «Повысить до».
 *
 * @param term - кость или число без токенов
 * @returns средний урон; нечитаемое — 0
 */
function estimateDamageTermAverage(term: string): number {
  const trimmed = term.trim();

  return FLAT_NUMBER_PATTERN.test(trimmed)
    ? Number(trimmed)
    : estimateDiceAverage(trimmed);
}

/**
 * Своя кость оружия — первое слагаемое базовой части с учётом хвата.
 *
 * @param weapon - оружие
 * @returns кость без токенов типа; нет урона — пустая строка
 */
function readOwnDamageDice(weapon: DnDGameItem): string {
  const basePart = weapon.damageParts?.[0];

  if (!basePart) {
    return '';
  }

  const formula =
    isVersatileTwoHandedGrip(weapon) && basePart.versatileFormula
      ? basePart.versatileFormula
      : basePart.formula;

  const [firstTerm = ''] = formula.split(FORMULA_TERM_SEPARATOR);

  return stripDamageTypeTokens(firstTerm).trim();
}

/**
 * Применяет к итогу запись замены кости. «Повысить до» берёт большую по
 * среднему урону — против уже заменённой кости или своей кости оружия.
 *
 * @param override - итог (меняется на месте: это объект одного расчёта)
 * @param entry - запись замены
 * @param weapon - оружие
 * @returns `true`, если запись что-то дала
 */
function applyDiceEntry(
  override: WeaponOverride,
  entry: WeaponOverrideEntry,
  weapon: DnDGameItem,
): boolean {
  if (entry.mode === UPGRADE_MODE) {
    const current = override.damageDice ?? readOwnDamageDice(weapon);

    if (
      estimateDamageTermAverage(entry.value)
      <= estimateDamageTermAverage(current)
    ) {
      return false;
    }
  }

  override.damageDice = entry.value;

  return true;
}

/**
 * Применяет к итогу запись замены характеристики. Одно слово — замена, как
 * раньше; список или «Повысить до» копят «лучшую из».
 *
 * @param override - итог (меняется на месте)
 * @param entry - запись замены
 * @returns `true`, если запись что-то дала
 */
function applyAbilityEntry(
  override: WeaponOverride,
  entry: WeaponOverrideEntry,
): boolean {
  const abilities = splitWeaponOverrideList(entry.value).filter(isAbilityType);
  const [single] = abilities;

  if (!single) {
    return false;
  }

  if (abilities.length === 1 && entry.mode !== UPGRADE_MODE) {
    override.attackAbility = single;

    return true;
  }

  override.attackAbilityChoices = [
    ...(override.attackAbilityChoices ?? []),
    ...abilities,
  ];

  return true;
}

/**
 * Применяет к итогу запись замены типа урона. Один тип — замена; несколько —
 * тип на выбор бьющего.
 *
 * @param override - итог (меняется на месте)
 * @param entry - запись замены
 * @returns `true`, если запись что-то дала
 */
function applyDamageTypeEntry(
  override: WeaponOverride,
  entry: WeaponOverrideEntry,
): boolean {
  const types = splitWeaponOverrideList(entry.value).filter(
    (value) =>
      isDefensibleDamageType(value) || value === WEAPON_OWN_DAMAGE_TYPE_VALUE,
  );

  const [single] = types;

  if (types.length === 1 && single && isDefensibleDamageType(single)) {
    override.damageType = single;
    override.damageTypeChoices = undefined;

    return true;
  }

  if (types.length > 1) {
    override.damageTypeChoices = types;
    override.damageType = undefined;

    return true;
  }

  return false;
}

/**
 * Собирает замены свойств одного оружия.
 *
 * Строки идут по приоритету, при равном побеждает последняя — как режим
 * «Заменить» у числовых ключей. «Повысить до» у кости побеждает, только
 * если её средний урон больше («Боевые искусства» к8 и «Драчун» к4 — к8).
 * Характеристика `spell`, не связанная при сотворении, и незнакомый тип
 * урона пропускаются: оружие остаётся при своих.
 *
 * @param weapon - оружие
 * @param resolvedStats - итоговые статы владельца (нет — замен нет)
 * @returns замены оружия; пустой объект, если их нет
 */
export function resolveWeaponOverride(
  weapon: DnDGameItem,
  resolvedStats?: ResolvedActorStats,
): WeaponOverride {
  const override: WeaponOverride = { sourceNames: [] };

  const entries = (resolvedStats?.weaponOverrides ?? [])
    .filter((entry) => entryReachesWeapon(entry, weapon))
    .sort((entryA, entryB) => entryA.priority - entryB.priority);

  for (const entry of entries) {
    let applied = false;

    if (entry.key === WEAPON_DAMAGE_DICE_KEY) {
      applied = applyDiceEntry(override, entry, weapon);
    } else if (entry.key === WEAPON_ATTACK_ABILITY_KEY) {
      applied = applyAbilityEntry(override, entry);
    } else if (entry.key === WEAPON_DAMAGE_TYPE_KEY) {
      applied = applyDamageTypeEntry(override, entry);
    }

    if (applied && !override.sourceNames.includes(entry.sourceName)) {
      override.sourceNames.push(entry.sourceName);
    }
  }

  return override;
}

/**
 * Типы урона на выбор с подставленным своим типом оружия.
 *
 * @param choices - типы из замены
 * @param ownType - свой тип оружия; нет — пункт «свой» выпадает
 * @returns ключи типов без повторов
 */
function resolveDamageTypeChoices(
  choices: readonly string[],
  ownType: string | undefined,
): string[] {
  const types = choices.flatMap((choice) => {
    if (choice !== WEAPON_OWN_DAMAGE_TYPE_VALUE) {
      return [choice];
    }

    return ownType ? [ownType] : [];
  });

  return [...new Set(types)];
}

/**
 * Применяет замену кости и типа к базовой (первой) части урона.
 *
 * Кость меняется у первого слагаемого формулы, остальные слагаемые остаются.
 * Тип пишется туда же, где он был: в токен `@dmg.<тип>`, если он в формуле
 * есть, иначе в поле `type` части.
 *
 * @param part - базовая часть урона оружия
 * @param override - замены оружия
 * @returns новая часть; исходная не меняется
 */
function applyOverrideToBasePart(
  part: DamagePart,
  override: WeaponOverride,
): DamagePart {
  const [firstTerm = '', ...restTerms] = part.formula.split(
    FORMULA_TERM_SEPARATOR,
  );

  const tokenType = detectFormulaDamageType(firstTerm);

  const baseDice =
    override.damageDice ?? stripDamageTypeTokens(firstTerm).trim();

  const choiceTypes = override.damageTypeChoices
    ? resolveDamageTypeChoices(
        override.damageTypeChoices,
        tokenType ?? part.type,
      )
    : [];

  // Один тип после подстановки своего — выбирать не из чего
  const [onlyChoice] = choiceTypes;

  const singleType =
    choiceTypes.length === 1 && onlyChoice && isDefensibleDamageType(onlyChoice)
      ? onlyChoice
      : override.damageType;

  // Тип на выбор пишется токеном: окно броска спрашивает его тем же путём,
  // что `@dmg.choice(…)` в формуле оружия
  const choiceToken =
    choiceTypes.length > 1
      ? buildDamageTypeChoiceToken({ mode: 'choose', options: choiceTypes })
      : undefined;

  const newTokenType = tokenType ? (singleType ?? tokenType) : null;

  let newFirstTerm = baseDice;

  if (choiceToken) {
    newFirstTerm = `${baseDice}${choiceToken}`;
  } else if (newTokenType) {
    newFirstTerm = `${baseDice}@dmg.${newTokenType}`;
  }

  const formula = [newFirstTerm, ...restTerms.map((term) => term.trim())]
    .filter((term) => term.length > 0)
    .join(` ${FORMULA_TERM_SEPARATOR} `);

  // Тип в токене уже заменён; поле `type` пишется, только если токена нет
  const typePatch =
    !tokenType && !choiceToken && singleType ? { type: singleType } : {};

  return { ...part, formula, ...typePatch };
}

/**
 * Применяет замены оружия к его частям урона.
 *
 * Заменённая кость не зависит от хвата: «Дубинка» бьёт к8 и одной, и двумя
 * руками, поэтому формула хвата двумя руками у базовой части отбрасывается.
 *
 * @param parts - части урона оружия (хват уже учтён)
 * @param override - замены оружия
 * @returns части с заменами; без замен — исходный массив
 */
export function applyWeaponOverrideToDamageParts(
  parts: DamagePart[],
  override: WeaponOverride,
): DamagePart[] {
  if (
    !override.damageDice
    && !override.damageType
    && !override.damageTypeChoices
  ) {
    return parts;
  }

  const [basePart, ...restParts] = parts;

  if (!basePart) {
    return parts;
  }

  const overridden = applyOverrideToBasePart(basePart, override);

  if (!override.damageDice) {
    return [overridden, ...restParts];
  }

  const { versatileFormula: _gripFormula, ...partWithoutGrip } = overridden;

  return [partWithoutGrip, ...restParts];
}

/**
 * Подставляет заклинательную характеристику наложившего в замену
 * характеристики оружия (`weapon.attackAbility: spell`).
 *
 * Делается при сотворении: тогда известно, каким классом или блоком творили.
 * На листе позже это уже не восстановить — у персонажа бывает несколько
 * заклинательных классов.
 *
 * @param effect - эффект заклинания
 * @param spellAbility - заклинательная характеристика наложившего
 * @returns эффект с подставленной характеристикой; без таких строк — исходный
 */
export function bindWeaponSpellAbility<
  Effect extends { changes: EffectChange[] },
>(effect: Effect, spellAbility: AbilityType): Effect {
  const needsBinding = effect.changes.some(isSpellAbilityChange);

  if (!needsBinding) {
    return effect;
  }

  return {
    ...effect,
    changes: effect.changes.map((change) =>
      isSpellAbilityChange(change)
        ? {
            ...change,
            value: joinWeaponOverrideList(
              splitWeaponOverrideList(change.value).map((value) =>
                value === WEAPON_SPELL_ABILITY_VALUE ? spellAbility : value,
              ),
            ),
          }
        : change,
    ),
  };
}

/**
 * Строка ли это «характеристика оружия — заклинательная».
 *
 * @param change - строка эффекта
 * @returns `true` для `weapon.attackAbility` со значением `spell`
 */
function isSpellAbilityChange(change: EffectChange): boolean {
  return (
    change.key === WEAPON_ATTACK_ABILITY_KEY
    && splitWeaponOverrideList(change.value).includes(
      WEAPON_SPELL_ABILITY_VALUE,
    )
  );
}

/** Пункт выбора значения замены */
export interface WeaponOverrideValueOption {
  value: string;
  label: string;
}

/**
 * Значения на выбор у замены свойства оружия. Характеристика и тип урона —
 * закрытые списки: формулой их не задать, и опечатка молча оставила бы оружие
 * при своих.
 *
 * @param key - ключ строки эффекта
 * @returns пункты выбора либо `undefined`, если значение набирают сами
 */
export function getWeaponOverrideValueOptions(
  key: string,
): readonly WeaponOverrideValueOption[] | undefined {
  // Списки собираются при вызове, а не при загрузке модуля: движок связан
  // циклом импортов (расчёты оружия ↔ типы эффектов), и константа ключа на
  // загрузке этого модуля может быть ещё не создана
  if (key === WEAPON_ATTACK_ABILITY_KEY) {
    return [
      {
        value: WEAPON_SPELL_ABILITY_VALUE,
        label: WEAPON_SPELL_ABILITY_LABEL,
      },
      ...ABILITY_OPTIONS,
    ];
  }

  if (key === WEAPON_DAMAGE_TYPE_KEY) {
    return [
      ...listDamageTypeOptions(),
      {
        value: WEAPON_OWN_DAMAGE_TYPE_VALUE,
        label: WEAPON_OWN_DAMAGE_TYPE_LABEL,
      },
    ];
  }

  return undefined;
}

/**
 * Типы урона пунктами выбора.
 *
 * @returns пункты по справочнику типов урона
 */
function listDamageTypeOptions(): WeaponOverrideValueOption[] {
  return Object.entries(DAMAGE_TYPE_LABELS).map(([value, label]) => ({
    value,
    label,
  }));
}

/**
 * Значения на выбор у строки, чьё значение — слово из списка: замены свойств
 * оружия, тип урона заклинаний, характеристика спасброска «Смертельного
 * удара» и тип существа.
 *
 * @param key - ключ строки эффекта
 * @returns пункты выбора либо `undefined`, если значение набирают сами
 */
export function getChangeValueOptions(
  key: string,
): readonly WeaponOverrideValueOption[] | undefined {
  if (key === SNEAK_ATTACK_SAVE_DOUBLE_KEY) {
    return ABILITY_OPTIONS;
  }

  if (isCreatureTypeChangeKey(key)) {
    return CREATURE_CATEGORY_OPTIONS;
  }

  return key === SPELL_DAMAGE_TYPE_KEY
    ? listDamageTypeOptions()
    : getWeaponOverrideValueOptions(key);
}

/** Ошибки значения замены оружия */
const WEAPON_OVERRIDE_VALUE_ERRORS = {
  unknownOption: 'Выберите значение из списка',
  noDice: 'Укажите кость, например 1к8',
} as const;

/** Начало подписи значения-списка замены оружия */
const WEAPON_OVERRIDE_LIST_LABELS = {
  bestOf: 'лучшая из: ',
  choiceOf: 'на выбор: ',
} as const;

/** Соединитель подписей значений списка */
const WEAPON_OVERRIDE_LIST_LABEL_JOINER = ', ';

/** Буква кости в значении замены */
const DICE_LETTER_PATTERN = /[кдd]/i;

/**
 * Ошибка значения строки, которое задают словом из списка или костью (замена
 * свойства оружия, тип урона заклинаний), — подписью под полем окна эффекта.
 *
 * @param key - ключ строки
 * @param value - значение строки
 * @returns текст ошибки либо `undefined`
 */
export function validateChangeOptionValue(
  key: string,
  value: string,
): string | undefined {
  if (!isOptionValueKey(key)) {
    return undefined;
  }

  const options = getChangeValueOptions(key);

  if (options) {
    // Характеристика и тип урона оружия — списком: каждое значение из списка
    const values = isMultiOptionValueKey(key)
      ? splitWeaponOverrideList(value)
      : [value.trim()];

    const known = values.every((entry) =>
      options.some((option) => option.value === entry),
    );

    return values.length > 0 && known
      ? undefined
      : WEAPON_OVERRIDE_VALUE_ERRORS.unknownOption;
  }

  return DICE_LETTER_PATTERN.test(value)
    ? undefined
    : WEAPON_OVERRIDE_VALUE_ERRORS.noDice;
}

/**
 * Подпись значения из списка («Заклинательная характеристика», «Силовой
 * урон») у замены свойства оружия и типа урона заклинаний.
 *
 * @param key - ключ строки
 * @param value - значение строки
 * @returns подпись либо `undefined`, если значение не из списка
 */
export function describeChangeOptionValue(
  key: string,
  value: string,
): string | undefined {
  const options = getChangeValueOptions(key);

  if (!options) {
    return undefined;
  }

  const values = isMultiOptionValueKey(key)
    ? splitWeaponOverrideList(value)
    : [value.trim()];

  const labels = values.flatMap((entry) => {
    const label = options.find((option) => option.value === entry)?.label;

    return label === undefined ? [] : [label];
  });

  if (labels.length === 0 || labels.length !== values.length) {
    return undefined;
  }

  const joined = labels.join(WEAPON_OVERRIDE_LIST_LABEL_JOINER);

  if (labels.length === 1) {
    return joined;
  }

  return key === WEAPON_ATTACK_ABILITY_KEY
    ? `${WEAPON_OVERRIDE_LIST_LABELS.bestOf}${joined}`
    : `${WEAPON_OVERRIDE_LIST_LABELS.choiceOf}${joined}`;
}
