import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { createCreature, engine } from './scenarios/_fixtures.mjs';

/**
 * Размер существа на выбор (`creatureSizeChoice.ts`): статблок «Средний или
 * Маленький» держит список размеров, пока ведущий не выбрал один.
 */

/**
 * Архимаг со статблоком «Маленький или Средний», как его отдаёт выгрузка.
 *
 * @param {unknown} sizeOptions - сырой список размеров из выгрузки
 * @returns {object} существо после нормализации
 */
function archmage(sizeOptions) {
  const creature = createCreature({ id: 'creature_archmage', name: 'Архимаг' });

  creature.system.size = 'small';
  creature.system.sizeOptions = sizeOptions;
  creature.token = { ...creature.token, scale: 0.8 };

  engine.normalizeCreature(creature);

  return creature;
}

describe('размер существа на выбор', () => {
  it('список из выгрузки приводится к размерам по возрастанию', () => {
    const creature = archmage(['Medium', 'small', 'small', 'colossal']);

    assert.deepEqual(creature.system.sizeOptions, ['small', 'medium']);

    assert.deepEqual(engine.listCreatureSizeOptions(creature), [
      'small',
      'medium',
    ]);

    assert.equal(
      engine.formatCreatureSizeLabel(creature),
      'Маленький или Средний',
    );
  });

  it('один размер или мусор — выбирать нечего, поле снимается', () => {
    for (const raw of [['small'], [], 'small', undefined, [1, null]]) {
      const creature = archmage(raw);

      assert.equal('sizeOptions' in creature.system, false);
      assert.deepEqual(engine.listCreatureSizeOptions(creature), []);
      assert.equal(engine.formatCreatureSizeLabel(creature), 'Маленький');
    }
  });

  it('выбор ставит размер и масштаб фишки, список снимает, хиты не трогает', () => {
    const creature = archmage(['small', 'medium']);
    const hitPointsBefore = JSON.stringify(creature.system.hitPoints);
    const chosen = engine.applyCreatureSizeChoice(creature, 'medium');

    assert.equal(chosen.system.size, 'medium');
    assert.equal(chosen.token.scale, 1);
    assert.equal('sizeOptions' in chosen.system, false);
    assert.equal(JSON.stringify(chosen.system.hitPoints), hitPointsBefore);
    assert.deepEqual(engine.listCreatureSizeOptions(chosen), []);

    // Исходное существо не меняется
    assert.equal(creature.system.size, 'small');
    assert.deepEqual(creature.system.sizeOptions, ['small', 'medium']);
  });
});
