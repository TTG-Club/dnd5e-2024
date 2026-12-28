import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import {
  createActor,
  createCreature,
  createEffect,
  createToken,
  createZone,
  engine,
  GRID,
  sightFacts,
} from './scenarios/_fixtures.mjs';

/**
 * «Видит ли одно существо другое» — правило D&D поверх фактов ядра
 * (`src/engine/sceneSight.ts`). Ядро отдаёт геометрию и свет, правило собирает
 * система: зрение смотрящего, слепота, невидимость, тёмное, слепое и истинное
 * зрение, «Видение невидимого».
 */

/** Дальность тёмного зрения в сценариях, фт */
const DARKVISION_FEET = 60;

/** Сетка сцены в метрах: клетка 1,5 м */
const METER_GRID = { ...GRID, scale: 1.5, units: 'm' };

/**
 * Зрение смотрящего по умолчанию: включено, без предела дальности, тёмного и
 * особого зрения нет.
 *
 * @param {object} overrides - что отличается
 * @returns {object} зрение
 */
function abilityOf(overrides = {}) {
  return {
    enabled: true,
    darkvision: 0,
    blindsight: 0,
    truesight: 0,
    seesInvisible: false,
    ...overrides,
  };
}

/**
 * Существо с настройками зрения фишки.
 *
 * @param {string} id - сущность
 * @param {object} vision - настройки зрения фишки
 * @param {object[]} activeEffects - эффекты
 * @returns {object} существо
 */
function creatureWith(id, vision = {}, activeEffects = []) {
  const creature = createCreature({ id, activeEffects });

  creature.token = {
    ...creature.token,
    vision: { enabled: true, range: 0, darkvision: 0, angle: 360, ...vision },
  };

  return creature;
}

/**
 * Источник фактов: у каждой сущности одна фишка, факты одни на все пары.
 *
 * @param {object | null} facts - факты, которые отдаёт ядро
 * @returns {object} источник
 */
function sourceOf(facts) {
  return {
    getSightBetween: () => facts,
    listTokenIds: (entity) => [`token_${entity.id}`],
  };
}

/**
 * Видит ли смотрящий цель по одним фактам ядра: укрытия система не знает.
 *
 * @param {object} facts - факты о паре фишек
 * @param {object} ability - зрение смотрящего
 * @returns {boolean} видна ли цель
 */
function canSee(facts, ability) {
  return engine.canSeePair({ facts }, ability);
}

