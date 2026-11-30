import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { engine } from './scenarios/_fixtures.mjs';

/**
 * Единица в записях (оружие, заклинание, действие существа) — выбор из пары
 * системы мер мира: мелкая единица хранится футами, крупная — милями (в
 * метрическом мире километры — мили по игровому пересчёту ядра, 1 миля =
 * 1,5 км). Смена единицы в форме не меняет показанное число, а сцена читает
 * запись в милях тем же пересчётом, каким её показывает карточка.
 */

/** Система мер «метры — километры» */
const METRIC = { small: 'm', large: 'km', cell: 1.5 };

/** Система мер «футы — мили» */
const IMPERIAL = { small: 'ft', large: 'mi', cell: 5 };

/** Своя единица системы: одна, без крупной */
const STEPS = { small: 'steps', cell: 1 };

describe('варианты единицы в поле записи', () => {
  it('футы — мили: футы и мили', () => {
    assert.deepEqual(engine.listWorldRecordUnitOptions(IMPERIAL), [
      { rulesUnit: 'ft', worldUnit: 'ft' },
      { rulesUnit: 'mi', worldUnit: 'mi' },
    ]);
  });

  it('метры — километры: метры и километры, футов и миль нет', () => {
    const options = engine.listWorldRecordUnitOptions(METRIC);

    assert.deepEqual(
      options.map((option) => option.worldUnit),
      ['m', 'km'],
    );
  });

  it('система мер из одной единицы — один вариант', () => {
    assert.deepEqual(engine.listWorldRecordUnitOptions(STEPS), [
      { rulesUnit: 'ft', worldUnit: 'steps' },
    ]);
  });
});

describe('запись в милях: показ и сохранение', () => {
  it('метрический мир: ввели 1 км — хранится 0,6667 мили, показ — ровно 1 км', () => {
    const stored = engine.worldDistanceToRecord(1, 'mi', METRIC);

    assert.equal(stored, 0.6667);

    assert.deepEqual(engine.recordDistanceToWorld(stored, 'mi', METRIC), {
      value: 1,
      unit: 'km',
    });

    assert.equal(
      engine.formatRecordDistanceInWorld(stored, 'mi', METRIC),
      '1 км',
    );
  });

  it('при повторном открытии формы мили остаются милями, без округления', () => {
    assert.deepEqual(engine.recordDistanceToRules(0.6667, 'mi'), {
      value: 0.6667,
      unit: 'mi',
    });
  });

  it('мир футов: 1 миля хранится и показывается как 1 миля', () => {
    assert.equal(engine.worldDistanceToRecord(1, 'mi', IMPERIAL), 1);

    assert.equal(
      engine.formatRecordDistanceInWorld(1, 'mi', IMPERIAL),
      '1 мили',
    );
  });

  it('старая запись в километрах приводится к милям без потери', () => {
    const rules = engine.recordDistanceToRules(1, 'km');

    assert.deepEqual(rules, { value: 0.6667, unit: 'mi' });

    assert.equal(
      engine.recordDistanceToWorld(rules.value, rules.unit, METRIC).value,
      1,
    );
  });
});

describe('смена единицы в форме не меняет показанное число', () => {
  it('метры → километры: 1 м становится 1 км', () => {
    const feet = engine.worldDistanceToRecord(1, 'ft', METRIC);

    const [miles] = engine.switchRecordDistanceUnit([feet], 'ft', 'mi', METRIC);

    assert.equal(engine.recordDistanceToWorld(miles, 'mi', METRIC).value, 1);
  });

  it('мили → футы: 1 миля становится 1 фут', () => {
    assert.deepEqual(
      engine.switchRecordDistanceUnit([1, 2], 'mi', 'ft', IMPERIAL),
      [1, 2],
    );
  });

  it('та же единица — числа как есть', () => {
    assert.deepEqual(
      engine.switchRecordDistanceUnit([30], 'ft', 'ft', METRIC),
      [30],
    );
  });
});

describe('расчёты на сцене читают запись в милях и в футах', () => {
  /** Сцена в метрах, 1,5 м на клетку */
  const METER_SCENE = { units: 'm', scale: 1.5 };

  /** Сцена в километрах — карта региона */
  const KILOMETER_SCENE = { units: 'km', scale: 1 };

  /** Сцена в футах, 5 футов на клетку */
  const FEET_SCENE = { units: 'ft', scale: 5 };

  it('0,6667 мили на метрической сцене — 1000 м, как «1 км» в карточке', () => {
    assert.ok(
      Math.abs(engine.toSceneRangeLimit(0.6667, 'mi', METER_SCENE) - 1000.05)
        < 1e-6,
    );

    assert.ok(
      Math.abs(engine.toSceneRangeLimit(1, 'mi', KILOMETER_SCENE) - 1.5) < 1e-9,
    );
  });

  it('мили на сцене в футах — точный пересчёт: 1 миля = 5280 фт', () => {
    assert.equal(engine.toSceneRangeLimit(1, 'mi', FEET_SCENE), 5280);
  });

  it('футы на метрической сцене — по клеткам: 30 фт = 9 м', () => {
    assert.equal(engine.toSceneRangeLimit(30, 'ft', METER_SCENE), 9);
  });

  it('дальность заклинания в милях: предел в единицах сцены', () => {
    const spell = { deliveryType: 'ranged', range: 0.6667, rangeUnit: 'mi' };

    assert.ok(
      Math.abs(engine.getSpellMaxRange(spell, METER_SCENE) - 1000.05) < 1e-6,
    );

    assert.equal(
      engine.getSpellMaxRange({ ...spell, range: 1 }, FEET_SCENE),
      5280,
    );
  });

  it('оружие и действие существа в милях: цель в пределах и за ними', () => {
    const weapon = {
      rangeType: 'ranged',
      range: { normal: 1, long: 2 },
      distanceUnit: 'mi',
    };

    assert.deepEqual(engine.checkRange(weapon, 1400, METER_SCENE), {
      allowed: true,
      disadvantage: false,
    });

    assert.deepEqual(engine.checkRange(weapon, 2000, METER_SCENE), {
      allowed: true,
      disadvantage: true,
    });

    assert.deepEqual(engine.checkRange(weapon, 3100, METER_SCENE), {
      allowed: false,
      disadvantage: false,
    });

    const action = { ...weapon, name: 'Залп' };

    assert.deepEqual(
      engine.checkCreatureActionRange(action, 2000, METER_SCENE),
      { allowed: true, disadvantage: true },
    );

    assert.deepEqual(engine.checkRange(weapon, 5280, FEET_SCENE), {
      allowed: true,
      disadvantage: false,
    });
  });

  it('высота цилиндра области в милях переводится в метры сцены', () => {
    const template = { id: 't', type: 'cylinder', x: 0, y: 0, size: 10 };

    const shaped = engine.withTemplateAreaHeight(
      template,
      { shape: 'cylinder', size: 1, height: 1, unit: 'mi' },
      METER_SCENE,
    );

    assert.equal(shaped.height, 1500);
  });
});
