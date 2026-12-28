import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { loadClientModules } from './helpers/clientModules.mjs';
import { createCreature } from './scenarios/_fixtures.mjs';

/**
 * Открытый лист существа после сохранения его настроек: забирает то, что
 * записало окно, и не трогает остального — в том числе хитов.
 */
const { applyPersistedCreatureSettings, mergeCreatureSettingsIntoDraft } =
  await loadClientModules(
    "export * from './src/client/ui/creature/utils/applyPersistedCreatureSettings.ts';",
    {},
  );

/** Хиты, вписанные ведущим: с формулой 2к8 (в среднем 9) не сходятся */
const OWN_HIT_POINTS = {
  average: 60,
  formula: '2к8',
  hitDie: 8,
  hitDiceCount: 2,
  bonus: 0,
  current: 45,
  max: 60,
};

/**
 * Существо среднего размера со своим числом хитов.
 *
 * @returns {object} существо
 */
function ogre() {
  const creature = createCreature();

  creature.system = {
    ...creature.system,
    size: 'medium',
    hitPoints: OWN_HIT_POINTS,
  };

  return creature;
}

describe('лист существа после сохранения настроек', () => {
  it('правка зрения хитов не меняет', () => {
    const draft = ogre();

    const merged = mergeCreatureSettingsIntoDraft(draft, {
      system: { ...draft.system, senseRanges: { blindsight: 30 } },
    });

    assert.deepEqual(merged.system.hitPoints, OWN_HIT_POINTS);
    assert.deepEqual(merged.system.senseRanges, { blindsight: 30 });
  });

  it('новый размер пересчитывает хиты черновика по правилам', () => {
    const draft = ogre();

    const merged = mergeCreatureSettingsIntoDraft(draft, {
      system: { ...draft.system, size: 'large' },
    });

    assert.equal(merged.system.hitPoints.formula, '2к10');
    assert.equal(merged.system.hitPoints.max, 11);
  });

  it('забирает все поля окна и не трогает правок листа', () => {
    const draft = ogre();

    const saved = applyPersistedCreatureSettings(
      { ...draft, system: { ...draft.system, languagesNote: 'правка листа' } },
      {
        system: {
          ...draft.system,
          autoRecharge: true,
          sneakAttackAutoAdd: false,
        },
      },
    );

    assert.equal(saved.system.autoRecharge, true);
    assert.equal(saved.system.sneakAttackAutoAdd, false);
    assert.equal(saved.system.languagesNote, 'правка листа');
  });

  it('настройки без правки system — лист тот же', () => {
    const draft = ogre();

    assert.deepEqual(
      mergeCreatureSettingsIntoDraft(draft, { autoSaves: false }).system,
      draft.system,
    );
  });
});