describe('правило «видит» по фактам ядра', () => {
  it('цель на свету и ничем не закрыта — видна', () => {
    assert.equal(canSee(sightFacts(), abilityOf()), true);
  });

  it('стена, сектор обзора и выключенное зрение — не видна', () => {
    assert.equal(
      canSee(sightFacts({ lineOfSight: false }), abilityOf()),
      false,
    );

    assert.equal(
      canSee(sightFacts({ inVisionCone: false }), abilityOf()),
      false,
    );

    assert.equal(canSee(sightFacts(), abilityOf({ enabled: false })), false);
  });

  it('освещённую цель видно на любом расстоянии: дальность фишки — настройка карты', () => {
    assert.equal(canSee(sightFacts({ distance: 500 }), abilityOf()), true);

    const archer = creatureWith('creature_archer', { range: 60 });
    const goblin = creatureWith('creature_goblin');

    const sight = engine.createSceneSight(
      sourceOf(sightFacts({ distance: 150 })),
    );

    assert.equal(sight.canSee(archer, goblin), true);

    assert.equal(
      engine.resolveAttackSight(sight, archer, goblin).isTargetUnseen,
      false,
      'лучник на 150 футах помехи за невидимую цель не получает',
    );
  });

  it('в темноте видно только на дальность тёмного зрения', () => {
    const dark = sightFacts({ seenLight: 'dark', targetLight: 'dark' });

    assert.equal(canSee(dark, abilityOf()), false);

    assert.equal(
      canSee(dark, abilityOf({ darkvision: DARKVISION_FEET })),
      true,
    );

    assert.equal(
      canSee(
        { ...dark, distance: 65 },
        abilityOf({ darkvision: DARKVISION_FEET }),
      ),
      false,
    );
  });

  it('тусклый свет — тоже свет', () => {
    assert.equal(canSee(sightFacts({ seenLight: 'dim' }), abilityOf()), true);
  });

  it('слепое зрение: глаза, темнота и сектор не важны, важны преграда и дальность', () => {
    const blind = abilityOf({ enabled: false, blindsight: 30 });

    const darkBehind = sightFacts({
      seenLight: 'dark',
      targetLight: 'dark',
      inVisionCone: false,
    });

    assert.equal(canSee(darkBehind, blind), true);

    assert.equal(canSee({ ...darkBehind, distance: 35 }, blind), false);

    assert.equal(canSee({ ...darkBehind, lineOfSight: false }, blind), false);
  });

  it('слепое зрение: туман не помеха, а закрытое окно — полное укрытие', () => {
    const blindsight = abilityOf({ blindsight: 60 });
    const inFog = sightFacts({ lineOfSight: false, seenLight: 'dark' });

    const sees = (facts, isCovered, ability) =>
      engine.canSeePair({ facts, hasTotalCover: () => isCovered }, ability);

    assert.equal(sees(inFog, false, blindsight), true, 'туман — не укрытие');
    assert.equal(sees(inFog, true, blindsight), false, 'за стеной');

    assert.equal(
      sees(sightFacts({ seenLight: 'dark' }), true, blindsight),
      false,
      'стекло взгляд пропускает, но укрывает целиком',
    );

    assert.equal(
      sees(inFog, undefined, blindsight),
      false,
      'стен система не знает — судит по линии взгляда ядра',
    );

    assert.equal(
      sees(inFog, false, abilityOf({ truesight: 60 })),
      false,
      'истинное зрение сквозь туман не видит',
    );

    assert.equal(sees(inFog, false, abilityOf()), false);
  });

  it('укрытие не считается, если слепого зрения нет или цель дальше него', () => {
    const facts = sightFacts({ distance: 60 });

    const hasTotalCover = () => {
      throw new Error('укрытие посчитано зря');
    };

    for (const ability of [abilityOf(), abilityOf({ blindsight: 30 })]) {
      assert.equal(engine.canSeePair({ facts, hasTotalCover }, ability), true);
    }
  });

  it('истинное зрение: темнота не важна, а слепота, сектор и преграда — важны', () => {
    const dark = sightFacts({ seenLight: 'dark', targetLight: 'dark' });
    const truesight = abilityOf({ truesight: 30 });

    assert.equal(canSee(dark, truesight), true);

    for (const [facts, ability] of [
      [{ ...dark, distance: 35 }, truesight],
      [{ ...dark, inVisionCone: false }, truesight],
      [{ ...dark, lineOfSight: false }, truesight],
      [dark, { ...truesight, enabled: false }],
    ]) {
      assert.equal(canSee(facts, ability), false);
    }
  });

  it('сквозь невидимость: особое зрение или «Видение невидимого», но не обычные глаза', () => {
    const lit = sightFacts();
    const dark = sightFacts({ seenLight: 'dark', targetLight: 'dark' });
    const seesInvisible = abilityOf({ seesInvisible: true });

    const sees = (facts, ability) =>
      engine.canSeePairThroughHiding({ facts }, ability);

    assert.equal(sees(lit, abilityOf({ darkvision: 60 })), false);
    assert.equal(sees(lit, abilityOf({ blindsight: 30 })), true);
    assert.equal(sees(lit, abilityOf({ truesight: 30 })), true);
    assert.equal(sees(lit, seesInvisible), true);
    assert.equal(sees(dark, seesInvisible), false, 'в темноте — как обычного');

    assert.equal(
      sees(dark, { ...seesInvisible, darkvision: DARKVISION_FEET }),
      true,
    );
  });

  it('цель освещена только с невидимой стороны — видимая часть в темноте', () => {
    assert.equal(
      canSee(
        sightFacts({ targetLight: 'bright', seenLight: 'dark' }),
        abilityOf(),
      ),
      false,
    );
  });
});

