import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { describe, it } from 'vitest';

import { engine } from './scenarios/_fixtures.mjs';

/**
 * Владение оружием «по свойству»: плут 2024 владеет воинским оружием со
 * свойством «Фехтовальное» или «Лёгкое». Сайт отдаёт это ключом
 * `martial:finesse` в общем списке владений класса, мастер класса
 * разворачивает его в конкретные виды по свойствам справочника.
 */

/** Виды оружия из справочника системы */
const WEAPON_BASE_TYPES = JSON.parse(
  readFileSync('src/engine/weapon-base-types.json', 'utf8'),
);

/** Ключи свойств оружия из справочника системы */
const WEAPON_PROPERTY_KEYS = new Set(
  JSON.parse(readFileSync('src/engine/weapon-properties.json', 'utf8')).map(
    (property) => property.key,
  ),
);

/** Отсортированная копия списка — порядок разворота здесь не важен */
function sorted(keys) {
  return [...keys].sort();
}

describe('свойства видов оружия в справочнике', () => {
  it('у каждого вида записаны свойства, известные справочнику свойств', () => {
    for (const baseType of WEAPON_BASE_TYPES) {
      assert.ok(
        Array.isArray(baseType.properties),
        `${baseType.key}: нет поля properties`,
      );

      for (const property of baseType.properties) {
        assert.ok(
          WEAPON_PROPERTY_KEYS.has(property),
          `${baseType.key}: свойство «${property}» справочнику незнакомо`,
        );
      }
    }
  });
});

describe('разворот ключа владения оружием', () => {
  it('martial:finesse — рапира, скимитар, короткий меч, кнут', () => {
    assert.deepEqual(
      sorted(
        engine.expandWeaponProficiencyKey('martial:finesse', WEAPON_BASE_TYPES),
      ),
      ['rapier', 'scimitar', 'shortsword', 'whip'],
    );
  });

  it('martial:light — скимитар, короткий меч, ручной арбалет, пистоль на чёрном порохе', () => {
    assert.deepEqual(
      sorted(
        engine.expandWeaponProficiencyKey('martial:light', WEAPON_BASE_TYPES),
      ),
      ['blackpowder-pistol', 'hand-crossbow', 'scimitar', 'shortsword'],
    );
  });

  it('список плута — все простые и воинские фехтовальные или лёгкие', () => {
    const expanded = engine.expandWeaponProficiencyKeys(
      ['simple', 'martial:finesse', 'martial:light'],
      WEAPON_BASE_TYPES,
    );

    const simpleKeys = WEAPON_BASE_TYPES.filter(
      (baseType) => baseType.category === 'simple',
    ).map((baseType) => baseType.key);

    assert.deepEqual(
      sorted(expanded),
      sorted([
        ...simpleKeys,
        'rapier',
        'scimitar',
        'shortsword',
        'whip',
        'hand-crossbow',
        'blackpowder-pistol',
      ]),
    );

    assert.equal(new Set(expanded).size, expanded.length, 'без повторов');
  });

  it('категория и конкретный вид разворачиваются как раньше', () => {
    assert.equal(
      engine.expandWeaponProficiencyKey('martial', WEAPON_BASE_TYPES).length,
      WEAPON_BASE_TYPES.filter((baseType) => baseType.category === 'martial')
        .length,
    );

    assert.deepEqual(
      engine.expandWeaponProficiencyKey('longsword', WEAPON_BASE_TYPES),
      ['longsword'],
    );
  });

  it('ключ с разделителем без совпадений не попадает во владения', () => {
    assert.deepEqual(
      engine.expandWeaponProficiencyKeys(
        ['martial:sharp', 'exotic:finesse', 'martial:finesse:light'],
        WEAPON_BASE_TYPES,
      ),
      [],
    );
  });

  it('вид без свойств (оружие модуля) владению по свойству не подходит', () => {
    assert.deepEqual(
      engine.expandWeaponProficiencyKey('martial:finesse', [
        { key: 'module-blade', category: 'martial' },
      ]),
      [],
    );
  });

  it('ключ разбирается и собирается обратно', () => {
    assert.deepEqual(engine.parseWeaponPropertyProficiencyKey('simple:light'), {
      category: 'simple',
      property: 'light',
    });

    assert.equal(engine.parseWeaponPropertyProficiencyKey('simple'), undefined);

    assert.equal(
      engine.buildWeaponPropertyProficiencyKey('martial', 'finesse'),
      'martial:finesse',
    );
  });
});

