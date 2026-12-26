/**
 * Цена каста, отложенная до броска окна: каст платит её вместе с ходом и
 * ячейкой, и закрытое окно ничего не стоит.
 *
 * Кости Хитов, чью сумму читают формулы, бросает кнопка окна — первыми среди
 * его кубиков, и сумма подставляется в остальные. До нажатия их не видно, а
 * выпавшие, но не оплаченные помнятся (`unpaidHitDice.ts`): ни закрыть окно,
 * ни перезагрузить страницу ради новых костей нельзя.
 *
 * @module client/composables/deferredPay
 */

import type {
  DiceFormulaTerm,
  DnDSceneEntity,
  EffectPaid,
  PaySettlement,
} from '@vtt/shared/system/dnd.js';

import type { EffectPayRequest, LivePay } from './effectPaySettlement';
import type { ServerDiceGroups } from './serverDice';

import { formatDiceTerm } from '@vtt/shared/system/dnd.js';

import { EFFECT_PAY_PROMPT_LABELS } from '../ui/effect/payLabels';
import {
  commitPaySettlement,
  isSameHitDice,
  NO_PAID_HIT_DICE,
  payHitDiceKey,
  resolveLivePay,
  rollPayHitDice,
  settleLivePay,
  warnPayShortfall,
} from './effectPaySettlement';
import { forgetPaidHitDice, isHitDiceUnpaid } from './unpaidHitDice';

/** Кости Хитов цены, чью сумму читают формулы действия */
export interface PendingPayDice {
  /** Что стоит в формуле до броска: «сумма 2к6 (Кости Хитов)» */
  label: string;
  /**
   * Бросает кости либо отдаёт выпавшие раньше.
   *
   * @throws RollRefusedError - сервер отказал
   */
  roll: () => Promise<EffectPaid>;
}

/**
 * Цена, выбранная, но ещё не списанная: каст платит её вместе с ходом и
 * ячейкой, когда кубики окна выпали.
 */
export interface DeferredPay {
  /**
   * Платящий после списания — по свежему листу: по нему проверяют, хватает ли
   * остального (ячейки каста). `null` — платить уже нечем или цена стала другой;
   * причина сказана
   */
  preview: () => DnDSceneEntity | null;
  /** Списывает цену и пишет в чат, что потрачено */
  spend: () => void;
  /**
   * Кости, которые каст бросает до списания: сумма нужна его формулам. Нет —
   * цена известна и так
   */
  dice?: PendingPayDice;
}

/**
 * Потраченное без суммы костей: по нему видно, та ли это цена.
 *
 * @param paid - потраченное
 * @returns запись для сравнения
 */
function describeKnownPaid(paid: EffectPaid): string {
  const { hitDiceRoll: _hitDiceRoll, ...known } = paid;

  return JSON.stringify(known);
}

/**
 * Подпись костей, которые ещё не выпали: «сумма 2к6 (Кости Хитов)».
 *
 * @param hitDice - кости
 * @returns подпись
 */
function formatPendingHitDice(hitDice: readonly DiceFormulaTerm[]): string {
  const labels = EFFECT_PAY_PROMPT_LABELS;

  const dice = hitDice.map(formatDiceTerm).join(labels.pendingRollJoiner);

  return `${labels.pendingRollPrefix}${dice}${labels.pendingRollSuffix}`;
}

/**
 * Откладывает выбранную цену до броска окна. Лист к тому времени мог измениться:
 * цена разбирается заново, и списывается ровно то, что вписано в формулы.
 *
 * @param request - что и чем оплачивают
 * @param optionIds - выбранные варианты
 * @param chosen - разбор цены при выборе
 * @param promised - потраченное, уже вписанное в формулы действия
 * @returns отложенная цена
 */
export function deferPay(
  request: EffectPayRequest,
  optionIds: ReadonlySet<string>,
  chosen: LivePay,
  promised: EffectPaid,
): DeferredPay {
  const { hitDice } = chosen;
  const diceKey = payHitDiceKey(request, optionIds, hitDice);

  /** Кости цены; пока не выпали — цена считается без их суммы */
  let rolledDice = NO_PAID_HIT_DICE;

  /** Бросок, который взяло это окно; нет — ещё не бросало */
  let takenRoll: Promise<ServerDiceGroups> | undefined;

  /**
   * Свои ли ещё кости у этого окна. Второй такой же каст, нажатый, пока летели
   * кости первого, получает тот же бросок, но платит им только один. Чужие
   * кости отпускаются: следующее нажатие бросит новые.
   *
   * @returns `true`, если ими можно платить или они ещё не брошены
   */
  const keepsOwnDice = (): boolean => {
    if (!takenRoll || isHitDiceUnpaid(diceKey, takenRoll)) {
      return true;
    }

    takenRoll = undefined;
    rolledDice = NO_PAID_HIT_DICE;
    warnPayShortfall(request.sourceName, EFFECT_PAY_PROMPT_LABELS.diceSpent);

    return false;
  };

  /**
   * Разбирает цену по свежему листу.
   *
   * @returns платящий до оплаты и её итог; платить нечем — `null`
   */
  const settleLive = (): {
    payer: DnDSceneEntity;
    settlement: PaySettlement;
  } | null => {
    const live = resolveLivePay(request, optionIds);

    if (!live) {
      return null;
    }

    const settlement = settleLivePay(request, live, rolledDice);

    // Количество и кости цены считаются от листа: сменились — формулы уже
    // неверны, а бросали не то
    if (
      !isSameHitDice(hitDice, live.hitDice)
      || describeKnownPaid(settlement.paid) !== describeKnownPaid(promised)
    ) {
      warnPayShortfall(
        request.sourceName,
        EFFECT_PAY_PROMPT_LABELS.priceChanged,
      );

      return null;
    }

    return { payer: live.payer, settlement };
  };

  return {
    preview: () =>
      keepsOwnDice() ? (settleLive()?.settlement.entity ?? null) : null,
    spend: () => {
      const settled = settleLive();

      if (settled) {
        forgetPaidHitDice(diceKey);

        commitPaySettlement(
          { ...request, payer: settled.payer },
          settled.settlement,
          rolledDice,
        );
      }
    },
    ...(hitDice.length === 0
      ? {}
      : {
          dice: {
            label: formatPendingHitDice(hitDice),
            roll: async () => {
              const rolling = rollPayHitDice(diceKey, request, hitDice);

              rolledDice = await rolling;
              takenRoll = rolling;

              return settleLivePay(request, chosen, rolledDice).paid;
            },
          },
        }),
  };
}
