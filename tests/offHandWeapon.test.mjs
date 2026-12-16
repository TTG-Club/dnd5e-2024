import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { createActor, createEffect, engine } from './scenarios/_fixtures.mjs';

/**
 * Оружие во второй руке: дополнительная атака свойства «Лёгкое» не получает
 * положительный модификатор характеристики к урону, отрицательный остаётся.
 */

/** Короткий меч: лёгкое фехтовальное */
const SHORTSWORD = {
  id: 'shortsword',
  name: 'Короткий меч',
  type: 'weapon',
  quantity: 1,
  equipped: true,
  baseType: 'shortsword',
  rangeType: 'melee',
  weaponProperties: ['finesse', 'light'],
  damageParts: [{ formula: '1к6@dmg.piercing' }],
};

/** Кинжал — второе лёгкое оружие */
const DAGGER = { ...SHORTSWORD, id: 'dagger', name: 'Кинжал' };

/** Двуручный меч: во вторую руку не берётся */
const GREATSWORD = {
  ...SHORTSWORD,
  id: 'greatsword',
  name: 'Двуручный меч',
  weaponProperties: ['heavy', 'two-handed'],
};

/** Длинный меч: универсальное */
const LONGSWORD = {
  ...SHORTSWORD,
  id: 'longsword',
  name: 'Длинный меч',
  weaponProperties: ['versatile'],
  damageParts: [{ formula: '1к8@dmg.slashing', versatileFormula: '1к10' }],
};

/**
 * Персонаж с заданной Ловкостью и Силой 10.
 *
 * @param {number} dexterity - значение Ловкости
 * @param {object[]} [activeEffects] - эффекты персонажа
 * @returns {object} персонаж
 */
function duelist(dexterity, activeEffects = []) {
  const actor = createActor({ activeEffects });

  actor.system.abilities.strength = 10;
  actor.system.abilities.dexterity = dexterity;

  return actor;
}

