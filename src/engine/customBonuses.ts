/**
 * Свои прибавки сверх правил: предмет, умение, домашнее правило.
 *
 * Бонус даёт своё число («+2 от плаща защиты»), модификатор характеристики
 * («+МУД к спасброскам от ауры»), бонус мастерства или формулу. Устройство у
 * него одно на всю систему: одинаковыми строками правятся и спасброски, и
 * навыки, и оружие.
 *
 * Готовые источники «Навык», «Хиты», «Уровень персонажа» и «Уровень класса» —
 * не отдельные виды, а формулы из одного токена (`@skill.athletics`,
 * `@hp.max`, `@level`, `@classLevel.fighter`). Считает их тот же вычислитель
 * формул, что и формулу, введённую руками: ветка счёта у них одна.
 *
 * Какие источники где допустимы, решает одна таблица —
 * {@link CUSTOM_BONUS_SCOPE_SOURCES}: источник предлагается только там, где
 * его число уже известно и от самого результата не зависит. Запись с
 * недоступным источником не роняет расчёт: она считается нулём и помечается
 * недействующей.
 *
 * @module system/dnd/customBonuses
 */

import type { FormulaContext } from './formulaParser.js';
import type {
  AbilityType,
  DnDCustomBonus,
  MovementType,
  SkillType,
} from './types.js';

import { isRecord } from '@vtt/shared';

import {
  ABILITY_KEYS,
  isAbilityType,
  isMovementType,
  isSkillType,
  SKILLS_LIST,
} from './consts.js';
import {
  ABILITY_ABBREVIATIONS,
  CLASS_LEVEL_VARIABLE,
  evaluateFormula,
  HIT_POINTS_MAX_VARIABLE,
  HIT_POINTS_VALUE_VARIABLE,
  LEVEL_VARIABLE,
  listFormulaVariables,
  PROFICIENCY_VARIABLE,
  SKILL_TOTAL_VARIABLE,
  TEMP_HP_VARIABLE,
  toFormulaClassKey,
  validateFormula,
} from './formulaParser.js';

/** Наименьшее своё число бонуса */
export const CUSTOM_BONUS_MIN = -20;

/** Наибольшее своё число бонуса */
export const CUSTOM_BONUS_MAX = 20;

/** Предел длины пометки бонуса: строка списка не должна разъезжаться */
export const CUSTOM_BONUS_LABEL_MAX_LENGTH = 40;

/** Предел длины формулы бонуса: формула — строка листа, а не программа */
export const CUSTOM_BONUS_FORMULA_MAX_LENGTH = 120;

/**
 * Источник бонуса «своё число» в общем списке источников: число и шесть
 * характеристик стоят одним селектором, поэтому у числа тоже нужен ключ.
 */
export const CUSTOM_BONUS_FLAT_SOURCE = 'flat';

/** Источник бонуса «бонус мастерства» в том же общем списке источников */
export const CUSTOM_BONUS_PROFICIENCY_SOURCE = 'proficiency';

/** Источник «итоговый бонус навыка» (формула `@skill.<навык>`) */
export const CUSTOM_BONUS_SKILL_SOURCE = 'skill';

/** Источник «хиты»: текущие, максимальные или временные (`@hp.*`) */
export const CUSTOM_BONUS_HIT_POINTS_SOURCE = 'hitPoints';

/** Источник «уровень персонажа» (формула `@level`) */
export const CUSTOM_BONUS_LEVEL_SOURCE = 'level';

/** Источник «уровень класса» (формула `@classLevel.<класс>`) */
export const CUSTOM_BONUS_CLASS_LEVEL_SOURCE = 'classLevel';

/** Источник «своя формула» — любая формула из допустимых токенов */
export const CUSTOM_BONUS_FORMULA_SOURCE = 'formula';

/**
 * Пункт таблицы доступности «модификатор характеристики» — за ним стоят все
 * шесть характеристик разом.
 */
export const CUSTOM_BONUS_ABILITY_SOURCE = 'ability';

/** Вид источника в таблице доступности: шесть характеристик — одним пунктом */
export type DnDCustomBonusSourceKind =
  | typeof CUSTOM_BONUS_ABILITY_SOURCE
  | typeof CUSTOM_BONUS_CLASS_LEVEL_SOURCE
  | typeof CUSTOM_BONUS_FLAT_SOURCE
  | typeof CUSTOM_BONUS_FORMULA_SOURCE
  | typeof CUSTOM_BONUS_HIT_POINTS_SOURCE
  | typeof CUSTOM_BONUS_LEVEL_SOURCE
  | typeof CUSTOM_BONUS_PROFICIENCY_SOURCE
  | typeof CUSTOM_BONUS_SKILL_SOURCE;

/**
 * Источник своего бонуса одним значением — пункт селектора: характеристика
 * или любой другой источник.
 */
export type DnDCustomBonusSource =
  | AbilityType
  | Exclude<DnDCustomBonusSourceKind, typeof CUSTOM_BONUS_ABILITY_SOURCE>;

