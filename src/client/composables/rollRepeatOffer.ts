/**
 * Оплаченный бросок, которому сервер отказал и после всех повторов.
 *
 * Ячейка потрачена, попадание показано, спасброски чужих целей уже получены —
 * вернуть это назад нельзя, а молча потерять остаток действия нечестно.
 * Поэтому действие не сдаётся: оно ждёт, а плашка стола предлагает бросить ещё
 * раз. Продолжается ровно тот бросок, которого не хватило, — выпавшее до него
 * не перебрасывается. «Отказаться» — решение человека: остаток действия
 * пропадает, и дальше идёт обычный разбор отказа.
 *
 * Плашка одна на все ждущие броски: отказывает сервер всем сразу, и повторять
 * их по одному незачем. На паузе щелчок повторяет только то, что идёт и на
 * паузе (отдых), — остальные ждут на той же плашке дальше. Выход из мира
 * отпускает всех: в другом мире повторять нечего.
 *
 * @module client/composables/rollRepeatOffer
 */

import { useActionPromptStore } from '@/stores/actionPromptStore';

import { useSystemToastStore } from '../stores/systemToastStore';
import { ROLL_REPEAT_PROMPT, ROLL_WAITING_TOAST } from '../ui/actor/constants';
import { isHeldByPause, refuseWhilePaused } from './pauseLock';
import { retryRefusedRoll, RollRefusedError } from './serverRolls';

/** Чем один ждущий бросок отличается от других */
export interface RollRepeatOptions {
  /** Действие идёт и на паузе (отдых): его повтор пауза не держит */
  worksOnPause?: boolean;
  /** Снятие вопроса извне: чужой запрос, ради которого бросали, отменён */
  signal?: AbortSignal;
}

/** Бросок, который ждёт решения человека */
interface RollRepeatWaiter {
  worksOnPause: boolean;
  /** Решение: `true` — бросить ещё раз */
  settle: (repeat: boolean) => void;
}

/** Броски, что ждут решения */
const waiters = new Set<RollRepeatWaiter>();

/**
 * Номер мировой сессии: растёт с каждым выходом из мира. Бросок, начатый в
 * прежней, в новой не повторяется
 */
let worldSession = 0;

/**
 * Отвечает ждущим броскам и убирает плашку, если больше не ждёт никто.
 *
 * @param settling - кому ответить
 * @param repeat - бросить ещё раз
 */
function settleWaiters(
  settling: readonly RollRepeatWaiter[],
  repeat: boolean,
): void {
  settling.forEach((waiter) => waiters.delete(waiter));

  if (waiters.size === 0) {
    useActionPromptStore().removePrompt(ROLL_REPEAT_PROMPT.id);
  }

  settling.forEach((waiter) => waiter.settle(repeat));
}

/**
 * Щелчок «Бросить ещё раз». На паузе боевое действие ждёт дальше: урон и
 * эффекты приложение всё равно не пропустило бы.
 */
function repeatWaitingRolls(): void {
  const waiting = [...waiters];

  if (!isHeldByPause()) {
    settleWaiters(waiting, true);

    return;
  }

  const allowed = waiting.filter((waiter) => waiter.worksOnPause);

  // О тех, кто остался ждать, — сообщение: плашка стоит на месте
  if (allowed.length < waiting.length) {
    refuseWhilePaused();
  }

  settleWaiters(allowed, true);
}

/**
 * Отпускает все ждущие броски: человек вышел из мира. Действия сворачиваются
 * как после отказа, и их кубики больше не заняты.
 */
export function abandonWaitingRolls(): void {
  worldSession += 1;

  if (waiters.size > 0) {
    settleWaiters([...waiters], false);
  }
}

/**
 * Напоминает о плашке тому, кто нажал то же действие ещё раз: его кубики ждут
 * ответа, и второй раз они не полетят. Никто не ждёт — молчит: это двойной
 * щелчок, и ответ сервера вот-вот придёт.
 */
export function remindWaitingRolls(): void {
  if (waiters.size > 0) {
    useSystemToastStore().add(ROLL_WAITING_TOAST);
  }
}

/**
 * Спрашивает, бросить ли ещё раз.
 *
 * @param options - чем этот бросок отличается от других
 * @returns `true` — бросить; `false` — человек отказался или вопрос снят
 */
function askRollRepeat(options: RollRepeatOptions): Promise<boolean> {
  const { signal, worksOnPause = false } = options;

  if (signal?.aborted) {
    return Promise.resolve(false);
  }

  return new Promise((resolve) => {
    const waiter: RollRepeatWaiter = { worksOnPause, settle: resolve };

    waiters.add(waiter);

    signal?.addEventListener(
      'abort',
      () => {
        if (waiters.has(waiter)) {
          settleWaiters([waiter], false);
        }
      },
      { once: true },
    );

    const { id, title, icon, color, repeat, giveUp } = ROLL_REPEAT_PROMPT;

    useActionPromptStore().addPrompt({
      id,
      title,
      icon,
      color,
      actions: [
        { ...repeat, onClick: repeatWaitingRolls },
        { ...giveUp, onClick: () => settleWaiters([...waiters], false) },
      ],
    });
  });
}

/**
 * Выполняет шаг с броском, а после отказа сервера предлагает повторить этот же
 * шаг, сколько бы раз сервер ни отказал.
 *
 * @param action - шаг; при повторе зовётся заново
 * @param options - чем этот бросок отличается от других
 * @returns что вернул удавшийся шаг
 * @throws RollRefusedError - человек отказался повторять либо вышел из мира
 */
export async function offerRollRepeat<Result>(
  action: () => Promise<Result>,
  options: RollRepeatOptions = {},
): Promise<Result> {
  const startedIn = worldSession;

  for (;;) {
    try {
      return await action();
    } catch (error) {
      if (
        !(error instanceof RollRefusedError)
        // Из мира вышли, пока шли автоповторы
        || startedIn !== worldSession
        || !(await askRollRepeat(options))
      ) {
        throw error;
      }
    }
  }
}

/**
 * Бросок, за который уже заплачено: отказ сервера повторяется сам, а потом —
 * по щелчку человека. Оплаченное не пропадает молча.
 *
 * @param roll - бросок; при повторе зовётся заново
 * @param options - чем этот бросок отличается от других
 * @returns что вернул удавшийся бросок
 * @throws RollRefusedError - человек отказался повторять
 */
export function rollPaid<Result>(
  roll: () => Promise<Result>,
  options: RollRepeatOptions = {},
): Promise<Result> {
  return offerRollRepeat(() => retryRefusedRoll(roll), options);
}