describe('оружие во второй руке', () => {
  it('положительный модификатор в урон не идёт, строка остаётся с пометкой', () => {
    const actor = duelist(16);
    const stats = engine.resolveActorStats(actor);
    const offHand = { ...SHORTSWORD, offHand: true };

    assert.equal(
      engine.calculateWeaponDamageModifier(actor, SHORTSWORD, stats),
      3,
    );

    assert.equal(
      engine.calculateWeaponDamageModifier(actor, offHand, stats),
      0,
    );

    const [abilityPart] = engine.describeWeaponDamage(actor, offHand, stats);

    assert.equal(abilityPart.key, 'ability');
    assert.equal(abilityPart.value, 0);
    assert.equal(abilityPart.note, engine.WEAPON_OFF_HAND_NOTE);
  });

  it('атака второй рукой считается как обычно', () => {
    const actor = duelist(16);
    const stats = engine.resolveActorStats(actor);

    assert.equal(
      engine.calculateWeaponAttackModifier(
        actor,
        { ...SHORTSWORD, offHand: true },
        stats,
      ),
      engine.calculateWeaponAttackModifier(actor, SHORTSWORD, stats),
    );
  });

  it('отрицательный модификатор остаётся', () => {
    const actor = duelist(8);

    actor.system.abilities.strength = 8;

    const stats = engine.resolveActorStats(actor);
    const offHand = { ...SHORTSWORD, offHand: true };

    assert.equal(
      engine.calculateWeaponDamageModifier(actor, offHand, stats),
      -1,
    );

    assert.equal(
      engine.describeWeaponDamage(actor, offHand, stats)[0].note,
      undefined,
    );
  });

  it('прочие бонусы урона вторая рука не трогает', () => {
    const actor = duelist(16);
    const stats = engine.resolveActorStats(actor);

    assert.equal(
      engine.calculateWeaponDamageModifier(
        actor,
        { ...SHORTSWORD, offHand: true, isMagical: true, magicBonus: 1 },
        stats,
      ),
      1,
    );
  });

  it('флаг боевого стиля возвращает модификатор', () => {
    const actor = duelist(16, [
      createEffect('two-weapon-fighting', {
        flags: [engine.OFF_HAND_ABILITY_DAMAGE_FLAG],
      }),
    ]);

    const stats = engine.resolveActorStats(actor);

    assert.equal(
      engine.calculateWeaponDamageModifier(
        actor,
        { ...SHORTSWORD, offHand: true },
        stats,
      ),
      3,
    );
  });

  it('двуручное оружие и безоружный удар во вторую руку не берутся', () => {
    assert.equal(engine.canHoldInOffHand(SHORTSWORD), true);
    assert.equal(engine.canHoldInOffHand(LONGSWORD), true);
    assert.equal(engine.canHoldInOffHand(GREATSWORD), false);

    assert.equal(
      engine.canHoldInOffHand(engine.buildUnarmedStrikeWeapon()),
      false,
    );

    assert.equal(
      engine.isOffHandWeapon({ ...GREATSWORD, offHand: true }),
      false,
    );
  });

  it('вторая рука одна: отметка переходит к новому оружию и надевает его', () => {
    const equipment = [
      { ...SHORTSWORD, offHand: true },
      { ...DAGGER, equipped: false },
      GREATSWORD,
    ];

    const taken = engine.takeWeaponInOffHand(equipment, 'dagger');

    assert.equal(taken[0].offHand, false);
    assert.equal(taken[0].equipped, true, 'прежнее оружие — в основной руке');
    assert.equal(taken[1].offHand, true);
    assert.equal(taken[1].equipped, true);
    assert.equal(taken[2], GREATSWORD);

    const released = engine.releaseOffHandWeapon(taken, 'dagger', false);

    assert.equal(released[1].offHand, false);
    assert.equal(released[1].equipped, true);
  });

  it('снятое оружие во второй руке не держат, даже с отметкой', () => {
    const actor = duelist(16);
    const stats = engine.resolveActorStats(actor);
    const carried = { ...SHORTSWORD, offHand: true, equipped: false };

    assert.equal(engine.isOffHandWeapon(carried), false);

    assert.equal(
      engine.calculateWeaponDamageModifier(actor, carried, stats),
      3,
    );
  });

  it('двуручное оружие во вторую руку не берётся', () => {
    assert.deepEqual(engine.takeWeaponInOffHand([GREATSWORD], 'greatsword'), [
      GREATSWORD,
    ]);
  });

  it('из стопки во вторую руку уходит один предмет отдельной строкой', () => {
    const stack = { ...DAGGER, quantity: 2 };
    const taken = engine.takeWeaponInOffHand([stack, SHORTSWORD], 'dagger');

    assert.equal(taken.length, 3);
    assert.equal(taken[0].id, 'dagger');
    assert.equal(taken[0].quantity, 1);
    assert.equal(taken[0].offHand, undefined);
    assert.equal(taken[0].equipped, true, 'остаток стопки — в основной руке');
    assert.notEqual(taken[1].id, 'dagger');
    assert.equal(taken[1].quantity, 1);
    assert.equal(taken[1].offHand, true);
    assert.equal(taken[1].equipped, true);
    assert.equal(taken[2], SHORTSWORD);
    assert.equal(stack.quantity, 2, 'вход не тронут');
  });

  it('снятое из второй руки оружие возвращается в стопку', () => {
    const taken = engine.takeWeaponInOffHand(
      [{ ...DAGGER, quantity: 2 }],
      'dagger',
    );

    const unequipped = engine.releaseOffHandWeapon(taken, taken[1].id, true);

    assert.equal(unequipped.length, 1);
    assert.equal(unequipped[0].id, 'dagger');
    assert.equal(unequipped[0].quantity, 2);
    assert.equal(unequipped[0].equipped, true);

    const moved = engine.releaseOffHandWeapon(taken, taken[1].id, false);

    assert.equal(moved.length, 1);
    assert.equal(moved[0].quantity, 2);
  });

  it('в основную руку оружие к снятой стопке не уходит', () => {
    const taken = engine.takeWeaponInOffHand(
      [{ ...DAGGER, quantity: 2, equipped: false }],
      'dagger',
    );

    const moved = engine.releaseOffHandWeapon(taken, taken[1].id, false);

    assert.equal(moved.length, 2);
    assert.equal(moved[1].equipped, true);
    assert.equal(moved[1].offHand, false);

    assert.equal(
      engine.releaseOffHandWeapon(taken, taken[1].id, true).length,
      1,
      'снятое — складывается',
    );
  });

  it('разное оружие в стопку не складывается', () => {
    const equipment = [
      { ...DAGGER, id: 'magic', isMagical: true, magicBonus: 1 },
      { ...DAGGER, offHand: true },
    ];

    assert.equal(
      engine.releaseOffHandWeapon(equipment, 'dagger', true).length,
      2,
    );
  });

  it('смена оружия во второй руке возвращает прежнее в его стопку', () => {
    const taken = engine.takeWeaponInOffHand(
      [{ ...DAGGER, quantity: 2 }, SHORTSWORD],
      'dagger',
    );

    const swapped = engine.takeWeaponInOffHand(taken, 'shortsword');

    assert.equal(swapped.length, 2);
    assert.equal(swapped[0].quantity, 2);
    assert.equal(swapped[1].id, 'shortsword');
    assert.equal(swapped[1].offHand, true);
  });

  it('вторая рука и двуручный хват исключают друг друга', () => {
    const [offHand] = engine.takeWeaponInOffHand(
      [{ ...LONGSWORD, twoHandedGrip: true }],
      'longsword',
    );

    assert.equal(offHand.twoHandedGrip, false);

    const twoHanded = engine.withWeaponGrip(offHand, 'twoHanded');

    assert.equal(twoHanded.twoHandedGrip, true);
    assert.equal(twoHanded.offHand, false);
    assert.equal(engine.withWeaponGrip(offHand, 'oneHanded').offHand, true);
  });
});
