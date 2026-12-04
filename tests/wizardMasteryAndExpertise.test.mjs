import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { loadEngineBundle } from './helpers/engineBundle.mjs';

/**
 * Мастер класса плута 1 уровня: «Оружейные приёмы» берутся для оружия, которым
 * персонаж владеет, а «Компетентность» поднимает выбранный навык до
 * компетентности. Раньше первый пул был пуст (сверка шла с уже взятыми
 * приёмами), а второй выбор ложился простым владением.
 */

const engine = await loadEngineBundle("export * from './src/engine/index.ts';");

/** Выбор приёма плута: два вида оружия из тех, которыми владеешь */
const masteryChoice = {
  key: 'weapon-mastery',
  type: 'weaponMastery',
  count: 2,
  onlyIfProficient: true,
  rechooseOnLongRest: true,
};

/** Выбор «Компетентности» плута */
const expertiseChoice = {
  key: 'expertise',
  type: 'skill',
  count: 2,
  grants: 'expertise',
  onlyIfProficient: true,
};

/** Виды оружия мира в том виде, в каком их отдаёт пул выбора */
const weapons = [
  { value: 'dagger', name: 'Кинжал', mastery: 'nick' },
  { value: 'rapier', name: 'Рапира', mastery: 'vex' },
  { value: 'longsword', name: 'Длинный меч', mastery: 'sap' },
  { value: 'club', name: 'Дубинка', mastery: 'slow' },
];

/**
 * Лист с заданными владениями.
 *
 * @param proficiencies - поля владений поверх пустых
 */
function sheetWith(proficiencies) {
  return {
    id: 'actor-1',
    system: {
      proficiencies: {
        armor: [],
        weapons: [],
        weaponMasteries: [],
        tools: [],
        languages: [],
        savingThrows: [],
        skills: {},
        ...proficiencies,
      },
    },
  };
}

/**
 * Ключи пула выбора приёма.
 *
 * @param actor - лист персонажа
 */
function masteryPool(actor) {
  return engine
    .resolveFeatChoicePool(masteryChoice, actor, { weapons })
    .map((option) => option.value)
    .sort();
}

describe('пул «Оружейных приёмов» с флагом «владеете»', () => {
  it('новый персонаж без владений — пусто', () => {
    assert.deepEqual(masteryPool(sheetWith({})), []);
  });

  it('сверяется с владением оружием, а не с уже взятыми приёмами', () => {
    const actor = sheetWith({ weapons: ['dagger', 'rapier'] });

    assert.deepEqual(masteryPool(actor), ['dagger', 'rapier']);
  });

  it('категория во владениях даёт все её виды', () => {
    const actor = sheetWith({ weapons: ['simple'] });

    assert.deepEqual(masteryPool(actor), ['club', 'dagger']);
  });

  it('видит оружие, которое выдаст мастер', () => {
    const actor = engine.withPendingGrantedProficiencies(sheetWith({}), [
      { weaponProficiencies: ['rapier', 'dagger'] },
    ]);

    assert.deepEqual(masteryPool(actor), ['dagger', 'rapier']);
  });
});

describe('withPendingGrantedProficiencies', () => {
  it('дописывает все виды владений без повторов, не трогая исходный лист', () => {
    const original = sheetWith({
      weapons: ['dagger'],
      tools: ['thieves-tools'],
      skills: { stealth: 'expertise' },
    });

    const actor = engine.withPendingGrantedProficiencies(original, [
      {
        skillProficiencies: ['stealth', 'acrobatics'],
        weaponProficiencies: ['dagger', 'martial:finesse'],
        toolProficiencies: ['thieves-tools', 'lute'],
        languages: ['Эльфийский'],
        savingThrowProficiencies: ['dexterity'],
        armorProficiencies: ['leather'],
      },
      null,
      undefined,
    ]);

    assert.deepEqual(original.system.proficiencies.weapons, ['dagger']);

    assert.deepEqual(original.system.proficiencies.skills, {
      stealth: 'expertise',
    });

    const proficiencies = actor.system.proficiencies;

    // Компетентность не понижается до владения
    assert.deepEqual(proficiencies.skills, {
      stealth: 'expertise',
      acrobatics: 'proficient',
    });

    // Ключ по свойству ложится конкретными видами
    assert.deepEqual(proficiencies.weapons, [
      'dagger',
      'rapier',
      'scimitar',
      'shortsword',
      'whip',
    ]);

    assert.deepEqual(proficiencies.tools, ['thieves-tools', 'lute']);
    assert.deepEqual(proficiencies.languages, ['Эльфийский']);
    assert.deepEqual(proficiencies.savingThrows, ['dexterity']);
    assert.deepEqual(proficiencies.armor, ['leather']);
  });

  it('без новых владений возвращает тот же лист', () => {
    const original = sheetWith({ weapons: ['dagger'] });

    assert.equal(
      engine.withPendingGrantedProficiencies(original, [
        { weaponProficiencies: [] },
        null,
      ]),
      original,
    );
  });

  it('«не владеете» не предлагает выданное мастером', () => {
    const toolChoice = {
      key: 'tool',
      type: 'tool',
      count: 1,
      onlyIfNotProficient: true,
      options: [
        { value: 'lute', name: 'Лютня' },
        { value: 'drum', name: 'Барабан' },
      ],
    };

    const actor = engine.withPendingGrantedProficiencies(sheetWith({}), [
      { toolProficiencies: ['lute'] },
    ]);

    assert.deepEqual(
      engine
        .resolveFeatChoicePool(toolChoice, actor)
        .map((option) => option.value),
      ['drum'],
    );
  });
});

describe('ответ «Компетентности» ложится компетентностью', () => {
  it('выбранные навыки получают expertise, остальные не трогаются', () => {
    const actor = sheetWith({
      skills: { acrobatics: 'proficient', stealth: 'proficient' },
    });

    const proficiencies = structuredClone(actor.system.proficiencies);

    engine.applyFeatChoiceSelections(
      proficiencies,
      { type: 'feat', choices: [expertiseChoice] },
      { expertise: ['stealth'] },
      actor,
    );

    assert.deepEqual(proficiencies.skills, {
      acrobatics: 'proficient',
      stealth: 'expertise',
    });
  });
});

describe('ответы вида в пуле его черты', () => {
  it('«Одарённый» не предлагает навык, названный «Умелостью»', () => {
    const skillfulData = {
      type: 'feat',
      choices: [{ key: 'skill', type: 'skill', count: 1 }],
    };

    const skilledChoice = {
      key: 'skilled',
      type: 'skill',
      count: 3,
      onlyIfNotProficient: true,
      options: [
        { value: 'stealth', name: 'Скрытность' },
        { value: 'insight', name: 'Проницательность' },
      ],
    };

    const actor = engine.withPendingGrantedProficiencies(sheetWith({}), [
      engine.featChoiceSelectionsAsGrant(skillfulData, { skill: ['stealth'] }),
    ]);

    assert.deepEqual(
      engine
        .resolveFeatChoicePool(skilledChoice, actor)
        .map((option) => option.value),
      ['insight'],
    );
  });
});
