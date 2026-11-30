import assert from 'node:assert/strict';

import { it } from 'vitest';

import { loadEngineBundle } from './helpers/engineBundle.mjs';

/**
 * Сводку применения урона ядро возвращает как `unknown`: система читает её
 * обратно схемой. Сводка без цели или чужой формы — `null`, а не сводка с
 * пустыми полями.
 */

const engine = await loadEngineBundle(
  "export { readDamageApplyResult } from './src/engine/damageUtils.ts';",
);

it('полная сводка читается как есть', () => {
  const summary = {
    actorName: 'Гоблин',
    hpBefore: 7,
    hpAfter: 2,
    tempAbsorbed: 1,
    defenseOutcome: 'resistance',
  };

  assert.deepEqual(engine.readDamageApplyResult(summary), summary);
});

it('необязательные поля можно не передавать', () => {
  assert.deepEqual(
    engine.readDamageApplyResult({
      actorName: 'Орк',
      hpBefore: 15,
      hpAfter: 9,
    }),
    { actorName: 'Орк', hpBefore: 15, hpAfter: 9 },
  );
});

it('принимается каждый исход защит', () => {
  for (const defenseOutcome of [
    'immunity',
    'resistance',
    'vulnerability',
    'normal',
  ]) {
    assert.equal(
      engine.readDamageApplyResult({
        actorName: 'Цель',
        hpBefore: 10,
        hpAfter: 10,
        defenseOutcome,
      })?.defenseOutcome,
      defenseOutcome,
    );
  }
});

it('поля сверх сводки отбрасываются', () => {
  assert.deepEqual(
    engine.readDamageApplyResult({
      actorName: 'Волк',
      hpBefore: 11,
      hpAfter: 4,
      damageDealt: 7,
    }),
    { actorName: 'Волк', hpBefore: 11, hpAfter: 4 },
  );
});

it('урон не применён или сводка чужой формы — null', () => {
  assert.equal(engine.readDamageApplyResult(null), null);
  assert.equal(engine.readDamageApplyResult(undefined), null);
  assert.equal(engine.readDamageApplyResult({ hpBefore: 1, hpAfter: 0 }), null);

  assert.equal(
    engine.readDamageApplyResult({
      actorName: 'Скелет',
      hpBefore: 13,
      hpAfter: 13,
      defenseOutcome: 'absorb',
    }),
    null,
  );

  assert.equal(
    engine.readDamageApplyResult({
      actorName: 'Скелет',
      hpBefore: '13',
      hpAfter: 13,
    }),
    null,
  );
});
