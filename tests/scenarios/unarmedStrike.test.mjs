import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, it } from 'vitest';

import { systemRoot } from '../helpers/engineBundle.mjs';
import { loadTargetEffectResolution } from '../helpers/targetEffectResolution.mjs';
import {
  CELL_SIZE,
  change,
  createActor,
  createCreature,
  createEffect,
  createRequestRoll,
  createToken,
  engine,
  GRID,
  MAX_ROLL,
  MIN_ROLL,
  PLAYER_ID,
  saveOutcome,
  withHp,
  withRandom,
} from './_fixtures.mjs';

/**
 * Безоружный удар (этап 3): «Боевые искусства», «Усиленные удары», стиль
 * «Безоружный бой» и «Драчун в таверне» — данными эффектов, без кода под
 * класс. Эффекты записаны так, как их сохраняет редактор эффектов системы.
 */

/** Ключ класса монаха */
const MONK = 'monk';

/**
 * «Боевые искусства» монаха — эффект класса: кость «Повысить до» по уровню,
 * лучшая из Силы и Ловкости (оба — без доспеха и щита) и удар бонусным
 * действием.
 *
 * @returns {object} эффект
 */
function martialArts() {
  return createEffect(engine.buildClassEffectId(MONK, 'martial-arts'), {
    name: 'Боевые искусства',
    origin: 'feature',
    changes: [
      change(engine.WEAPON_DAMAGE_DICE_KEY, engine.MARTIAL_ARTS_DICE_FORMULA, {
        mode: 'upgrade',
        condition: engine.MARTIAL_ARTS_WEAPON_CONDITION,
      }),
      change(
        engine.WEAPON_ATTACK_ABILITY_KEY,
        engine.STRENGTH_OR_DEXTERITY_VALUE,
        { mode: 'override', condition: engine.MARTIAL_ARTS_WEAPON_CONDITION },
      ),
    ],
    flags: [engine.UNARMED_BONUS_ACTION_FLAG],
  });
}

/**
 * «Драчун в таверне»: кость кулака не меньше к4.
 *
 * @returns {object} эффект
 */
function tavernBrawler() {
  return createEffect('tavern-brawler', {
    name: 'Драчун в таверне',
    origin: 'feature',
    changes: [
      change(engine.WEAPON_DAMAGE_DICE_KEY, engine.TAVERN_BRAWLER_DICE, {
        mode: 'upgrade',
        condition: engine.UNARMED_STRIKE_WEAPON_CONDITION,
      }),
    ],
  });
}

/**
 * Стиль «Безоружный бой»: кость к8 (к6 со щитом/оружием — вне объёма).
 *
 * @returns {object} эффект
 */
function unarmedFightingStyle() {
  return createEffect('unarmed-fighting', {
    name: 'Безоружный бой',
    origin: 'feature',
    changes: [
      change(engine.WEAPON_DAMAGE_DICE_KEY, '1к8', {
        mode: 'upgrade',
        condition: engine.UNARMED_STRIKE_WEAPON_CONDITION,
      }),
    ],
  });
}

/**
 * Монах.
 *
 * @param {object} options - уровень, характеристики, эффекты, снаряжение
 * @param {number} [options.level] - уровень монаха
 * @param {number} [options.strength] - Сила
 * @param {number} [options.dexterity] - Ловкость
 * @param {object[]} [options.effects] - эффекты
 * @param {object[]} [options.equipment] - снаряжение
 * @returns {object} персонаж
 */
function monk({
  level = 1,
  strength = 10,
  dexterity = 10,
  effects = [],
  equipment = [],
} = {}) {
  const actor = createActor({ activeEffects: effects, equipment });

  actor.system.abilities.strength = strength;
  actor.system.abilities.dexterity = dexterity;

  actor.system.classes = [
    {
      classKey: MONK,
      className: 'Монах',
      level,
      subclassKey: null,
      hitDie: 'd8',
      hitDiceUsed: 0,
      hitPointsGained: [],
      chosenSkills: [],
    },
  ];

  return actor;
}

/** Длинный меч — обычное оружие для сравнения */
const LONGSWORD = {
  id: 'longsword',
  name: 'Длинный меч',
  type: 'weapon',
  quantity: 1,
  baseType: 'longsword',
  rangeType: 'melee',
  weaponProperties: [],
  damageParts: [{ formula: '1к8@dmg.slashing' }],
};

/** Дубинка — для «Дубинки» */
const CLUB = {
  ...LONGSWORD,
  id: 'club',
  name: 'Дубинка',
  baseType: 'club',
  damageParts: [{ formula: '1к4@dmg.bludgeoning' }],
};

/** Надетый средний доспех */
const SCALE_MAIL = {
  id: 'scale',
  name: 'Чешуйчатый доспех',
  type: 'equipment',
  quantity: 1,
  equipped: true,
  equipmentCategory: 'medium',
  baseArmorAC: 14,
};

/**
 * Кость кулака сущности.
 *
 * @param {object} actor - сущность
 * @returns {string} формула урона без токенов
 */
function fistDice(actor) {
  return engine.formatWeaponDamageFormula(
    engine.buildEntityUnarmedStrike(actor),
    engine.resolveActorStats(actor),
  );
}

describe('безоружный удар: кость «Повысить до»', () => {
  it('[US01] Боевые искусства: к6/к8/к10/к12 на 1/5/11/17 уровнях', () => {
    const dice = [1, 5, 11, 17].map((level) =>
      fistDice(monk({ level, effects: [martialArts()] })),
    );

    assert.deepEqual(dice, ['1к6', '1к8', '1к10', '1к12']);
  });

  it('[US02] Из нескольких источников берётся большая по среднему', () => {
    assert.equal(
      fistDice(monk({ level: 5, effects: [martialArts(), tavernBrawler()] })),
      '1к8',
      'монах к8 + Драчун к4 → к8',
    );

    assert.equal(
      fistDice(monk({ level: 5, effects: [tavernBrawler(), martialArts()] })),
      '1к8',
      'порядок эффектов не важен',
    );

    assert.equal(
      fistDice(
        monk({ level: 1, effects: [martialArts(), unarmedFightingStyle()] }),
      ),
      '1к8',
      'монах к6 + стиль к8 → к8',
    );

    assert.equal(fistDice(monk({ effects: [tavernBrawler()] })), '1к4');
  });

  it('повышение не опускает свою кость оружия', () => {
    const smallDie = createEffect('small', {
      changes: [
        change(engine.WEAPON_DAMAGE_DICE_KEY, '1к4', { mode: 'upgrade' }),
      ],
    });

    const stats = engine.resolveActorStats(monk({ effects: [smallDie] }));

    assert.equal(engine.formatWeaponDamageFormula(LONGSWORD, stats), '1к8');
  });

  it('обычная замена — как раньше: последняя по приоритету', () => {
    const replace = createEffect('replace', {
      changes: [
        change(engine.WEAPON_DAMAGE_DICE_KEY, '1к4', {
          mode: 'override',
          condition: engine.UNARMED_STRIKE_WEAPON_CONDITION,
          priority: 30,
        }),
      ],
    });

    assert.equal(
      fistDice(monk({ level: 5, effects: [martialArts(), replace] })),
      '1к4',
    );
  });

  it('[US03] В доспехе замены Боевых искусств не действуют', () => {
    const armored = monk({
      level: 5,
      dexterity: 18,
      effects: [martialArts()],
      equipment: [SCALE_MAIL],
    });

    assert.equal(fistDice(armored), '1');

    assert.equal(
      engine.resolveWeaponAttackAbility(
        armored,
        engine.buildEntityUnarmedStrike(armored),
        engine.resolveActorStats(armored),
      ),
      'strength',
    );
  });

  it('условие броска в замене по-прежнему выбрасывает строку', () => {
    const rollGated = createEffect('roll', {
      changes: [
        change(engine.WEAPON_DAMAGE_DICE_KEY, '1к12', {
          mode: 'override',
          condition: `${engine.UNARMED_STRIKE_WEAPON_CONDITION} && roll.hasAdvantage === true`,
        }),
      ],
    });

    assert.equal(fistDice(monk({ effects: [rollGated] })), '1');
  });
});

