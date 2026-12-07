/**
 * Безопасный парсер арифметических формул с @-переменными
 *
 * Используется в системе Active Effects для вычисления значений
 * из формул вроде `@mod.cha + 2` или `@prof * 2`.
 *
 * Архитектура:
 * 1. Лексер (tokenize) — строка → массив токенов
 * 2. Парсер (parse) — рекурсивный спуск с приоритетами (Pratt parser)
 * 3. Evaluator (evaluate) — обход AST с подстановкой @-переменных
 *
 * Отличается от @ttg-club/dice-roller-parser:
 * - Тот парсит нотацию кубиков (2d20kh1) и бросает рандом
 * - Этот — детерминированная арифметика с контекстом актора
 *
 * Безопасность:
 * - НЕ использует eval() или Function()
 * - Поддерживает ТОЛЬКО: числа, +, -, ×, /, скобки, @-переменные,
 *   min/max/floor/ceil/abs/steps
 * - Отклоняет любой невалидный ввод
 */

import type { AbilityType, MovementType, SkillType } from './types.js';

import { isActorEntity, isRecord } from '@vtt/shared';

import { calculateProficiencyBonus } from './calculations.js';
import { getClassLevels, getTotalLevel } from './classTypes.js';
import {
  ABILITY_KEYS,
  isCreatureCategory,
  isMovementType,
  isSkillType,
  MOVEMENT_KEYS,
} from './consts.js';
import {
  DEFAULT_PROFICIENCY_BONUS,
  getProficiencyBonusBreakdown,
  parseProficiencySettings,
} from './proficiencyBonus.js';

// ── Типы ──────────────────────────────────────────────────────

/** Контекст для подстановки @-переменных в формулах */
export interface FormulaContext {
  /** Характеристики с модификаторами */
  abilities: Record<string, { value: number; mod: number }>;
  /** Бонус мастерства */
  prof: number;
  /** Уровень персонажа */
  level: number;
  /**
   * Уровень в СВОЁМ классе — токен `@classLevel`. Им пишутся формулы умений
   * класса: «Драконья устойчивость» поднимает максимум хитов на уровень
   * ЧАРОДЕЯ, а не на сумму уровней мультиклассера.
   *
   * Заполняется не листом, а источником формулы: значение зависит от того, чьё
   * это умение, и пайплайн подставляет его в формулы эффекта по метке класса в
   * его id (см. `classEffectScope.ts`). Не задан — токен читается как `@level`:
   * у одноклассника это одно и то же число, и формула без класса за спиной
   * считает ровно то, что считала до появления токена.
   */
  classLevel?: number;
  /**
   * Уровни листа по классам — из них источник формулы берёт свой
   * {@link classLevel}. Держать их в контексте приходится потому, что контекст
   * собирается один на весь лист, а формулы у классовых ресурсов свои: счётчик
   * знает лишь ключ своего класса (см. `resolveCounterMaxIn`).
   */
  classLevels?: ReadonlyMap<string, number>;
  /**
   * Скорости передвижения листа в футах — токены `@speed.walk`, `@speed.fly`
   * и т.д. Ими задаётся «полёт равен скорости ходьбы»: эффект пишет не число, а
   * ссылку на скорость, и та едет за листом сама.
   *
   * Это БАЗОВЫЕ скорости листа, а не итоговые: итоговые считает пайплайн
   * эффектов, и формула эффекта, читающая их, зависела бы от собственного
   * результата. По той же причине число берёт из базы и механика черты.
   */
  movement: Record<MovementType, number>;
  /**
   * Модификатор заклинательной характеристики (для токена `@mod.spell`).
   *
   * Заполняется на стороне вызова при касте заклинания, т.к. зависит от
   * конкретного заклинания (его `attackAbility` может переопределять класс).
   * Если не задан — `@mod.spell` считается ошибкой.
   */
  spellMod?: number;
  /**
   * Состояние цели для условных токенов `@target.full` / `@target.notFull`.
   *
   * Заполняется при разрешении формулы в контексте конкретной цели (per-target).
   * Если не задан — `@target.full` → 0, `@target.notFull` → 1 (безопасный дефолт,
   * чтобы формула не падала вне таргет-контекста).
   */
  target?: {
    /** У цели полный запас хитов */
    isFull: boolean;
    /**
     * Тип существа цели — для токенов `@target.type.<тип>`. Не задан (цели нет
     * или у неё нет типа) — такой токен считается как `0`.
     */
    creatureType?: import('./creatureTypes.js').CreatureCategory;
  };
  /**
   * Данные события срабатывания — токен `@damage` (урон события) в Сл
   * срабатывания. Вне события токен — ошибка формулы.
   */
  event?: { damage: number };
  /**
   * Сл заклинаний владельца формулы — токен `@spellDc`. Им пишется Сл умения
   * «равна Сл ваших заклинаний» (аура, умение подкласса). Заполняется только
   * там, где формула Сл считается по владельцу: вне этого токен — ошибка.
   */
  spellSaveDc?: number;
  /**
   * Сл захвата и толчка безоружного удара владельца формулы — токен
   * `@unarmedDc`: то же число, что показывают полка и окно настройки удара
   * (8 + модификатор характеристики удара с заменами эффектов + бонус
   * мастерства). Им пишется Сл захвата срабатыванием («Борец»: удар и
   * захват). Заполняется там же, где `@spellDc`; вне этого токен — ошибка.
   */
  unarmedManeuverDc?: number;
  /**
   * Круг ячейки каста — токен `@castLevel`: «Лунный луч» `(@castLevel)к10`,
   * «Подмога» `5 * (@castLevel - 1)`. Подставляется числом при касте
   * (`sourceFormulaBinding`) и дальше живёт в эффекте; вне каста токен —
   * ошибка формулы.
   */
  castLevel?: number;
  /**
   * Непотраченные кости хитов листа — токен `@hitDice.left`: «отдать половину
   * оставшихся Костей хитов» — `ceil(@hitDice.left / 2)`. У существа — ноль.
   */
  hitDiceLeft?: number;
  /**
   * Текущие временные хиты — токен `@hp.temp`: «теряет оставшиеся временные
   * хиты и получает столько же урона».
   */
  tempHp?: number;
  /**
   * Текущие и максимальные хиты — токены `@hp.value` и `@hp.max`. Лист
   * эффектов берёт их из записи листа (максимум — без прибавок эффектов:
   * эффект на максимум хитов, читающий итоговый максимум, зависел бы от
   * себя); свои бонусы оружия — итоговые. Не заданы — токены считаются
   * ошибкой: хитов у формулы здесь нет.
   */
  hitPoints?: { value: number; max: number };
  /**
   * Итоговые бонусы навыков — токен `@skill.<навык>`. Итоги навыков пайплайн
   * считает в самом конце, поэтому их знают только формулы, которые
   * считаются после него (свои бонусы атаки и урона оружия). Не заданы —
   * токен считается ошибкой: формула, читающая навык раньше его итога,
   * получила бы неверное число.
   */
  skills?: Readonly<Partial<Record<SkillType, number>>>;
  /**
   * Сколько отметок каждого ключа лежит на сущности — токен `@tag.<ключ>`:
   * «1к8 за каждую Точку давления» — `(@tag.pressure)к8`. Ключ в токене —
   * латиницей, цифрами и `_`.
   */
  tags?: Readonly<Record<string, number>>;
}

/** Переменная непотраченных костей хитов листа */
export const HIT_DICE_LEFT_VARIABLE = 'hitDice.left';

/** Переменная текущих временных хитов */
export const TEMP_HP_VARIABLE = 'hp.temp';

/** Переменная текущих хитов */
export const HIT_POINTS_VALUE_VARIABLE = 'hp.value';

/** Переменная максимальных хитов */
export const HIT_POINTS_MAX_VARIABLE = 'hp.max';

