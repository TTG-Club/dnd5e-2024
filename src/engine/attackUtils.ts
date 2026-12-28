/**
 * Утилиты боевой механики D&D 5e.
 *
 * Содержит чистые функции для расчётов атаки:
 * определение критов, формирование лейблов, удвоение кубиков.
 *
 * Используется в dnd5eMacros.ts (хотбар) и DiceRollModal.vue (лист персонажа).
 */

import type {
  DiceRollData,
  DistanceUnit,
  RulesDistanceMeasure,
  SceneDistanceGrid,
} from '@vtt/shared';

import type {
  EffectFlagKey,
  EffectTargetKey,
  ResolvedActorStats,
} from './activeEffectTypes.js';
import type { AttackChatKind } from './attackChatBlocks.js';
import type { ConditionRef } from './conditionKeys.js';
import type { GrantedCover } from './cover.js';
import type {
  CreatureAction,
  CreatureActionRangeType,
} from './creatureTypes.js';
import type { DamageApplyResult } from './damageUtils.js';
import type { DnDGameItem, Spell, WeaponRangeType } from './dndEntities.js';
import type { EffectTriggerSaveMode } from './effectTriggerTypes.js';
import type { AbilityType, SkillType } from './types.js';

import { z } from 'zod';

import {
  convertDistance,
  convertNamedDistance,
  convertSceneDistanceToRules,
  convertWorldMeasureDistance,
} from '@vtt/shared';

import {
  buildSaveVsConditionFlag,
  CONCENTRATION_SAVE_KEY,
} from './activeEffectTypes.js';
import {
  buildAttackChatBlock,
  buildDamageChatBlock,
} from './attackChatBlocks.js';
import { SPELL_SAVE_DC_BASE } from './consts.js';
import { getCoverSaveBonus } from './cover.js';
import { getShortDamageTypeLabel } from './damageConstants.js';
import { formatDamageDefenseSuffix } from './damageUtils.js';
import { formatDiceFormula, isDeductionFormula } from './diceFormula.js';
import {
  getSkillAdvantageFlagKey,
  getSkillDisadvantageFlagKey,
} from './skills.js';

/** Досягаемость по умолчанию в футах (рукопашные атаки и заклинания касания) */
export const DEFAULT_REACH_FEET = 5;

/**
 * Дальность оружия или действия существа. «Рукопашная или дальнобойная»
 * (`meleeOrRanged`) без выбора вида считается рукопашной — так она работала
 * до выбора при броске; сам бросок идёт уже выбранным видом
 * (`withCreatureActionAttackKind`).
 */
export type AttackRangeType = WeaponRangeType | CreatureActionRangeType;

/**
 * Форма d20-проверки, достаточная для натуральной кости: первая группа костей —
 * базовая d20, за ней могут идти бонусные кости.
 */
const d20CheckRollSchema = z.object({
  dice: z
    .tuple([
      z.object({
        sides: z.literal(20),
        values: z.array(z.number()),
        dropped: z.array(z.number()),
      }),
    ])
    .rest(z.unknown()),
});

/**
 * Читает оставленную d20 из результата броска, не смешивая её с бонусными
 * костями. Принимает и чужие данные — ответ другого клиента проверяется схемой,
 * а не принимается на веру.
 *
 * @param rollData - результат d20-проверки, в том числе пришедший по сети
 * @returns натуральная кость либо undefined, если единственной оставленной d20 нет
 */
export function parseNaturalD20Roll(rollData: unknown): number | undefined {
  const parsed = d20CheckRollSchema.safeParse(rollData);

  if (!parsed.success) {
    return undefined;
  }

  const [baseDice] = parsed.data.dice;

  // `dropped` хранит индексы костей, отброшенных преимуществом или помехой
  const keptValues = baseDice.values.filter(
    (_value, index) => !baseDice.dropped.includes(index),
  );

  return keptValues.length === 1 ? keptValues[0] : undefined;
}

/**
 * Читает оставленную d20 собственного броска. Такой бросок собран формулой
 * системы, и отсутствие d20 в нём — ошибка кода, а не данных.
 *
 * @param rollData - результат стандартной d20-проверки
 * @returns натуральная кость, определяющая критический успех или промах
 */
export function getNaturalD20Roll(rollData: DiceRollData): number {
  const naturalRoll = parseNaturalD20Roll(rollData);

  if (naturalRoll === undefined) {
    throw new Error(
      'В результате проверки отсутствует единственная оставленная d20',
    );
  }

  return naturalRoll;
}

/**
 * Ключ бонусов атаки по дальности оружия или действия.
 *
 * @param rangeType - дальность оружия или действия
 * @returns `attack.ranged` для дальнобойного, иначе `attack.melee`
 */
export function getAttackBonusKey(
  rangeType: AttackRangeType | undefined,
): EffectTargetKey {
  return rangeType === 'ranged' ? 'attack.ranged' : 'attack.melee';
}

/**
 * Вид атаки для флагов по дальности оружия или действия.
 *
 * @param rangeType - дальность оружия или действия
 * @returns `ranged` для дальнобойного, иначе `melee`
 */
export function getAttackFlagCategory(
  rangeType: AttackRangeType | undefined,
): AttackFlagCategory {
  return rangeType === 'ranged' ? 'ranged' : 'melee';
}

/** Вид атаки по ключу прибавки к атаке */
const ATTACK_FLAG_CATEGORY_BY_KEY: Partial<
  Record<EffectTargetKey, AttackFlagCategory>
> = {
  'attack.melee': 'melee',
  'attack.ranged': 'ranged',
  'attack.spell': 'spell',
};

/**
 * Вид атаки, к броску которой относятся ключи прибавок.
 *
 * @param keys - ключи прибавок броска
 * @returns вид атаки либо `undefined`, если бросок не атака
 */
export function getAttackFlagCategoryOfKeys(
  keys: readonly EffectTargetKey[],
): AttackFlagCategory | undefined {
  return keys
    .map((key) => ATTACK_FLAG_CATEGORY_BY_KEY[key])
    .find((attackType) => attackType !== undefined);
}

/**
 * Сл спасброска от оружия: 8 + модификатор атаки этим оружием.
 *
 * @param attackModifier - модификатор атаки оружием
 * @returns сложность
 */
export function resolveWeaponSaveDc(attackModifier: number): number {
  return SPELL_SAVE_DC_BASE + attackModifier;
}

/**
 * Ключ бонусов урона по дальности оружия или действия.
 *
 * @param rangeType - дальность оружия или действия
 * @returns `damage.ranged` для дальнобойного, иначе `damage.melee`
 */
export function getDamageBonusKey(
  rangeType: AttackRangeType | undefined,
): EffectTargetKey {
  return rangeType === 'ranged' ? 'damage.ranged' : 'damage.melee';
}

/** Параметры для определения результата атаки */
interface AttackResolveParams {
  /** Итого броска (1к20 + модификатор) */
  total: number;
  /** Модификатор атаки (мод. характеристики + мастерство + бонус) */
  attackModifier: number;
  /** Натуральная оставленная кость d20, отдельно от бонусных костей. */
  naturalRoll: number;
  /**
   * Класс доспеха цели; `null` — цель не выбрана: попал ли бросок, решает
   * мастер по числу в чате
   */
  targetAc: number | null;
  /** Активные флаги цели (для иммунитета к критам и т.п.) */
  targetFlags?: ReadonlySet<string>;
  /** С какой натуральной кости крит (по умолчанию 20) */
  critThreshold?: number;
}

/** Результат определения атаки */
export interface AttackResult {
  /** Натуральное значение к20 (без модификатора) */
  naturalRoll: number;
  /** Критическое попадание (натуральная 20) */
  isCriticalHit: boolean;
  /** Критический промах (натуральная 1) */
  isCriticalMiss: boolean;
  /**
   * Попадание (крит или total >= AC, но не крит. промах). Без цели — любой
   * бросок, кроме критического промаха: урон катится, а засчитывает его мастер
   */
  isHit: boolean;
  /**
   * Цели нет, и исход броска неизвестен. Крит и критический промах известны
   * и без цели — их решает сама кость
   */
  isHitUnknown: boolean;
}

/**
 * Граней у к20 — кость атак, проверок и спасбросков. На ней же крит: ядру
 * система объявляет её кубиком с подсветкой максимума и единицы в чате.
 */
export const D20_SIDES = 20;

