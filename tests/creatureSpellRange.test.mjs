import assert from 'node:assert/strict';

import { beforeEach, describe, it } from 'vitest';

import { loadClientModules } from './helpers/clientModules.mjs';
import { loadHandler } from './helpers/sourceHandler.mjs';
import {
  CELL_SIZE,
  createCreature,
  createToken,
  engine,
  GRID,
} from './scenarios/_fixtures.mjs';

/**
 * Дистанция заклинаний существа. Каст персонажа её проверял, а существо
 * дотягивалось куда угодно: «Леденящий луч» бил через всю карту, а «Огненный
 * шар» вставал в любую точку сцены.
 */

const CREATURE_SPELL_PATH = 'src/client/composables/creatureSpellCast.ts';

const MAGE = createCreature({ id: 'mage', name: 'Маг' });

/** Клетка мага: цели ставятся вправо от неё */
const MAGE_COLUMN = 0;

const ROW = 5;

/** «Леденящий луч»: бросок атаки, 60 футов — 12 клеток */
const RAY_OF_FROST = {
  id: 'ray-of-frost',
  name: 'Леденящий луч',
  level: 0,
  range: 60,
  rangeUnit: 'ft',
  deliveryType: 'ranged',
  saveType: 'none',
  damageParts: [{ formula: '1к8', type: 'cold' }],
};

/** «Огненный шар»: область в точке, 150 футов */
const FIREBALL = {
  id: 'fireball',
  name: 'Огненный шар',
  level: 3,
  range: 150,
  rangeUnit: 'ft',
  deliveryType: 'none',
  saveType: 'dexterity',
  areaOfEffect: { shape: 'circle', size: 20, unit: 'ft' },
  damageParts: [{ formula: '8к6', type: 'fire' }],
};

/** Сплошная стена во всю высоту сцены между магом и целью в клетке 4 */
const WALL = {
  id: 'wall',
  type: 'wall',
  points: [2 * CELL_SIZE, 0, 2 * CELL_SIZE, 12 * CELL_SIZE],
};

/** Сцена и выбранная цель: тест кладёт сюда свои */
const world = { scene: undefined, targetTokenId: undefined };

/** Отказы, которые увидел действовавший */
let refusals = [];

/** Настоящие проверки дистанции клиента над сценой теста */
const rangeChecks = await loadClientModules(
  `export * from './src/client/composables/useSceneRangeCheck.ts';`,
  {
    '/stores/targetStore': {
      useTargetStore: () => ({ targetTokenId: world.targetTokenId }),
    },
    '/stores/worldMeasureStore': {
      useWorldMeasureStore: () => ({ measure: engine.RULES_WORLD_MEASURE }),
    },
    '/stores/worldStore': {
      useWorldStore: () => ({ currentScene: world.scene, currentWorld: null }),
    },
    '@/core/entityUtils': { resolveTokenScale: () => 1 },
    './actionRefusal': {
      refuseAction: (title, description) =>
        refusals.push({ title, description }),
    },
    './useWorldEntities': {
      useWorldEntities: () => ({
        findCurrentDndEntity: (entityId) =>
          entityId === MAGE.id ? MAGE : undefined,
      }),
    },
  },
);

/**
 * Ставит на сцену мага и цель и берёт её в цель.
 *
 * @param {number} targetColumn - клетка цели
 * @param {object} overrides - чем сцена отличается
 */
function placeTarget(targetColumn, overrides = {}) {
  const target = createToken('goblin', targetColumn, ROW);

  world.scene = {
    gridSettings: { ...GRID, units: 'ft' },
    tokens: [createToken(MAGE.id, MAGE_COLUMN, ROW), target],
    ...overrides,
  };

  world.targetTokenId = target.id;
}

/**
 * Каст существа до проверки провала: всё, что решает дистанция, — настоящее.
 *
 * @returns {Promise<object>} вход каста и журнал
 */
async function loadCreatureCast() {
  const log = [];
  const placements = [];

  const start = await loadHandler(
    CREATURE_SPELL_PATH,
    'startCreatureSpellCast',
    {
      ...engine,
      ...rangeChecks,
      readCreature: () => MAGE,
      resolveSpellCastBlock: () => null,
      listAmbientEffects: () => [],
      isEntityInCombat: () => true,
      runWithEffectVariants: (spell, proceed) => proceed(spell),
      hasLiveCreatureSpellUsesLeft: () => true,
      findSpellGroupLimitBlock: () => undefined,
      runWithCastFailure: (_spell, _caster, _options, proceed) => {
        log.push('cast-failure-check');
        proceed();
      },
      buildRollSourceKey: (...parts) => parts.join(':'),
      closeRollWindow: () => false,
      openCreatureSpellRoll: () => {
        log.push('window');

        return true;
      },
      useSpellTemplateStore: () => ({
        requestPlacement: (...placement) => placements.push(placement),
      }),
    },
  );

  return {
    log,
    placements,
    cast: (spell) =>
      start(spell, undefined, {
        creatureId: MAGE.id,
        spendUse: () => log.push('use'),
        refuse: (_spell, refusal) => log.push(`refuse:${refusal.title}`),
      }),
  };
}

describe('дистанция заклинаний существа', () => {
  beforeEach(() => {
    refusals = [];
  });

  it('до цели в пределах дистанции каст идёт', async () => {
    placeTarget(12);

    const { log, cast } = await loadCreatureCast();

    cast(RAY_OF_FROST);

    assert.deepEqual(log, ['cast-failure-check', 'window']);
    assert.deepEqual(refusals, []);
  });

  it('дальше дистанции — отказ до провала каста: ни хода, ни применения', async () => {
    placeTarget(13);

    const { log, cast } = await loadCreatureCast();

    cast(RAY_OF_FROST);

    assert.deepEqual(log, []);
    assert.equal(refusals.length, 1);
    assert.equal(refusals[0].title, RAY_OF_FROST.name);
    assert.match(refusals[0].description, /65 фт/u);
    assert.match(refusals[0].description, /60 фт/u);
  });

  it('цель за стеной не достаётся и в пределах дистанции', async () => {
    placeTarget(4, { drawings: [WALL] });

    const { log, cast } = await loadCreatureCast();

    cast(RAY_OF_FROST);

    assert.deepEqual(log, []);
    assert.equal(refusals.length, 1);
    assert.match(refusals[0].description, /стеной/u);
  });

  it('без выбранной цели каст не задерживается', async () => {
    placeTarget(13);
    world.targetTokenId = undefined;

    const { log, cast } = await loadCreatureCast();

    cast(RAY_OF_FROST);

    assert.deepEqual(log, ['cast-failure-check', 'window']);
  });

  it('область: выбранная цель не мешает, предел получает точка шаблона', async () => {
    placeTarget(40);

    const { placements, cast } = await loadCreatureCast();

    cast(FIREBALL);

    assert.deepEqual(refusals, []);
    assert.equal(placements.length, 1);

    const [[, , casterId, , maxDistance]] = placements;

    assert.equal(casterId, MAGE.id);
    assert.equal(maxDistance, FIREBALL.range);
  });

  it('две фишки одного существа: чья колдует, неизвестно — предела у точки нет', () => {
    placeTarget(4);

    const { getCreatureSpellAreaRangeOnScene } = rangeChecks;

    assert.equal(getCreatureSpellAreaRangeOnScene(FIREBALL, MAGE.id), 150);

    world.scene.tokens.push({
      ...createToken(MAGE.id, 20, ROW),
      id: 'token_mage_copy',
    });

    assert.equal(getCreatureSpellAreaRangeOnScene(FIREBALL, MAGE.id), null);
  });
});