/** Переменная бонуса мастерства */
export const PROFICIENCY_VARIABLE = 'prof';

/** Переменная общего уровня персонажа */
export const LEVEL_VARIABLE = 'level';

/** Начало переменной итогового бонуса навыка: дальше — ключ навыка */
export const SKILL_TOTAL_VARIABLE = 'skill';

/**
 * Начало переменной уровня в своём классе. Одна, без ключа, — уровень в
 * классе умения; с ключом (`@classLevel.fighter`) — уровень в названном
 * классе.
 */
export const CLASS_LEVEL_VARIABLE = 'classLevel';

/** Начало переменной числа отметок: дальше — ключ отметки */
export const TAG_COUNT_VARIABLE = 'tag';

/** Переменная урона события в Сл срабатывания */
export const EVENT_DAMAGE_VARIABLE = 'damage';

/** Переменная Сл заклинаний владельца в формуле Сл */
export const SPELL_SAVE_DC_VARIABLE = 'spellDc';

/** Переменная Сл захвата и толчка безоружного удара владельца */
export const UNARMED_MANEUVER_DC_VARIABLE = 'unarmedDc';

/** Переменная круга ячейки каста */
export const CAST_LEVEL_VARIABLE = 'castLevel';

/**
 * Сл владельца, которой у строки эффекта нет никогда: `@unarmedDc` знает
 * только формула Сл, которую считают по владельцу эффекта.
 *
 * `@spellDc` сюда не входит: в строке эффекта ЗАКЛИНАНИЯ каст подставляет её
 * числом (`spellCastCompletion.ts`, `spellZones.ts`), и окно, не зная, чей это
 * эффект, назвало бы рабочую строку битой. В эффекте не от заклинания ошибку
 * `@spellDc` по-прежнему называет расчёт.
 */
const OWNER_DC_VARIABLES: readonly string[] = [UNARMED_MANEUVER_DC_VARIABLE];

/**
 * Ошибка «Сл владельца вне формулы Сл» — одна на расчёт и на проверку поля.
 *
 * @param variable - переменная без `@`
 * @returns текст ошибки
 */
function formatOwnerDcOnlyError(variable: string): string {
  return `@${variable} есть только в Сл, которую считают по владельцу`;
}

/**
 * Ошибка «такого навыка нет» — одна на расчёт и на проверку поля.
 *
 * @param variablePath - путь переменной без `@`
 * @returns текст ошибки
 */
function formatUnknownSkillError(variablePath: string): string {
  return `Неизвестный навык: @${variablePath}`;
}

/**
 * Ошибка «итог навыка здесь ещё не посчитан» — одна на расчёт и на проверку
 * поля.
 *
 * @param variablePath - путь переменной без `@`
 * @returns текст ошибки
 */
function formatSkillNotReadyError(variablePath: string): string {
  return `@${variablePath}: итог навыка здесь ещё не посчитан`;
}

/**
 * Токены формул листа. Тот же диалект понимают активные эффекты и количество
 * заклинаний ступени: второй диалект того же смысла разошёлся бы с первым.
 */
export const COUNTER_FORMULA_TOKENS = {
  /** Бонус мастерства */
  proficiencyBonus: '@prof',
  /** Уровень персонажа */
  level: '@level',
  /** Уровень в своём классе: ресурс класса растёт по его уровням */
  classLevel: '@classLevel',
  /** Приставка модификатора характеристики: `@mod.cha` */
  abilityModifierPrefix: '@mod.',
  /** Модификатор заклинательной характеристики */
  spellAbilityModifier: '@mod.spell',
} as const;

/**
 * Сокращённые коды характеристик → полные имена.
 *
 * Используется для синтаксиса `@mod.str` / `@str`.
 * Единый стандарт для заклинаний и эффектов.
 */
export const ABILITY_ABBREVIATIONS: Readonly<Record<string, string>> = {
  str: 'strength',
  dex: 'dexterity',
  con: 'constitution',
  int: 'intelligence',
  wis: 'wisdom',
  cha: 'charisma',
};

/** Сокращение характеристики для формулы по её ключу (`charisma` → `cha`) */
export const ABILITY_ABBREVIATION_BY_KEY: Readonly<Record<string, string>> =
  Object.fromEntries(
    Object.entries(ABILITY_ABBREVIATIONS).map(([abbreviation, ability]) => [
      ability,
      abbreviation,
    ]),
  );

/** Результат валидации формулы */
export interface FormulaValidationResult {
  /** Валидна ли формула */
  valid: boolean;
  /** Описание ошибки (если невалидна) */
  error?: string;
}

/** Подсказка для UI автокомплита @-переменных */
export interface FormulaVariableHint {
  /** Полный ключ переменной (напр. @mod.str) */
  key: string;
  /** Локализованное описание */
  label: string;
  /** Группа для группировки в UI */
  group: string;
}

/** Тип токена лексера */
type TokenType =
  | 'number'
  | 'operator'
  | 'leftParen'
  | 'rightParen'
  | 'variable'
  | 'function'
  | 'comma';

/** Токен лексера */
interface FormulaToken {
  type: TokenType;
  value: string;
}

/** Тип узла AST */
type AstNodeType =
  'number' | 'variable' | 'binaryOp' | 'unaryOp' | 'functionCall';

/** Узел AST */
interface AstNode {
  type: AstNodeType;
  /** Значение (для number — число, для variable — путь, для operator — символ) */
  value?: string;
  /** Числовое значение (для number) */
  numericValue?: number;
  /** Левый операнд (для binaryOp) */
  left?: AstNode;
  /** Правый операнд (для binaryOp, unaryOp) */
  right?: AstNode;
  /** Аргументы функции (для functionCall) */
  args?: AstNode[];
}

/** Ошибка парсинга формулы */
export class FormulaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FormulaError';
  }
}

// ── Константы ─────────────────────────────────────────────────

/** Функция ступеней: `steps(значение, порог1, порог2, …)` */
const STEPS_FUNCTION = 'steps';

/** Функция чётности: `even(число)` — 1 у чётного, 0 у нечётного */
const EVEN_FUNCTION = 'even';

/** Функция нечётности: `odd(число)` — 1 у нечётного, 0 у чётного */
const ODD_FUNCTION = 'odd';

/** Поддерживаемые функции */
const SUPPORTED_FUNCTIONS = new Set([
  'min',
  'max',
  'floor',
  'ceil',
  'abs',
  STEPS_FUNCTION,
  EVEN_FUNCTION,
  ODD_FUNCTION,
]);

/** Приоритет операторов */
const OPERATOR_PRECEDENCE: Record<string, number> = {
  '+': 1,
  '-': 1,
  '*': 2,
  '/': 2,
};

// ── Лексер ────────────────────────────────────────────────────

/**
 * Токенизирует строку формулы в массив токенов.
 *
 * @param formula - исходная строка формулы
 * @returns массив токенов
 * @throws FormulaError при невалидных символах
 */
