import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { it } from 'vitest';

import { loadEngineBundle } from './helpers/engineBundle.mjs';

/**
 * Крит на к20 объявляет сама система: у приложения своего правила крита нет,
 * и без регистрации итог броска в чате не красился бы вовсе. Регистрация
 * задаёт только правило крита — панель кубиков остаётся обычной.
 */

const engine = await loadEngineBundle(
  "export { D20_SIDES } from './src/engine/attackUtils.ts';",
);

const clientSystemSource = readFileSync('src/client/clientSystem.ts', 'utf8');

it('крит и провал — на двадцатиграннике', () => {
  assert.equal(engine.D20_SIDES, 20);
});

it('клиент системы объявляет крит на к20 через api.dice, без своих кнопок панели', () => {
  const diceCalls = clientSystemSource.match(/api\.dice\(\{[^}]*\}\)/gu) ?? [];

  assert.deepEqual(diceCalls, ['api.dice({ criticalSides: [D20_SIDES] })']);
});
