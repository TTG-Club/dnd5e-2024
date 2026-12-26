/**
 * Оплата цены ресурсом на столе: применение и включение эффекта, каст
 * заклинания, кнопка «При действии».
 *
 * Порядок один на все пути: разбор цены по листу платящего → отказ, если
 * ресурса не хватает → плашка выбора там, где платить можно по-разному →
 * списание и строка в чат → продолжение с потраченным (`@paid.*`). Закрытая
 * плашка и отказ ничего не списывают.
 *
 * Кости Хитов, чью сумму читает эффект, бросает сервер — до списания: оплата
 * идёт одним шагом по уже выпавшему.
 *
 * Ресурсы листа боевой канал не несёт, поэтому оплата сохраняется обычным
 * сохранением сущности — и ДО наложения эффектов: полное сохранение, пришедшее
 * вторым, вернуло бы эффекты прежними.
 *
 * Каст платит не здесь, а вместе с ходом и ячейкой ({@link DeferredPay},
 * `deferredPay.ts`). Само списание — `effectPaySettlement.ts`.
 */

import type { ChatSendOptions } from '@vtt/shared';
import type {
  DnDSceneEntity,
  EffectPaid,
  PaidSource,
  PayPlan,
  SelfTriggerReport,
} from '@vtt/shared/system/dnd.js';

import type { DeferredPay } from './deferredPay';
import type { EffectPayRequest, LivePay } from './effectPaySettlement';
import type { ServerDiceGroups } from './serverDice';

import { useModalManager } from '@/shared_ui/composables/useModalManager';
import { useChatStore } from '@/stores/chatStore';
import { generateId } from '@vtt/shared';
import {
  bindSourcePaid,
  collectSourcePay,
  defaultPayPicks,
  formatSelfTriggerReport,
  payNeedsChoice,
  payUsesCastLevel,
  PENDING_PAID_FIELDS,
  planEffectPay,
  sheetResourcesDiffer,
  usesPaidHitDiceRoll,
  withSheetResources,
} from '@vtt/shared/system/dnd.js';

import {
  EFFECT_PAY_MODAL_KEY_PREFIX,
  EFFECT_PAY_PROMPT_LABELS,
  EFFECT_PAY_PROMPT_MODAL,
} from '../ui/effect/payLabels';
import { askCastLevel } from './castLevelPrompt';
import { DAMAGE_CHAT_OPTIONS } from './damageChatMessage';
import { deferPay } from './deferredPay';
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
import { sendComputedCombatState } from './entityCombatWrite';
import { changeEntitySheet } from './entitySheetWrite';
import { rollPaid } from './rollRepeatOffer';
import { runWithServerDice } from './serverDice';
import { forgetPaidHitDice } from './unpaidHitDice';

/** Продолжение оплаченного действия */
type PaidProceed = (
  paid: EffectPaid,
  paidPayer: DnDSceneEntity,
  deferred?: DeferredPay,
) => void;

/** Отметки серверных бросков для строки чата */
type ServerRollMarks = Pick<ChatSendOptions, 'serverRollIds'>;

/** Источник с эффектами и собственным уроном: заклинание, применение */
export interface PayableSource extends PaidSource {
  id?: string;
  name: string;
}

/**
 * Спрашивает выбор там, где платить можно по-разному, и отдаёт ключи выбранных
 * вариантов. Без выбора отвечает сразу и синхронно; закрытая плашка — отмена.
 *
 * @param plan - разбор цены
 * @param sourceName - за что платят
 * @param proceed - продолжение с ключами выбранных вариантов
 */
export function choosePayOptions(
  plan: PayPlan,
  sourceName: string,
  proceed: (optionIds: ReadonlySet<string>) => void,
): void {
  const fixed = plan.prices
    .filter((entry) => entry.options.length === 1)
    .flatMap((entry) => entry.options.map((option) => option.id));

  if (!payNeedsChoice(plan)) {
    proceed(new Set((defaultPayPicks(plan) ?? []).map((option) => option.id)));

    return;
  }

  useModalManager().openModal(EFFECT_PAY_PROMPT_MODAL, {
    _modalKey: generateId(EFFECT_PAY_MODAL_KEY_PREFIX),
    sourceName,
    prices: plan.prices.filter((entry) => entry.options.length > 1),
    onConfirm: (optionIds: string[]) => {
      proceed(new Set([...fixed, ...optionIds]));
    },
  });
}

/**
 * Оплачивает цену и продолжает действие с потраченным. Не хватает ресурса —
 * предупреждение, действие не продолжается.
 *
 * @param request - что и чем оплачивают
 * @param proceed - продолжение с потраченным и платящим после оплаты; цена
 *   отложена — платящий ещё прежний, а списывает её само продолжение
 */
