/**
 * Кости движка, брошенные на сервере: формула урона, одна кость под шанс или
 * случайный выбор и источник случайности из выпавшего.
 *
 * Движок считает исход чистой функцией с источником случайности в [0, 1).
 * Здесь кости бросаются заранее, а движку отдаётся уже выпавшее — он приходит
 * к тем же числам, что показал сервер.
 *
 * @module client/composables/serverDice
 */

import type { FormulaRoller } from './serverRolls';

import { useChatStore } from '@/stores/chatStore';
import {
  rollDamageFormula,
  toRandomValue,
  toRollableFormula,
} from '@vtt/shared/system/dnd.js';

import { remindWaitingRolls } from './rollRepeatOffer';
import { readRollVisibility, withRollVisibility } from './rollVisibility';
import { pickServerRollIds, rollOnServer, runRollAction } from './serverRolls';

/** Граней у кости на проценты */
const PERCENT_DIE_SIDES = 100;

/** Итог формулы и отметки сервера для карточки */
export interface ServerFormulaRoll {
  /** Итог */
  total: number;
  /** Отметки серверного броска; нет — кости не бросались */
  serverRollIds?: string[];
}

/** Одна брошенная кость */
export interface ServerDie extends ServerFormulaRoll {
  /** Источник случайности движка: приводит его к выпавшей грани */
  random: () => number;
}

/**
 * Источник случайности из заранее брошенного: отдаёт числа по порядку. Просят
 * больше, чем бросили, — ошибка: добросить в браузере нельзя.
 *
 * @param values - числа в [0, 1)
 * @returns источник случайности
 */
function createRandomSequence(values: readonly number[]): () => number {
  let index = 0;

  return () => {
    const value = values[index];

    if (value === undefined) {
      throw new Error('Движку нужно больше костей, чем бросил сервер');
    }

    index += 1;

    return value;
  };
}

/**
 * Бросает на сервере формулу так, как её понимает движок. Формула без костей
 * считается сразу и сервер не беспокоит.
 *
 * @param formula - формула без `@`-токенов
 * @param label - что бросают
 * @param roll - бросок формулы; нет — обычный бросок на сервере
 * @returns итог и отметки броска
 */
export async function rollEngineFormula(
  formula: string,
  label: string,
  roll: FormulaRoller = (rollable) => rollOnServer(rollable, label),
): Promise<ServerFormulaRoll> {
  const rollable = toRollableFormula(formula);

  if (rollable === null) {
    return { total: rollDamageFormula(formula).total };
  }

  const rollData = await roll(rollable);

  return { total: rollData.total, ...pickServerRollIds([rollData]) };
}

/**
 * Бросает на сервере одну кость.
 *
 * @param sides - грани: число вариантов случайного выбора либо 100
 * @param label - что решает кость
 * @returns выпавшее и источник случайности для движка
 */
export async function rollDieOnServer(
  sides: number,
  label: string,
): Promise<ServerDie> {
  const roll = await rollOnServer(`1к${sides}`, label);

  return {
    total: roll.total,
    random: () => toRandomValue(roll.total, sides),
    ...pickServerRollIds([roll]),
  };
}

/**
 * Бросает на сервере проценты — шанс провала или срабатывания.
 *
 * @param label - что решает бросок
 * @returns выпавшее и источник случайности для движка
 */
export function rollPercentOnServer(label: string): Promise<ServerDie> {
  return rollDieOnServer(PERCENT_DIE_SIDES, label);
}

/** Группа одинаковых костей */
export interface DiceGroupRequest {
  /** Число костей */
  count: number;
  /** Грани */
  sides: number;
}

/** Выпавшие группы костей */
export interface ServerDiceGroups {
  /** Выпавшее числами в [0, 1), в порядке костей */
  values: readonly number[];
  /**
   * Источник случайности движка: каждый раз с первой кости — считать исход по
   * одним и тем же костям можно сколько угодно
   */
  createRandom: () => () => number;
  /** Отметки серверных бросков */
  serverRollIds?: string[];
}

