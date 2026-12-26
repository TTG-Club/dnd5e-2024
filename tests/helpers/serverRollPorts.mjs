/**
 * Броски на сервере для настоящих функций клиента, запущенных в тесте:
 * кубики берутся из роллера теста, а ответ приходит промисом — как в
 * приложении.
 */

import {
  readRollVisibility,
  withRollVisibility,
} from '../../src/client/composables/rollVisibility.ts';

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
  ports.readRollVisibility ??= readRollVisibility;
  ports.withRollVisibility ??= withRollVisibility;
}
