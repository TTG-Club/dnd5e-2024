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
 * @returns {Promise<{ mode: string, reasons: object }>} режим и причины
 */
async function rollInvisibleAttack(senses, scene) {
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
      '@/system-runtime/sceneSight': { getSightBetween: () => sightFacts() },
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

  it('сцены нет — видимость неизвестна, невидимость действует как раньше', async () => {
    const roll = await rollInvisibleAttack('слепое зрение 60 фт.', null);

    assert.equal(roll.mode, 'advantage');
  });
});
