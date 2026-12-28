import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import {
  createActor,
  createCreature,
  createEffect,
  engine,
} from './scenarios/_fixtures.mjs';

/**
 * Чувства сущности: своё значение, черты и эффекты дают один итог для всех, кто
 * его спрашивает, а вкладка «Зрение» говорит, откуда он взялся.
 */

/** Строка чувств, как её отдаёт сайт */
const SITE_SENSES =
  'тёмное зрение 120 фт., слепое зрение 60 фт., чувство вибрации 30 фт., пассивная Внимательность 14';

/**
 * Эффект, который меняет дальность чувства.
 *
 * @param {string} name - название
 * @param {string} kind - чувство
 * @param {string} mode - режим строки
 * @param {number} value - дальность, футы
 * @returns {object} эффект
 */
function senseEffect(name, kind, mode, value) {
  return createEffect(name, {
    changes: [
      { key: `sense.${kind}`, mode, value: String(value), priority: 20 },
    ],
  });
}

/**
 * Существо с чувствами.
 *
 * @param {object} system - поля статблока
 * @param {object[]} activeEffects - эффекты
 * @returns {object} существо
 */
function creatureWith(system, activeEffects = []) {
  const creature = createCreature({ activeEffects });

  creature.system = { ...creature.system, ...system };

  return creature;
}

/**
 * Персонаж с чертой «Сражение вслепую».
 *
 * @param {object} system - поля листа
 * @param {object[]} activeEffects - эффекты
 * @returns {object} персонаж
 */
function blindFighter(system = {}, activeEffects = []) {
  const actor = createActor({
    activeEffects,
    features: [
      {
        id: 'feature_blind',
        name: 'Сражение вслепую',
        featData: {
          modifiers: {
            senses: [{ type: 'blindsight', range: 10 }],
            telepathyRange: 120,
          },
        },
      },
    ],
  });

  actor.system = { ...actor.system, ...system };

  return actor;
}

const totalOf = (entity) => engine.resolveActorStats(entity).senses;

describe('своё значение чувств', () => {
  it('у существа без вписанных чисел — из строки статблока', () => {
    const { blindsight, truesight, tremorsense } = totalOf(
      creatureWith({ senses: SITE_SENSES }),
    );

    assert.deepEqual([blindsight, truesight, tremorsense], [60, 0, 30]);
  });

  it('вписанное главнее строки: и меньше её, и ноль', () => {
    const creature = creatureWith({
      senses: SITE_SENSES,
      senseRanges: { blindsight: 10, truesight: 0, tremorsense: 0 },
    });

    assert.deepEqual(engine.readOwnSenses(creature), {
      blindsight: 10,
      truesight: 0,
      tremorsense: 0,
    });

    assert.equal(totalOf(creature).blindsight, 10);
    assert.equal(totalOf(creature).tremorsense, 0);
  });

  it('негодные числа — чувства нет', () => {
    const creature = creatureWith({
      senseRanges: { blindsight: -5, truesight: '60', tremorsense: Number.NaN },
    });

    assert.deepEqual(engine.readOwnSenses(creature), engine.NO_SENSES);
  });

  it('вместо дальностей в записи мусор — читается строка статблока', () => {
    for (const senseRanges of [null, 'слепое зрение', 60]) {
      const creature = creatureWith({ senses: SITE_SENSES, senseRanges });

      assert.equal(engine.readOwnSenses(creature).blindsight, 60);
    }
  });

  it('у персонажа действует без черт и эффектов', () => {
    const actor = createActor();

    assert.equal(totalOf(actor).blindsight, 0);

    actor.system = { ...actor.system, senseRanges: { blindsight: 30 } };

    assert.equal(totalOf(actor).blindsight, 30);
    assert.equal(engine.resolveSightAbility(actor).blindsight, 30);
  });
});

describe('итог чувств', () => {
  it('своё и черта не складываются — берётся большее; телепатия — от черты', () => {
    assert.equal(totalOf(blindFighter()).blindsight, 10);
    assert.equal(totalOf(blindFighter()).telepathy, 120);

    assert.equal(
      totalOf(blindFighter({ senseRanges: { blindsight: 30 } })).blindsight,
      30,
    );
  });

  it('эффект меняет итог, а своё значение остаётся', () => {
    const actor = blindFighter({}, [
      senseEffect('Облик летучей мыши', 'blindsight', 'upgrade', 60),
    ]);

    assert.equal(totalOf(actor).blindsight, 60);
    assert.equal(engine.readOwnSenses(actor).blindsight, 0);

    actor.activeEffects = [];

    assert.equal(totalOf(actor).blindsight, 10, 'эффект кончился');
  });

  it('список чувств для показа — без нулей, тёмное зрение первым', () => {
    const bat = creatureWith({ senses: SITE_SENSES });

    bat.token = {
      ...bat.token,
      vision: { enabled: true, range: 120, darkvision: 120, angle: 360 },
    };

    assert.deepEqual(engine.listEntitySenses(totalOf(bat)), [
      { type: 'darkvision', range: 120 },
      { type: 'blindsight', range: 60 },
      { type: 'tremorsense', range: 30 },
    ]);
  });
});

