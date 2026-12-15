import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { createActor, engine } from './scenarios/_fixtures.mjs';

/**
 * Монеты для сундуков и мешков хоста: номиналы, кошелёк сущности, взять и
 * отдать монеты без размена.
 */

const system = new engine.Dnd5eVttSystem();

/**
 * Персонаж с монетами в кошельке.
 *
 * @param {Record<string, number>} coins - монеты поверх пустого кошелька
 * @returns {object} персонаж
 */
function actorWithCoins(coins) {
  const actor = createActor();

  return {
    ...actor,
    currency: { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0, ...coins },
  };
}

describe('монеты для хранилищ', () => {
  it('номиналы — от медной к платиновой', () => {
    assert.deepEqual(
      system.getCurrencyDenominations().map((entry) => entry.id),
      ['cp', 'sp', 'ep', 'gp', 'pp'],
    );
  });

  it('кошелёк отдаёт только положительные номиналы', () => {
    assert.deepEqual(system.getEntityCurrency(actorWithCoins({ gp: 12 })), {
      gp: 12,
    });
  });

  it('забирает монеты и не трогает исходную запись', () => {
    const actor = actorWithCoins({ gp: 10, sp: 3 });
    const taken = system.takeCurrencyFromEntity(actor, { gp: 4 });

    assert.equal(taken.currency.gp, 6);
    assert.equal(taken.currency.sp, 3);
    assert.equal(actor.currency.gp, 10);
  });

  it('не хватает номинала — отказ, без размена', () => {
    const actor = actorWithCoins({ gp: 1 });

    assert.equal(system.takeCurrencyFromEntity(actor, { sp: 5 }), null);
  });

  it('незнакомый номинал и дробь — отказ', () => {
    const actor = actorWithCoins({ gp: 10 });

    assert.equal(system.takeCurrencyFromEntity(actor, { zz: 1 }), null);
    assert.equal(system.giveCurrencyToEntity(actor, { gp: 1.5 }), null);
  });

  it('отдаёт монеты, заводя кошелёк, если его не было', () => {
    const { currency: _currency, ...withoutWallet } = actorWithCoins({});
    const given = system.giveCurrencyToEntity(withoutWallet, { pp: 2 });

    assert.deepEqual(given.currency, { cp: 0, sp: 0, ep: 0, gp: 0, pp: 2 });
  });
});
