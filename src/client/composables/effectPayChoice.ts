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
 * Каст с окном броска платит не здесь, а вместе с ходом и ячейкой
 * ({@link DeferredPay}): закрытое окно ничего не стоит. Исключение — цена, чьи
 * Кости Хитов брошены, а их сумма уже вписана в формулы: она списывается сразу.
 * Иначе неудачный бросок отменяли бы закрытием окна и бросали заново.
 */

import type { ChatSendOptions } from '@vtt/shared';
import type {
  DiceFormulaTerm,
  DnDSceneEntity,
  EffectPaid,
  EffectPay,
  PaidSource,
  PayContext,
  PayOption,
  PayPlan,
  PaySettlement,
  SelfTriggerReport,
} from '@vtt/shared/system/dnd.js';

import { useModalManager } from '@/shared_ui/composables/useModalManager';
import { useChatStore } from '@/stores/chatStore';
import { generateId } from '@vtt/shared';
import {
  bindSourcePaid,
  collectSourcePay,
  defaultPayPicks,
  formatSelfTriggerReport,
  listPayHitDiceRolls,
  payNeedsChoice,
  payUsesCastLevel,
  planEffectPay,
  resolvePublicEntityName,
  settleEffectPay,
  sheetResourcesDiffer,
  usesPaidHitDiceRoll,
  withSheetResources,
} from '@vtt/shared/system/dnd.js';

import {
  EFFECT_PAY_MODAL_KEY_PREFIX,
  EFFECT_PAY_PROMPT_LABELS,
  EFFECT_PAY_PROMPT_MODAL,
} from '../ui/effect/payLabels';
import { refuseAction } from './actionRefusal';
import { askCastLevel } from './castLevelPrompt';
import { DAMAGE_CHAT_OPTIONS } from './damageChatMessage';
import {
  sendComputedCombatState,
  sendTriggerUsageSpend,
} from './entityCombatWrite';
import { changeEntitySheet } from './entitySheetWrite';
import { rollDiceGroupsOnServer, runWithServerDice } from './serverDice';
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
  /**
   * Продолжение само решит, когда платить: получит {@link DeferredPay}. Цена с
   * брошенными Костями Хитов всё равно списывается сразу
   */
  canDefer?: boolean;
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
}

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
  name: string;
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
 * Сохраняет платящего после оплаты и пишет в чат, что потрачено.
 *
 * Ресурсы листа несёт запись листа (своя у вызывающего или общая), отметку
 * оплаты в журнале срабатываний (бесплатная кость) — боевой снимок, и шлёт
 * его только это место: разницей «платящий до оплаты → после». Дальше по
 * действию платящий идёт уже с отметкой, и следующая разница её не повторит.
 *
 * @param request - что и чем оплачивают
 * @param settlement - итог оплаты
 * @param rollMarks - отметки серверных бросков, чьи числа названы в строке
 */
function commitPaySettlement(
  request: EffectPayRequest,
  settlement: PaySettlement,
  rollMarks: ServerRollMarks,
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
    useChatStore().sendMessage(
      `${resolvePublicEntityName(request.payer)}${EFFECT_PAY_PROMPT_LABELS.chatMiddle}${request.sourceName}${EFFECT_PAY_PROMPT_LABELS.chatSuffix}${settlement.notes.join(EFFECT_PAY_PROMPT_LABELS.chatJoiner)}`,
      'text',
      undefined,
      undefined,
      rollMarks,
    );
  }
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

/** Выпавшие Кости Хитов цены: источник случайности и отметки бросков */
interface PaidHitDice {
  random: () => number;
  serverRollIds?: string[];
}

/** Цена без броска костей: источника случайности у неё не спросят */
const NO_PAID_HIT_DICE: PaidHitDice = { random: () => 0 };

/** Разбор цены по свежему листу платящего */
interface LivePay {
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
function resolveLivePay(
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
 * Откладывает выбранную цену до броска окна. Лист к тому времени мог измениться:
 * цена разбирается заново, и списывается ровно то, что вписано в формулы.
 *
 * @param request - что и чем оплачивают
 * @param optionIds - выбранные варианты
 * @param promised - потраченное, уже вписанное в формулы действия
 * @returns отложенная цена
 */
function deferPay(
  request: EffectPayRequest,
  optionIds: ReadonlySet<string>,
  promised: EffectPaid,
): DeferredPay {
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

    const settlement = settleEffectPay(
      live.payer,
      live.plan,
      live.picks,
      request.context,
      NO_PAID_HIT_DICE.random,
    );

    // Количество цены считается от листа: сменилось — формулы уже неверны
    if (JSON.stringify(settlement.paid) !== JSON.stringify(promised)) {
      warnPayShortfall(
        request.sourceName,
        EFFECT_PAY_PROMPT_LABELS.priceChanged,
      );

      return null;
    }

    return { payer: live.payer, settlement };
  };

  return {
    preview: () => settleLive()?.settlement.entity ?? null,
    spend: () => {
      const settled = settleLive();

      if (settled) {
        commitPaySettlement(
          { ...request, payer: settled.payer },
          settled.settlement,
          {},
        );
      }
    },
  };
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

    /**
     * Списывает цену и продолжает действие — одним синхронным шагом.
     *
     * @param pay - разбор цены по свежему листу
     * @param dice - источник случайности и отметки бросков
     */
    const settle = (pay: LivePay, dice: PaidHitDice): void => {
      const settlement = settleEffectPay(
        pay.payer,
        pay.plan,
        pay.picks,
        request.context,
        dice.random,
      );

      commitPaySettlement(
        { ...request, payer: pay.payer },
        settlement,
        dice.serverRollIds ? { serverRollIds: dice.serverRollIds } : {},
      );

      proceed(settlement.paid, settlement.entity);
    };

    if (live.hitDice.length === 0) {
      if (!request.canDefer) {
        settle(live, NO_PAID_HIT_DICE);

        return;
      }

      const { paid } = settleEffectPay(
        live.payer,
        live.plan,
        live.picks,
        request.context,
        NO_PAID_HIT_DICE.random,
      );

      proceed(paid, live.payer, deferPay(request, optionIds, paid));

      return;
    }

    runWithServerDice(
      `${EFFECT_PAY_MODAL_KEY_PREFIX}|${request.payer.id}|${request.sourceName}`,
      () => rollDiceGroupsOnServer(live.hitDice, request.sourceName),
      (dice) => {
        // Лист перечитывается: пока сервер бросал, он мог измениться
        const rolledPay = resolveLivePay(request, optionIds);

        if (!rolledPay) {
          return;
        }

        // Бросали не те кости — черта или запас сменились: платить этим нельзя
        if (
          JSON.stringify(rolledPay.hitDice) !== JSON.stringify(live.hitDice)
        ) {
          warnPayShortfall(
            request.sourceName,
            EFFECT_PAY_PROMPT_LABELS.shortfallTitle,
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
      context: {
        ...(options.castLevel === undefined
          ? {}
          : { castLevel: options.castLevel }),
        ...(options.itemId === undefined ? {} : { itemId: options.itemId }),
        rollHitDice: usesPaidHitDiceRoll(source),
      },
      ...(options.commit ? { commit: options.commit } : {}),
      ...(options.canDefer ? { canDefer: true } : {}),
    },
    (paid, paidPayer, deferred) => {
      proceed(bindSourcePaid(source, paid), true, paidPayer, deferred);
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
