import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { loadClientModules } from './helpers/clientModules.mjs';
import {
  createActor,
  createCreature,
  createToken,
  engine,
  GRID,
  sightFacts,
} from './scenarios/_fixtures.mjs';

/**
 * Стрельба в туман по правилам 2024: полного укрытия туман не даёт, поэтому
 * бить в него можно издалека, а расплата — помеха за цель, которой не видно.
 * Заклинание и действие без броска атаки пишут «существо, которое вы видите» —
 * им туман по-прежнему мешает.
 */

/** Туман между стрелком в клетке 0 и целью в клетке 6 */
const FOG = {
  id: 'fog',
  name: 'Туман',
  shape: 'polygon',
  points: [
    { x: 300, y: 0 },
    { x: 500, y: 0 },
    { x: 500, y: 1200 },
    { x: 300, y: 1200 },
  ],
  blocksVision: true,
  blocksLight: false,
};

const SCENE = {
  gridSettings: GRID,
  tokens: [createToken('archer', 0, 5), createToken('goblin', 6, 5)],
  customAreas: [FOG],
};

/** Кто стреляет: тест кладёт сюда персонажа или существо */
const archer = { entity: undefined };

/** Проверки дальности клиента над этой сценой */
const { checkCreatureActionRangeOnScene, checkSpellRangeOnScene } =
  await loadClientModules(
    `
      export * from './src/client/composables/useSceneRangeCheck.ts';
      export * from './src/client/ui/creature/composables/useCreatureRangeCheck.ts';
    `,
    {
      '/stores/targetStore': { useTargetStore: () => ({}) },
      '/stores/worldMeasureStore': {
        useWorldMeasureStore: () => ({
          measure: engine.RULES_WORLD_MEASURE,
        }),
      },
      '/stores/worldStore': {
        useWorldStore: () => ({ currentScene: SCENE, currentWorld: null }),
      },
      '@/core/entityUtils': { resolveTokenScale: () => 1 },
      './actionRefusal': { refuseAction: () => undefined },
      './useWorldEntities': {
        useWorldEntities: () => ({
          findCurrentDndEntity: (entityId) =>
            entityId === 'archer' ? archer.entity : undefined,
        }),
      },
    },
  );

/** Id фишки цели */
const TARGET_TOKEN_ID = SCENE.tokens[1].id;

/**
 * Заклинание с дальностью 120 футов.
 *
 * @param {object} overrides - что отличается
 * @returns {object} заклинание
 */
function spellWith(overrides) {
  return {
    id: 'spell',
    name: 'Заклинание',
    level: 0,
    range: 120,
    rangeUnit: 'ft',
    effects: [],
    ...overrides,
  };
}

describe('дальность сквозь туман', () => {
  it('заклинание с броском атаки достаёт, «цель, которую вы видите» — нет', () => {
    const fireBolt = spellWith({ deliveryType: 'ranged', saveType: 'none' });

    const holdPerson = spellWith({
      deliveryType: 'ranged',
      saveType: 'wisdom',
    });

    assert.equal(engine.getSpellAttackType(fireBolt), 'ranged');
    assert.equal(engine.getSpellAttackType(holdPerson), undefined);

    const isAllowed = (spell) =>
      checkSpellRangeOnScene(spell, 'archer', TARGET_TOKEN_ID).allowed;

    assert.equal(isAllowed(fireBolt), true);
    assert.equal(isAllowed(holdPerson), false);
  });

  it('заклинание с уроном и спасброском: у существа это не атака', () => {
    const chill = spellWith({
      deliveryType: 'ranged',
      saveType: 'constitution',
      damageParts: [{ formula: '1к8', type: 'cold' }],
    });

    const isAllowedFor = (entity) => {
      archer.entity = entity;

      return checkSpellRangeOnScene(chill, 'archer', TARGET_TOKEN_ID).allowed;
    };

    const creature = createCreature({ id: 'archer' });

    assert.equal(engine.getCasterSpellAttackType(chill, creature), undefined);
    assert.equal(isAllowedFor(createActor({ id: 'archer' })), true);
    assert.equal(isAllowedFor(creature), false);
  });

  it('действие существа — так же: атака достаёт, спасбросок — нет', () => {
    const bow = {
      name: 'Лук',
      description: [],
      attackBonus: 4,
      range: { normal: 80, long: 320 },
      rangeType: 'ranged',
    };

    const gaze = {
      name: 'Взгляд',
      description: [],
      saveType: 'wisdom',
      saveDC: 13,
      range: { normal: 80 },
      rangeType: 'ranged',
    };

    const isAllowed = (action) =>
      checkCreatureActionRangeOnScene(action, 'archer', TARGET_TOKEN_ID)
        .allowed;

    assert.equal(isAllowed(bow), true);
    assert.equal(isAllowed(gaze), false);
  });
});

describe('режим броска атаки в туман', () => {
  /** Для ядра туман — такая же преграда взгляду, что и стена */
  const FOG_FACTS = sightFacts({ lineOfSight: false });

  /** Факты без преграды: цель видит стрелка */
  const OPEN_FACTS = sightFacts();

  /**
   * Бросок стрелка по гоблину.
   *
   * @param {object} factsFor - факты взгляда по фишке смотрящего
   * @returns {{ mode: string, reasons: object }} режим и причины
   */
  function rollAttack(factsFor) {
    const shooter = createCreature({ id: 'archer' });
    const goblin = createCreature({ id: 'goblin' });

    const sight = engine.createSceneSight({
      getSightBetween: (viewerTokenId) => factsFor[viewerTokenId],
      listTokenIds: (entity) => [entity.id],
    });

    return engine.resolveSightedAttackRoll(
      {
        attackType: 'ranged',
        attackerFlags: new Set(),
        attackerEffects: [],
        rollContext: {},
        targetFlags: new Set(),
        targetEffects: [],
        isBeyondNormalRange: false,
      },
      engine.resolveAttackSight(sight, shooter, goblin),
    );
  }

  it('цели не видно, а она стрелка видит — помеха', () => {
    const roll = rollAttack({ archer: FOG_FACTS, goblin: OPEN_FACTS });

    assert.equal(roll.mode, 'disadvantage');
    assert.deepEqual(roll.reasons.disadvantage, ['цель не видна']);
  });

  it('туман прячет обоих друг от друга — помеха и преимущество гасятся', () => {
    const roll = rollAttack({ archer: FOG_FACTS, goblin: FOG_FACTS });

    assert.equal(roll.mode, 'normal');
    assert.deepEqual(roll.reasons.disadvantage, ['цель не видна']);
    assert.deepEqual(roll.reasons.advantage, ['цель не видит атакующего']);
  });
});
