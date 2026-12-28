import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { loadClientModules } from './helpers/clientModules.mjs';
import {
  createActor,
  createCreature,
  createEffect,
  createToken,
  GRID,
  sightFacts,
} from './scenarios/_fixtures.mjs';

/**
 * Режим броска атаки в окне броска — настоящим модулем клиента: цель, сцена и
 * ауры приходят из сторов приложения, видимость — от его расчёта взгляда.
 */

/** Состояние «Невидимый» */
const INVISIBLE = createEffect('Невидимый', {
  conditionKey: 'invisible',
  flags: [
    'attack.advantage',
    'attacksAgainst.disadvantage',
    'vision.invisible',
  ],
});

/**
 * Рукопашный бросок невидимого плута по существу.
 *
 * @param {string} senses - строка чувств существа
 * @param {object | null} scene - открытая сцена; `null` — сцены нет
 * @param {object} facts - факты ядра о паре фишек
 * @returns {Promise<{ mode: string, reasons: object }>} режим и причины
 */
async function rollInvisibleAttack(senses, scene, facts = sightFacts()) {
  const rogue = createActor({ id: 'actor_rogue', activeEffects: [INVISIBLE] });
  const guard = createCreature({ id: 'creature_guard' });

  guard.system.senses = senses;

  const { resolveTargetedAttackRoll } = await loadClientModules(
    `export * from './src/client/composables/attackRollMode.ts';`,
    {
      '/stores/targetStore': {
        useTargetStore: () => ({
          getTargetFlags: () => new Set(),
          getTargetActor: () => guard,
        }),
      },
      '/stores/worldStore': {
        useWorldStore: () => ({ currentScene: scene }),
      },
      '@/system-runtime/sceneSight': { getSightBetween: () => facts },
      '/stores/systemSettingsStore': {
        useSystemSettingsStore: () => ({ getValue: () => undefined }),
      },
      './useWorldEntities': {
        useWorldEntities: () => ({
          findCurrentDndEntity: (entityId) =>
            [rogue, guard].find((entity) => entity.id === entityId),
        }),
      },
      './encounterTurn': { resolveCombatRound: () => undefined },
      './incomingAttack': {
        buildIncomingAttackContext: () => undefined,
        collectDefenderAttackFlags: () => [],
        listDefenderEffects: () => [],
      },
      './useBonusDamageParts': {
        useBonusDamageParts: () => ({
          buildTargetHpContext: () => ({ entityId: guard.id }),
        }),
      },
      './useResolvedStats': {
        buildEntityFormulaContext: () => ({}),
        collectEffectsWithAuras: (entity) => entity.activeEffects,
        listAmbientEffects: () => [],
      },
    },
  );

  return resolveTargetedAttackRoll(rogue, 'melee');
}

/** Сцена с фишками обеих сторон */
const SCENE = {
  gridSettings: GRID,
  tokens: [
    createToken('actor_rogue', 0, 0),
    createToken('creature_guard', 1, 0),
  ],
};

describe('режим броска атаки в окне броска', () => {
  it('невидимый бьёт с преимуществом того, кто его не видит', async () => {
    const roll = await rollInvisibleAttack('', SCENE);

    assert.equal(roll.mode, 'advantage');
    assert.deepEqual(roll.reasons.advantage, ['Невидимый']);
  });

  it('против слепого зрения выгоды невидимости нет — ни в режиме, ни в причинах', async () => {
    const roll = await rollInvisibleAttack('слепое зрение 60 фт.', SCENE);

    assert.equal(roll.mode, 'normal');
    assert.deepEqual(roll.reasons, { advantage: [], disadvantage: [] });
  });

  it('слепое зрение находит невидимого и в тумане, а за стеной — нет', async () => {
    // Для ядра туман — та же преграда взгляду, что и стена
    const hidden = sightFacts({ lineOfSight: false, seenLight: 'dark' });
    const wall = { id: 'wall', type: 'wall', points: [100, -500, 100, 500] };

    const inFog = await rollInvisibleAttack(
      'слепое зрение 60 фт.',
      { ...SCENE, drawings: [] },
      hidden,
    );

    assert.deepEqual(inFog.reasons.advantage, []);
    assert.deepEqual(inFog.reasons.disadvantage, ['цель не видна']);

    const behindWall = await rollInvisibleAttack(
      'слепое зрение 60 фт.',
      { ...SCENE, drawings: [wall] },
      hidden,
    );

    assert.deepEqual(behindWall.reasons.advantage, ['Невидимый']);
  });

  it('сцены нет — видимость неизвестна, невидимость действует как раньше', async () => {
    const roll = await rollInvisibleAttack('слепое зрение 60 фт.', null);

    assert.equal(roll.mode, 'advantage');
  });
});
