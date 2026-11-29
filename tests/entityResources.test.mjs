import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import {
  change,
  createActor,
  createCreature,
  createEffect,
  engine,
} from './scenarios/_fixtures.mjs';

/**
 * Хиты как ресурс ядра (VTTG 0.9.920+): полоса над фишкой, «лежит / выбыл»,
 * кнопки «+» / «−» и случайный запас копии существа идут через систему, а не
 * через чтение `system.hitPoints` ядром.
 */

const system = new engine.Dnd5eVttSystem();

/**
 * Персонаж с заданными хитами.
 *
 * @param {object} hitPoints - хиты листа
 * @param {object[]} activeEffects - эффекты персонажа
 * @returns {object} персонаж
 */
function heroWith(hitPoints, activeEffects = []) {
  const hero = createActor({ activeEffects });

  hero.system.hitPoints = { ...hero.system.hitPoints, ...hitPoints };

  return hero;
}

/**
 * Существо с заданными хитами.
 *
 * @param {object} hitPoints - хиты статблока
 * @returns {object} существо
 */
function creatureWith(hitPoints) {
  const creature = createCreature();

  creature.system.hitPoints = hitPoints;

  return creature;
}

describe('getEntityResources — хиты одной главной полосой', () => {
  it('отдаёт текущие, максимум и временные хиты персонажа', () => {
    const hero = heroWith({ current: 7, max: 20, temp: 3 });

    assert.deepEqual(system.getEntityResources(hero), [
      {
        key: 'hp',
        label: 'Хиты',
        current: 7,
        max: 20,
        temp: 3,
        primary: true,
        health: true,
      },
    ]);
  });

  it('хиты помечены здоровьем: ядро красит и подписывает их по таблице мира', () => {
    const [heroHitPoints] = system.getEntityResources(
      heroWith({ current: 0, max: 20 }),
    );

    const [creatureHitPoints] = system.getEntityResources(
      creatureWith({ average: 11, current: 0 }),
    );

    assert.equal(heroHitPoints.health, true);
    assert.equal(creatureHitPoints.health, true);
    // Цвет и слово D&D не задаёт сама — их берёт ядро из таблицы мира
    assert.equal(heroHitPoints.color, undefined);
    assert.equal(heroHitPoints.stateLabel, undefined);
  });

  it('максимум учитывает эффекты, как плитка хитов листа', () => {
    const hero = heroWith({ current: 25, max: 20, temp: 0 }, [
      createEffect('aid', { changes: [change('hitPoints.max', '5')] }),
    ]);

    assert.equal(system.getEntityResources(hero)[0].max, 25);
  });

  it('существо без явных хитов показано целым по среднему статблока', () => {
    const [hitPoints] = system.getEntityResources(
      creatureWith({ average: 11, formula: '2к8 + 2' }),
    );

    assert.equal(hitPoints.current, 11);
    assert.equal(hitPoints.max, 11);
  });

  it('совпадает с прежним ответом getEntityHitPoints', () => {
    const hero = heroWith({ current: 4, max: 9, temp: 2 });
    const [hitPoints] = system.getEntityResources(hero);

    assert.deepEqual(
      { current: hitPoints.current, max: hitPoints.max, temp: hitPoints.temp },
      system.getEntityHitPoints(hero),
    );
  });
});

