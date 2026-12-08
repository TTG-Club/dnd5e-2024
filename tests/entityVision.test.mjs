import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import {
  change,
  createActor,
  createEffect,
  engine,
} from './scenarios/_fixtures.mjs';

/**
 * Зрение сущности по правилам D&D — ответ хуку сцены `resolveEntityVision`:
 * тёмное зрение от эффектов, предметов и умений поверх настроек токена.
 */

/** «Аспект диких земель: Сова» — +60 фт тёмного зрения */
function owl() {
  return createEffect('Аспект: Сова', {
    changes: [change('sense.darkvision', '60')],
  });
}

/**
 * Кольцо тёмного зрения, требующее настройки.
 *
 * @param {object} overrides - надето, настроено
 * @returns {object} предмет
 */
function ring(overrides) {
  return {
    id: 'ring',
    name: 'Кольцо тёмного зрения',
    type: 'equipment',
    magicAttunement: 'required',
    activeEffects: [owl()],
    ...overrides,
  };
}

describe('зрение сущности для сцены', () => {
  it('без блока зрения и эффектов — дальности токена по умолчанию в футах', () => {
    // Хук отвечает всегда: футы токена ядро переведёт в единицу сцены
    assert.deepEqual(engine.resolveEntityVision(createActor()), {
      rangeUnits: 60,
      darkvisionUnits: 0,
    });
  });

  it('«Сова» даёт тёмное зрение токену без настроек зрения', () => {
    assert.deepEqual(
      engine.resolveEntityVision(createActor({ activeEffects: [owl()] })),
      { rangeUnits: 60, darkvisionUnits: 60 },
    );
  });

  it('«Сова» поверх тёмного зрения вида: дальность растёт на 60', () => {
    const elf = createActor({
      token: {
        vision: { enabled: true, range: 60, darkvision: 60, angle: 360 },
      },
      activeEffects: [owl()],
    });

    assert.deepEqual(engine.resolveEntityVision(elf), {
      rangeUnits: 60,
      darkvisionUnits: 120,
    });
  });

  it('выключенное зрение эффект включает', () => {
    const blindfolded = createActor({
      token: {
        vision: { enabled: false, range: 60, darkvision: 0, angle: 360 },
      },
      activeEffects: [owl()],
    });

    assert.deepEqual(engine.resolveEntityVision(blindfolded), {
      rangeUnits: 60,
      darkvisionUnits: 60,
      enabled: true,
    });
  });

  it('кольцо работает надетым и настроенным', () => {
    const wearer = (item) => createActor({ equipment: [item] });

    assert.equal(
      engine.resolveEntityVision(wearer(ring({ equipped: true })))
        .darkvisionUnits,
      0,
      'надето, но не настроено — не работает',
    );

    assert.equal(
      engine.resolveEntityVision(
        wearer(ring({ equipped: true, isAttuned: true })),
      ).darkvisionUnits,
      60,
    );

    assert.equal(
      engine.resolveEntityVision(
        wearer(ring({ equipped: false, isAttuned: true })),
      ).darkvisionUnits,
      0,
      'снятое кольцо не работает',
    );
  });

  it('ослеплённая сущность не видит: ответ гасит включённое в токене зрение', () => {
    const blinded = createActor({
      activeEffects: [createEffect('Слепота', { flags: ['vision.blinded'] })],
    });

    assert.equal(engine.resolveEntityVision(blinded).enabled, false);
  });

  it('тёмное зрение ослеплённому не помогает', () => {
    const blinded = createActor({
      activeEffects: [
        owl(),
        createEffect('Слепота', { flags: ['vision.blinded'] }),
      ],
    });

    assert.equal(engine.resolveEntityVision(blinded).enabled, false);
  });

  it('выключенный эффект слепоты зрение не гасит', () => {
    const recovered = createActor({
      activeEffects: [
        createEffect('Слепота', { flags: ['vision.blinded'], disabled: true }),
      ],
    });

    assert.equal(engine.resolveEntityVision(recovered).enabled, undefined);
  });

  it('невидимая сущность: ответ прячет её фишку от чужих', () => {
    const invisible = createActor({
      activeEffects: [
        createEffect('Невидимость', { flags: ['vision.invisible'] }),
      ],
    });

    assert.equal(engine.resolveEntityVision(invisible).invisible, true);
  });

  it('у видимой сущности поля невидимости в ответе нет', () => {
    assert.equal(
      'invisible' in engine.resolveEntityVision(createActor()),
      false,
    );
  });

  it('ослеплённая и невидимая: оба ответа сразу', () => {
    const entity = createActor({
      activeEffects: [
        createEffect('Слепота', { flags: ['vision.blinded'] }),
        createEffect('Невидимость', { flags: ['vision.invisible'] }),
      ],
    });

    const vision = engine.resolveEntityVision(entity);

    assert.equal(vision.enabled, false);
    assert.equal(vision.invisible, true);
  });

  it('ответ кэшируется по объекту сущности', () => {
    const actor = createActor({ activeEffects: [owl()] });

    assert.equal(
      engine.resolveEntityVision(actor),
      engine.resolveEntityVision(actor),
    );
  });

  it('хук системы отвечает за сущность D&D', () => {
    const system = new engine.Dnd5eVttSystem();

    assert.deepEqual(
      system.resolveEntityVision(createActor({ activeEffects: [owl()] })),
      { rangeUnits: 60, darkvisionUnits: 60 },
    );
  });

  it('дальности — в футах правил: систему спрашивают о единице', () => {
    const system = new engine.Dnd5eVttSystem();

    assert.equal(system.getRulesDistanceUnit(), engine.RULES_DISTANCE_UNIT);
    assert.equal(system.getRulesDistanceUnit(), 'ft');
  });

  it('дальность обычного зрения токена идёт в ответ как есть', () => {
    const lookout = createActor({
      token: {
        vision: { enabled: true, range: 0, darkvision: 30, angle: 360 },
      },
    });

    assert.deepEqual(engine.resolveEntityVision(lookout), {
      rangeUnits: 0,
      darkvisionUnits: 30,
    });
  });
});
