import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { loadEngineBundle } from './helpers/engineBundle.mjs';

/**
 * Вкладки окна эффекта: шаги раскладки движка разложены по вкладкам, а
 * отметки на вкладках показывают, что в эффекте уже настроено. Потерянный шаг
 * здесь — это раздел, до которого в окне не добраться.
 */

const bundle = await loadEngineBundle(
  [
    'export {',
    '  EFFECT_FORM_FALLBACK_TAB,',
    '  EFFECT_FORM_TAB_KEYS,',
    '  readEffectFormTabCount,',
    '  resolveEffectFormTabAppearance,',
    '  hasEffectApplicationSettings,',
    '  hasEffectDeliveryChoice,',
    '  INERT_FIELD_TABS,',
    '  resolveInitialEffectFormTab,',
    '  listEffectFormTabs,',
    '  listEffectFormTabWarnings,',
    '  resolveEffectFormTabMarks,',
    "} from './src/client/ui/effect/effectFormTabs.ts';",
    'export {',
    '  createEffectForContext,',
    '  EFFECT_FORM_CONTEXTS,',
    '  EFFECT_FORM_STEPS,',
    '  listEffectFormSteps,',
    '  resolveEffectFormLayout,',
    "} from './src/engine/effectFormLayout.ts';",
  ].join('\n'),
);

/**
 * Новый эффект места окна.
 *
 * @param {string} context - место окна
 * @returns {object} эффект
 */
function createEffect(context) {
  return bundle.createEffectForContext(context, 'effect-1', 'Эффект');
}

describe('вкладки окна эффекта', () => {
  it('каждый шаг раскладки попадает на какую-то вкладку', () => {
    for (const step of bundle.EFFECT_FORM_STEPS) {
      const tabs = bundle.listEffectFormTabs([step], true);

      assert.equal(
        tabs.length,
        2,
        `шаг ${step} должен дать свою вкладку и «Описание»`,
      );

      assert.equal(tabs.at(-1), 'description');
    }
  });

  it('все шаги дают все вкладки по порядку', () => {
    assert.deepEqual(
      bundle.listEffectFormTabs(bundle.EFFECT_FORM_STEPS, true),
      bundle.EFFECT_FORM_TAB_KEYS,
    );
  });

  it('без настроек применения вкладки «Применение» нет', () => {
    const tabs = bundle.listEffectFormTabs(bundle.EFFECT_FORM_STEPS, false);

    assert.ok(!tabs.includes('application'));
    assert.equal(tabs.length, bundle.EFFECT_FORM_TAB_KEYS.length - 1);
  });

  it('окно открывается на «Применении», только если там главные настройки', () => {
    const tabs = bundle.EFFECT_FORM_TAB_KEYS;

    assert.equal(bundle.resolveInitialEffectFormTab(tabs, []), 'application');

    assert.equal(
      bundle.resolveInitialEffectFormTab(tabs, ['application']),
      'save',
    );

    assert.equal(
      bundle.resolveInitialEffectFormTab(tabs, ['application', 'save']),
      'changes',
    );

    assert.equal(
      bundle.resolveInitialEffectFormTab(['application'], ['application']),
      'application',
    );
  });

  it('главный выбор не теряется: он либо над вкладками, либо выбирать нечего', () => {
    for (const context of bundle.EFFECT_FORM_CONTEXTS) {
      const effect = createEffect(context);
      const layout = bundle.resolveEffectFormLayout(context, effect, {});
      const steps = bundle.listEffectFormSteps(layout);

      // Шаг `trigger` есть — значит, его поля видны либо над вкладками, либо
      // на вкладке «Применение»
      if (steps.includes('trigger')) {
        assert.ok(
          bundle.hasEffectDeliveryChoice(layout)
            || bundle.hasEffectApplicationSettings(layout, effect),
          `${context}: шаг «когда» никуда не попал`,
        );
      }
    }
  });

  it('спасбросок и урон лежат на одной вкладке', () => {
    assert.deepEqual(bundle.listEffectFormTabs(['save', 'damage'], true), [
      'save',
      'description',
    ]);

    assert.deepEqual(bundle.listEffectFormTabs(['damage'], true), [
      'save',
      'description',
    ]);
  });

  it('в каждом месте окна вкладок не меньше, чем «Что меняет» и «Описание»', () => {
    for (const context of bundle.EFFECT_FORM_CONTEXTS) {
      const layout = bundle.resolveEffectFormLayout(
        context,
        createEffect(context),
        {},
      );

      const tabs = bundle.listEffectFormTabs(
        bundle.listEffectFormSteps(layout),
        bundle.hasEffectApplicationSettings(layout, createEffect(context)),
      );

      assert.ok(tabs.includes('changes'), `${context}: нет «Что меняет»`);
      assert.ok(tabs.includes('description'), `${context}: нет «Описание»`);
    }
  });
});

