import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { loadEngineBundle } from './helpers/engineBundle.mjs';

/**
 * Вариант правил «диагонали при движении 5-10-5-10» (VTTG 1.0.95+): система
 * объявляет настройку мира и по ней отвечает ядру, каким правилом считать ход
 * фишки и линейку. Сам счёт — в ядре; здесь проверяется только ответ системы.
 */

const engine = await loadEngineBundle(`
  export * from './src/engine/index.ts';
  export {
    calculatePathDistanceInUnits,
    parseSystemSettingDefinitions,
    querySystemMovementDiagonalRule,
  } from '@vtt/shared';
`);

const system = new engine.Dnd5eVttSystem();

/** Диагональ из шести клеток: шесть шагов наискось от начала координат */
const SIX_DIAGONAL_CELLS = [0, 1, 2, 3, 4, 5, 6].map((index) => ({
  x: index * 100 + 50,
  y: index * 100 + 50,
}));

/** Квадратная сетка D&D: клетка 100 px — 5 футов */
const SQUARE_GRID = {
  type: 'fixed',
  cellSize: 100,
  color: '#000000',
  visible: true,
  shape: 'square',
  scale: 5,
  units: 'ft',
};

describe('настройка «диагонали при движении»', () => {
  it('объявлена флажком, выключена и открыта игрокам', () => {
    const definition = system
      .getSystemSettings()
      .find((entry) => entry.key === engine.DIAGONAL_MOVEMENT_SETTING_KEY);

    assert.equal(definition.type, 'boolean');
    assert.equal(definition.default, false);
    assert.equal(definition.playerReadable, true);
  });

  it('объявления проходят проверку ядра без потерь', () => {
    const declared = system.getSystemSettings();

    assert.deepEqual(engine.parseSystemSettingDefinitions(declared), declared);
  });

  it('список каждый раз новый — правка ответа не портит объявления', () => {
    const [first] = system.getSystemSettings();
    const declared = first.default;

    first.default = !declared;

    assert.equal(system.getSystemSettings()[0].default, declared);
  });
});

describe('правило диагоналей для движения', () => {
  it('настройка включена — чередование 5-10-5-10', () => {
    assert.equal(
      system.getMovementDiagonalRule({
        settings: { [engine.DIAGONAL_MOVEMENT_SETTING_KEY]: true },
      }),
      'alternating',
    );
  });

  it('настройка выключена, не пришла или не флажок — правило сцены', () => {
    const key = engine.DIAGONAL_MOVEMENT_SETTING_KEY;

    for (const settings of [{ [key]: false }, {}, { [key]: 'true' }]) {
      assert.equal(system.getMovementDiagonalRule({ settings }), undefined);
    }
  });

  it('ядро по ответу системы считает 6 клеток диагонали за 45 футов', () => {
    const enabled = engine.querySystemMovementDiagonalRule(system, {
      [engine.DIAGONAL_MOVEMENT_SETTING_KEY]: true,
    });

    const disabled = engine.querySystemMovementDiagonalRule(system, {});

    assert.equal(
      engine.calculatePathDistanceInUnits(
        SIX_DIAGONAL_CELLS,
        SQUARE_GRID,
        enabled,
      ),
      45,
    );

    assert.equal(
      engine.calculatePathDistanceInUnits(
        SIX_DIAGONAL_CELLS,
        SQUARE_GRID,
        disabled,
      ),
      30,
    );
  });
});