function tokenize(formula: string): FormulaToken[] {
  const tokens: FormulaToken[] = [];

  let position = 0;

  while (position < formula.length) {
    const char = formula[position];

    // Пробелы — пропускаем
    if (char === ' ' || char === '\t') {
      position++;

      continue;
    }

    // Числа (включая десятичные)
    if (char >= '0' && char <= '9') {
      let numberStr = '';

      while (
        position < formula.length
        && ((formula[position] >= '0' && formula[position] <= '9')
          || formula[position] === '.')
      ) {
        numberStr += formula[position];
        position++;
      }

      tokens.push({ type: 'number', value: numberStr });

      continue;
    }

    // @-переменные: @mod.str, @prof, @level, @classLevel
    if (char === '@') {
      let variablePath = '';
      position++; // пропускаем @

      while (
        position < formula.length
        && (isAlphaNumeric(formula[position]) || formula[position] === '.')
      ) {
        variablePath += formula[position];
        position++;
      }

      if (variablePath.length === 0) {
        throw new FormulaError(
          `Ожидалось имя переменной после @ на позиции ${position}`,
        );
      }

      tokens.push({ type: 'variable', value: variablePath });

      continue;
    }

    // Операторы
    if (char === '+' || char === '-' || char === '*' || char === '/') {
      tokens.push({ type: 'operator', value: char });
      position++;

      continue;
    }

    // Скобки
    if (char === '(') {
      tokens.push({ type: 'leftParen', value: '(' });
      position++;

      continue;
    }

    if (char === ')') {
      tokens.push({ type: 'rightParen', value: ')' });
      position++;

      continue;
    }

    // Запятая (для функций)
    if (char === ',') {
      tokens.push({ type: 'comma', value: ',' });
      position++;

      continue;
    }

    // Идентификаторы (функции: min, max, floor, ceil, abs, steps)
    if (isAlpha(char)) {
      let identifier = '';

      while (position < formula.length && isAlphaNumeric(formula[position])) {
        identifier += formula[position];
        position++;
      }

      if (SUPPORTED_FUNCTIONS.has(identifier)) {
        tokens.push({ type: 'function', value: identifier });
      } else {
        throw new FormulaError(
          `Неизвестный идентификатор: "${identifier}". Переменные должны начинаться с @`,
        );
      }

      continue;
    }

    throw new FormulaError(
      `Неожиданный символ "${char}" на позиции ${position}`,
    );
  }

  return tokens;
}

// ── Парсер (рекурсивный спуск) ────────────────────────────────

/**
 * Парсит массив токенов в AST (абстрактное синтаксическое дерево).
 *
 * Использует Pratt parser — рекурсивный спуск с приоритетами операторов.
 *
 * @param tokens - массив токенов
 * @returns корневой узел AST
 * @throws FormulaError при синтаксической ошибке
 */
function parse(tokens: FormulaToken[]): AstNode {
  let position = 0;

  /**
   * Парсит выражение с учётом приоритета оператора.
   *
   * @param minPrecedence - минимальный приоритет для текущего уровня
   */
  function parseExpression(minPrecedence: number): AstNode {
    let left = parsePrimary();

    while (position < tokens.length) {
      const token = tokens[position];

      if (token.type !== 'operator') {
        break;
      }

      const precedence = OPERATOR_PRECEDENCE[token.value] ?? 0;

      if (precedence < minPrecedence) {
        break;
      }

      position++; // пропускаем оператор

      const right = parseExpression(precedence + 1);

      left = {
        type: 'binaryOp',
        value: token.value,
        left,
        right,
      };
    }

    return left;
  }

  /** Парсит первичное выражение (число, переменная, функция, скобки, унарный минус) */
  function parsePrimary(): AstNode {
    if (position >= tokens.length) {
      throw new FormulaError('Неожиданный конец формулы');
    }

    const token = tokens[position];

    // Числа
    if (token.type === 'number') {
      position++;

      return {
        type: 'number',
        numericValue: Number.parseFloat(token.value),
      };
    }

    // @-переменные
    if (token.type === 'variable') {
      position++;

      return {
        type: 'variable',
        value: token.value,
      };
    }

    // Функции: min(a, b), max(a, b), floor(a), ceil(a)
    if (token.type === 'function') {
      position++;

      const funcName = token.value;

      if (position >= tokens.length || tokens[position].type !== 'leftParen') {
        throw new FormulaError(`Ожидалась '(' после функции ${funcName}`);
      }

      position++; // пропускаем (

      const args: AstNode[] = [];

      // Парсим аргументы через запятую
      if (position < tokens.length && tokens[position].type !== 'rightParen') {
        args.push(parseExpression(0));

        while (position < tokens.length && tokens[position].type === 'comma') {
          position++; // пропускаем ,
          args.push(parseExpression(0));
        }
      }

      if (position >= tokens.length || tokens[position].type !== 'rightParen') {
        throw new FormulaError(
          `Ожидалась ')' после аргументов функции ${funcName}`,
        );
      }

      position++; // пропускаем )

      return {
        type: 'functionCall',
        value: funcName,
        args,
      };
    }

    // Скобки
    if (token.type === 'leftParen') {
      position++; // пропускаем (

      const expression = parseExpression(0);

      if (position >= tokens.length || tokens[position].type !== 'rightParen') {
        throw new FormulaError('Незакрытая скобка');
      }

      position++; // пропускаем )

      return expression;
    }

    // Унарный минус
    if (token.type === 'operator' && token.value === '-') {
      position++;

      const operand = parsePrimary();

      return {
        type: 'unaryOp',
        value: '-',
        right: operand,
      };
    }

    // Унарный плюс (просто пропускаем)
    if (token.type === 'operator' && token.value === '+') {
      position++;

      return parsePrimary();
    }

    throw new FormulaError(`Неожиданный токен: "${token.value}"`);
  }

  const result = parseExpression(0);

  if (position < tokens.length) {
    throw new FormulaError(`Лишний токен: "${tokens[position].value}"`);
  }

  return result;
}

// ── Evaluator ─────────────────────────────────────────────────

/**
 * Вычисляет значение AST с подстановкой @-переменных из контекста.
 *
 * @param node - узел AST
 * @param context - контекст @-переменных
 * @returns числовое значение
 * @throws FormulaError при неизвестной переменной или операции
 */
function evaluateNode(node: AstNode, context: FormulaContext): number {
  switch (node.type) {
    case 'number':
      return node.numericValue ?? 0;
    case 'variable':
      return resolveVariable(node.value ?? '', context);
    case 'binaryOp': {
      const leftVal = evaluateNode(node.left!, context);
      const rightVal = evaluateNode(node.right!, context);

      return applyBinaryOperator(node.value ?? '+', leftVal, rightVal);
    }
    case 'unaryOp':
      if (node.value === '-') {
        return -evaluateNode(node.right!, context);
      }

      return evaluateNode(node.right!, context);
    case 'functionCall':
      return evaluateFunction(
        node.value ?? '',
        (node.args ?? []).map((arg) => evaluateNode(arg, context)),
      );
    default:
      throw new FormulaError(`Неизвестный тип узла: ${node.type}`);
  }
}

/**
 * Разрешает @-переменную в числовое значение из контекста.
 *
 * Поддерживаемые пути:
 * - str → context.abilities.strength.value (короткий код значения)
 * - mod.str → context.abilities.strength.mod (mod.spell — заклинательная)
 * - prof → context.prof
 * - level → context.level
 * - classLevel → context.classLevel, иначе context.level
 * - spellDc → context.spellSaveDc (Сл заклинаний владельца)
 * - unarmedDc → context.unarmedManeuverDc (Сл захвата и толчка владельца)
 * - castLevel → context.castLevel (круг ячейки каста)
 * - target.full / target.notFull → 1/0 по состоянию цели
 *
 * @param variablePath - путь переменной (без @)
 * @param context - контекст формул
 * @returns числовое значение переменной
 * @throws FormulaError при неизвестном пути
 */
