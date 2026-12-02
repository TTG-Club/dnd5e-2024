import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { createCreature, engine } from './scenarios/_fixtures.mjs';

/**
 * Инициатива существа: `initiativeBonus` — добавка СВЕРХ Ловкости. У части
 * существ компендиума в ней записан итог статблока, и Ловкость считалась
 * дважды (волк +4 вместо +2). Нормализация существа восстанавливает добавку
 * по итогу, а лист, полоса боя и серверный бросок считают одно и то же.
 */

/**
 * Волк, каким его привёз пак: Ловкость 15, итог «+2», добавка 2.
 *
 * @param {object} systemOverrides - поля `system`
 * @returns {object} существо
 */
function packWolf(systemOverrides = {}) {
  const wolf = createCreature();

  wolf.system = {
    ...wolf.system,
    abilities: { ...wolf.system.abilities, dexterity: 15 },
    initiative: { label: '12', value: '+2' },
    initiativeBonus: 2,
    ...systemOverrides,
  };

  return wolf;
}

describe('инициатива существа', () => {
  it('волк из пака: добавка становится 0, инициатива +2 везде', () => {
    const wolf = packWolf();

    engine.normalizeCreature(wolf);

    assert.equal(wolf.system.initiativeBonus, 0);

    const system = new engine.Dnd5eVttSystem();

    // Серверный бросок и полоса боя берут модификатор из этого хука
    assert.equal(system.getInitiativeModifier(wolf), 2);
    assert.equal(engine.resolveActorStats(wolf).initiative, 2);
  });

  it('нормализация идемпотентна', () => {
    const wolf = packWolf();

    engine.normalizeCreature(wolf);
    engine.normalizeCreature(wolf);

    assert.equal(wolf.system.initiativeBonus, 0);
  });

  it('настоящая добавка сходится с итогом и остаётся', () => {
    // Шпион: Ловкость 15 (+2) и бонус мастерства 2 к инициативе — итог «+4»
    const spy = packWolf({
      initiative: { label: '14', value: '+4' },
      initiativeBonus: 2,
    });

    engine.normalizeCreature(spy);

    assert.equal(spy.system.initiativeBonus, 2);
    assert.equal(engine.resolveActorStats(spy).initiative, 4);
  });

  it('итог в добавке у существа с мастерством к инициативе', () => {
    const spy = packWolf({
      initiative: { label: '14', value: '+4' },
      initiativeBonus: 4,
    });

    engine.normalizeCreature(spy);

    assert.equal(spy.system.initiativeBonus, 2);
    assert.equal(engine.resolveActorStats(spy).initiative, 4);
  });

  it('правка мастера после импорта не откатывается', () => {
    // Мастер поднял добавку до 3: итог статблока устарел, но добавка — его
    const wolf = packWolf({ initiativeBonus: 3 });

    engine.normalizeCreature(wolf);

    assert.equal(wolf.system.initiativeBonus, 3);
  });

  it('без добавки она берётся из итога, отрицательный итог читается', () => {
    const slow = packWolf({
      abilities: { ...createCreature().system.abilities, dexterity: 8 },
      initiative: { label: '9', value: '−1' },
      initiativeBonus: undefined,
    });

    engine.normalizeCreature(slow);

    assert.equal(slow.system.initiativeBonus, 0);
    assert.equal(engine.resolveActorStats(slow).initiative, -1);
  });

  it('без итога статблока ничего не меняется', () => {
    const wolf = packWolf({ initiative: undefined, initiativeBonus: 2 });

    engine.normalizeCreature(wolf);

    assert.equal(wolf.system.initiativeBonus, 2);
  });

  it('итог для окна настройки сходится с формулой листа', () => {
    assert.deepEqual(engine.buildCreatureInitiativeSummary(15, 1), {
      label: '13',
      value: '+3',
    });

    assert.deepEqual(engine.buildCreatureInitiativeSummary(6, 0), {
      label: '8',
      value: '-2',
    });
  });

  it('сверка одна: мастер поднял Ловкость — добавка не «чинится»', () => {
    // Ловкость 10, добавка 2, итог «+2» — сходится, сверка ставит флаг
    const scout = packWolf({
      abilities: { ...createCreature().system.abilities, dexterity: 10 },
      initiative: { label: '12', value: '+2' },
      initiativeBonus: 2,
    });

    engine.normalizeCreature(scout);

    assert.equal(scout.system.initiativeBonusChecked, true);
    assert.equal(scout.system.initiativeBonus, 2);

    // Мастер поднял Ловкость до 14; итог статблока следует за правкой
    scout.system.abilities.dexterity = 14;
    engine.normalizeCreature(scout);

    assert.equal(scout.system.initiativeBonus, 2);
    assert.equal(engine.resolveActorStats(scout).initiative, 4);
    assert.deepEqual(scout.system.initiative, { label: '14', value: '+4' });

    // Перезагрузка мира — та же нормализация ещё раз: ничего не меняется
    const reloaded = structuredClone(scout);

    engine.normalizeCreature(reloaded);

    assert.equal(reloaded.system.initiativeBonus, 2);
    assert.deepEqual(reloaded.system, scout.system);
  });

  it('после сверки правка добавки мастером не откатывается', () => {
    const wolf = packWolf();

    engine.normalizeCreature(wolf);
    assert.equal(wolf.system.initiativeBonus, 0);

    // Мастер записал добавку, равную старому итогу: прежнее правило приняло
    // бы её за ошибку пака
    wolf.system.initiativeBonus = 2;
    engine.normalizeCreature(wolf);

    assert.equal(wolf.system.initiativeBonus, 2);
    assert.equal(engine.resolveActorStats(wolf).initiative, 4);
  });

  it('волк из пака по-прежнему +2, итог статблока сходится', () => {
    const wolf = packWolf();

    engine.normalizeCreature(wolf);
    engine.normalizeCreature(wolf);

    assert.equal(engine.resolveActorStats(wolf).initiative, 2);
    assert.deepEqual(wolf.system.initiative, { label: '12', value: '+2' });
  });
});
