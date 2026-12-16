import assert from 'node:assert/strict';

import { it } from 'vitest';

import { engine } from './scenarios/_fixtures.mjs';

const system = new engine.Dnd5eVttSystem();

/**
 * «Гнев природы» паладина клятвы древних: спящий шаблон применения, внутри —
 * «Опутанный» для целей. Носителя он не опутывает.
 */
const NATURES_WRATH = {
  id: 'class:paladin-phb:effect-natures-wrath',
  name: 'Гнев природы',
  disabled: true,
  origin: 'feature',
  duration: { type: 'minutes', value: 1 },
  changes: [],
  flags: ['speed.zero'],
  effectTarget: 'target',
  conditionKey: 'restrained',
  activation: { mode: 'use', counter: 'channel-divinity', cost: 'action' },
};

it('шаблон применения с состоянием не делает носителя опутанным', () => {
  assert.equal(system.isConditionActive([NATURES_WRATH], 'restrained'), false);
  assert.equal(engine.isOwnConditionEffect(NATURES_WRATH, 'restrained'), false);
});

it('наложение состояния ядром добавляет его, а снятие не уносит шаблон', () => {
  const generateId = (prefix) => `${prefix}_1`;

  const restrained = system.toggleCondition(
    [NATURES_WRATH],
    'restrained',
    generateId,
  );

  assert.equal(restrained.length, 2, 'состояние наложено рядом с шаблоном');
  assert.equal(system.isConditionActive(restrained, 'restrained'), true);

  const released = system.toggleCondition(restrained, 'restrained', generateId);

  assert.deepEqual(
    released.map((effect) => effect.id),
    [NATURES_WRATH.id],
    'снято наложенное состояние, кнопка «Гнева природы» осталась',
  );
});

it('горящее включение с состоянием метит носителя', () => {
  const burning = {
    ...NATURES_WRATH,
    disabled: false,
    activation: { mode: 'toggle' },
  };

  assert.equal(engine.isConditionOnHolder(burning), true);
});
