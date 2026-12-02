import assert from 'node:assert/strict';

import { it } from 'vitest';

import { loadEngineBundle } from './helpers/engineBundle.mjs';

/**
 * Суммарный уровень персонажа: от него считаются бонус мастерства, кости хитов
 * и пороги по уровню, поэтому нулевым он не бывает.
 */

// Движок собирается один раз на файл, до тестов
const engine = await loadEngineBundle(
  "export * from './src/engine/classTypes.ts'; export * from './src/engine/calculations.ts';",
);

it('без классов уровень — первый', () => {
  assert.equal(engine.getTotalLevel(undefined), 1);
  assert.equal(engine.getTotalLevel([]), 1);
});

it('классы с нулевым уровнем не дают нулевого персонажа', () => {
  const classes = [{ key: 'fighter', name: 'Воин', level: 0 }];

  assert.equal(engine.getTotalLevel(classes), 1);

  assert.equal(
    engine.calculateProficiencyBonus(engine.getTotalLevel(classes)),
    2,
    'бонус мастерства — как у первого уровня',
  );
});

it('уровни классов складываются', () => {
  const classes = [
    { key: 'fighter', name: 'Воин', level: 3 },
    { key: 'wizard', name: 'Волшебник', level: 2 },
  ];

  assert.equal(engine.getTotalLevel(classes), 5);
});
