import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { loadEngineBundle } from './helpers/engineBundle.mjs';

/**
 * Перестановка предметов инвентаря перетаскиванием. Ошибка здесь — предмет
 * встаёт не туда, пропадает или задваивается.
 */

const engine = await loadEngineBundle(`
  export * from './src/engine/index.ts';
`);

const INVENTORY = [
  { id: 'sword' },
  { id: 'rope' },
  { id: 'mirror' },
  { id: 'potion' },
];

/**
 * Идентификаторы предметов по порядку.
 *
 * @param {Array<{ id: string }> | undefined} equipment - инвентарь
 */
function ids(equipment) {
  return equipment?.map((item) => item.id);
}

describe('перестановка предмета инвентаря', () => {
  it('поднимает предмет наверх — перед ориентиром', () => {
    const reordered = engine.moveInventoryItem(
      INVENTORY,
      'potion',
      'rope',
      'before',
    );

    assert.deepEqual(ids(reordered), ['sword', 'potion', 'rope', 'mirror']);
  });

  it('опускает предмет вниз — после ориентира', () => {
    const reordered = engine.moveInventoryItem(
      INVENTORY,
      'sword',
      'mirror',
      'after',
    );

    assert.deepEqual(ids(reordered), ['rope', 'mirror', 'sword', 'potion']);
  });

  it('не трогает исходный массив', () => {
    engine.moveInventoryItem(INVENTORY, 'potion', 'sword', 'before');

    assert.deepEqual(ids(INVENTORY), ['sword', 'rope', 'mirror', 'potion']);
  });

  it('ничего не возвращает, когда предмет уже на этом месте', () => {
    assert.equal(
      engine.moveInventoryItem(INVENTORY, 'rope', 'sword', 'after'),
      undefined,
    );

    assert.equal(
      engine.moveInventoryItem(INVENTORY, 'rope', 'mirror', 'before'),
      undefined,
    );
  });

  it('ничего не возвращает для самого себя и для неизвестных предметов', () => {
    assert.equal(
      engine.moveInventoryItem(INVENTORY, 'rope', 'rope', 'before'),
      undefined,
    );

    assert.equal(
      engine.moveInventoryItem(INVENTORY, 'ghost', 'rope', 'before'),
      undefined,
    );

    assert.equal(
      engine.moveInventoryItem(INVENTORY, 'rope', 'ghost', 'after'),
      undefined,
    );
  });
});