describe('безоружный удар: лучшая из Силы и Ловкости', () => {
  it('[US04] Ловкость выше — бьёт Ловкостью, в атаку и в урон, с подписью', () => {
    const actor = monk({
      level: 1,
      strength: 10,
      dexterity: 16,
      effects: [martialArts()],
    });

    const stats = engine.resolveActorStats(actor);
    const fist = engine.buildEntityUnarmedStrike(actor);

    assert.equal(
      engine.resolveWeaponAttackAbility(actor, fist, stats),
      'dexterity',
    );

    assert.equal(
      engine.resolveWeaponDamageAbility(actor, fist, stats),
      'dexterity',
    );

    assert.equal(engine.calculateWeaponDamageModifier(actor, fist, stats), 3);

    const abilityPart = engine
      .describeWeaponAttack(actor, fist, stats)
      .find((part) => part.key === 'ability');

    assert.match(abilityPart.label, /Боевые искусства/u);
  });

  it('сила выше — остаётся Сила, без подписи замены', () => {
    const actor = monk({
      level: 1,
      strength: 16,
      dexterity: 12,
      effects: [martialArts()],
    });

    const stats = engine.resolveActorStats(actor);
    const fist = engine.buildEntityUnarmedStrike(actor);

    assert.equal(
      engine.resolveWeaponAttackAbility(actor, fist, stats),
      'strength',
    );

    const abilityPart = engine
      .describeWeaponAttack(actor, fist, stats)
      .find((part) => part.key === 'ability');

    assert.doesNotMatch(abilityPart.label, /Боевые искусства/u);
  });

  it('одно слово в режиме «Заменить» — замена, как у Дубинки', () => {
    const wisdom = createEffect('wis', {
      changes: [
        change(engine.WEAPON_ATTACK_ABILITY_KEY, 'wisdom', {
          mode: 'override',
          condition: engine.UNARMED_STRIKE_WEAPON_CONDITION,
        }),
      ],
    });

    const actor = monk({ strength: 18, effects: [wisdom] });

    assert.equal(
      engine.resolveWeaponAttackAbility(
        actor,
        engine.buildEntityUnarmedStrike(actor),
        engine.resolveActorStats(actor),
      ),
      'wisdom',
    );
  });
});

describe('безоружный удар: тип урона на выбор', () => {
  it('[US05] Усиленные удары кладут в формулу выбор: силовой или свой', () => {
    const empowered = createEffect('empowered', {
      name: 'Усиленные удары',
      changes: [
        change(
          engine.WEAPON_DAMAGE_TYPE_KEY,
          engine.EMPOWERED_STRIKES_DAMAGE_TYPES,
          {
            mode: 'override',
            condition: engine.UNARMED_STRIKE_WEAPON_CONDITION,
          },
        ),
      ],
    });

    const actor = monk({ level: 6, effects: [martialArts(), empowered] });
    const stats = engine.resolveActorStats(actor);

    const parts = engine.getWeaponDamageParts(
      engine.buildEntityUnarmedStrike(actor),
      stats,
    );

    assert.equal(parts[0].formula, '1к8@dmg.choice(force,bludgeoning)');

    assert.deepEqual(
      engine.listSourceDamageTypeChoices({ damageParts: parts }),
      [{ mode: 'choose', options: ['force', 'bludgeoning'] }],
    );

    // Меч эта строка не трогает
    assert.equal(
      engine.getWeaponDamageParts(LONGSWORD, stats)[0].formula,
      '1к8@dmg.slashing',
    );
  });

  it('окно броска спрашивает по частям урона с заменами', () => {
    const roll = readFileSync(
      join(systemRoot, 'src/client/composables/weaponAttackRoll.ts'),
      'utf8',
    );

    assert.match(
      roll,
      /damageParts: getWeaponDamageParts\(weapon, resolvedStats\)/u,
    );
  });
});

describe('безоружный удар: условие «безоружная атака»', () => {
  /**
   * +2 к рукопашным атакам с условием.
   *
   * @param {string} condition - условие строки
   * @returns {object} эффект
   */
  const meleeBonus = (condition) =>
    createEffect('bonus', {
      changes: [change('attack.melee', '2', { condition })],
    });

  /**
   * Условный бонус атаки этим оружием.
   *
   * @param {object} effect - эффект
   * @param {object} weapon - оружие
   * @returns {number} бонус
   */
  const bonusFor = (effect, weapon) =>
    engine.evaluateConditionalBonuses([effect], 'attack.melee', {
      hasAdvantage: false,
      hasDisadvantage: false,
      ...engine.buildWeaponRollContext(weapon),
    });

  const fist = engine.buildUnarmedStrikeWeapon();

  it('[US06] «Безоружная» — кулаку, не мечу', () => {
    const effect = meleeBonus(engine.UNARMED_ATTACK_CONDITION);

    assert.equal(bonusFor(effect, fist), 2);
    assert.equal(bonusFor(effect, LONGSWORD), 0);
  });

  it('«не безоружная» — мечу, не кулаку', () => {
    const effect = meleeBonus(engine.NOT_UNARMED_ATTACK_CONDITION);

    assert.equal(bonusFor(effect, fist), 0);
    assert.equal(bonusFor(effect, LONGSWORD), 2);
  });

  it('на листе такой бонус не считается — только в броске', () => {
    const actor = monk({
      effects: [meleeBonus(engine.UNARMED_ATTACK_CONDITION)],
    });

    assert.equal(engine.resolveActorStats(actor).attackBonuses.melee, 0);
  });
});

describe('безоружный удар бонусным действием', () => {
  /**
   * Сущность с отметкой трат хода.
   *
   * @param {object} entity - сущность
   * @param {string} cost - трата
   * @returns {object} сущность с новыми счётчиками
   */
  const spend = (entity, cost) =>
    engine.withTriggerUsage(
      entity,
      engine.recordActionSpend(entity, cost, { attack: true }),
    );

  it('[US07] Бонусное свободно — спросить, и после атаки действием тоже', () => {
    const actor = monk({ effects: [martialArts()] });
    const options = { unarmed: true };

    const fresh = engine.planWeaponAttack(actor, true, [], options);

    assert.equal(fresh.askActionOrBonus, true);
    assert.equal(fresh.cost, 'action');

    // Трата действия в счётчики хода не пишется: атак внутри действия
    // система не считает, и после первого удара план тот же
    assert.equal(
      engine.recordActionSpend(actor, 'action', { attack: true }),
      undefined,
    );

    const second = engine.planWeaponAttack(actor, true, [], options);

    assert.equal(second.cost, 'action');
    assert.equal(second.blocked, null);

    assert.equal(
      second.askActionOrBonus,
      true,
      'удар «Дополнительной атаки» от бонусного отличает сам бьющий',
    );

    const afterBonus = spend(actor, 'bonus');
    const third = engine.planWeaponAttack(afterBonus, true, [], options);

    assert.equal(third.cost, 'action', 'бонусное потрачено — как обычно');
    assert.equal(third.askActionOrBonus, undefined);
  });

  it('без флага, мечом и вне хода — как раньше', () => {
    const plain = monk();

    assert.deepEqual(
      engine.planWeaponAttack(plain, true, [], { unarmed: true }),
      engine.planWeaponAttack(plain, true),
    );

    const flagged = monk({ effects: [martialArts()] });

    assert.equal(
      engine.planWeaponAttack(flagged, true, [], { unarmed: false })
        .askActionOrBonus,
      undefined,
    );

    assert.equal(
      engine.planWeaponAttack(flagged, false, [], { unarmed: true }).cost,
      'reaction',
    );
  });

  it('полка и лист идут одним путём с признаком удара', () => {
    const roll = readFileSync(
      join(systemRoot, 'src/client/composables/weaponAttackRoll.ts'),
      'utf8',
    );

    assert.match(roll, /\{ unarmed: isUnarmedStrikeWeapon\(sourceWeapon\) \}/u);
  });
});

