import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { loadEngineBundle } from './helpers/engineBundle.mjs';

/**
 * Языки для ядра (`getLanguages` / `getEntityLanguages`).
 *
 * Кодов у языков нет — `id` это название. Один язык должен давать одинаковый
 * `id` у персонажа и у существа, а кривая запись — пустой список, не ошибку.
 */

const engine = await loadEngineBundle("export * from './src/engine/index.ts';");

/**
 * Языки в виде списка `id`.
 *
 * @param {unknown} entity - сущность
 * @returns {string[]} `id` языков
 */
function languageIds(entity) {
  return engine.listEntityLanguages(entity).map((language) => language.id);
}

describe('getLanguages', () => {
  it('отдаёт весь справочник: id и label — название', () => {
    const languages = engine.dnd5eSystemInstance.getLanguages();

    assert.equal(languages.length, engine.LANGUAGE_TYPES.length);
    assert.deepEqual(languages[0], { id: 'Общий', label: 'Общий' });
  });
});

describe('getEntityLanguages', () => {
  it('персонаж без ключа languages знает Общий', () => {
    assert.deepEqual(
      languageIds({ entityType: 'actor', system: { proficiencies: {} } }),
      ['Общий'],
    );
  });

  it('пустой список персонажа остаётся пустым', () => {
    assert.deepEqual(
      languageIds({
        entityType: 'actor',
        system: { proficiencies: { languages: [] } },
      }),
      [],
    );
  });

  it('приводит регистр к справочнику, обрезает пробелы, убирает повторы', () => {
    assert.deepEqual(
      languageIds({
        entityType: 'actor',
        system: {
          proficiencies: {
            languages: [' эльфийский ', 'Эльфийский', 'Тайный шифр', '', 7],
          },
        },
      }),
      ['Эльфийский', 'Тайный шифр'],
    );
  });

  it('у существа и персонажа один язык даёт один id, приписка не входит', () => {
    const creatureIds = languageIds({
      entityType: 'creature',
      system: { languages: ['ДРАКОНИЙ'], languagesNote: 'телепатия 36 м' },
    });

    assert.deepEqual(creatureIds, ['Драконий']);
  });

  it('на кривой вход — пустой список', () => {
    for (const entity of [
      undefined,
      null,
      'actor',
      { entityType: 'item', system: { languages: ['Общий'] } },
      { entityType: 'creature' },
      { entityType: 'creature', system: { languages: 'Общий' } },
      { entityType: 'actor', system: { proficiencies: { languages: {} } } },
    ]) {
      assert.deepEqual(
        engine.dnd5eSystemInstance.getEntityLanguages(entity),
        [],
      );
    }
  });
});
