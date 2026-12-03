import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { loadEngineBundle } from './helpers/engineBundle.mjs';

/**
 * «Компетентность» плута 1 уровня выбирается из навыков, которыми персонаж
 * владеет. Навыки класса отмечаются в том же мастере шагом раньше и ложатся на
 * лист только по «Готово» — пул обязан видеть их уже на шаге умений.
 */

const engine = await loadEngineBundle("export * from './src/engine/index.ts';");

/** Выбор «Компетентности»: два навыка из тех, которыми владеешь */
const expertiseChoice = {
  key: 'expertise',
  type: 'skill',
  count: 2,
  grants: 'expertise',
  onlyIfProficient: true,
};

/**
 * Лист с заданными навыками.
 *
 * @param skills - уровни владения навыками
 */
function sheetWithSkills(skills) {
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
        skills,
      },
    },
  };
}

/**
 * Ключи пула выбора.
 *
 * @param actor - лист персонажа
 */
function poolValues(actor) {
  return engine
    .resolveFeatChoicePool(expertiseChoice, actor)
    .map((option) => option.value)
    .sort();
}

describe('навыки мастера в пуле «Компетентности»', () => {
  it('без навыков мастера пул пуст — так выглядела ошибка', () => {
    assert.deepEqual(poolValues(sheetWithSkills({})), []);
  });

  it('видит навыки, отмеченные в мастере, вместе с уже взятыми', () => {
    const actor = engine.withPendingSkillProficiencies(
      sheetWithSkills({ insight: 'proficient' }),
      ['stealth', 'acrobatics'],
    );

    assert.deepEqual(poolValues(actor), ['acrobatics', 'insight', 'stealth']);
  });

  it('не трогает исходный лист и не понижает компетентность', () => {
    const original = sheetWithSkills({ stealth: 'expertise' });

    const actor = engine.withPendingSkillProficiencies(original, [
      'stealth',
      'perception',
    ]);

    assert.deepEqual(original.system.proficiencies.skills, {
      stealth: 'expertise',
    });

    assert.deepEqual(actor.system.proficiencies.skills, {
      stealth: 'expertise',
      perception: 'proficient',
    });
  });

  it('без навыков мастера возвращает тот же лист', () => {
    const original = sheetWithSkills({});

    assert.equal(engine.withPendingSkillProficiencies(original, []), original);
  });
});
