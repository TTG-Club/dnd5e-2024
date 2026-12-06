import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { loadEngineBundle } from './helpers/engineBundle.mjs';

/**
 * Характеристика на выбор у группы выдачи заклинаний
 * (`spellcastingAbilityOptions`): «Интеллект, Мудрость или Харизма (на ваш
 * выбор)». Лист сам заводит вопрос, а ответ ложится только на заклинания своей
 * группы. Имя поля и правила общие с сайтом.
 */

const engine = await loadEngineBundle(`
  export * from './src/engine/index.ts';
`);

const featEditor = await loadEngineBundle(`
  export { buildFeatData, featDataToGrants } from './src/client/ui/actor/feat/featEditorTypes.ts';
`);

const MENTAL = ['intelligence', 'wisdom', 'charisma'];
const MENTAL_KEY = 'grantedSpellAbility#intelligence-wisdom-charisma';

const actor = { id: 'actor', system: { classes: [] }, spells: [] };

/**
 * Черта с двумя группами: у первой характеристика на выбор, у второй — жёсткая.
 *
 * @param {object} [extra] - добавка к блобу даров
 */
function fateTouched(extra = {}) {
  return {
    name: 'Тронутый феями',
    featData: {
      type: 'feat',
      grantedSpells: [
        {
          name: 'Туманный шаг',
          spellId: 'misty-step',
          spellcastingAbilityOptions: MENTAL,
        },
        {
          name: 'Свет',
          spellId: 'light',
          spellcastingAbility: 'constitution',
        },
      ],
      ...extra,
    },
  };
}

describe('характеристика на выбор у группы выдачи', () => {
  it('заводит один вопрос на одинаковые наборы, порядок набора не важен', () => {
    const feat = fateTouched({
      grantedClassSpells: [
        {
          classKeys: ['druid'],
          spellcastingAbilityOptions: ['charisma', 'intelligence', 'wisdom'],
        },
      ],
    });

    const choices = engine.collectGrantedSpellAbilityChoices(feat.featData);

    assert.equal(choices.length, 1);
    assert.equal(choices[0].key, MENTAL_KEY);
    assert.equal(choices[0].type, 'spellcastingAbility');

    assert.deepEqual(
      choices[0].options.map((option) => option.value),
      MENTAL,
    );

    assert.ok(
      engine
        .resolveFeatChoicesToAsk(feat.featData, actor)
        .some((choice) => choice.key === MENTAL_KEY),
    );
  });

  it('не спрашивает второй раз то, что уже спросила сама запись', () => {
    const feat = fateTouched({
      choices: [{ key: 'own', type: 'spellcastingAbility' }],
    });

    assert.deepEqual(
      engine.collectGrantedSpellAbilityChoices(feat.featData),
      [],
    );

    const [mistyStep] = engine.collectFeatGrantedSpellSources(
      { ...feat, choices: { own: ['wisdom'] } },
      actor,
    );

    assert.equal(mistyStep.castingAbility, 'wisdom');
  });

  it('кладёт ответ только заклинаниям своей группы', () => {
    const sources = engine.collectFeatGrantedSpellSources(
      { ...fateTouched(), choices: { [MENTAL_KEY]: ['charisma'] } },
      actor,
    );

    assert.deepEqual(
      sources.map((source) => [source.spellId, source.castingAbility]),
      [
        ['misty-step', 'charisma'],
        ['light', 'constitution'],
      ],
    );
  });

  it('без ответа и с ответом вне набора берёт характеристику записи', () => {
    const feat = fateTouched({ spellcastingAbility: 'wisdom' });

    const [unanswered] = engine.collectFeatGrantedSpellSources(feat, actor);

    const [foreign] = engine.collectFeatGrantedSpellSources(
      { ...feat, choices: { [MENTAL_KEY]: ['strength'] } },
      actor,
    );

    assert.equal(unanswered.castingAbility, 'wisdom');
    assert.equal(foreign.castingAbility, 'wisdom');
  });

  it('отдаёт ответ и списку класса', () => {
    const [request] = engine.collectFeatGrantedClassSpellRequests(
      {
        name: 'Посвящённый',
        featData: {
          type: 'feat',
          grantedClassSpells: [
            { classKeys: ['druid'], spellcastingAbilityOptions: MENTAL },
          ],
        },
        choices: { [MENTAL_KEY]: ['intelligence'] },
      },
      actor,
    );

    assert.equal(request.castingAbility, 'intelligence');
  });
});

describe('редактор: несколько характеристик у группы', () => {
  it('одна пишется прежним полем, несколько — вариантами, и читается обратно', () => {
    const grants = featEditor.featDataToGrants(fateTouched().featData);

    assert.deepEqual(
      grants.grantedSpellGroups.map((group) => group.spellcastingAbilities),
      [MENTAL, ['constitution']],
    );

    const saved = featEditor.buildFeatData(grants);

    assert.deepEqual(saved.grantedSpells[0].spellcastingAbilityOptions, MENTAL);
    assert.equal(saved.grantedSpells[0].spellcastingAbility, undefined);
    assert.equal(saved.grantedSpells[1].spellcastingAbility, 'constitution');
    assert.equal(saved.grantedSpells[1].spellcastingAbilityOptions, undefined);
  });
});