/** Натуральная 20: крит по правилам и всегда попадание */
const NATURAL_CRIT_ROLL = D20_SIDES;

/** Флаг «любое попадание по этому существу — критическое» */
export const FORCE_CRITICAL_FLAG = 'attacksAgainst.forceCritical';

/**
 * Определяет результат броска атаки D&D 5e.
 *
 * @param params - параметры броска
 * @returns результат определения попадания
 */
export function resolveAttackRoll(params: AttackResolveParams): AttackResult {
  const naturalRoll = params.naturalRoll;
  const isCriticalMiss = naturalRoll === 1;

  // Адамантиновая броня: критический удар становится обычным попаданием
  const hasCritImmunity =
    params.targetFlags?.has('defense.critImmunity') ?? false;

  // «Улучшенный крит» опускает порог, но единица по-прежнему промах
  const critThreshold = Math.min(
    NATURAL_CRIT_ROLL,
    params.critThreshold ?? NATURAL_CRIT_ROLL,
  );

  // «Попадание по этому существу — крит»: парализованный, без сознания. Критом
  // становится только атака, которая уже попала, — промах им не делается.
  // Иммунитет к критам сильнее — адамантиновая броня спасает и от него
  const forcesCritical = params.targetFlags?.has(FORCE_CRITICAL_FLAG) ?? false;

  // Без цели сравнивать не с чем: бросок считается попавшим, пока кость не
  // сказала обратного, — урон катится сразу, а засчитывает его мастер
  const hitsByTotal =
    params.targetAc === null || params.total >= params.targetAc;

  const isCriticalHit =
    (naturalRoll >= critThreshold || (forcesCritical && hitsByTotal))
    && !isCriticalMiss
    && !hasCritImmunity;

  const isHit =
    naturalRoll === NATURAL_CRIT_ROLL
    || (!isCriticalMiss && (isCriticalHit || hitsByTotal));

  const isHitUnknown =
    params.targetAc === null && !isCriticalHit && !isCriticalMiss;

  return { naturalRoll, isCriticalHit, isCriticalMiss, isHit, isHitUnknown };
}

/**
 * Попал ли бросок наверняка: без цели обычный бросок попаданием не считается —
 * обработчики попадания (эффекты «при попадании») ждут решения мастера.
 *
 * @param result - результат броска атаки
 * @returns `true`, если попадание известно
 */
export function isKnownAttackHit(result: AttackResult): boolean {
  return result.isHit && !result.isHitUnknown;
}

/**
 * Попадание для сообщения серверу о броске: без цели оно неизвестно.
 *
 * @param result - результат броска атаки
 * @returns попал ли бросок; `undefined` — исход решает мастер
 */
export function resolveAttackLanded(result: AttackResult): boolean | undefined {
  return result.isHitUnknown ? undefined : result.isHit;
}

/** Параметры для формирования лейбла атаки */
interface AttackLabelParams {
  /** Название оружия или контекст броска */
  weaponName: string;
  /**
   * Имя цели; нет — цель не выбрана. Подпись получают все, поэтому имя здесь
   * уже общее: у цели со скрытым именем — заглушка (`resolvePublicEntityName`)
   */
  targetName?: string;
  /** Результат определения попадания */
  result: AttackResult;
  /** Атака с помехой (дальняя дистанция) */
  isDisadvantage?: boolean;
}

/**
 * Формирует лейбл для броска атаки с результатом попадания.
 *
 * Пример: `Атака — Длинный меч → Гоблин | Попадание!`. Эмодзи в подписи нет:
 * это запасной текст карточки, а исход в ней называет плашка блока.
 *
 * @param params - параметры для лейбла
 * @returns текст лейбла
 */
export function buildAttackLabel(params: AttackLabelParams): string {
  let label = `Атака\u00A0—\u00A0${params.weaponName}`;

  if (params.targetName) {
    label += `\u00A0→\u00A0${params.targetName}`;
  }

  if (params.isDisadvantage) {
    label += '\u00A0|\u00A0Помеха\u00A0(дальняя\u00A0дистанция)';
  }

  if (params.result.isCriticalHit) {
    label += '\u00A0|\u00A0Крит!';
  } else if (params.result.isCriticalMiss) {
    label += '\u00A0|\u00A0Крит.\u00A0промах!';
  } else if (!params.result.isHitUnknown) {
    // Исход без цели решает мастер — тогда подпись его не называет
    label += params.result.isHit
      ? '\u00A0|\u00A0Попадание!'
      : '\u00A0|\u00A0Промах!';
  }

  return label;
}

/**
 * Формирует лейбл для броска урона с результатом применения.
 *
 * @param weaponName - название оружия
 * @param applyResult - результат применения урона к цели (может
 *   отсутствовать). Подпись получают все, поэтому `actorName` в нём — имя
 *   цели для общего текста: у цели со скрытым именем — заглушка
 *   (`resolvePublicEntityName`)
 * @param damageType - тип урона
 * @returns текст лейбла
 */
export function buildDamageLabel(
  weaponName: string,
  applyResult?: DamageApplyResult | null,
  damageType?: string,
): string {
  const typeLabel = damageType ? getShortDamageTypeLabel(damageType) : '';

  const typeSuffix = typeLabel ? ` (${typeLabel})` : '';

  let label = `Урон${typeSuffix}\u00A0—\u00A0${weaponName}`;

  if (applyResult) {
    const tempAbsorbed = applyResult.tempAbsorbed ?? 0;

    const totalDamage =
      applyResult.hpBefore - applyResult.hpAfter + tempAbsorbed;

    label += `\u00A0→\u00A0${applyResult.actorName}:\u00A0-${totalDamage}\u00A0HP`;

    if (tempAbsorbed > 0) {
      label += `\u00A0(врем.\u00A0-${tempAbsorbed})`;
    }

    label += formatDamageDefenseSuffix(applyResult.defenseOutcome);
  }

  return label;
}

/** Итог одного снаряда по цели — строка под целью в сводке заклинания */
export interface ProjectileOutcome {
  /** Номер снаряда в касте: сквозной по всем целям, как в бросках атаки */
  number: number;
  /** Выпавший урон снаряда до защит цели; `null` — снаряд промахнулся */
  damage: number | null;
  /**
   * Формула, которой брошен урон этого снаряда: у крита кости уже удвоены,
   * поэтому она у каждого снаряда своя, а не одна на каст
   */
  formula?: string;
  /** Критическое попадание (кости этого снаряда удвоены) */
  critical?: boolean;
}

/** Подписи строк снарядов в сводке заклинания */
const PROJECTILE_OUTCOME_LABELS = {
  projectile: 'Снаряд',
  miss: 'промах',
  critical: 'крит',
} as const;

/**
 * Отступ строки снаряда: чат сохраняет пробелы, и строки снарядов читаются
 * вложенными в строку своей цели.
 */
const PROJECTILE_LINE_PREFIX = '   • ';

/**
 * Строка одного снаряда под целью: «• Снаряд 2: 1к4 + 1 = 5»,
 * «• Снаряд 3: 2к10 = 12 (крит)», «• Снаряд 4: промах».
 *
 * Одна строка «(1к4+1)×3: -10 HP» не говорила, сколько нанёс каждый снаряд.
 * Значение — выпавшее ДО защит цели: при сопротивлении итог в HP у цели
 * меньше суммы снарядов, и это объясняет пометка защиты в строке цели.
 *
 * @param outcome - итог снаряда
 * @returns строка для сводки в чате
 */
export function formatProjectileOutcomeLine(
  outcome: ProjectileOutcome,
): string {
  const head = `${PROJECTILE_LINE_PREFIX}${PROJECTILE_OUTCOME_LABELS.projectile} ${outcome.number}`;

  if (outcome.damage === null) {
    return `${head}: ${PROJECTILE_OUTCOME_LABELS.miss}`;
  }

  const criticalSuffix = outcome.critical
    ? ` (${PROJECTILE_OUTCOME_LABELS.critical})`
    : '';

  // Формула рядом с итогом: сверить бросок, не листая кубики в чате
  const formulaPart = outcome.formula
    ? `${formatDiceFormula(outcome.formula)} = `
    : '';

  return `${head}: ${formulaPart}${outcome.damage}${criticalSuffix}`;
}

const DOUBLE_DICE_REGEX = /(\d+)(к|d)(\d+)/gi;

