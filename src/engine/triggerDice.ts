/**
 * Нужны ли срабатыванию кости: шанс, формулы действий, спасбросок, цена
 * Костями Хитов.
 *
 * Кости бросает сервер, поэтому срабатывание со случайностью клиент сам не
 * выполняет — отдаёт событием правил. Срабатывание без случайности идёт на
 * клиенте сразу: снятие «до следующей атаки» обязано опередить урон.
 */

import type { ActiveEffect } from './activeEffectTypes.js';
import type {
  EffectTrigger,
  EffectTriggerAction,
} from './effectTriggerTypes.js';

import { formulaHasDice } from './diceFormula.js';
import { usesPaidHitDiceRoll } from './effectPay.js';
import { triggerHasVariants } from './effectTriggerTypes.js';
import { hasDamageTypeChoiceToken } from './formulaTokens.js';

/** Кость, чью грань подставят позже: `1к@paid.hitDie` */
const DICE_WITH_TOKEN_SIDES_REGEX = /[\d)]\s*[кдd]\s*@/i;

/**
 * Есть ли кость в формуле, которой может и не быть.
 *
 * @param formula - формула
 * @returns `true`, если формула бросается
 */
function formulaRollsDice(formula: string | undefined): boolean {
  return (
    formula !== undefined
    && (formulaHasDice(formula) || DICE_WITH_TOKEN_SIDES_REGEX.test(formula))
  );
}

/**
 * Бросит ли кости копия эффекта при наложении: срок формулой и сохранённый
 * бросок (`stampApplyTimeFormulas`). Уже брошенное лежит в эффекте числом.
 *
 * @param effect - эффект, чью копию накладывают
 * @returns `true`, если наложение бросает кости
 */
function effectCopyRollsDice(effect: ActiveEffect): boolean {
  return (
    (typeof effect.duration.value !== 'number'
      && formulaRollsDice(effect.durationFormula))
    || (effect.savedRollValue === undefined
      && formulaRollsDice(effect.savedRoll))
  );
}

/**
 * Бросает ли кости само действие.
 *
 * @param action - действие срабатывания
 * @param effect - эффект, который его несёт
 * @returns `true`, если действию нужны кости
 */
function actionRollsDice(
  action: EffectTriggerAction,
  effect: ActiveEffect,
): boolean {
  switch (action.type) {
    case 'damage':
      // Тип урона «на выбор» без вопроса выпадает случайно
      return action.parts.some(
        (part) =>
          formulaRollsDice(part.formula)
          || hasDamageTypeChoiceToken(part.formula),
      );
    case 'applySelf':
      return effectCopyRollsDice(effect);
    case 'applyCondition':
    case 'applyTag':
      return formulaRollsDice(action.durationFormula);
    case 'reduceMaxHp':
    case 'tempHp':
    case 'restore':
      return formulaRollsDice(action.amount);
    case 'setHp':
      return formulaRollsDice(action.formula);
    case 'notify':
      return formulaRollsDice(action.roll);
    default:
      return false;
  }
}

/**
 * Зависит ли срабатывание от случая без учёта спасброска и цены: у него есть
 * шанс или кости в действиях.
 *
 * @param trigger - срабатывание
 * @param effect - эффект, который его несёт
 * @returns `true`, если выполнять его должен сервер
 */
export function triggerRollsDice(
  trigger: EffectTrigger,
  effect: ActiveEffect,
): boolean {
  return (
    trigger.chancePercent !== undefined
    || trigger.actions.some((action) => actionRollsDice(action, effect))
  );
}

/**
 * Понадобятся ли кости срабатыванию на самой сущности («при включении»,
 * «после отдыха»): к шансу и действиям добавляются спасбросок, цена, чей
 * бросок Костей Хитов кто-то читает, и то же у каждого варианта на выбор.
 *
 * @param trigger - срабатывание
 * @param effect - эффект, который его несёт
 * @returns `true`, если срабатывание отдают серверу
 */
export function selfTriggerRollsDice(
  trigger: EffectTrigger,
  effect: ActiveEffect,
): boolean {
  const variantRolls =
    triggerHasVariants(trigger)
    && (trigger.variants ?? []).some(
      (variant) =>
        variant.save !== undefined
        || (variant.pay !== undefined && usesPaidHitDiceRoll(variant))
        || variant.actions.some((action) => actionRollsDice(action, effect)),
    );

  return (
    variantRolls
    || trigger.save !== undefined
    || (trigger.pay !== undefined && usesPaidHitDiceRoll(trigger))
    || triggerRollsDice(trigger, effect)
  );
}
