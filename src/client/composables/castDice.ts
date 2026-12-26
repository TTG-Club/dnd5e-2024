/**
 * Кубики каста, которые бросает не само окно: залп снарядов и кости наложения
 * эффектов на заклинателе («срок 1к4 раунда»).
 *
 * Окно бросает их вместе со своими — до того, как потрачены ячейка, заряд и
 * ход. Сервер отказал — не потрачено ничего, окно остаётся открытым, а
 * выпавшее ждёт повтора. Одно правило на персонажа и существо.
 *
 * @module client/composables/castDice
 */

import type { Spell } from '@vtt/shared/system/dnd.js';

import type { PriceFormulaFiller } from '../ui/actor/diceRollTypes';
import type { CasterApplyRolls } from './applyTimeRolls';
import type {
  ProjectileVolley,
  ProjectileVolleyPlan,
} from './projectileVolley';
import type { FormulaRoller } from './serverRolls';

import { rollCasterApplyFormulas } from './applyTimeRolls';
import { rollProjectileVolley } from './projectileVolley';

/** Выпавшее до оплаты каста */
export interface CastDice {
  /** Залп снарядов; `null` — каст идёт без снарядов или целей не назначено */
  volley: ProjectileVolley | null;
  /** Кости наложения эффектов на заклинателе */
  casterRolls: CasterApplyRolls;
}

/** Кубики каста на момент нажатия «Бросить» */
export interface CastDicePlan {
  /** Цели залпа без повторов — событиям броска атаки; снарядов нет — пусто */
  targetIds: string[];
  /**
   * Бросает всё, ничего не применяя. Сумма костей цены к этому времени выпала —
   * её подставляет `fill`; нет — подставлять нечего.
   *
   * @throws RollRefusedError - сервер отказал: окно предложит повторить
   */
  roll: (roll: FormulaRoller, fill?: PriceFormulaFiller) => Promise<void>;
}

/**
 * Составляет план кубиков каста.
 *
 * @param readSpell - заклинание к моменту броска: с уже выпавшей суммой цены
 * @param volleyPlan - залп снарядов; `null` — его нет
 * @param onRolled - выпавшее: зовётся, когда брошено всё
 * @returns план для окна броска
 */
export function planCastDice(
  readSpell: () => Pick<Spell, 'activeEffects'>,
  volleyPlan: ProjectileVolleyPlan | null,
  onRolled: (dice: CastDice) => void,
): CastDicePlan {
  return {
    targetIds: [
      ...new Set(volleyPlan?.targets.map(({ entity }) => entity.id) ?? []),
    ],
    roll: async (roll, fill = (formula) => formula) => {
      // Строго по очереди: повтор узнаёт выпавшее по порядку бросков
      const volley = volleyPlan
        ? await rollProjectileVolley(
            {
              ...volleyPlan,
              damageFormula: fill(volleyPlan.damageFormula),
            },
            roll,
          )
        : null;

      onRolled({
        volley,
        casterRolls: await rollCasterApplyFormulas(readSpell(), roll),
      });
    },
  };
}