function resolveVariable(
  variablePath: string,
  context: FormulaContext,
): number {
  const parts = variablePath.split('.');

  // Простые переменные: prof, level, classLevel
  if (parts.length === 1) {
    const simpleKey = parts[0];

    if (simpleKey === PROFICIENCY_VARIABLE) {
      return context.prof;
    }

    if (simpleKey === LEVEL_VARIABLE) {
      return context.level;
    }

    if (simpleKey === CLASS_LEVEL_VARIABLE) {
      return context.classLevel ?? context.level;
    }

    if (simpleKey === EVENT_DAMAGE_VARIABLE) {
      if (!context.event) {
        throw new FormulaError(`@${simpleKey} есть только у события урона`);
      }

      return context.event.damage;
    }

    if (simpleKey === CAST_LEVEL_VARIABLE) {
      if (context.castLevel === undefined) {
        throw new FormulaError(
          `@${simpleKey} есть только у эффекта заклинания: круг ставит каст`,
        );
      }

      return context.castLevel;
    }

    if (simpleKey === SPELL_SAVE_DC_VARIABLE) {
      if (context.spellSaveDc === undefined) {
        throw new FormulaError(formatOwnerDcOnlyError(simpleKey));
      }

      return context.spellSaveDc;
    }

    if (simpleKey === UNARMED_MANEUVER_DC_VARIABLE) {
      if (context.unarmedManeuverDc === undefined) {
        throw new FormulaError(formatOwnerDcOnlyError(simpleKey));
      }

      return context.unarmedManeuverDc;
    }

    // Короткий код характеристики @int → значение (16), парно к @mod.int (мод)
    const fullAbility = ABILITY_ABBREVIATIONS[simpleKey];

    if (fullAbility) {
      const ability = context.abilities[fullAbility];

      if (!ability) {
        throw new FormulaError(`Неизвестная характеристика: @${simpleKey}`);
      }

      return ability.value;
    }

    throw new FormulaError(`Неизвестная переменная: @${variablePath}`);
  }

  // Короткий синтаксис: mod.str, mod.dex, ..., mod.spell
  if (parts[0] === 'mod' && parts.length === 2) {
    const target = parts[1];

    // @mod.spell — модификатор заклинательной характеристики
    if (target === 'spell') {
      if (context.spellMod === undefined) {
        throw new FormulaError(
          'Переменная @mod.spell недоступна вне контекста заклинания',
        );
      }

      return context.spellMod;
    }

    // @mod.str → strength.mod и т.д.
    const fullAbility = ABILITY_ABBREVIATIONS[target];

    if (fullAbility) {
      const ability = context.abilities[fullAbility];

      if (!ability) {
        throw new FormulaError(`Неизвестная характеристика: @mod.${target}`);
      }

      return ability.mod;
    }

    throw new FormulaError(
      `Неизвестный код характеристики: @mod.${target}. Допустимо: str, dex, con, int, wis, cha, spell`,
    );
  }

  // Непотраченные кости хитов листа
  if (variablePath === HIT_DICE_LEFT_VARIABLE) {
    return context.hitDiceLeft ?? 0;
  }

  // Текущие временные хиты
  if (variablePath === TEMP_HP_VARIABLE) {
    return context.tempHp ?? 0;
  }

  // Текущие и максимальные хиты
  if (
    variablePath === HIT_POINTS_VALUE_VARIABLE
    || variablePath === HIT_POINTS_MAX_VARIABLE
  ) {
    if (!context.hitPoints) {
      throw new FormulaError(`@${variablePath}: хиты здесь неизвестны`);
    }

    return variablePath === HIT_POINTS_VALUE_VARIABLE
      ? context.hitPoints.value
      : context.hitPoints.max;
  }

  // Итоговый бонус навыка: @skill.athletics
  if (parts[0] === SKILL_TOTAL_VARIABLE && parts.length === 2) {
    const skillKey = parts[1];

    if (!isSkillType(skillKey)) {
      throw new FormulaError(formatUnknownSkillError(variablePath));
    }

    const total = context.skills?.[skillKey];

    if (total === undefined) {
      throw new FormulaError(formatSkillNotReadyError(variablePath));
    }

    return total;
  }

  // Уровень в названном классе: @classLevel.fighter. Класса у листа нет —
  // уровень в нём ноль, а не ошибка: класс могли убрать из листа
  if (parts[0] === CLASS_LEVEL_VARIABLE && parts.length === 2) {
    return findClassLevelByFormulaKey(context.classLevels, parts[1]);
  }

  // Число отметок на сущности: отметки нет — ноль, а не ошибка
  if (parts[0] === TAG_COUNT_VARIABLE && parts.length === 2) {
    return context.tags?.[parts[1]] ?? 0;
  }

  // Скорости листа: @speed.walk, @speed.fly, @speed.climb, @speed.swim,
  // @speed.burrow. Ими эффект выражает «полёт равен скорости ходьбы»
  if (parts[0] === 'speed' && parts.length === 2) {
    const movementType = parts[1];

    if (!isMovementType(movementType)) {
      throw new FormulaError(
        `Неизвестный вид движения: @speed.${movementType}. `
          + `Допустимо: ${MOVEMENT_KEYS.join(', ')}`,
      );
    }

    return context.movement[movementType] ?? 0;
  }

  // Условные токены цели: @target.full / @target.notFull → 1 или 0.
  // В Active Effects используются как множитель/значение; в формулах урона
  // заклинаний обрабатываются раньше (гейт на слагаемое, см. applyTargetConditionals).
  if (parts[0] === 'target' && parts.length === 2) {
    const isFull = context.target?.isFull ?? false;

    if (parts[1] === 'full') {
      return isFull ? 1 : 0;
    }

    if (parts[1] === 'notFull') {
      return isFull ? 0 : 1;
    }

    throw new FormulaError(
      `Неизвестный токен цели: @target.${parts[1]}. Допустимо: full, notFull, type.<тип>`,
    );
  }

  // Состояния сторон: @self.status.<ключ> / @target.status.<ключ>. В формулах
  // урона они гасят своё слагаемое ещё до парсера (`expandDamageParts`); здесь
  // состояний не знают — токен читается как «состояния нет» (0) и не роняет
  // формулу «неизвестной переменной»
  if (
    (parts[0] === 'self' || parts[0] === 'target')
    && parts[1] === 'status'
    && parts.length === 3
  ) {
    return 0;
  }

  // Тип существа цели: @target.type.undead → 1 у нежити, иначе 0. В формулах
  // урона этот токен гасит своё слагаемое ещё до парсера
  // (`applyTargetTypeConditionals`); здесь он нужен значениям эффектов и тому,
  // чтобы токен нигде не ронял формулу «неизвестной переменной»
  if (parts[0] === 'target' && parts[1] === 'type' && parts.length === 3) {
    const wanted = parts[2].toLowerCase();

    if (!isCreatureCategory(wanted)) {
      throw new FormulaError(
        `Неизвестный тип существа: @target.type.${parts[2]}`,
      );
    }

    return context.target?.creatureType === wanted ? 1 : 0;
  }

  throw new FormulaError(`Неизвестная переменная: @${variablePath}`);
}

/**
 * Применяет бинарный оператор к двум значениям.
 *
 * @param operator - символ оператора (+, -, *, /)
 * @param left - левый операнд
 * @param right - правый операнд
 * @returns результат операции
 */
function applyBinaryOperator(
  operator: string,
  left: number,
  right: number,
): number {
  switch (operator) {
    case '+':
      return left + right;
    case '-':
      return left - right;
    case '*':
      return left * right;
    case '/':
      if (right === 0) {
        throw new FormulaError('Деление на ноль');
      }

      return left / right;
    default:
      throw new FormulaError(`Неизвестный оператор: ${operator}`);
  }
}

/**
 * Вычисляет встроенную функцию.
 *
 * @param funcName - имя функции
 * @param args - вычисленные аргументы
 * @returns результат функции
 */