/** Какие хиты берёт источник «Хиты» */
export type DnDCustomBonusHitPointsField = 'max' | 'temp' | 'value';

/**
 * Окно, где правятся свои бонусы. От него зависит, какие источники там
 * допустимы (см. {@link CUSTOM_BONUS_SCOPE_SOURCES}).
 */
export type DnDCustomBonusScope =
  | 'abilityScore'
  | 'armorClass'
  | 'creatureHitPoints'
  | 'initiative'
  | 'movement'
  | 'preparedSpells'
  | 'proficiency'
  | 'savingThrow'
  | 'skill'
  | 'spellcasting'
  | 'spellSlots'
  | 'weapon';

/** Класс листа для источника «Уровень класса» */
export interface DnDCustomBonusClassLevel {
  /** Ключ класса листа */
  key: string;

  /** Название класса для списка */
  label: string;

  /** Уровень в этом классе */
  level: number;
}

/** Хиты сущности для источника «Хиты» */
export interface DnDCustomBonusHitPoints {
  /** Текущие хиты */
  value: number;

  /** Максимальные хиты с эффектами */
  max: number;

  /** Временные хиты */
  temp: number;
}

/**
 * Числа листа, от которых считаются свои бонусы.
 *
 * Собирается один раз на лист и передаётся во все расчёты. Обязательны только
 * модификаторы и бонус мастерства — остальное собирают там, где оно уже
 * известно. Не собранное поле значит «источник здесь недоступен»: бонус от
 * него считается нулём и помечается недействующим, а не получает тихий ноль
 * как будто бы верного числа.
 */
export interface DnDCustomBonusContext {
  /** Модификаторы характеристик листа с учётом эффектов */
  abilityMods: Record<AbilityType, number>;

  /** Итоговый бонус мастерства листа */
  proficiencyBonus: number;

  /**
   * Окно, для которого собран контекст: оно сужает источники по таблице
   * {@link CUSTOM_BONUS_SCOPE_SOURCES}. Не задано — допустимо всё собранное.
   */
  scope?: DnDCustomBonusScope;

  /** Уровень персонажа; у существа не собирается */
  level?: number;

  /** Классы персонажа с уровнями; у существа не собираются */
  classes?: readonly DnDCustomBonusClassLevel[];

  /** Хиты сущности */
  hitPoints?: DnDCustomBonusHitPoints;

  /** Итоговые бонусы навыков */
  skills?: Readonly<Record<SkillType, number>>;
}

/** Уровни персонажа для контекста своих бонусов */
export type DnDCustomBonusLevels = Pick<
  DnDCustomBonusContext,
  'classes' | 'level'
>;

/** Все источники — порядок пунктов селектора */
const ALL_CUSTOM_BONUS_SOURCES: readonly DnDCustomBonusSourceKind[] = [
  CUSTOM_BONUS_FLAT_SOURCE,
  CUSTOM_BONUS_PROFICIENCY_SOURCE,
  CUSTOM_BONUS_ABILITY_SOURCE,
  CUSTOM_BONUS_SKILL_SOURCE,
  CUSTOM_BONUS_HIT_POINTS_SOURCE,
  CUSTOM_BONUS_LEVEL_SOURCE,
  CUSTOM_BONUS_CLASS_LEVEL_SOURCE,
  CUSTOM_BONUS_FORMULA_SOURCE,
];

/**
 * Источники чисел листа, посчитанных внутри пайплайна: до итогов навыков и
 * до максимума хитов (его Телосложение и эффекты сводятся уже после).
 * Уровни читаются прямо из классов листа — от бонусов они не зависят.
 */
const SHEET_CUSTOM_BONUS_SOURCES: readonly DnDCustomBonusSourceKind[] = [
  CUSTOM_BONUS_FLAT_SOURCE,
  CUSTOM_BONUS_PROFICIENCY_SOURCE,
  CUSTOM_BONUS_ABILITY_SOURCE,
  CUSTOM_BONUS_LEVEL_SOURCE,
  CUSTOM_BONUS_CLASS_LEVEL_SOURCE,
  CUSTOM_BONUS_FORMULA_SOURCE,
];

/**
 * Окно → источники своего бонуса. Единственное место, где это решается:
 * по таблице строится список источников в окне, проверяется формула и
 * считается число — и на листе, и в броске.
 *
 * - `weapon` (атака и урон оружия и безоружного удара) — всё: бросок
 *   считается после листа, навыки и хиты уже известны.
 * - Числа листа (характеристики, спасброски, навыки, инициатива, КД,
 *   скорость, заклинательство, ячейки, подготовка, хиты существа) — без
 *   навыка и хитов: итоги навыков пайплайн считает после снимка контекста
 *   (навык от навыка замкнулся бы), а максимум хитов зависит от Телосложения,
 *   то есть от тех же характеристик и эффектов.
 * - `proficiency` — без мастерства (бонус к мастерству от мастерства ссылался
 *   бы сам на себя) и без уровней: расчёт мастерства собирает свой контекст
 *   из одних модификаторов (`getProficiencyBonusBreakdown`).
 *
 * Пункт, которого нет в контексте (уровни у существа), не предлагается и
 * там, где таблица его разрешает.
 */
