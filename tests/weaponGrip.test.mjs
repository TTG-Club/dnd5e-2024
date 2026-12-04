import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { loadEngineBundle } from './helpers/engineBundle.mjs';

const engine = await loadEngineBundle("export * from './src/engine/index.ts';");

/** Длинный меч: универсальное, к8 одной рукой и к10 двумя */
const LONGSWORD = {
  id: 'longsword',
  name: 'Длинный меч',
  type: 'weapon',
  rangeType: 'melee',
  weaponProperties: ['versatile'],
  damageParts: [{ formula: '1к8@dmg.slashing', versatileFormula: '1к10' }],
};

/** Копьё: универсальное и метательное */
const SPEAR = {
  ...LONGSWORD,
  id: 'spear',
  name: 'Копьё',
  weaponProperties: ['thrown', 'versatile'],
  range: { normal: 20, long: 60 },
  damageParts: [{ formula: '1к6@dmg.piercing', versatileFormula: '1к8' }],
};

/** Короткий меч: хвата на выбор нет */
const SHORTSWORD = {
  ...LONGSWORD,
  id: 'shortsword',
  name: 'Короткий меч',
  weaponProperties: ['finesse', 'light'],
  damageParts: [{ formula: '1к6@dmg.piercing' }],
};

describe('хват универсального оружия перед броском', () => {
  it('универсальное оружие спрашивает оба хвата', () => {
    assert.deepEqual(engine.listWeaponGrips(LONGSWORD), [
      'oneHanded',
      'twoHanded',
    ]);
  });

  it('обычное оружие хват не спрашивает', () => {
    assert.deepEqual(engine.listWeaponGrips(SHORTSWORD), []);
  });

  it('без формулы двуручного хвата спрашивать не о чем', () => {
    assert.deepEqual(
      engine.listWeaponGrips({
        ...LONGSWORD,
        damageParts: [{ formula: '1к8@dmg.slashing' }],
      }),
      [],
    );
  });

  it('брошенное копьё летит из одной руки, даже если хват сохранён двуручным', () => {
    const thrown = engine.withWeaponAttackKind(
      { ...SPEAR, twoHandedGrip: true },
      'ranged',
    );

    assert.deepEqual(engine.listWeaponGrips(thrown), ['oneHanded']);

    const [part] = engine.getWeaponDamageParts(
      engine.withWeaponGrip(thrown, 'oneHanded'),
    );

    assert.equal(part.formula, '1к6@dmg.piercing');
  });

  it('выбранный хват меняет кость урона, запись не трогает', () => {
    const twoHanded = engine.withWeaponGrip(LONGSWORD, 'twoHanded');

    assert.equal(engine.getWeaponDamageParts(twoHanded)[0].formula, '1к10');

    assert.equal(
      engine.getWeaponDamageParts(
        engine.withWeaponGrip(twoHanded, 'oneHanded'),
      )[0].formula,
      '1к8@dmg.slashing',
    );

    assert.equal(LONGSWORD.twoHandedGrip, undefined);
  });

  it('вопрос начинается с сохранённого хвата', () => {
    assert.equal(engine.getWeaponGrip(LONGSWORD), 'oneHanded');

    assert.equal(
      engine.getWeaponGrip({ ...LONGSWORD, twoHandedGrip: true }),
      'twoHanded',
    );
  });

  it('хват запоминается только у этого оружия', () => {
    const equipment = [LONGSWORD, SPEAR];
    const saved = engine.setWeaponGrip(equipment, 'longsword', 'twoHanded');

    assert.equal(saved[0].twoHandedGrip, true);
    assert.equal(saved[1], SPEAR);

    assert.equal(
      engine.setWeaponGrip(saved, 'longsword', 'twoHanded')[0],
      saved[0],
    );
  });
});