describe('слепое и истинное зрение: откуда берётся', () => {
  it('существо: разбор строки чувств статблока', () => {
    const cases = [
      ['слепое зрение 10 фт., пассивная Внимательность 14', 10, 0, 0],
      ['Тёмное зрение 120 фт., Слепое зрение 60 фт.', 60, 0, 0],
      ['истинное зрение 120 футов; пассивная внимательность 20', 0, 120, 0],
      ['со слепым зрением до 30 фт и истинным зрением (60 фт)', 30, 60, 0],
      [
        'Blindsight 60 ft., Truesight 120 ft.; Passive Perception 21',
        60,
        120,
        0,
      ],
      ['слепое зрение 3 м, истинное зрение 1,5 метра', 10, 5, 0],
      ['слепое зрение 30', 30, 0, 0],
      // Чувство без числа не забирает дальность соседнего
      ['слепое зрение, тёмное зрение 60 фт.', 0, 0, 0],
      ['тёмное зрение 60 фт., чувство вибрации 60 фт.', 0, 0, 60],
      ['Tremorsense 30 ft.', 0, 0, 30],
      ['слепое зрение 5 клеток', 0, 0, 0],
      ['слепое зрение', 0, 0, 0],
      ['', 0, 0, 0],
    ];

    for (const [text, blindsight, truesight, tremorsense] of cases) {
      assert.deepEqual(
        engine.parseSenseText(text),
        { blindsight, truesight, tremorsense },
        text,
      );
    }
  });

  it('у записи старого мира строки чувств нет — нормализация её заводит', () => {
    for (const senses of [undefined, null, 60, ['слепое зрение 60 фт.']]) {
      const bat = createCreature();

      bat.system.senses = senses;
      engine.normalizeCreature(bat);

      assert.equal(bat.system.senses, '');

      assert.deepEqual(engine.readOwnSenses(bat), {
        blindsight: 0,
        truesight: 0,
        tremorsense: 0,
      });
    }

    const owl = createCreature();

    owl.system.senses = 'слепое зрение 60 фт.';
    engine.normalizeCreature(owl);

    assert.equal(owl.system.senses, 'слепое зрение 60 фт.');
  });

  it('существо и персонаж: источники не складываются, берётся большая дальность', () => {
    const sense = (key, value) =>
      createEffect(key, {
        changes: [{ key, mode: 'upgrade', value: String(value) }],
      });

    const bat = createCreature({
      activeEffects: [sense('sense.blindsight', 30)],
    });

    const batWithSense = {
      ...bat,
      system: { ...bat.system, senses: 'слепое зрение 60 фт.' },
    };

    const abilityFor = (entity) => engine.resolveSightAbility(entity, GRID);

    assert.equal(abilityFor(batWithSense).blindsight, 60);
    assert.equal(abilityFor(bat).blindsight, 30);

    const seer = createActor({
      activeEffects: [sense('sense.truesight', 60)],
      features: [
        {
          id: 'feature_seer',
          name: 'Боец вслепую',
          featData: {
            modifiers: { senses: [{ type: 'blindsight', range: 10 }] },
          },
        },
      ],
    });

    assert.equal(abilityFor(seer).blindsight, 10);
    assert.equal(abilityFor(seer).truesight, 60);

    // На сцене в метрах — теми же клетками: 10 фт — 3 м
    assert.equal(engine.resolveSightAbility(seer, METER_GRID).blindsight, 3);
  });
});

describe('зрение существа', () => {
  it('берётся из настроек фишки', () => {
    const scout = creatureWith('creature_scout', {
      range: 120,
      darkvision: DARKVISION_FEET,
    });

    assert.deepEqual(
      engine.resolveSightAbility(scout),
      abilityOf({ darkvision: DARKVISION_FEET }),
    );
  });

  it('выключенное зрение фишки и ослепление — зрения нет', () => {
    const noVision = creatureWith('creature_golem', { enabled: false });

    const blinded = creatureWith('creature_bat', {}, [
      createEffect('Ослепление', { flags: ['vision.blinded'] }),
    ]);

    assert.equal(engine.resolveSightAbility(noVision).enabled, false);
    assert.equal(engine.resolveSightAbility(blinded).enabled, false);
  });

  it('ослепление зоны не гасит зрение иммунному к Ослеплению', () => {
    // Так кладёт состояние зоны ядро: прямо в эффекты, мимо проверки системы
    const zoneBlindness = () =>
      createEffect('aura_cond_zone', {
        conditionKey: 'blinded',
        flags: ['vision.blinded'],
      });

    const immuneCreature = creatureWith('creature_ooze', {}, [zoneBlindness()]);

    immuneCreature.system.defenses.conditionImmunities = ['blinded'];

    const ringBearer = creatureWith('creature_ring', {}, [
      zoneBlindness(),
      createEffect('Кольцо', { conditionImmunities: ['blinded'] }),
    ]);

    const ordinary = creatureWith('creature_orc', {}, [zoneBlindness()]);

    assert.equal(engine.resolveSightAbility(immuneCreature).enabled, true);
    assert.equal(engine.resolveSightAbility(ringBearer).enabled, true);
    assert.equal(engine.resolveSightAbility(ordinary).enabled, false);
  });

  it('сцена в метрах: дальности в футах правил переведены в метры', () => {
    const scout = creatureWith('creature_scout', {
      range: 120,
      darkvision: DARKVISION_FEET,
    });

    // Клетка 1,5 м — клетка правил: 60 фт — ровно 12 клеток
    assert.deepEqual(
      engine.resolveSightAbility(scout, METER_GRID),
      abilityOf({ darkvision: 18 }),
    );

    // 2 м на клетку — точный пересчёт
    assert.deepEqual(
      engine.resolveSightAbility(scout, { ...METER_GRID, scale: 2 }),
      abilityOf({ darkvision: 18.288 }),
    );

    // Сетка в футах и сетка без единицы — футы, как раньше
    assert.equal(engine.resolveSightAbility(scout, GRID).darkvision, 60);
    assert.equal(engine.resolveSightAbility(scout, {}).darkvision, 60);
  });

  it('правка сущности на месте видна сразу: кэша по объекту нет', () => {
    const hero = creatureWith('creature_hero');

    assert.equal(engine.resolveSightAbility(hero).enabled, true);

    // Так правит сущность сервер: объект тот же, эффекты новые
    hero.activeEffects = [
      createEffect('Ослепление', { flags: ['vision.blinded'] }),
    ];

    assert.equal(engine.resolveSightAbility(hero).enabled, false);
  });
});