export const CUSTOM_BONUS_SCOPE_SOURCES: Readonly<
  Record<DnDCustomBonusScope, readonly DnDCustomBonusSourceKind[]>
> = {
  weapon: ALL_CUSTOM_BONUS_SOURCES,
  abilityScore: SHEET_CUSTOM_BONUS_SOURCES,
  savingThrow: SHEET_CUSTOM_BONUS_SOURCES,
  skill: SHEET_CUSTOM_BONUS_SOURCES,
  initiative: SHEET_CUSTOM_BONUS_SOURCES,
  armorClass: SHEET_CUSTOM_BONUS_SOURCES,
  movement: SHEET_CUSTOM_BONUS_SOURCES,
  spellcasting: SHEET_CUSTOM_BONUS_SOURCES,
  spellSlots: SHEET_CUSTOM_BONUS_SOURCES,
  preparedSpells: SHEET_CUSTOM_BONUS_SOURCES,
  creatureHitPoints: SHEET_CUSTOM_BONUS_SOURCES,
  proficiency: [
    CUSTOM_BONUS_FLAT_SOURCE,
    CUSTOM_BONUS_ABILITY_SOURCE,
    CUSTOM_BONUS_FORMULA_SOURCE,
  ],
};

/** Подписи источников своего бонуса — пункты селектора и разборов */
export const CUSTOM_BONUS_SOURCE_LABELS: Readonly<
  Record<
    Exclude<DnDCustomBonusSourceKind, typeof CUSTOM_BONUS_ABILITY_SOURCE>,
    string
  >
> = {
  flat: 'Своё число',
  proficiency: 'Бонус мастерства',
  skill: 'Навык',
  hitPoints: 'Хиты',
  level: 'Уровень персонажа',
  classLevel: 'Уровень класса',
  formula: 'Формула',
};

/** Подписи хитов источника «Хиты» */
export const CUSTOM_BONUS_HIT_POINTS_LABELS: Readonly<
  Record<DnDCustomBonusHitPointsField, string>
> = {
  value: 'текущие',
  max: 'максимальные',
  temp: 'временные',
};

/** Хиты источника «Хиты» в порядке списка */
export const CUSTOM_BONUS_HIT_POINTS_FIELDS: readonly DnDCustomBonusHitPointsField[] =
  ['value', 'max', 'temp'];

/** Тексты ошибок формулы своего бонуса */
export const CUSTOM_BONUS_FORMULA_ERRORS = {
  empty: 'Формула пустая',
  tooLong: 'Формула слишком длинная',
  invalid: 'Формула с ошибкой',
  unknownToken: 'в своём бонусе не работает',
  unavailableToken: 'здесь не действует: это число тут ещё не известно',
} as const;

/** Заготовка нового бонуса: «+1» правится прямо в строке */
export const NEW_CUSTOM_BONUS: Omit<DnDCustomBonus, 'id'> = {
  kind: 'flat',
  ability: 'strength',
  value: 1,
  label: '',
};

/**
 * Контекст своих бонусов для окна: источники сузит таблица
 * {@link CUSTOM_BONUS_SCOPE_SOURCES}.
 *
 * @param context - числа листа
 * @param scope - окно, где считаются бонусы
 * @returns тот же контекст с окном
 */
export function withCustomBonusScope(
  context: DnDCustomBonusContext,
  scope: DnDCustomBonusScope,
): DnDCustomBonusContext {
  return { ...context, scope };
}

/**
 * Собрано ли в контексте число источника. Модификаторы, мастерство, своё
 * число и формула есть всегда.
 *
 * @param context - числа листа
 * @param source - источник
 * @returns `true`, если число источника известно
 */
function isCustomBonusSourceCollected(
  context: DnDCustomBonusContext,
  source: DnDCustomBonusSourceKind,
): boolean {
  switch (source) {
    case CUSTOM_BONUS_LEVEL_SOURCE:
      return context.level !== undefined;
    case CUSTOM_BONUS_CLASS_LEVEL_SOURCE:
      return (context.classes?.length ?? 0) > 0;
    case CUSTOM_BONUS_HIT_POINTS_SOURCE:
      return context.hitPoints !== undefined;
    case CUSTOM_BONUS_SKILL_SOURCE:
      return context.skills !== undefined;
    default:
      return true;
  }
}

/**
 * Источники, доступные в контексте: разрешённые таблицей для его окна и
 * собранные в нём.
 *
 * @param context - числа листа
 * @returns доступные источники в порядке селектора
 */
export function getAvailableCustomBonusSources(
  context: DnDCustomBonusContext,
): DnDCustomBonusSourceKind[] {
  const offered = context.scope
    ? CUSTOM_BONUS_SCOPE_SOURCES[context.scope]
    : ALL_CUSTOM_BONUS_SOURCES;

  return ALL_CUSTOM_BONUS_SOURCES.filter(
    (source) =>
      offered.includes(source) && isCustomBonusSourceCollected(context, source),
  );
}

