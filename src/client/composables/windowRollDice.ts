/**
 * Кубики окна броска: всё, что окно бросает на сервере до применения.
 *
 * Попадание, урон и случайные типы урона выпадают раньше, чем что-либо
 * потрачено или показано: сервер отказал — окно остаётся открытым, и терять
 * нечего. Применяет выпавшее само окно, одним синхронным шагом.
 *
 * @module client/composables/windowRollDice
 */

import type { DiceRollData } from '@vtt/shared';

import type {
  PriceFormulaFiller,
  RolledWindowPart,
  WindowDice,
  WindowRollSnapshot,
} from '../ui/actor/diceRollTypes';
import type { RolledDamageTypes } from './damageTypeChoice';
import type { FormulaRoller } from './serverRolls';
import type { SpellDamagePartInput } from './spellResolutionShared';

import {
  createRollReplay,
  raiseDiceToMinimum,
  rerollLowDice,
  resolveCriticalDamageFormula,
  resolveTwoStageAttackResult,
  rollTwoStageAttack,
  settleDamageTypeChoices,
  toRollerFormula,
} from '@vtt/shared/system/dnd.js';

import { SINGLE_DIE_PREFIX } from '../ui/actor/constants';
import { rollDamageTypeChoices } from './damageTypeChoice';
import { pickServerRollIds } from './serverRolls';
import { buildDiceNote } from './spellResolutionShared';

/** Кубики окна без типов урона: типы бросаются рядом */
type MainDice = Pick<WindowDice, 'attack' | 'simple' | 'parts'>;

/**
 * Грани костей, выпавших не выше порога: их перебрасывают один раз.
 *
 * @param rollData - бросок части
 * @param rerollAtMost - порог; нет — перебрасывать нечего
 * @returns грани по порядку
 */
function listLowDieSides(
  rollData: DiceRollData,
  rerollAtMost: number | undefined,
): number[] {
  const lowDieSides: number[] = [];

  // Проход только узнаёт кости: итог с нулями никуда не идёт
  rerollLowDice(rollData.total, rollData.dice, rerollAtMost, (sides) => {
    lowDieSides.push(sides);

    return 0;
  });

  return lowDieSides;
}

/**
 * Собирает брошенную часть: переброс низких костей («Драчун в таверне») и
 * подъём до наименьшего значения («1 или 2 считайте за 3»). Роллер таких
 * правил не знает — кости меняются после броска.
 *
 * @param part - часть с решённым типом
 * @param formula - брошенная формула
 * @param isCrit - кости удвоены критом
 * @param rollData - бросок
 * @param rerolls - перебросы низких костей
 * @returns брошенная часть
 */
function buildRolledPart(
  part: SpellDamagePartInput,
  formula: string,
  isCrit: boolean,
  rollData: DiceRollData,
  rerolls: readonly DiceRollData[],
): RolledWindowPart {
  const replay = createRollReplay(rerolls);

  const rerolled = rerollLowDice(
    rollData.total,
    rollData.dice,
    part.rerollAtMost,
    (sides) => replay(`${SINGLE_DIE_PREFIX}${sides}`).total,
  );

  const dice = raiseDiceToMinimum(
    rerolled.amount,
    rerolled.values,
    part.minDie,
  );

  return {
    rollData,
    part: {
      amount: dice.amount,
      formula,
      values: dice.values,
      type: part.type,
      types: part.types,
      isHealing: part.isHealing,
      healTemp: part.healTemp,
      target: part.target,
      requiresDamage: part.requiresDamage,
      targetGate: part.targetGate,
      targetTypeGate: part.targetTypeGate,
      targetStatusGate: part.targetStatusGate,
      critical: isCrit,
      ...(part.label ? { label: part.label } : {}),
      ...(part.sneakAttack ? { sneakAttack: true as const } : {}),
      ...(part.targetEffects ? { targetEffects: part.targetEffects } : {}),
      ...(part.attackSave ? { attackSave: part.attackSave } : {}),
      ...(part.minDie ? { minDie: part.minDie } : {}),
      // Что поменялось после броска — видно в записи броска в чате
      ...buildDiceNote([...rerolled.adjustments, ...dice.adjustments]),
      ...pickServerRollIds([rollData, ...rerolls]),
    },
  };
}

/**
 * Бросает части урона: все разом, затем перебросы низких костей.
 *
 * @param parts - части урона и лечения
 * @param isCrit - крит: кости урон-частей удваиваются
 * @param roll - бросок формулы
 * @param types - типы урона, решённые окном и броском
 * @returns брошенные части по порядку
 */
