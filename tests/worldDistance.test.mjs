import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { loadEngineBundle } from './helpers/engineBundle.mjs';
import { change, createEffect, engine } from './scenarios/_fixtures.mjs';

/**
 * Расстояния правил в единице мира (VTTG 0.9.944): данные D&D в футах, мир
 * меряет «футами — милями» или «метрами — километрами». Вне сцены числа
 * пересчитываются игровым пересчётом ядра (5 фт = 1,5 м) при показе и при
 * вводе; в мире футов ничего не меняется.
 */

/** Сборщик подписей дальностей атаки — модуль клиента без Vue */
const attackDistances = await loadEngineBundle(`
  export * from './src/client/ui/actor/utils/formatAttackDistances.ts';
`);

/** Система мер «метры — километры» — как её отдаёт ядро */
const METRIC = { small: 'm', large: 'km', cell: 1.5 };

/** Система мер «футы — мили» */
const IMPERIAL = { small: 'ft', large: 'mi', cell: 5 };

/** Типовые числа правил: досягаемость, ход, дальности, ауры */
const RULES_FEET = [5, 10, 15, 20, 30, 60, 120, 150, 600];

describe('пересчёт футов правил в единицу мира', () => {
  it('в метрическом мире — по клеткам: 5 фт = 1,5 м, 30 фт = 9 м', () => {
    const expected = [1.5, 3, 4.5, 6, 9, 18, 36, 45, 180];

    assert.deepEqual(
      RULES_FEET.map((feet) => engine.rulesFeetToWorld(feet, METRIC)),
      expected,
    );
  });

  it('туда и обратно — без потерь', () => {
    for (const feet of RULES_FEET) {
      const meters = engine.rulesFeetToWorld(feet, METRIC);

      assert.equal(engine.worldToRulesFeet(meters, METRIC), feet, `${feet} фт`);
    }
  });

  it('в мире футов и без системы мер числа не меняются', () => {
    for (const feet of RULES_FEET) {
      assert.equal(engine.rulesFeetToWorld(feet, IMPERIAL), feet);
      assert.equal(engine.rulesFeetToWorld(feet), feet);
      assert.equal(engine.worldToRulesFeet(feet, IMPERIAL), feet);
    }
  });

  it('подпись: «30 фт» в мире футов, «9 м» в метрическом', () => {
    assert.equal(engine.formatRulesFeetInWorld(30, IMPERIAL), '30 фт');
    assert.equal(engine.formatRulesFeetInWorld(30, IMPERIAL, 'фт.'), '30 фт.');
    assert.equal(engine.formatRulesFeetInWorld(30, METRIC, 'фт.'), '9 м');
  });

  it('подпись поля с «фт» получает единицу мира', () => {
    assert.equal(engine.localizeFeetLabel('Радиус, фт', METRIC), 'Радиус, м');

    assert.equal(
      engine.localizeFeetLabel('Обычное зрение (фт.)', METRIC),
      'Обычное зрение (м)',
    );

    assert.equal(
      engine.localizeFeetLabel('Радиус, фт', IMPERIAL),
      'Радиус, фт',
    );
  });
});

