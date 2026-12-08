import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import {
  createActor,
  createEffect,
  engine,
  withHp,
} from './scenarios/_fixtures.mjs';
import { openHandTechnique } from './scenarios/openHandTechniqueEffect.mjs';

/**
 * Срабатывание с вариантами «на выбор»: владельцу уходит один вопрос со
 * списком вариантов и отказом, выбранный вариант исполняется как обычное
 * срабатывание. Проверяется на пути «после отдыха» — там вопрос задаётся
 * заранее и ответ виден целиком.
 */

/** Отметка первого варианта */
const FIRST_TAG = 'variantFirst';

/** Отметка второго варианта */
const SECOND_TAG = 'variantSecond';

/** Название эффекта */
const EFFECT_NAME = 'Двойной дар';

/** Вариант, который ставит отметку */
const FIRST_VARIANT = {
  id: 'variant_first',
  label: 'Первый',
  actions: [{ type: 'applyTag', tag: FIRST_TAG }],
};

/** Второй вариант со своей отметкой */
const SECOND_VARIANT = {
  id: 'variant_second',
  label: 'Второй',
  actions: [{ type: 'applyTag', tag: SECOND_TAG }],
};

/**
 * Эффект со срабатыванием «после продолжительного отдыха» с вариантами.
 *
 * @param {object[]} variants - варианты
 * @returns {object} эффект
 */
function variantEffect(variants) {
  return createEffect(EFFECT_NAME, {
    triggers: [
      {
        id: 'trigger_variants',
        event: 'rest',
        restType: 'long',
        actions: [],
        variants,
      },
    ],
  });
}

/**
 * Герой с эффектом на себе.
 *
 * @param {object} effect - эффект
 * @returns {object} герой
 */
function heroWith(effect) {
  const hero = withHp(createActor, 30, { activeEffects: [effect] }, 60);

  hero.system = {
    ...hero.system,
    classes: [{ classKey: 'fighter', level: 8, hitDie: 10, hitDiceUsed: 0 }],
  };

  return hero;
}

/**
 * Владелец, отвечающий на вопросы срабатываний.
 *
 * @param {Function} pick - ответ по вопросу; `null` — закрытая плашка
 * @returns {{ ask: Function, questions: object[] }} двойник плашки стола
 */
function createOwner(pick) {
  const questions = [];

  return {
    questions,
    ask: (payload) => {
      questions.push(payload);

      return Promise.resolve({ optionId: pick(payload) });
    },
  };
}

/**
 * Ключ ответа варианта в вопросе.
 *
 * @param {object} variant - вариант
 * @returns {string} ключ ответа
 */
function optionOf(variant) {
  return `${engine.TRIGGER_VARIANT_QUESTION.optionPrefix}${variant.id}`;
}

/**
 * Продолжительный отдых так, как его делает лист: вопросы, затем отдых.
 *
 * @param {object} hero - герой
 * @param {object} owner - владелец
 * @returns {Promise<{ after: object, notes: string[] }>} герой после отдыха и сводка
 */
async function longRest(hero, owner) {
  const triggerAnswers = await engine.askRestTriggers(hero, 'long', owner.ask);
  const triggerReport = { notes: [], results: [] };

  const patch = engine.applyActorRest(hero, 'long', {
    triggerAnswers,
    triggerReport,
  });

  return { after: { ...hero, ...patch }, notes: triggerReport.notes };
}

/**
 * Ключи отметок на сущности.
 *
 * @param {object} entity - сущность
 * @returns {string[]} отметки
 */
function tagsOf(entity) {
  return (entity.activeEffects ?? []).flatMap((effect) =>
    effect.tag ? [effect.tag] : [],
  );
}

