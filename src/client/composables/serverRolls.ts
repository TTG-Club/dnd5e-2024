/**
 * Броски системы на сервере: кубики бросает он, а карточку в чат пишет
 * система.
 *
 * Бросок в браузере игрока можно подделать, поэтому система бросает только
 * отсюда. У каждого броска есть отметки `serverRollIds`: по ним сервер узнаёт
 * в карточке свои кубики, поэтому карточка обязана донести их до чата.
 *
 * @module client/composables/serverRolls
 */

import type { DiceRollData } from '@vtt/shared';

import { useDiceRollerStore } from '@/stores/diceRollerStore';

import { useSystemToastStore } from '../stores/systemToastStore';

/** Сколько формул приложение принимает за одну просьбу */
const FORMULAS_PER_REQUEST = 20;

/** Наибольшая длина подписи броска, которую принимает приложение */
const ROLL_LABEL_MAX_LENGTH = 120;

/** Уведомление о том, что сервер бросать отказался */
const ROLL_REFUSED_TOAST = {
  title: 'Бросок не состоялся',
  icon: 'tabler:dice-off',
  color: 'warning',
} as const;

/** Начало строки консоли о сорванном действии с броском */
const ROLL_ACTION_LOG_PREFIX = '[serverRolls] действие с броском сорвалось:';

/** Сервер отказался бросать: причину человек уже увидел уведомлением */
export class RollRefusedError extends Error {
  override name = 'RollRefusedError';
}

/** Бросок, который ждёт отправки */
interface PendingRoll {
  formula: string;
  label: string;
  resolve: (roll: DiceRollData) => void;
  reject: (error: Error) => void;
}

/** Броски одного тика: уходят на сервер вместе */
let pendingRolls: PendingRoll[] = [];

/**
 * Просит сервер бросить пачку формул с одной подписью.
 *
 * @param batch - броски пачки, не больше {@link FORMULAS_PER_REQUEST}
 */
async function sendBatch(batch: readonly PendingRoll[]): Promise<void> {
  const answer = await useDiceRollerStore().requestRolls(
    batch.map((entry) => entry.formula),
    batch[0]?.label || undefined,
  );

  for (const [index, entry] of batch.entries()) {
    const roll = answer.ok ? answer.rolls[index] : undefined;

    if (roll) {
      entry.resolve(roll);
    } else {
      entry.reject(new RollRefusedError(answer.ok ? '' : answer.reason));
    }
  }

  if (!answer.ok) {
    useSystemToastStore().add({
      ...ROLL_REFUSED_TOAST,
      description: answer.reason,
    });
  }
}

/** Отправляет броски, накопленные за тик: по просьбе на подпись. */
function flushPendingRolls(): void {
  const rolls = pendingRolls;

  pendingRolls = [];

  const byLabel = new Map<string, PendingRoll[]>();

  for (const entry of rolls) {
    const batch = byLabel.get(entry.label) ?? [];

    batch.push(entry);
    byLabel.set(entry.label, batch);
  }

  for (const batch of byLabel.values()) {
    for (let start = 0; start < batch.length; start += FORMULAS_PER_REQUEST) {
      void sendBatch(batch.slice(start, start + FORMULAS_PER_REQUEST));
    }
  }
}

/**
 * Бросает формулу на сервере. Броски, заказанные разом (`Promise.all`), уходят
 * одной просьбой: спасброски десятка целей не упираются в предел частоты.
 *
 * Приложение, которое ещё не умеет бросать без сообщения, бросает у себя — как
 * раньше.
 *
 * @param formula - формула броска
 * @param label - что бросают: увидит мастер, если карточки так и не будет
 * @returns бросок с отметками `serverRollIds`
 * @throws RollRefusedError - сервер отказал; уведомление уже показано
 */
export async function rollOnServer(
  formula: string,
  label = '',
): Promise<DiceRollData> {
  const diceRollerStore = useDiceRollerStore();

  if (typeof diceRollerStore.requestRolls !== 'function') {
    return diceRollerStore.parseAndRoll(formula);
  }

  // Негодная формула срывает только свой бросок, а не всю пачку
  diceRollerStore.checkFormula(formula);

  return await new Promise((resolve, reject) => {
    if (pendingRolls.length === 0) {
      queueMicrotask(flushPendingRolls);
    }

    pendingRolls.push({
      formula,
      label: label.trim().slice(0, ROLL_LABEL_MAX_LENGTH),
      resolve,
      reject,
    });
  });
}

/** То, что несёт отметки серверных бросков: бросок, часть урона, итог цели */
interface ServerRollCarrier {
  serverRollIds?: readonly string[];
}

/**
 * Собирает отметки бросков, вошедших в одну карточку.
 *
 * @param carriers - броски, части урона, итоги целей
 * @returns поле `serverRollIds` для карточки; пусто — серверных бросков нет
 */
export function pickServerRollIds(
  carriers: Iterable<ServerRollCarrier | undefined>,
): { serverRollIds?: string[] } {
  const ids = new Set<string>();

  for (const carrier of carriers) {
    for (const id of carrier?.serverRollIds ?? []) {
      ids.add(id);
    }
  }

  return ids.size > 0 ? { serverRollIds: [...ids] } : {};
}

/**
 * Пишет в консоль, почему сорвалось действие с броском. Отказ сервера человек
 * уже видел уведомлением — о нём молчит.
 *
 * @param error - что пошло не так
 * @param prefix - начало строки консоли
 */
export function reportRollFailure(error: unknown, prefix: string): void {
  if (!(error instanceof RollRefusedError)) {
    console.error(prefix, error);
  }
}

/**
 * Запускает действие с броском, которого никто не ждёт. Сбой не теряется, см.
 * {@link reportRollFailure}.
 *
 * @param action - начатое действие
 */
export function runRollAction(action: Promise<unknown>): void {
  action.catch((error: unknown) => {
    reportRollFailure(error, ROLL_ACTION_LOG_PREFIX);
  });
}
