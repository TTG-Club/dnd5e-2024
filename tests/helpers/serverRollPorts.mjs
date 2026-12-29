/**
 * Броски на сервере для настоящих функций клиента, запущенных в тесте:
 * кубики берутся из роллера теста, а ответ приходит промисом — как в
 * приложении.
 */

import * as rollVisibility from '../../src/client/composables/rollVisibility.ts';

/** Отказ сервера бросать: тест бросает его из роллера сам */
export class RollRefusedError extends Error {
  name = 'RollRefusedError';
}

/**
 * Память выпавшего в многошаговом броске — как у `createResumableRolls`.
 *
 * @param {Function} roll - бросок формулы
 * @returns {object} броски с памятью
 */
function createResumableRolls(roll) {
  const results = new Map();

  return {
    start: () => {
      let nextIndex = 0;

      return async (formula) => {
        const index = nextIndex;

        nextIndex += 1;

        const result = results.get(index) ?? (await roll(formula));

        results.set(index, result);

        return result;
      };
    },
    hasResults: () => results.size > 0,
    settled: () => Promise.resolve(),
  };
}

/**
 * Роллер теста: стор окна или композабл.
 *
 * @param {object} ports - порты окружения
 * @returns {{ parseAndRoll: Function } | undefined} роллер
 */
function findRoller(ports) {
  return ports.diceRollerStore ?? ports.useDiceRollerStore?.();
}

/**
 * Дополняет порты бросками на сервере и видимостью броска. Своё, заданное
 * тестом, не трогает.
 *
 * @param {object} ports - порты окружения; меняются на месте
 */
export function addServerRollPorts(ports) {
  // `then`, а не готовое значение: сбой роллера обязан стать отказом промиса
  ports.rollOnServer ??= (formula) =>
    Promise.resolve().then(() => findRoller(ports).parseAndRoll(formula));

  ports.rollWindowFormula ??= (formula) => ports.rollOnServer(formula);

  ports.pickServerRollIds ??= (carriers) => {
    const serverRollIds = [
      ...new Set([...carriers].flatMap((entry) => entry?.serverRollIds ?? [])),
    ];

    return serverRollIds.length > 0 ? { serverRollIds } : {};
  };

  // Ошибка действия не глотается: тест обязан упасть
  ports.runRollAction ??= (action) => {
    void action;
  };

  ports.reportRollFailure ??= (error, prefix) => {
    (ports.console ?? console).error(prefix, error);
  };

  // Видимость броска — настоящая: функции чистые
  for (const [name, handler] of Object.entries(rollVisibility)) {
    ports[name] ??= handler;
  }

  ports.RollRefusedError ??= RollRefusedError;
  ports.createResumableRolls ??= createResumableRolls;

  // Отказов у фикстур нет — повторять нечего; залп в карточку помещается
  ports.retryRefusedRoll ??= (roll) => roll();
  ports.rollPaid ??= (roll) => roll();
  ports.offerRollRepeat ??= (action) => action();

  ports.sendExtraRollTexts ??= () => {};

  // Строка чата о броске — в чат теста, с видимостью и отметками
  ports.sendRollText ??= (content, options = {}) => {
    const chatStore = ports.useChatStore?.() ?? ports.chatStore;

    chatStore.sendMessage(content, 'text', undefined, undefined, {
      ...ports.buildTextVisibilityOptions(
        options.visibility ?? ports.readRollVisibility(chatStore),
      ),
      ...ports.pickServerRollIds(options.rolls ?? []),
    });
  };

  // Случайных типов урона у фикстур нет
  ports.rollPaidDamageTypeChoices ??= () =>
    Promise.resolve({ picks: new Map(), rolls: [] });

  // Костей при наложении у фикстур нет: эффекты ложатся, а каст доводится сразу
  ports.rollsOnApply ??= () => false;

  ports.rollApplyTimeFormulas ??= (effects) =>
    Promise.resolve({ effects: [...effects], rolls: [] });

  ports.completeWithApplyTimeRolls ??= (spell, complete) => complete(spell);

  ports.planCastDice ??= () => ({
    targetIds: [],
    roll: () => Promise.resolve(),
  });

  ports.runWithApplyTimeRolls ??= (_spell, _options, proceed) =>
    proceed(new Map());

  ports.refuseBrowserRoll ??= undefined;

  // Цель за время броска у фикстур не меняется
  ports.rememberCastRoll ??= () => ({});

  ports.resolveContextTarget ??= (context) =>
    ports.resolveSelectedAttackTarget(context.actors);
}
