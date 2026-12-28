import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import {
  CELL_SIZE,
  createActor,
  createCreature,
  createEffect,
  createToken,
  engine,
  FEET_PER_CELL,
  GRID,
  sightFacts,
} from './scenarios/_fixtures.mjs';

/**
 * Чья фишка видна на карте — ответ системы ядру (`canEntitySee`, VTTG 1.0.221).
 * Раньше решало одно ядро: невидимого не видел никто, даже союзник и тот, кто
 * видит невидимых, а слепое зрение фишку в тумане не показывало.
 */

const system = new engine.Dnd5eVttSystem();

/** Невидимость: флаг, который ставит состояние «Невидимый» */
const INVISIBLE = createEffect('Невидимый', { flags: ['vision.invisible'] });

/** «Видение невидимого» */
const SEE_INVISIBLE = createEffect('Видение невидимого', {
  flags: ['vision.seeInvisible'],
});

/** Засада со Сл поиска 18 */
const HIDDEN = engine.buildHiddenEffect(18);

/** Дальность особых чувств в сценариях, фт */
const SENSE_FEET = 60;

/** Факты «в тумане» и «в магической тьме»: стены между фишками нет */
const IN_FOG = sightFacts({ lineOfSight: false, blockedByArea: 'opaque' });

const IN_DARKNESS = sightFacts({
  lineOfSight: false,
  blockedByArea: 'darkness',
  seenLight: 'dark',
  targetLight: 'dark',
});

/** Факты «в обычной темноте» */
const IN_DARK = sightFacts({ seenLight: 'dark', targetLight: 'dark' });

/** Факты «за стеной» */
const BEHIND_WALL = sightFacts({ lineOfSight: false, blockedBy: ['wall'] });

/**
 * Смотрящий с особым чувством.
 *
 * @param {'blindsight' | 'truesight'} sense - чувство
 * @returns {object} персонаж
 */
function viewerWithSense(sense) {
  return createActor({
    id: 'viewer',
    activeEffects: [
      createEffect(sense, {
        changes: [
          { key: `sense.${sense}`, mode: 'upgrade', value: `${SENSE_FEET}` },
        ],
      }),
    ],
  });
}

/**
 * Ответ системы о паре фишек.
 *
 * @param {object} viewer - смотрящий
 * @param {object} target - цель
 * @param {object} facts - факты ядра
 * @param {string} targetSide - отношение фишки цели; смотрящий — `friendly`
 * @returns {boolean | undefined} ответ
 */
function askSight(viewer, target, facts, targetSide = 'hostile') {
  return system.canEntitySee(viewer, target, {
    facts,
    gridSettings: { ...GRID, units: 'ft' },
    viewerToken: createToken(viewer.id, 0, 0, { disposition: 'friendly' }),
    targetToken: createToken(target.id, 6, 0, { disposition: targetSide }),
    settings: {},
  });
}

describe('видна ли чужая фишка: обычная цель', () => {
  const goblin = createCreature({ id: 'goblin' });

  it('без особых чувств система молчит — решает ядро', () => {
    const viewer = createActor({ id: 'viewer' });

    for (const facts of [sightFacts(), IN_FOG, IN_DARK, BEHIND_WALL]) {
      assert.equal(askSight(viewer, goblin, facts), undefined);
    }
  });

  it('слепое зрение показывает в темноте, тумане и тьме, но не за стеной и не дальше себя', () => {
    const viewer = viewerWithSense('blindsight');

    for (const facts of [IN_FOG, IN_DARKNESS, IN_DARK]) {
      assert.equal(askSight(viewer, goblin, facts), true);
    }

    assert.equal(askSight(viewer, goblin, BEHIND_WALL), undefined);

    assert.equal(
      askSight(viewer, goblin, { ...IN_FOG, distance: SENSE_FEET + 5 }),
      undefined,
    );
  });

  it('истинное зрение видит сквозь тьму, но не сквозь туман', () => {
    const viewer = viewerWithSense('truesight');

    assert.equal(askSight(viewer, goblin, IN_DARKNESS), true);
    assert.equal(askSight(viewer, goblin, IN_DARK), true);
    assert.equal(askSight(viewer, goblin, IN_FOG), undefined);
  });

  it('чужая сущность без данных системы — система молчит', () => {
    assert.equal(
      system.canEntitySee(
        { id: 'viewer', system: {} },
        { id: 'goblin', system: {} },
        {
          facts: sightFacts(),
          gridSettings: GRID,
          viewerToken: createToken('viewer', 0, 0),
          targetToken: createToken('goblin', 6, 0),
          settings: {},
        },
      ),
      undefined,
    );
  });
});

