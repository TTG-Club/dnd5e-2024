import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { loadClientModules, settled } from './helpers/clientModules.mjs';

/**
 * Плашка «кубики не брошены»: на паузе повторяется только то, что идёт и на
 * паузе, выход из мира отпускает всех, а занятое действие напоминает о плашке.
 */

/**
 * Настоящее предложение повторить с подменённым столом.
 *
 * @returns {Promise<object>} помощники, стол и журналы
 */
async function loadOffer() {
  const table = { prompts: [], toasts: [], canPerformActions: true };

  const modules = await loadClientModules(
    `
      export * from './src/client/composables/rollRepeatOffer.ts';
      export { rollDiceOnce } from './src/client/composables/serverDice.ts';
      export { RollRefusedError } from './src/client/composables/serverRolls.ts';
    `,
    {
      '@/stores/worldStore': {
        useWorldStore: () => ({ canPerformActions: table.canPerformActions }),
      },
      '@/stores/diceRollerStore': {},
      '@vueuse/core': { promiseTimeout: () => Promise.resolve() },
      'stores/systemToastStore': {
        useSystemToastStore: () => ({
          add: ({ title }) => table.toasts.push(title),
        }),
      },
      '@/stores/actionPromptStore': {
        useActionPromptStore: () => ({
          addPrompt: (prompt) => {
            if (!table.prompts.some(({ id }) => id === prompt.id)) {
              table.prompts.push(prompt);
            }
          },
          removePrompt: (id) => {
            table.prompts = table.prompts.filter((prompt) => prompt.id !== id);
          },
        }),
      },
    },
  );

  let isRefusing = true;

  /** Бросок, которому сервер отказывает, пока не разрешат */
  const roll = () =>
    isRefusing
      ? Promise.reject(new modules.RollRefusedError('отказ'))
      : Promise.resolve('выпало');

  /**
   * Предлагает повтор и записывает исход.
   *
   * @param {object} options - чем бросок отличается от других
   * @returns {{ result: string }} исход: `ждёт`, `выпало` или `потерян`
   */
  function offer(options) {
    const outcome = { result: 'ждёт' };

    modules.offerRollRepeat(roll, options).then(
      (result) => {
        outcome.result = result;
      },
      () => {
        outcome.result = 'потерян';
      },
    );

    return outcome;
  }

  return {
    modules,
    table,
    offer,
    allowRolls: () => {
      isRefusing = false;
    },
    clickRepeat: async () => {
      table.prompts[0].actions[0].onClick();
      await settled();
    },
  };
}

describe('плашка повтора броска', () => {
  it('на паузе повторяется отдых, а бой остаётся ждать на плашке', async () => {
    const { table, offer, allowRolls, clickRepeat } = await loadOffer();
    const rest = offer({ worksOnPause: true });
    const fight = offer();

    await settled();
    table.canPerformActions = false;
    allowRolls();
    await clickRepeat();

    assert.equal(rest.result, 'выпало');
    assert.equal(fight.result, 'ждёт');
    assert.equal(table.prompts.length, 1);
    assert.deepEqual(table.toasts, ['Игра на паузе']);

    table.canPerformActions = true;
    await clickRepeat();
    assert.equal(fight.result, 'выпало');
    assert.deepEqual(table.prompts, []);
  });

  it('выход из мира отпускает ждущих и освобождает действие', async () => {
    const { modules, table, offer, allowRolls } = await loadOffer();

    const stuck = modules.rollDiceOnce('каст', () =>
      modules.offerRollRepeat(() =>
        Promise.reject(new modules.RollRefusedError('отказ')),
      ),
    );

    const outcome = stuck.catch(() => 'потерян');
    const other = offer();

    await settled();

    // То же действие ещё раз: кости не летят, но и молчания нет
    assert.equal(
      modules.rollDiceOnce('каст', () => assert.fail('бросать нельзя')),
      null,
    );

    assert.deepEqual(table.toasts, ['Кубики ещё ждут']);

    modules.abandonWaitingRolls();
    assert.equal(await outcome, 'потерян');
    await settled();
    assert.equal(other.result, 'потерян');
    assert.deepEqual(table.prompts, []);

    allowRolls();

    assert.equal(
      await modules.rollDiceOnce('каст', () => Promise.resolve('новый')),
      'новый',
    );
  });

  it('из мира вышли во время автоповторов — в новом мире плашки нет', async () => {
    const { modules, table, offer } = await loadOffer();
    const outcome = offer();

    modules.abandonWaitingRolls();
    await settled();

    assert.equal(outcome.result, 'потерян');
    assert.deepEqual(table.prompts, []);
  });

  it('двойной щелчок, пока сервер отвечает, уведомлений не даёт', async () => {
    const { modules, table } = await loadOffer();

    const rolling = modules.rollDiceOnce('каст', () =>
      Promise.resolve('выпало'),
    );

    assert.equal(
      modules.rollDiceOnce('каст', () => assert.fail('второй бросок')),
      null,
    );

    assert.deepEqual(table.toasts, []);
    await rolling;
  });
});
