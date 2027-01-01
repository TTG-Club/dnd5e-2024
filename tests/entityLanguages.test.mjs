import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { loadEngineBundle } from './helpers/engineBundle.mjs';

/**
 * Языки для ядра (`getLanguages` / `getEntityLanguages`).
 *
 * Кодов у языков нет — `id` это хранимое название, `label` — название с сайта. Один язык должен давать одинаковый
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

describe('названия языков — как в справочнике сайта', () => {
  it('подписи совпадают со справочником сайта', () => {
    assert.deepEqual(
      engine.listReferenceLanguages().map((language) => language.label),
      [
        'Общий',
        'Общий язык жестов',
        'Драконий',
        'Дварфский',
        'Эльфийский',
        'Великаний',
        'Гномий',
        'Гоблинский',
        'Полуросликов',
        'Орочий',
        'Бездны',
        'Небесный',
        'Глубинная речь',
        'Друидический',
        'Инфернальный',
        'Первичный',
        'Сильван',
        'Воровской жаргон',
        'Подземный',
      ],
    );
  });

  it('хранимое и показываемое название — один и тот же язык', () => {
    assert.deepEqual(
      engine.listEntityLanguages({
        entityType: 'creature',
        system: { languages: ['Гигантский', 'великаний', 'Тайный шифр'] },
      }),
      [
        { id: 'Гигантский', label: 'Великаний' },
        { id: 'Тайный шифр', label: 'Тайный шифр' },
      ],
    );
  });

  it('выбор языка черты подписан по-новому, даже если в записи старая подпись', () => {
    const [option] = engine.resolveFeatChoicePool(
      {
        key: 'language',
        type: 'language',
        options: [{ value: 'Оркский', name: 'Оркский' }],
      },
      { system: { proficiencies: {} } },
    );

    assert.deepEqual(option, { value: 'Оркский', name: 'Орочий' });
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

  it('язык английским ключом — тот же язык справочника', () => {
    assert.deepEqual(
      engine.listEntityLanguages({
        entityType: 'creature',
        system: { languages: ['common', 'Thieves’ Cant', 'Общий'] },
      }),
      [
        { id: 'Общий', label: 'Общий' },
        { id: 'Язык воров', label: 'Воровской жаргон' },
      ],
    );

    // Лист существа подписывает язык сам
    assert.equal(engine.getLanguageLabel('common'), 'Общий');
    assert.equal(engine.getLanguageLabel('thieves'), 'Воровской жаргон');

    // Так глубинную речь записывает сайт
    assert.equal(
      engine.getLanguageLabel('deep'),
      engine.getLanguageLabel('deep-speech'),
    );

    assert.notEqual(engine.getLanguageLabel('deep'), 'deep');
    assert.equal(engine.getLanguageLabel('Тайный шифр'), 'Тайный шифр');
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
