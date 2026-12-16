import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { createEffect, engine } from './scenarios/_fixtures.mjs';

/**
 * Одноимённые эффекты по правилу 2024 «Combining Game Effects»: действует
 * самый сильный, при равной силе — самый недавний. Сила — круг каста.
 */

/** Первый следопыт */
const FIRST_RANGER_ID = 'actor_ranger_one';

/** Второй следопыт */
const SECOND_RANGER_ID = 'actor_ranger_two';

/**
 * «Метка охотника» от следопыта.
 *
 * @param {string} id - id эффекта
 * @param {string} sourceActorId - кто наложил
 * @param {number | undefined} castLevel - круг каста
 * @returns {object} эффект
 */
function huntersMark(id, sourceActorId, castLevel) {
  return createEffect(id, {
    name: 'Метка охотника',
    sourceActorId,
    ...(castLevel === undefined ? {} : { castLevel }),
  });
}

/**
 * Id эффектов после слияния.
 *
 * @param {object[]} current - эффекты на цели
 * @param {object[]} incoming - накладываемые
 * @returns {string[]} id
 */
function mergedIds(current, incoming) {
  return engine
    .mergeAppliedEffects(current, incoming)
    .map((effect) => effect.id);
}

describe('одноимённые эффекты: действует самый сильный', () => {
  it('равный круг — новая метка заменяет прежнюю', () => {
    assert.deepEqual(
      mergedIds(
        [huntersMark('mark_one', FIRST_RANGER_ID, 1)],
        [huntersMark('mark_two', SECOND_RANGER_ID, 1)],
      ),
      ['mark_two'],
    );
  });

  it('более сильная лежащая метка остаётся, слабая не ложится', () => {
    assert.deepEqual(
      mergedIds(
        [huntersMark('mark_one', FIRST_RANGER_ID, 3)],
        [huntersMark('mark_two', SECOND_RANGER_ID, 1)],
      ),
      ['mark_one'],
    );
  });

  it('более сильная новая метка заменяет слабую', () => {
    assert.deepEqual(
      mergedIds(
        [huntersMark('mark_one', FIRST_RANGER_ID, 1)],
        [huntersMark('mark_two', SECOND_RANGER_ID, 3)],
      ),
      ['mark_two'],
    );
  });

  it('свой повторный каст меньшим кругом обновляет свой эффект', () => {
    assert.deepEqual(
      mergedIds(
        [huntersMark('mark_one', FIRST_RANGER_ID, 3)],
        [huntersMark('mark_two', FIRST_RANGER_ID, 1)],
      ),
      ['mark_two'],
    );
  });

  it('без круга силу не сравнить — побеждает последний', () => {
    assert.deepEqual(
      mergedIds(
        [huntersMark('mark_one', FIRST_RANGER_ID, 3)],
        [huntersMark('mark_two', SECOND_RANGER_ID, undefined)],
      ),
      ['mark_two'],
    );
  });

  it('отброшенная метка не считается легшей', () => {
    const incoming = [huntersMark('mark_two', SECOND_RANGER_ID, 1)];

    const merged = engine.mergeAppliedEffects(
      [huntersMark('mark_one', FIRST_RANGER_ID, 3)],
      incoming,
    );

    assert.deepEqual(engine.pickLandedEffects(merged, incoming), []);
  });

  it('отключённый сильный эффект новый не блокирует', () => {
    assert.deepEqual(
      mergedIds(
        [{ ...huntersMark('mark_one', FIRST_RANGER_ID, 3), disabled: true }],
        [huntersMark('mark_two', SECOND_RANGER_ID, 1)],
      ),
      ['mark_one', 'mark_two'],
    );
  });
});
