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

import { promiseTimeout } from '@vueuse/core';

import { useDiceRollerStore } from '@/stores/diceRollerStore';

import { useSystemToastStore } from '../stores/systemToastStore';

/** Сколько формул приложение принимает за одну просьбу */
const FORMULAS_PER_REQUEST = 20;

/** Наибольшая длина подписи броска, которую принимает приложение */
const ROLL_LABEL_MAX_LENGTH = 120;

/** Чем разделены подписи бросков, ушедших одной просьбой */
const ROLL_LABEL_SEPARATOR = '; ';

/**
 * Сколько отметок бросков приложение принимает в одной карточке: лишняя
 * отметка — и карточка не подтверждает ни одного броска
 */
const ROLL_IDS_PER_CARD = 100;

/** Между формулой и итогом в строках чата: «1к6 + 4 = 7» */
export const ROLL_TOTAL_SEPARATOR = ' = ';

/** Строка чата с отметками, не вошедшими в карточку: «Град: кубики» */
const ROLL_IDS_CARD_SUFFIX = ': кубики';

/** Уведомление о том, что сервер бросать отказался */
const ROLL_REFUSED_TOAST = {
  title: 'Бросок не состоялся',
  icon: 'tabler:cube-off',
  color: 'warning',
} as const;

/** Уведомление о том, что отказанный бросок повторится сам */
const ROLL_RETRY_TOAST = {
  // Пачка бросков повторяется вместе — уведомление одно
  id: 'dnd5e-roll-retry',
  title: 'Повторяем бросок',
  description: 'Действие не потеряно: кубики бросим ещё раз через пару секунд.',
  icon: 'tabler:refresh',
  color: 'warning',
} as const;

/** Пояснение в окне броска, которому сервер отказал */
export const ROLL_REFUSED_WINDOW_LABELS = {
  title: 'Кубики не брошены',
  icon: 'tabler:cube-off',
  /** Ничего ещё не выпало: всё в окне можно поменять */
  startOver: 'Ничего не применено. Нажмите кнопку броска ещё раз.',
  /** Попадание уже выпало: меняться условиям броска поздно */
  resume:
    'Часть кубиков уже выпала. Нажмите кнопку ещё раз — бросок продолжится с того же места.',
} as const;

/** Сколько раз повторяется отказанный бросок, прежде чем действие сдаётся */
const ROLL_RETRY_LIMIT = 4;

/** Пауза перед повтором, мс: предел частоты у приложения — за десять секунд */
const ROLL_RETRY_DELAY_MS = 3000;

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
 * Подпись просьбы: подписи её бросков без повторов. Её увидит мастер, если
 * карточки так и не будет.
 *
 * @param batch - броски просьбы
 * @returns подпись; `undefined` — ни у одного броска её нет
 */
function buildBatchLabel(batch: readonly PendingRoll[]): string | undefined {
  const labels = new Set(
    batch.flatMap((entry) => (entry.label ? [entry.label] : [])),
  );

  return (
    [...labels].join(ROLL_LABEL_SEPARATOR).slice(0, ROLL_LABEL_MAX_LENGTH)
    || undefined
  );
}

/**
 * Просит сервер бросить пачку формул.
 *
 * @param batch - броски пачки, не больше {@link FORMULAS_PER_REQUEST}
 */
async function sendBatch(batch: readonly PendingRoll[]): Promise<void> {
  const answer = await useDiceRollerStore().requestRolls(
    batch.map((entry) => entry.formula),
    buildBatchLabel(batch),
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

/**
 * Отправляет броски, накопленные за тик, — вместе, какие бы подписи у них ни
 * были: у спасбросков области подпись называет цель, и просьба на подпись
 * упиралась бы в предел частоты.
 */
function flushPendingRolls(): void {
  const rolls = pendingRolls;

  pendingRolls = [];

  for (let start = 0; start < rolls.length; start += FORMULAS_PER_REQUEST) {
    void sendBatch(rolls.slice(start, start + FORMULAS_PER_REQUEST));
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
      label: label.trim(),
      resolve,
      reject,
    });
  });
}

/**
 * Повторяет отказанный бросок сам, несколько раз с паузой. Годится там, где
 * потерять нечего: ответ на чужой запрос, перезарядка. Если за бросок уже
 * заплачено, нужен `rollPaid` (`rollRepeatOffer.ts`): после повторов он
 * спрашивает человека, а не сдаётся.
 *
 * @param roll - бросок; при повторе зовётся заново
 * @returns что вернул удавшийся бросок
 * @throws RollRefusedError - сервер отказал и после всех повторов
 */