describe('срабатывание с вариантами «на выбор»', () => {
  it('один вопрос со всеми вариантами и отказом; выполняется только выбранный', async () => {
    const hero = heroWith(variantEffect([FIRST_VARIANT, SECOND_VARIANT]));
    const owner = createOwner(() => optionOf(SECOND_VARIANT));
    const { after, notes } = await longRest(hero, owner);

    assert.equal(owner.questions.length, 1);

    assert.equal(
      owner.questions[0].question,
      engine.TRIGGER_VARIANT_QUESTION.question,
    );

    assert.deepEqual(
      owner.questions[0].options.map((option) => option.label),
      ['Первый', 'Второй', engine.TRIGGER_VARIANT_QUESTION.decline],
    );

    assert.deepEqual(tagsOf(after), [SECOND_TAG]);

    assert.ok(
      notes.includes(
        `${EFFECT_NAME}: ${engine.TRIGGER_VARIANT_CHAT_NOTES.chosen} «Второй»`,
      ),
    );
  });

  it('отказ и закрытая плашка — ни один вариант не выполняется', async () => {
    for (const refuse of [() => engine.EFFECT_PROMPT_CONFIRM.no, () => null]) {
      const hero = heroWith(variantEffect([FIRST_VARIANT, SECOND_VARIANT]));
      const { after, notes } = await longRest(hero, createOwner(refuse));

      assert.deepEqual(tagsOf(after), []);

      assert.deepEqual(notes, [
        `${EFFECT_NAME}: ${engine.TRIGGER_ASK_CHAT_NOTES.declined}`,
      ]);
    }
  });

  it('без вопроса владельцу вариант не выбирается сам', () => {
    const hero = heroWith(variantEffect([FIRST_VARIANT, SECOND_VARIANT]));
    const patch = engine.applyActorRest(hero, 'long');

    assert.deepEqual(tagsOf({ ...hero, ...patch }), []);
  });

  it('вариант с ценой не по карману и вариант с невыполненным условием в вопрос не попадают', async () => {
    const hero = heroWith(
      variantEffect([
        { ...FIRST_VARIANT, pay: [{ kind: 'inspiration' }] },
        { ...SECOND_VARIANT, condition: 'self.level > 100' },
        {
          id: 'variant_free',
          label: 'Свободный',
          actions: FIRST_VARIANT.actions,
        },
      ]),
    );

    const owner = createOwner(() => engine.EFFECT_PROMPT_CONFIRM.no);

    await longRest(hero, owner);

    assert.deepEqual(
      owner.questions[0].options.map((option) => option.label),
      ['Свободный', engine.TRIGGER_VARIANT_QUESTION.decline],
    );
  });

  it('предложить нечего — вопроса нет', async () => {
    const hero = heroWith(
      variantEffect([{ ...FIRST_VARIANT, pay: [{ kind: 'inspiration' }] }]),
    );

    const owner = createOwner(() => optionOf(FIRST_VARIANT));
    const { after } = await longRest(hero, owner);

    assert.equal(owner.questions.length, 0);
    assert.deepEqual(tagsOf(after), []);
  });
});

describe('правило записи срабатывания с вариантами', () => {
  const base = { event: 'rest', actions: [] };

  it('годное срабатывание с вариантами записывается', () => {
    assert.equal(
      engine.explainTriggerVariantsIssue({
        ...base,
        variants: [FIRST_VARIANT, SECOND_VARIANT],
      }),
      null,
    );
  });

  it('без действий и без вариантов — нельзя', () => {
    assert.equal(
      engine.explainTriggerVariantsIssue(base),
      engine.TRIGGER_VARIANT_ERRORS.noActions,
    );
  });

  it('свои действия, спасбросок или цена рядом с вариантами — нельзя', () => {
    for (const extra of [
      { actions: FIRST_VARIANT.actions },
      { save: { ability: 'dexterity', dc: 10 } },
      { pay: [{ kind: 'inspiration' }] },
    ]) {
      assert.equal(
        engine.explainTriggerVariantsIssue({
          ...base,
          ...extra,
          variants: [FIRST_VARIANT],
        }),
        engine.TRIGGER_VARIANT_ERRORS.commonActions,
      );
    }
  });

  it('событие без вопроса владельцу — нельзя', () => {
    for (const event of engine.VARIANT_UNSUPPORTED_TRIGGER_EVENTS) {
      assert.equal(
        engine.explainTriggerVariantsIssue({
          event,
          actions: [],
          variants: [FIRST_VARIANT],
        }),
        engine.TRIGGER_VARIANT_ERRORS.event,
      );
    }
  });

  it('повтор id и лишние варианты — нельзя', () => {
    assert.equal(
      engine.explainTriggerVariantsIssue({
        ...base,
        variants: [FIRST_VARIANT, FIRST_VARIANT],
      }),
      engine.TRIGGER_VARIANT_ERRORS.duplicateId,
    );

    const many = Array.from(
      { length: engine.MAX_TRIGGER_VARIANTS + 1 },
      (_, index) => ({ ...FIRST_VARIANT, id: `variant_${index}` }),
    );

    assert.equal(
      engine.explainTriggerVariantsIssue({ ...base, variants: many }),
      engine.TRIGGER_VARIANT_ERRORS.tooMany,
    );
  });

  it('схема эффектов сохраняет варианты и флаги отметки', () => {
    const effect = variantEffect([
      {
        ...FIRST_VARIANT,
        actions: [
          {
            type: 'applyTag',
            tag: FIRST_TAG,
            flags: ['actions.noOpportunityAttack', 'homebrew.unknown'],
          },
        ],
      },
    ]);

    const [parsed] = engine.ActiveEffectsArraySchema.parse([effect]);
    const [variant] = parsed.triggers[0].variants;

    assert.equal(variant.label, 'Первый');

    assert.deepEqual(
      variant.actions[0].flags,
      ['actions.noOpportunityAttack'],
      'неизвестный флаг отброшен, известный сохранён',
    );
  });
});

