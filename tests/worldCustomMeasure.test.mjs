import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { engine } from './scenarios/_fixtures.mjs';

/**
 * Своя система мер мира (контракт хоста 2.1.0): мастер или модуль задают
 * свои единицы — шаги, лиги, локти. Данные D&D остаются в футах, а ядро
 * пересчитывает их через клетку: клетка — это 5 футов и, скажем, 2 шага.
 * Вне сцены движку систему мер передают параметром; на сцене клетку своей
 * единицы несёт сама сетка сцены (`standardCell`).
 */

/** Мера «шаги — лиги»: в клетке 2 шага, лига — 3000 шагов */
const STEPS = {
  small: 'step',
  large: 'league',
  cell: 2,
  largeSize: 3000,
  unitLabels: [
    { key: 'step', label: 'Шаги', short: 'ш.' },
    { key: 'league', label: 'Лиги', short: 'лиг' },
  ],
};

/** Мера из одной единицы: в клетке 3 локтя, крупной единицы нет */
const CUBITS = {
  small: 'cubit',
  cell: 3,
  unitLabels: [{ key: 'cubit', label: 'Локти', short: 'лок.' }],
};

/** Сцена в шагах со стандартной клеткой меры */
const STEP_SCENE = { units: 'step', scale: 2, standardCell: 2 };

/** Сцена в шагах с клеткой вдвое крупнее стандартной */
const WIDE_STEP_SCENE = { units: 'step', scale: 4, standardCell: 2 };

/** Типовые числа правил: досягаемость, ход, дальности, ауры */
const RULES_FEET = [5, 10, 15, 30, 60, 120, 600];

describe('своя мера вне сцены: листы, карточки, формы', () => {
  it('футы правил — в шаги по клетке: 5 фт = 2 шага, 30 фт = 12', () => {
    assert.deepEqual(
      RULES_FEET.map((feet) => engine.rulesFeetToWorld(feet, STEPS)),
      [2, 4, 6, 12, 24, 48, 240],
    );
  });

  it('туда и обратно — без потерь', () => {
    for (const feet of RULES_FEET) {
      const steps = engine.rulesFeetToWorld(feet, STEPS);

      assert.equal(engine.worldToRulesFeet(steps, STEPS), feet, `${feet} фт`);
    }
  });

  it('подписи — как их назвали в мере', () => {
    assert.equal(engine.formatRulesFeetInWorld(30, STEPS, 'фт.'), '12 ш.');
    assert.equal(engine.worldDistanceUnitLabel(STEPS), 'ш.');
    assert.equal(engine.formatRecordDistanceInWorld(30, 'ft', STEPS), '12 ш.');
    assert.equal(engine.localizeFeetLabel('Радиус, фт', STEPS), 'Радиус, ш.');
    assert.equal(engine.resolveWorldUnitShort('league', STEPS), 'лиг');
  });

  it('мили записи — в лиги и обратно', () => {
    // 3 мили = 15 000 футов = 3000 клеток = 6000 шагов = 2 лиги
    assert.deepEqual(engine.recordDistanceToWorld(3, 'mi', STEPS), {
      value: 2,
      unit: 'league',
    });

    assert.equal(engine.worldDistanceToRecord(2, 'mi', STEPS), 3);
    assert.equal(engine.formatRecordDistanceInWorld(3, 'mi', STEPS), '2 лиг');
  });

  it('число в лигах сохраняется в милях без потерь при показе', () => {
    for (const leagues of [1, 2.5, 7]) {
      const miles = engine.worldDistanceToRecord(leagues, 'mi', STEPS);

      assert.equal(
        engine.recordDistanceToWorld(miles, 'mi', STEPS).value,
        leagues,
        `${leagues} лиг`,
      );
    }
  });

  it('у меры без крупной единицы мили показываются в мелкой', () => {
    // 1 миля = 5000 футов = 1000 клеток = 3000 локтей
    assert.deepEqual(engine.recordDistanceToWorld(1, 'mi', CUBITS), {
      value: 3000,
      unit: 'cubit',
    });

    assert.equal(engine.worldDistanceToRecord(3000, 'mi', CUBITS), 1);

    assert.deepEqual(engine.listWorldRecordUnitOptions(CUBITS), [
      { rulesUnit: 'ft', worldUnit: 'cubit' },
    ]);
  });

  it('единицы поля записи — пара мира', () => {
    assert.deepEqual(engine.listWorldRecordUnitOptions(STEPS), [
      { rulesUnit: 'ft', worldUnit: 'step' },
      { rulesUnit: 'mi', worldUnit: 'league' },
    ]);
  });
});

describe('своя мера на сцене: пределы правил', () => {
  it('футы правил — в шаги сцены по её стандартной клетке', () => {
    assert.equal(engine.toSceneFeetLimit(5, STEP_SCENE), 2);
    assert.equal(engine.toSceneFeetLimit(30, STEP_SCENE), 12);
    assert.equal(engine.toSceneRangeLimit(60, 'ft', STEP_SCENE), 24);
  });

  it('расстояние не зависит от размера клетки самой сцены', () => {
    // На сцене «4 шага на клетку» 30 футов — те же 12 шагов, три клетки
    assert.equal(engine.toSceneFeetLimit(30, WIDE_STEP_SCENE), 12);
  });

  it('расстояние сцены — обратно в футы правил', () => {
    assert.equal(engine.toRulesFeet(12, STEP_SCENE), 30);
    assert.equal(engine.toRulesFeet(12, WIDE_STEP_SCENE), 30);
  });

  it('мили правил на сцене в шагах — через клетку', () => {
    // 1 миля = 5000 футов = 1000 клеток = 2000 шагов
    assert.equal(engine.toSceneRangeLimit(1, 'mi', STEP_SCENE), 2000);
  });

  it('старая запись в метрах читается как футы правил', () => {
    // 9 м — 30 футов — 12 шагов
    assert.equal(engine.toSceneRangeLimit(9, 'm', STEP_SCENE), 12);
  });

  it('сцена в своей единице без клетки чисел не меняет', () => {
    assert.equal(engine.toSceneFeetLimit(30, { units: 'step', scale: 2 }), 30);
    assert.equal(engine.toSceneFeetLimit(30, 'step'), 30);
  });
});