describe('отметки вкладок окна эффекта', () => {
  it('у нового эффекта отметок нет', () => {
    const marks = bundle.resolveEffectFormTabMarks(createEffect('ownEffects'));

    for (const tab of bundle.EFFECT_FORM_TAB_KEYS) {
      assert.ok(!marks[tab], `у нового эффекта отмечена вкладка ${tab}`);
    }
  });

  it('спасбросок и урон отмечают вкладку «Спасбросок»', () => {
    const effect = createEffect('zone');

    assert.equal(
      bundle.resolveEffectFormTabMarks({
        ...effect,
        applySave: { ability: 'dexterity', dc: 14 },
      }).save,
      true,
    );

    assert.equal(
      bundle.resolveEffectFormTabMarks({
        ...effect,
        damageParts: [{ formula: '2d6', type: 'fire' }],
      }).save,
      true,
    );
  });

  it('модификаторы и особые правила считаются числом', () => {
    const marks = bundle.resolveEffectFormTabMarks({
      ...createEffect('ownEffects'),
      changes: [{ key: 'ac.bonus', mode: 'add', value: '1' }],
      flags: ['disadvantage.attack', 'disadvantage.abilityCheck'],
    });

    assert.equal(marks.changes, 3);
  });

  it('срок и описание отмечаются, когда заданы', () => {
    const effect = createEffect('ownEffects');

    const marks = bundle.resolveEffectFormTabMarks({
      ...effect,
      description: 'Горит',
      duration: { type: 'rounds', value: 10 },
    });

    assert.equal(marks.duration, true);
    assert.equal(marks.description, true);
  });
});

describe('подпись и число вкладки окна эффекта', () => {
  it('число есть только у непустого списка', () => {
    assert.equal(bundle.readEffectFormTabCount(3), 3);
    assert.equal(bundle.readEffectFormTabCount(0), null);
    assert.equal(bundle.readEffectFormTabCount(true), null);
    assert.equal(bundle.readEffectFormTabCount(false), null);
  });

  it('вкладка называется по тому, что на ней осталось', () => {
    const save = bundle.resolveEffectFormTabAppearance('save', false, false);
    const damage = bundle.resolveEffectFormTabAppearance('save', true, false);

    const application = bundle.resolveEffectFormTabAppearance(
      'application',
      false,
      false,
    );

    const aura = bundle.resolveEffectFormTabAppearance(
      'application',
      false,
      true,
    );

    assert.notEqual(save.label, damage.label);
    assert.notEqual(application.label, aura.label);

    // Признак «только урон» и «только аура» чужую вкладку не переименовывает
    assert.deepEqual(
      bundle.resolveEffectFormTabAppearance('changes', true, true),
      bundle.resolveEffectFormTabAppearance('changes', false, false),
    );
  });

  it('запасная вкладка есть в любом месте окна', () => {
    for (const context of bundle.EFFECT_FORM_CONTEXTS) {
      const effect = createEffect(context);
      const layout = bundle.resolveEffectFormLayout(context, effect, {});

      const tabs = bundle.listEffectFormTabs(
        bundle.listEffectFormSteps(layout),
        bundle.hasEffectApplicationSettings(layout, effect),
      );

      assert.ok(tabs.includes(bundle.EFFECT_FORM_FALLBACK_TAB), context);
    }
  });
});

describe('предупреждения на вкладках окна эффекта', () => {
  it('у каждого неработающего поля есть вкладка', () => {
    for (const [field, tab] of Object.entries(bundle.INERT_FIELD_TABS)) {
      assert.ok(
        bundle.EFFECT_FORM_TAB_KEYS.includes(tab),
        `поле ${field} ведёт на неизвестную вкладку ${tab}`,
      );
    }
  });

  it('неработающие поля собираются по вкладкам', () => {
    const warnings = bundle.listEffectFormTabWarnings([
      'applySave',
      'damageParts',
      'charges',
    ]);

    assert.deepEqual([...warnings].sort(), ['events', 'save']);
  });
});