/**
 * Собирает группы костей из уже выпавшего.
 *
 * @param values - выпавшее числами в [0, 1), в порядке костей
 * @param serverRollIds - отметки серверных бросков
 * @returns источник случайности и отметки бросков
 */
export function createDiceGroups(
  values: readonly number[],
  serverRollIds?: string[],
): ServerDiceGroups {
  return {
    values,
    createRandom: () => createRandomSequence(values),
    ...(serverRollIds ? { serverRollIds } : {}),
  };
}

/**
 * Бросает на сервере группы костей и собирает из каждой выпавшей кости
 * источник случайности для движка — в том же порядке.
 *
 * @param groups - группы костей
 * @param label - что бросают
 * @returns источник случайности и отметки бросков
 */
export async function rollDiceGroupsOnServer(
  groups: readonly DiceGroupRequest[],
  label: string,
): Promise<ServerDiceGroups> {
  const rolls = await Promise.all(
    groups.map(({ count, sides }) => rollOnServer(`${count}к${sides}`, label)),
  );

  const values = rolls.flatMap((roll) =>
    roll.dice.flatMap((group) =>
      group.values.map((value) => toRandomValue(value, group.sides)),
    ),
  );

  return createDiceGroups(values, pickServerRollIds(rolls).serverRollIds);
}

/** Действия, чьи кости сейчас бросает сервер */
const rollingActions = new Set<string>();

/**
 * Бросает кости действия, если такие же ещё не летят: пока сервер отвечает,
 * двойной щелчок не должен дать второго действия. Прежние кости застряли на
 * отказе сервера — напоминает о плашке.
 *
 * @param key - чем действие отличается от других
 * @param roll - бросок
 * @returns выпавшее; `null` — это же действие уже бросает
 */
export function rollDiceOnce<Dice>(
  key: string,
  roll: () => Promise<Dice>,
): Promise<Dice> | null {
  if (rollingActions.has(key)) {
    remindWaitingRolls();

    return null;
  }

  rollingActions.add(key);

  return roll().finally(() => {
    rollingActions.delete(key);
  });
}

/**
 * Бросает кости действия ({@link rollDiceOnce}) и продолжает его. Продолжение
 * идёт уже без защиты от повтора: оно вправе бросить следующие кости. Кому
 * видно действие, решает момент нажатия: пока сервер бросал, переключатели чата
 * могли сменить.
 *
 * @param key - чем действие отличается от других
 * @param roll - бросок
 * @param proceed - продолжение с выпавшим, синхронное
 * @param onAbandon - действия не будет: бросок сорвался или такой уже идёт
 */
export function runWithServerDice<Dice>(
  key: string,
  roll: () => Promise<Dice>,
  proceed: (dice: Dice) => void,
  onAbandon?: () => void,
): void {
  const chatStore = useChatStore();
  const visibility = readRollVisibility(chatStore);
  const rolling = rollDiceOnce(key, roll);

  if (!rolling) {
    onAbandon?.();

    return;
  }

  runRollAction(
    rolling.then(
      (dice) =>
        withRollVisibility(chatStore, visibility, () => {
          proceed(dice);
        }),
      (error: unknown) => {
        onAbandon?.();

        throw error;
      },
    ),
  );
}

/**
 * Сколько повтор того же нажатия не считается новым действием, мс. Ответ
 * сервера на событие правил клиент не ждёт, и занять кнопку больше нечем
 */
const REPEATED_PRESS_MS = 500;

/** Когда действие нажали в последний раз, мс */
const lastPresses = new Map<string, number>();

/**
 * Повтор ли это только что сделанного нажатия: двойной щелчок по кнопке,
 * которая отдаёт кости серверу, не должен дать второго действия.
 *
 * @param key - чем действие отличается от других
 * @returns `true`, если нажатие надо пропустить
 */
export function isRepeatedPress(key: string): boolean {
  const now = Date.now();

  for (const [pressedKey, pressedAt] of lastPresses) {
    if (now - pressedAt >= REPEATED_PRESS_MS) {
      lastPresses.delete(pressedKey);
    }
  }

  if (lastPresses.has(key)) {
    return true;
  }

  lastPresses.set(key, now);

  return false;
}