describe('безоружный удар: разбор бонусов эффектов по источникам', () => {
  it('[US08] Слагаемое на эффект, сумма прежняя', () => {
    const gloves = createEffect('gloves', {
      name: 'Перчатки',
      changes: [change('attack.melee', '1'), change('damage.melee', '2')],
    });

    const bless = createEffect('blessing', {
      name: 'Знак',
      changes: [change('attack.melee', '2')],
    });

    const actor = monk({ effects: [gloves, bless] });
    const stats = engine.resolveActorStats(actor);
    const fist = engine.buildEntityUnarmedStrike(actor);
    const attack = engine.describeWeaponAttack(actor, fist, stats);

    const effectParts = attack
      .filter((part) => part.key.startsWith(engine.WEAPON_EFFECTS_PART_KEY))
      .map((part) => [part.label, part.value]);

    assert.deepEqual(effectParts, [
      ['Перчатки', 1],
      ['Знак', 2],
    ]);

    assert.equal(
      engine.sumWeaponModifierParts(attack),
      engine.calculateWeaponAttackModifier(actor, fist, stats),
    );

    assert.equal(stats.attackBonuses.melee, 3);

    const damageEffects = engine
      .describeWeaponDamage(actor, fist, stats)
      .filter((part) => part.key.startsWith(engine.WEAPON_EFFECTS_PART_KEY));

    assert.deepEqual(
      damageEffects.map((part) => [part.label, part.value]),
      [['Перчатки', 2]],
    );
  });

  it('статы без разбивки — одна строка «Эффекты»', () => {
    const actor = monk();

    const stats = {
      ...engine.resolveActorStats(actor),
      attackBonuses: { melee: 4, ranged: 0, spell: 0 },
      effectBonusSources: undefined,
    };

    const parts = engine
      .describeWeaponAttack(actor, LONGSWORD, stats)
      .filter((part) => part.key.startsWith(engine.WEAPON_EFFECTS_PART_KEY));

    assert.deepEqual(
      parts.map((part) => [part.key, part.value]),
      [[engine.WEAPON_EFFECTS_PART_KEY, 4]],
    );
  });
});

describe('безоружный удар: обычное оружие и Дубинка — как раньше', () => {
  it('[US09] Меч и Дубинка не меняются от эффектов монаха', () => {
    const shillelagh = createEffect('shillelagh', {
      name: 'Дубинка',
      changes: [
        change(engine.WEAPON_DAMAGE_DICE_KEY, '1к8', {
          mode: 'override',
          condition: engine.SHILLELAGH_WEAPON_CONDITION,
        }),
        change(engine.WEAPON_ATTACK_ABILITY_KEY, 'wisdom', {
          mode: 'override',
          condition: engine.SHILLELAGH_WEAPON_CONDITION,
        }),
        change(engine.WEAPON_DAMAGE_TYPE_KEY, 'force', {
          mode: 'override',
          condition: engine.SHILLELAGH_WEAPON_CONDITION,
        }),
      ],
    });

    const actor = monk({
      level: 5,
      strength: 14,
      dexterity: 18,
      effects: [martialArts(), shillelagh],
    });

    const stats = engine.resolveActorStats(actor);

    assert.equal(engine.formatWeaponDamageFormula(LONGSWORD, stats), '1к8');

    assert.equal(
      engine.resolveWeaponAttackAbility(actor, LONGSWORD, stats),
      'strength',
    );

    assert.equal(
      engine.getWeaponDamageParts(CLUB, stats)[0].formula,
      '1к8@dmg.force',
    );

    assert.equal(
      engine.resolveWeaponAttackAbility(actor, CLUB, stats),
      'wisdom',
    );
  });
});

describe('безоружный удар: редактор эффектов системы', () => {
  it('значения-списки выбираются пунктами и переживают открытие-сохранение', () => {
    for (const [key, value] of [
      [engine.WEAPON_ATTACK_ABILITY_KEY, engine.STRENGTH_OR_DEXTERITY_VALUE],
      [engine.WEAPON_DAMAGE_TYPE_KEY, engine.EMPOWERED_STRIKES_DAMAGE_TYPES],
      [engine.WEAPON_ATTACK_ABILITY_KEY, 'wisdom'],
    ]) {
      assert.equal(engine.isMultiOptionValueKey(key), true);

      // Поле значения показывает список, сохраняет его же
      const shown = engine.splitWeaponOverrideList(value);

      assert.equal(engine.joinWeaponOverrideList(shown), value);

      const options = engine
        .getChangeValueOptions(key)
        .map((option) => option.value);

      assert.ok(shown.every((entry) => options.includes(entry)));
      assert.equal(engine.validateChangeOptionValue(key, value), undefined);
    }

    assert.equal(
      engine.describeChangeOptionValue(
        engine.WEAPON_ATTACK_ABILITY_KEY,
        engine.STRENGTH_OR_DEXTERITY_VALUE,
      ),
      'лучшая из: Сила, Ловкость',
    );

    assert.match(
      engine.describeChangeOptionValue(
        engine.WEAPON_DAMAGE_TYPE_KEY,
        engine.EMPOWERED_STRIKES_DAMAGE_TYPES,
      ),
      /^на выбор: .+, Свой тип оружия$/u,
    );

    assert.equal(
      engine.validateChangeOptionValue(
        engine.WEAPON_ATTACK_ABILITY_KEY,
        'strength, luck',
      ),
      'Выберите значение из списка',
    );
  });

  it('эффект «Боевых искусств» проходит схему без потерь', () => {
    const effect = martialArts();
    const parsed = engine.ActiveEffectSchema.parse(structuredClone(effect));

    assert.deepEqual(
      parsed.changes.map(({ key, mode, value, condition }) => ({
        key,
        mode,
        value,
        condition,
      })),
      effect.changes.map(({ key, mode, value, condition }) => ({
        key,
        mode,
        value,
        condition,
      })),
    );

    assert.deepEqual(parsed.flags, [engine.UNARMED_BONUS_ACTION_FLAG]);
  });

  it('условия в библиотеке и читаются по-русски', () => {
    const library = new Map(
      engine.EFFECT_CONDITION_SUGGESTIONS.map((entry) => [
        entry.value,
        entry.label,
      ]),
    );

    for (const condition of [
      engine.UNARMED_ATTACK_CONDITION,
      engine.NOT_UNARMED_ATTACK_CONDITION,
      engine.UNARMED_STRIKE_WEAPON_CONDITION,
      engine.MARTIAL_ARTS_WEAPON_CONDITION,
    ]) {
      assert.ok(library.has(condition), condition);
    }

    assert.equal(
      engine.describeEffectChangeCondition(
        engine.MARTIAL_ARTS_WEAPON_CONDITION,
      ),
      'Оружие: безоружный удар и Носитель: без доспеха и Носитель: без щита',
    );

    assert.equal(
      engine.describeEffectChangeCondition(engine.UNARMED_ATTACK_CONDITION),
      'Атака: безоружный удар',
    );
  });

  it('флаг — в меню флагов с подписью, пресеты — в меню модификаторов', () => {
    const flagLabels = engine.EFFECT_FLAG_LIBRARY.map((entry) => entry.value);

    assert.ok(flagLabels.includes(engine.UNARMED_BONUS_ACTION_FLAG));

    assert.match(
      engine.EFFECT_FLAG_LABELS[engine.UNARMED_BONUS_ACTION_FLAG],
      /бонусным действием/u,
    );

    const presets = engine.EFFECT_MODIFIER_MENU.flatMap((group) =>
      group.items.flatMap((item) => item.options ?? [item]),
    );

    const dicePreset = presets.find(
      (preset) => preset.value === engine.MARTIAL_ARTS_DICE_FORMULA,
    );

    assert.equal(dicePreset?.mode, 'upgrade');
    assert.equal(dicePreset?.condition, engine.MARTIAL_ARTS_WEAPON_CONDITION);

    assert.ok(
      presets.some(
        (preset) => preset.value === engine.STRENGTH_OR_DEXTERITY_VALUE,
      ),
    );
  });

  it('поле значения — множественный выбор', () => {
    const rows = readFileSync(
      join(systemRoot, 'src/client/ui/effect/form/EffectChangeRows.vue'),
      'utf8',
    );

    assert.match(rows, /multiple/u);
    assert.match(rows, /updateMultiValue\(row\.index, \$event\)/u);
  });
});