describe('видимость и свет сцены для правил', () => {
  const viewer = creatureWith('creature_viewer');
  const target = creatureWith('creature_target');

  it('без источника фактов видимости нет', () => {
    assert.equal(engine.createSceneSight(undefined), undefined);
  });

  it('нет фактов о паре — ответ «неизвестно», а не «не видит»', () => {
    const sight = engine.createSceneSight(sourceOf(null));

    assert.equal(sight.canSee(viewer, target), undefined);
    assert.equal(sight.lightOf(viewer), undefined);
  });

  it('сущности нет на сцене — ответ «неизвестно»', () => {
    const sight = engine.createSceneSight({
      getSightBetween: () => sightFacts(),
      listTokenIds: () => [],
    });

    assert.equal(sight.canSee(viewer, target), undefined);
  });

  it('видит цель на свету и не видит за стеной', () => {
    assert.equal(
      engine.createSceneSight(sourceOf(sightFacts())).canSee(viewer, target),
      true,
    );

    assert.equal(
      engine
        .createSceneSight(sourceOf(sightFacts({ lineOfSight: false })))
        .canSee(viewer, target),
      false,
    );
  });

  it('невидимую цель обычными глазами не видно, как бы светло ни было', () => {
    const hidden = creatureWith('creature_hidden', {}, [
      createEffect('Невидимость', { flags: ['vision.invisible'] }),
    ]);

    assert.equal(
      engine.createSceneSight(sourceOf(sightFacts())).canSee(viewer, hidden),
      false,
    );
  });

  it('невидимую цель видит слепое и истинное зрение и «Видение невидимого»', () => {
    const hidden = creatureWith('creature_hidden', {}, [
      createEffect('Невидимость', { flags: ['vision.invisible'] }),
    ]);

    const seer = creatureWith('creature_seer', {}, [
      createEffect('Видение невидимого', { flags: ['vision.seeInvisible'] }),
    ]);

    const grimlock = creatureWith('creature_grimlock');

    grimlock.system = { ...grimlock.system, senses: 'слепое зрение 30 фт.' };

    const seesAt = (watcher, distance) =>
      engine
        .createSceneSight(sourceOf(sightFacts({ distance })))
        .canSee(watcher, hidden);

    assert.equal(seesAt(seer, 120), true);
    assert.equal(seesAt(grimlock, 30), true);
    assert.equal(seesAt(grimlock, 35), false);
  });

  it('видит ли сквозь засаду — ответ есть только при фактах ядра', () => {
    const seer = creatureWith('creature_seer', {}, [
      createEffect('Видение невидимого', { flags: ['vision.seeInvisible'] }),
    ]);

    const ask = (watcher, facts) =>
      engine
        .createSceneSight(sourceOf(facts))
        .seesThroughHiding(watcher, target);

    assert.equal(ask(seer, sightFacts()), true);
    assert.equal(ask(viewer, sightFacts()), false);
    assert.equal(ask(seer, null), undefined);
  });

  it('копий существа несколько — берётся лучшая пара', () => {
    const sight = engine.createSceneSight({
      getSightBetween: (viewerTokenId) =>
        sightFacts({ lineOfSight: viewerTokenId === 'near' }),
      listTokenIds: (entity) =>
        entity.id === viewer.id ? ['far', 'near'] : ['token_target'],
    });

    assert.equal(sight.canSee(viewer, target), true);
  });

  it('освещённость существа — свет его места', () => {
    assert.equal(
      engine
        .createSceneSight(sourceOf(sightFacts({ viewerLight: 'dim' })))
        .lightOf(viewer),
      'dim',
    );
  });
});