/**
 * Удваивает количество кубиков в формуле для критического удара.
 *
 * @param formula - исходная формула урона (напр. "2к6+3")
 * @returns формула с удвоенными кубиками (напр. "4к6+3")
 */
export function doubleDiceInFormula(formula: string): string {
  return formula.replace(
    DOUBLE_DICE_REGEX,
    (_match, count, separator, sides) => {
      return `${Number(count) * 2}${separator}${sides}`;
    },
  );
}

/**
 * Формула части урона при попадании: на крите кости удваиваются — кроме
 * лечения и вычета из урона («−1к8 к урону»). Одно правило на то, что окно
 * броска бросает, и на то, что оно показывает до броска: «2к8» кары по
 * критическому удару и показывается, и бросается как «4к8».
 *
 * @param formula - формула части
 * @param critical - попадание критическое
 * @param isHealing - часть лечит
 * @returns формула к броску
 */
export function resolveCriticalDamageFormula(
  formula: string,
  critical: boolean,
  isHealing = false,
): string {
  return critical && !isHealing && !isDeductionFormula(formula)
    ? doubleDiceInFormula(formula)
    : formula;
}

/**
 * Возвращает формулу к виду до крита: делит пополам число костей, которое
 * удвоил {@link doubleDiceInFormula}.
 *
 * @param formula - формула с удвоенными костями (напр. "4к6+3")
 * @returns формула без костей крита (напр. "2к6+3") либо `undefined`, если
 *   число каких-то костей нечётное: такую формулу крит не удваивал
 */
export function halveDiceInFormula(formula: string): string | undefined {
  let isHalvable = true;

  const halved = formula.replace(
    DOUBLE_DICE_REGEX,
    (_match, count, separator, sides) => {
      isHalvable &&= Number(count) % 2 === 0;

      return `${Number(count) / 2}${separator}${sides}`;
    },
  );

  return isHalvable ? halved : undefined;
}

/** Кости формулы, которые удваивает крит: сколько их и с каким знаком */
export interface CritDiceTerm {
  /** Число костей */
  count: number;
  /** Знак слагаемого: «2к6 − 1к4» вычитает вторую кость и на крите */
  sign: 1 | -1;
  /** Запись слагаемого как в формуле: «2к6» */
  body: string;
}

/**
 * Кости формулы в порядке записи — те же, что удваивает
 * {@link doubleDiceInFormula}.
 *
 * @param formula - формула урона
 * @returns кости со знаком их слагаемого
 */
export function listCritDiceTerms(formula: string): CritDiceTerm[] {
  return [...formula.matchAll(DOUBLE_DICE_REGEX)].map((match) => ({
    count: Number(match[1]),
    sign: formula.slice(0, match.index).trimEnd().endsWith('-') ? -1 : 1,
    body: match[0],
  }));
}

/**
 * Кости крита — формула из одних костей: по правилам 5e критическое
 * попадание бросает кости урона ещё раз, а модификаторы не повторяет.
 *
 * @param formula - формула урона без крита (напр. "2к6+3")
 * @returns формула костей крита (напр. "2к6") либо `undefined`, если костей
 *   в формуле нет
 */
export function buildCritDiceFormula(formula: string): string | undefined {
  const terms = listCritDiceTerms(formula);

  if (terms.length === 0) {
    return undefined;
  }

  return terms
    .map((term, index) => {
      if (index === 0) {
        return term.sign < 0 ? `-${term.body}` : term.body;
      }

      return term.sign < 0 ? ` - ${term.body}` : ` + ${term.body}`;
    })
    .join('');
}

/** Параметры для полного двухэтапного броска атаки */
export interface PerformAttackParams {
  /** Формула атаки (напр. "1к20+5") */
  attackFormula: string;
  /** Модификатор атаки */
  attackModifier: number;
  /** Класс доспеха цели; `null` — цель не выбрана, исход решает мастер */
  targetAc: number | null;
  /** Название оружия */
  weaponName: string;
  /** Имя цели; нет — цель не выбрана */
  targetName?: string;
  /**
   * Имя цели для текста, который получают все (подписи бросков): у цели со
   * скрытым именем — заглушка (`resolvePublicEntityName`). Не задано —
   * `targetName`. В блок карточки идёт настоящее имя вместе с
   * `targetActorId`: кому его показать, решает ядро
   */
  targetPublicName?: string;
  /** Атака с помехой */
  isDisadvantage?: boolean;
  /** Формула урона (если есть) */
  damageFormula?: string;
  /** ID актора цели (для применения урона) */
  targetActorId?: string | null;
  /** Активные флаги цели (для иммунитета к критам и т.п.) */
  targetFlags?: ReadonlySet<string>;
  /** Тип урона (если есть) */
  damageType?: string;
  /** С какой натуральной кости крит (по умолчанию 20) */
  critThreshold?: number;
  /** Вид атаки — от него значок в карточке чата; не задан — рукопашная */
  attackKind?: AttackChatKind;
  /** Свой значок карточки чата (кулак безоружного удара); нет — по виду атаки */
  attackIcon?: string;
  /** Укрытие цели: уже учтено в `targetAc`, здесь — для пометки в карточке */
  cover?: GrantedCover;
}

/** Результат двухэтапной атаки */
export interface PerformAttackResult {
  /** Данные броска атаки */
  attackRoll: DiceRollData;
  /** Данные броска урона (если попал и есть формула) */
  damageRoll?: DiceRollData;
  /** Результат определения попадания */
  attackResult: AttackResult;
}

/**
 * Попал ли бросок двухэтапной атаки.
 *
 * @param params - параметры атаки
 * @param attackRoll - бросок попадания
 * @returns исход попадания
 */
export function resolveTwoStageAttackResult(
  params: PerformAttackParams,
  attackRoll: DiceRollData,
): AttackResult {
  return resolveAttackRoll({
    total: attackRoll.total,
    naturalRoll: getNaturalD20Roll(attackRoll),
    attackModifier: params.attackModifier,
    targetAc: params.targetAc,
    targetFlags: params.targetFlags,
    critThreshold: params.critThreshold,
  });
}

/**
 * Какой урон бросить по исходу попадания.
 *
 * @param params - параметры атаки
 * @param attackResult - исход попадания
 * @returns формула, на крите с удвоенными костями; `undefined` — промах или
 *   урона у атаки нет
 */
function resolveHitDamageFormula(
  params: PerformAttackParams,
  attackResult: AttackResult,
): string | undefined {
  if (!attackResult.isHit || !params.damageFormula) {
    return undefined;
  }

  return attackResult.isCriticalHit
    ? doubleDiceInFormula(params.damageFormula)
    : params.damageFormula;
}

/**
 * Бросает кубики двухэтапной атаки, ничего не применяя: попадание, а если оно
 * удалось — урон. Кубики бросает сервер, и ответа надо ждать, а урон обязан
 * лечь в один тик с расходом эффектов; поэтому кости — заранее, а
 * {@link performTwoStageAttack} получает их через {@link createRollReplay}.
 *
 * @param params - параметры атаки
 * @param rollFn - бросок формулы
 * @returns броски по порядку: попадание, затем урон, если он был
 */
export async function rollTwoStageAttack(
  params: PerformAttackParams,
  rollFn: (formula: string) => Promise<DiceRollData>,
): Promise<DiceRollData[]> {
  const attackRoll = await rollFn(params.attackFormula);

  const damageFormula = resolveHitDamageFormula(
    params,
    resolveTwoStageAttackResult(params, attackRoll),
  );

  return damageFormula
    ? [attackRoll, await rollFn(damageFormula)]
    : [attackRoll];
}

/**
 * Бросок, который отдаёт уже выпавшее по порядку.
 *
 * @param rolls - готовые броски
 * @returns функция броска; лишний вызов — ошибка, а не выдуманные кости
 */
export function createRollReplay(
  rolls: readonly DiceRollData[],
): (formula: string) => DiceRollData {
  const remaining = [...rolls];

  return (formula) => {
    const roll = remaining.shift();

    if (!roll) {
      throw new Error(`Нет готового броска для формулы «${formula}»`);
    }

    return roll;
  };
}

/**
 * Выполняет двухэтапную атаку D&D 5e: бросок попадания → бросок урона.
 *
 * @param params - параметры атаки
 * @param rollFn - функция для парсинга и броска кубиков (parseAndRoll)
 * @param applyDamageFn - функция для применения урона к цели (опционально);
 *   третьим аргументом — крит: он нужен событиям урона цели
 * @returns результат атаки с данными обоих бросков
 */
