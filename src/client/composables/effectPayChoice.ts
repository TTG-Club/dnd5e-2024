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
 * Каст платит не здесь, а вместе с ходом и ячейкой ({@link DeferredPay}):
 * закрытое окно ничего не стоит. Кости Хитов, чью сумму читают формулы, бросает
 * кнопка окна — первыми среди его кубиков, и сумма подставляется в остальные.
 * До нажатия их не видно, а выпавшие, но не оплаченные помнятся
 * ({@link rollPayHitDice}): закрыть окно ради новых костей нельзя.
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

import type { ServerDiceGroups } from './serverDice';

import { useModalManager } from '@/shared_ui/composables/useModalManager';
import { useChatStore } from '@/stores/chatStore';
import { generateId } from '@vtt/shared';
import {
  bindSourcePaid,
  collectSourcePay,
  defaultPayPicks,
  formatDiceFormula,
  formatSelfTriggerReport,
  listPayHitDiceRolls,
  payNeedsChoice,
  payUsesCastLevel,
  PENDING_PAID_FIELDS,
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
import { rollPaid } from './rollRepeatOffer';
import {
  buildTextVisibilityOptions,
  readRollVisibility,
} from './rollVisibility';
import { rollDiceGroupsOnServer, runWithServerDice } from './serverDice';
import { pickServerRollIds } from './serverRolls';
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
  /** Продолжение само решит, когда платить: получит {@link DeferredPay} */
  canDefer?: boolean;
  /**
   * Можно ли ещё платить — после костей цены, прямо перед списанием: пока
   * сервер бросал, игру могли поставить на паузу. Причину отказа говорит сам
   */
  canSettle?: () => boolean;
  /** Чем источник отличается от других с тем же названием */
  sourceId?: string;
}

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
      {
        // Скрытый каст не выдаёт себя строкой о цене
        ...buildTextVisibilityOptions(readRollVisibility(useChatStore())),
        ...rollMarks,
      },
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

/**
 * Цена без брошенных костей: их нет или они ещё не выпали, и сумма не важна —
 * считается только то, что списывают
 */
const NO_PAID_HIT_DICE: ServerDiceGroups = { createRandom: () => () => 0 };

/**
 * Кости цены, которые бросили, но ещё не оплатили. Действие могло не состояться:
 * сервер отказал следующим кубикам, окно закрыли, началась пауза. То же действие
 * с той же ценой получит эти же кости — иначе неудачный бросок отменяли бы
 * закрытием окна.
 *
 * Память — вкладки: перезагрузка страницы после отказа сервера её стирает, и
 * кости бросятся заново. Это допустимый остаток — суммы человек к тому времени
 * не видел, а непоказанный бросок сервер назовёт мастеру.
 */
const unpaidHitDice = new Map<string, Promise<ServerDiceGroups>>();

/**
 * Ключ костей цены: кто платит, за что, чем и какими костями.
 *
 * @param request - что и чем оплачивают
 * @param optionIds - выбранные варианты
 * @param hitDice - кости
 * @returns ключ
 */
function payHitDiceKey(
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
 * перебрасываются ({@link unpaidHitDice}).
 *
 * @param key - ключ костей
 * @param request - что и чем оплачивают
 * @param hitDice - кости
 * @returns выпавшее
 * @throws RollRefusedError - сервер отказал: запоминать нечего
 */
function rollPayHitDice(
  key: string,
  request: EffectPayRequest,
  hitDice: readonly DiceFormulaTerm[],
): Promise<ServerDiceGroups> {
  const known = unpaidHitDice.get(key);

  if (known) {
    return known;
  }

  const rolling = rollDiceGroupsOnServer(hitDice, request.sourceName);

  unpaidHitDice.set(key, rolling);

  rolling.catch(() => {
    unpaidHitDice.delete(key);
  });

  return rolling;
}

/**
 * Те же ли это кости: черта или запас могли смениться.
 *
 * @param before - кости при выборе цены
 * @param now - кости по свежему листу
 * @returns `true`, если бросать надо то же самое
 */
function isSameHitDice(
  before: readonly DiceFormulaTerm[],
  now: readonly DiceFormulaTerm[],
): boolean {
  return JSON.stringify(before) === JSON.stringify(now);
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
 * @param chosen - разбор цены при выборе
 * @param promised - потраченное, уже вписанное в формулы действия
 * @returns отложенная цена
 */
function deferPay(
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
    if (!takenRoll || unpaidHitDice.get(diceKey) === takenRoll) {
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

    const settlement = settleEffectPay(
      live.payer,
      live.plan,
      live.picks,
      request.context,
      rolledDice.createRandom(),
    );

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
        unpaidHitDice.delete(diceKey);

        commitPaySettlement(
          { ...request, payer: settled.payer },
          settled.settlement,
          pickServerRollIds([rolledDice]),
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

              return settleEffectPay(
                chosen.payer,
                chosen.plan,
                chosen.picks,
                request.context,
                rolledDice.createRandom(),
              ).paid;
            },
          },
        }),
  };
}

/**
 * Подпись костей, которые ещё не выпали: «сумма 2к6 (Кости Хитов)».
 *
 * @param hitDice - кости
 * @returns подпись
 */
function formatPendingHitDice(hitDice: readonly DiceFormulaTerm[]): string {
  const labels = EFFECT_PAY_PROMPT_LABELS;

  const dice = hitDice
    .map(({ count, sides }) => formatDiceFormula(`${count}к${sides}`))
    .join(labels.pendingRollJoiner);

  return `${labels.pendingRollPrefix}${dice}${labels.pendingRollSuffix}`;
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

      unpaidHitDice.delete(diceKey);

      const settlement = settleEffectPay(
        pay.payer,
        pay.plan,
        pay.picks,
        request.context,
        dice.createRandom(),
      );

      commitPaySettlement(
        { ...request, payer: pay.payer },
        settlement,
        pickServerRollIds([dice]),
      );

      proceed(settlement.paid, settlement.entity);
    };

    if (request.canDefer) {
      const { paid } = settleEffectPay(
        live.payer,
        live.plan,
        live.picks,
        request.context,
        NO_PAID_HIT_DICE.createRandom(),
      );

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