export async function retryRefusedRoll<Result>(
  roll: () => Promise<Result>,
): Promise<Result> {
  for (let attempt = 1; attempt < ROLL_RETRY_LIMIT; attempt++) {
    try {
      return await roll();
    } catch (error) {
      if (!(error instanceof RollRefusedError)) {
        throw error;
      }

      useSystemToastStore().add(ROLL_RETRY_TOAST);

      await promiseTimeout(ROLL_RETRY_DELAY_MS);
    }
  }

  return roll();
}

/** Бросок формулы на сервере */
export type FormulaRoller = (formula: string) => Promise<DiceRollData>;

/** Броски одного нажатия, которые после отказа продолжаются, а не начинаются */
export interface ResumableRolls {
  /** Начинает проход: уже выпавшее отдаётся по порядку, остальное бросается */
  start: () => FormulaRoller;
  /** Выпало ли уже хоть что-то: условия броска менять поздно */
  hasResults: () => boolean;
  /**
   * Ждёт ответа на всё, что ещё летит. Большой залп уходит несколькими
   * просьбами, и отказ одной не отменяет остальных: их кубики надо дождаться и
   * запомнить, иначе повтор бросил бы их заново
   */
  settled: () => Promise<void>;
}

/**
 * Запоминает выпавшее в многошаговом броске (попадание, затем урон). Сервер
 * отказал на полпути — следующий проход берёт прежние кубики: перебросить
 * неудачное попадание отказом нельзя. Формула на том же месте стала другой
 * (сменилась сумма костей цены) — прежний бросок не о ней, и бросается новый.
 *
 * @param roll - бросок формулы
 * @returns броски с памятью
 */
export function createResumableRolls(roll: FormulaRoller): ResumableRolls {
  const results = new Map<
    number,
    { formula: string; rollData: DiceRollData }
  >();

  const flying = new Set<Promise<DiceRollData>>();

  return {
    start: () => {
      let nextIndex = 0;

      return async (formula) => {
        const index = nextIndex;

        nextIndex += 1;

        const known = results.get(index);

        if (known?.formula === formula) {
          return known.rollData;
        }

        const rolling = roll(formula);

        flying.add(rolling);

        try {
          const rollData = await rolling;

          results.set(index, { formula, rollData });

          return rollData;
        } finally {
          flying.delete(rolling);
        }
      };
    },
    hasResults: () => results.size > 0,
    settled: async () => {
      await Promise.allSettled(flying);
    },
  };
}

/** То, что несёт отметки серверных бросков: бросок, часть урона, итог цели */
export interface ServerRollCarrier {
  serverRollIds?: readonly string[];
}

/**
 * Отметки бросков без повторов.
 *
 * @param carriers - броски, части урона, итоги целей
 * @returns отметки по порядку
 */
function listServerRollIds(
  carriers: Iterable<ServerRollCarrier | undefined>,
): string[] {
  const ids = new Set<string>();

  for (const carrier of carriers) {
    for (const id of carrier?.serverRollIds ?? []) {
      ids.add(id);
    }
  }

  return [...ids];
}

/**
 * Собирает отметки бросков, вошедших в одну карточку. Не вошедшие —
 * {@link sendExtraRollCards}.
 *
 * @param carriers - броски, части урона, итоги целей
 * @returns поле `serverRollIds` для карточки; пусто — серверных бросков нет
 */
export function pickServerRollIds(
  carriers: Iterable<ServerRollCarrier | undefined>,
): { serverRollIds?: string[] } {
  const ids = listServerRollIds(carriers).slice(0, ROLL_IDS_PER_CARD);

  return ids.length > 0 ? { serverRollIds: ids } : {};
}

/**
 * Досылает отметки, не вошедшие в карточку итога, отдельными строками: иначе
 * мастер увидел бы честные броски большого залпа как не показанные.
 *
 * @param title - чем действовали
 * @param carriers - те же, что у карточки итога
 * @param send - отправка строки в чат с отметками
 */
export function sendExtraRollCards(
  title: string,
  carriers: Iterable<ServerRollCarrier | undefined>,
  send: (content: string, marks: { serverRollIds: string[] }) => void,
): void {
  const ids = listServerRollIds(carriers);

  for (
    let start = ROLL_IDS_PER_CARD;
    start < ids.length;
    start += ROLL_IDS_PER_CARD
  ) {
    send(`${title}${ROLL_IDS_CARD_SUFFIX}`, {
      serverRollIds: ids.slice(start, start + ROLL_IDS_PER_CARD),
    });
  }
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
