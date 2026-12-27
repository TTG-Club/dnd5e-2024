import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { createActor, engine, withHp } from './scenarios/_fixtures.mjs';

/**
 * Хиты персонажа — числа. Запись с другими хитами сервер отклоняет, и прежние
 * остаются; лист старого мира чинится при загрузке, чтобы его можно было
 * сохранить.
 */

const system = new engine.Dnd5eVttSystem();

/**
 * Персонаж с хитами как в записи.
 *
 * @param {unknown} hitPoints - раздел хитов
 * @returns {object} персонаж
 */
function heroWith(hitPoints) {
  const hero = withHp(createActor, 10, {}, 20);

  hero.system.hitPoints = hitPoints;

  return hero;
}

describe('хиты персонажа в записи', () => {
  it('числа и отсутствующие поля принимаются', () => {
    for (const hitPoints of [
      { current: 5, max: 20, temp: 0 },
      { current: 0, max: 20 },
      undefined,
    ]) {
      assert.doesNotThrow(() => system.validateActor(heroWith(hitPoints)));
    }

    // Модуль и недописанный лист могут не нести раздела правил вовсе
    assert.doesNotThrow(() => system.validateActor({ id: 'x', name: 'x' }));
  });

  it('не число — запись отклоняется', () => {
    for (const hitPoints of [
      { current: '5', max: 20, temp: 0 },
      { current: 5, max: Number.NaN, temp: 0 },
      { current: 5, max: Number.POSITIVE_INFINITY, temp: 0 },
      { current: 5, max: 20, temp: null },
      { current: { value: 5 }, max: 20 },
      '5',
      null,
    ]) {
      assert.throws(
        () => system.validateActor(heroWith(hitPoints)),
        /должны быть числами/u,
        JSON.stringify(hitPoints),
      );
    }
  });

  it('лист старого мира чинится при загрузке и дальше сохраняется', () => {
    const cases = [
      [
        { current: '7', max: '20', temp: '3' },
        { current: 7, max: 20, temp: 3 },
      ],
      [
        { current: 'много', max: 20, temp: null },
        { current: 20, max: 20, temp: 0 },
      ],
      [
        { current: 5, max: 20 },
        { current: 5, max: 20 },
      ],
      ['7', { current: 10, max: 10, temp: 0 }],
    ];

    for (const [recorded, repaired] of cases) {
      const hero = heroWith(recorded);

      system.normalizeActor(hero);
      assert.deepEqual(hero.system.hitPoints, repaired);
      assert.doesNotThrow(() => system.validateActor(hero));
    }
  });

  it('лист из старой выгрузки чинится при создании, исходный не меняется', () => {
    const hero = heroWith({ current: '7', max: '20', temp: '3' });
    const created = system.normalizeActorData(hero);

    assert.deepEqual(created.system.hitPoints, {
      current: 7,
      max: 20,
      temp: 3,
    });

    assert.equal(hero.system.hitPoints.current, '7');
    assert.doesNotThrow(() => system.validateActor(created));
  });
});
