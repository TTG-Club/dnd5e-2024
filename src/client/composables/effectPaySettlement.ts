/**
 * Списание цены ресурсом: разбор по свежему листу, кости цены, запись
 * платящего и строка в чат. Общее у оплаты сразу (`effectPayChoice.ts`) и у
 * цены, отложенной до броска окна (`deferredPay.ts`).
 *
 * @module client/composables/effectPaySettlement
 */

import type {
  DiceFormulaTerm,
  DnDSceneEntity,
  EffectPay,
  PayContext,
  PayOption,
  PayPlan,
  PaySettlement,
} from '@vtt/shared/system/dnd.js';

import type { ServerDiceGroups } from './serverDice';

import {
  listPayHitDiceRolls,
  planEffectPay,
  resolvePublicEntityName,
  settleEffectPay,
  withSheetResources,
} from '@vtt/shared/system/dnd.js';

import { EFFECT_PAY_PROMPT_LABELS } from '../ui/effect/payLabels';
import { refuseAction } from './actionRefusal';
import { sendTriggerUsageSpend } from './entityCombatWrite';
import { changeEntitySheet } from './entitySheetWrite';
import { sendRollText } from './rollChatText';
import { rollDiceGroupsOnServer } from './serverDice';
import { rollUnpaidHitDice } from './unpaidHitDice';
import { useWorldEntities } from './useWorldEntities';

/** Что и чем оплачивают */
export interface EffectPayRequest {
  /** Кто платит — актуальная запись мира */
  payer: DnDSceneEntity;
  /** Цена */
  pay: EffectPay;
  /** За что платят: заклинание, умение, предмет — для плашки и чата */
  sourceName: string;
  /** Круг каста, предмет-источник и нужен ли бросок костей */
  context?: PayContext;
  /**
   * Запись платящего после оплаты. Нет — обычным сохранением сущности мира;
   * лист передаёт свою запись, чтобы его сохранение не затёрло оплату, а
   * применение — чтобы тем же сохранением ушёл и прежний расход источника.
   */
  commit?: (paidPayer: DnDSceneEntity) => void;
  /** Продолжение само решит, когда платить: получит `DeferredPay` */
  canDefer?: boolean;
  /**
   * Можно ли ещё платить — после костей цены, прямо перед списанием: пока
   * сервер бросал, игру могли поставить на паузу. Причину отказа говорит сам
   */
  canSettle?: () => boolean;
  /** Чем источник отличается от других с тем же названием */
  sourceId?: string;
}

/**
 * Предупреждает, что цена не по карману.
 *
 * @param sourceName - за что платят
 * @param shortfall - чего не хватает
 */
export function warnPayShortfall(sourceName: string, shortfall: string): void {
  // Цена каста списывается броском окна — причина видна и в нём
  refuseAction(
    `${EFFECT_PAY_PROMPT_LABELS.shortfallTitle}: ${sourceName}`,
    shortfall,
  );
}

/**
 * Цена без брошенных костей: их нет или они ещё не выпали, и сумма не важна —
 * считается только то, что списывают
 */
export const NO_PAID_HIT_DICE: ServerDiceGroups = {
  values: [],
  createRandom: () => () => 0,
};

/**
 * Ключ костей цены: кто платит, за что, чем и какими костями.
 *
 * @param request - что и чем оплачивают
 * @param optionIds - выбранные варианты
 * @param hitDice - кости
 * @returns ключ
 */
export function payHitDiceKey(
  request: EffectPayRequest,
  optionIds: ReadonlySet<string>,
  hitDice: readonly DiceFormulaTerm[],
): string {
  return JSON.stringify([
    request.payer.id,
    request.sourceId ?? request.sourceName,
    [...optionIds].sort(),
    hitDice,
  ]);
}

/**
 * Бросает Кости Хитов цены на сервере. Уже выпавшие и не оплаченные не
 * перебрасываются (`unpaidHitDice.ts`).
 *
 * @param key - ключ костей
 * @param request - что и чем оплачивают
 * @param hitDice - кости
 * @returns выпавшее
 * @throws RollRefusedError - сервер отказал: запоминать нечего
 */