/**
 * Источник, которому принадлежит переменная формулы своего бонуса.
 *
 * @param variablePath - путь переменной без `@`
 * @returns источник; переменная, которой в своём бонусе нет, — `undefined`
 */
function classifyCustomBonusVariable(
  variablePath: string,
): DnDCustomBonusSourceKind | undefined {
  if (variablePath === PROFICIENCY_VARIABLE) {
    return CUSTOM_BONUS_PROFICIENCY_SOURCE;
  }

  if (variablePath === LEVEL_VARIABLE) {
    return CUSTOM_BONUS_LEVEL_SOURCE;
  }

  if (
    variablePath === HIT_POINTS_VALUE_VARIABLE
    || variablePath === HIT_POINTS_MAX_VARIABLE
    || variablePath === TEMP_HP_VARIABLE
  ) {
    return CUSTOM_BONUS_HIT_POINTS_SOURCE;
  }

  const [head, key, ...rest] = variablePath.split('.');

  if (key === undefined || key.length === 0 || rest.length > 0) {
    return undefined;
  }

  if (head === 'mod' && isAbilityType(ABILITY_ABBREVIATIONS[key])) {
    return CUSTOM_BONUS_ABILITY_SOURCE;
  }

  if (head === SKILL_TOTAL_VARIABLE && isSkillType(key)) {
    return CUSTOM_BONUS_SKILL_SOURCE;
  }

  if (head === CLASS_LEVEL_VARIABLE) {
    return CUSTOM_BONUS_CLASS_LEVEL_SOURCE;
  }

  return undefined;
}

/**
 * Ошибка формулы своего бонуса. Без контекста проверяется сама запись:
 * синтаксис и то, что каждый токен своему бонусу знаком. С контекстом —
 * ещё и то, что число каждого токена в этом окне уже известно.
 *
 * Токенов у своего бонуса меньше, чем у эффекта: `@mod.*`, `@prof`,
 * `@level`, `@classLevel.<класс>`, `@hp.value`, `@hp.max`, `@hp.temp`,
 * `@skill.<навык>` — ровно те числа, что собирает контекст.
 *
 * @param formula - формула бонуса
 * @param context - числа листа окна; нет — проверяется только запись
 * @returns текст ошибки; формула верна — `undefined`
 */
export function getCustomBonusFormulaError(
  formula: string,
  context?: DnDCustomBonusContext,
): string | undefined {
  const trimmed = formula.trim();

  if (trimmed.length === 0) {
    return CUSTOM_BONUS_FORMULA_ERRORS.empty;
  }

  if (trimmed.length > CUSTOM_BONUS_FORMULA_MAX_LENGTH) {
    return CUSTOM_BONUS_FORMULA_ERRORS.tooLong;
  }

  const variables = listFormulaVariables(trimmed);

  if (!variables) {
    return (
      validateFormula(trimmed).error ?? CUSTOM_BONUS_FORMULA_ERRORS.invalid
    );
  }

  const available = context
    ? getAvailableCustomBonusSources(context)
    : undefined;

  for (const variablePath of variables) {
    const source = classifyCustomBonusVariable(variablePath);

    if (!source) {
      return `@${variablePath} ${CUSTOM_BONUS_FORMULA_ERRORS.unknownToken}`;
    }

    if (available && !available.includes(source)) {
      return `@${variablePath} ${CUSTOM_BONUS_FORMULA_ERRORS.unavailableToken}`;
    }
  }

  return undefined;
}

/** Начало причины, по которой окно не даёт применить свои бонусы */
export const CUSTOM_BONUS_SAVE_ERROR_PREFIX = 'Исправьте формулу';

/**
 * Почему строку своего бонуса нельзя записать. Проверяется ровно то, что
 * проверит чтение записи (`parseCustomBonus`): формула вида «формула» обязана
 * разбираться без контекста окна. Токен, число которого в этом окне ещё не
 * известно, ошибкой записи не считается: такая строка сохраняется и
 * показывается недействующей, а не пропадает.
 *
 * @param bonus - свой бонус черновика
 * @returns текст ошибки формулы; строку можно записать — `undefined`
 */
export function getCustomBonusSaveError(
  bonus: DnDCustomBonus,
): string | undefined {
  return bonus.kind === 'formula'
    ? getCustomBonusFormulaError(bonus.formula ?? '')
    : undefined;
}

/**
 * Почему свои бонусы окна нельзя сохранить: строка с формулой, которая не
 * разбирается, при следующем чтении выпала бы (`parseCustomBonuses`) —
 * лучше не дать её записать. Одна проверка на все окна листа: окно отдаёт
 * все свои списки (у навыков и спасбросков их по строке на навык, у
 * скорости — по виду передвижения), а сама только гасит кнопку и показывает
 * причину.
 *
 * @param lists - списки своих бонусов окна
 * @returns причина словами по первой ошибочной строке; сохранить можно —
 *   `undefined`
 */