export function performTwoStageAttack(
  params: PerformAttackParams,
  rollFn: (formula: string) => DiceRollData,
  applyDamageFn?: (
    damage: number,
    isHealing: boolean,
    critical: boolean,
  ) => DamageApplyResult | null,
): PerformAttackResult {
  const attackRoll = rollFn(params.attackFormula);
  const attackResult = resolveTwoStageAttackResult(params, attackRoll);

  attackRoll.label = buildAttackLabel({
    weaponName: params.weaponName,
    targetName: params.targetPublicName ?? params.targetName,
    result: attackResult,
    isDisadvantage: params.isDisadvantage,
  });

  attackRoll.block = buildAttackChatBlock({
    name: params.weaponName,
    targetName: params.targetName,
    targetEntityId: params.targetActorId,
    result: attackResult,
    attackKind: params.attackKind,
    ...(params.attackIcon ? { icon: params.attackIcon } : {}),
    isDisadvantage: params.isDisadvantage,
    cover: params.cover,
  });

  const output: PerformAttackResult = { attackRoll, attackResult };

  // Если попал и есть формула урона — бросок урона
  const damageFormula = resolveHitDamageFormula(params, attackResult);

  if (damageFormula) {
    const damageRoll = rollFn(damageFormula);

    let applyResult: DamageApplyResult | null = null;

    if (params.targetActorId && applyDamageFn) {
      applyResult = applyDamageFn(
        damageRoll.total,
        false,
        attackResult.isCriticalHit,
      );
    }

    damageRoll.label = buildDamageLabel(
      params.weaponName,
      // Подпись получают все: цель в ней названа общим именем
      applyResult && params.targetPublicName
        ? { ...applyResult, actorName: params.targetPublicName }
        : applyResult,
      params.damageType,
    );

    damageRoll.block = buildDamageChatBlock(
      applyResult,
      params.damageType,
      damageRoll.total,
    );

    output.damageRoll = damageRoll;
  }

  return output;
}

/** Режимы броска атаки */
export const ATTACK_ROLL_MODES = [
  'normal',
  'advantage',
  'disadvantage',
] as const;

/** Режим броска атаки */
export type AttackRollMode = (typeof ATTACK_ROLL_MODES)[number];

/** Категория атаки для подбора профильных флагов преимущества/помехи */
export type AttackFlagCategory = 'melee' | 'ranged' | 'spell';

/** Параметры расчёта режима броска атаки по флагам атакующего и цели */
export interface AttackRollModeParams {
  /** Активные флаги атакующего (`ResolvedActorStats.activeFlags`) */
  attackerFlags: ReadonlySet<string>;
  /** Категория атаки: профильные флаги `attack.<category>.advantage/disadvantage` */
  attackType: AttackFlagCategory;
  /** Активные флаги цели (для `attacksAgainst.advantage/disadvantage`) */
  targetFlags?: ReadonlySet<string>;
  /** Внешняя помеха (напр. стрельба за пределы нормальной дистанции) */
  forceDisadvantage?: boolean;
}

/**
 * Определяет итоговый режим броска атаки D&D 5e по флагам атакующего и цели.
 *
 * Учитывает общие флаги (`attack.advantage`/`attack.disadvantage`), профильные
 * по категории атаки (`attack.<melee|ranged|spell>.*`), флаги «атак по цели» —
 * общие (`attacksAgainst.*`) и профильные по категории
 * (`attacksAgainst.<melee|ranged|spell>.*`, ими описан Лежащий ничком: рукопашные
 * по нему с преимуществом, дальнобойные с помехой) — и внешнюю помеху
 * `forceDisadvantage` (дистанция). По правилу 5e преимущество и помеха взаимно
 * гасятся до «обычного» броска.
 *
 * Единая точка для всех путей атаки (оружие/заклинания актёра, действия и
 * заклинания существа), чтобы флаги атакующего читались одинаково везде.
 *
 * @param params - флаги атакующего/цели и контекст
 * @returns режим броска: обычный / преимущество / помеха
 */
export function resolveAttackRollMode(
  params: AttackRollModeParams,
): AttackRollMode {
  const { attackerFlags, attackType, targetFlags, forceDisadvantage } = params;

  const hasFlagOfKind = (kind: AttackRollModeKind): boolean => {
    const keys = listAttackRollModeFlags(kind, attackType);

    return (
      keys.attacker.some((flag) => attackerFlags.has(flag))
      || keys.target.some((flag) => targetFlags?.has(flag) ?? false)
    );
  };

  return combineRollMode(
    hasFlagOfKind('advantage'),
    forceDisadvantage === true || hasFlagOfKind('disadvantage'),
  );
}

/** Сторона режима броска: преимущество или помеха */
export type AttackRollModeKind = 'advantage' | 'disadvantage';

/** Флаги, дающие атаке преимущество или помеху, по сторонам боя */
export interface AttackRollModeFlags {
  /** Флаги атакующего: общий и профильный по виду атаки */
  attacker: string[];
  /** Флаги цели «атаки по носителю»: общий и профильный */
  target: string[];
}

/**
 * Какие флаги дают атаке этого вида преимущество или помеху. Один список на
 * расчёт режима и на объяснение, откуда режим взялся, — чтобы показанная
 * причина и сам бросок не разошлись.
 *
 * @param kind - преимущество или помеха
 * @param attackType - вид атаки
 * @returns флаги атакующего и цели
 */
export function listAttackRollModeFlags(
  kind: AttackRollModeKind,
  attackType: AttackFlagCategory,
): AttackRollModeFlags {
  return {
    attacker: [`attack.${kind}`, `attack.${attackType}.${kind}`],
    target: [`attacksAgainst.${kind}`, `attacksAgainst.${attackType}.${kind}`],
  };
}

/**
 * Режим броска по наличию преимущества и помехи: по правилу 5e они гасятся.
 *
 * @param hasAdvantage - есть преимущество
 * @param hasDisadvantage - есть помеха
 * @returns режим броска
 */
export function combineRollMode(
  hasAdvantage: boolean,
  hasDisadvantage: boolean,
): AttackRollMode {
  if (hasAdvantage === hasDisadvantage) {
    return 'normal';
  }

  return hasAdvantage ? 'advantage' : 'disadvantage';
}

/**
 * Определяет режим броска инициативы по активным флагам сущности.
 *
 * Инициатива — проверка Ловкости, поэтому преимущество/помеху ей дают три
 * группы флагов: свои (`initiative.*`), профильные по Ловкости
 * (`abilityCheck.*.dexterity`) и общие на все проверки (`abilityCheck.*`).
 * По правилу 5e преимущество и помеха взаимно гасятся.
 *
 * Единая точка для листа персонажа, листа существа и окна броска из трекера
 * инициативы — чтобы одни и те же флаги везде читались одинаково.
 *
 * @param flags - активные флаги сущности (`ResolvedActorStats.activeFlags`)
 * @returns режим броска: обычный / преимущество / помеха
 */
export function resolveInitiativeRollMode(
  flags: ReadonlySet<string>,
): AttackRollMode {
  const hasAdvantage =
    flags.has('initiative.advantage')
    || flags.has('abilityCheck.advantage.dexterity')
    || flags.has('abilityCheck.advantage');

  const hasDisadvantage =
    flags.has('initiative.disadvantage')
    || flags.has('abilityCheck.disadvantage.dexterity')
    || flags.has('abilityCheck.disadvantage');

  return combineRollMode(hasAdvantage, hasDisadvantage);
}

/** Параметры расчёта режима проверки характеристики или навыка */
export interface AbilityCheckRollModeParams {
  /** Активные флаги существа (`ResolvedActorStats.activeFlags`) */
  flags: ReadonlySet<string>;
  /**
   * Характеристика проверки. У навыка — та, от которой он считается на листе:
   * Атлетику перевели на Телосложение — и флаги читаются по Телосложению.
   */
  ability: AbilityType;
  /**
   * Навык проверки. Не задан — катится голая проверка характеристики, и
   * понавыковые флаги (помеха Скрытности от брони) её не касаются.
   */
  skill?: SkillType;
}