describe('факты из контекста срабатывания ядра', () => {
  const hero = createActor({ id: 'actor_hero' });

  /**
   * Сцена, на которой у сущности есть фишка.
   *
   * @param {object} entity - сущность
   * @returns {object} сцена вокруг неё
   */
  function surroundingsOf(entity) {
    return {
      token: createToken(entity.id, 0, 0),
      gridSettings: GRID,
      neighbors: [],
    };
  }

  it('старое ядро фактов не отдаёт — источника нет', () => {
    assert.equal(engine.createContextSightSource(undefined), undefined);

    assert.equal(
      engine.createContextSightSource({
        getSceneSurroundings: surroundingsOf,
      }),
      undefined,
    );
  });

  it('фишку сущности называет сцена, факты — ядро', () => {
    const asked = [];

    const source = engine.createContextSightSource({
      getSceneSurroundings: surroundingsOf,
      getSightBetween: (viewerTokenId, targetTokenId) => {
        asked.push([viewerTokenId, targetTokenId]);

        return sightFacts();
      },
    });

    assert.deepEqual(source.listTokenIds(hero), ['token_actor_hero']);

    source.getSightBetween('token_actor_hero', 'token_creature_wolf');

    assert.deepEqual(asked, [['token_actor_hero', 'token_creature_wolf']]);
  });

  it('туман и стены разделяет сцена ядра: слепое зрение видит сквозь туман, но не сквозь стену', () => {
    const bat = creatureWith('creature_bat');

    bat.system.senses = 'слепое зрение 60 фт.';

    const wolf = creatureWith('creature_wolf');

    const fog = createZone('ca_fog', [], {
      blocksVision: true,
      points: [
        { x: 150, y: -500 },
        { x: 350, y: -500 },
        { x: 350, y: 500 },
        { x: 150, y: 500 },
      ],
    });

    const wall = { id: 'wall', type: 'wall', points: [200, -500, 200, 500] };

    /**
     * Видит ли летучая мышь волка в четырёх клетках сквозь туман.
     *
     * @param {object[] | undefined} drawings - стены; нет — ядро их не отдало
     * @returns {boolean | undefined} ответ
     */
    const seesWolf = (drawings) =>
      engine
        .createSceneSight(
          engine.createContextSightSource({
            getSceneSurroundings: (entity) => {
              const [own, other] = entity === bat ? [bat, wolf] : [wolf, bat];

              const place = (item) =>
                createToken(item.id, item === bat ? 0 : 4, 0);

              return {
                token: place(own),
                gridSettings: GRID,
                neighbors: [{ token: place(other), entity: other }],
                areas: [fog],
                drawings,
              };
            },
            // Для ядра туман — та же преграда взгляду, что и стена
            getSightBetween: () =>
              sightFacts({ lineOfSight: false, distance: 20 }),
          }),
        )
        .canSee(bat, wolf);

    assert.equal(seesWolf([]), true);
    assert.equal(seesWolf([wall]), false);
    assert.equal(seesWolf(undefined), false, 'стен нет в ответе ядра');
  });

  it('сцена в метрах: тёмное зрение 60 фт видит в темноте на 18 м, но не на 20', () => {
    const scout = creatureWith('creature_scout', {
      darkvision: DARKVISION_FEET,
    });

    const wolf = createCreature({ id: 'creature_wolf' });

    /**
     * Видит ли разведчик волка в темноте на расстоянии сцены.
     *
     * @param {number} distance - расстояние, единицы сцены
     * @param {object} gridSettings - сетка сцены
     * @returns {boolean | undefined} видит ли
     */
    const seesAt = (distance, gridSettings) =>
      engine
        .createSceneSight(
          engine.createContextSightSource({
            getSceneSurroundings: (entity) => ({
              ...surroundingsOf(entity),
              gridSettings,
            }),
            getSightBetween: () =>
              sightFacts({
                distance,
                seenLight: 'dark',
                targetLight: 'dark',
              }),
          }),
        )
        .canSee(scout, wolf);

    assert.equal(seesAt(18, METER_GRID), true);
    // Без пересчёта 60 «футов» читались бы как 60 метров
    assert.equal(seesAt(20, METER_GRID), false);
    // Та же дальность на сцене в футах
    assert.equal(seesAt(60, GRID), true);
    assert.equal(seesAt(65, GRID), false);
  });

  it('сущности нет на сцене — фишек нет', () => {
    const source = engine.createContextSightSource({
      getSceneSurroundings: () => null,
      getSightBetween: () => sightFacts(),
    });

    assert.deepEqual(source.listTokenIds(hero), []);
  });
});