export function findCustomBonusSaveError(
  ...lists: readonly (readonly DnDCustomBonus[])[]
): string | undefined {
  for (const bonus of lists.flat()) {
    const error = getCustomBonusSaveError(bonus);

    if (error !== undefined) {
      const name = bonus.label.trim();

      return name
        ? `${CUSTOM_BONUS_SAVE_ERROR_PREFIX} «${name}»: ${error}`
        : `${CUSTOM_BONUS_SAVE_ERROR_PREFIX}: ${error}`;
    }
  }

  return undefined;
}

/**
 * Контекст вычислителя формул из чисел своих бонусов. Значений
 * характеристик в нём нет — токены `@str` своему бонусу не знакомы, и
 * проверка формулы до них не пускает.
 *
 * @param context - числа листа
 * @returns контекст формул
 */
function toCustomBonusFormulaContext(
  context: DnDCustomBonusContext,
): FormulaContext {
  const formulaContext: FormulaContext = {
    abilities: Object.fromEntries(
      ABILITY_KEYS.map((abilityKey) => [
        abilityKey,
        { value: 0, mod: context.abilityMods[abilityKey] ?? 0 },
      ]),
    ),
    prof: context.proficiencyBonus,
    level: context.level ?? 0,
    classLevels: new Map(
      (context.classes ?? []).map((entry) => [entry.key, entry.level]),
    ),
    movement: { walk: 0, swim: 0, fly: 0, climb: 0, burrow: 0 },
  };

  if (context.hitPoints) {
    formulaContext.hitPoints = {
      value: context.hitPoints.value,
      max: context.hitPoints.max,
    };

    formulaContext.tempHp = context.hitPoints.temp;
  }

  if (context.skills) {
    formulaContext.skills = context.skills;
  }

  return formulaContext;
}

/**
 * Число формулы своего бонуса. Дробь округляется вниз — как всё в правилах.
 *
 * @param context - числа листа
 * @param formula - формула бонуса
 * @returns число; формула с ошибкой или с недоступным здесь токеном —
 *   `undefined` (бонус не действует)
 */