function evaluateFunction(funcName: string, args: number[]): number {
  switch (funcName) {
    case 'min':
      if (args.length < 2) {
        throw new FormulaError('min() требует минимум 2 аргумента');
      }

      return Math.min(...args);
    case 'max':
      if (args.length < 2) {
        throw new FormulaError('max() требует минимум 2 аргумента');
      }

      return Math.max(...args);
    case 'floor':
      if (args.length !== 1) {
        throw new FormulaError('floor() требует ровно 1 аргумент');
      }

      return Math.floor(args[0]);
    case 'ceil':
      if (args.length !== 1) {
        throw new FormulaError('ceil() требует ровно 1 аргумент');
      }

      return Math.ceil(args[0]);
    case 'abs':
      if (args.length !== 1) {
        throw new FormulaError('abs() требует ровно 1 аргумент');
      }

      return Math.abs(args[0]);
    case STEPS_FUNCTION:
      return countReachedSteps(args);
    // Развилка по выпавшему числу: «чётное — временные хиты, нечётное — урон»
    // пишется множителем `@paid.hitDiceRoll * even(@paid.hitDiceRoll)`
    case EVEN_FUNCTION:
    case ODD_FUNCTION: {
      if (args.length !== 1) {
        throw new FormulaError(`${funcName}() требует ровно 1 аргумент`);
      }

      const isEven = Math.abs(Math.trunc(args[0])) % 2 === 0;

      return isEven === (funcName === EVEN_FUNCTION) ? 1 : 0;
    }
    default:
      throw new FormulaError(`Неизвестная функция: ${funcName}()`);
  }
}

/**
 * `steps(значение, порог1, порог2, …)` — сколько порогов значение уже
 * достигло.
 *
 * Правила растят число по ступеням уровня, а не по ровной арифметике:
 * «Божественная искра» даёт лишнюю к8 на 7, 13 и 18 уровнях жреца, и
 * `floor` такой ряд не описывает. Ступени пишутся порогами прямо в формуле —
 * `1 + steps(@classLevel, 7, 13, 18)` — и формула остаётся строкой, которую
 * хранит справочник сайта без новых полей.
 *
 * @param args - значение и пороги
 * @returns число достигнутых порогов
 */
function countReachedSteps(args: number[]): number {
  if (args.length < 2) {
    throw new FormulaError('steps() требует значение и хотя бы один порог');
  }

  const [value, ...thresholds] = args;

  return thresholds.filter((threshold) => value >= threshold).length;
}

// ── Вспомогательные функции ───────────────────────────────────

/** Всё, что в ключе класса не буква, не цифра и не `_` (дефис, пробел) */
const NON_FORMULA_KEY_CHAR_PATTERN = /\W/g;

/**
 * Ключ класса, каким его пишут в токене `@classLevel.<ключ>`. Имя переменной
 * формулы состоит из букв, цифр и `_`, а дефис в нём читался бы минусом: у
 * `psi-warrior` токен — `@classLevel.psi_warrior`.
 *
 * @param classKey - ключ класса листа
 * @returns ключ для токена формулы
 */
export function toFormulaClassKey(classKey: string): string {
  return classKey.replace(NON_FORMULA_KEY_CHAR_PATTERN, '_');
}

/**
 * Уровень в классе по ключу из токена: ключ сверяется в записи формулы
 * ({@link toFormulaClassKey}), поэтому находится и класс с дефисом в ключе.
 *
 * @param classLevels - уровни листа по классам
 * @param formulaKey - ключ класса из токена
 * @returns уровень; класса нет — ноль
 */
function findClassLevelByFormulaKey(
  classLevels: ReadonlyMap<string, number> | undefined,
  formulaKey: string,
): number {
  for (const [classKey, level] of classLevels ?? []) {
    if (toFormulaClassKey(classKey) === formulaKey) {
      return level;
    }
  }

  return 0;
}

/** Проверяет, является ли символ буквой */
function isAlpha(char: string): boolean {
  return (
    (char >= 'a' && char <= 'z') || (char >= 'A' && char <= 'Z') || char === '_'
  );
}

/** Проверяет, является ли символ буквой или цифрой */
function isAlphaNumeric(char: string): boolean {
  return isAlpha(char) || (char >= '0' && char <= '9');
}

/**
 * Модификаторы характеристик из контекста формул: в нём они лежат рядом со
 * значениями, а расчёту своих бонусов мастерства нужны одни модификаторы.
 *
 * @param abilities - характеристики контекста
 * @returns модификаторы всех шести характеристик
 */
function toAbilityModifiers(
  abilities: Record<string, { value: number; mod: number }>,
): Record<AbilityType, number> {
  return {
    strength: abilities.strength?.mod ?? 0,
    dexterity: abilities.dexterity?.mod ?? 0,
    constitution: abilities.constitution?.mod ?? 0,
    intelligence: abilities.intelligence?.mod ?? 0,
    wisdom: abilities.wisdom?.mod ?? 0,
    charisma: abilities.charisma?.mod ?? 0,
  };
}

// ── Публичный API ─────────────────────────────────────────────

/**
 * Базовые скорости сущности для токенов `@speed.*`.
 *
 * У существа поля скоростей может не быть вовсе — тогда все нули: формула
 * посчитается, а не упадёт, и «равен скорости ходьбы» просто ничего не даст.
 *
 * @param entity - лист персонажа или существо
 * @returns запись «вид движения → футы»
 */
function readMovement(
  entity:
    | import('./dndEntities.js').DnDActor
    | import('./dndEntities.js').DnDCreature,
): Record<MovementType, number> {
  const movement: Record<MovementType, number> = {
    walk: 0,
    swim: 0,
    fly: 0,
    climb: 0,
    burrow: 0,
  };

  const system = entity.system;

  if ('movement' in system && system.movement) {
    for (const movementKey of MOVEMENT_KEYS) {
      movement[movementKey] = system.movement[movementKey] ?? 0;
    }
  }

  return movement;
}

/**
 * Строит контекст формул из данных актора D&D 5e.
 *
 * Извлекает из актора все значения, доступные через @-переменные
 * в формулах Active Effects.
 *
 * @param actor - объект DnDActor
 * @returns контекст с @-переменными для парсера
 */
export function buildFormulaContext(
  actor:
    | import('./dndEntities.js').DnDActor
    | import('./dndEntities.js').DnDCreature,
): FormulaContext {
  const abilityNames = [
    'strength',
    'dexterity',
    'constitution',
    'intelligence',
    'wisdom',
    'charisma',
  ] as const;

  const abilities: Record<string, { value: number; mod: number }> = {};

  for (const abilityName of abilityNames) {
    const score = actor.system.abilities[abilityName] ?? 10;

    abilities[abilityName] = {
      value: score,
      mod: Math.floor((score - 10) / 2),
    };
  }

  let level = 1;
  let ruleProficiencyBonus = DEFAULT_PROFICIENCY_BONUS;
  let classLevels: ReadonlyMap<string, number> = new Map();

  if (isActorEntity(actor)) {
    level = getTotalLevel(actor.system.classes);
    ruleProficiencyBonus = calculateProficiencyBonus(level);
    classLevels = getClassLevels(actor.system.classes);
  } else if ('proficiencyBonus' in actor.system) {
    // Существо: классовых уровней нет (@level остаётся 1) — основа бонуса
    // берётся напрямую из system.proficiencyBonus (бонус по опасности).
    const creatureProficiencyBonus = actor.system.proficiencyBonus;

    ruleProficiencyBonus =
      typeof creatureProficiencyBonus === 'number'
        ? creatureProficiencyBonus
        : DEFAULT_PROFICIENCY_BONUS;
  }

  // Настройка листа правит и `@prof`: со своей основой мастерства формулы
  // эффектов должны считать то же число, что и весь остальной лист
  const prof = getProficiencyBonusBreakdown({
    ruleValue: ruleProficiencyBonus,
    settings: parseProficiencySettings(actor.system.proficiencySettings),
    abilityMods: toAbilityModifiers(abilities),
  }).value;

  return {
    abilities,
    prof,
    level,
    classLevels,
    movement: readMovement(actor),
    hitDiceLeft: countHitDiceLeft(actor),
    tempHp: readTempHp(actor),
    ...withHitPoints(readHitPoints(actor)),
    tags: countTags(actor),
  };
}

