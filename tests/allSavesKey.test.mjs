import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import {
  change,
  createActor,
  createEffect,
  engine,
} from './scenarios/_fixtures.mjs';

/**
 * Строка «Все спасброски» (`save.all`): одна прибавка ко всем шести
 * спасброскам — на листе и костью в броске. Спасбросок от смерти и отдельная
 * прибавка концентрации её не берут.
 */

const ABILITIES = [
  'strength',
  'dexterity',
  'constitution',
  'intelligence',
  'wisdom',
  'charisma',
];

const NORMAL_ROLL = { hasAdvantage: false, hasDisadvantage: false };

describe('все спасброски', () => {
  it('пункт есть в меню раздела «Спасброски» и стоит первым', () => {
    const saves = engine.EFFECT_MODIFIER_MENU.find(
      (group) => group.group === 'saves',
    );

    assert.equal(saves?.items[0]?.key, 'save.all');
    assert.equal(saves?.items[0]?.label, 'Все спасброски');
  });

  it('число прибавляется к каждому из шести спасбросков на листе', () => {
    const plain = engine.resolveActorStats(createActor());

    const lucky = engine.resolveActorStats(
      createActor({
        activeEffects: [
          createEffect('Камень удачи', { changes: [change('save.all', '1')] }),
        ],
      }),
    );

    for (const ability of ABILITIES) {
      assert.equal(lucky.saves[ability], plain.saves[ability] + 1, ability);
    }

    assert.equal(lucky.deathSaveBonus, plain.deathSaveBonus);
    assert.equal(lucky.concentrationSaveBonus, plain.concentrationSaveBonus);
  });

  it('«заменить на» у общей строки и своя прибавка идут по приоритету', () => {
    const stats = engine.resolveActorStats(
      createActor({
        activeEffects: [
          createEffect('Общий', {
            changes: [
              change('save.all', '5', { mode: 'override', priority: 10 }),
              change('save.wisdom', '2', { priority: 20 }),
            ],
          }),
        ],
      }),
    );

    assert.equal(stats.saves.strength, 5);
    assert.equal(stats.saves.wisdom, 7);
  });

  it('кость катается в спасброске любой характеристики, но не в иных бросках', () => {
    const effects = [
      createEffect('Благословение', { changes: [change('save.all', '1к4')] }),
    ];

    for (const ability of ABILITIES) {
      assert.deepEqual(
        engine.collectBonusRollFormulas(
          effects,
          `save.${ability}`,
          NORMAL_ROLL,
        ),
        ['1d4'],
        ability,
      );
    }

    for (const key of [
      'save.concentration',
      'deathSave',
      'abilityCheck',
      'attack.melee',
    ]) {
      assert.deepEqual(
        engine.collectBonusRollFormulas(effects, key, NORMAL_ROLL),
        [],
        key,
      );
    }
  });

  it('условная прибавка считается в момент спасброска', () => {
    const effects = [
      createEffect('В ярости', {
        changes: [
          change('save.all', '2', { condition: 'roll.hasAdvantage === true' }),
        ],
      }),
    ];

    assert.equal(
      engine.evaluateConditionalBonuses(effects, 'save.dexterity', {
        hasAdvantage: true,
        hasDisadvantage: false,
      }),
      2,
    );

    assert.equal(
      engine.evaluateConditionalBonuses(effects, 'save.dexterity', NORMAL_ROLL),
      0,
    );
  });
});