export function rollPayHitDice(
  key: string,
  request: EffectPayRequest,
  hitDice: readonly DiceFormulaTerm[],
): Promise<ServerDiceGroups> {
  return rollUnpaidHitDice(key, hitDice, () =>
    rollDiceGroupsOnServer(hitDice, request.sourceName),
  );
}

/**
 * Те же ли это кости: черта или запас могли смениться.
 *
 * @param before - кости при выборе цены
 * @param now - кости по свежему листу
 * @returns `true`, если бросать надо то же самое
 */
export function isSameHitDice(
  before: readonly DiceFormulaTerm[],
  now: readonly DiceFormulaTerm[],
): boolean {
  return JSON.stringify(before) === JSON.stringify(now);
}

/** Разбор цены по свежему листу платящего */
export interface LivePay {
  payer: DnDSceneEntity;
  plan: PayPlan;
  /** Выбранные варианты — по одному на платёж */
  picks: PayOption[];
  /** Кости Хитов, которые надо бросить */
  hitDice: DiceFormulaTerm[];
}

/**
 * Разбирает цену заново по актуальному листу: пока человек выбирал, а сервер
 * бросал, ресурс могли потратить.
 *
 * @param request - что и чем оплачивают
 * @param optionIds - выбранные варианты
 * @returns разбор; платить уже нечем — `null`, предупреждение показано
 */
export function resolveLivePay(
  request: EffectPayRequest,
  optionIds: ReadonlySet<string>,
): LivePay | null {
  const payer =
    useWorldEntities().findCurrentDndEntity(request.payer.id) ?? request.payer;

  const plan = planEffectPay(payer, request.pay, request.context);

  const picks = plan.prices.flatMap((entry) =>
    entry.options.filter((option) => optionIds.has(option.id)).slice(0, 1),
  );

  if (plan.shortfall !== null || picks.length < plan.prices.length) {
    warnPayShortfall(
      request.sourceName,
      plan.shortfall ?? EFFECT_PAY_PROMPT_LABELS.shortfallTitle,
    );

    return null;
  }

  return {
    payer,
    plan,
    picks,
    hitDice: listPayHitDiceRolls(payer, plan, picks, request.context),
  };
}

/**
 * Итог оплаты по разобранной цене.
 *
 * @param request - что и чем оплачивают
 * @param live - разбор цены
 * @param dice - кости цены: выпавшие либо {@link NO_PAID_HIT_DICE}
 * @returns платящий после списания, потраченное и строки чата
 */
export function settleLivePay(
  request: EffectPayRequest,
  live: LivePay,
  dice: ServerDiceGroups,
): PaySettlement {
  return settleEffectPay(
    live.payer,
    live.plan,
    live.picks,
    request.context,
    dice.createRandom(),
  );
}

/**
 * Сохраняет платящего после оплаты и пишет в чат, что потрачено.
 *
 * Ресурсы листа несёт запись листа (своя у вызывающего или общая), отметку
 * оплаты в журнале срабатываний (бесплатная кость) — боевой снимок, и шлёт
 * его только это место: разницей «платящий до оплаты → после». Дальше по
 * действию платящий идёт уже с отметкой, и следующая разница её не повторит.
 *
 * @param request - что и чем оплачивают
 * @param settlement - итог оплаты
 * @param dice - кости цены: их отметки несёт строка чата
 */
export function commitPaySettlement(
  request: EffectPayRequest,
  settlement: PaySettlement,
  dice: ServerDiceGroups,
): void {
  if (request.commit) {
    request.commit(settlement.entity);
  } else {
    // Оплата прошла через вопросы человеку: ресурсы переносятся на свежую
    // сущность, хиты и эффекты остаются её
    changeEntitySheet(request.payer.id, (current) =>
      withSheetResources(current, settlement.entity),
    );
  }

  sendTriggerUsageSpend(request.payer, settlement.entity);

  if (settlement.notes.length > 0) {
    // Скрытый каст не выдаёт себя строкой о цене: видимость — нынешнего броска
    sendRollText(
      `${resolvePublicEntityName(request.payer)}${EFFECT_PAY_PROMPT_LABELS.chatMiddle}${request.sourceName}${EFFECT_PAY_PROMPT_LABELS.chatSuffix}${settlement.notes.join(EFFECT_PAY_PROMPT_LABELS.chatJoiner)}`,
      { rolls: [dice] },
    );
  }
}