/** Сл захвата и толчка сущности её безоружным ударом */
function maneuverDc(actor) {
  return engine.resolveUnarmedManeuverDc(
    actor,
    engine.buildEntityUnarmedStrike(actor),
    engine.resolveActorStats(actor),
  );
}

describe('захват и толчок: Сл приёма', () => {
  it('[US10] Сл 8 + Сила + бонус мастерства; бонусы атаки в неё не входят', () => {
    const plain = monk({ strength: 16, dexterity: 10 });

    assert.equal(maneuverDc(plain), 13);

    const gloves = createEffect('gloves', {
      name: 'Перчатки',
      changes: [
        change('attack.melee', '2', {
          condition: engine.UNARMED_ATTACK_CONDITION,
        }),
        change('attack.melee', '1'),
      ],
    });

    assert.equal(
      maneuverDc(monk({ strength: 16, effects: [gloves] })),
      13,
      'бонусы атаки и свои бонусы удара Сл не меняют',
    );
  });

  it('[US11] Монах: Сл от Ловкости «Боевых искусств», в доспехе — от Силы', () => {
    const agile = monk({
      level: 5,
      strength: 10,
      dexterity: 16,
      effects: [martialArts()],
    });

    // 8 + 3 (Ловкость) + 3 (мастерство 5-го уровня)
    assert.equal(maneuverDc(agile), 14);

    const armored = monk({
      level: 5,
      strength: 10,
      dexterity: 16,
      effects: [martialArts()],
      equipment: [SCALE_MAIL],
    });

    assert.equal(maneuverDc(armored), 11, 'в доспехе замены нет — Сила');
  });
});

describe('захват и толчок: эффект на цель', () => {
  const CASTER_ID = 'actor_hero';
  const DC = 13;

  /**
   * Разбор эффектов цели с проставлением источника, как при наложении.
   *
   * @returns {Promise<Function>} collectTargetEffects
   */
  async function loadCollect() {
    const { collectTargetEffects } = await loadTargetEffectResolution(engine, {
      stampEffectOnApply: (effect, stamp) => ({
        ...effect,
        sourceActorId: stamp.sourceId,
      }),
    });

    return collectTargetEffects;
  }

  /**
   * Приём против цели с исходом спасброска эффекта.
   *
   * @param {object} effect - эффект приёма
   * @param {boolean} passed - прошла ли цель спасбросок
   * @returns {Promise<object[]>} эффекты, легшие на цель
   */
  async function landManeuver(effect, passed) {
    const collectTargetEffects = await loadCollect();

    const spell = engine.buildPseudoSpell({
      id: 'unarmed-strike-maneuver',
      name: effect.name,
      rollSource: 'weapon',
      deliveryType: 'melee',
      activeEffects: [effect],
    });

    const { effects } = collectTargetEffects(
      {
        spell,
        entity: createCreature(),
        spellSaveDC: DC,
        casterId: CASTER_ID,
      },
      undefined,
      new Map([
        [effect.id, saveOutcome(passed, { ability: 'strength', dc: DC })],
      ]),
    );

    return effects;
  }

  it('[US12] Захват: Сила или Ловкость цели, провал — «Схвачен» с источником и Сл выхода', async () => {
    const grapple = engine.buildUnarmedManeuverEffect('grapple');

    assert.equal(grapple.applySave.ability, 'strength');
    assert.deepEqual(grapple.applySave.altAbilities, ['dexterity']);
    assert.equal(grapple.applySave.dc, 0, 'Сл источника — приёма');

    // Цель бросает лучшей из двух
    const nimble = createCreature();

    nimble.system.abilities.strength = 8;
    nimble.system.abilities.dexterity = 16;

    assert.equal(
      engine.pickSaveAbility(nimble, grapple.applySave),
      'dexterity',
    );

    const [held] = await landManeuver(grapple, false);

    assert.equal(held.conditionKey, 'grappled');
    assert.equal(held.sourceActorId, CASTER_ID, 'держит бьющий');

    assert.deepEqual(
      engine.listEscapeChecks(held.escape).map((check) => check.dc),
      [DC, DC],
      'вырваться — Атлетикой или Акробатикой против Сл захвата',
    );

    assert.equal(
      (await landManeuver(grapple, true)).length,
      0,
      'успех — ничего',
    );
  });

  it('[US13] Толчок: «Ничком» или на 5 футов — на выбор бьющего', async () => {
    const prone = engine.buildUnarmedManeuverEffect('shove', 'prone');
    const [fallen] = await landManeuver(prone, false);

    assert.equal(fallen.conditionKey, 'prone');
    assert.equal((await landManeuver(prone, true)).length, 0);

    const push = engine.buildUnarmedManeuverEffect('shove', 'push');
    const [pushed] = await landManeuver(push, false);

    assert.equal(pushed.conditionKey, undefined);
    assert.equal(pushed.triggers[0].event, 'applied');

    // «При наложении» на сервере: толчок от бьющего на клетку и снятие
    const victim = createCreature({ id: 'creature_wolf' });
    const moves = [];

    const result = engine.applyTriggerEffectActions(
      victim,
      {
        effect: { ...pushed, sourceActorId: CASTER_ID },
        trigger: pushed.triggers[0],
        ambient: false,
        instance: true,
        scope: pushed.id,
      },
      false,
      {
        surroundings: {
          token: createToken(victim.id, 1, 0),
          gridSettings: GRID,
          neighbors: [
            {
              token: createToken(CASTER_ID, 0, 0),
              entity: createActor({ id: CASTER_ID }),
            },
          ],
        },
        moveToken: (tokenId, position) => moves.push({ tokenId, position }),
      },
    );

    assert.equal(moves.length, 1);
    assert.equal(moves[0].position.x, 2 * CELL_SIZE, 'на одну клетку дальше');
    assert.equal(result.removes, true, 'на цели после толчка ничего не висит');
  });
});

describe('захват и толчок: размер цели', () => {
  /**
   * Сущность заданного размера.
   *
   * @param {Function} factory - createActor или createCreature
   * @param {string | undefined} size - размер; нет — поле убрано
   * @returns {object} сущность
   */
  const sized = (factory, size) => {
    const entity = factory();

    if (size === undefined) {
      delete entity.system.size;
    } else {
      entity.system.size = size;
    }

    return entity;
  };

  it('[US14] Цель крупнее более чем на размер — отказ с причиной; размера нет — не блокирует', () => {
    const hero = sized(createActor, 'medium');

    assert.equal(
      engine.findUnarmedManeuverSizeRefusal(
        'grapple',
        hero,
        sized(createCreature, 'large'),
      ),
      undefined,
      'на один размер крупнее — можно',
    );

    assert.match(
      engine.findUnarmedManeuverSizeRefusal(
        'shove',
        hero,
        sized(createCreature, 'huge'),
      ),
      /Толчок: цель слишком велика \(огромный\)/u,
    );

    assert.equal(
      engine.findUnarmedManeuverSizeRefusal(
        'grapple',
        hero,
        sized(createCreature, undefined),
      ),
      undefined,
      'размер не записан — проверки нет',
    );
  });
});