describe('окно эффекта: варианты «на выбор»', () => {
  /** Раскладка окна умения */
  const featureLayout = (effect) =>
    engine.resolveEffectFormLayout('feature', effect);

  it('открыл → сохранил без изменений → данные те же', () => {
    const effect = openHandTechnique();

    const saved = engine.normalizeEffectDraft(
      engine.upgradeEffectDraft(effect, 'feature'),
      featureLayout(effect),
    );

    // Как запись хранится: пустые поля без значения не пишутся
    assert.deepEqual(
      JSON.parse(JSON.stringify(saved.triggers)),
      effect.triggers,
    );

    assert.equal(
      engine.isEffectTriggerSupported(
        effect.triggers[0],
        featureLayout(effect),
      ),
      true,
      'действия вариантов есть в окне на этом событии',
    );
  });

  it('первый вариант забирает свои действия срабатывания; убран последний — они возвращаются', () => {
    const plain = {
      id: 'trigger_plain',
      event: 'attackRoll',
      save: { ability: 'dexterity', dc: 12 },
      actions: [
        { type: 'applyCondition', conditionKey: 'prone', on: 'failed' },
      ],
    };

    const split = engine.addTriggerVariant(plain);

    assert.deepEqual(split.actions, []);
    assert.equal(split.save, undefined);
    assert.equal(split.variants.length, 2);
    assert.deepEqual(split.variants[0].actions, plain.actions);
    assert.deepEqual(split.variants[0].save, plain.save);
    assert.deepEqual(split.variants[1].actions, []);
    assert.equal(engine.explainTriggerVariantsIssue(split), null);

    const third = engine.addTriggerVariant(split);

    assert.equal(third.variants.length, 3);

    const moved = engine.moveTriggerVariant(third, 0, 1);

    assert.deepEqual(
      moved.variants.map((variant) => variant.id),
      [third.variants[1].id, third.variants[0].id, third.variants[2].id],
    );

    assert.equal(
      engine.moveTriggerVariant(third, 0, -1),
      third,
      'за край не двигается',
    );

    const back = engine.removeTriggerVariant(
      engine.removeTriggerVariant(split, 1),
      0,
    );

    assert.equal(back.variants, undefined);
    assert.deepEqual(back.actions, plain.actions);
    assert.deepEqual(back.save, plain.save);
  });

  it('пустой вариант при сохранении не пишется, подпись без пробелов по краям', () => {
    const effect = openHandTechnique();
    const [trigger] = effect.triggers;

    const draft = {
      ...effect,
      triggers: [
        {
          ...trigger,
          variants: [
            { ...trigger.variants[0], label: '  Спутать  ' },
            { id: 'variant_empty', label: 'Пустой', actions: [] },
          ],
        },
      ],
    };

    const saved = engine.normalizeEffectDraft(draft, featureLayout(effect));

    assert.deepEqual(JSON.parse(JSON.stringify(saved.triggers[0].variants)), [
      trigger.variants[0],
    ]);
  });

  it('сводка срабатывания читается словами', () => {
    const summary = engine.describeEffectTrigger(
      openHandTechnique().triggers[0],
    );

    assert.match(
      summary,
      /на выбор: Спутать — отметка «Спутан: без провоцированных атак»/,
    );

    assert.match(summary, /; Оттолкнуть — спасбросок Силы, /);

    assert.match(
      summary,
      /; Сбить с ног — спасбросок Ловкости, .*«Лежащий ничком»/,
    );
  });
});