describe('откуда взялась дальность', () => {
  const summaryOf = (entity, kind) =>
    engine.formatSenseSummary(engine.explainSense(entity, kind));

  it('только своё значение — пояснять нечего', () => {
    assert.equal(
      summaryOf(creatureWith({ senses: SITE_SENSES }), 'blindsight'),
      undefined,
    );
  });

  it('называет своё значение, черту и эффект', () => {
    const actor = blindFighter({ senseRanges: { blindsight: 5 } }, [
      senseEffect('Облик летучей мыши', 'blindsight', 'upgrade', 60),
      senseEffect('Чужое чувство', 'truesight', 'upgrade', 30),
    ]);

    assert.equal(
      summaryOf(actor, 'blindsight'),
      'Итого 60 фт: своё 5 фт, «Сражение вслепую» — 10 фт, «Облик летучей мыши» — повысить до 60 фт',
    );
  });

  it('выключенный эффект итога не меняет и не назван', () => {
    const actor = createActor({
      activeEffects: [
        {
          ...senseEffect('Облик', 'blindsight', 'upgrade', 60),
          disabled: true,
        },
      ],
    });

    assert.equal(summaryOf(actor, 'blindsight'), undefined);
  });

  it('тёмное зрение: называет особенность, вписавшую его в фишку, и эффект', () => {
    const actor = createActor({
      activeEffects: [senseEffect('Единство с ночью', 'darkvision', 'add', 60)],
      features: [
        {
          id: 'feature_dark',
          name: 'Тёмное зрение',
          featData: { darkvision: 60 },
        },
      ],
    });

    actor.token = {
      ...actor.token,
      vision: { enabled: true, range: 60, darkvision: 60, angle: 360 },
    };

    assert.equal(
      summaryOf(actor, 'darkvision'),
      'Итого 120 фт: «Тёмное зрение» — 60 фт, «Единство с ночью» — +60 фт',
    );
  });

  it('тёмное зрение фишки поправили — особенность к нему уже не относится', () => {
    const actor = createActor({
      features: [
        {
          id: 'feature_dark',
          name: 'Тёмное зрение',
          featData: { darkvision: 60 },
        },
      ],
    });

    const withDarkvision = (darkvision) => ({
      ...actor,
      token: {
        ...actor.token,
        vision: { enabled: true, range: 60, darkvision, angle: 360 },
      },
    });

    assert.equal(
      summaryOf(withDarkvision(60), 'darkvision'),
      'Итого 60 фт: «Тёмное зрение» — 60 фт',
    );

    assert.equal(summaryOf(withDarkvision(30), 'darkvision'), undefined);
  });

  it('в метрическом мире все числа — в метрах', () => {
    const measure = { small: 'm', large: 'km', cell: 1.5, largeSize: 1000 };

    const actor = blindFighter({}, [
      senseEffect('Облик летучей мыши', 'blindsight', 'upgrade', 60),
    ]);

    assert.equal(
      engine.formatSenseSummary(
        engine.explainSense(actor, 'blindsight', { measure }),
        measure,
      ),
      'Итого 18 м: «Сражение вслепую» — 3 м, «Облик летучей мыши» — повысить до 18 м',
    );
  });

  it('ещё не сохранённые поля вкладки меняют итог, а сущность мира — нет', () => {
    const creature = creatureWith({ senses: SITE_SENSES }, [
      senseEffect('Чуткий слух', 'blindsight', 'add', 10),
    ]);

    const draft = engine.withVisionDraft(creature, {
      vision: { enabled: false, range: 60, darkvision: 0, angle: 360 },
      senseRanges: { blindsight: 20, truesight: 0, tremorsense: 0 },
    });

    assert.equal(engine.explainSense(draft, 'blindsight').total, 30);
    assert.equal(engine.explainSense(creature, 'blindsight').total, 70);
    assert.equal(creature.system.senseRanges, undefined);
  });
});