export function runWithEffectPay(
  request: EffectPayRequest,
  proceed: PaidProceed,
): void {
  const plan = planEffectPay(request.payer, request.pay, request.context);

  if (plan.shortfall !== null) {
    warnPayShortfall(request.sourceName, plan.shortfall);

    return;
  }

  choosePayOptions(plan, request.sourceName, (optionIds) => {
    const live = resolveLivePay(request, optionIds);

    if (!live) {
      return;
    }

    const diceKey = payHitDiceKey(request, optionIds, live.hitDice);

    /**
     * Списывает цену и продолжает действие — одним синхронным шагом.
     *
     * @param pay - разбор цены по свежему листу
     * @param dice - источник случайности и отметки бросков
     */
    const settle = (pay: LivePay, dice: ServerDiceGroups): void => {
      if (request.canSettle && !request.canSettle()) {
        return;
      }

      forgetPaidHitDice(diceKey);

      const settlement = settleLivePay(request, pay, dice);

      commitPaySettlement({ ...request, payer: pay.payer }, settlement, dice);

      proceed(settlement.paid, settlement.entity);
    };

    if (request.canDefer) {
      const { paid } = settleLivePay(request, live, NO_PAID_HIT_DICE);

      proceed(paid, live.payer, deferPay(request, optionIds, live, paid));

      return;
    }

    if (live.hitDice.length === 0) {
      settle(live, NO_PAID_HIT_DICE);

      return;
    }

    // Окна, которое удержало бы действие, нет: отказ сервера предлагает повтор
    runWithServerDice(
      `${EFFECT_PAY_MODAL_KEY_PREFIX}|${request.payer.id}|${request.sourceName}`,
      () => rollPaid(() => rollPayHitDice(diceKey, request, live.hitDice)),
      (dice) => {
        // Лист перечитывается: пока сервер бросал, он мог измениться
        const rolledPay = resolveLivePay(request, optionIds);

        if (!rolledPay) {
          return;
        }

        // Бросали не те кости — черта или запас сменились: платить этим нельзя
        if (!isSameHitDice(live.hitDice, rolledPay.hitDice)) {
          warnPayShortfall(
            request.sourceName,
            EFFECT_PAY_PROMPT_LABELS.priceChanged,
          );

          return;
        }

        settle(rolledPay, dice);
      },
    );
  });
}

/** С чем оплачивается источник */
export interface SourcePayOptions {
  /** Круг каста: формулы количества читают `@castLevel` */
  castLevel?: number;
  /** Предмет, с которого пришёл эффект */
  itemId?: string;
  /** Запись платящего после оплаты; нет — обычным сохранением сущности */
  commit?: (paidPayer: DnDSceneEntity) => void;
  /** Продолжение само решит, когда платить (см. {@link EffectPayRequest}) */
  canDefer?: boolean;
  /** Последняя проверка перед списанием (см. {@link EffectPayRequest}) */
  canSettle?: () => boolean;
}

/**
 * Оплачивает цену источника (заклинания, применения) и продолжает с ним же,
 * но уже с потраченным в формулах эффектов и собственного урона. У источника
 * без цены продолжает сразу и синхронно — тем же источником.
 *
 * @param source - заклинание или псевдо-заклинание применения
 * @param payer - кто платит
 * @param options - круг каста, предмет-источник и запись оплаты
 * @param proceed - продолжение; `paid` — есть ли у источника цена, `paidPayer`
 *   — платящий после неё (без оплаты — прежний), `deferred` — цена, которую
 *   спишет само продолжение
 */
export function runWithSourcePay<Source extends PayableSource>(
  source: Source,
  payer: DnDSceneEntity,
  options: SourcePayOptions,
  proceed: (
    paidSource: Source,
    paid: boolean,
    paidPayer: DnDSceneEntity,
    deferred?: DeferredPay,
  ) => void,
): void {
  const pay = collectSourcePay(source.activeEffects);

  if (!pay) {
    proceed(source, false, payer);

    return;
  }

  runWithEffectPay(
    {
      payer,
      pay,
      sourceName: source.name,
      ...(source.id === undefined ? {} : { sourceId: source.id }),
      context: {
        ...(options.castLevel === undefined
          ? {}
          : { castLevel: options.castLevel }),
        ...(options.itemId === undefined ? {} : { itemId: options.itemId }),
        rollHitDice: usesPaidHitDiceRoll(source),
      },
      ...(options.commit ? { commit: options.commit } : {}),
      ...(options.canDefer ? { canDefer: true } : {}),
      ...(options.canSettle ? { canSettle: options.canSettle } : {}),
    },
    (paid, paidPayer, deferred) => {
      proceed(
        // Кости цены ещё не выпали — токен их суммы остаётся до броска
        bindSourcePaid(source, paid, deferred?.dice && PENDING_PAID_FIELDS),
        true,
        paidPayer,
        deferred,
      );
    },
  );
}