describe('getEntityVitality — кто лежит и кто выбыл', () => {
  it('существо на нуле хитов лежит и выбыло из боя', () => {
    assert.deepEqual(
      system.getEntityVitality(creatureWith({ average: 11, current: 0 })),
      { down: true, defeated: true },
    );
  });

  it('персонаж на нуле хитов лежит, но очередь его дожидается', () => {
    assert.deepEqual(
      system.getEntityVitality(heroWith({ current: 0, max: 20 })),
      { down: true, defeated: false },
    );
  });

  it('персонаж, погибший после трёх проваленных спасбросков от смерти, выбыл', () => {
    const hero = heroWith({ current: 0, max: 20 });

    hero.system.deathSaves = { successes: 0, failures: 2 };

    engine.applyDeathSaveResult(
      hero,
      engine.resolveDeathSave(engine.readDeathSaves(hero), 5, 5),
    );

    assert.equal(engine.isActorDead(hero), true, 'третий провал');

    assert.deepEqual(system.getEntityVitality(hero), {
      down: true,
      defeated: true,
    });
  });

  it('персонаж без сознания с провалами, но живой, не выбывает', () => {
    const hero = heroWith({ current: 0, max: 20 });

    hero.system.deathSaves = { successes: 1, failures: 2 };

    assert.equal(engine.isActorDead(hero), false);

    assert.deepEqual(system.getEntityVitality(hero), {
      down: true,
      defeated: false,
    });
  });

  it('существо ниже нуля хитов лежит и выбыло, как на нуле', () => {
    assert.deepEqual(
      system.getEntityVitality(creatureWith({ average: 11, current: -3 })),
      { down: true, defeated: true },
    );
  });

  it('раненый стоит', () => {
    assert.deepEqual(
      system.getEntityVitality(heroWith({ current: 1, max: 20 })),
      { down: false, defeated: false },
    );
  });

  it('сущность без максимума хитов не лежит никогда', () => {
    assert.deepEqual(
      system.getEntityVitality(creatureWith({ average: 0, current: 0 })),
      { down: false, defeated: false },
    );
  });
});

describe('setEntityResourceValue — кнопки хитов у фишки', () => {
  it('пишет только текущие хиты и не трогает исходную сущность', () => {
    const hero = heroWith({ current: 10, max: 20, temp: 4 });
    const changed = system.setEntityResourceValue(hero, 'hp', 6);

    assert.deepEqual(changed.system.hitPoints, {
      current: 6,
      max: 20,
      temp: 4,
    });

    assert.equal(hero.system.hitPoints.current, 10);
    assert.notEqual(changed.system.hitPoints, hero.system.hitPoints);
  });

  it('не пускает хиты ниже нуля и выше максимума с эффектами', () => {
    const hero = heroWith({ current: 10, max: 20 }, [
      createEffect('aid', { changes: [change('hitPoints.max', '5')] }),
    ]);

    assert.equal(
      system.setEntityResourceValue(hero, 'hp', 99).system.hitPoints.current,
      25,
    );

    assert.equal(
      system.setEntityResourceValue(hero, 'hp', -3).system.hitPoints.current,
      0,
    );
  });

  it('существу без явных хитов записывает текущие, максимум не выдумывает', () => {
    const changed = system.setEntityResourceValue(
      creatureWith({ average: 11 }),
      'hp',
      5,
    );

    assert.equal(changed.system.hitPoints.current, 5);
    assert.equal(changed.system.hitPoints.max, undefined);
  });

  it('чужой ресурс и нечисло отвергает', () => {
    const hero = heroWith({ current: 10, max: 20 });

    assert.equal(system.setEntityResourceValue(hero, 'stress', 1), null);
    assert.equal(system.setEntityResourceValue(hero, 'hp', Number.NaN), null);
  });
});

describe('случайный запас хитов копии существа', () => {
  it('бросает формулу хитов статблока', () => {
    const rolled = system.rollCreatureInstanceResource(
      creatureWith({ average: 11, formula: '2d8 + 2' }),
    );

    assert.ok(rolled >= 4 && rolled <= 18, `вне диапазона 2к8+2: ${rolled}`);
  });

  it('без формулы запас не перекрывается', () => {
    assert.equal(
      system.rollCreatureInstanceResource(creatureWith({ average: 11 })),
      undefined,
    );
  });

  it('кладёт запас текущим значением и максимумом копии', () => {
    const source = creatureWith({ average: 11, formula: '2d8 + 2' });
    const copy = system.applyCreatureInstanceResource(source, 14.7);

    assert.deepEqual(copy.system.hitPoints, {
      average: 11,
      formula: '2d8 + 2',
      current: 14,
      max: 14,
    });

    assert.equal(source.system.hitPoints.current, undefined);
  });

  it('число от клиента ниже единицы поднимает до единицы, нечисло отбрасывает', () => {
    const source = creatureWith({ average: 11 });

    assert.equal(
      system.applyCreatureInstanceResource(source, -4).system.hitPoints.current,
      1,
    );

    assert.equal(
      system.applyCreatureInstanceResource(source, Number.NaN),
      source,
    );
  });
});