/** Флаг преимущества или помехи, задевающий проверку */
export interface AbilityCheckRollFlag {
  /** Ключ флага */
  flag: EffectFlagKey;
  /** Преимущество или помеха */
  kind: 'advantage' | 'disadvantage';
  /** Докуда он дотягивается: сам навык, характеристика или все проверки */
  reach: 'skill' | 'ability' | 'all';
}

/**
 * Все флаги, от которых проверка идёт с преимуществом или помехой: свои у
 * навыка, по характеристике и общие на все проверки.
 *
 * Один список и для броска, и для значка у навыка на листе: иначе новый флаг,
 * добавленный в одно место, развёл бы показанное и брошенное.
 *
 * @param ability - характеристика проверки
 * @param skill - навык проверки; нет — голая проверка характеристики
 * @returns флаги по порядку: навык, характеристика, все проверки
 */
export function listAbilityCheckRollFlags(
  ability: AbilityType,
  skill?: SkillType,
): AbilityCheckRollFlag[] {
  const skillFlags: AbilityCheckRollFlag[] = skill
    ? [
        {
          flag: getSkillAdvantageFlagKey(skill),
          kind: 'advantage',
          reach: 'skill',
        },
        {
          flag: getSkillDisadvantageFlagKey(skill),
          kind: 'disadvantage',
          reach: 'skill',
        },
      ]
    : [];

  return [
    ...skillFlags,
    {
      flag: `abilityCheck.advantage.${ability}`,
      kind: 'advantage',
      reach: 'ability',
    },
    {
      flag: `abilityCheck.disadvantage.${ability}`,
      kind: 'disadvantage',
      reach: 'ability',
    },
    { flag: 'abilityCheck.advantage', kind: 'advantage', reach: 'all' },
    { flag: 'abilityCheck.disadvantage', kind: 'disadvantage', reach: 'all' },
  ];
}

/**
 * Определяет режим проверки характеристики или навыка D&D 5e по активным
 * флагам существа.
 *
 * Учитывает общие флаги (`abilityCheck.advantage`/`abilityCheck.disadvantage`),
 * профильные по характеристике (`abilityCheck.*.<ability>`) и понавыковые
 * (`skill.<навык>.*` — преимущество Скрытности от эльфийских сапог, помеха от
 * брони). По правилу 5e преимущество и помеха взаимно гасятся.
 *
 * Единая точка для листа персонажа и листа существа, чтобы одни и те же флаги
 * везде читались одинаково.
 *
 * @param params - флаги, характеристика и навык проверки
 * @returns режим броска: обычный / преимущество / помеха
 */
export function resolveAbilityCheckRollMode(
  params: AbilityCheckRollModeParams,
): AttackRollMode {
  const { flags, ability, skill } = params;

  const activeKinds = new Set(
    listAbilityCheckRollFlags(ability, skill)
      .filter((entry) => flags.has(entry.flag))
      .map((entry) => entry.kind),
  );

  return combineRollMode(
    activeKinds.has('advantage'),
    activeKinds.has('disadvantage'),
  );
}

/**
 * Модификатор броска проверки характеристики: модификатор характеристики плюс
 * прибавка ко всем проверкам. Плитка листа прибавку не показывает — она
 * только в броске; у навыков она уже в числе навыка.
 *
 * @param abilityModifier - модификатор характеристики
 * @param stats - итоговые статы; нет — прибавки нет
 * @returns модификатор броска
 */
export function resolveAbilityCheckModifier(
  abilityModifier: number,
  stats: Pick<ResolvedActorStats, 'abilityCheckBonus'> | undefined,
): number {
  return abilityModifier + (stats?.abilityCheckBonus ?? 0);
}

/** Параметры расчёта режима спасброска по флагам существа */
export interface SavingThrowRollModeParams {
  /** Активные флаги существа (`ResolvedActorStats.activeFlags`) */
  flags: ReadonlySet<string>;
  /** Характеристика спасброска */
  ability: AbilityType;
  /**
   * Спасбросок вызван заклинанием или иным магическим эффектом.
   *
   * Отдельным признаком, а не флагом существа: «против магии» — свойство
   * броска, а не носителя. Мантия сопротивления заклинаниям даёт преимущество
   * только тут и молчит на спасброске от яда.
   */
  againstMagic?: boolean;
  /**
   * Спасбросок вызван именно заклинанием, а не любой магией: «Кольцо
   * отражения заклинаний» даёт преимущество только тут.
   */
  againstSpell?: boolean;
  /**
   * Состояние, которого спасбросок позволяет избежать или которое прекращает.
   *
   * Тоже свойство броска, а не носителя: дварфийская стойкость даёт
   * преимущество на спасбросок против отравления и молчит на спасброске от
   * страха.
   */
  againstCondition?: ConditionRef;
  /**
   * Спасбросок концентрации: «Боевой заклинатель» даёт преимущество только на
   * нём, а не на всех спасбросках Телосложения.
   */
  againstConcentration?: boolean;
  /**
   * Преимущество или помеха самого спасброска, а не бросающего: «повторяет
   * спасбросок с преимуществом, если урон нанёс заклинатель».
   */
  mode?: EffectTriggerSaveMode;
}

/**
 * Определяет режим спасброска D&D 5e по активным флагам существа.
 *
 * Учитывает общие флаги (`save.advantage`/`save.disadvantage`), профильные по
 * характеристике (`save.*.<ability>`), `save.*.vsMagic` — когда спасбросок
 * вызван магией, — и `save.*.vs<Состояние>`, когда спасбросок против состояния.
 * По правилу 5e преимущество и помеха взаимно гасятся.
 *
 * Единая точка для листа персонажа и для спасбросков, которые навязывает
 * заклинание, чтобы одни и те же флаги читались одинаково.
 *
 * @param params - флаги, характеристика и обстоятельства спасброска
 * @returns режим броска: обычный / преимущество / помеха
 */
export function resolveSavingThrowRollMode(
  params: SavingThrowRollModeParams,
): AttackRollMode {
  const {
    flags,
    ability,
    againstMagic,
    againstSpell,
    againstCondition,
    againstConcentration,
    mode,
  } = params;

  const hasAdvantage =
    mode === 'advantage'
    || flags.has('save.advantage')
    || flags.has(`save.advantage.${ability}`)
    || (againstMagic === true && flags.has('save.advantage.vsMagic'))
    || (againstSpell === true && flags.has('save.advantage.vsSpell'))
    || (againstConcentration === true
      && flags.has('save.advantage.vsConcentration'))
    || (againstCondition !== undefined
      && flags.has(buildSaveVsConditionFlag('advantage', againstCondition)));

  const hasDisadvantage =
    mode === 'disadvantage'
    || flags.has('save.disadvantage')
    || flags.has(`save.disadvantage.${ability}`)
    || (againstMagic === true && flags.has('save.disadvantage.vsMagic'))
    || (againstSpell === true && flags.has('save.disadvantage.vsSpell'))
    || (againstConcentration === true
      && flags.has('save.disadvantage.vsConcentration'))
    || (againstCondition !== undefined
      && flags.has(buildSaveVsConditionFlag('disadvantage', againstCondition)));

  return combineRollMode(hasAdvantage, hasDisadvantage);
}

/** Обстоятельства спасброска, от которых зависят его прибавки */
export interface SavingThrowBonusCircumstances extends Pick<
  SavingThrowRollModeParams,
  'againstConcentration'
> {
  /** Укрытие бросающего от источника: +2 или +5 к спасброску Ловкости */
  cover?: GrantedCover;
}

/**
 * Ключи кубиковых прибавок спасброска: своей характеристики и, у спасброска
 * концентрации, ещё и концентрации.
 *
 * @param ability - характеристика спасброска
 * @param circumstances - обстоятельства спасброска
 * @returns ключи прибавок
 */
export function listSavingThrowBonusKeys(
  ability: AbilityType,
  circumstances: SavingThrowBonusCircumstances = {},
): EffectTargetKey[] {
  const abilityKey: EffectTargetKey = `save.${ability}`;

  return circumstances.againstConcentration
    ? [abilityKey, CONCENTRATION_SAVE_KEY]
    : [abilityKey];
}

/**
 * Модификатор спасброска с прибавками обстоятельств: спасбросок концентрации
 * получает ещё и свою прибавку, спасбросок Ловкости из-за укрытия — прибавку
 * укрытия.
 *
 * @param stats - посчитанные статы бросающего
 * @param ability - характеристика спасброска
 * @param circumstances - обстоятельства спасброска
 * @returns модификатор
 */