describe('видимость в броске атаки', () => {
  const attacker = creatureWith('creature_attacker');
  const target = creatureWith('creature_target');

  /**
   * Видимость сцены, где каждая сторона видит или не видит другую.
   *
   * @param {boolean} attackerSees - атакующий видит цель
   * @param {boolean} targetSees - цель видит атакующего
   * @param {string | null} seerId - кто видит сквозь невидимость и засаду
   * @returns {object} видимость
   */
  function sightOf(attackerSees, targetSees, seerId = null) {
    return {
      canSee: (viewer) =>
        viewer.id === attacker.id ? attackerSees : targetSees,
      seesThroughHiding: (viewer) => viewer.id === seerId,
      lightOf: () => 'bright',
    };
  }

  /** Видимость ничего не меняет в броске */
  const plain = {
    isTargetUnseen: false,
    isAttackerUnseen: false,
    isTargetSeenThroughHiding: false,
    isAttackerSeenThroughHiding: false,
  };

  it('обе стороны видят друг друга — бросок не меняется', () => {
    assert.deepEqual(
      engine.resolveAttackSight(sightOf(true, true), attacker, target),
      plain,
    );
  });

  it('кто видит сквозь невидимость и засаду — названо по сторонам', () => {
    assert.deepEqual(
      engine.resolveAttackSight(
        sightOf(true, true, attacker.id),
        attacker,
        target,
      ),
      { ...plain, isTargetSeenThroughHiding: true },
    );

    assert.deepEqual(
      engine.resolveAttackSight(
        sightOf(true, true, target.id),
        attacker,
        target,
      ),
      { ...plain, isAttackerSeenThroughHiding: true },
    );
  });

  it('цель не видна — помеха; атакующий не виден — преимущество', () => {
    assert.deepEqual(
      engine.resolveAttackSight(sightOf(false, true), attacker, target),
      { ...plain, isTargetUnseen: true },
    );

    assert.deepEqual(
      engine.resolveAttackSight(sightOf(true, false), attacker, target),
      { ...plain, isAttackerUnseen: true },
    );
  });

  it('видимость неизвестна или цели нет — бросок не меняется', () => {
    const unknown = {
      canSee: () => undefined,
      seesThroughHiding: () => undefined,
      lightOf: () => undefined,
    };

    assert.deepEqual(
      engine.resolveAttackSight(unknown, attacker, target),
      plain,
    );

    assert.deepEqual(
      engine.resolveAttackSight(undefined, attacker, target),
      plain,
    );

    assert.deepEqual(
      engine.resolveAttackSight(sightOf(false, false), attacker, undefined),
      plain,
    );

    assert.deepEqual(
      engine.resolveAttackSight(sightOf(false, false), attacker, attacker),
      plain,
    );
  });

  it('окно броска называет причину помехи и преимущества', () => {
    const reasons = engine.explainAttackRollMode({
      attackType: 'melee',
      attackerFlags: new Set(),
      attackerEffects: [],
      rollContext: { hasAdvantage: false, hasDisadvantage: false },
      targetFlags: new Set(),
      targetEffects: [],
      isBeyondNormalRange: false,
      isTargetUnseen: true,
      isAttackerUnseen: true,
    });

    assert.deepEqual(reasons, {
      advantage: ['цель не видит атакующего'],
      disadvantage: ['цель не видна'],
    });
  });

  it('преимущество от невидимого атакующего и помеха гасят друг друга', () => {
    const attackerFlags = new Set([engine.UNSEEN_ATTACKER_ADVANTAGE_FLAG]);

    assert.equal(
      engine.resolveAttackRollMode({ attackerFlags, attackType: 'melee' }),
      'advantage',
    );

    assert.equal(
      engine.resolveAttackRollMode({
        attackerFlags,
        attackType: 'melee',
        forceDisadvantage: true,
      }),
      'normal',
    );
  });
});

