import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { loadClientModules } from './helpers/clientModules.mjs';
import { createCreature, withHp } from './scenarios/_fixtures.mjs';

/**
 * Бонус-части залпа: у серии атак они бросаются на каждое попадание (крит
 * удваивает кости урона, но не вычета), у снарядов без броска — один раз.
 */

/** Бонус эффекта и вычет из урона */
const BONUS_PARTS = [
  { formula: '1к6', type: 'necrotic' },
  { formula: '-1к8', type: 'fire' },
];

/** Попадание с критом, промах, попадание */
const ATTACK_FACES = [20, 1, 15];

/**
 * План и кубики залпа с двумя целями: две стрелы в первую, одна — во вторую.
 *
 * @returns {Promise<object>} план и бросок залпа, память выпавшего
 */
async function loadVolley() {
  const entities = ['a', 'b'].map((id) =>
    withHp(createCreature, 40, { id, name: id }),
  );

  const modules = await loadClientModules(
    `
      export * from './src/client/composables/projectileVolley.ts';
      export { createResumableRolls } from './src/client/composables/serverRolls.ts';
    `,
    {
      '@/stores/projectileStore': {
        useProjectileStore: () => ({
          isActive: true,
          assignedTargets: new Map([
            ['token_a', 2],
            ['token_b', 1],
          ]),
        }),
      },
      '@/stores/worldStore': {
        useWorldStore: () => ({
          currentScene: {
            tokens: [
              { id: 'token_a', actorId: 'a' },
              { id: 'token_b', actorId: 'b' },
            ],
          },
        }),
      },
      './attackRollSnapshot': { listAttackResolutionEntities: () => entities },
      './sceneCover': {
        resolveClientSceneCover: () => undefined,
        resolveAttackCover: () => ({ degree: undefined, ignored: false }),
      },
      './useAttackCover': { settleCoverChoice: () => undefined },
      './damageTypeChoice': {
        rollDamageTypeChoices: () =>
          Promise.resolve({ picks: new Map(), rolls: [] }),
      },
      'stores/systemToastStore': {},
    },
  );

  return modules;
}

describe('бонус-части залпа', () => {
  it('серия атак: на каждое попадание, с повтором после отказа — без переброса', async () => {
    const modules = await loadVolley();
    const requests = [];
    const faces = [...ATTACK_FACES];

    let isRefusing = true;

    const rolls = modules.createResumableRolls((formula) => {
      // Вычет сервер в первый раз не бросает
      if (isRefusing && formula.startsWith('0-')) {
        return Promise.reject(new Error('отказ'));
      }

      requests.push(formula);

      const isAttack = formula.includes('20');
      const value = isAttack ? faces.shift() : 3;

      return Promise.resolve({
        formula,
        total: isAttack ? value + 5 : value,
        dice: [{ sides: isAttack ? 20 : 6, values: [value], dropped: [] }],
      });
    });

    const plan = modules.planProjectileVolley({
      spell: { name: 'Луч' },
      casterId: 'mage',
      damageFormula: '2к6',
      bonusDamageParts: BONUS_PARTS,
      attack: {
        attackType: 'ranged',
        attackModifier: 5,
        rollMode: 'normal',
        bonusDiceFormulasByTarget: new Map([['token_b', ['1к4']]]),
      },
    });

    await assert.rejects(modules.rollProjectileVolley(plan, rolls.start()));
    await rolls.settled();
    isRefusing = false;

    const volley = await modules.rollProjectileVolley(plan, rolls.start());
    const [first, second] = volley.targets;

    // Крит удваивает кости урона, но не вычета
    assert.deepEqual(
      first.shots.map((shot) => [
        shot.damage?.formula,
        shot.bonusParts.map((part) => part.formula),
      ]),
      [
        ['4к6', ['2к6', '-1к8']],
        [undefined, []],
      ],
    );

    assert.equal(second.shots[0].damage.formula, '2к6');
    assert.equal(second.shots[0].bonusParts.length, 2);

    assert.equal(
      requests.filter((formula) => formula.includes('20')).length,
      3,
    );

    assert.equal(
      requests.filter((formula) => formula === '0-1к8').length,
      2,
      'вычет — на каждое попадание, вычитанием из нуля',
    );

    assert.equal(
      requests.filter((formula) => formula.endsWith('+1к4')).length,
      1,
      'бонус к атаке — только по своей цели',
    );
  });

  it('снаряды без броска: один раз на залп, лечению бонусов нет', async () => {
    const modules = await loadVolley();
    const requests = [];

    const roll = (formula) => {
      requests.push(formula);

      return Promise.resolve({
        formula,
        total: 3,
        dice: [{ sides: 4, values: [3], dropped: [] }],
      });
    };

    const input = {
      spell: { name: 'Стрела', damageParts: [{ formula: '1к4+1' }] },
      casterId: 'mage',
      damageFormula: '1к4+1',
      bonusDamageParts: BONUS_PARTS,
    };

    const volley = await modules.rollProjectileVolley(
      modules.planProjectileVolley(input),
      roll,
    );

    assert.deepEqual(
      volley.targets.map(({ shots }) => shots.length),
      [2, 1],
    );

    assert.deepEqual(
      volley.sharedBonusParts.map((part) => part.formula),
      ['1к6', '-1к8'],
    );

    assert.equal(volley.summaryRolls.length, 5);

    assert.equal(
      requests.filter((formula) => formula === '0-1к8').length,
      1,
      'вычет — один на залп, вычитанием из нуля',
    );

    const healing = modules.planProjectileVolley({
      ...input,
      spell: { name: 'Искры', damageParts: [{ formula: '1к4@heal' }] },
    });

    assert.deepEqual(healing.bonusParts, []);
  });
});