export function resolveSavingThrowModifier(
  stats: Pick<ResolvedActorStats, 'saves' | 'concentrationSaveBonus'>,
  ability: AbilityType,
  circumstances: SavingThrowBonusCircumstances = {},
): number {
  const concentrationBonus = circumstances.againstConcentration
    ? stats.concentrationSaveBonus
    : 0;

  return (
    stats.saves[ability]
    + concentrationBonus
    + getCoverSaveBonus(ability, circumstances.cover)
  );
}

/** Кость к20 по режиму броска, без модификатора: атака, инициатива */
export const D20_DICE_BY_MODE: Readonly<Record<AttackRollMode, string>> = {
  normal: '1к20',
  advantage: '2к20kh1',
  disadvantage: '2к20kl1',
};

/**
 * Бросает к20 без роллера (сервер, авто-спасброски): с преимуществом —
 * большая из двух, с помехой — меньшая. Тот же бросок, что
 * {@link rollD20DataWithMode}, без данных для чата.
 *
 * @param rollMode - режим броска
 * @returns значение кости
 */
export function rollD20WithMode(rollMode: AttackRollMode): number {
  return rollD20DataWithMode(rollMode).value;
}

/**
 * Бросает к20 без роллера и отдаёт кости для чата: одна к20 либо две — с
 * преимуществом берётся большая, с помехой — меньшая. Формула и итог — без
 * модификатора: его дописывает тот, кто бросок показывает.
 *
 * @param rollMode - режим броска
 * @returns значение кости и данные броска
 */
export function rollD20DataWithMode(rollMode: AttackRollMode): {
  value: number;
  rollData: DiceRollData;
} {
  const count = rollMode === 'normal' ? 1 : 2;

  const values = Array.from(
    { length: count },
    (): number => Math.floor(Math.random() * D20_SIDES) + 1,
  );

  const value =
    rollMode === 'disadvantage' ? Math.min(...values) : Math.max(...values);

  const keptIndex = values.indexOf(value);

  return {
    value,
    rollData: {
      formula: D20_DICE_BY_MODE[rollMode],
      total: value,
      dice: [
        {
          count,
          sides: D20_SIDES,
          values,
          dropped: [...values.keys()].filter((index) => index !== keptIndex),
          critSuccesses: value === D20_SIDES ? [keptIndex] : [],
          critFailures: value === 1 ? [keptIndex] : [],
        },
      ],
      details: `[${values.join(', ')}] = ${value}`,
    },
  };
}

/**
 * Формирует формулу для броска атаки D&D 5e.
 *
 * - `normal`: `1к20+N`
 * - `advantage`: `2к20kh1+N` (бросить 2 к20, взять лучший)
 * - `disadvantage`: `2к20kl1+N` (бросить 2 к20, взять худший)
 *
 * @param attackModifier - суммарный модификатор атаки
 * @param rollMode - режим броска (обычный / преимущество / помеха)
 * @param bonusDiceFormulas - кубиковые бонусы, бросаемые отдельно от d20
 * @returns формула атаки
 */
export function buildAttackFormula(
  attackModifier: number,
  rollMode: AttackRollMode = 'normal',
  bonusDiceFormulas: readonly string[] = [],
): string {
  const sign = attackModifier >= 0 ? '+' : '-';

  const diceExpr = D20_DICE_BY_MODE[rollMode];

  const bonusSuffix = bonusDiceFormulas
    .map((formula) =>
      formula.startsWith('-') || formula.startsWith('+')
        ? formula
        : `+${formula}`,
    )
    .join('');

  return `${diceExpr}${sign}${Math.abs(attackModifier)}${bonusSuffix}`;
}

/** Единица, в которой записаны расстояния правил D&D: футы */
export const RULES_DISTANCE_UNIT: DistanceUnit = 'ft';

/** Крупная единица правил D&D: мили (дальность некоторых заклинаний) */
export const RULES_LARGE_DISTANCE_UNIT: DistanceUnit = 'mi';

/** Метры — мелкая единица метрической семьи */
export const METER_DISTANCE_UNIT: DistanceUnit = 'm';

/**
 * Километры — крупная единица метрической семьи и опорная единица для миль
 * правил на метрической сцене
 */
export const KILOMETER_DISTANCE_UNIT: DistanceUnit = 'km';

/** Метрические единицы сцены: метры и километры */
const METRIC_SCENE_UNITS: ReadonlySet<DistanceUnit> = new Set([
  METER_DISTANCE_UNIT,
  KILOMETER_DISTANCE_UNIT,
]);

/**
 * Единицы записи, между которыми число переводится игровым пересчётом ядра
 * (5 фт = 1,5 м), а не точным: футы правил и метры старых записей
 */
const GAME_CONVERTED_RECORD_UNITS: ReadonlySet<DistanceUnit> = new Set([
  RULES_DISTANCE_UNIT,
  METER_DISTANCE_UNIT,
]);

/** Множитель округления подписи расстояния сцены: до десятых */
const SCENE_DISTANCE_LABEL_ROUNDING_FACTOR = 10;

/**
 * Километров в миле правил по игровому пересчёту ядра (1 миля = 1,5 км) —
 * тем же, каким система мер мира показывает мили в километрах
 */
const GAME_KILOMETERS_PER_MILE = convertWorldMeasureDistance(
  1,
  RULES_LARGE_DISTANCE_UNIT,
  KILOMETER_DISTANCE_UNIT,
);

/**
 * Сторона клетки по правилам: 5 футов. Клетка правил для ядра
 * (`getRulesCellSize`), масштаб новой сцены и запасной масштаб там, где сцена
 * или ядро его не назвали (ауры, объём шаблона).
 */
export const RULES_FEET_PER_CELL = 5;

/** Мера расстояний правил D&D: футы при клетке в 5 футов */
export const RULES_DISTANCE: Readonly<RulesDistanceMeasure> = {
  unit: RULES_DISTANCE_UNIT,
  cellSize: RULES_FEET_PER_CELL,
};

/**
 * Сцена, в единицы которой пересчитываются расстояния правил: её сетка
 * (единица и масштаб) либо одна единица. С масштабом действует правило
 * совпадения клеток ядра (`matchRulesCellToScene`): на сцене 1,5 м на клетку
 * 5 футов — ровно клетка. Одна единица — пересчёт точный.
 */
export type SceneDistanceScale = DistanceUnit | SceneDistanceGrid;

/**
 * Размер клетки сцены, известной только по единице (`NaN`).
 *
 * Ядро при пересчёте расстояний правил в единицы сцены и обратно
 * (`convertRulesDistance`, `convertSceneDistanceToRules`) сначала пробует
 * правило совпадения клеток (`matchRulesCellToScene`). Оно работает только с
 * положительным конечным масштабом сцены: на `NaN` проверка «масштаб больше
 * нуля» не проходит, правило не действует, и ядро переводит число точным
 * пересчётом единиц (`convertDistance`): 5 футов = 1,524 м, а не ровно одна
 * клетка 1,5 м. Масштаб в точный пересчёт не входит, поэтому `NaN` в итог не
 * попадает.
 */
const UNKNOWN_SCENE_CELL = Number.NaN;

/**
 * Сетка сцены из меры сцены.
 *
 * @param scene - сетка либо единица сцены
 * @returns сетка сцены (с неизвестным размером клетки, если дана одна
 *   единица)
 */
export function toSceneDistanceGrid(
  scene: SceneDistanceScale,
): SceneDistanceGrid {
  return typeof scene === 'string'
    ? { units: scene, scale: UNKNOWN_SCENE_CELL }
    : scene;
}

/**
 * Единица сцены из меры сцены.
 *
 * @param scene - сетка либо единица сцены
 * @returns единица сцены
 */
export function resolveSceneScaleUnit(scene: SceneDistanceScale): DistanceUnit {
  return typeof scene === 'string' ? scene : scene.units;
}

/**
 * Допуск сравнения расстояний сцены: пересчёт идёт в дробных числах, и
 * «ровно на пределе» не должно выпадать за предел из-за последнего знака
 */
const SCENE_DISTANCE_EPSILON = 1e-6;

/**
 * Не дальше ли расстояние предела — с допуском на дробные хвосты пересчёта.
 *
 * @param distance - расстояние, единицы сцены
 * @param limit - предел, единицы сцены
 * @returns `true`, если расстояние в пределе
 */
