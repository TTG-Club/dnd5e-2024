import assert from 'node:assert/strict';

import { beforeEach, describe, it } from 'vitest';

import { loadClientModules } from './helpers/clientModules.mjs';

/**
 * Кости цены выпали, а действие не состоялось: их нельзя перебросить ни
 * закрытием окна, ни перезагрузкой страницы.
 */

const STORAGE_KEY = 'dnd5e:unpaid-hit-dice';

/** Цена: две кости */
const TWO_DICE = [{ count: 2, sides: 6 }];

/** Мир и хранилище браузера: переживают «перезагрузку» */
const browser = { worldId: 'world', stored: new Map(), isClosed: false };

globalThis.window = {
  localStorage: {
    getItem: (key) => {
      if (browser.isClosed) {
        throw new Error('Хранилище закрыто');
      }

      return browser.stored.get(key) ?? null;
    },
    setItem: (key, value) => {
      if (browser.isClosed) {
        throw new Error('Хранилище закрыто');
      }

      browser.stored.set(key, value);
    },
  },
};

/** Загружает страницу заново: память вкладки пуста */
function openPage() {
  return loadClientModules(
    `
      export * from './src/client/composables/unpaidHitDice.ts';
      export { createDiceGroups } from './src/client/composables/serverDice.ts';
    `,
    {
      '@/stores/worldStore': {
        useWorldStore: () => ({ currentWorld: { id: browser.worldId } }),
      },
      'stores/systemToastStore': { useSystemToastStore: () => ({}) },
    },
  );
}

/**
 * Бросает кости цены на странице.
 *
 * @param {object} page - загруженная страница
 * @param {number[]} values - что выпадет, если бросать
 * @param {object[]} [hitDice] - кости
 * @returns {Promise<{ values: number[], marks: string[], rolls: number }>} что
 *   досталось и сколько раз бросали
 */
async function roll(page, values, hitDice = TWO_DICE) {
  let rolls = 0;

  const dice = await page.rollUnpaidHitDice('mage|bolt', hitDice, () => {
    rolls += 1;

    return Promise.resolve(page.createDiceGroups(values, ['roll-1']));
  });

  const random = dice.createRandom();

  return {
    values: values.map(() => random()),
    marks: dice.serverRollIds,
    rolls,
  };
}

describe('неоплаченные кости цены', () => {
  beforeEach(() => {
    browser.worldId = 'world';
    browser.stored = new Map();
    browser.isClosed = false;
  });

  it('перезагрузка страницы их не перебрасывает', async () => {
    await roll(await openPage(), [0.1, 0.2]);

    const again = await roll(await openPage(), [0.8, 0.9]);

    assert.deepEqual(again, {
      values: [0.1, 0.2],
      marks: ['roll-1'],
      rolls: 0,
    });
  });

  it('оплачены — следующее действие бросает новые, и после перезагрузки тоже', async () => {
    const page = await openPage();

    await roll(page, [0.1, 0.2]);
    page.forgetPaidHitDice('mage|bolt');

    const next = await roll(await openPage(), [0.8, 0.9]);

    assert.deepEqual(next.values, [0.8, 0.9]);
    assert.equal(next.rolls, 1);
  });

  it('копия мира с теми же персонажами чужих костей не получает', async () => {
    await roll(await openPage(), [0.1, 0.2]);
    browser.worldId = 'copy';

    assert.equal((await roll(await openPage(), [0.8, 0.9])).rolls, 1);
  });

  it('отказ сервера не запоминается', async () => {
    const page = await openPage();

    await assert.rejects(
      page.rollUnpaidHitDice('mage|bolt', TWO_DICE, () =>
        Promise.reject(new Error('Слишком часто')),
      ),
    );

    assert.equal((await roll(page, [0.8, 0.9])).rolls, 1);
  });

  it('хранилище закрыто — помнит вкладка', async () => {
    browser.isClosed = true;

    const page = await openPage();

    await roll(page, [0.1, 0.2]);

    assert.deepEqual((await roll(page, [0.8, 0.9])).values, [0.1, 0.2]);
  });

  it('испорченная запись не мешает ни действию, ни соседним записям', async () => {
    await roll(await openPage(), [0.1, 0.2]);

    const stored = JSON.parse(browser.stored.get(STORAGE_KEY));

    browser.stored.set(
      STORAGE_KEY,
      JSON.stringify({ чужая: { values: 'x' }, ...stored }),
    );

    assert.equal((await roll(await openPage(), [0.8, 0.9])).rolls, 0);

    // Число костей не то: движку их не хватило бы
    const three = [{ count: 3, sides: 6 }];

    assert.equal(
      (await roll(await openPage(), [0.7, 0.8, 0.9], three)).rolls,
      1,
    );

    browser.stored.set(STORAGE_KEY, 'не json');
    assert.equal((await roll(await openPage(), [0.8, 0.9])).rolls, 1);
  });

  it('хранит не больше ста последних', async () => {
    const page = await openPage();

    for (let index = 0; index < 105; index += 1) {
      await page.rollUnpaidHitDice(`mage|${index}`, TWO_DICE, () =>
        Promise.resolve(page.createDiceGroups([0.1, 0.2])),
      );
    }

    const keys = Object.keys(JSON.parse(browser.stored.get(STORAGE_KEY)));

    assert.equal(keys.length, 100);
    assert.match(keys.at(-1), /mage\|104/u);
  });
});