/**
 * Контекст формул с итоговыми числами листа: характеристики, их модификаторы
 * и бонус мастерства — те, что показывает лист, а не сырые значения записи.
 *
 * Правило порядка расчёта (README, § «Токены формул»): изменения самих
 * характеристик считаются от сырых чисел — здесь круг размыкается; всё
 * остальное (КД формулой, Сл, урон, цена, максимум счётчика) — от итоговых.
 *
 * @param context - контекст листа ({@link buildFormulaContext})
 * @param stats - итоговые числа листа
 * @param stats.abilities - итоговые значения характеристик
 * @param stats.abilityMods - итоговые модификаторы
 * @param stats.proficiencyBonus - итоговый бонус мастерства
 * @returns контекст с итоговыми числами
 */
export function withResolvedSheetNumbers(
  context: FormulaContext,
  stats: {
    abilities: Readonly<Record<AbilityType, number>>;
    abilityMods: Readonly<Record<AbilityType, number>>;
    proficiencyBonus: number;
  },
): FormulaContext {
  return {
    ...context,
    abilities: Object.fromEntries(
      ABILITY_KEYS.map((abilityKey) => [
        abilityKey,
        {
          value: stats.abilities[abilityKey],
          mod: stats.abilityMods[abilityKey],
        },
      ]),
    ),
    prof: stats.proficiencyBonus,
  };
}

/**
 * Непотраченные кости хитов листа: по каждому классу — уровень минус
 * потраченные.
 *
 * @param actor - персонаж или существо
 * @returns число костей; у существа — ноль
 */
function countHitDiceLeft(
  actor:
    | import('./dndEntities.js').DnDActor
    | import('./dndEntities.js').DnDCreature,
): number {
  if (!isActorEntity(actor)) {
    return 0;
  }

  return (actor.system.classes ?? []).reduce(
    (total, entry) =>
      total + Math.max(0, entry.level - (entry.hitDiceUsed ?? 0)),
    0,
  );
}

/**
 * Текущие временные хиты сущности.
 *
 * @param actor - персонаж или существо
 * @returns временные хиты; поля нет — ноль
 */
function readTempHp(
  actor:
    | import('./dndEntities.js').DnDActor
    | import('./dndEntities.js').DnDCreature,
): number {
  const temp = actor.system.hitPoints?.temp;

  return typeof temp === 'number' ? Math.max(0, temp) : 0;
}

/**
 * Число из записи листа: поле может отсутствовать — запись приходит из мира.
 *
 * @param value - произвольное значение поля
 * @returns число; не число — `undefined`
 */
function readFiniteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : undefined;
}

/**
 * Текущие и максимальные хиты по записи листа. Максимум — без прибавок
 * эффектов: формулу эффекта на максимум хитов он читает до них, и круга нет.
 * У существа без своих чисел — запас статблока (`average`), как его читает
 * `hitPoints.ts`.
 *
 * @param actor - персонаж или существо
 * @returns текущие и максимальные хиты; записи хитов нет — `undefined`
 */
function readHitPoints(
  actor:
    | import('./dndEntities.js').DnDActor
    | import('./dndEntities.js').DnDCreature,
): { value: number; max: number } | undefined {
  const hitPoints: unknown = actor.system.hitPoints;

  if (!isRecord(hitPoints)) {
    return undefined;
  }

  const max =
    readFiniteNumber(hitPoints.max) ?? readFiniteNumber(hitPoints.average) ?? 0;

  return { value: readFiniteNumber(hitPoints.current) ?? max, max };
}

/**
 * Поле хитов контекста формул, если хиты известны.
 *
 * @param hitPoints - хиты записи листа
 * @returns часть контекста с хитами либо пустая
 */
function withHitPoints(
  hitPoints: { value: number; max: number } | undefined,
): Pick<FormulaContext, 'hitPoints'> {
  return hitPoints ? { hitPoints } : {};
}

/**
 * Сколько отметок каждого ключа лежит на сущности: у отметки-счётчика — число
 * ступеней. Выключенные отметки не считаются.
 *
 * @param actor - персонаж или существо
 * @returns ключ отметки → число
 */
function countTags(
  actor:
    | import('./dndEntities.js').DnDActor
    | import('./dndEntities.js').DnDCreature,
): Record<string, number> {
  const counts: Record<string, number> = {};

  for (const effect of actor.activeEffects ?? []) {
    const { tag } = effect;

    if (typeof tag === 'string' && effect.disabled !== true) {
      const stacks =
        'tagStacks' in effect && typeof effect.tagStacks === 'number'
          ? effect.tagStacks
          : 1;

      counts[tag] = (counts[tag] ?? 0) + stacks;
    }
  }

  return counts;
}

/**
 * Вычисляет формулу с подстановкой @-переменных.
 *
 * Если строка содержит простое число (без операторов и переменных),
 * возвращает его напрямую без парсинга.
 *
 * @param formula - строка формулы (напр. "@mod.cha + 2")
 * @param context - контекст @-переменных актора
 * @returns вычисленное числовое значение
 * @throws FormulaError при невалидной формуле
 */
export function evaluateFormula(
  formula: string,
  context: FormulaContext,
): number {
  const trimmed = formula.trim();

  // Быстрый путь: простое число
  const simpleNumber = Number(trimmed);

  if (!Number.isNaN(simpleNumber) && trimmed.length > 0) {
    return simpleNumber;
  }

  const tokens = tokenize(trimmed);

  if (tokens.length === 0) {
    throw new FormulaError('Пустая формула');
  }

  const ast = parse(tokens);

  return evaluateNode(ast, context);
}

/**
 * Контекст без листа: формула без `@`-переменных его не читает, но вычислитель
 * требует контекст целиком.
 */
const DETACHED_FORMULA_CONTEXT: FormulaContext = {
  abilities: {},
  prof: 0,
  level: 0,
  movement: { walk: 0, swim: 0, fly: 0, climb: 0, burrow: 0 },
};

/**
 * Вычисляет арифметику без `@`-переменных: `1 + steps(7, 7, 13, 18)` → 2.
 *
 * Нужна там, где числа источника уже подставлены, а листа под рукой нет, —
 * например, число костей перед броском.
 *
 * @param formula - формула без `@`-переменных
 * @returns число либо `undefined`, если формулу не посчитать
 */
export function evaluateDetachedFormula(formula: string): number | undefined {
  if (formula.includes('@')) {
    return undefined;
  }

  try {
    return evaluateFormula(formula, DETACHED_FORMULA_CONTEXT);
  } catch {
    return undefined;
  }
}

/** Регэксп для поиска @-переменных в смешанной формуле (кости + @) */
const VARIABLE_TOKEN_REGEX = /@([a-z][\w.]*)/gi;

/**
 * Число, подставленное в формулу. Отрицательное — в скобках: «1к6 + @mod» с
 * −2 даёт «1к6 + (-2)», а не «1к6 + -2».
 *
 * @param value - число
 * @returns запись числа для формулы
 */
export function formatFormulaNumber(value: number): string {
  return value < 0 ? `(${value})` : String(value);
}

/**
 * Подставляет числовые значения @-переменных в смешанную формулу,
 * НЕ затрагивая кубиковую нотацию (`1к4`, `2d6` и т.п.).
 *
 * Это «мост» между двумя движками: детерминированный парсер @-переменных
 * (этот модуль) и кубиковый роллер (`@ttg-club/dice-roller-parser`),
 * который НЕ понимает `@`. Вызывается перед броском там, где формула урона
 * может содержать `@mod.str`, `@mod.spell`, `@prof` и т.д.
 *
 * Пример: `"1к4+1+@mod.int"` + (int.mod = 3) → `"1к4+1+3"`.
 * Отрицательные значения оборачиваются в скобки: `"1к6+@mod.str"` (-1) → `"1к6+(-1)"`.
 *
 * @param formula - смешанная формула (кости + @-переменные)
 * @param context - контекст @-переменных актора
 * @returns формула, готовая для кубикового роллера
 * @throws FormulaError при неизвестной переменной
 */