export function isWithinSceneLimit(distance: number, limit: number): boolean {
  return (
    distance <= limit + SCENE_DISTANCE_EPSILON * Math.max(1, Math.abs(limit))
  );
}

/**
 * Предел дистанции из единиц записи в единицах сцены — одна мера для ударов
 * оружием, действий существ, заклинаний и футов эффектов (ауры, «рядом»,
 * толчки).
 *
 * Футы правил переводятся общим пересчётом ядра (`convertNamedDistance` с
 * мерой {@link RULES_DISTANCE}) — тем же, каким ядро переводит зрение, свет,
 * ауры и виды перемещения, поэтому пределы правил совпадают с тем, что
 * рисует сцена. На сцене 1,5 м на клетку действует правило совпадения клеток:
 * досягаемость 5 футов — ровно 1,5 м, дальность 20/60 футов — 4/12 клеток. На
 * сцене в футах пересчёта нет; на сцене 2 м на клетку пересчёт точный. Старая
 * запись в метрах сначала переводится в футы правил игровым пересчётом
 * ({@link convertRecordDistance}: 9 м — 30 фт), дальше — как футы.
 *
 * Мили правил на метрической сцене (метры, километры) переводятся игровым
 * пересчётом системы мер ядра — 1 миля = 1,5 км: в метрическом мире форма и
 * карточка показывают такую дальность в километрах по нему же, и «1 км» в
 * карточке (0,6667 мили) — 1000 м на сцене, а не 1073 м точного пересчёта.
 * На сцене в футах и милях пересчёт точный.
 *
 * @param value - предел в единицах записи
 * @param unit - единица записи
 * @param scene - сетка сцены (единица и масштаб) либо одна единица
 * @returns предел в единицах сцены
 */
export function toSceneRangeLimit(
  value: number,
  unit: DistanceUnit,
  scene: SceneDistanceScale,
): number {
  const sceneUnit = resolveSceneScaleUnit(scene);

  if (unit === RULES_LARGE_DISTANCE_UNIT && METRIC_SCENE_UNITS.has(sceneUnit)) {
    return convertDistance(
      value * GAME_KILOMETERS_PER_MILE,
      KILOMETER_DISTANCE_UNIT,
      sceneUnit,
    );
  }

  // Старая запись в метрах читается как футы правил игровым пересчётом:
  // ведёт себя так же, как она же, пересохранённая формой в футах, и
  // совпадает с показом в листе и карточке (9 м — 30 фт — 9 м)
  if (unit === METER_DISTANCE_UNIT) {
    return toSceneRangeLimit(
      convertRecordDistance(value, unit, RULES_DISTANCE_UNIT),
      RULES_DISTANCE_UNIT,
      scene,
    );
  }

  return convertNamedDistance(
    value,
    unit,
    RULES_DISTANCE,
    toSceneDistanceGrid(scene),
  );
}

/**
 * Число записи из одной единицы в другую: футы правил и метры старых записей
 * — игровым пересчётом ядра (5 фт = 1,5 м, 9 м = 30 фт), как их показывает
 * система мер мира; остальные единицы — точно.
 *
 * @param value - число в исходной единице
 * @param fromUnit - исходная единица
 * @param toUnit - целевая единица
 * @returns число в целевой единице
 */
export function convertRecordDistance(
  value: number,
  fromUnit: DistanceUnit,
  toUnit: DistanceUnit,
): number {
  return GAME_CONVERTED_RECORD_UNITS.has(fromUnit)
    && GAME_CONVERTED_RECORD_UNITS.has(toUnit)
    ? convertWorldMeasureDistance(value, fromUnit, toUnit)
    : convertDistance(value, fromUnit, toUnit);
}

/**
 * Досягаемость записи (оружия, действия существа) в её единице
 * (`distanceUnit`): своя `reach` либо досягаемость по умолчанию — 5 футов
 * правил, переведённые в единицу записи (у записи в метрах — 1,5 м, а не
 * 5 м).
 *
 * @param record - запись с досягаемостью и единицей
 * @param record.reach - досягаемость записи, её единица
 * @param record.distanceUnit - единица записи; нет — футы
 * @returns досягаемость в единице записи
 */
export function resolveRecordReach(record: {
  reach?: number;
  distanceUnit?: DistanceUnit;
}): number {
  return (
    record.reach
    ?? convertRecordDistance(
      DEFAULT_REACH_FEET,
      RULES_DISTANCE_UNIT,
      record.distanceUnit ?? RULES_DISTANCE_UNIT,
    )
  );
}

/**
 * Предел правил в футах (аура, «рядом», толчок) в единицах сцены — тем же
 * способом, что дальность оружия ({@link toSceneRangeLimit}).
 *
 * @param feet - предел, футы
 * @param scene - сетка либо единица сцены; нет — футы
 * @returns предел в единицах сцены
 */
export function toSceneFeetLimit(
  feet: number,
  scene: SceneDistanceScale = RULES_DISTANCE_UNIT,
): number {
  return toSceneRangeLimit(feet, RULES_DISTANCE_UNIT, scene);
}

/**
 * Расстояние сцены в футах правил — обратный пересчёт тем же правилом
 * совпадения клеток ({@link toSceneRangeLimit}): 2 клетки по 1,5 м — ровно
 * 10 футов.
 *
 * @param distance - расстояние, единицы сцены
 * @param scene - сетка либо единица сцены; нет — футы
 * @returns расстояние в футах
 */
export function toRulesFeet(
  distance: number,
  scene: SceneDistanceScale = RULES_DISTANCE_UNIT,
): number {
  return convertSceneDistanceToRules(
    distance,
    RULES_DISTANCE,
    toSceneDistanceGrid(scene),
  );
}

/**
 * Расстояние до цели, приведённое к целому числу футов правил и обратно в
 * единицы сцены: допуск в полфута. На сетке расстояние и так кратно клетке;
 * без сетки фишка, поставленная «почти вплотную» (5,4 фт), досягаема так же,
 * как стоящая вплотную. На сцене в футах — то же, что округление до целого
 * фута; на сцене 1,5 м на клетку соседняя фишка — ровно 1,5 м (5 футов).
 *
 * @param distance - расстояние, единицы сцены
 * @param scene - сетка либо единица сцены
 * @returns расстояние в единицах сцены
 */
export function snapSceneDistanceToRulesFoot(
  distance: number,
  scene: SceneDistanceScale,
): number {
  if (!Number.isFinite(distance)) {
    return distance;
  }

  return toSceneFeetLimit(Math.round(toRulesFeet(distance, scene)), scene);
}

/**
 * Расстояние сцены для подписи: до десятых (4,5 м), целые — без дроби.
 *
 * @param distance - расстояние, единицы сцены
 * @returns округлённое число
 */
export function roundSceneDistanceLabel(distance: number): number {
  return (
    Math.round(distance * SCENE_DISTANCE_LABEL_ROUNDING_FACTOR)
    / SCENE_DISTANCE_LABEL_ROUNDING_FACTOR
  );
}

/**
 * Сколько полных шагов в футах уложилось в пройденный путь на сцене: «за
 * каждые 10 футов пути», «1к6 за каждые 10 футов падения».
 *
 * Путь переводится в футы правил тем же пересчётом, что и пределы дистанции
 * ({@link toRulesFeet}): на сцене 1,5 м на клетку 10 клеток — ровно 50
 * футов, и шагов по 5 футов — 10. Допуск на дробные хвосты пересчёта не даёт
 * потерять шаг «ровно на границе».
 *
 * @param distance - пройденный путь, единицы сцены
 * @param stepFeet - шаг, футы
 * @param scene - сетка либо единица сцены; нет — футы
 * @returns число полных шагов; шаг не положительный — 0
 */
export function countSceneRangeSteps(
  distance: number,
  stepFeet: number,
  scene: SceneDistanceScale = RULES_DISTANCE_UNIT,
): number {
  if (!(stepFeet > 0) || !(distance > 0)) {
    return 0;
  }

  return Math.floor(
    toRulesFeet(distance, scene) / stepFeet + SCENE_DISTANCE_EPSILON,
  );
}

/**
 * Проверка дальности по пределам в единицах сцены — общая для оружия и
 * действий существ.
 *
 * @param source - дальность и досягаемость источника
 * @param unit - единица чисел источника
 * @param distance - расстояние до цели в единицах сцены
 * @param scene - сетка либо единица сцены
 * @returns разрешён ли удар и с помехой ли
 */
