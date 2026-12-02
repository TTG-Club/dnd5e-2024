import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { loadEngineBundle } from './helpers/engineBundle.mjs';

/**
 * Пороги правил D&D на сценах в разных единицах (VTTG 0.9.943).
 *
 * Система называет клетку правил (`getRulesCellSize`, 5 футов), и на сцене
 * 1,5 м на клетку все пороги в клетках совпадают со сценой 5 фт на клетку:
 * пересчёт идёт общим правилом совпадения клеток ядра, а не точным `0,3048`.
 * На сцене в футах числа как раньше; на сцене 2 м на клетку пересчёт точный;
 * своя единица системы без коэффициента — числа как есть.
 */

// Как в остальных тестах: движок собирается один раз на файл

const engine = await loadEngineBundle(`
  export * from './src/engine/index.ts';
  export {
    convertRulesDistance,
    convertSceneDistanceToRules,
    querySystemRulesDistance,
  } from '@vtt/shared';
`);

/** Сцена в футах: 5 футов на клетку */
const FEET = { units: 'ft', scale: 5 };

/** Сцена в метрах: 1,5 м на клетку — та же клетка правил */
const METERS = { units: 'm', scale: 1.5 };

/** Сцена 2 м на клетку — клетка заметно больше клетки правил */
const TWO_METERS = { units: 'm', scale: 2 };

/** Своя единица системы без коэффициента к встроенным */
const HEXES = { units: 'hex', scale: 1 };

/**
 * Порог правил в клетках сцены.
 *
 * @param {number} feet - порог, футы правил
 * @param {object} grid - сетка сцены
 * @returns {number} клеток
 */
function cellsOf(feet, grid) {
  return engine.toSceneFeetLimit(feet, grid) / grid.scale;
}

/** Пороги D&D, которые должны лечь в целое число клеток: футы → клетки */
const RULES_THRESHOLDS = [
  ['досягаемость 5 фт', 5, 1],
  ['разбег 10 фт', 10, 2],
  ['аура 10 фт', 10, 2],
  ['метательное 20 фт', 20, 4],
  ['свет факела 20/40 фт', 40, 8],
  ['ход 30 фт', 30, 6],
  ['тёмное зрение 60 фт', 60, 12],
  ['метательное дальнее 60 фт', 60, 12],
  ['рывок 60 фт', 60, 12],
  ['длинный лук 600 фт', 600, 120],
];

describe('клетка правил системы', () => {
  it('система называет клетку правил 5 футов вместе с единицей', () => {
    const system = new engine.Dnd5eVttSystem();

    assert.equal(system.getRulesCellSize(), 5);

    assert.deepEqual(engine.querySystemRulesDistance(system), {
      unit: 'ft',
      cellSize: 5,
    });
  });
});

describe('пороги правил в клетках сцены', () => {
  for (const [name, feet, cells] of RULES_THRESHOLDS) {
    it(`${name}: ${cells} клеток и в футах, и на 1,5 м`, () => {
      assert.equal(cellsOf(feet, FEET), cells);
      assert.equal(cellsOf(feet, METERS), cells);
    });
  }

  it('на 2 м на клетку пересчёт точный', () => {
    assert.equal(engine.toSceneFeetLimit(30, TWO_METERS), 9.144);
    assert.equal(engine.toSceneFeetLimit(5, TWO_METERS), 1.524);
  });

  it('своя единица без коэффициента — число как есть', () => {
    assert.equal(engine.toSceneFeetLimit(30, HEXES), 30);
  });

  it('обратный пересчёт: клетки сцены — те же футы правил', () => {
    assert.equal(engine.toRulesFeet(3, METERS), 10);
    assert.equal(engine.toRulesFeet(18, METERS), 60);
    assert.equal(engine.toRulesFeet(10, FEET), 10);
    assert.equal(engine.toRulesFeet(3.048, TWO_METERS), 10);
  });
});

describe('удар и дальность на сцене 1,5 м совпадают с футами', () => {
  const dagger = {
    name: 'Кинжал',
    description: [],
    attackBonus: 4,
    rangeType: 'melee',
    distanceUnit: 'ft',
  };

  const thrown = {
    name: 'Метательный кинжал',
    description: [],
    attackBonus: 4,
    rangeType: 'ranged',
    range: { normal: 20, long: 60 },
    distanceUnit: 'ft',
  };

  for (const [grid, label] of [
    [FEET, 'фт'],
    [METERS, 'м'],
  ]) {
    const cell = grid.scale;

    it(`досягаемость: соседняя клетка да, через клетку нет (${label})`, () => {
      assert.equal(
        engine.checkCreatureActionRange(dagger, cell, grid).allowed,
        true,
      );

      assert.equal(
        engine.checkCreatureActionRange(dagger, 2 * cell, grid).allowed,
        false,
      );
    });

    it(`метательное 20/60: 4 клетки — обычная, 5 — помеха, 13 — вне (${label})`, () => {
      assert.deepEqual(
        engine.checkCreatureActionRange(thrown, 4 * cell, grid),
        {
          allowed: true,
          disadvantage: false,
        },
      );

      assert.deepEqual(
        engine.checkCreatureActionRange(thrown, 5 * cell, grid),
        {
          allowed: true,
          disadvantage: true,
        },
      );

      assert.equal(
        engine.checkCreatureActionRange(thrown, 12 * cell, grid).allowed,
        true,
      );

      assert.equal(
        engine.checkCreatureActionRange(thrown, 13 * cell, grid).allowed,
        false,
      );
    });
  }
});

describe('путь и падение в футах правил', () => {
  it('десять клеток пути — 50 футов и на 1,5 м', () => {
    assert.equal(engine.countSceneRangeSteps(10 * 1.5, 5, METERS), 10);
    assert.equal(engine.countSceneRangeSteps(10 * 5, 5, FEET), 10);
  });

  it('падение с четырёх клеток — 2к6 и в футах, и на 1,5 м', () => {
    assert.equal(engine.resolveFallDamageFormula(20, FEET), '2к6');
    assert.equal(engine.resolveFallDamageFormula(6, METERS), '2к6');
  });

  it('падение на 2 м на клетку — по точным футам', () => {
    // 6 м — 19,7 фута: одна полная десятка
    assert.equal(engine.resolveFallDamageFormula(6, TWO_METERS), '1к6');
  });
});

describe('расстояние до цели приводится к целому футу правил', () => {
  it('на сетке 1,5 м соседняя фишка — ровно 1,5 м', () => {
    assert.equal(engine.snapSceneDistanceToRulesFoot(1.5, METERS), 1.5);
  });

  it('без сетки «почти вплотную» досягаемо, как раньше в футах', () => {
    assert.equal(engine.snapSceneDistanceToRulesFoot(5.4, FEET), 5);
    // 1,62 м — 5,4 фута на клетке правил: тоже 5 футов, 1,5 м
    assert.equal(engine.snapSceneDistanceToRulesFoot(1.62, METERS), 1.5);
  });

  it('стена — бесконечность остаётся бесконечностью', () => {
    assert.equal(
      engine.snapSceneDistanceToRulesFoot(Number.POSITIVE_INFINITY, METERS),
      Number.POSITIVE_INFINITY,
    );
  });
});

describe('досягаемость записи в метрах', () => {
  it('по умолчанию — 5 футов, переведённые в метры записи игровым пересчётом', () => {
    assert.equal(engine.resolveRecordReach({ distanceUnit: 'm' }), 1.5);
    assert.equal(engine.resolveRecordReach({}), 5);
    assert.equal(engine.resolveRecordReach({ reach: 3, distanceUnit: 'm' }), 3);
  });
});