export function substituteFormulaVariables(
  formula: string,
  context: FormulaContext,
): string {
  if (!formula.includes('@')) {
    return formula;
  }

  return formula.replace(VARIABLE_TOKEN_REGEX, (_match, rawPath: string) => {
    // Отсекаем хвостовую точку (напр. "@mod." — невалидно, но не падаем грубо)
    const path = rawPath.replace(/\.+$/, '');
    const value = resolveVariable(path, context);

    return formatFormulaNumber(value);
  });
}

/** Регэксп: @-переменная вместе с предшествующим соединяющим оператором (+/-) */
const VARIABLE_WITH_OPERATOR_REGEX = /\s*(?:([+\-])\s*)?@[a-z][\w.]*/gi;

/**
 * Убирает @-переменные из формулы для отображения, когда контекст актора
 * недоступен (напр. глобальный список предметов, не привязанный к персонажу).
 *
 * В отличие от {@link substituteFormulaVariables}, не подставляет значения, а
 * удаляет токены вместе с соединяющим оператором, оставляя только кубиковую
 * часть: `"8к6+@mod.spell"` → `"8к6"`. Кубиковая нотация не затрагивается.
 *
 * Если после удаления ничего не осталось (формула состояла только из
 * @-переменных), возвращается исходная строка — лучше показать токен, чем пусто.
 *
 * @param formula - смешанная формула (кости + @-переменные)
 * @returns формула без @-переменных, готовая для отображения
 */
export function stripFormulaVariables(formula: string): string {
  if (!formula.includes('@')) {
    return formula;
  }

  const stripped = formula
    .replace(VARIABLE_WITH_OPERATOR_REGEX, '')
    .replace(/^\s*[+\-]\s*/, '')
    .trim();

  return stripped.length > 0 ? stripped : formula;
}

/**
 * Валидирует формулу без вычисления.
 *
 * Проверяет синтаксис и наличие переменных,
 * НЕ проверяет конкретные значения (нет контекста).
 *
 * @param formula - строка формулы
 * @returns результат валидации с описанием ошибки
 */
export function validateFormula(formula: string): FormulaValidationResult {
  const trimmed = formula.trim();

  if (trimmed.length === 0) {
    return { valid: false, error: 'Формула не может быть пустой' };
  }

  // Простое число — всегда валидно
  if (!Number.isNaN(Number(trimmed))) {
    return { valid: true };
  }

  try {
    const tokens = tokenize(trimmed);

    parse(tokens);

    return { valid: true };
  } catch (parseError) {
    const errorMessage =
      parseError instanceof FormulaError
        ? parseError.message
        : 'Невалидная формула';

    return { valid: false, error: errorMessage };
  }
}

/**
 * Где формула считается. От места зависит, какие числа у неё есть:
 * - `effectChange` — значение строки эффекта: его считает лист (и бросок) по
 *   носителю, Сл владельца и итогов навыков у такого расчёта нет;
 * - `ownerSaveDc` — Сл формулой по владельцу эффекта: Сл заклинаний и Сл
 *   захвата и толчка есть, итогов навыков — нет.
 */
export type FormulaPlace = 'effectChange' | 'ownerSaveDc';

/**
 * Ошибка переменной, которой в этом месте нет, — тем же текстом, каким её
 * назовёт расчёт.
 *
 * @param variablePath - путь переменной без `@`
 * @param place - где считается формула
 * @returns текст ошибки либо `undefined`, если переменная здесь есть
 */
function findPlaceVariableError(
  variablePath: string,
  place: FormulaPlace,
): string | undefined {
  if (place === 'effectChange' && OWNER_DC_VARIABLES.includes(variablePath)) {
    return formatOwnerDcOnlyError(variablePath);
  }

  const [root, skillKey, ...rest] = variablePath.split('.');

  // Итоги навыков пайплайн считает в самом конце: ни строка эффекта, ни Сл
  // их не знают (их знают только свои бонусы оружия)
  if (
    root !== SKILL_TOTAL_VARIABLE
    || skillKey === undefined
    || rest.length > 0
  ) {
    return undefined;
  }

  return isSkillType(skillKey)
    ? formatSkillNotReadyError(variablePath)
    : formatUnknownSkillError(variablePath);
}

/**
 * Ошибка формулы для своего места: синтаксис и переменные, которых там нет.
 * Окно эффекта показывает её сразу тем же текстом, каким её назвал бы расчёт,
 * — а не молчит до броска.
 *
 * @param formula - формула
 * @param place - где она считается
 * @returns текст ошибки либо `undefined`, если формула здесь посчитается
 */
export function findFormulaPlaceError(
  formula: string,
  place: FormulaPlace,
): string | undefined {
  const { error } = validateFormula(formula);

  if (error) {
    return error;
  }

  for (const variablePath of listFormulaVariables(formula) ?? []) {
    const placeError = findPlaceVariableError(variablePath, place);

    if (placeError) {
      return placeError;
    }
  }

  return undefined;
}

/**
 * @-переменные формулы — пути без `@` в порядке записи. Формулу сперва
 * разбирают целиком: у неверной переменных нет.
 *
 * @param formula - строка формулы
 * @returns пути переменных; формула с ошибкой — `undefined`
 */
export function listFormulaVariables(formula: string): string[] | undefined {
  const trimmed = formula.trim();

  if (trimmed.length === 0) {
    return undefined;
  }

  try {
    const tokens = tokenize(trimmed);

    parse(tokens);

    return tokens
      .filter((token) => token.type === 'variable')
      .map((token) => token.value);
  } catch {
    return undefined;
  }
}

// ── Подсказки для UI ──────────────────────────────────────────

// ── Читаемая запись для UI ────────────────────────────────────

/** Как функция формулы читается словами; `{0}`, `{1}` — её аргументы */
const READABLE_FUNCTION_TEMPLATES: Readonly<Record<string, string>> = {
  floor: '({0}, с округлением вниз)',
  ceil: '({0}, с округлением вверх)',
  min: 'меньшее из ({0}; {1})',
  max: 'большее из ({0}; {1})',
  abs: '|{0}|',
  even: '(1, если {0} чётное, иначе 0)',
  odd: '(1, если {0} нечётное, иначе 0)',
};

/** Знаки операторов в читаемой записи: минус и умножение — типографские */
const READABLE_OPERATORS: Readonly<Record<string, string>> = {
  '+': '+',
  '-': '−',
  '*': '×',
  '/': '/',
};

/** Начало подписи уровня, которую можно просклонять: «уровень в классе» */
const READABLE_LEVEL_PREFIX = 'уровень';

/** Формы слова «уровень» после порогов: «на 9 уровне», «на 9 и 16 уровнях» */
const READABLE_LEVEL_FORMS = { one: 'уровне', many: 'уровнях' } as const;

/** Прибавка за ступень внутри выражения: «(по 1 на 9 и 16 уровнях)» */
const STEPS_PER_STEP_LABEL = 'по 1';

/** Буква кости в читаемой записи — как в чате и на листе */
const READABLE_DIE_LETTER = 'к';

/**
 * Перечисление словами: «3, 5 и 7».
 *
 * @param items - элементы
 * @returns перечисление
 */
function joinReadableList(items: string[]): string {
  if (items.length < 2) {
    return items.join('');
  }

  return `${items.slice(0, -1).join(', ')} и ${items[items.length - 1]}`;
}

/**
 * Ступени словами: «+1к6 на 3, 5 и 7 уровнях в классе». Подпись уровня
 * склоняется — ступени почти всегда растут по уровню; любое другое значение
 * читается порогами через двоеточие.
 *
 * @param valueLabel - подпись значения, по которому считаются ступени
 * @param thresholds - пороги
 * @param increment - прибавка за ступень со знаком («+1», «по 1», «+1к6»)
 * @returns ступени словами
 */
