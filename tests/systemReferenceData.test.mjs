import assert from 'node:assert/strict';

import { it } from 'vitest';

import { loadEngineBundle } from './helpers/engineBundle.mjs';

/**
 * Справочник по ключу (`system:reference`): приложение гарантирует у записей
 * только ключ и названия, форму D&D проверяет система. Негодная запись
 * отбрасывается, соседние остаются; чужой ключ — не справочник D&D.
 */

const client = await loadEngineBundle(
  "export { readSystemReference, SYSTEM_REFERENCE_KINDS } from './src/client/systemReferenceData.ts';",
);

it('негодная запись отбрасывается, годные остаются', () => {
  const reference = client.readSystemReference({
    kind: 'equipment-categories',
    entries: [
      { key: 'heavy', name: 'Тяжёлый', nameEn: 'Heavy', isArmor: true },
      { key: 'broken', name: 'Без признака', nameEn: 'Broken' },
      'не запись',
    ],
  });

  assert.deepEqual(reference, {
    kind: 'equipment-categories',
    entries: [
      { key: 'heavy', name: 'Тяжёлый', nameEn: 'Heavy', isArmor: true },
    ],
  });
});

it('тип урона вне словаря D&D отбрасывается', () => {
  const reference = client.readSystemReference({
    kind: 'damage-types',
    entries: [
      { key: 'fire', name: 'Огонь', nameEn: 'Fire' },
      { key: 'chrono', name: 'Время', nameEn: 'Chrono' },
    ],
  });

  assert.deepEqual(reference?.entries, [
    { key: 'fire', name: 'Огонь', nameEn: 'Fire' },
  ]);
});

it('источник без аббревиатуры отбрасывается', () => {
  const reference = client.readSystemReference({
    kind: 'sources',
    entries: [
      {
        key: 'phb',
        name: 'Книга игрока',
        nameEn: "Player's Handbook",
        abbreviation: 'PHB',
      },
      { key: 'hb', name: 'Самоделка', nameEn: 'Homebrew' },
    ],
  });

  assert.deepEqual(
    reference?.entries.map((entry) => entry.key),
    ['phb'],
  );
});

it('не массив — пустой справочник', () => {
  assert.deepEqual(
    client.readSystemReference({ kind: 'weapon-categories', entries: null }),
    { kind: 'weapon-categories', entries: [] },
  );
});

it('чужой ключ — не справочник D&D', () => {
  assert.equal(
    client.readSystemReference({ kind: 'spirit-kinds', entries: [] }),
    undefined,
  );
});

it('каждый запрашиваемый ключ читается и годится серверу', () => {
  for (const kind of client.SYSTEM_REFERENCE_KINDS) {
    assert.match(kind, /^[a-z0-9-]+$/);
    assert.equal(client.readSystemReference({ kind, entries: [] })?.kind, kind);
  }
});
