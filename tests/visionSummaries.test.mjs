import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { loadClientModules } from './helpers/clientModules.mjs';
import { createActor, createEffect, engine } from './scenarios/_fixtures.mjs';

/**
 * Пояснения вкладки «Зрение» считаются по полям окна, ещё не сохранённым.
 */
const { useVisionSummaries } = await loadClientModules(
  "export * from './src/client/composables/useVisionSummaries.ts';",
  {
    './useResolvedStats': { listAmbientEffects: () => [] },
    './worldDistance': {
      useWorldDistance: () => ({ measure: { value: undefined } }),
    },
  },
);

/** Зрение фишки выключено */
const VISION_OFF = { enabled: false, range: 60, darkvision: 0, angle: 360 };

/**
 * Персонаж с эффектами.
 *
 * @param {object[]} activeEffects - эффекты
 * @returns {object} персонаж
 */
const heroWith = (activeEffects) => createActor({ activeEffects });

/** Эффект с тёмным зрением */
const DARKVISION_EFFECT = createEffect('Очки ночи', {
  changes: [
    { key: 'sense.darkvision', mode: 'upgrade', value: '60', priority: 20 },
  ],
});

/**
 * Итоги вкладки для персонажа.
 *
 * @param {object | null} hero - персонаж
 * @param {object} vision - поля зрения
 * @returns {object} итоги
 */
function summariesOf(hero, vision) {
  return useVisionSummaries(
    () => hero,
    { value: vision },
    { value: engine.NO_SENSES },
  ).value;
}

describe('пояснения вкладки «Зрение»', () => {
  it('эффект с тёмным зрением включает выключенное зрение', () => {
    const hero = heroWith([DARKVISION_EFFECT]);

    assert.equal(summariesOf(hero, VISION_OFF).enablesVision, true);

    assert.equal(
      summariesOf(hero, { ...VISION_OFF, enabled: true }).enablesVision,
      false,
      'зрение и так включено',
    );

    assert.equal(summariesOf(heroWith([]), VISION_OFF).enablesVision, false);
  });

  it('ослеплённому эффект зрения не включает', () => {
    const blinded = heroWith([
      DARKVISION_EFFECT,
      createEffect('Ослепление', { flags: ['vision.blinded'] }),
    ]);

    assert.equal(summariesOf(blinded, VISION_OFF).enablesVision, false);
  });

  it('сущности ещё нет — пояснений нет', () => {
    const { senses, enablesVision } = summariesOf(null, VISION_OFF);

    assert.equal(enablesVision, false);
    assert.ok(Object.values(senses).every((summary) => summary === undefined));
  });
});
