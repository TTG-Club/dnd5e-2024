import assert from 'node:assert/strict';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';
import { describe, it } from 'vitest';

/**
 * Закрытие окна формы предмета крестиком: правка сохраняется, новая запись
 * отбрасывается, открытие окна ничего не делает.
 */

const systemRoot = fileURLToPath(new URL('../', import.meta.url));

const bundle = await build({
  entryPoints: [join(systemRoot, 'src/client/composables/itemFormClose.ts')],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
});

const { createItemFormCloseHandler } = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`
);

/**
 * Прогоняет обработчик и возвращает, что форма сделала.
 *
 * @param {boolean} isEditing - правится ли существующая запись
 * @param {boolean} isModalOpen - новое состояние окна
 * @returns {string[]} вызванные действия
 */
function collectActions(isEditing, isModalOpen) {
  const actions = [];

  const handleOpenChange = createItemFormCloseHandler({
    isEditing: () => isEditing,
    save: () => actions.push('save'),
    discard: () => actions.push('discard'),
  });

  handleOpenChange(isModalOpen);

  return actions;
}

describe('закрытие окна формы предмета', () => {
  it('правка записи сохраняется', () => {
    assert.deepEqual(collectActions(true, false), ['save']);
  });

  it('недосозданная запись отбрасывается', () => {
    assert.deepEqual(collectActions(false, false), ['discard']);
  });

  it('открытие окна ничего не делает', () => {
    assert.deepEqual(collectActions(true, true), []);
  });
});