describe('ключ по свойству переживает копию класса и подклассы мира', () => {
  /** Плут компендиума с одним подклассом */
  const rogue = {
    type: 'class',
    key: 'rogue',
    name: 'Плут',
    hitDie: 8,
    armorProficiencies: ['light'],
    weaponProficiencies: ['simple', 'martial:finesse', 'martial:light'],
    savingThrowProficiencies: ['dexterity'],
    skillChoices: { count: 4, from: ['stealth'] },
    subclassLevel: 3,
    subclassLabel: 'Плутовской архетип',
    features: [],
    levelTable: [],
    multiclassProficiencies: {
      armor: ['light'],
      weapons: ['martial:finesse'],
    },
    subclasses: [
      {
        key: 'thief',
        name: 'Вор',
        nameEn: 'Thief',
        description: '',
        unlockLevel: 3,
        features: [],
      },
    ],
  };

  it('копия в мастерскую сохраняет ключи класса и его записи-подкласса', () => {
    const { classRecord, subclassRecords } = engine.splitSubclassRecords(
      rogue,
      'rogue-copy',
      (key) => `${key}-copy`,
    );

    assert.deepEqual(
      classRecord.weaponProficiencies,
      rogue.weaponProficiencies,
    );

    assert.deepEqual(classRecord.multiclassProficiencies.weapons, [
      'martial:finesse',
    ]);

    assert.deepEqual(
      subclassRecords[0].weaponProficiencies,
      rogue.weaponProficiencies,
    );
  });

  it('сборка класса с записями-подклассами не трогает владения класса', () => {
    const subclassRecord = engine.toSubclassRecord(
      rogue,
      rogue.subclasses[0],
      'thief-world',
    );

    const classOnly = { ...rogue, subclasses: [] };

    const [merged] = engine.mergeSubclassRecords([classOnly, subclassRecord]);

    assert.deepEqual(merged.weaponProficiencies, rogue.weaponProficiencies);
    assert.equal(merged.subclasses.length, 1);

    assert.deepEqual(
      engine.withSubclassRecords(classOnly, [subclassRecord])
        .weaponProficiencies,
      rogue.weaponProficiencies,
    );
  });
});

describe('ключ по свойству в дарах (черта, предыстория, вид, умение)', () => {
  /** Пустые владения актёра */
  function emptyProficiencies() {
    return structuredClone(engine.DEFAULT_ACTOR.system.proficiencies);
  }

  it('безусловный дар кладёт конкретные виды и снимает их же', () => {
    const proficiencies = emptyProficiencies();
    const featData = { weaponProficiencies: ['simple', 'martial:finesse'] };

    engine.applyFeatDataProficiencies(proficiencies, featData);

    assert.deepEqual(
      sorted(proficiencies.weapons),
      sorted(['simple', 'rapier', 'scimitar', 'shortsword', 'whip']),
    );

    engine.removeFeatDataProficiencies(proficiencies, featData);

    assert.deepEqual(proficiencies.weapons, []);
  });

  it('выбор «категория со свойством» ложится и снимается видами', () => {
    const actor = structuredClone(engine.DEFAULT_ACTOR);
    const proficiencies = emptyProficiencies();

    const featData = {
      choices: [
        {
          key: 'weapon-choice',
          type: 'weapon',
          count: 1,
          options: [{ value: 'martial:light' }, { value: 'longsword' }],
        },
      ],
    };

    const selections = { 'weapon-choice': ['martial:light'] };

    engine.applyFeatChoiceSelections(
      proficiencies,
      featData,
      selections,
      actor,
    );

    assert.deepEqual(sorted(proficiencies.weapons), [
      'blackpowder-pistol',
      'hand-crossbow',
      'scimitar',
      'shortsword',
    ]);

    assert.deepEqual(
      sorted(
        engine.collectFeatChoiceProficiencies(featData, selections).weapons,
      ),
      ['blackpowder-pistol', 'hand-crossbow', 'scimitar', 'shortsword'],
    );

    engine.removeFeatChoiceSelections(proficiencies, featData, selections);

    assert.deepEqual(proficiencies.weapons, []);
  });

  it('вариант выбора без подписи получает её словами', () => {
    const actor = structuredClone(engine.DEFAULT_ACTOR);

    const pool = engine.resolveFeatChoicePool(
      {
        key: 'weapon-choice',
        type: 'weapon',
        count: 1,
        options: [{ value: 'martial:finesse' }],
      },
      actor,
    );

    assert.equal(pool[0].name, 'Воинское: фехтовальное');
  });

  it('в смешанных дарах категории и виды остаются как были', () => {
    assert.deepEqual(
      engine.expandWeaponPropertyProficiencies([
        'simple',
        'longsword',
        'martial:unknown',
      ]),
      ['simple', 'longsword'],
    );
  });
});