describe('расстояние записи в единице мира', () => {
  it('футы записи — в мелкой единице, мили — в крупной', () => {
    assert.deepEqual(engine.recordDistanceToWorld(120, 'ft', METRIC), {
      value: 36,
      unit: 'm',
    });

    assert.deepEqual(engine.recordDistanceToWorld(1, 'mi', METRIC), {
      value: 1.5,
      unit: 'km',
    });

    assert.deepEqual(engine.recordDistanceToWorld(120, 'ft', IMPERIAL), {
      value: 120,
      unit: 'ft',
    });
  });

  it('ввод формы возвращается в единицу правил записи', () => {
    assert.equal(engine.worldDistanceToRecord(18, 'ft', METRIC), 60);
    assert.equal(engine.worldDistanceToRecord(1.5, 'mi', METRIC), 1);
    assert.equal(engine.worldDistanceToRecord(60, 'ft', IMPERIAL), 60);
  });

  it('старая запись в метрах приводится к футам игровым пересчётом', () => {
    assert.deepEqual(engine.recordDistanceToRules(1.5, 'm'), {
      value: 5,
      unit: 'ft',
    });

    assert.deepEqual(engine.recordDistanceToRules(9, 'm'), {
      value: 30,
      unit: 'ft',
    });

    assert.deepEqual(engine.recordDistanceToRules(30, undefined), {
      value: 30,
      unit: 'ft',
    });
  });

  it('старая запись 9 м / 1,5 м: в метрическом мире показывается как записана', () => {
    assert.deepEqual(engine.recordDistanceToWorld(9, 'm', METRIC), {
      value: 9,
      unit: 'm',
    });

    assert.deepEqual(engine.recordDistanceToWorld(1.5, 'm', METRIC), {
      value: 1.5,
      unit: 'm',
    });

    // В мире футов — те же футы, что после пересохранения формой
    assert.deepEqual(engine.recordDistanceToWorld(9, 'm', IMPERIAL), {
      value: 30,
      unit: 'ft',
    });

    // Сцена считает её тем же правилом: 9 м на сцене 1,5 м на клетку — 9 м,
    // на сцене в футах — 30 фт
    assert.equal(
      engine.toSceneRangeLimit(9, 'm', { units: 'm', scale: 1.5 }),
      9,
    );

    assert.equal(
      engine.toSceneRangeLimit(9, 'm', { units: 'ft', scale: 5 }),
      30,
    );

    // Досягаемость по умолчанию у записи в метрах — 1,5 м, одна клетка
    assert.equal(
      engine.recordDistanceToWorld(
        engine.resolveRecordReach({ distanceUnit: 'm' }),
        'm',
        METRIC,
      ).value,
      1.5,
    );
  });

  it('незнакомая единица остаётся как есть', () => {
    assert.deepEqual(engine.recordDistanceToWorld(0, 'self', METRIC), {
      value: 0,
      unit: 'self',
    });
  });

  it('дальность заклинания и область: 120 фт — 36 м, сфера 20 фт — 6 м', () => {
    assert.equal(engine.formatRecordDistanceInWorld(120, 'ft', METRIC), '36 м');
    assert.equal(engine.formatRecordDistanceInWorld(20, 'ft', METRIC), '6 м');

    assert.equal(
      engine.formatRecordDistanceInWorld(120, 'ft', IMPERIAL),
      '120 фт',
    );
  });

  it('дальности оружия: дротик 20/60 фт — 6/18 м, копьё 5 / 20/60', () => {
    const toWorld = (value) =>
      engine.recordDistanceToWorld(value, 'ft', METRIC).value;

    const dart = attackDistances.convertAttackRange(
      { normal: 20, long: 60 },
      toWorld,
    );

    assert.equal(attackDistances.formatAttackRange(dart, 'м'), '6/18 м');

    assert.equal(
      attackDistances.formatMeleeOrRangedDistances({
        reach: toWorld(5),
        range: dart,
        unitLabel: 'м',
      }),
      '1.5 м / 6/18 м',
    );

    assert.equal(
      attackDistances.convertAttackRange(undefined, toWorld),
      undefined,
    );
  });
});

describe('автоописание эффекта в единице мира', () => {
  /** Аура 10 фт со светом 20/20 и прибавкой к скорости */
  const auraEffect = createEffect('aura', {
    changes: [change('movement.walk', '10')],
    aura: { radius: 10, target: 'allies' },
    light: { bright: 20, dim: 20 },
  });

  it('в мире футов текст прежний', () => {
    const text = engine.describeActiveEffect(auraEffect);

    assert.match(text, /\+10 фт/);
    assert.match(text, /аура 10 фт/);
    assert.match(text, /яркий свет 20 фт/);
    assert.equal(engine.describeActiveEffect(auraEffect, IMPERIAL), text);
  });

  it('в метрическом мире — метры: аура 10 фт — 3 м', () => {
    const text = engine.describeActiveEffect(auraEffect, METRIC);

    assert.match(text, /\+3 м/);
    assert.match(text, /аура 3 м/);
    assert.match(text, /яркий свет 6 м и тусклый ещё 6 м/);
    assert.doesNotMatch(text, /фт/);
  });

  it('разбор карточки эффекта — тоже в метрах', () => {
    const sections = engine.buildActiveEffectDetails(auraEffect, null, METRIC);
    const aura = sections.find((section) => section.key === 'aura');

    assert.equal(aura?.lines[0], 'Радиус 3 м');
  });

  it('формула скорости остаётся в футах — её считает движок', () => {
    const formula = engine.describeChangeValue(
      change('movement.walk', '@prof * 5'),
      METRIC,
    );

    assert.match(formula, /фт$/);
  });

  it('зрение, рост вида и цена хода — в единице мира', () => {
    assert.equal(engine.formatVisionRange(60, METRIC), '18 м');
    assert.equal(engine.formatVisionRange(60), '60 фт.');
    assert.equal(engine.formatVisionRange(0, METRIC), 'без ограничений');

    assert.equal(
      engine.formatSpeciesHeight({ from: 4, to: 7 }, METRIC),
      '1.2–2.1 м',
    );

    assert.equal(
      engine.formatEffectActionCost('move', 5, METRIC),
      'Перемещение 1.5 м',
    );
  });
});