describe('свет сцены там, где другой стороны нет: зона, отдых, включение', () => {
  /** Отметка, которую ставит срабатывание «только в темноте» */
  const DARK_TAG = 'inDark';

  /**
   * Эффект, который на событии ставит отметку, только если носитель в темноте.
   *
   * @param {string} event - событие срабатывания
   * @param {object} overrides - остальные поля эффекта
   * @returns {object} эффект
   */
  function darkOnlyEffect(event, overrides = {}) {
    return createEffect(`Тень (${event})`, {
      triggers: [
        {
          id: `trigger_${event}`,
          event,
          condition: 'self.light === "dark"',
          actions: [{ type: 'applyTag', tag: DARK_TAG }],
        },
      ],
      ...overrides,
    });
  }

  /**
   * Стоит ли на сущности отметка «в темноте».
   *
   * @param {object} entity - сущность или её изменённые поля
   * @returns {boolean} сработало ли
   */
  function isMarked(entity) {
    return (entity.activeEffects ?? []).some(
      (effect) => effect.tag === DARK_TAG,
    );
  }

  /**
   * Свет сцены с одной освещённостью на всех.
   *
   * @param {string} light - освещённость
   * @returns {object} видимость и свет
   */
  function lightOf(light) {
    return { canSee: () => undefined, lightOf: () => light };
  }

  it('вход в зону: условие «в темноте» читает свет сцены у ядра', () => {
    const system = new engine.Dnd5eVttSystem();

    /**
     * Входит в зону и отвечает, сработал ли её эффект.
     *
     * @param {string | undefined} light - освещённость; нет — старое ядро
     * @returns {boolean} сработало ли
     */
    const enterZone = (light) => {
      const wolf = createCreature({ id: 'creature_wolf' });
      const zone = createZone('zone_shade', [darkOnlyEffect('enter')]);

      system.syncAreaEffects(wolf, new Set(), new Set([zone.id]), [zone], {
        getSceneSurroundings: () => ({
          token: createToken(wolf.id, 0, 0),
          gridSettings: GRID,
          neighbors: [],
        }),
        ...(light
          ? { getSightBetween: () => sightFacts({ viewerLight: light }) }
          : {}),
      });

      return isMarked(wolf);
    };

    assert.equal(enterZone('dark'), true);
    assert.equal(enterZone('bright'), false);
    assert.equal(enterZone(undefined), false, 'без фактов условие молчит');
  });

  it('отдых: условие «в темноте» читает свет сцены у клиента', () => {
    /**
     * Отдыхает и отвечает, сработал ли эффект.
     *
     * @param {object | undefined} sight - свет сцены; нет — сцена не открыта
     * @returns {boolean} сработало ли
     */
    const rest = (sight) => {
      const hero = createActor({ activeEffects: [darkOnlyEffect('rest')] });

      return isMarked(
        engine.applyActorRest(hero, 'long', {
          triggerAnswers: new Map(),
          ...(sight ? { sight } : {}),
        }),
      );
    };

    assert.equal(rest(lightOf('dark')), true);
    assert.equal(rest(lightOf('dim')), false);
    assert.equal(rest(undefined), false, 'без фактов условие молчит');
  });

  it('включение эффекта: условие «в темноте» читает свет сцены у клиента', () => {
    /**
     * Включает эффект и отвечает, сработало ли его «при включении».
     *
     * @param {object | undefined} sight - свет сцены; нет — сцена не открыта
     * @returns {boolean} сработало ли
     */
    const activate = (sight) => {
      const cloak = darkOnlyEffect('activate', {
        disabled: true,
        activation: { cost: 'bonus' },
      });

      const hero = createActor({ activeEffects: [cloak] });

      return isMarked(
        engine.activateEffectOnEntity(
          hero,
          cloak.id,
          undefined,
          undefined,
          sight ? { sight } : {},
        ),
      );
    };

    assert.equal(activate(lightOf('dark')), true);
    assert.equal(activate(lightOf('bright')), false);
    assert.equal(activate(undefined), false, 'без фактов условие молчит');
  });
});
