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
    system: {
      ...actor.system,
      currency: { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0, ...coins },
    },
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

    assert.equal(taken.system.currency.gp, 6);
    assert.equal(taken.system.currency.sp, 3);
    assert.equal(actor.system.currency.gp, 10);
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
    const actor = actorWithCoins({});
    const { currency: _currency, ...systemWithoutWallet } = actor.system;

    const given = system.giveCurrencyToEntity(
      { ...actor, system: systemWithoutWallet },
      { pp: 2 },
    );

    assert.deepEqual(given.system.currency, {
      cp: 0,
      sp: 0,
      ep: 0,
      gp: 0,
      pp: 2,
    });
  });

  it('испорченное поле кошелька считается нулём, а не роняет перенос', () => {
    const actor = actorWithCoins({ gp: 'много', sp: 4 });

    assert.deepEqual(system.getEntityCurrency(actor), { sp: 4 });
    assert.equal(system.takeCurrencyFromEntity(actor, { gp: 1 }), null);
  });

  it('кошелёк лежит в system — как у листа персонажа', () => {
    const actor = createActor();
    const given = system.giveCurrencyToEntity(actor, { gp: 3 });

    assert.equal(given.system.currency.gp, actor.system.currency.gp + 3);
    assert.equal('currency' in given, false);
    assert.equal(given.system.abilities, actor.system.abilities);
  });
});
