import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { withUniqueRowIds } from '../src/client/ui/actor/utils/pickerRows.ts';

/**
 * Ключи строк окна выбора из компендиума: варианты одного предмета делят одну
 * ссылку, и одинаковые ключи строк сбивали перерисовку списка под поиском.
 */

describe('ключи строк окна выбора', () => {
  it('повтор ключа получает номер вхождения', () => {
    const rows = withUniqueRowIds([
      { rowId: 'pack::adamantine-weapon', name: 'Цеп' },
      { rowId: 'pack::adamantine-weapon', name: 'Меч' },
      { rowId: 'pack::herbalism-kit', name: 'Набор травника' },
      { rowId: 'pack::adamantine-weapon', name: 'Топор' },
    ]);

    assert.deepEqual(
      rows.map((row) => row.rowId),
      [
        'pack::adamantine-weapon',
        'pack::adamantine-weapon#2',
        'pack::herbalism-kit',
        'pack::adamantine-weapon#3',
      ],
    );
  });

  it('строки без повторов возвращаются как есть', () => {
    const row = { rowId: 'pack::dagger-phb' };

    assert.equal(withUniqueRowIds([row])[0], row);
  });
});
