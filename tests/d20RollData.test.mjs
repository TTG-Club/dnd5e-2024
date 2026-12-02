import assert from 'node:assert/strict';

import { afterEach, it, vi } from 'vitest';

import { loadEngineBundle } from './helpers/engineBundle.mjs';

/**
 * Бросок к20 без роллера ядра (сервер, авто-спасброски, инициатива): кости
 * для чата и значение — один бросок, с преимуществом берётся большая кость,
 * с помехой — меньшая, вторая отмечена отброшенной.
 */

const engine = await loadEngineBundle(
  "export { rollD20DataWithMode, rollD20WithMode } from './src/engine/attackUtils.ts';",
);

/**
 * Подменяет `Math.random` так, чтобы к20 выпали заданными гранями по порядку.
 *
 * @param {number[]} faces - грани к20 в порядке броска
 */
function rollFaces(faces) {
  const spy = vi.spyOn(Math, 'random');

  for (const face of faces) {
    spy.mockReturnValueOnce((face - 1) / 20);
  }
}

afterEach(() => {
  vi.restoreAllMocks();
});

it('обычный бросок — одна кость без отброшенных и без крита', () => {
  rollFaces([7]);

  const { value, rollData } = engine.rollD20DataWithMode('normal');

  assert.equal(value, 7);
  assert.equal(rollData.formula, '1к20');
  assert.equal(rollData.total, 7);

  assert.deepEqual(rollData.dice, [
    {
      count: 1,
      sides: 20,
      values: [7],
      dropped: [],
      critSuccesses: [],
      critFailures: [],
    },
  ]);

  assert.equal(rollData.details, '[7] = 7');
});

it('преимущество — большая из двух, меньшая отброшена, 20 — крит', () => {
  rollFaces([20, 3]);

  const { value, rollData } = engine.rollD20DataWithMode('advantage');

  assert.equal(value, 20);
  assert.equal(rollData.formula, '2к20kh1');
  assert.equal(rollData.total, 20);
  assert.deepEqual(rollData.dice[0].values, [20, 3]);
  assert.deepEqual(rollData.dice[0].dropped, [1]);
  assert.deepEqual(rollData.dice[0].critSuccesses, [0]);
  assert.deepEqual(rollData.dice[0].critFailures, []);
  assert.equal(rollData.details, '[20, 3] = 20');
});

it('помеха — меньшая из двух, большая отброшена, 1 — провал', () => {
  rollFaces([11, 1]);

  const { value, rollData } = engine.rollD20DataWithMode('disadvantage');

  assert.equal(value, 1);
  assert.equal(rollData.formula, '2к20kl1');
  assert.deepEqual(rollData.dice[0].dropped, [0]);
  assert.deepEqual(rollData.dice[0].critSuccesses, []);
  assert.deepEqual(rollData.dice[0].critFailures, [1]);
});

it('крит отмечается только у оставленной кости', () => {
  rollFaces([20, 5]);

  const { value, rollData } = engine.rollD20DataWithMode('disadvantage');

  assert.equal(value, 5);
  assert.deepEqual(rollData.dice[0].dropped, [0]);
  assert.deepEqual(rollData.dice[0].critSuccesses, []);
  assert.deepEqual(rollData.dice[0].critFailures, []);
});

it('бросок без данных — то же значение при тех же костях', () => {
  for (const [mode, faces, expected] of [
    ['normal', [13], 13],
    ['advantage', [4, 17], 17],
    ['disadvantage', [4, 17], 4],
  ]) {
    rollFaces(faces);
    assert.equal(engine.rollD20WithMode(mode), expected, mode);
  }
});