describe('видна ли чужая фишка: невидимый', () => {
  const ghost = createCreature({ id: 'ghost', activeEffects: [INVISIBLE] });
  const plain = createActor({ id: 'viewer' });

  const seer = createActor({ id: 'viewer', activeEffects: [SEE_INVISIBLE] });

  it('врага не видно, союзника видно', () => {
    assert.equal(askSight(plain, ghost, sightFacts()), false);
    assert.equal(askSight(plain, ghost, sightFacts(), 'neutral'), false);
    assert.equal(askSight(plain, ghost, sightFacts(), 'friendly'), true);
  });

  it('«Видение невидимого», слепое и истинное зрение показывают врага', () => {
    for (const viewer of [
      seer,
      viewerWithSense('blindsight'),
      viewerWithSense('truesight'),
    ]) {
      assert.equal(askSight(viewer, ghost, sightFacts()), true);
    }
  });

  it('союзник и «Видение невидимого» — как обычного: не в темноте, не за спиной, не за стеной', () => {
    for (const facts of [
      IN_DARK,
      BEHIND_WALL,
      IN_FOG,
      sightFacts({ inVisionCone: false }),
    ]) {
      assert.equal(askSight(seer, ghost, facts), false);
      assert.equal(askSight(plain, ghost, facts, 'friendly'), false);
    }
  });

  it('невидимого союзника видно не дальше обычных фишек', () => {
    const nearsighted = createActor({ id: 'viewer' });

    nearsighted.token = {
      ...nearsighted.token,
      vision: { enabled: true, range: 30, darkvision: 0, angle: 360 },
    };

    const at = (distance) =>
      askSight(nearsighted, ghost, sightFacts({ distance }), 'friendly');

    assert.equal(at(30), true);
    assert.equal(at(35), false);
  });
});

describe('видна ли чужая фишка: «В засаде»', () => {
  const rogue = createCreature({ id: 'rogue', activeEffects: [HIDDEN] });
  const plain = createActor({ id: 'viewer' });

  it('врагу спрятавшийся не виден, для союзника решает ядро', () => {
    assert.equal(askSight(plain, rogue, sightFacts()), false);
    assert.equal(askSight(plain, rogue, sightFacts(), 'friendly'), undefined);
  });

  it('слепое зрение находит и спрятавшегося', () => {
    assert.equal(
      askSight(viewerWithSense('blindsight'), rogue, sightFacts()),
      true,
    );
  });

  it('засаду сняли — фишка снова обычная', () => {
    const found = createCreature({
      id: 'rogue',
      activeEffects: engine.withoutHiddenEffects([HIDDEN]),
    });

    assert.equal(askSight(plain, found, sightFacts()), undefined);
  });
});

describe('видна ли чужая фишка: вместе с расчётом ядра', () => {
  /**
   * Область «закрывает обзор» поперёк ряда, между клетками 3 и 5.
   *
   * @param {'opaque' | 'darkness'} visionCover - чем закрывает
   * @returns {object} область
   */
  const cloud = (visionCover) => ({
    id: 'cloud',
    name: 'Облако',
    shape: 'polygon',
    points: [
      { x: 3 * CELL_SIZE, y: 0 },
      { x: 5 * CELL_SIZE, y: 0 },
      { x: 5 * CELL_SIZE, y: 12 * CELL_SIZE },
      { x: 3 * CELL_SIZE, y: 12 * CELL_SIZE },
    ],
    blocksVision: true,
    blocksLight: false,
    visionCover,
  });

  /** Стена между смотрящим и облаком */
  const WALL = {
    id: 'wall',
    type: 'wall',
    points: [2 * CELL_SIZE, 0, 2 * CELL_SIZE, 12 * CELL_SIZE],
  };

  const goblin = createCreature({ id: 'goblin' });

  /**
   * Ответ системы по настоящим фактам ядра: 30 футов по прямой.
   *
   * @param {object} viewer - смотрящий
   * @param {object} scene - области и стены
   * @returns {boolean | undefined} ответ
   */
  function askInScene(viewer, scene) {
    const gridSettings = { ...GRID, units: 'ft', scale: FEET_PER_CELL };
    const viewerToken = createToken('viewer', 0, 5);
    const targetToken = createToken('goblin', 6, 5);

    const facts = engine.createSceneSightResolver().getSightBetween(
      {
        id: 'scene',
        gridSettings,
        tokens: [viewerToken, targetToken],
        drawings: [],
        customAreas: [],
        lightingSettings: { darknessLevel: 0 },
        ...scene,
      },
      {
        findEntity: (entityId) =>
          [viewer, goblin].find((entity) => entity.id === entityId),
      },
      viewerToken.id,
      targetToken.id,
    );

    return system.canEntitySee(viewer, goblin, {
      facts,
      gridSettings,
      viewerToken,
      targetToken,
      settings: {},
    });
  }

  it('туман, тьма и стена на пути отличаются друг от друга', () => {
    const fog = { customAreas: [cloud('opaque')] };
    const darkness = { customAreas: [cloud('darkness')] };
    const walled = { ...fog, drawings: [WALL] };

    const blindsight = viewerWithSense('blindsight');
    const truesight = viewerWithSense('truesight');

    assert.equal(askInScene(blindsight, fog), true);
    assert.equal(askInScene(blindsight, darkness), true);
    assert.equal(askInScene(blindsight, walled), undefined);

    assert.equal(askInScene(truesight, fog), undefined);
    assert.equal(askInScene(truesight, darkness), true);
  });
});