/**
 * Выбирает цену каста сверх ячейки («потратьте две Кости Хитов, иначе
 * заклинание провалится») и продолжает каст заклинанием с потраченным в
 * формулах. Списывает цену сам каст — вместе с ходом и ячейкой.
 *
 * Количество цены, которое растёт от круга (`@castLevel`), требует круг до
 * оплаты: его спрашивают плашкой со списком кругов (`castLevelPrompt.ts`), и
 * дальше каст идёт уже этим кругом.
 *
 * @param spell - заклинание
 * @param caster - заклинатель
 * @param options - закреплённый круг, доступные круги и запись оплаты
 * @param options.lockedLevel - круг, выбранный раньше (область, снаряды, цели)
 * @param options.availableLevels - круги, которыми можно наложить
 * @param options.commit - запись заклинателя после оплаты
 * @param proceed - продолжение каста: заклинание, закреплённый круг и цена,
 *   которую каст ещё должен списать (нет — цены нет или она уже списана)
 */
export function runWithSpellCastPay<Source extends PayableSource>(
  spell: Source,
  caster: DnDSceneEntity,
  options: {
    lockedLevel?: number;
    availableLevels: readonly number[];
    commit?: (paidPayer: DnDSceneEntity) => void;
  },
  proceed: (
    paidSpell: Source,
    lockedLevel: number | undefined,
    pay?: DeferredPay,
  ) => void,
): void {
  const pay = collectSourcePay(spell.activeEffects);
  const { lockedLevel, availableLevels, commit } = options;

  /**
   * Оплата известным кругом.
   *
   * @param castLevel - круг каста; нет — цена от круга не зависит
   */
  const payAtLevel = (castLevel: number | undefined): void => {
    runWithSourcePay(
      spell,
      caster,
      {
        ...(castLevel === undefined ? {} : { castLevel }),
        ...(commit ? { commit } : {}),
        canDefer: true,
      },
      (paidSpell, _paid, _paidCaster, deferred) => {
        proceed(paidSpell, castLevel, deferred);
      },
    );
  };

  // Круг нужен до оплаты, только если от него считается количество цены
  if (!pay || lockedLevel !== undefined || !payUsesCastLevel(pay)) {
    payAtLevel(lockedLevel);

    return;
  }

  // Один доступный круг — выбирать не из чего, но закрепить его надо: цена
  // посчитана под него
  if (availableLevels.length <= 1) {
    payAtLevel(availableLevels[0]);

    return;
  }

  askCastLevel({
    sourceName: spell.name,
    question: EFFECT_PAY_PROMPT_LABELS.castLevelQuestion,
    levels: availableLevels,
    onChoose: payAtLevel,
  });
}

/**
 * Пишет в чат сводку срабатываний, выполненных на самой сущности (кнопка «При
 * действии», включение переключателя, отдых); без строк сводки ничего не шлёт.
 *
 * @param entityName - имя сущности для общего текста
 *   (`resolvePublicEntityName`): сводку читают все
 * @param report - что собрали срабатывания
 * @param whenLabel - подпись момента; нет — «действие»
 * @param rollMarks - отметки серверных бросков, названных в сводке
 */
export function sendSelfTriggerReport(
  entityName: string,
  report: SelfTriggerReport,
  whenLabel?: string,
  rollMarks: ServerRollMarks = {},
): void {
  const summary = formatSelfTriggerReport(entityName, report, whenLabel);

  if (!summary) {
    return;
  }

  // Сводка с уроном срабатывания выделяется, как любой урон в ленте
  const dealsDamage = report.results.some((result) =>
    Boolean(result.damageOutcome),
  );

  useChatStore().sendMessage(summary, 'text', undefined, undefined, {
    ...(dealsDamage ? DAMAGE_CHAT_OPTIONS : {}),
    ...rollMarks,
  });
}

/**
 * Отправляет сущность после действия, выполненного на клиенте (кнопка «При
 * действии», включение переключателя): ресурсы листа — обычным сохранением,
 * хиты, эффекты и журнал срабатываний — боевым каналом. Боевой канал
 * счётчиков, костей хитов и ячеек не несёт, и списанная срабатыванием цена
 * без этого терялась.
 *
 * Журнал уходит один раз — разницей «до → после» в боевом снимке: запись
 * листа его не шлёт (`withSheetResources` журнал копии не переносит).
 *
 * @param before - сущность до действия
 * @param acted - копия после действия
 */
export function emitActedEntity(
  before: DnDSceneEntity,
  acted: DnDSceneEntity,
): void {
  // Сначала ресурсы, потом эффекты: полное сохранение, пришедшее вторым,
  // вернуло бы эффекты прежними. Ресурсы ложатся на свежую сущность
  if (sheetResourcesDiffer(before, acted)) {
    changeEntitySheet(acted.id, (current) =>
      withSheetResources(current, acted),
    );
  }

  sendComputedCombatState(before, acted);
}