describe('захват и толчок: выбор в окне удара', () => {
  it('[US15] «Урон / Захват / Толчок» — переключателем окна, цена хода та же', () => {
    const choice = readFileSync(
      join(systemRoot, 'src/client/composables/attackKindChoice.ts'),
      'utf8',
    );

    const roll = readFileSync(
      join(systemRoot, 'src/client/composables/weaponAttackRoll.ts'),
      'utf8',
    );

    assert.match(choice, /UNARMED_STRIKE_MODES\.map/u);
    assert.match(roll, /\{ maneuvers: true \}/u);

    assert.match(
      roll,
      /openUnarmedManeuverWindow\(weapon, attacker, port, \{/u,
    );

    // Приём тратит ход тем же расходом, что и удар, и ложится разбором удара
    assert.match(roll, /attackChoice,\s+commit,/u);

    assert.match(
      roll,
      /applyWeaponAttackParts\(attacker\.id, spell, \[\], dc\)/u,
    );

    assert.deepEqual(
      [...engine.UNARMED_STRIKE_MODES],
      ['damage', 'grapple', 'shove'],
    );

    assert.equal(engine.DEFAULT_UNARMED_STRIKE_MODE, 'damage');
  });
});

/** Ответ владельца: выбранный вариант вопроса */
const ANSWER_YES = {
  status: 'answered',
  result: { optionId: 'yes' },
  respondedByUserId: PLAYER_ID,
};

/** Вид атаки безоружного удара, как его шлёт окно броска */
const UNARMED_KINDS = ['melee', 'unarmed'];

/** Вид атаки рукопашным оружием */
const MELEE_WEAPON_KINDS = ['melee', 'weapon'];

/**
 * Счётчик очков сосредоточенности монаха.
 *
 * @param {number} current - сколько осталось
 * @returns {object} счётчик листа
 */
function focusCounter(current) {
  return { counterKey: 'focus', classKey: MONK, current, max: current };
}

/**
 * «Рука вреда» (Путь милосердия): раз в ход при попадании безоружным ударом —
 * 1 очко, некротический урон кость Боевых искусств + Мудрость.
 *
 * @returns {object} эффект
 */
function handOfHarm() {
  return createEffect(engine.buildClassEffectId(MONK, 'hand-of-harm'), {
    name: 'Рука вреда',
    origin: 'feature',
    triggers: [
      {
        id: 'trigger_hand_of_harm',
        event: 'attackRoll',
        role: 'attacker',
        recipient: 'other',
        condition: 'attack.landed === true && attack.kind === "unarmed"',
        limit: { max: 1, per: 'turn' },
        pay: [{ kind: 'counter', counter: 'focus' }],
        actions: [
          {
            type: 'damage',
            parts: [
              {
                formula: `${engine.MARTIAL_ARTS_DICE_FORMULA} + @mod.wis`,
                type: 'necrotic',
              },
            ],
          },
        ],
      },
    ],
  });
}

/**
 * «Оглушающий удар» (2024): раз в ход при попадании оружием монаха или
 * безоружным ударом — 1 очко, спасбросок Телосложения со Сл 8 + Мудрость + БМ,
 * провал — «Ошеломлён» до начала следующего хода монаха.
 *
 * @returns {object} эффект
 */
function stunningStrike() {
  return createEffect(engine.buildClassEffectId(MONK, 'stunning-strike'), {
    name: 'Оглушающий удар',
    origin: 'feature',
    triggers: [
      {
        id: 'trigger_stunning_strike',
        event: 'attackRoll',
        role: 'attacker',
        recipient: 'other',
        condition: 'attack.landed === true && attack.kind === "melee"',
        limit: { max: 1, per: 'turn' },
        pay: [{ kind: 'counter', counter: 'focus' }],
        save: {
          ability: 'constitution',
          dc: 0,
          dcFormula: '8 + @prof + @mod.wis',
        },
        actions: [
          {
            type: 'applyCondition',
            conditionKey: 'stunned',
            duration: { type: 'turn', value: 1 },
            on: 'failed',
          },
        ],
      },
    ],
  });
}

/**
 * Монах 5-го уровня с Мудростью 16 и тремя очками.
 *
 * @param {object[]} effects - эффекты
 * @returns {object} монах
 */
function focusedMonk(effects) {
  const actor = monk({ level: 5, dexterity: 16, effects });

  actor.system.abilities.wisdom = 16;
  actor.system.classCounters = [focusCounter(3)];

  return actor;
}

describe('вид атаки в событиях на сервере', () => {
  it('[US16] Событие броска несёт вид атаки, характеристику и удар из запаса; мусор отвергается', () => {
    const event = engine.buildAttackRollEvent(
      'actor_monk',
      ['creature_wolf'],
      'normal',
      true,
      false,
      false,
      { kinds: UNARMED_KINDS, ability: 'dexterity', flurry: true },
    );

    const parsed = engine.parseSystemClientEvent(
      JSON.parse(JSON.stringify(event)),
    );

    assert.deepEqual([...parsed.kinds], UNARMED_KINDS);
    assert.equal(parsed.ability, 'dexterity');
    assert.equal(parsed.flurry, true);

    // Старый клиент полей не шлёт — событие то же, что раньше
    const old = engine.buildAttackRollEvent('actor_monk', [], 'normal', true);

    assert.equal('kinds' in old, false);
    assert.equal('ability' in old, false);

    assert.equal(
      engine.parseSystemClientEvent({ ...event, kinds: ['kick'] }),
      null,
      'незнакомый вид не проходит',
    );

    assert.equal(
      engine.parseSystemClientEvent({ ...event, ability: 'luck' }),
      null,
      'незнакомая характеристика не проходит',
    );
  });

  it('[US17] «Рука вреда»: только при попадании безоружным ударом; очко, урон кость Боевых искусств + Мудрость', async () => {
    const wolf = withHp(createCreature, 60);

    /**
     * Попадание монаха с видом атаки.
     *
     * @param {object} actor - монах
     * @param {string[] | undefined} kinds - вид атаки события
     * @returns {object} итог и запросы
     */
    const hit = (actor, kinds) => {
      const asked = createRequestRoll();

      const result = engine.settleAttackRollTriggers(actor, 'attacker', {
        other: wolf,
        roll: {},
        landed: true,
        inCombat: true,
        requestRoll: asked.requestRoll,
        ...(kinds ? { kinds } : {}),
      });

      return { result, asked };
    };

    // Раньше сервер считал виды пустыми — срабатывание молчало всегда
    assert.equal(
      hit(focusedMonk([handOfHarm()]), undefined).asked.requests.length,
      0,
    );

    assert.equal(
      hit(focusedMonk([handOfHarm()]), MELEE_WEAPON_KINDS).asked.requests
        .length,
      0,
      'мечом — нет',
    );

    const healer = focusedMonk([handOfHarm()]);
    const { result, asked } = hit(healer, UNARMED_KINDS);

    assert.equal(asked.requests[0].payload.question, 'Заплатить цену?');

    asked.answer(ANSWER_YES);

    const outcome = (await result.deferred[0].resolution)(healer);

    assert.equal(healer.system.classCounters[0].current, 2, 'очко потрачено');

    const dealt = await outcome.deferred[0].resolution;

    withRandom([MAX_ROLL], () => dealt(wolf));

    // к8 (5-й уровень) максимумом + Мудрость 3
    assert.equal(engine.resolveEntityCurrentHp(wolf), 60 - 11);
  });

  it('[US18] «Оглушающий удар»: рукопашным оружием или безоружным, раз в ход за очко', () => {
    const effect = stunningStrike();
    const wolf = withHp(createCreature, 60);

    for (const [kinds, fires] of [
      [UNARMED_KINDS, true],
      [MELEE_WEAPON_KINDS, true],
      [['ranged', 'weapon'], false],
      [undefined, false],
    ]) {
      const asked = createRequestRoll();

      engine.settleAttackRollTriggers(focusedMonk([effect]), 'attacker', {
        other: wolf,
        roll: {},
        landed: true,
        inCombat: true,
        requestRoll: asked.requestRoll,
        ...(kinds ? { kinds } : {}),
      });

      assert.equal(asked.requests.length > 0, fires, String(kinds));
    }

    // Сл формулой — числами монаха: 8 + БМ 3 + Мудрость 3
    const [bound] = engine.bindOwnEffectFormulas(
      [effect],
      focusedMonk([effect]),
    );

    assert.equal(bound.triggers[0].save.dc, 14);
  });

  it('[US19] Божественная кара: при попадании рукопашным оружием или безоружным — ячейка, урон по её кругу', () => {
    const smite = createEffect('divine-smite', {
      name: 'Божественная кара',
      triggers: [
        {
          id: 'trigger_smite',
          event: 'attackRoll',
          role: 'attacker',
          recipient: 'other',
          cost: 'bonus',
          condition: 'attack.landed === true && attack.kind === "melee"',
          pay: [{ kind: 'spellSlot' }],
          actions: [
            {
              type: 'damage',
              parts: [{ formula: '(1 + @paid.slotLevel)к8', type: 'radiant' }],
            },
          ],
        },
      ],
    });

    const paladin = createActor({ activeEffects: [smite] });

    // Паладин 5-го уровня: ячейки 1-го и 2-го круга
    paladin.system.classes = [
      { classKey: 'paladin', level: 5, hitDie: 10, casterType: 'half' },
    ];

    const wolf = withHp(createCreature, 60);

    for (const [kinds, fires] of [
      [UNARMED_KINDS, true],
      [MELEE_WEAPON_KINDS, true],
      [['ranged', 'weapon'], false],
    ]) {
      const asked = createRequestRoll();

      engine.settleAttackRollTriggers(paladin, 'attacker', {
        other: wolf,
        roll: {},
        landed: true,
        inCombat: true,
        requestRoll: asked.requestRoll,
        kinds,
      });

      assert.equal(asked.requests.length > 0, fires, String(kinds));
    }
  });

  it('[US20] Условие «атака считается характеристикой» получает данные от удара', () => {
    const dexterityOnly = createEffect('dex', {
      triggers: [
        {
          id: 'trigger_dex',
          event: 'attackRoll',
          role: 'attacker',
          recipient: 'other',
          condition: 'attack.ability === "dexterity"',
          actions: [
            { type: 'damage', parts: [{ formula: '3', type: 'force' }] },
          ],
        },
      ],
    });

    /**
     * Урон срабатывания по цели при атаке этой характеристикой.
     *
     * @param {string | undefined} ability - характеристика атаки
     * @returns {number} хиты цели после
     */
    const strike = (ability) => {
      const wolf = withHp(createCreature, 20);

      engine.settleAttackRollTriggers(
        createActor({ activeEffects: [dexterityOnly] }),
        'attacker',
        {
          other: wolf,
          roll: {},
          landed: true,
          inCombat: true,
          kinds: UNARMED_KINDS,
          ...(ability ? { ability } : {}),
        },
      );

      return engine.resolveEntityCurrentHp(wolf);
    };

    assert.equal(strike('dexterity'), 17);
    assert.equal(strike('strength'), 20);
    assert.equal(strike(undefined), 20, 'без данных часть не выполняется');

    const window = readFileSync(
      join(systemRoot, 'src/client/composables/weaponAttackRoll.ts'),
      'utf8',
    );

    assert.match(window, /attackAbility: resolveWeaponAttackAbility\(/u);
  });
});

/**
 * Запас «Шквала ударов» на носителе до конца хода — эффект, который кладёт
 * кнопка умения (бонусное действие, 1 очко).
 *
 * @returns {object} эффект на носителе
 */
function flurryPool() {
  return createEffect(engine.buildClassEffectId(MONK, 'flurry-of-blows'), {
    name: 'Шквал ударов',
    origin: 'feature',
    duration: { type: 'turn', turnAnchor: 'carrier', turnTiming: 'end' },
    turnCurrent: true,
    changes: [
      change(
        engine.UNARMED_FREE_STRIKES_KEY,
        engine.FLURRY_OF_BLOWS_STRIKES_FORMULA,
      ),
    ],
  });
}

describe('шквал ударов: запас бесплатных ударов', () => {
  /**
   * Сущность с отметкой удара из запаса.
   *
   * @param {object} entity - монах
   * @returns {object} монах с новыми счётчиками хода
   */
  const strikeFromPool = (entity) =>
    engine.withTriggerUsage(entity, engine.recordUnarmedFreeStrike(entity));

  it('[US21] Запас 2, с 10-го уровня 3; удар из запаса не спрашивает цену и тратит единицу', () => {
    assert.equal(
      engine.resolveUnarmedFreeStrikesLeft(
        monk({ level: 5, effects: [martialArts(), flurryPool()] }),
      ),
      2,
    );

    let tenth = monk({ level: 10, effects: [martialArts(), flurryPool()] });

    assert.equal(engine.resolveUnarmedFreeStrikesLeft(tenth), 3);

    const plan = engine.planWeaponAttack(tenth, true, [], { unarmed: true });

    assert.equal(plan.freeStrike, true);
    assert.equal(plan.blocked, null);
    assert.equal(plan.askActionOrBonus, undefined, 'без вопроса о бонусном');

    for (let strike = 0; strike < 3; strike++) {
      tenth = strikeFromPool(tenth);
    }

    assert.equal(engine.resolveUnarmedFreeStrikesLeft(tenth), 0);

    const spent = engine.planWeaponAttack(tenth, true, [], { unarmed: true });

    assert.equal(spent.freeStrike, undefined, 'запас кончился — как обычно');

    // Меч из запаса не бьёт; вне своего хода запаса нет
    assert.equal(
      engine.planWeaponAttack(
        monk({ level: 5, effects: [flurryPool()] }),
        true,
        [],
        { unarmed: false },
      ).freeStrike,
      undefined,
    );

    assert.equal(
      engine.planWeaponAttack(
        monk({ level: 5, effects: [flurryPool()] }),
        false,
        [],
        { unarmed: true },
      ).freeStrike,
      undefined,
    );
  });

  it('[US22] «Удар из запаса»: условие бонусов и срабатываний (приёмы Открытой ладони)', () => {
    const bonus = createEffect('flurry-bonus', {
      changes: [
        change('damage.melee', '2', {
          condition: engine.FLURRY_STRIKE_CONDITION,
        }),
      ],
    });

    const context = (flurryStrike) => ({
      hasAdvantage: false,
      hasDisadvantage: false,
      ...engine.buildWeaponRollContext(engine.buildUnarmedStrikeWeapon()),
      ...(flurryStrike ? { flurryStrike: true } : {}),
    });

    assert.equal(
      engine.evaluateConditionalBonuses([bonus], 'damage.melee', context(true)),
      2,
    );

    assert.equal(
      engine.evaluateConditionalBonuses(
        [bonus],
        'damage.melee',
        context(false),
      ),
      0,
    );

    // «Сбить с ног» Открытой ладони: при попадании ударом Шквала — спасбросок
    // Ловкости, провал — «Ничком»
    const topple = createEffect('open-hand-topple', {
      name: 'Техника открытой ладони: сбить с ног',
      triggers: [
        {
          id: 'trigger_topple',
          event: 'attackRoll',
          role: 'attacker',
          recipient: 'other',
          condition: `attack.landed === true && ${engine.FLURRY_STRIKE_CONDITION}`,
          save: {
            ability: 'dexterity',
            dc: 0,
            dcFormula: '8 + @prof + @mod.wis',
          },
          actions: [
            { type: 'applyCondition', conditionKey: 'prone', on: 'failed' },
          ],
        },
      ],
    });

    const parts = engine.readTriggerConditionParts(
      topple.triggers[0].condition,
    );

    assert.ok(
      parts.some((part) => part.kind === 'attackFlurry'),
      'часть условия выбирается списком',
    );

    // Открыл → сохранил без изменений → та же строка
    assert.equal(
      engine.writeTriggerCondition(parts),
      topple.triggers[0].condition,
    );

    assert.ok(
      engine.listTriggerConditionKinds('attackRoll').includes('attackFlurry'),
    );

    for (const [flurry, fires] of [
      [true, true],
      [false, false],
    ]) {
      const asked = createRequestRoll();
      const victim = createActor({ id: 'actor_target', ownerIds: [PLAYER_ID] });

      engine.settleAttackRollTriggers(monk({ effects: [topple] }), 'attacker', {
        other: victim,
        roll: {},
        landed: true,
        inCombat: true,
        requestRoll: asked.requestRoll,
        kinds: UNARMED_KINDS,
        ...(flurry ? { flurry: true } : {}),
      });

      assert.equal(asked.requests.length > 0, fires, String(flurry));
    }
  });
});

/**
 * «Борец» (2024): «Удар и захват» — раз в ход при попадании безоружным ударом
 * можно ещё и схватить: спасбросок Силы или Ловкости цели против Сл захвата.
 *
 * @returns {object} эффект
 */
function grapplerPunchAndGrab() {
  return createEffect('grappler-punch-and-grab', {
    name: 'Борец: удар и захват',
    origin: 'feature',
    triggers: [
      {
        id: 'trigger_punch_and_grab',
        event: 'attackRoll',
        role: 'attacker',
        recipient: 'other',
        condition: 'attack.landed === true && attack.kind === "unarmed"',
        limit: { max: 1, per: 'turn' },
        ask: true,
        save: {
          ability: 'strength',
          altAbilities: ['dexterity'],
          dc: 0,
          dcFormula: '8 + @prof + @mod.str',
        },
        actions: [
          { type: 'applyCondition', conditionKey: 'grappled', on: 'failed' },
        ],
      },
    ],
  });
}

/**
 * «Борец»: преимущество на атаки по существу, которое он держит.
 *
 * @returns {object} эффект
 */
function grapplerAdvantage() {
  return createEffect('grappler-advantage', {
    name: 'Борец: преимущество',
    origin: 'feature',
    rollCondition: engine.GRAPPLED_BY_SELF_CONDITION,
    flags: ['attack.advantage'],
  });
}

describe('захват мной: Борец и стиль «Безоружный бой»', () => {
  it('[US23] «Цель схвачена мной»: по источнику «Схвачен»; Борец — преимущество только по своему', () => {
    const grappler = monk({ strength: 16, effects: [grapplerAdvantage()] });
    const held = createCreature();

    held.activeEffects = [
      createEffect('held', {
        conditionKey: 'grappled',
        sourceActorId: grappler.id,
      }),
    ];

    const free = createCreature({ id: 'creature_free' });
    const byOther = createCreature({ id: 'creature_other' });

    byOther.activeEffects = [
      createEffect('held-by-other', {
        conditionKey: 'grappled',
        sourceActorId: 'actor_someone',
      }),
    ];

    /**
     * Флаги броска «Борца» против цели.
     *
     * @param {object} target - цель
     * @returns {string[]} флаги
     */
    const flagsAgainst = (target) =>
      engine.collectRollConditionFlags(grappler.activeEffects, {
        hasAdvantage: false,
        hasDisadvantage: false,
        self: engine.buildCarrierContext(grappler),
        target: {
          currentHp: 10,
          maxHp: 10,
          grappledBy: engine.listEntityGrapplers(target),
        },
      });

    assert.deepEqual([...flagsAgainst(held)], ['attack.advantage']);
    assert.equal(flagsAgainst(free).length, 0);
    assert.equal(flagsAgainst(byOther).length, 0, 'держит другой — нет');

    // Часть условия срабатываний «другая сторона схвачена носителем»
    assert.equal(
      engine.isTriggerConditionMet(
        grappler,
        { condition: engine.GRAPPLED_BY_SELF_CONDITION },
        { other: held },
      ),
      true,
    );

    assert.equal(
      engine.isTriggerConditionMet(
        grappler,
        { condition: engine.GRAPPLED_BY_SELF_CONDITION },
        { other: byOther },
      ),
      false,
    );
  });

  it('[US24] Борец: «Удар и захват» — тем же ударом, раз в ход, по согласию; «Схвачен» держит бьющий', async () => {
    const grappler = monk({ strength: 16, effects: [grapplerPunchAndGrab()] });
    const wolf = withHp(createCreature, 30);
    const asked = createRequestRoll();

    const result = engine.settleAttackRollTriggers(grappler, 'attacker', {
      other: wolf,
      roll: {},
      landed: true,
      inCombat: true,
      requestRoll: asked.requestRoll,
      kinds: UNARMED_KINDS,
    });

    assert.equal(asked.requests.length, 1, 'спрашивает, хватать ли');

    asked.answer(ANSWER_YES);

    const outcome = (await result.deferred[0].resolution)(grappler);
    const landing = outcome.deferred?.[0];
    const apply = landing ? await landing.resolution : undefined;

    // Волк бросает спасбросок сам — единицей
    if (apply) {
      withRandom([MIN_ROLL], () => apply(wolf));
    }

    const grabbed = (wolf.activeEffects ?? []).find(
      (effect) => effect.conditionKey === 'grappled',
    );

    assert.ok(grabbed, 'провал — «Схвачен»');
    assert.equal(grabbed.sourceActorId, grappler.id, 'держит бьющий');

    // Мечом — не срабатывает
    const swordAsk = createRequestRoll();

    engine.settleAttackRollTriggers(
      monk({ strength: 16, effects: [grapplerPunchAndGrab()] }),
      'attacker',
      {
        other: withHp(createCreature, 30),
        roll: {},
        landed: true,
        inCombat: true,
        requestRoll: swordAsk.requestRoll,
        kinds: MELEE_WEAPON_KINDS,
      },
    );

    assert.equal(swordAsk.requests.length, 0);
  });
});

/** Боевой посох монаха: простое рукопашное */
const QUARTERSTAFF = {
  ...LONGSWORD,
  id: 'quarterstaff',
  name: 'Боевой посох',
  baseType: 'quarterstaff',
  weaponCategory: 'simple',
  equipped: true,
  damageParts: [{ formula: '1к6@dmg.bludgeoning' }],
};

/** Короткий меч: воинское лёгкое */
const SHORTSWORD = {
  ...LONGSWORD,
  id: 'shortsword',
  name: 'Короткий меч',
  baseType: 'shortsword',
  weaponCategory: 'martial',
  weaponProperties: ['light', 'finesse'],
  damageParts: [{ formula: '1к6@dmg.piercing' }],
};

/** Длинный меч воинский, не лёгкий */
const MARTIAL_LONGSWORD = { ...LONGSWORD, weaponCategory: 'martial' };

/** Длинный лук: простое? нет — воинское дальнобойное */
const LONGBOW = {
  ...LONGSWORD,
  id: 'longbow',
  name: 'Длинный лук',
  baseType: 'longbow',
  rangeType: 'ranged',
  weaponCategory: 'martial',
  damageParts: [{ formula: '1к8@dmg.piercing' }],
};

/**
 * Строки «Боевых искусств» для оружия монаха — из меню модификаторов.
 *
 * @returns {object} эффект
 */
function monkWeapons() {
  const presets = engine.EFFECT_MODIFIER_MENU.flatMap((group) =>
    group.items.flatMap((item) => item.options ?? [item]),
  ).filter((preset) => preset.label.startsWith('Оружие монаха'));

  return createEffect(engine.buildClassEffectId(MONK, 'monk-weapons'), {
    name: 'Боевые искусства: оружие монаха',
    origin: 'feature',
    changes: presets.map((preset) =>
      change(preset.key, preset.value, {
        mode: preset.mode,
        condition: preset.condition,
      }),
    ),
  });
}

describe('подмены по категории, свойству и дальности оружия', () => {
  it('[US25] Оружие монаха: простое рукопашное и воинское лёгкое — кость и Ловкость Боевых искусств', () => {
    const actor = monk({
      level: 5,
      strength: 10,
      dexterity: 16,
      effects: [monkWeapons()],
    });

    const stats = engine.resolveActorStats(actor);

    assert.equal(engine.formatWeaponDamageFormula(QUARTERSTAFF, stats), '1к8');

    assert.equal(
      engine.resolveWeaponAttackAbility(actor, QUARTERSTAFF, stats),
      'dexterity',
    );

    assert.equal(engine.formatWeaponDamageFormula(SHORTSWORD, stats), '1к8');

    // Воинское не лёгкое, дальнобойное и кулак — не оружие монаха
    assert.equal(
      engine.formatWeaponDamageFormula(MARTIAL_LONGSWORD, stats),
      '1к8',
      'своя кость меча и так к8 — проверяем характеристику',
    );

    assert.equal(
      engine.resolveWeaponAttackAbility(actor, MARTIAL_LONGSWORD, stats),
      'strength',
    );

    assert.equal(
      engine.resolveWeaponAttackAbility(actor, LONGBOW, stats),
      'dexterity',
      'лук и без замены — Ловкостью',
    );

    assert.equal(engine.formatWeaponDamageFormula(LONGBOW, stats), '1к8');
    assert.equal(fistDice(actor), '1', 'кулак этими строками не меняется');

    // В доспехе — нет
    const armored = monk({
      level: 5,
      dexterity: 16,
      effects: [monkWeapons()],
      equipment: [SCALE_MAIL],
    });

    assert.equal(
      engine.formatWeaponDamageFormula(
        QUARTERSTAFF,
        engine.resolveActorStats(armored),
      ),
      '1к6',
    );

    // Те же части условия работают и в броске
    assert.equal(
      engine.evaluateCondition(engine.MONK_SIMPLE_WEAPON_CONDITION, {
        hasAdvantage: false,
        hasDisadvantage: false,
        ...engine.buildWeaponRollContext(QUARTERSTAFF),
      }),
      true,
    );

    assert.equal(
      engine.describeEffectChangeCondition(engine.MONK_SIMPLE_WEAPON_CONDITION),
      'Оружие: простое и Оружие: рукопашное',
    );
  });
});

describe('стиль «Безоружный бой»: руки свободны', () => {
  /**
   * Стиль «Безоружный бой» из меню: к6 всегда, к8 без оружия и щита в руках.
   *
   * @returns {object} эффект
   */
  const style = () =>
    createEffect('unarmed-fighting-phb', {
      name: 'Сражение голыми руками',
      origin: 'feature',
      changes: [
        change(
          engine.WEAPON_DAMAGE_DICE_KEY,
          engine.UNARMED_FIGHTING_DICE.armed,
          {
            mode: 'upgrade',
            condition: engine.UNARMED_STRIKE_WEAPON_CONDITION,
          },
        ),
        change(
          engine.WEAPON_DAMAGE_DICE_KEY,
          engine.UNARMED_FIGHTING_DICE.freeHands,
          {
            mode: 'upgrade',
            condition: engine.UNARMED_FIGHTING_FREE_HANDS_CONDITION,
          },
        ),
      ],
    });

  const SHIELD = {
    id: 'shield',
    name: 'Щит',
    type: 'equipment',
    quantity: 1,
    equipped: true,
    equipmentCategory: 'shield',
    baseArmorAC: 2,
  };

  it('[US26] к8 с пустыми руками, к6 с надетым оружием или щитом', () => {
    assert.equal(fistDice(monk({ effects: [style()] })), '1к8');

    assert.equal(
      fistDice(monk({ effects: [style()], equipment: [QUARTERSTAFF] })),
      '1к6',
      'оружие в руках',
    );

    assert.equal(
      fistDice(
        monk({
          effects: [style()],
          equipment: [{ ...QUARTERSTAFF, equipped: false }],
        }),
      ),
      '1к8',
      'снятое оружие руки не занимает',
    );

    assert.equal(
      fistDice(monk({ effects: [style()], equipment: [SHIELD] })),
      '1к6',
      'щит',
    );
  });
});

describe('кости урона оружия: переброс и наименьшее значение', () => {
  it('[US27] Драчун в таверне: единица на кости кулака перебрасывается один раз, новое значение обязательно', () => {
    const brawler = createEffect('tavern-brawler-reroll', {
      changes: [
        change(engine.DAMAGE_DICE_REROLL_KEY, '1', {
          condition: engine.UNARMED_ATTACK_CONDITION,
        }),
      ],
    });

    const actor = monk({ effects: [brawler] });
    const formulaContext = engine.buildResolvedFormulaContext(actor);

    /**
     * Порог переброса для оружия.
     *
     * @param {object} weapon - оружие
     * @returns {number | undefined} порог
     */
    const thresholdFor = (weapon) =>
      engine.resolveWeaponDiceThreshold(
        actor.activeEffects,
        engine.DAMAGE_DICE_REROLL_KEY,
        {
          hasAdvantage: false,
          hasDisadvantage: false,
          ...engine.buildWeaponRollContext(weapon),
        },
        formulaContext,
      );

    assert.equal(thresholdFor(engine.buildEntityUnarmedStrike(actor)), 1);
    assert.equal(thresholdFor(LONGSWORD), undefined, 'мечу — нет');

    // Две кости к4: 1 перебрасывается в 1 (новое значение обязательно), 3 —
    // остаётся
    const rolls = [1];

    const rerolled = engine.rerollLowDice(
      4,
      [{ sides: 4, values: [1, 3] }],
      1,
      () => rolls.shift(),
    );

    assert.deepEqual([...rerolled.values], [1, 3]);
    assert.equal(rerolled.amount, 4);

    const better = engine.rerollLowDice(
      4,
      [{ sides: 4, values: [1, 3] }],
      1,
      () => 4,
    );

    assert.deepEqual([...better.values], [4, 3]);
    assert.equal(better.amount, 7);

    assert.deepEqual(
      [
        ...engine.rerollLowDice(
          4,
          [{ sides: 4, values: [1, 3] }],
          undefined,
          () => 4,
        ).values,
      ],
      [1, 3],
      'без порога — как есть',
    );

    const modal = readFileSync(
      join(systemRoot, 'src/client/ui/actor/DiceRollModal.vue'),
      'utf8',
    );

    assert.match(modal, /rerollLowDice\(/u);
  });
});

describe('флаг удара бонусным действием и доспех', () => {
  it('[US28] Боевые искусства с условием листа на эффекте: в доспехе флаг не действует (только данные)', () => {
    const gated = {
      ...martialArts(),
      rollCondition: engine.NO_ARMOR_NO_SHIELD_CONDITION,
    };

    const free = monk({ effects: [gated] });

    assert.equal(
      engine.planWeaponAttack(free, true, [], { unarmed: true })
        .askActionOrBonus,
      true,
    );

    const armored = monk({ effects: [gated], equipment: [SCALE_MAIL] });

    assert.equal(
      engine.planWeaponAttack(armored, true, [], { unarmed: true })
        .askActionOrBonus,
      undefined,
      'в доспехе — как обычный удар',
    );

    assert.equal(
      engine
        .resolveActorStats(armored)
        .activeFlags.has(engine.UNARMED_BONUS_ACTION_FLAG),
      false,
    );
  });
});

describe('свои бонусы удара: формула с ошибкой не сохраняется', () => {
  it('[US29] Окно настройки удара гасит «Применить» с причиной', () => {
    const broken = {
      id: 'b1',
      kind: 'formula',
      ability: 'strength',
      value: 0,
      label: 'Перчатки',
      formula: '@prof +',
    };

    assert.match(
      engine.findCustomBonusSaveError([broken]),
      /^Исправьте формулу «Перчатки»: /u,
    );

    assert.equal(
      engine.findCustomBonusSaveError([{ ...broken, formula: '@prof + 1' }]),
      undefined,
    );

    assert.equal(
      engine.findCustomBonusSaveError([{ ...broken, kind: 'flat', value: 2 }]),
      undefined,
    );

    const modal = readFileSync(
      join(systemRoot, 'src/client/ui/actor/UnarmedStrikeModal.vue'),
      'utf8',
    );

    assert.match(modal, /:disabled="isSaveBlocked"/u);
  });
});