export function resolveCustomBonusFormula(
  context: DnDCustomBonusContext,
  formula: string,
): number | undefined {
  if (getCustomBonusFormulaError(formula, context) !== undefined) {
    return undefined;
  }

  try {
    const result = evaluateFormula(
      formula,
      toCustomBonusFormulaContext(context),
    );

    return Number.isFinite(result) ? Math.floor(result) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Вклад одного своего бонуса: модификатор выбранной характеристики, бонус
 * мастерства листа, своё число либо формула.
 *
 * Пустое поле ввода отдаёт NaN, поэтому число подстраховано: черновик модалки
 * считается этой же функцией, и без подстраховки NaN расползся бы по всему
 * предпросмотру. Формула, которая здесь не действует, даёт ноль
 * ({@link isCustomBonusActive} скажет, что она не действует).
 *
 * @param context - числа листа, от которых считаются бонусы
 * @param bonus - свой бонус
 * @returns вклад бонуса в итог
 */
export function getCustomBonusValue(
  context: DnDCustomBonusContext,
  bonus: DnDCustomBonus,
): number {
  if (bonus.kind === 'ability') {
    return context.abilityMods[bonus.ability] ?? 0;
  }

  if (bonus.kind === 'proficiency') {
    return context.proficiencyBonus;
  }

  if (bonus.kind === 'formula') {
    return resolveCustomBonusFormula(context, bonus.formula ?? '') ?? 0;
  }

  return Number.isFinite(bonus.value) ? bonus.value : 0;
}

/**
 * Действует ли бонус в этом контексте. Не действует только формула — с
 * ошибкой или с числом, которого здесь ещё нет.
 *
 * @param context - числа листа
 * @param bonus - свой бонус
 * @returns `true`, если бонус идёт в счёт
 */
export function isCustomBonusActive(
  context: DnDCustomBonusContext,
  bonus: DnDCustomBonus,
): boolean {
  return (
    bonus.kind !== 'formula'
    || resolveCustomBonusFormula(context, bonus.formula ?? '') !== undefined
  );
}

/**
 * Сумма своих бонусов сверх правил.
 *
 * @param context - числа листа, от которых считаются бонусы
 * @param bonuses - свои бонусы
 * @returns суммарный вклад
 */
export function getCustomBonusesValue(
  context: DnDCustomBonusContext,
  bonuses: DnDCustomBonus[],
): number {
  return bonuses.reduce(
    (total, bonus) => total + getCustomBonusValue(context, bonus),
    0,
  );
}

/** Готовый источник, узнанный в формуле, и его выбор (навык, хиты, класс) */
export interface DnDCustomBonusPreset {
  /** Источник для селектора */
  source: DnDCustomBonusSource;

  /** Выбор источника: ключ навыка, поле хитов, ключ класса для формулы */
  option?: string;
}

/** Хиты источника «Хиты» по токену формулы */
const HIT_POINTS_FIELD_BY_VARIABLE: Readonly<
  Record<string, DnDCustomBonusHitPointsField>
> = {
  [HIT_POINTS_VALUE_VARIABLE]: 'value',
  [HIT_POINTS_MAX_VARIABLE]: 'max',
  [TEMP_HP_VARIABLE]: 'temp',
};

/**
 * Узнаёт в формуле готовый источник: формула из одного токена навыка, хитов,
 * уровня или уровня класса. Любая другая — своя формула.
 *
 * @param formula - формула бонуса
 * @returns источник и его выбор
 */
export function matchCustomBonusPreset(formula: string): DnDCustomBonusPreset {
  const trimmed = formula.trim();
  const variables = listFormulaVariables(trimmed);

  const formulaPreset: DnDCustomBonusPreset = {
    source: CUSTOM_BONUS_FORMULA_SOURCE,
  };

  const variablePath = variables?.length === 1 ? variables[0] : undefined;

  if (variablePath === undefined || trimmed !== `@${variablePath}`) {
    return formulaPreset;
  }

  const source = classifyCustomBonusVariable(variablePath);
  const option = variablePath.split('.')[1];

  if (source === CUSTOM_BONUS_LEVEL_SOURCE) {
    return { source };
  }

  if (source === CUSTOM_BONUS_HIT_POINTS_SOURCE) {
    return { source, option: HIT_POINTS_FIELD_BY_VARIABLE[variablePath] };
  }

  if (
    (source === CUSTOM_BONUS_SKILL_SOURCE
      || source === CUSTOM_BONUS_CLASS_LEVEL_SOURCE)
    && option !== undefined
  ) {
    return { source, option };
  }

  return formulaPreset;
}

/**
 * Источник бонуса одним значением — для селектора, где источники стоят
 * общим списком.
 *
 * @param bonus - свой бонус
 * @returns источник бонуса
 */
export function getCustomBonusSource(
  bonus: DnDCustomBonus,
): DnDCustomBonusSource {
  if (bonus.kind === 'ability') {
    return bonus.ability;
  }

  if (bonus.kind === 'formula') {
    return matchCustomBonusPreset(bonus.formula ?? '').source;
  }

  return bonus.kind === 'proficiency'
    ? CUSTOM_BONUS_PROFICIENCY_SOURCE
    : CUSTOM_BONUS_FLAT_SOURCE;
}

/**
 * Пункт таблицы доступности, к которому относится источник селектора.
 *
 * @param source - источник селектора
 * @returns пункт таблицы (характеристика — `ability`)
 */
export function toCustomBonusSourceKind(
  source: DnDCustomBonusSource,
): DnDCustomBonusSourceKind {
  return isAbilityType(source) ? CUSTOM_BONUS_ABILITY_SOURCE : source;
}

/**
 * Формула готового источника по его выбору.
 *
 * @param source - готовый источник
 * @param option - ключ навыка, поле хитов или ключ класса для формулы
 * @returns формула из одного токена
 */
function buildCustomBonusPresetFormula(
  source: DnDCustomBonusSource,
  option: string,
): string {
  switch (source) {
    case CUSTOM_BONUS_SKILL_SOURCE:
      return `@${SKILL_TOTAL_VARIABLE}.${option}`;
    case CUSTOM_BONUS_HIT_POINTS_SOURCE:
      return `@hp.${option}`;
    case CUSTOM_BONUS_CLASS_LEVEL_SOURCE:
      return `@${CLASS_LEVEL_VARIABLE}.${option}`;
    default:
      return `@${LEVEL_VARIABLE}`;
  }
}

/**
 * Выбор готового источника по умолчанию: первый навык списка, текущие хиты,
 * первый класс листа.
 *
 * @param source - готовый источник
 * @param context - числа листа (классы для «Уровня класса»)
 * @returns выбор источника
 */
function getDefaultCustomBonusOption(
  source: DnDCustomBonusSource,
  context?: DnDCustomBonusContext,
): string {
  switch (source) {
    case CUSTOM_BONUS_SKILL_SOURCE:
      return SKILLS_LIST[0]?.key ?? '';
    case CUSTOM_BONUS_HIT_POINTS_SOURCE:
      return CUSTOM_BONUS_HIT_POINTS_FIELDS[0] ?? '';
    case CUSTOM_BONUS_CLASS_LEVEL_SOURCE: {
      const firstClass = context?.classes?.[0];

      return firstClass ? toFormulaClassKey(firstClass.key) : '';
    }
    default:
      return '';
  }
}

/**
 * Смена источника бонуса: вид, характеристика и формула берутся из
 * выбранного источника, а своё число остаётся нетронутым — оно ждёт возврата
 * к нему. «Формула» забирает прежнюю формулу как есть — с неё удобно
 * начинать правку.
 *
 * @param bonus - свой бонус
 * @param source - выбранный источник
 * @param context - числа листа: из них берётся первый класс «Уровня класса»
 * @returns бонус с новым источником
 */
export function withCustomBonusSource(
  bonus: DnDCustomBonus,
  source: DnDCustomBonusSource,
  context?: DnDCustomBonusContext,
): DnDCustomBonus {
  if (source === CUSTOM_BONUS_FLAT_SOURCE) {
    return { ...bonus, kind: 'flat' };
  }

  if (source === CUSTOM_BONUS_PROFICIENCY_SOURCE) {
    return { ...bonus, kind: 'proficiency' };
  }

  if (source === CUSTOM_BONUS_FORMULA_SOURCE) {
    return { ...bonus, kind: 'formula', formula: bonus.formula ?? '' };
  }

  if (isAbilityType(source)) {
    return { ...bonus, kind: 'ability', ability: source };
  }

  const current =
    bonus.kind === 'formula'
      ? matchCustomBonusPreset(bonus.formula ?? '')
      : undefined;

  const option =
    current?.source === source && current.option !== undefined
      ? current.option
      : getDefaultCustomBonusOption(source, context);

  return {
    ...bonus,
    kind: 'formula',
    formula: buildCustomBonusPresetFormula(source, option),
  };
}

/**
 * Смена выбора готового источника: другой навык, другие хиты, другой класс.
 *
 * @param bonus - свой бонус с готовым источником
 * @param option - ключ навыка, поле хитов или ключ класса для формулы
 * @returns бонус с новым выбором; не готовый источник — без изменений
 */
export function withCustomBonusOption(
  bonus: DnDCustomBonus,
  option: string,
): DnDCustomBonus {
  const { source } = matchCustomBonusPreset(bonus.formula ?? '');

  if (bonus.kind !== 'formula' || source === CUSTOM_BONUS_FORMULA_SOURCE) {
    return bonus;
  }

  return {
    ...bonus,
    formula: buildCustomBonusPresetFormula(source, option),
  };
}

/**
 * Подпись готового источника с его выбором: «Навык: Атлетика».
 *
 * @param preset - источник и выбор
 * @param context - числа листа (названия классов)
 * @returns подпись выбора; источника без выбора — `undefined`
 */
function describeCustomBonusOption(
  preset: DnDCustomBonusPreset,
  context?: DnDCustomBonusContext,
): string | undefined {
  const { source, option } = preset;

  if (source === CUSTOM_BONUS_SKILL_SOURCE) {
    return SKILLS_LIST.find((skill) => skill.key === option)?.label ?? option;
  }

  if (source === CUSTOM_BONUS_HIT_POINTS_SOURCE) {
    const field = CUSTOM_BONUS_HIT_POINTS_FIELDS.find(
      (entry) => entry === option,
    );

    return field ? CUSTOM_BONUS_HIT_POINTS_LABELS[field] : option;
  }

  if (source === CUSTOM_BONUS_CLASS_LEVEL_SOURCE) {
    return (
      context?.classes?.find((entry) => toFormulaClassKey(entry.key) === option)
        ?.label ?? option
    );
  }

  return undefined;
}

/**
 * Подпись источника своего бонуса для разбора «что откуда», когда пометки
 * нет: «Навык: Атлетика», «Хиты: максимальные», «Уровень класса: Воин»,
 * «Формула: @level / 2». У старых видов подписи нет — их строка зовётся, как
 * звалась.
 *
 * @param bonus - свой бонус
 * @param context - числа листа (названия классов)
 * @returns подпись; не формула — `undefined`
 */
export function describeCustomBonusSource(
  bonus: DnDCustomBonus,
  context?: DnDCustomBonusContext,
): string | undefined {
  if (bonus.kind !== 'formula') {
    return undefined;
  }

  const formula = (bonus.formula ?? '').trim();
  const preset = matchCustomBonusPreset(formula);

  const sourceLabel = isAbilityType(preset.source)
    ? undefined
    : CUSTOM_BONUS_SOURCE_LABELS[preset.source];

  if (preset.source === CUSTOM_BONUS_FORMULA_SOURCE) {
    return `${sourceLabel}: ${formula}`;
  }

  const optionLabel = describeCustomBonusOption(preset, context);

  return optionLabel ? `${sourceLabel}: ${optionLabel}` : sourceLabel;
}

/**
 * Подпись своего бонуса в разборе: пометка игрока, иначе источник формулы,
 * иначе общая подпись окна.
 *
 * @param bonus - свой бонус
 * @param fallback - подпись строки без пометки («Свой бонус»)
 * @param context - числа листа (названия классов)
 * @returns подпись строки разбора
 */
export function getCustomBonusDisplayLabel(
  bonus: DnDCustomBonus,
  fallback: string,
  context?: DnDCustomBonusContext,
): string {
  return (
    bonus.label.trim() || describeCustomBonusSource(bonus, context) || fallback
  );
}

/**
 * Приведение бонуса к записи листа: пометка и формула без крайних пробелов,
 * число — целое в пределах ползунка (пустое поле ввода отдаёт NaN). Пустая
 * формула не пишется.
 *
 * @param bonus - свой бонус из черновика модалки
 * @returns бонус для записи в лист
 */
export function toStoredCustomBonus(bonus: DnDCustomBonus): DnDCustomBonus {
  const { formula, ...bonusWithoutFormula } = bonus;
  const value = Number.isFinite(bonus.value) ? Math.round(bonus.value) : 0;
  const trimmedFormula = formula?.trim() ?? '';

  return {
    ...bonusWithoutFormula,
    label: bonus.label.trim(),
    value: Math.min(Math.max(value, CUSTOM_BONUS_MIN), CUSTOM_BONUS_MAX),
    ...(trimmedFormula.length > 0 ? { formula: trimmedFormula } : {}),
  };
}

/**
 * Разбирает одну запись своего бонуса. Данные приходят из мира (и из
 * компендиума — бонусы оружия), поэтому проверяется каждое поле: испорченная
 * запись не должна ронять расчёт листа.
 *
 * Старые виды разбираются, как раньше: характеристика и число обязательны.
 * Формуле они не нужны — у записи с сайта их может не быть, и тогда ставятся
 * заготовки. Формула обязана быть верной записью: пустая, с ошибкой или с
 * незнакомым токеном (неизвестный навык) выпадает.
 *
 * @param value - произвольное значение из записи
 * @returns бонус списком из одной записи; мусор — пустой список
 */
function parseCustomBonus(value: unknown): DnDCustomBonus[] {
  if (
    !isRecord(value)
    || typeof value.id !== 'string'
    || typeof value.label !== 'string'
  ) {
    return [];
  }

  const formula = typeof value.formula === 'string' ? value.formula.trim() : '';

  if (value.kind === 'formula') {
    // Та же проверка, что гасит «Применить» окон (`getCustomBonusSaveError`):
    // окно не даёт записать то, что здесь выпало бы
    if (getCustomBonusFormulaError(formula) !== undefined) {
      return [];
    }

    return [
      {
        id: value.id,
        kind: 'formula',
        ability: isAbilityType(value.ability)
          ? value.ability
          : NEW_CUSTOM_BONUS.ability,
        value: typeof value.value === 'number' ? value.value : 0,
        label: value.label,
        formula,
      },
    ];
  }

  if (
    (value.kind === 'ability'
      || value.kind === 'flat'
      || value.kind === 'proficiency')
    && isAbilityType(value.ability)
    && typeof value.value === 'number'
  ) {
    return [
      {
        id: value.id,
        kind: value.kind,
        ability: value.ability,
        value: value.value,
        label: value.label,
        ...(formula.length > 0 ? { formula } : {}),
      },
    ];
  }

  return [];
}

/**
 * Разбирает список своих бонусов: записи неверной формы отбрасываются
 * поштучно — из-за одной испорченной строки не теряются остальные.
 *
 * @param value - произвольное значение из записи актёра
 * @returns список бонусов (пустой, если разбирать нечего)
 */
export function parseCustomBonuses(value: unknown): DnDCustomBonus[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap(parseCustomBonus);
}

/**
 * Разбирает свои бонусы к каждой характеристике. Ключи приходят из записи
 * мира, поэтому сверяются гвардом: чужой ключ просто выпадает, а остальные
 * характеристики свои бонусы сохраняют.
 *
 * @param value - значение поля `abilityBonuses` системных данных
 * @returns бонусы по характеристикам (пустая запись — бонусов нет)
 */
export function parseAbilityBonuses(
  value: unknown,
): Partial<Record<AbilityType, DnDCustomBonus[]>> {
  if (!isRecord(value)) {
    return {};
  }

  const result: Partial<Record<AbilityType, DnDCustomBonus[]>> = {};

  for (const [abilityKey, bonuses] of Object.entries(value)) {
    if (!isAbilityType(abilityKey)) {
      continue;
    }

    const parsed = parseCustomBonuses(bonuses);

    if (parsed.length > 0) {
      result[abilityKey] = parsed;
    }
  }

  return result;
}

/**
 * Разбирает свои бонусы к каждому виду передвижения. Ключи приходят из записи
 * мира, поэтому сверяются гвардом: чужой ключ просто выпадает, а остальные
 * скорости свои бонусы сохраняют.
 *
 * @param value - значение поля `movementBonuses` системных данных
 * @returns бонусы по видам передвижения (пустая запись — бонусов нет)
 */
export function parseMovementBonuses(
  value: unknown,
): Partial<Record<MovementType, DnDCustomBonus[]>> {
  if (!isRecord(value)) {
    return {};
  }

  const result: Partial<Record<MovementType, DnDCustomBonus[]>> = {};

  for (const [movementKey, bonuses] of Object.entries(value)) {
    if (!isMovementType(movementKey)) {
      continue;
    }

    const parsed = parseCustomBonuses(bonuses);

    if (parsed.length > 0) {
      result[movementKey] = parsed;
    }
  }

  return result;
}
