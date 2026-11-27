import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { createActor, engine } from './scenarios/_fixtures.mjs';

/**
 * Тип актёра (VTTG 0.9.921+): ядро выбирает лист по полю `actorType`, поэтому
 * у каждого персонажа оно должно быть записано явно.
 */

const system = new engine.Dnd5eVttSystem();

describe('порядок ходов боя', () => {
  it('система объявляет порядок по значению инициативы', () => {
    assert.deepEqual(system.getTurnOrder(), { mode: 'numeric' });
  });
});

describe('сетка новой сцены', () => {
  it('система объявляет футы и клетку в 5 футов', () => {
    assert.deepEqual(system.getDefaultGridSettings(), {
      units: 'ft',
      scale: 5,
    });
  });
});

describe('тип актёра «персонаж»', () => {
  it('шаблон нового персонажа несёт тип', () => {
    assert.equal(system.createDefaultActor().actorType, 'character');
  });

  it('шаблон не делится вложенными данными с константой', () => {
    const created = system.createDefaultActor();

    created.system.hitPoints.current = 99;

    assert.notEqual(engine.DEFAULT_ACTOR.system.hitPoints.current, 99);
  });

  it('персонаж, созданный до появления типов, получает тип при загрузке', () => {
    const legacy = createActor();

    delete legacy.actorType;
    system.normalizeActor(legacy);

    assert.equal(legacy.actorType, 'character');
  });

  it('уже записанный тип нормализация не трогает', () => {
    const hero = createActor();

    hero.actorType = 'vehicle';
    system.normalizeActor(hero);

    assert.equal(hero.actorType, 'vehicle');
  });
});