function checkAttackRangeOnScene(
  source: Pick<CreatureAction, 'rangeType' | 'range' | 'reach'>,
  unit: DistanceUnit,
  distance: number,
  scene: SceneDistanceScale,
): { allowed: boolean; disadvantage: boolean } {
  if (source.rangeType === 'ranged' && source.range) {
    const normalRange = toSceneRangeLimit(source.range.normal, unit, scene);

    const longRange = toSceneRangeLimit(
      source.range.long ?? source.range.normal,
      unit,
      scene,
    );

    if (!isWithinSceneLimit(distance, longRange)) {
      return { allowed: false, disadvantage: false };
    }

    return {
      allowed: true,
      disadvantage: !isWithinSceneLimit(distance, normalRange),
    };
  }

  // Ближний бой: досягаемость записи — в её единице, а досягаемость по
  // умолчанию — 5 футов правил, даже у записи в метрах
  const reach =
    source.reach === undefined
      ? toSceneFeetLimit(DEFAULT_REACH_FEET, scene)
      : toSceneRangeLimit(source.reach, unit, scene);

  return { allowed: isWithinSceneLimit(distance, reach), disadvantage: false };
}

/**
 * Проверяет, находится ли цель в пределах досягаемости оружия.
 *
 * Числа оружия заданы в `distanceUnit` (по умолчанию футы) и пересчитываются
 * в единицы сцены (`toSceneRangeLimit`), как у заклинаний.
 *
 * @param weapon - оружие для атаки
 * @param distance - расстояние до цели в единицах сцены
 * @param scene - сетка либо единица сцены (по умолчанию футы)
 * @returns объект с результатом проверки
 */
export function checkRange(
  weapon: DnDGameItem,
  distance: number,
  scene: SceneDistanceScale = RULES_DISTANCE_UNIT,
): { allowed: boolean; disadvantage: boolean } {
  return checkAttackRangeOnScene(
    weapon,
    weapon.distanceUnit ?? RULES_DISTANCE_UNIT,
    distance,
    scene,
  );
}

/**
 * Проверяет, находится ли цель в пределах досягаемости действия существа.
 *
 * Для атак логика та же, что у checkRange для оружия:
 * - `ranged`: проверяет normal/long дистанцию, помеха при превышении нормальной
 * - `melee`: проверяет reach (по умолчанию 5 футов)
 * - `meleeOrRanged` без выбранного вида: в досягаемости — как рукопашная,
 *   дальше — как дальнобойная (обычно вид выбран до проверки, и сюда приходит
 *   `melee` либо `ranged`)
 *
 * У действия без вида атаки (спасбросок или эффект — выгрузка ставит
 * `rangeType` только атакам) дистанция `range` — жёсткий предел: дальше
 * `long ?? normal` нельзя, а помехи нет, потому что нет броска атаки
 * («Ужасный облик» банши — 60 футов). Без `range` и без вида — досягаемость,
 * как у рукопашной.
 *
 * Числа действия заданы в `distanceUnit` (по умолчанию футы) и во всех ветках
 * пересчитываются в единицы сцены одним способом (`toSceneRangeLimit`).
 *
 * @param action - действие существа
 * @param distance - расстояние до цели в единицах сцены
 * @param scene - сетка либо единица сцены (по умолчанию футы)
 * @returns объект с результатом проверки
 */
export function checkCreatureActionRange(
  action: CreatureAction,
  distance: number,
  scene: SceneDistanceScale = RULES_DISTANCE_UNIT,
): { allowed: boolean; disadvantage: boolean } {
  const unit = action.distanceUnit ?? RULES_DISTANCE_UNIT;

  if (!action.rangeType && action.range) {
    const maxRange = toSceneRangeLimit(
      action.range.long ?? action.range.normal,
      unit,
      scene,
    );

    return {
      allowed: isWithinSceneLimit(distance, maxRange),
      disadvantage: false,
    };
  }

  if (action.rangeType === 'meleeOrRanged') {
    const meleeCheck = checkAttackRangeOnScene(
      { ...action, rangeType: 'melee' },
      unit,
      distance,
      scene,
    );

    return meleeCheck.allowed
      ? meleeCheck
      : checkAttackRangeOnScene(
          { ...action, rangeType: 'ranged' },
          unit,
          distance,
          scene,
        );
  }

  return checkAttackRangeOnScene(action, unit, distance, scene);
}

/**
 * Дальность точки, в которую действие существа ставит область («Шторм молний»
 * — до 500 футов). Ноль — дальность не записана, и область исходит от самого
 * существа: дыхание, эманация (`areaOriginatesFromCaster`).
 *
 * Броска попадания у области нет, а с ним и помехи за дальнюю дистанцию,
 * поэтому предел один, как у спасброска по цели (`checkCreatureActionRange`).
 * Вид атаки не спрашивается: форма пишет его и действию с областью, где он
 * ничего не значит.
 *
 * @param action - действие существа с областью
 * @returns дальность в единице записи
 */
export function resolveCreatureAreaRange(
  action: Pick<CreatureAction, 'range' | 'distanceUnit'>,
): Pick<Spell, 'range' | 'rangeUnit'> {
  return {
    range: action.range?.long ?? action.range?.normal ?? 0,
    rangeUnit: action.distanceUnit ?? RULES_DISTANCE_UNIT,
  };
}

/** Поля, по которым считают предел дистанции заклинания и области существа */
export type SpellRangeSource = Pick<
  Spell,
  'deliveryType' | 'range' | 'rangeUnit'
>;

/**
 * Возвращает предел дистанции каста заклинания в единицах сцены.
 *
 * В отличие от оружия, у заклинаний D&D 5e нет «длинной» дистанции
 * с помехой — только жёсткий предел:
 * - `melee` / `touch`: досягаемость 5 футов;
 * - `ranged` / `none` с дистанцией больше 0: дистанция заклинания, сконвертированная
 *   из `rangeUnit` заклинания в единицы сцены;
 * - `self` / `sight` или дистанция 0: без ограничений.
 *
 * @param spell - заклинание
 * @param scene - сетка либо единица сцены
 * @returns предел дистанции в единицах сцены (null — дистанция не ограничена)
 */
export function getSpellMaxRange(
  spell: SpellRangeSource,
  scene: SceneDistanceScale,
): number | null {
  if (spell.deliveryType === 'melee' || spell.deliveryType === 'touch') {
    return toSceneFeetLimit(DEFAULT_REACH_FEET, scene);
  }

  if (
    (spell.deliveryType === 'ranged' || spell.deliveryType === 'none')
    && spell.range > 0
  ) {
    return toSceneRangeLimit(spell.range, spell.rangeUnit, scene);
  }

  return null;
}

/**
 * Ставится ли линия или конус заклинания отдельно от заклинателя.
 *
 * «Молния» бьёт от самого заклинателя — её дистанция «на себя». У «Стены
 * огня» дистанция своя (120 футов): стена встаёт в любом месте в её пределах,
 * и начинать её от фишки заклинателя нельзя. Круг и прямоугольник сюда не
 * относятся: их и так ставят в точку.
 *
 * @param spell - заклинание
 * @returns `true`, если начало линии/конуса выбирают на карте
 */
export function isSpellAreaPlacedAtRange(
  spell: Pick<Spell, 'areaOfEffect' | 'deliveryType' | 'range'>,
): boolean {
  const shape = spell.areaOfEffect?.shape;

  return (
    (shape === 'ray' || shape === 'cone')
    && (spell.deliveryType === 'ranged' || spell.deliveryType === 'none')
    && spell.range > 0
  );
}

/**
 * Проверяет, находится ли цель в пределах дистанции заклинания.
 *
 * Предел дистанции считается по правилам `getSpellMaxRange`.
 *
 * @param spell - заклинание
 * @param distance - расстояние до цели в единицах сцены
 * @param scene - сетка либо единица сцены
 * @returns результат проверки и предел дистанции в единицах сцены
 *   (`maxRange: null` — дистанция не ограничена)
 */
export function checkSpellRange(
  spell: Spell,
  distance: number,
  scene: SceneDistanceScale,
): { allowed: boolean; maxRange: number | null } {
  const maxRange = getSpellMaxRange(spell, scene);

  return {
    allowed: maxRange === null || isWithinSceneLimit(distance, maxRange),
    maxRange,
  };
}
