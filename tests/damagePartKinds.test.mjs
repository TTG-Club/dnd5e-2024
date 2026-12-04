import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { engine } from './scenarios/_fixtures.mjs';

/**
 * Сводка видов урона набора частей — подпись строки листа у оружия и
 * заклинаний («Огонь и другие», «Лечение»).
 */
describe('collectDamagePartKinds', () => {
  it('собирает типы частей и инлайн-токенов без повторов, по порядку', () => {
    const kinds = engine.collectDamagePartKinds([
      { formula: '8d6', type: 'fire' },
      { formula: '1d6 + 1d4@dmg.cold', type: 'fire' },
    ]);

    assert.deepEqual(kinds.typeKeys, ['fire', 'cold']);
    assert.deepEqual(kinds.typeChoices, []);
    assert.equal(kinds.hasHealing, false);
  });

  it('тип на выбор идёт отдельно и один раз', () => {
    const kinds = engine.collectDamagePartKinds([
      { formula: '3d8@dmg.choice(acid,cold)' },
      { formula: '1d8@dmg.choice(acid,cold)' },
    ]);

    assert.deepEqual(kinds.typeKeys, []);
    assert.equal(kinds.typeChoices.length, 1);
  });

  it('лечащая часть отмечается признаком, а не типом', () => {
    const kinds = engine.collectDamagePartKinds([{ formula: '2d4@heal' }]);

    assert.deepEqual(kinds.typeKeys, []);
    assert.equal(kinds.hasHealing, true);
  });

  it('для отбора тип на выбор раскрывается в свои варианты', () => {
    assert.deepEqual(
      engine.listDamagePartTypeKeys([
        { formula: '1d6', type: 'fire' },
        { formula: '3d8@dmg.choice(acid,fire)' },
      ]),
      ['fire', 'acid'],
    );
  });

  it('без частей — пусто', () => {
    assert.deepEqual(engine.collectDamagePartKinds([]), {
      typeKeys: [],
      typeChoices: [],
      hasHealing: false,
    });
  });
});
