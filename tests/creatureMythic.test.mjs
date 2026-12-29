import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { loadEngineBundle } from './helpers/engineBundle.mjs';
import { createCreature } from './scenarios/_fixtures.mjs';

/**
 * Мифические действия и дополнительный опыт существа.
 *
 * Сайт отдаёт блок `system.mythic` только существам, у которых он заполнен:
 * вводный текст, действия и опыт за мифическое столкновение.
 */

const engine = await loadEngineBundle("export * from './src/engine/index.ts';");

/**
 * Существо с полями поверх заготовки.
 *
 * @param {object} fields - поля блока `system`
 * @returns {object} существо
 */
function creatureWith(fields) {
  const creature = createCreature();

  return { ...creature, system: { ...creature.system, ...fields } };
}

describe('блок мифических действий', () => {
  it('у существа без блока он сам не заводится', () => {
    const creature = creatureWith({});

    engine.normalizeCreature(creature);

    assert.equal('mythic' in creature.system, false);
  });

  it('блок сайта переживает нормализацию целиком', () => {
    const creature = creatureWith({
      mythic: {
        description: 'Доступны после **особенности**',
        actions: [{ name: 'Паутина', description: ['Текст'], recharge: 'D5' }],
        experience: 66000,
      },
    });

    engine.normalizeCreature(creature);

    const { mythic } = creature.system;

    assert.equal(mythic.description, 'Доступны после **особенности**');
    assert.equal(mythic.experience, 66000);
    assert.equal(mythic.actions[0].recharge, 'd5', 'запись приведена к канону');
    assert.ok(mythic.actions[0].id, 'запись получила id');
  });

  it('негодный блок снимается, негодные поля — тоже', () => {
    const broken = creatureWith({ mythic: 'нет' });

    const partial = creatureWith({
      mythic: { description: 5, experience: '66000' },
    });

    engine.normalizeCreature(broken);
    engine.normalizeCreature(partial);

    assert.equal('mythic' in broken.system, false);
    assert.deepEqual(partial.system.mythic, { actions: [] });
  });

  it('недееспособное существо мифическое действие не совершает', () => {
    const storm = { name: 'Буря', description: [] };

    const creature = createCreature({
      activeEffects: [engine.buildConditionActiveEffect('stunned')],
    });

    creature.system.mythic = { actions: [storm] };

    assert.equal(engine.findCreatureActionSection(creature, storm), 'mythic');

    assert.notEqual(
      engine.findCreatureActionBlock(
        engine.resolveEntityActionBlocks(creature),
        'mythic',
        storm,
      ),
      null,
    );
  });
});

describe('правка блока мифических действий', () => {
  it('первая правка заводит блок, следующие не теряют остальные поля', () => {
    const created = engine.patchCreatureMythic(undefined, {
      description: 'Текст',
    });

    assert.deepEqual(created, { actions: [], description: 'Текст' });

    assert.deepEqual(
      engine.patchCreatureMythic(
        { ...created, experience: 30000 },
        { actions: [{ name: 'Паутина', description: [] }] },
      ),
      {
        actions: [{ name: 'Паутина', description: [] }],
        description: 'Текст',
        experience: 30000,
      },
    );
  });
});

describe('дополнительный опыт', () => {
  it('читается из своего блока вместе с тем, за что он', () => {
    assert.deepEqual(
      engine.readCreatureExtraExperience({
        mythic: { actions: [], experience: 30000 },
      }),
      { kind: 'mythic', value: 30000 },
    );

    assert.deepEqual(
      engine.readCreatureExtraExperience({
        lair: { name: '', description: null, effects: [], experience: 18000 },
      }),
      { kind: 'lair', value: 18000 },
    );

    assert.equal(engine.readCreatureExtraExperience({}), null);
  });

  it('смена повода переносит опыт, а остальное в блоках не трогает', () => {
    const lair = { name: 'Логово', description: 'Текст', effects: [] };
    const action = { name: 'Паутина', description: [] };

    const update = engine.buildExtraExperienceUpdate(
      { lair: { ...lair, experience: 18000 }, mythic: { actions: [action] } },
      { kind: 'mythic', value: 30000 },
    );

    assert.deepEqual(update, {
      lair,
      mythic: { actions: [action], experience: 30000 },
    });
  });

  it('блока ещё нет — заводится пустым, лишний не появляется', () => {
    assert.deepEqual(
      engine.buildExtraExperienceUpdate({}, { kind: 'mythic', value: 30000 }),
      { mythic: { actions: [], experience: 30000 } },
    );

    assert.deepEqual(engine.buildExtraExperienceUpdate({}, null), {});
  });
});
