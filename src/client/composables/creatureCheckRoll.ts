/**
 * Проверки и спасброски существа: чем открыть окно броска. Один сборщик на
 * лист существа и карточку у фишки — режим броска и бонусные кости у них
 * обязаны совпадать.
 */

import type {
  AbilityType,
  AttackRollMode,
  CreatureSkillEntry,
  DnDCreature,
  ResolvedActorStats,
} from '@vtt/shared/system/dnd.js';

import type { RollBonusEvaluator } from './rollBonusEvaluator';

import {
  ABILITY_CHECK_KEY,
  ABILITY_LABELS,
  formatAbilityCheckName,
  formatSavingThrowName,
  getSkillCheckBonusKeys,
  resolveAbilityCheckModifier,
  resolveAbilityCheckRollMode,
  resolveInitiativeRollMode,
  resolveSavingThrowRollMode,
} from '@vtt/shared/system/dnd.js';

import {
  ABILITY_CHECK_ROLL_LABELS,
  INITIATIVE_ROLL_LABELS,
  SAVING_THROW_ROLL_LABELS,
} from '../ui/actor/constants';
import { CREATURE_ABILITIES_LABELS } from '../ui/creature/constants';
import { buildRollBonusEvaluator } from './rollBonusEvaluator';

/** Чем открыть окно броска проверки */
export interface CreatureCheckRoll {
  modifier: number;
  title: string;
  rollLabel: string;
  rollButtonText: string;
  initialRollMode: AttackRollMode;
  /** Бонусные кости на момент броска; нет — проверке они не положены */
  evaluateBonusRollFormulas?: RollBonusEvaluator;
}

/** Кто бросает: существо читается заново в момент броска */
export interface CreatureCheckRoller {
  /** Существо сейчас: снятый после открытия окна эффект сработать не должен */
  getCreature: () => DnDCreature | undefined;
  /** Итоговые числа листа; не посчитаны — бросок идёт без флагов */
  stats: ResolvedActorStats | undefined;
}

/** Флаги существа, у которого итоговые числа ещё не посчитаны */
const NO_FLAGS: ReadonlySet<string> = new Set();

/**
 * Проверка характеристики.
 *
 * @param roller - кто бросает
 * @param ability - характеристика
 * @param modifier - модификатор характеристики
 * @returns свойства окна броска
 */
export function buildCreatureAbilityRoll(
  roller: CreatureCheckRoller,
  ability: AbilityType,
  modifier: number,
): CreatureCheckRoll {
  return {
    // Прибавка ко всем проверкам — только броску: лист показывает модификатор
    modifier: resolveAbilityCheckModifier(modifier, roller.stats),
    evaluateBonusRollFormulas: buildRollBonusEvaluator(
      roller.getCreature,
      ABILITY_CHECK_KEY,
    ),
    title: `${ABILITY_CHECK_ROLL_LABELS.titlePrefix}${ABILITY_LABELS[ability]}`,
    rollLabel: formatAbilityCheckName({ check: 'ability', ability }),
    rollButtonText: CREATURE_ABILITIES_LABELS.rollButton,
    initialRollMode: resolveAbilityCheckRollMode({
      flags: roller.stats?.activeFlags ?? NO_FLAGS,
      ability,
    }),
  };
}

/**
 * Проверка навыка.
 *
 * @param roller - кто бросает
 * @param skill - навык существа
 * @returns свойства окна броска
 */
export function buildCreatureSkillRoll(
  roller: CreatureCheckRoller,
  skill: CreatureSkillEntry,
): CreatureCheckRoll {
  return {
    modifier: skill.modifier,
    evaluateBonusRollFormulas: buildRollBonusEvaluator(
      roller.getCreature,
      getSkillCheckBonusKeys(skill.key),
    ),
    title: `${ABILITY_CHECK_ROLL_LABELS.titlePrefix}${skill.name}`,
    rollLabel: `${ABILITY_CHECK_ROLL_LABELS.rollPrefix}${skill.name}`,
    rollButtonText: ABILITY_CHECK_ROLL_LABELS.button,
    initialRollMode: resolveAbilityCheckRollMode({
      flags: roller.stats?.activeFlags ?? NO_FLAGS,
      ability: skill.ability,
      skill: skill.key,
    }),
  };
}

/**
 * Спасбросок по своей воле. Источник его неизвестен, поэтому преимущество
 * «против заклинаний» тут не применяется — как и на листе персонажа.
 *
 * @param roller - кто бросает
 * @param ability - характеристика спасброска
 * @param modifier - модификатор спасброска
 * @returns свойства окна броска
 */
export function buildCreatureSavingThrowRoll(
  roller: CreatureCheckRoller,
  ability: AbilityType,
  modifier: number,
): CreatureCheckRoll {
  return {
    modifier,
    evaluateBonusRollFormulas: buildRollBonusEvaluator(
      roller.getCreature,
      `save.${ability}`,
    ),
    title: `${SAVING_THROW_ROLL_LABELS.titlePrefix}${ABILITY_LABELS[ability]}`,
    rollLabel: formatSavingThrowName(ability),
    rollButtonText: SAVING_THROW_ROLL_LABELS.button,
    initialRollMode: resolveSavingThrowRollMode({
      flags: roller.stats?.activeFlags ?? NO_FLAGS,
      ability,
    }),
  };
}

/**
 * Бросок инициативы.
 *
 * @param stats - итоговые числа листа
 * @returns свойства окна броска
 */
export function buildCreatureInitiativeRoll(
  stats: ResolvedActorStats,
): CreatureCheckRoll {
  return {
    modifier: stats.initiative,
    title: INITIATIVE_ROLL_LABELS.title,
    rollLabel: INITIATIVE_ROLL_LABELS.rollLabel,
    rollButtonText: INITIATIVE_ROLL_LABELS.button,
    initialRollMode: resolveInitiativeRollMode(stats.activeFlags),
  };
}
