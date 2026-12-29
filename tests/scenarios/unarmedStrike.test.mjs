import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, it } from 'vitest';

import { loadClientModules } from '../helpers/clientModules.mjs';
import { confirmRoll } from '../helpers/diceRollWindow.mjs';
import { loadEngineBundle, systemRoot } from '../helpers/engineBundle.mjs';
import { loadHandler } from '../helpers/sourceHandler.mjs';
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
  OTHER_TURN_ACTOR_ID,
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
 * Бросает одну часть урона так, как её бросает окно.
 *
 * @param {object} part - часть урона
 * @param {{ sides: number, values: number[] }[]} answers - что выпадает по
 *   порядку просьб
 * @returns {Promise<{ part: object, requests: string[] }>} брошенная часть и
 *   просьбы к серверу
 */
async function rollWindowPart(part, answers) {
  const requests = [];

  const { rollWindowParts } = await loadClientModules(
    `export { rollWindowParts } from './src/client/composables/windowRollDice.ts';`,
    { 'stores/systemToastStore': {}, 'stores/systemDataStore': {} },
  );

  const [rolled] = await rollWindowParts(
    [{ isHealing: false, target: 'selected', ...part }],
    false,
    (formula) => {
      const dice = answers[requests.length];

      requests.push(formula);

      return Promise.resolve({
        formula,
        total: dice.values.reduce((sum, value) => sum + value, 0),
        dice: [dice],
        details: '',
      });
    },
    Promise.resolve(new Map()),
  );

  return { part: rolled.part, requests };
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
      name: 'Бонус',
      changes: [change('attack.melee', '2', { condition })],
    });

  /**
   * Атака этим оружием так, как её бросает окно: модификатор разбора листа и
   * условные бонусы броска сверху.
   *
   * @param {object} actor - бьющий
   * @param {object} weapon - оружие
   * @returns {{ sheet: number, roll: number }} число листа и бросок
   */
  const attackFor = (actor, weapon) => {
    const sheet = engine.calculateWeaponAttackModifier(
      actor,
      weapon,
      engine.resolveActorStats(actor),
    );

    return {
      sheet,
      roll:
        sheet
        + engine.evaluateConditionalBonuses(
          actor.activeEffects,
          'attack.melee',
          {
            hasAdvantage: false,
            hasDisadvantage: false,
            ...engine.buildWeaponRollContext(weapon),
          },
        ),
    };
  };

  it('[US06] «Безоружная» — кулаку, не мечу: на листе и в броске одно число', () => {
    const actor = monk({
      effects: [meleeBonus(engine.UNARMED_ATTACK_CONDITION)],
    });

    const fist = engine.buildEntityUnarmedStrike(actor);

    // Сила 10, мастерство +2 — кулак +2, с бонусом +4; меч без владения +0
    assert.deepEqual(attackFor(actor, fist), { sheet: 4, roll: 4 });
    assert.deepEqual(attackFor(actor, LONGSWORD), { sheet: 0, roll: 0 });
  });

  it('«не безоружная» — мечу, не кулаку', () => {
    const actor = monk({
      effects: [meleeBonus(engine.NOT_UNARMED_ATTACK_CONDITION)],
    });

    const fist = engine.buildEntityUnarmedStrike(actor);

    assert.deepEqual(attackFor(actor, fist), { sheet: 2, roll: 2 });
    assert.deepEqual(attackFor(actor, LONGSWORD), { sheet: 2, roll: 2 });
  });

  it('в общие суммы листа не входит — только в разбор своего оружия', () => {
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

    const { effects } = await collectTargetEffects(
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

  it('[US38] Захват приёмом несёт механику «Схваченного»: скорость 0 и всё, что даёт шаблон', async () => {
    const template = engine.buildConditionActiveEffect('grappled');

    const [held] = await landManeuver(
      engine.buildUnarmedManeuverEffect('grapple'),
      false,
    );

    assert.deepEqual(held.flags, template.flags, 'флаги шаблона');
    assert.deepEqual(held.changes, template.changes, 'модификаторы шаблона');

    const target = createCreature();
    const freeStats = engine.resolveActorStats(target);

    assert.ok(freeStats.movement.walk > 0, 'до захвата цель ходит');

    target.activeEffects = [held];

    const stats = engine.resolveActorStats(target);

    for (const flag of template.flags) {
      assert.ok(stats.activeFlags.has(flag), `флаг ${flag}`);
    }

    assert.ok(
      Object.values(stats.movement).every((speed) => speed === 0),
      'скорость 0 по всем видам',
    );

    // Приёмное остаётся приёмным: держащий, своя Сл вырывания, название
    assert.equal(held.sourceActorId, CASTER_ID);
    assert.equal(held.name, engine.UNARMED_STRIKE_MODE_LABELS.grapple);
    assert.equal(engine.resolveEffectEscapeDc(held.escape), DC);
  });

  it('[US39] «Сбить с ног» несёт механику «Ничком» — те же флаги, что у состояния системы', async () => {
    const template = engine.buildConditionActiveEffect('prone');

    const [fallen] = await landManeuver(
      engine.buildUnarmedManeuverEffect('shove', 'prone'),
      false,
    );

    assert.ok(template.flags.length > 0, 'у шаблона есть механика');
    assert.deepEqual(fallen.flags, template.flags);
    assert.deepEqual(fallen.changes, template.changes);

    const target = createCreature();

    target.activeEffects = [fallen];

    const stats = engine.resolveActorStats(target);

    assert.deepEqual(
      [...stats.activeFlags].sort(),
      [...template.flags].sort(),
      'у цели — ровно флаги шаблона',
    );

    assert.equal(fallen.escape, undefined, 'из «Ничком» не вырываются');
  });

  it('[US41] Состояние, правленное в мире, — приём берёт действующее определение', () => {
    const worldProne = engine.buildConditionRecord({
      id: 'condition_prone',
      conditionKey: 'prone',
      name: 'Сбит с ног (стол)',
      description: '',
      effect: createEffect('world-prone', {
        flags: ['attack.disadvantage'],
        changes: [change('armorClass', '-1')],
      }),
    });

    const conditions = engine.parseWorldConditionRecords([worldProne]);

    engine.setWorldConditionsSource(() => conditions);

    try {
      const sheet = engine.buildConditionActiveEffect('prone');
      const maneuver = engine.buildUnarmedManeuverEffect('shove', 'prone');

      assert.deepEqual(maneuver.flags, ['attack.disadvantage']);
      assert.deepEqual(maneuver.flags, sheet.flags, 'как с листа');
      assert.deepEqual(maneuver.changes, sheet.changes);

      // Правило канона правка мира не снимает: «Схвачен» держит своё вырывание
      const grapple = engine.buildUnarmedManeuverEffect('grapple');

      assert.deepEqual(
        grapple.flags,
        engine.buildConditionActiveEffect('grappled').flags,
      );

      assert.ok(grapple.escape, 'вырывание на месте');
    } finally {
      engine.setWorldConditionsSource(null);
    }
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
      /applyWeaponAttackParts\(attacker\.id, spell, \[\], dc, \{/u,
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
  it('[US27] Драчун в таверне: единица на кости кулака перебрасывается один раз, новое значение обязательно', async () => {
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

    // Окно броска перебрасывает кость на сервере — одну и один раз
    const { part, requests } = await rollWindowPart(
      { formula: '2к4', rerollAtMost: 1 },
      [
        { sides: 4, values: [1, 3] },
        { sides: 4, values: [4] },
      ],
    );

    assert.deepEqual(requests, ['2к4', '1к4']);
    assert.equal(part.amount, 7);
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

/**
 * Атака и урон оружием так, как их бросает окно: модификатор из разбора
 * листа и условные бонусы броска сверху.
 *
 * @param {object} actor - бьющий
 * @param {object} weapon - оружие
 * @param {object} [target] - хиты цели для условий о цели
 * @returns {{ attack: number, attackRoll: number, damage: number, damageRoll: number }} числа
 */
function sheetAndRoll(actor, weapon, target) {
  const stats = engine.resolveActorStats(actor);
  const attack = engine.calculateWeaponAttackModifier(actor, weapon, stats);
  const damage = engine.calculateWeaponDamageModifier(actor, weapon, stats);

  const rollContext = {
    hasAdvantage: false,
    hasDisadvantage: false,
    ...(target ? { target } : {}),
    ...engine.buildWeaponRollContext(weapon),
  };

  const range = weapon.rangeType === 'ranged' ? 'ranged' : 'melee';

  return {
    attack,
    attackRoll:
      attack
      + engine.evaluateConditionalBonuses(
        actor.activeEffects,
        `attack.${range}`,
        rollContext,
      ),
    damage,
    damageRoll:
      damage
      + engine.evaluateConditionalBonuses(
        actor.activeEffects,
        `damage.${range}`,
        rollContext,
      ),
  };
}

/**
 * Строка разбора с названием эффекта.
 *
 * @param {object[]} parts - разбор
 * @param {string} name - название эффекта
 * @returns {number | undefined} вклад строки
 */
function partOf(parts, name) {
  return parts.find((part) => part.label === name)?.value;
}

describe('условные бонусы об оружии: лист = бросок', () => {
  it('[US30] Бонус с условием об оружии и листе — в разборе листа своей строкой и в броске тем же числом, без задвоения', () => {
    const fistOnly = createEffect('fist-only', {
      name: 'Перчатки кулачного бойца',
      changes: [
        change('attack.melee', '1', {
          condition: engine.UNARMED_ATTACK_CONDITION,
        }),
        change('damage.melee', '2', {
          condition: engine.UNARMED_ATTACK_CONDITION,
        }),
      ],
    });

    const weaponOnly = createEffect('weapon-only', {
      name: 'Выучка оружием',
      changes: [
        change('attack.melee', '3', {
          condition: engine.NOT_UNARMED_ATTACK_CONDITION,
        }),
      ],
    });

    const always = createEffect('always', {
      name: 'Благословение кузнеца',
      changes: [change('attack.melee', '1'), change('damage.melee', '1')],
    });

    // Условие эффекта, а не строки, — то же самое
    const effectGated = createEffect('effect-gated', {
      name: 'Кулачный стиль',
      rollCondition: engine.UNARMED_ATTACK_CONDITION,
      changes: [change('damage.melee', '1')],
      flags: ['attack.advantage'],
    });

    // Часть о цели — только в броске, один раз
    const targetGated = createEffect('target-gated', {
      name: 'Добивание',
      changes: [
        change('attack.melee', '5', {
          condition: `${engine.UNARMED_ATTACK_CONDITION} && target.hp.value < target.hp.max`,
        }),
      ],
    });

    const actor = monk({
      strength: 16,
      effects: [fistOnly, weaponOnly, always, effectGated, targetGated],
    });

    const fist = engine.buildEntityUnarmedStrike(actor);
    const stats = engine.resolveActorStats(actor);

    // Кулак: Сила +3, мастерство +2, «Благословение» +1, «Перчатки» +1; урон —
    // Сила +3, «Благословение» +1, «Перчатки» +2, «Кулачный стиль» +1
    assert.deepEqual(sheetAndRoll(actor, fist), {
      attack: 7,
      attackRoll: 7,
      damage: 7,
      damageRoll: 7,
    });

    const fistAttack = engine.describeWeaponAttack(actor, fist, stats);

    assert.equal(partOf(fistAttack, 'Перчатки кулачного бойца'), 1);
    assert.equal(partOf(fistAttack, 'Выучка оружием'), undefined);

    assert.equal(
      partOf(engine.describeWeaponDamage(actor, fist, stats), 'Кулачный стиль'),
      1,
    );

    // Флаг эффекта с условием о броске остаётся броску
    assert.equal(stats.activeFlags.has('attack.advantage'), false);

    // Меч: без владения, Сила +3, «Выучка» +3, «Благословение» +1
    assert.deepEqual(sheetAndRoll(actor, LONGSWORD), {
      attack: 7,
      attackRoll: 7,
      damage: 4,
      damageRoll: 4,
    });

    assert.equal(
      partOf(
        engine.describeWeaponAttack(actor, LONGSWORD, stats),
        'Выучка оружием',
      ),
      3,
    );

    // Раненая цель: «Добивание» прибавляет бросок, а лист — нет
    const wounded = { currentHp: 5, maxHp: 10 };

    assert.equal(sheetAndRoll(actor, fist, wounded).attackRoll, 12);
    assert.equal(sheetAndRoll(actor, fist, wounded).attack, 7);
  });

  it('вид, свойство и категория оружия в условии бонуса — на листе у своего оружия', () => {
    const bonuses = createEffect('traits', {
      name: 'Мастер дубинки',
      changes: [
        change('attack.melee', '1', {
          condition: `${engine.WEAPON_BASE_TYPE_CONDITION_PREFIX}"club, quarterstaff"`,
        }),
        change('damage.melee', '2', {
          condition: `${engine.WEAPON_PROPERTY_CONDITION_PREFIX}"light"`,
        }),
        change('damage.all', '1', {
          condition: `${engine.WEAPON_CATEGORY_CONDITION_PREFIX}"simple" && ${engine.NO_ARMOR_NO_SHIELD_CONDITION}`,
        }),
      ],
    });

    const club = {
      ...CLUB,
      weaponCategory: 'simple',
      weaponProperties: ['light'],
    };

    const actor = monk({ strength: 10, effects: [bonuses] });
    const plain = monk({ strength: 10 });

    // Дубинка: вид +1 к атаке; лёгкое +2 и простое без доспеха +1 к урону
    const clubNumbers = sheetAndRoll(actor, club);

    assert.equal(clubNumbers.attack - sheetAndRoll(plain, club).attack, 1);
    assert.equal(clubNumbers.attackRoll, clubNumbers.attack);
    assert.equal(clubNumbers.damage, 3);
    assert.equal(clubNumbers.damageRoll, 3);

    // Меч ни под одно условие не подходит
    assert.equal(sheetAndRoll(actor, LONGSWORD).damage, 0);

    // В доспехе часть «без доспеха» не выполнена — ни на листе, ни в броске
    const armored = monk({
      strength: 10,
      effects: [bonuses],
      equipment: [SCALE_MAIL],
    });

    assert.equal(sheetAndRoll(armored, club).damage, 2);
    assert.equal(sheetAndRoll(armored, club).damageRoll, 2);
  });

  it('окно броска оружием берёт модификатор разбора и условный бонус контекстом оружия', () => {
    const roll = readFileSync(
      join(systemRoot, 'src/client/composables/weaponAttackRoll.ts'),
      'utf8',
    );

    assert.match(roll, /const baseMod = calculateWeaponAttackModifier\(/u);
    assert.match(roll, /\.\.\.buildWeaponRollContext\(weapon\),/u);

    const parts = readFileSync(
      join(systemRoot, 'src/client/composables/useBonusDamageParts.ts'),
      'utf8',
    );

    assert.match(
      parts,
      /const flatDamageMod = calculateWeaponDamageModifier\(/u,
    );
  });
});

describe('переброс и наименьшее значение костей видны в записи броска', () => {
  it('[US31] Переброшенная и поднятая кость — пометкой «что → во что» после итога части', async () => {
    const rerolled = engine.rerollLowDice(
      6,
      [{ sides: 8, values: [1, 5] }],
      1,
      () => 3,
    );

    assert.deepEqual(rerolled.values, [3, 5]);
    assert.equal(rerolled.amount, 8);

    assert.deepEqual(rerolled.adjustments, [
      { kind: 'reroll', before: 1, after: 3 },
    ]);

    const raised = engine.raiseDiceToMinimum(4, [2, 2], 3);

    assert.deepEqual(raised.adjustments, [
      { kind: 'minimum', before: 2, after: 3 },
      { kind: 'minimum', before: 2, after: 3 },
    ]);

    assert.equal(
      engine.formatDieAdjustments([
        ...rerolled.adjustments,
        ...raised.adjustments,
      ]),
      ' (переброс: 1 → 3; не меньше 3: 2 → 3, 2 → 3)',
    );

    assert.equal(engine.formatDieAdjustments([]), '');

    // Без порога кости не меняются и пометки нет
    assert.deepEqual(
      engine.rerollLowDice(5, [{ sides: 8, values: [5] }], undefined, () => 1)
        .adjustments,
      [],
    );

    // Окно броска отдаёт часть с пометкой обо всём, что поменялось
    const { part } = await rollWindowPart(
      { formula: '2к8', rerollAtMost: 1, minDie: 3 },
      [
        { sides: 8, values: [1, 2] },
        { sides: 8, values: [5] },
      ],
    );

    assert.equal(part.amount, 8);
    assert.equal(part.diceNote, ' (переброс: 1 → 5; не меньше 3: 2 → 3)');

    const chat = readFileSync(
      join(systemRoot, 'src/client/composables/useSpellDamageWithParts.ts'),
      'utf8',
    );

    // Пометка идёт после итога части
    assert.match(chat, /\$\{part\.amount\}\$\{part\.diceNote \?\? ''\}/u);
  });
});

/**
 * Предупреждения сервера при сохранении листа.
 *
 * @param {object[]} changes - строки эффекта
 * @returns {string[]} предупреждения
 */
function serverWarnings(changes) {
  const warnings = [];
  const originalWarn = console.warn;

  console.warn = (message) => warnings.push(String(message));

  try {
    new engine.Dnd5eVttSystem().validateActor(
      createActor({
        activeEffects: [createEffect('checked', { name: 'Проверка', changes })],
      }),
    );
  } finally {
    console.warn = originalWarn;
  }

  return warnings;
}

describe('проверка значений строк на сервере', () => {
  it('[US32] Сервер читает значение строки тем же правилом, что движок: заготовки и списки — без предупреждений, битое — с ним', () => {
    const presets = engine.EFFECT_MODIFIER_MENU.flatMap((group) =>
      group.items.flatMap((item) => item.options ?? [item]),
    ).filter((preset) => preset.key !== '' && preset.value !== undefined);

    assert.ok(presets.length > 0);

    assert.deepEqual(
      serverWarnings(
        presets.map((preset) =>
          change(preset.key, preset.value, { mode: preset.mode }),
        ),
      ),
      [],
    );

    // Значения-слова и кости — каждый вариант каждого ключа со списком
    const optionChanges = [
      engine.WEAPON_DAMAGE_DICE_KEY,
      engine.WEAPON_ATTACK_ABILITY_KEY,
      engine.WEAPON_DAMAGE_TYPE_KEY,
      engine.SPELL_DAMAGE_TYPE_KEY,
      engine.SNEAK_ATTACK_SAVE_DOUBLE_KEY,
    ].flatMap((key) =>
      (engine.getChangeValueOptions(key) ?? []).map((option) =>
        change(key, option.value, { mode: 'override' }),
      ),
    );

    assert.deepEqual(
      serverWarnings([
        ...optionChanges,
        change(
          engine.WEAPON_DAMAGE_DICE_KEY,
          engine.MARTIAL_ARTS_DICE_FORMULA,
          { mode: 'upgrade' },
        ),
        change(
          engine.WEAPON_ATTACK_ABILITY_KEY,
          engine.STRENGTH_OR_DEXTERITY_VALUE,
          { mode: 'override' },
        ),
        change(
          engine.WEAPON_DAMAGE_TYPE_KEY,
          engine.EMPOWERED_STRIKES_DAMAGE_TYPES,
          { mode: 'override' },
        ),
        change(engine.SNEAK_ATTACK_SAVE_DOUBLE_KEY, 'constitution'),
        change('damage.melee', '1к6'),
        change('attack.melee', '@prof + @mod.wis'),
        // Тип существа — слово справочника, а не формула
        change(engine.CREATURE_TYPE_CHANGE_KEY, 'undead', { mode: 'override' }),
        change(engine.CREATURE_TYPE_EXTRA_CHANGE_KEY, 'fiend'),
        change('', ''),
      ]),
      [],
    );

    assert.equal(
      serverWarnings([
        change(engine.CREATURE_TYPE_CHANGE_KEY, 'нежить', { mode: 'override' }),
      ]).length,
      1,
      'несуществующий тип существа ловится',
    );

    // Битое значение по-прежнему ловится — с причиной
    const broken = serverWarnings([
      change('attack.melee', '2 +'),
      change(engine.WEAPON_ATTACK_ABILITY_KEY, 'strenght', {
        mode: 'override',
      }),
      change('armorClass', '1к4'),
    ]);

    assert.equal(broken.length, 3);
    assert.match(broken[1], /Выберите значение из списка/u);
    assert.match(broken[2], /кость никто не бросит/u);

    // Токены, которых у листа нет, — ошибка сразу, тем же текстом, что при
    // расчёте; в поле «Сл формулой» Сл владельца по-прежнему принимается.
    // `@spellDc` в строке эффекта не ошибка: у эффекта заклинания каст
    // подставляет её числом
    assert.equal(
      engine.findEffectChangeValueError(change('attack.melee', '@spellDc')),
      undefined,
    );

    const formulaContext = engine.buildFormulaContext(monk({ strength: 10 }));

    for (const value of ['@unarmedDc + 1', '@skill.athletics']) {
      const error = engine.findEffectChangeValueError(
        change('attack.melee', value),
      );

      assert.ok(error, `${value} — ошибка в строке эффекта`);

      assert.throws(
        () => engine.evaluateFormula(value, formulaContext),
        (thrown) => thrown.message === error,
        `${value} — тот же текст, что у расчёта`,
      );
    }

    assert.match(
      engine.findEffectChangeValueError(change('attack.melee', '@skill.foo')),
      /Неизвестный навык/u,
    );

    assert.equal(
      serverWarnings([change('attack.melee', '@unarmedDc')]).length,
      1,
    );

    for (const formula of ['@spellDc', '@unarmedDc', '8 + @prof + @mod.str']) {
      assert.equal(
        engine.describeSaveDcFormulaError(formula, { acceptsDamage: false }),
        undefined,
        `${formula} — в Сл формулой принимается`,
      );
    }

    assert.match(
      engine.describeSaveDcFormulaError('@skill.athletics', {
        acceptsDamage: false,
      }),
      /итог навыка здесь ещё не посчитан/u,
    );
  });
});

describe('значение строки «Тип существа» — выбором из справочника', () => {
  const CREATURE_TYPE_KEYS = [
    engine.CREATURE_TYPE_CHANGE_KEY,
    engine.CREATURE_TYPE_EXTRA_CHANGE_KEY,
  ];

  it('[US42] Варианты — справочник типов, выбор один; сводка по-русски; одно правило для окна и сервера', () => {
    const reference = Object.entries(engine.CREATURE_CATEGORIES).map(
      ([value, label]) => ({ value, label }),
    );

    for (const key of CREATURE_TYPE_KEYS) {
      // Поле окна — список: тот же механизм, что у характеристики и типа урона
      assert.equal(engine.isOptionValueKey(key), true, key);

      assert.equal(
        engine.isMultiOptionValueKey(key),
        false,
        `${key}: выбор один`,
      );

      assert.deepEqual(
        [...engine.getChangeValueOptions(key)],
        reference,
        `${key}: варианты — справочник`,
      );

      // Верный ключ — без ошибки и предупреждения, при любом режиме строки
      for (const mode of ['override', 'add']) {
        const valid = change(key, 'undead', { mode });

        assert.equal(engine.findEffectChangeValueError(valid), undefined);
        assert.deepEqual(serverWarnings([valid]), []);
      }

      // Подпись вместо ключа и неизвестный ключ — ошибка в окне и на сервере
      for (const value of ['Нежить', 'zombie']) {
        const broken = change(key, value, { mode: 'override' });
        const error = engine.findEffectChangeValueError(broken);

        assert.ok(error, `${key} = «${value}» — ошибка`);
        assert.equal(serverWarnings([broken]).length, 1);
      }

      // Пустое поле окна — не выбрано: тоже ошибка
      assert.ok(engine.findEffectChangeValueError(change(key, '')));
    }

    // Сводка эффекта: подписью справочника, без режима и сырого ключа
    const undeadLabel = engine.CREATURE_CATEGORIES.undead.toLowerCase();

    assert.equal(
      engine.describeEffectChange(
        change(engine.CREATURE_TYPE_CHANGE_KEY, 'undead', { mode: 'override' }),
      ),
      `Тип существа: ${undeadLabel}`,
    );

    const extra = engine.describeEffectChange(
      change(engine.CREATURE_TYPE_EXTRA_CHANGE_KEY, 'fiend'),
    );

    assert.ok(
      extra.endsWith(`: ${engine.CREATURE_CATEGORIES.fiend.toLowerCase()}`),
      extra,
    );

    assert.doesNotMatch(extra, /fiend|добавить/u);

    // Старая запись с верным ключом читается движком как раньше
    const zombie = createActor({
      activeEffects: [
        createEffect('undead-form', {
          changes: [
            change(engine.CREATURE_TYPE_CHANGE_KEY, 'undead', { mode: 'add' }),
          ],
        }),
      ],
    });

    assert.equal(engine.resolveEntityCreatureType(zombie), 'undead');
  });
});

/**
 * «Борец» в записи для сайта: удар и захват — Сл формулой `@unarmedDc`,
 * вырывание против той же Сл, только в свой ход.
 *
 * @returns {object} эффект
 */
function grapplerPunchAndGrabV2() {
  return createEffect('grappler-punch-and-grab', {
    name: 'Борец: удар и захват',
    origin: 'feature',
    triggers: [
      {
        id: 'trigger_punch_and_grab',
        event: 'attackRoll',
        role: 'attacker',
        recipient: 'other',
        condition: `attack.landed === true && attack.kind === "unarmed" && ${engine.SELF_TURN_CONDITION}`,
        limit: { max: 1, per: 'turn' },
        ask: true,
        save: {
          ability: 'strength',
          altAbilities: ['dexterity'],
          dc: 0,
          dcFormula: '@unarmedDc',
        },
        actions: [
          { type: 'applyCondition', conditionKey: 'grappled', on: 'failed' },
        ],
      },
    ],
  });
}

/**
 * Удар «Борца» по цели на сервере: согласие, провал спасброска цели.
 *
 * @param {object} grappler - бьющий
 * @param {object} target - цель
 * @param {object} [options] - чей ход
 * @returns {Promise<{ asked: number }>} сколько раз спросили
 */
async function punchAndGrab(grappler, target, options = {}) {
  const asked = createRequestRoll();

  const result = engine.settleAttackRollTriggers(grappler, 'attacker', {
    other: target,
    roll: {},
    landed: true,
    inCombat: true,
    requestRoll: asked.requestRoll,
    kinds: UNARMED_KINDS,
    ...options,
  });

  if (asked.requests.length === 0) {
    return { asked: 0 };
  }

  asked.answer(ANSWER_YES);

  const outcome = (await result.deferred[0].resolution)(grappler);
  const landing = outcome.deferred?.[0];
  const apply = landing ? await landing.resolution : undefined;

  if (apply) {
    withRandom([MIN_ROLL], () => apply(target));
  }

  return { asked: asked.requests.length };
}

/**
 * «Схвачен» на сущности.
 *
 * @param {object} entity - сущность
 * @returns {object[]} эффекты «Схвачен»
 */
function grappledEffects(entity) {
  return (entity.activeEffects ?? []).filter(
    (effect) => effect.conditionKey === 'grappled',
  );
}

describe('сл захвата и толчка формулой', () => {
  it('[US33] Токен @unarmedDc — Сл приёма носителя: монах с Боевыми искусствами считает от Ловкости', () => {
    const dexMonk = monk({
      level: 5,
      strength: 10,
      dexterity: 18,
      effects: [martialArts()],
    });

    const shelfDc = engine.resolveUnarmedManeuverDc(
      dexMonk,
      engine.buildEntityUnarmedStrike(dexMonk),
      engine.resolveActorStats(dexMonk),
    );

    // 8 + Ловкость +4 + мастерство +3
    assert.equal(shelfDc, 15);

    assert.equal(
      engine.resolveSaveDc({ dc: 0, dcFormula: '@unarmedDc' }, dexMonk),
      shelfDc,
    );

    assert.equal(
      engine.resolveSaveDc(
        { dc: 0, dcFormula: '8 + @prof + @mod.str' },
        dexMonk,
      ),
      11,
      'старая формула — от Силы',
    );

    // Вне Сл по владельцу токена нет: ошибка формулы, а не ноль
    assert.equal(engine.validateFormula('@unarmedDc').valid, true);

    assert.throws(() =>
      engine.evaluateFormula('@unarmedDc', engine.buildFormulaContext(dexMonk)),
    );

    assert.equal(
      engine.labelFormulaVariable('@unarmedDc'),
      'Сл захвата и толчка',
    );

    // Подпись сложности в описании эффекта — без задвоенного «Сл»
    assert.equal(
      engine.formatEffectSaveDc({ dc: 0, dcFormula: '@unarmedDc' }),
      'Сл захвата и толчка',
    );

    assert.equal(
      engine.formatEffectSaveDc({ dc: 0, dcFormula: '@spellDc' }),
      'Сл заклинаний',
    );

    assert.equal(
      engine.formatEffectSaveDc({ dc: 0, dcFormula: '8 + @prof + @mod.str' }),
      'Сл 8 + бонус мастерства + мод. Силы',
    );
  });
});

describe('захват срабатыванием как захват приёмом', () => {
  it('[US34] «Схвачен» от срабатывания со спасброском несёт Сл вырывания сам — ту же, что у спасброска', async () => {
    const grappler = monk({
      level: 5,
      strength: 10,
      dexterity: 18,
      effects: [martialArts(), grapplerPunchAndGrabV2()],
    });

    const wolf = withHp(createCreature, 30);

    await punchAndGrab(grappler, wolf, { activeTurnActorId: grappler.id });

    const [grabbed] = grappledEffects(wolf);

    assert.ok(grabbed, 'провал — «Схвачен»');
    assert.equal(grabbed.sourceActorId, grappler.id);
    assert.equal(engine.resolveEffectEscapeDc(grabbed.escape), 15);

    // Своё вырывание автора со Сл формулой — по владельцу эффекта
    const ownEscape = grapplerPunchAndGrabV2();

    ownEscape.triggers[0].actions[0].escape = {
      cost: 'action',
      check: {
        skill: 'athletics',
        dc: 0,
        dcFormula: '@unarmedDc + 1',
        skills: [{ skill: 'athletics' }, { skill: 'acrobatics' }],
      },
    };

    // Редактор: схема записи пропускает Сл формулой у вырывания и условие
    // хода без потерь — «открыл → сохранил → данные те же»
    assert.deepEqual(
      engine.ActiveEffectsArraySchema.parse([structuredClone(ownEscape)]),
      [ownEscape],
    );

    const author = monk({
      level: 5,
      dexterity: 18,
      effects: [martialArts(), ownEscape],
    });

    const bear = withHp(createCreature, 30, { id: 'creature_bear' });

    await punchAndGrab(author, bear, { activeTurnActorId: author.id });

    assert.equal(
      engine.resolveEffectEscapeDc(grappledEffects(bear)[0].escape),
      16,
    );
  });

  it('[US35] «Схвачен» от разных держащих лежит рядом; тот же держащий обновляет своё; прочие состояния не складываются', async () => {
    const wolf = withHp(createCreature, 30);

    wolf.activeEffects = [
      createEffect('held-by-pack', {
        name: 'Схвачен',
        conditionKey: 'grappled',
        sourceActorId: 'creature_pack_wolf',
      }),
    ];

    const grappler = monk({
      level: 5,
      dexterity: 18,
      effects: [martialArts(), grapplerPunchAndGrabV2()],
    });

    await punchAndGrab(grappler, wolf, { activeTurnActorId: grappler.id });

    assert.deepEqual(
      grappledEffects(wolf)
        .map((effect) => effect.sourceActorId)
        .sort(),
      [grappler.id, 'creature_pack_wolf'].sort(),
      'захват стаи остался',
    );

    assert.equal(
      engine.isTriggerConditionMet(
        grappler,
        { condition: engine.GRAPPLED_BY_SELF_CONDITION },
        { other: wolf },
      ),
      true,
    );

    // Повторный захват тем же держащим — одно своё «Схвачен»
    const again = engine.mergeAppliedEffects(wolf.activeEffects, [
      createEffect('again', {
        conditionKey: 'grappled',
        sourceActorId: grappler.id,
      }),
    ]);

    assert.equal(
      again.filter((effect) => effect.sourceActorId === grappler.id).length,
      1,
    );

    assert.equal(grappledEffects({ activeEffects: again }).length, 2);

    // «Отравлен» от двух источников — по-прежнему одно
    const poisoned = engine.mergeAppliedEffects(
      [
        createEffect('p1', {
          conditionKey: 'poisoned',
          sourceActorId: 'actor_a',
        }),
      ],
      [
        createEffect('p2', {
          conditionKey: 'poisoned',
          sourceActorId: 'actor_b',
        }),
      ],
    );

    assert.equal(poisoned.length, 1);
    assert.equal(engine.isPerSourceCondition('grappled'), true);
    assert.equal(engine.isPerSourceCondition('poisoned'), false);
  });
});

describe('захват «ударом и захватом» Борца — механика состояния', () => {
  it('[US40] «Схвачен» от срабатывания несёт флаги шаблона: скорость цели 0', async () => {
    const template = engine.buildConditionActiveEffect('grappled');

    const grappler = monk({
      level: 5,
      dexterity: 18,
      effects: [martialArts(), grapplerPunchAndGrabV2()],
    });

    const wolf = withHp(createCreature, 30);

    await punchAndGrab(grappler, wolf, { activeTurnActorId: grappler.id });

    const [grabbed] = grappledEffects(wolf);

    assert.ok(grabbed, 'провал — «Схвачен»');
    assert.deepEqual(grabbed.flags, template.flags);
    assert.deepEqual(grabbed.changes, template.changes);

    const stats = engine.resolveActorStats(wolf);

    for (const flag of template.flags) {
      assert.ok(stats.activeFlags.has(flag), `флаг ${flag}`);
    }

    assert.ok(Object.values(stats.movement).every((speed) => speed === 0));
  });
});

describe('условие срабатывания «идёт ход носителя»', () => {
  it('[US36] «Удар и захват» — только в свой ход: провоцированная атака в чужой ход его не включает', async () => {
    const grappler = monk({
      strength: 16,
      effects: [grapplerPunchAndGrabV2()],
    });

    const offTurn = await punchAndGrab(grappler, withHp(createCreature, 30), {
      activeTurnActorId: OTHER_TURN_ACTOR_ID,
    });

    assert.equal(offTurn.asked, 0, 'чужой ход — молчит');

    const ownTurn = await punchAndGrab(
      monk({ strength: 16, effects: [grapplerPunchAndGrabV2()] }),
      withHp(createCreature, 30),
      { activeTurnActorId: 'actor_hero' },
    );

    assert.equal(ownTurn.asked, 1, 'свой ход — спрашивает');

    const noCombat = await punchAndGrab(
      monk({ strength: 16, effects: [grapplerPunchAndGrabV2()] }),
      withHp(createCreature, 30),
      { activeTurnActorId: null, inCombat: false },
    );

    assert.equal(noCombat.asked, 1, 'вне боя — ход у всех');

    // Чей ход, неизвестно — часть не выполняется
    assert.equal(
      engine.isTriggerConditionMet(
        grappler,
        { condition: engine.SELF_TURN_CONDITION },
        {},
      ),
      false,
    );

    // В редакторе: часть выбирается, читается по-русски и переживает
    // «открыл → сохранил»
    assert.ok(
      engine.listTriggerConditionKinds('attackRoll').includes('selfTurn'),
    );

    assert.equal(engine.listStateConditionKinds().includes('selfTurn'), false);

    const condition = grapplerPunchAndGrabV2().triggers[0].condition;

    assert.equal(
      engine.writeTriggerCondition(engine.readTriggerConditionParts(condition)),
      condition,
    );

    const labels = readFileSync(
      join(systemRoot, 'src/client/ui/effect/triggerLabels.ts'),
      'utf8',
    );

    assert.match(labels, /selfTurn: 'Идёт ход носителя \(вне боя — всегда\)'/u);
  });
});

/**
 * Значок для чата и значки окон безоружного удара — настоящие модули клиента
 * с ядром хоста: набор значков «регистрирует» тест. Собираются один раз на
 * файл, до сценариев.
 */
const chatIcons = await loadEngineBundle(`
  export * from './src/client/icons/systemIcons.ts';
  export * from './src/client/composables/unarmedStrikeIcon.ts';
  export { ACTION_SHELF_BUTTONS } from './src/client/ui/stealth/hideLabels.ts';
  export { HOST_CONTRACT } from '@vtt/shared';
`);

/** Префикс, под которым ядро принимает набор значков системы — id системы */
const SYSTEM_ICON_PREFIX = engine.SYSTEM_ID;

/** Кулак из набора системы */
const FIST_ICON = `${SYSTEM_ICON_PREFIX}:fist`;

/** Запасной значок безоружного удара — tabler, его рисует любое ядро */
const FALLBACK_ICON = chatIcons.ACTION_SHELF_BUTTONS.attackFallbackIcon;

/** Ядро и набор значков — и какой значок должен лечь в карточки чата */
const CHAT_ICON_CASES = [
  { version: '2.3.0', prefix: SYSTEM_ICON_PREFIX, expected: FIST_ICON },
  { version: '2.2.0', prefix: SYSTEM_ICON_PREFIX, expected: FALLBACK_ICON },
  { version: '2.3.0', prefix: null, expected: FALLBACK_ICON },
];

/** Брошенная часть урона кулака: 1 + Сила */
const ROLLED_BLUDGEONING_PART = {
  label: 'Дробящий урон',
  formula: '1 + 3',
  amount: 4,
  values: [],
  type: 'bludgeoning',
  target: 'selected',
};

/** Удар оружием — один путь на лист, горячую панель и полку действий */
const WEAPON_ATTACK_PATH = 'src/client/composables/weaponAttackRoll.ts';

/** Приёмы безоружного удара: захват и толчок */
const MANEUVER_PATH = 'src/client/composables/unarmedManeuverRoll.ts';

/** Окно броска: бросок атаки и шапка её карточки */
const DICE_ROLL_MODAL_PATH = 'src/client/ui/actor/DiceRollModal.vue';

/**
 * Ядро принимает (или отклоняет) набор значков системы.
 *
 * @param {string | null} prefix - префикс принятого набора; `null` — отклонён
 */
function registerIcons(prefix) {
  chatIcons.registerSystemIcons({ registerIcons: () => prefix });
}

/**
 * Бросок к20 атаки: на кости 10 — промах по КД 30.
 *
 * @returns {object} данные броска
 */
function rollD20() {
  return {
    formula: '1к20+5',
    total: 15,
    details: '[10] + 5',
    dice: [
      {
        sides: 20,
        values: [10],
        dropped: [],
        critSuccesses: [],
        critFailures: [],
      },
    ],
  };
}

/**
 * Разбор брошенных частей удара клиентом (`resolveSpellDamageWithParts`):
 * шапка карточки и строки — правилами движка, чат — портом теста.
 *
 * @param {object} chatStore - чат теста
 * @returns {Promise<Function>} разбор частей
 */
function loadPartsResolution(chatStore) {
  return loadHandler(
    'src/client/composables/useSpellDamageWithParts.ts',
    'resolveSpellDamageWithParts',
    {
      chatStore,
      buildCombatChatOptions: (_speakerId, blocks) => ({ blocks }),
      buildSpeakerChatOptions: () => ({}),
      buildDamageChatRowLabel: engine.buildDamageChatRowLabel,
      buildUnappliedDamageValue: engine.buildUnappliedDamageValue,
      buildActionChatHeader: engine.buildActionChatHeader,
      headChatBlocks: engine.headChatBlocks,
      attachHpChangeDetails: (blocks) => blocks,
      isEntityHpShownToPlayers: () => true,
      pickRowTarget: engine.pickRowTarget,
      buildChatTargetFields: engine.buildChatTargetFields,
      toChatTarget: (entityId, name) => ({ name, entityId }),
      resolvePublicTargetName: (_entityId, name) => name,
      SPELL_NO_TARGETS_LABELS: {
        noTarget: 'цель не выбрана',
        emptyArea: 'в области никого нет',
      },
      SPELL_SUMMARY_LABELS: {},
      DAMAGE_DEDUCTION_LABELS: { header: 'Вычет' },
      buildAttackDamageChatOptions: (_record, blocks) => ({ blocks }),
      chooseAreaTargets: () => Promise.resolve([]),
      resolveGridCellSize: () => 5,
      // Цели нет: урон уходит в чат, приём называет причину
      resolveSelectedAttackTarget: () => null,
      resolveAttackerIgnoredResistances: () => [],
      withSpellActionId: (context) => context,
      withPartTargetPayload: (context) => context,
      isSaveAbility: engine.isSaveAbility,
      getPartKindLabel: (part) => part.label,
      formatTargetGateSuffix: () => '',
      formatDiceBreakdown: engine.formatDiceBreakdown,
      formatDiceFormula: (formula) => formula,
    },
  );
}

/**
 * Бросок атаки окна с его свойствами: карточка броска, которую окно
 * отправляет в чат (`performPartsAttackRoll`), — промахом по КД 30.
 *
 * @param {object} windowProps - свойства открытого окна броска
 * @returns {Promise<object>} блок карточки броска атаки
 */
async function rollAttackCard(windowProps) {
  const cards = [];

  const modalPorts = {
    props: windowProps,
    computed: (getter) => ({
      get value() {
        return getter();
      },
    }),
    bonusValue: { value: 0 },
    currentConditionalBonuses: { value: { attackBonus: 0 } },
    attackRollMode: { value: 'normal' },
    appliedCover: { value: undefined },
    buildAttackFormula: engine.buildAttackFormula,
    performTwoStageAttack: engine.performTwoStageAttack,
    createRollReplay: engine.createRollReplay,
    isKnownAttackHit: engine.isKnownAttackHit,
    chatStore: {
      sendMessage: (_formula, _type, rollData) => {
        cards.push(rollData.block);

        return 'attack-message';
      },
    },
    buildCombatChatOptions: () => ({}),
    finishAttackRoll: () => {},
  };

  modalPorts.attackChatIcon = await loadHandler(
    DICE_ROLL_MODAL_PATH,
    'attackChatIcon',
    modalPorts,
  );

  const performPartsAttackRoll = await loadHandler(
    DICE_ROLL_MODAL_PATH,
    'performPartsAttackRoll',
    modalPorts,
  );

  const params = {
    attackFormula: engine.buildAttackFormula(0, 'normal', []),
    attackModifier: 0,
    targetAc: 30,
    weaponName: windowProps.rollLabel,
    targetActorId: null,
    attackKind: windowProps.incomingAttackType,
    ...modalPorts.attackChatIcon.value,
  };

  const rolls = await engine.rollTwoStageAttack(params, (formula) =>
    Promise.resolve(rollD20(formula)),
  );

  performPartsAttackRoll({}, { params, rolls }, [], undefined);

  return cards[0];
}

/**
 * Настоящие пути безоружного удара клиента на портах теста: удар, «только
 * урон», захват и толчок — до карточек, которые они отправляют в чат.
 * Значок для чата выбирается настоящей функцией на заданной версии
 * контракта хоста.
 *
 * @param {string} version - версия контракта хоста
 * @param {string | null} prefix - префикс принятого набора; `null` — отклонён
 * @returns {Promise<object>} входы удара и то, что ушло в чат
 */
async function loadStrikePaths(version, prefix) {
  registerIcons(prefix);

  const attacker = createActor();
  const windows = [];
  const sent = [];
  const pending = [];

  const chatStore = {
    sendMessage: (_content, _type, rollData, _cardData, options) => {
      sent.push({ rollData, options });

      return 'message';
    },
    // Карточки броска атаки нет — итог уходит отдельной карточкой
    appendToMessage: () => false,
    getSocket: () => ({}),
  };

  const resolveSpellDamageWithParts = await loadPartsResolution(chatStore);

  /** Выбор в окне удара: вариант удара и исход толчка */
  let attackChoice = { rollSwitches: [], inPlace: false };

  const ports = {
    resolveUnarmedStrikeChatIcon: await loadHandler(
      'src/client/composables/unarmedStrikeIcon.ts',
      'resolveUnarmedStrikeChatIcon',
      {
        // Ядро с заданной версией контракта
        resolveSystemChatIcon: (name, fallback) =>
          chatIcons.resolveSystemChatIcon(name, fallback, version),
        ACTION_SHELF_BUTTONS: chatIcons.ACTION_SHELF_BUTTONS,
      },
    ),
    isUnarmedStrikeWeapon: engine.isUnarmedStrikeWeapon,
    isUnarmedManeuver: engine.isUnarmedManeuver,
    isSaveAbility: engine.isSaveAbility,
    getAttackBonusKey: engine.getAttackBonusKey,
    getDamageBonusKey: engine.getDamageBonusKey,
    getAttackFlagCategory: engine.getAttackFlagCategory,
    resolveWeaponSaveDc: engine.resolveWeaponSaveDc,
    buildWeaponRollContext: engine.buildWeaponRollContext,
    withLoadedAmmunition: engine.withLoadedAmmunition,
    // Мешков у бьющего нет: запас боеприпасов — его инвентарь
    buildAmmunitionPool: (_entityId, equipment) => equipment,
    resolveUnarmedManeuverDc: engine.resolveUnarmedManeuverDc,
    buildUnarmedManeuverEffect: engine.buildUnarmedManeuverEffect,
    buildPseudoSpell: engine.buildPseudoSpell,
    UNARMED_STRIKE_ITEM_ID: engine.UNARMED_STRIKE_ITEM_ID,
    UNARMED_STRIKE_MODE_LABELS: engine.UNARMED_STRIKE_MODE_LABELS,
    UNARMED_STRIKE_NAME: engine.UNARMED_STRIKE_NAME,
    UNARMED_MANEUVER_WINDOW_LABELS: {
      title: () => 'Приём',
      rollLabel: () => 'Приём',
      button: { grapple: 'Схватить', shove: 'Толкнуть' },
    },
    resolveEntityStats: (entity) => engine.resolveActorStats(entity),
    collectEffectsWithAuras: () => [],
    calculateWeaponAttackModifier: () => 5,
    resolveTargetedAttackRoll: () => ({
      mode: 'normal',
      reasons: { advantage: [], disadvantage: [] },
    }),
    resolveTargetedCritThreshold: (_attacker, threshold) => threshold,
    resolveWeaponAttackAbility: () => 'strength',
    getWeaponDamageParts: (weapon) => weapon.damageParts ?? [],
    getWeaponPrimaryDamageType: () => undefined,
    isTargetAtFullHp: () => undefined,
    useTargetStore: () => ({
      targetTokenId: null,
      targetActorId: null,
      getTargetActor: () => null,
    }),
    useBonusDamageParts: () => ({
      buildWeaponRollSetup: ({ weapon }) => ({
        baseParts: weapon.damageParts ?? [],
        pseudoSpell: engine.buildPseudoSpell({
          id: weapon.id,
          name: weapon.name,
          rollSource: 'weapon',
          deliveryType: 'melee',
        }),
      }),
      buildTargetHpContext: () => undefined,
      buildTargetTypeContext: () => undefined,
    }),
    buildRollBonusEvaluator: () => () => [],
    useWorldEntities: () => ({ findCurrentDndEntity: () => attacker }),
    openDiceRollWindow: (props) => {
      windows.push(props);

      return 'window';
    },
    runWithWeaponAttackCost: (_entity, _name, _refuse, proceed) =>
      proceed('action'),
    runWeaponAttackChoices: (weapon, _attackerId, proceed) =>
      proceed(weapon, attackChoice),
    prepareAmmunitionShot: (_entity, weapon) => ({ weapon }),
    recordEntityActionSpend: () => {},
    recordEntityFreeStrike: () => {},
    useChatStore: () => chatStore,
    listAttackResolutionEntities: () => [attacker],
    useSpellResolution: () => ({
      resolveSpellDamageWithParts: (...args) => {
        const run = resolveSpellDamageWithParts(...args);

        pending.push(run);

        return run;
      },
    }),
    useWorldStore: () => ({ currentScene: null }),
    DAMAGE_ONLY_ROLL_TITLE_PREFIX: 'Урон: ',
    ACTOR_EQUIPMENT_TAB_LABELS: { attackRollPrefix: 'Атака: ' },
    ACTOR_SPELLS_TAB_LABELS: { attackRoll: 'Бросить атаку' },
    SPELL_DAMAGE_ROLL_BUTTON: 'Бросить урон',
  };

  for (const name of [
    'resolveWeaponChatIcon',
    'applyWeaponAttackParts',
    'openWeaponAttackRoll',
  ]) {
    ports[name] = await loadHandler(WEAPON_ATTACK_PATH, name, ports);
  }

  for (const name of ['buildManeuverSpell', 'openUnarmedManeuverWindow']) {
    ports[name] = await loadHandler(MANEUVER_PATH, name, ports);
  }

  const startWeaponAttack = await loadHandler(
    WEAPON_ATTACK_PATH,
    'startWeaponAttack',
    ports,
  );

  const startWeaponDamageRoll = await loadHandler(
    WEAPON_ATTACK_PATH,
    'startWeaponDamageRoll',
    ports,
  );

  const port = {
    attackerId: attacker.id,
    readAttacker: () => attacker,
    spendAmmunition: () => {},
    refuse: (reason) => assert.fail(reason),
  };

  /**
   * Последнее открытое окно броска.
   *
   * @returns {object} свойства окна
   */
  const lastWindow = () => windows.at(-1);

  return {
    window: lastWindow,
    attack: (weapon) => {
      attackChoice = { rollSwitches: [], inPlace: false };
      startWeaponAttack(weapon, port);
    },
    damageOnly: (weapon) => startWeaponDamageRoll(weapon, port),
    maneuver: (weapon, unarmedMode) => {
      attackChoice = {
        rollSwitches: [],
        inPlace: false,
        unarmedMode,
        shoveOutcome: 'prone',
      };

      startWeaponAttack(weapon, port);
      // Кнопка приёма: бросать нечего, приём ложится разбором удара
      lastWindow().onRoll(0);
    },
    settled: () => Promise.all(pending),
    // Шапки отправленных карточек итога (первый блок каждой)
    sentCards: () => sent.map((message) => message.options?.blocks?.[0]),
    rollAttackCard: () => rollAttackCard(lastWindow()),
  };
}

describe('окно настройки и чат безоружного удара', () => {
  it('[US37] Подпись окна настройки — о разборе в окне', () => {
    const constants = readFileSync(
      join(systemRoot, 'src/client/ui/actor/constants.ts'),
      'utf8',
    );

    // Подписи окна настройки удара: плиток с подсказками в строке удара нет
    const strikeLabels = constants.slice(
      constants.indexOf('export const UNARMED_STRIKE_LABELS'),
      constants.indexOf('export const UNARMED_MANEUVER_WINDOW_LABELS'),
    );

    assert.equal(strikeLabels.includes('подсказке плитки'), false);
    assert.match(strikeLabels, /в разборе атаки и урона в этом окне/u);
  });

  it('[US37] Значок для чата: кулак — на ядре с контрактом 2.3.0+ и принятом наборе, иначе запасной меч', () => {
    registerIcons(SYSTEM_ICON_PREFIX);

    for (const version of ['2.3.0', '2.3.1', '2.10.0', '3.0.0']) {
      assert.equal(
        chatIcons.resolveSystemChatIcon('fist', FALLBACK_ICON, version),
        FIST_ICON,
        version,
      );
    }

    // Старое ядро бракует блок со значком системы целиком — туда меч
    for (const version of ['2.2.0', '2.2.9', '1.9.0']) {
      assert.equal(
        chatIcons.resolveSystemChatIcon('fist', FALLBACK_ICON, version),
        FALLBACK_ICON,
        version,
      );
    }

    // Окна системы рисуют свой значок и на старом ядре: правило — только чата
    assert.equal(chatIcons.resolveUnarmedStrikeIcon(), FIST_ICON);

    // Без версии — контракт того ядра, в котором система запущена
    assert.equal(
      chatIcons.resolveUnarmedStrikeChatIcon(),
      chatIcons.resolveSystemChatIcon(
        'fist',
        FALLBACK_ICON,
        chatIcons.HOST_CONTRACT.contractVersion,
      ),
    );

    // Набор не принят — меча и на новом ядре
    registerIcons(null);

    assert.equal(
      chatIcons.resolveSystemChatIcon('fist', FALLBACK_ICON, '2.3.0'),
      FALLBACK_ICON,
    );
  });

  for (const { version, prefix, expected } of CHAT_ICON_CASES) {
    describe(`[US37] карточки безоружного удара — ядро ${version}, набор ${prefix ?? 'не принят'}`, () => {
      it('бросок атаки: шапка карточки броска', async () => {
        const strike = await loadStrikePaths(version, prefix);

        strike.attack(engine.buildEntityUnarmedStrike(createActor()));

        assert.equal(strike.window().chatIcon, expected);
        assert.equal((await strike.rollAttackCard()).icon, expected);
      });

      it('бросок атаки без карточки броска: отдельная карточка урона', async () => {
        const strike = await loadStrikePaths(version, prefix);

        strike.attack(engine.buildEntityUnarmedStrike(createActor()));
        strike.window().onRollParts([ROLLED_BLUDGEONING_PART]);
        await strike.settled();

        assert.equal(strike.sentCards()[0].icon, expected);
      });

      it('только урон: шапка отдельной карточки урона', async () => {
        const strike = await loadStrikePaths(version, prefix);

        strike.damageOnly(engine.buildEntityUnarmedStrike(createActor()));

        assert.equal(strike.window().attackModifier, undefined);

        strike.window().onRollParts([ROLLED_BLUDGEONING_PART]);
        await strike.settled();

        const [card] = strike.sentCards();

        assert.equal(card.icon, expected);
        assert.equal(card.title, engine.UNARMED_STRIKE_NAME);
        assert.equal(card.rows?.length, 1);
      });

      for (const maneuver of ['grapple', 'shove']) {
        it(`${maneuver === 'grapple' ? 'захват' : 'толчок'}: шапка карточки приёма`, async () => {
          const strike = await loadStrikePaths(version, prefix);

          strike.maneuver(
            engine.buildEntityUnarmedStrike(createActor()),
            maneuver,
          );

          await strike.settled();

          const [card] = strike.sentCards();

          assert.equal(card.icon, expected);

          assert.equal(
            card.title,
            engine.buildUnarmedManeuverEffect(maneuver, 'prone').name,
          );
        });
      }
    });
  }

  it('[US37] Оружие — значки прежние: меч в карточке броска, без значка в отдельной карточке урона', async () => {
    const strike = await loadStrikePaths('2.3.0', SYSTEM_ICON_PREFIX);

    const sword = {
      id: 'sword',
      name: 'Длинный меч',
      type: 'weapon',
      rangeType: 'melee',
      damageParts: [{ formula: '1к8', type: 'slashing' }],
    };

    strike.attack(sword);

    assert.equal(strike.window().chatIcon, undefined);
    assert.equal((await strike.rollAttackCard()).icon, 'tabler:sword');

    strike.damageOnly(sword);
    strike.window().onRollParts([ROLLED_BLUDGEONING_PART]);
    await strike.settled();

    assert.equal('icon' in strike.sentCards()[0], false);
  });
});

/** Помощник окна броска: открытие, проверка перед броском, отказ в окне */
const DICE_WINDOW_PATH = 'src/client/composables/diceRollWindow.ts';

/** Отказ действия: уведомление и строка в окне броска */
const ACTION_REFUSAL_PATH = 'src/client/composables/actionRefusal.ts';

/** Цена удара оружием и её трата */
const ACTION_SPEND_PATH = 'src/client/composables/actionSpend.ts';

/**
 * Удар оружием настоящими путями клиента: цена удара при открытии
 * (`runWithWeaponAttackCost`), окно броска с расходом удара
 * (`openDiceRollWindow`) и отказ (`refuseWeaponAttack` → `refuseAction` →
 * `showRefusalInRollWindow`). Окна удара и приёма открываются тем же
 * помощником окна, что у листа; бросок — проверкой окна перед броском.
 *
 * @param {object} attacker - кто бьёт
 * @returns {Promise<object>} удар, мир, окна, расход и отказы
 */
async function loadDecidedStrikePaths(attacker) {
  const world = new Map([[attacker.id, attacker]]);
  const windows = [];
  const questions = [];
  const refusals = [];
  const spent = [];
  const toasts = [];

  let attackChoice = { rollSwitches: [], inPlace: false };

  const ports = {
    ...engine,
    checkingWindowId: null,
    sourceWindows: new Map(),
    REFUSAL_PROP: 'refusal',
    DICE_ROLL_MODAL: 'DiceRollModal',
    CLOSE_LISTENER_PROP: 'onUpdate:open',
    DICE_ROLL_MODAL_KEY_PREFIX: 'roll',
    EFFECT_QUESTION_PROMPT_MODAL: 'EffectQuestionPromptModal',
    WEAPON_ATTACK_COST_PROMPT_LABELS: {
      questionSuffix: '?',
      bonus: 'Бонусным действием',
      chatSuffix: ' — бонусным действием',
    },
    ACTION_REFUSAL_LABELS: { sourceSeparator: ': ' },
    ACTOR_EQUIPMENT_TAB_LABELS: { attackBlockedTitle: 'Сейчас не ударить' },
    generateId: (prefix) => `${prefix}-${windows.length}`,
    useModalManager: () => ({
      openModal: (name, props) => {
        if (name === 'DiceRollModal') {
          windows.push(props);
        } else {
          questions.push(props);
        }

        return `modal-${windows.length}`;
      },
      getModal: () => undefined,
      closeModal: () => {},
      updateModalProps: (_modalId, props) => refusals.push(props.refusal),
    }),
    useSystemToastStore: () => ({ add: (toast) => toasts.push(toast) }),
    useChatStore: () => ({ sendMessage: () => {} }),
    refuseWhileSheetEditing: () => false,
    refuseWhilePaused: () => false,
    isEntityOwnTurn: () => true,
    isEntityInCombat: () => true,
    listAmbientEffects: () => [],
    useWorldEntities: () => ({
      findCurrentDndEntity: (entityId) => world.get(entityId),
    }),
    warnOpportunityAttack: () => {},
    prepareAmmunitionShot: (_entity, weapon) => ({ weapon }),
    useTargetStore: () => ({ targetTokenId: null }),
    recordEntityActionSpend: (_entityId, cost) => spent.push(`turn:${cost}`),
    recordEntityFreeStrike: () => spent.push('free'),
    applyWeaponAttackParts: () => {},
    resolveWeaponChatIcon: () => undefined,
    runWeaponAttackChoices: (weapon, _attackerId, proceed) =>
      proceed(weapon, attackChoice),
  };

  for (const name of [
    'showRefusalInRollWindow',
    'commitRoll',
    'buildRollGuards',
    'findOpenSourceWindow',
    'closeRollWindow',
    'openDiceRollWindow',
  ]) {
    ports[name] = await loadHandler(DICE_WINDOW_PATH, name, ports);
  }

  for (const name of ['refuseAction', 'refuseWeaponAttack']) {
    ports[name] = await loadHandler(ACTION_REFUSAL_PATH, name, ports);
  }

  ports.runWithWeaponAttackCost = await loadHandler(
    ACTION_SPEND_PATH,
    'runWithWeaponAttackCost',
    ports,
  );

  // Окно удара и окно приёма — настоящий помощник окна с расходом удара
  const openStrikeWindow = (_weapon, _attacker, _port, options) =>
    ports.openDiceRollWindow({}, { commit: options.commit });

  ports.openWeaponAttackRoll = openStrikeWindow;
  ports.openUnarmedManeuverWindow = openStrikeWindow;

  const startWeaponAttack = await loadHandler(
    WEAPON_ATTACK_PATH,
    'startWeaponAttack',
    ports,
  );

  const port = {
    attackerId: attacker.id,
    readAttacker: () => world.get(attacker.id),
    spendAmmunition: () => spent.push('ammo'),
    refuse: ports.refuseWeaponAttack,
  };

  return {
    world,
    windows,
    questions,
    refusals,
    spent,
    toasts,
    /**
     * Удар: открывает окно (или вопрос о цене).
     *
     * @param {object} weapon - чем бьют
     * @param {object} [choice] - выбор перед ударом (приём)
     */
    strike: (weapon, choice = { rollSwitches: [], inPlace: false }) => {
      attackChoice = choice;
      startWeaponAttack(weapon, port);
    },
    /**
     * Нажатие «Бросить» в последнем окне.
     *
     * @returns {boolean} пошёл ли бросок
     */
    roll: () => confirmRoll(windows.at(-1)),
    /**
     * Меняет бьющего в мире, пока окно стоит.
     *
     * @param {Function} change - новая сущность от прежней
     */
    change: (change) => world.set(attacker.id, change(world.get(attacker.id))),
  };
}

/**
 * Бьющий с эффектами сверх своих.
 *
 * @param {object} entity - бьющий
 * @param {object[]} effects - добавленные эффекты
 * @returns {object} новая сущность
 */
function withEffects(entity, effects) {
  return {
    ...entity,
    activeEffects: [...(entity.activeEffects ?? []), ...effects],
  };
}

/** «Недееспособный» — состояние шаблоном системы */
function incapacitated() {
  return engine.buildConditionActiveEffect(engine.INCAPACITATED_CONDITION_KEY);
}

describe('удар из уже открытого окна перепроверяет запреты при броске', () => {
  it('[US43] «Недееспособный», пока окно стоит: бросок отказывает в окне и ничего не тратит — мечом, кулаком и приёмом', async () => {
    for (const [weapon, choice] of [
      [LONGSWORD, undefined],
      [engine.buildUnarmedStrikeWeapon(createActor()), undefined],
      [
        engine.buildUnarmedStrikeWeapon(createActor()),
        { rollSwitches: [], inPlace: false, unarmedMode: 'grapple' },
      ],
    ]) {
      const paths = await loadDecidedStrikePaths(createActor());

      paths.strike(weapon, choice);
      assert.equal(paths.windows.length, 1, weapon.name);

      paths.change((entity) => withEffects(entity, [incapacitated()]));

      // Два нажатия подряд — оба отказывают, удара нет
      assert.equal(paths.roll(), false);
      assert.equal(paths.roll(), false);
      assert.deepEqual(paths.spent, []);

      // Причина — в самом окне, тем же текстом, что у отказа при открытии
      assert.equal(paths.refusals.length, 2);
      assert.equal(paths.refusals[0].title, 'Сейчас не ударить');
      assert.match(paths.refusals[0].description, /^Действие недоступно: /u);

      // Новое окно с тем же состоянием не открывается — правило одно
      paths.strike(weapon, choice);
      assert.equal(paths.windows.length, 1);

      assert.equal(
        paths.toasts.at(-1).description,
        paths.refusals[0].description,
      );
    }
  });

  it('[US43] без новых запретов бросок идёт и тратит ход один раз; попадание и урон — один бросок окна', async () => {
    const paths = await loadDecidedStrikePaths(createActor());

    paths.strike(LONGSWORD);

    assert.equal(paths.roll(), true);
    assert.deepEqual(paths.spent, ['turn:action']);

    // Повторная проверка того же окна (урон после попадания идёт тем же
    // броском) хода снова не тратит и сама себя не запрещает
    assert.equal(paths.roll(), true);
    assert.deepEqual(paths.spent, ['turn:action']);
    assert.deepEqual(paths.refusals, []);
  });

  it('[US43] «одна атака за ход»: удар, объявленный бонусным действием, отказывает, если бонусное ушло другим окном', async () => {
    const maim = createEffect('Изувечен', {
      flags: [engine.ACTION_RESTRICTION_FLAGS.oneAttackPerAction],
    });

    const fighter = createActor({ activeEffects: [maim] });

    fighter.system.effectUsage = engine.recordActionSpend(fighter, 'action', {
      attack: true,
    });

    const paths = await loadDecidedStrikePaths(fighter);

    paths.strike(LONGSWORD);

    // Атака действием уже была — бьющего спрашивают о бонусном действии
    const [question] = paths.questions;

    question.onAnswer(engine.WEAPON_DECLARED_ATTACK_COST);
    assert.equal(paths.windows.length, 1);

    // Пока окно стояло, бонусное действие ушло другим окном
    paths.change((entity) =>
      engine.withTriggerUsage(
        entity,
        engine.recordActionSpend(entity, 'bonus'),
      ),
    );

    assert.equal(paths.roll(), false);
    assert.deepEqual(paths.spent, []);

    assert.equal(
      paths.refusals[0].description,
      'Бонусное действие недоступно: уже потрачено в этом ходу',
    );
  });

  it('[US43] удар из запаса «Шквала»: недееспособный и опустевший запас — отказ в окне; иначе тратится единица запаса', async () => {
    const pooled = () => withEffects(monk({ level: 5 }), [flurryPool()]);

    const paths = await loadDecidedStrikePaths(pooled());
    const fist = engine.buildUnarmedStrikeWeapon(pooled());

    paths.strike(fist);
    paths.change((entity) => withEffects(entity, [incapacitated()]));

    assert.equal(paths.roll(), false);
    assert.match(paths.refusals[0].description, /^Действие недоступно: /u);

    // Запас этого хода ушёл другим окном
    const drained = await loadDecidedStrikePaths(pooled());

    drained.strike(fist);

    drained.change((entity) => {
      const strikes = engine.resolveUnarmedFreeStrikesLeft(entity);

      return Array.from({ length: strikes }).reduce(
        (current) =>
          engine.withTriggerUsage(
            current,
            engine.recordUnarmedFreeStrike(current),
          ),
        entity,
      );
    });

    assert.equal(drained.roll(), false);

    assert.match(
      drained.refusals[0].description,
      /запас ударов этого хода исчерпан/u,
    );

    const free = await loadDecidedStrikePaths(pooled());

    free.strike(fist);
    assert.equal(free.roll(), true);
    assert.deepEqual(free.spent, ['free']);
  });
});

describe('эффект «до хода» после удалённого боя', () => {
  /** Игровое время сверки, секунды */
  const CLOCK = 1000;

  /**
   * Контекст сверки по часам: участник ли сущность идущего боя.
   *
   * @param {boolean} inCombat - идёт ли бой с ней
   * @returns {object} контекст ядра
   */
  const clockContext = (inCombat) => ({ isInCombat: () => inCombat });

  it('[US44] «Шквал ударов», наложенный в бою: бой удалён посреди хода — эффект снимается первой же сверкой, удары вне боя — не из запаса', () => {
    const system = new engine.Dnd5eVttSystem();
    const fighter = withEffects(monk({ level: 5 }), [flurryPool()]);

    // В бою эффект ждёт границы хода — часы его не ведут, только отмечают
    assert.equal(
      system.expireTimedEffects(fighter, CLOCK, clockContext(true)).changed,
      true,
    );

    assert.equal(fighter.activeEffects[0].turnWaitedInCombat, true);
    assert.equal(fighter.activeEffects[0].duration.expiresAt, undefined);

    // Повторная сверка в бою ничего не меняет
    assert.equal(
      system.expireTimedEffects(fighter, CLOCK, clockContext(true)).changed,
      false,
    );

    assert.equal(engine.resolveUnarmedFreeStrikesLeft(fighter) > 0, true);

    // Бой удалён: граница хода так и не пришла — эффект кончается с боем
    assert.equal(
      system.expireTimedEffects(fighter, CLOCK, clockContext(false)).changed,
      true,
    );

    assert.deepEqual(fighter.activeEffects, []);
    assert.equal(engine.resolveUnarmedFreeStrikesLeft(fighter, [], false), 0);

    assert.equal(
      engine.planWeaponAttack(fighter, true, [], {
        unarmed: true,
        inCombat: false,
      }).freeStrike,
      undefined,
    );
  });

  it('[US44] эффект «до хода», наложенный вне боя, по-прежнему идёт по часам; новое наложение снимает отметку прошлого боя', () => {
    const system = new engine.Dnd5eVttSystem();
    const outside = withEffects(monk({ level: 5 }), [flurryPool()]);

    system.expireTimedEffects(outside, CLOCK, clockContext(false));

    const [running] = outside.activeEffects;

    assert.equal(running.turnWaitedInCombat, undefined);
    assert.equal(typeof running.duration.expiresAt, 'number');

    // Срок по часам вышел — снимается, как раньше
    system.expireTimedEffects(
      outside,
      running.duration.expiresAt,
      clockContext(false),
    );

    assert.deepEqual(outside.activeEffects, []);

    // Отметка ожидания в бою не переживает новое наложение
    const stamped = engine.stampTurnDuration(
      { ...flurryPool(), turnWaitedInCombat: true },
      { carrierId: 'monk', activeTurnActorId: null },
    );

    assert.equal(stamped.turnWaitedInCombat, undefined);
  });

  it('[US44] переключатель («Ярость») и выключенный эффект боем не снимаются — их срок ведёт не часы', () => {
    const system = new engine.Dnd5eVttSystem();

    const rage = createEffect('Ярость', {
      duration: { type: 'turn', turnAnchor: 'carrier', turnTiming: 'end' },
      activation: { mode: 'toggle' },
    });

    const fighter = withEffects(monk(), [rage]);

    system.expireTimedEffects(fighter, CLOCK, clockContext(true));
    system.expireTimedEffects(fighter, CLOCK, clockContext(false));

    assert.equal(fighter.activeEffects.length, 1);
    assert.equal(fighter.activeEffects[0].turnWaitedInCombat, undefined);
  });
});