function describeReadableSteps(
  valueLabel: string,
  thresholds: string[],
  increment: string,
): string {
  const list = joinReadableList(thresholds);

  if (valueLabel.startsWith(READABLE_LEVEL_PREFIX)) {
    const levelForm =
      thresholds.length > 1
        ? READABLE_LEVEL_FORMS.many
        : READABLE_LEVEL_FORMS.one;

    return `${increment} на ${list} ${levelForm}${valueLabel.slice(READABLE_LEVEL_PREFIX.length)}`;
  }

  return `${increment} за каждый порог «${valueLabel}»: ${list}`;
}

/**
 * Узел ступеней словами по его аргументам.
 *
 * @param node - вызов `steps(…)`
 * @param labelVariable - подпись переменной
 * @param increment - прибавка за ступень
 * @returns ступени словами
 */
function renderReadableStepsNode(
  node: AstNode,
  labelVariable: (token: string) => string,
  increment: string,
): string {
  const [value, ...thresholds] = (node.args ?? []).map((argument) =>
    renderReadableNode(argument, labelVariable),
  );

  return describeReadableSteps(value ?? '', thresholds, increment);
}

/**
 * «Число плюс ступени» — главный вид роста по уровню: `1 + steps(@classLevel,
 * 3, 5)`. Голые ступени — то же с нулём.
 *
 * @param node - узел
 * @returns основа и узел ступеней либо `undefined`, если вид другой
 */
function matchBaseWithSteps(
  node: AstNode,
): { base: number; steps: AstNode } | undefined {
  const isSteps = (candidate: AstNode | undefined): boolean =>
    candidate?.type === 'functionCall' && candidate.value === STEPS_FUNCTION;

  if (isSteps(node)) {
    return { base: 0, steps: node };
  }

  if (node.type !== 'binaryOp' || node.value !== '+') {
    return undefined;
  }

  if (node.left?.type === 'number' && node.right && isSteps(node.right)) {
    return { base: node.left.numericValue ?? 0, steps: node.right };
  }

  if (node.right?.type === 'number' && node.left && isSteps(node.left)) {
    return { base: node.right.numericValue ?? 0, steps: node.left };
  }

  return undefined;
}

/**
 * Узел AST словами. Скобки ставятся только там, где без них поменялся бы
 * смысл: исходные скобки парсер не хранит, а лишние мешают читать.
 *
 * @param node - узел
 * @param labelVariable - подпись переменной по токену (`@prof` → «бонус мастерства»)
 * @param parentPrecedence - приоритет оператора-родителя
 * @param isRightOperand - узел стоит справа от родителя (для `a − (b − c)`)
 * @returns читаемая запись узла
 */
function renderReadableNode(
  node: AstNode,
  labelVariable: (token: string) => string,
  parentPrecedence = 0,
  isRightOperand = false,
): string {
  switch (node.type) {
    case 'number':
      return String(node.numericValue ?? 0);
    case 'variable':
      return labelVariable(`@${node.value ?? ''}`);
    case 'unaryOp':
      return node.right
        ? `−${renderReadableNode(node.right, labelVariable, Number.POSITIVE_INFINITY)}`
        : '';
    case 'functionCall': {
      // У ступеней число порогов любое — шаблон с номерами аргументов не годится
      if (node.value === STEPS_FUNCTION) {
        return `(${renderReadableStepsNode(node, labelVariable, STEPS_PER_STEP_LABEL)})`;
      }

      const args = (node.args ?? []).map((argument) =>
        renderReadableNode(argument, labelVariable),
      );

      const template = READABLE_FUNCTION_TEMPLATES[node.value ?? ''];

      return template
        ? template.replace(
            /\{(\d)\}/g,
            (_match, index: string) => args[Number(index)] ?? '',
          )
        : `${node.value ?? ''}(${args.join('; ')})`;
    }
    case 'binaryOp':
    default: {
      const operator = node.value ?? '';
      const precedence = OPERATOR_PRECEDENCE[operator] ?? 0;

      const left = node.left
        ? renderReadableNode(node.left, labelVariable, precedence)
        : '';

      const right = node.right
        ? renderReadableNode(node.right, labelVariable, precedence, true)
        : '';

      const text = `${left} ${READABLE_OPERATORS[operator] ?? operator} ${right}`;

      const needsParens =
        precedence < parentPrecedence
        || (isRightOperand && precedence === parentPrecedence);

      return needsParens ? `(${text})` : text;
    }
  }
}

/**
 * Формула словами — для подписи под полем значения: `floor(@classLevel / 4)`
 * читается «(уровень в классе / 4, с округлением вниз)».
 *
 * Разбирает формулу тем же парсером, что и вычисление, поэтому подпись не
 * может разойтись с тем, как формула посчитается. Кости и токены урона парсер
 * не понимает — для них подписи нет.
 *
 * @param formula - строка формулы
 * @param labelVariable - подпись переменной по токену
 * @returns читаемая запись либо `null`, если формулу не разобрать
 */
export function renderReadableFormula(
  formula: string,
  labelVariable: (token: string) => string,
): string | null {
  const trimmed = formula.trim();

  if (trimmed.length === 0) {
    return null;
  }

  try {
    return renderReadableRoot(parse(tokenize(trimmed)), labelVariable);
  } catch {
    return null;
  }
}

/**
 * Корень формулы словами. «Число плюс ступени» на верхнем уровне читается
 * рядом правил: «2, +1 на 9 и 16 уровнях в классе» — так его и пишут в книге.
 *
 * @param node - корень AST
 * @param labelVariable - подпись переменной
 * @returns читаемая запись
 */
function renderReadableRoot(
  node: AstNode,
  labelVariable: (token: string) => string,
): string {
  const stepped = matchBaseWithSteps(node);

  if (!stepped) {
    return renderReadableNode(node, labelVariable);
  }

  if (stepped.base === 0) {
    return renderReadableStepsNode(
      stepped.steps,
      labelVariable,
      STEPS_PER_STEP_LABEL,
    );
  }

  return `${String(stepped.base)}, ${renderReadableStepsNode(stepped.steps, labelVariable, '+1')}`;
}

/**
 * Кость с выражением в числе или грани словами: `(1 + steps(@classLevel, 3,
 * 5))к6` читается «1к6, +1к6 на 3 и 5 уровнях в классе», `(@castLevel)к10` —
 * «(круг ячейки)к10».
 *
 * @param count - выражение числа костей (без внешних скобок можно)
 * @param faces - выражение грани
 * @param labelVariable - подпись переменной
 * @returns кость словами либо `null`, если выражение не разобрать
 */
export function renderReadableDice(
  count: string,
  faces: string,
  labelVariable: (token: string) => string,
): string | null {
  try {
    const countNode = parse(tokenize(count));
    const facesNode = parse(tokenize(faces));

    const facesText = renderReadableNode(facesNode, labelVariable);

    const die = `${READABLE_DIE_LETTER}${facesNode.type === 'number' ? facesText : `(${facesText})`}`;

    const stepped = matchBaseWithSteps(countNode);

    // Ступени числа костей читаются рядом, если грань постоянная
    if (stepped && facesNode.type === 'number') {
      const steps = renderReadableStepsNode(
        stepped.steps,
        labelVariable,
        `${stepped.base === 0 ? '' : '+'}1${die}`,
      );

      return stepped.base === 0
        ? steps
        : `${String(stepped.base)}${die}, ${steps}`;
    }

    const countText = renderReadableNode(countNode, labelVariable);

    return countNode.type === 'number'
      ? `${countText}${die}`
      : `(${countText})${die}`;
  } catch {
    return null;
  }
}
