import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { createActor, createEffect, engine } from './scenarios/_fixtures.mjs';

/**
 * Шаблон «при применении» лежит на листе со сроком копии, которую наложит
 * («Защищающая вспышка»: помеха атакующему до конца хода жреца). Граница хода
 * и раунд снимают только наложенную копию — шаблон с листа не уходит. Так же с
 * игровыми часами: минута «Песни клинка» отсчитывается копии, а не шаблону.
 */

const TEMPLATE_ID = 'effect-warding-flare';

const TURN_DURATION = {
  type: 'turn',
  turnAnchor: 'carrier',
  turnTiming: 'end',
};

/**
 * Шаблон применения на листе — как его кладёт умение.
 *
 * @returns {object} эффект
 */
function wardingFlareTemplate() {
  return createEffect(TEMPLATE_ID, {
    disabled: true,
    origin: 'feature',
    duration: TURN_DURATION,
    flags: ['attack.disadvantage'],
    effectTarget: 'target',
    activation: { mode: 'use', counter: 'protective-flash', range: 30 },
  });
}

/** Шаблон «Песни клинка» на листе */
const BLADESONG_ID = 'class_wizard_effect-bladesong';

/** Действующая копия, которую наложил шаблон */
const APPLIED_BLADESONG_ID = 'applied-bladesong';

/** Игровое время, от которого считаются сценарии (секунды) */
const NOW = 1_000_000;

/** Секунд в минуте — срок «Песни клинка» */
const MINUTE = 60;

/** Сто дней в секундах: за них вышел бы любой срок из проверяемых */
const HUNDRED_DAYS = 100 * 24 * 60 * MINUTE;

/**
 * Шаблон «Песни клинка» на листе — как его кладёт мастер уровня.
 *
 * @param {object} duration - поля срока поверх «1 минута»
 * @returns {object} эффект
 */
function bladesongTemplate(duration = {}) {
  return createEffect(BLADESONG_ID, {
    disabled: true,
    origin: 'feature',
    originId: 'wizard',
    duration: { type: 'minutes', value: 1, ...duration },
    effectTarget: 'self',
    activation: { mode: 'use', counter: 'bladesong', cost: 'bonus' },
  });
}

/**
 * Эффекты сущности по id.
 *
 * @param {object} entity - сущность
 * @returns {string[]} id эффектов
 */
function effectIds(entity) {
  return entity.activeEffects.map((effect) => effect.id);
}

describe('шаблон «при применении» и срок по ходам', () => {
  it('конец хода носителя в бою не снимает шаблон', () => {
    const actor = createActor({ activeEffects: [wardingFlareTemplate()] });

    const changed = engine.expireTurnEffects(
      actor,
      actor.id,
      'end',
      new Set([actor.id]),
    );

    assert.equal(changed, false);
    assert.deepEqual(effectIds(actor), [TEMPLATE_ID]);
  });

  it('новый раунд у носителя вне боя не снимает шаблон', () => {
    const actor = createActor({ activeEffects: [wardingFlareTemplate()] });

    assert.equal(engine.expireOutsiderTurnEffects(actor), false);
    assert.deepEqual(effectIds(actor), [TEMPLATE_ID]);
  });

  it('наложенная копия по-прежнему истекает в конце хода', () => {
    const applied = createEffect('applied-flare', { duration: TURN_DURATION });

    const actor = createActor({
      activeEffects: [wardingFlareTemplate(), applied],
    });

    engine.expireTurnEffects(actor, actor.id, 'end', new Set([actor.id]));

    assert.deepEqual(effectIds(actor), [TEMPLATE_ID]);
  });
});

describe('шаблон «при применении» и игровые часы', () => {
  it('часы не ставят шаблону момент окончания и не снимают его с листа', () => {
    const system = new engine.Dnd5eVttSystem();

    for (const type of ['rounds', 'minutes', 'hours', 'days']) {
      const actor = createActor({
        activeEffects: [bladesongTemplate({ type })],
      });

      for (const worldTime of [NOW, NOW + HUNDRED_DAYS]) {
        assert.equal(
          system.expireTimedEffects(actor, worldTime, {}).changed,
          false,
          type,
        );
      }

      assert.deepEqual(actor.activeEffects, [bladesongTemplate({ type })]);
    }
  });

  it('шаблон, уже получивший момент окончания, остаётся и теряет его', () => {
    const system = new engine.Dnd5eVttSystem();

    const actor = createActor({
      activeEffects: [bladesongTemplate({ expiresAt: NOW })],
    });

    assert.deepEqual(system.expireTimedEffects(actor, NOW, {}), {
      changed: true,
      chatSummary: null,
    });

    assert.deepEqual(actor.activeEffects, [bladesongTemplate()]);
  });

  it('раунды боя не тратят срок шаблона', () => {
    const actor = createActor({
      activeEffects: [bladesongTemplate({ remaining: 1 })],
    });

    assert.equal(engine.decrementActorEffectDurations(actor), false);
    assert.deepEqual(effectIds(actor), [BLADESONG_ID]);
  });

  it('наложенная копия живёт полную минуту, шаблон остаётся', () => {
    const system = new engine.Dnd5eVttSystem();

    // Остатки прежнего отсчёта на шаблоне копии не достаются
    const template = bladesongTemplate({ expiresAt: NOW + 10, remaining: 2 });
    const [used] = engine.buildEffectUseSpell(template).activeEffects;

    const applied = engine.withInitializedDuration({
      ...used,
      id: APPLIED_BLADESONG_ID,
    });

    assert.deepEqual(applied.duration, {
      type: 'minutes',
      value: 1,
      remaining: 10,
    });

    const actor = createActor({ activeEffects: [template, applied] });

    system.expireTimedEffects(actor, NOW, {});
    system.expireTimedEffects(actor, NOW + MINUTE - 1, {});
    assert.deepEqual(effectIds(actor), [BLADESONG_ID, APPLIED_BLADESONG_ID]);

    system.expireTimedEffects(actor, NOW + MINUTE, {});
    assert.deepEqual(effectIds(actor), [BLADESONG_ID]);
  });
});