export async function rollWindowParts(
  parts: readonly SpellDamagePartInput[],
  isCrit: boolean,
  roll: FormulaRoller,
  types: Promise<ReadonlyMap<string, string>>,
): Promise<RolledWindowPart[]> {
  const formulas = parts.map((part) =>
    resolveCriticalDamageFormula(part.formula, isCrit, part.isHealing),
  );

  // Вычет («−1к8 к урону») роллер читает только с нулём впереди
  const rolls = await Promise.all(
    formulas.map((formula) => roll(toRollerFormula(formula))),
  );

  const rerolls = await Promise.all(
    parts.map((part, index) =>
      Promise.all(
        listLowDieSides(rolls[index], part.rerollAtMost).map((sides) =>
          roll(`${SINGLE_DIE_PREFIX}${sides}`),
        ),
      ),
    ),
  );

  return settleDamageTypeChoices(parts, await types).map((part, index) =>
    buildRolledPart(
      part,
      formulas[index],
      isCrit,
      rolls[index],
      rerolls[index],
    ),
  );
}

/**
 * Бросает попадание, урон или проверку — что просит окно.
 *
 * @param snapshot - окно в момент нажатия
 * @param roll - бросок формулы
 * @param types - решённые типы урона
 * @returns выпавшие кубики
 */
async function rollMainDice(
  snapshot: WindowRollSnapshot,
  roll: FormulaRoller,
  types: Promise<ReadonlyMap<string, string>>,
): Promise<MainDice> {
  const { attack, formula, parts } = snapshot;

  if (attack) {
    const rolls = await rollTwoStageAttack(attack, roll);

    const { isHit, isCriticalHit } = resolveTwoStageAttackResult(
      attack,
      rolls[0],
    );

    return {
      attack: { params: attack, rolls },
      parts: isHit
        ? await rollWindowParts(parts, isCriticalHit, roll, types)
        : [],
    };
  }

  if (parts.length > 0) {
    return {
      parts: await rollWindowParts(parts, snapshot.criticalParts, roll, types),
    };
  }

  return formula === undefined
    ? { parts: [] }
    : { simple: { formula, rollData: await roll(formula) }, parts: [] };
}

/**
 * Снимок, в чьи формулы подставлена сумма костей цены. Крит удваивает кости
 * позже — уже в готовых формулах.
 *
 * @param snapshot - окно в момент нажатия
 * @param fill - подстановка суммы
 * @returns снимок с готовыми формулами
 */
function fillPriceFormulas(
  snapshot: WindowRollSnapshot,
  fill: PriceFormulaFiller,
): WindowRollSnapshot {
  const { attack, formula, parts } = snapshot;

  return {
    ...snapshot,
    parts: parts.map((part) => ({ ...part, formula: fill(part.formula) })),
    ...(formula === undefined ? {} : { formula: fill(formula) }),
    ...(attack
      ? {
          attack: {
            ...attack,
            ...(attack.damageFormula === undefined
              ? {}
              : { damageFormula: fill(attack.damageFormula) }),
          },
        }
      : {}),
  };
}

/**
 * Бросает все кубики окна, ничего не применяя.
 *
 * @param pressed - окно в момент нажатия
 * @param roll - бросок формулы: после отказа отдаёт уже выпавшее
 * @returns выпавшие кубики
 */
export async function rollWindowDice(
  pressed: WindowRollSnapshot,
  roll: FormulaRoller,
): Promise<WindowDice> {
  // Кости цены — первыми и мимо памяти окна: их помнит сама цена, в том числе
  // после закрытия окна
  const fill = pressed.price ? await pressed.price.roll() : undefined;
  const snapshot = fill ? fillPriceFormulas(pressed, fill) : pressed;

  const typesRoll: Promise<RolledDamageTypes> = rollDamageTypeChoices(
    snapshot.randomTypes,
    roll,
  );

  const settledTypes = typesRoll.then(
    ({ picks }) => new Map([...picks, ...snapshot.chosenTypes]),
  );

  const [types, dice] = await Promise.all([
    typesRoll,
    rollMainDice(snapshot, roll, settledTypes),
    settledTypes,
  ]);

  // Кости каста — последними: повтор узнаёт выпавшее по порядку бросков
  await snapshot.castDice?.roll(roll, fill);

  return { ...dice, types };
}
