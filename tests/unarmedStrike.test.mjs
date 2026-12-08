import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, it } from 'vitest';

import { systemRoot } from './helpers/engineBundle.mjs';
import { loadHandler } from './helpers/sourceHandler.mjs';
import {
  change,
  createActor,
  createCreature,
  createEffect,
  engine,
} from './scenarios/_fixtures.mjs';

/**
 * Безоружный удар (этап 1): «виртуальное оружие» движка, отданное общему
 * пути удара оружием, — числа атаки и урона, владение, вид атаки событий,
 * замены оружия от эффектов и Скрытая атака.
 */

/** Сила 16 — модификатор +3 */
const STRENGTH = 16;
const STRENGTH_MODIFIER = 3;

/**
 * Персонаж без владений оружием, Сила 16.
 *
 * @param {object[]} [activeEffects] - эффекты персонажа
 * @returns {object} персонаж
 */
function brawler(activeEffects = []) {
  const actor = createActor({ activeEffects });

  actor.system.abilities.strength = STRENGTH;

  actor.system.proficiencies = {
    ...actor.system.proficiencies,
    weapons: [],
  };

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

describe('безоружный удар: оружие движка', () => {
  it('постоянный id, количество 1, без свойств, приёма и боеприпасов', () => {
    const first = engine.buildUnarmedStrikeWeapon();
    const second = engine.buildUnarmedStrikeWeapon();

    assert.equal(first.id, engine.UNARMED_STRIKE_ITEM_ID);
    assert.equal(first.id, second.id, 'повторный удар — то же окно броска');
    assert.notEqual(first, second, 'каждый раз новый объект');
    assert.equal(first.name, 'Безоружный удар');
    assert.equal(first.type, 'weapon');
    assert.equal(first.rangeType, 'melee');
    assert.ok(first.quantity >= 1);
    assert.deepEqual(first.weaponProperties, []);
    assert.equal(first.mastery, undefined);
    assert.equal(first.ammunitionType, undefined);
    assert.equal(engine.isUnarmedStrikeWeapon(first), true);
    assert.equal(engine.isUnarmedStrikeWeapon(LONGSWORD), false);
  });

  it('атака = Сила + мастерство, владение есть без владений оружием', () => {
    const actor = brawler();
    const stats = engine.resolveActorStats(actor);
    const weapon = engine.buildUnarmedStrikeWeapon();

    assert.equal(engine.resolveWeaponProficiency(actor, weapon), true);
    assert.equal(engine.resolveWeaponProficiency(actor, LONGSWORD), false);

    assert.equal(
      engine.calculateWeaponAttackModifier(actor, weapon, stats),
      STRENGTH_MODIFIER + engine.getEntityProficiencyBonus(actor, stats),
    );

    assert.equal(
      engine.resolveWeaponAttackAbility(actor, weapon, stats),
      'strength',
    );
  });

  it('урон 1 + Сила, дробящий', () => {
    const actor = brawler();
    const stats = engine.resolveActorStats(actor);
    const weapon = engine.buildUnarmedStrikeWeapon();

    assert.equal(engine.formatWeaponDamageFormula(weapon, stats), '1');

    assert.equal(
      engine.calculateWeaponDamageModifier(actor, weapon, stats),
      STRENGTH_MODIFIER,
    );

    assert.equal(
      engine.getWeaponPrimaryDamageType(weapon, stats),
      'bludgeoning',
    );

    // Сила вливается в первую часть урона тем же правилом, что у оружия
    assert.deepEqual(
      engine
        .withFlatDamageBonus(
          engine.getWeaponDamageParts(weapon, stats),
          engine.calculateWeaponDamageModifier(actor, weapon, stats),
        )
        .map((part) => part.formula),
      ['1@dmg.bludgeoning+3'],
    );
  });

  it('существо бьёт тем же ударом: Сила + бонус мастерства по опасности', () => {
    const wolf = createCreature();

    wolf.system.abilities.strength = STRENGTH;

    const stats = engine.resolveActorStats(wolf);
    const weapon = engine.buildUnarmedStrikeWeapon();

    assert.equal(
      engine.calculateWeaponAttackModifier(wolf, weapon, stats),
      STRENGTH_MODIFIER + engine.getEntityProficiencyBonus(wolf, stats),
    );
  });
});

describe('безоружный удар: вид атаки событий', () => {
  it('melee + unarmed без weapon; обычная атака — как была', () => {
    assert.deepEqual(engine.toTriggerAttackKinds('melee', { unarmed: true }), [
      'melee',
      'unarmed',
    ]);

    assert.deepEqual(engine.toTriggerAttackKinds('melee'), ['melee', 'weapon']);

    assert.deepEqual(engine.toTriggerAttackKinds('spell', { unarmed: true }), [
      'spell',
    ]);

    const hero = brawler();

    const attack = {
      kinds: engine.toTriggerAttackKinds('melee', { unarmed: true }),
    };

    assert.equal(
      engine.isTriggerConditionMet(
        hero,
        { condition: 'attack.kind === "unarmed"' },
        { attack },
      ),
      true,
    );

    assert.equal(
      engine.isTriggerConditionMet(
        hero,
        { condition: 'attack.kind === "weapon"' },
        { attack },
      ),
      false,
    );
  });

  it('признак доходит от окна броска до срабатываний', async () => {
    const hero = brawler();
    const seen = [];

    const ports = {
      findDndWorldEntity: () => hero,
      listAttackTargetIds: () => [],
      runAttackRollTriggers: (_entity, _role, data) => {
        seen.push(data.attack?.kinds);

        return { changed: false };
      },
      listHeldAttackEffects: () => [],
      cloneEntityData: (value) => structuredClone(value),
      toTriggerAttackKinds: engine.toTriggerAttackKinds,
      isEntityInCombat: () => false,
      resolveActiveTurnActorId: () => null,
      resolveCombatRound: () => undefined,
      resolveClientSceneSight: () => undefined,
      changeEntityCombatState: (_entityId, update) => update(hero),
      TRIGGER_EVENTS_LOG_PREFIX: '[test]',
      console,
      Map,
    };

    const path = 'src/client/composables/useEffectTriggerEvents.ts';

    ports.settleAttackRollSide = await loadHandler(
      path,
      'settleAttackRollSide',
      ports,
    );

    const dispatch = await loadHandler(
      path,
      'dispatchAttackRollTriggers',
      ports,
    );

    dispatch(hero.id, {
      projectile: false,
      rollMode: 'normal',
      attackType: 'melee',
      unarmed: true,
    });

    dispatch(hero.id, {
      projectile: false,
      rollMode: 'normal',
      attackType: 'melee',
    });

    assert.deepEqual(JSON.parse(JSON.stringify(seen)), [
      ['melee', 'unarmed'],
      ['melee', 'weapon'],
    ]);

    // Окно броска получает признак от удара оружием и отдаёт его дальше
    const roll = readFileSync(
      join(systemRoot, 'src/client/composables/weaponAttackRoll.ts'),
      'utf8',
    );

    const modal = readFileSync(
      join(systemRoot, 'src/client/ui/actor/DiceRollModal.vue'),
      'utf8',
    );

    assert.match(roll, /unarmedAttack: isUnarmedStrikeWeapon\(weapon\)/u);
    assert.match(modal, /unarmed: props\.unarmedAttack/u);
  });
});

describe('безоружный удар: замены оружия от эффектов', () => {
  /**
   * Эффект с заменой кости урона.
   *
   * @param {string} [condition] - условие строки
   * @returns {object} эффект
   */
  const diceOverride = (condition) =>
    createEffect('Замена кости', {
      changes: [
        change('weapon.damageDice', '1к10', {
          mode: 'override',
          ...(condition ? { condition } : {}),
        }),
      ],
    });

  it('замена без фильтра меняет оружие, но не кулак', () => {
    const actor = brawler([diceOverride()]);
    const stats = engine.resolveActorStats(actor);

    assert.equal(engine.formatWeaponDamageFormula(LONGSWORD, stats), '1к10');

    assert.equal(
      engine.formatWeaponDamageFormula(
        engine.buildUnarmedStrikeWeapon(),
        stats,
      ),
      '1',
    );
  });

  it('замена с видом unarmed-strike меняет кость кулака, а меч не трогает', () => {
    const actor = brawler([
      diceOverride('weapon.baseType === "unarmed-strike"'),
    ]);

    const stats = engine.resolveActorStats(actor);

    assert.equal(
      engine.formatWeaponDamageFormula(
        engine.buildUnarmedStrikeWeapon(),
        stats,
      ),
      '1к10',
    );

    assert.equal(engine.formatWeaponDamageFormula(LONGSWORD, stats), '1к8');
  });
});

describe('безоружный удар: Скрытая атака', () => {
  it('не предлагается даже с преимуществом', () => {
    const sneak = createEffect('Скрытая атака', {
      changes: [
        change(
          engine.SNEAK_ATTACK_DAMAGE_KEY,
          engine.SNEAK_ATTACK_DICE_FORMULA.replace('@classLevel', '5'),
          { condition: engine.SNEAK_ATTACK_CONDITION },
        ),
      ],
    });

    const weapon = engine.buildUnarmedStrikeWeapon();

    const formulaContext = {
      abilities: {},
      prof: 3,
      level: 5,
      classLevel: 5,
      movement: { walk: 30, swim: 0, fly: 0, climb: 0, burrow: 0 },
    };

    /**
     * Бросок с преимуществом этим оружием.
     *
     * @param {string[]} properties - свойства оружия
     * @returns {object} контекст броска
     */
    const rollWith = (properties) => ({
      hasAdvantage: true,
      hasDisadvantage: false,
      itemId: weapon.id,
      weaponProperties: properties,
      weaponRangeType: weapon.rangeType,
    });

    assert.equal(
      engine.resolveSneakAttack(
        [sneak],
        rollWith(weapon.weaponProperties),
        formulaContext,
      ),
      undefined,
    );

    assert.notEqual(
      engine.resolveSneakAttack([sneak], rollWith(['finesse']), formulaContext),
      undefined,
      'с фехтовальным оружием та же Скрытая атака есть',
    );
  });
});

/**
 * Безоружный удар (этап 2): свои бонусы к атаке и к урону хранятся в
 * системных данных сущности и ложатся в свои бонусы оружия удара.
 */

/**
 * Свой бонус в записи сущности.
 *
 * @param {string} id - id строки
 * @param {object} [fields] - поля, отличные от «+1 числом»
 * @returns {object} свой бонус
 */
function bonus(id, fields = {}) {
  return {
    id,
    kind: 'flat',
    ability: 'strength',
    value: 1,
    label: '',
    ...fields,
  };
}

describe('безоружный удар: хранение настройки', () => {
  it('нет поля, не запись или пустые списки — настройки нет', () => {
    assert.equal(engine.parseUnarmedStrikeSettings(undefined), undefined);
    assert.equal(engine.parseUnarmedStrikeSettings('мусор'), undefined);

    assert.equal(
      engine.parseUnarmedStrikeSettings({
        attackBonuses: [],
        damageBonuses: 'не список',
      }),
      undefined,
    );
  });

  it('испорченные строки отбрасываются поштучно', () => {
    const parsed = engine.parseUnarmedStrikeSettings({
      attackBonuses: [bonus('a1'), { id: 'broken', kind: 'magic' }, 42],
      damageBonuses: [bonus('d1', { kind: 'ability', ability: 'dexterity' })],
      extra: 'чужое поле',
    });

    assert.deepEqual(parsed, {
      attackBonuses: [bonus('a1')],
      damageBonuses: [bonus('d1', { kind: 'ability', ability: 'dexterity' })],
    });
  });

  it('пустая настройка не пишется; бонусы чистятся к записи', () => {
    assert.equal(
      engine.toStoredUnarmedStrikeSettings({
        attackBonuses: [],
        damageBonuses: [],
      }),
      undefined,
    );

    assert.deepEqual(
      engine.toStoredUnarmedStrikeSettings({
        attackBonuses: [bonus('a1', { value: 99, label: '  Перчатки  ' })],
        damageBonuses: [bonus('d1', { value: Number.NaN })],
      }),
      {
        attackBonuses: [
          bonus('a1', { value: engine.CUSTOM_BONUS_MAX, label: 'Перчатки' }),
        ],
        damageBonuses: [bonus('d1', { value: 0 })],
      },
    );
  });
});

describe('безоружный удар: свои бонусы в счёте', () => {
  it('без настройки удар сущности считает как раньше', () => {
    const actor = brawler();
    const stats = engine.resolveActorStats(actor);
    const weapon = engine.buildEntityUnarmedStrike(actor);

    assert.equal(weapon.attackCustomBonuses, undefined);
    assert.equal(weapon.damageCustomBonuses, undefined);

    assert.equal(
      engine.calculateWeaponAttackModifier(actor, weapon, stats),
      engine.calculateWeaponAttackModifier(
        actor,
        engine.buildUnarmedStrikeWeapon(),
        stats,
      ),
    );

    assert.equal(
      engine.calculateWeaponDamageModifier(actor, weapon, stats),
      STRENGTH_MODIFIER,
    );
  });

  it('бонусы персонажа идут в атаку и урон и в разбор с пометкой', () => {
    const actor = brawler();

    actor.system.unarmedStrikeSettings = {
      attackBonuses: [bonus('a1', { value: 2, label: 'Перчатки' })],
      damageBonuses: [
        bonus('d1', { kind: 'proficiency' }),
        bonus('d2', { value: 1 }),
      ],
    };

    const stats = engine.resolveActorStats(actor);
    const weapon = engine.buildEntityUnarmedStrike(actor);
    const proficiency = engine.getEntityProficiencyBonus(actor, stats);

    assert.equal(
      engine.calculateWeaponAttackModifier(actor, weapon, stats),
      STRENGTH_MODIFIER + proficiency + 2,
    );

    assert.equal(
      engine.calculateWeaponDamageModifier(actor, weapon, stats),
      STRENGTH_MODIFIER + proficiency + 1,
    );

    const attackCustom = engine
      .describeWeaponAttack(actor, weapon, stats)
      .find((part) => part.key === 'custom-a1');

    assert.deepEqual(
      { label: attackCustom?.label, value: attackCustom?.value },
      { label: 'Перчатки', value: 2 },
    );

    const damageLabels = engine
      .describeWeaponDamage(actor, weapon, stats)
      .filter((part) => part.key.startsWith('custom-'))
      .map((part) => [part.label, part.value]);

    assert.deepEqual(damageLabels, [
      [engine.WEAPON_MODIFIER_PART_LABELS.customUnnamed, proficiency],
      [engine.WEAPON_MODIFIER_PART_LABELS.customUnnamed, 1],
    ]);
  });

  it('существо читает тот же формат', () => {
    const wolf = createCreature();

    wolf.system.abilities.strength = STRENGTH;

    wolf.system.unarmedStrikeSettings = {
      attackBonuses: [bonus('a1', { value: 3 })],
      damageBonuses: [],
    };

    const stats = engine.resolveActorStats(wolf);

    assert.equal(
      engine.calculateWeaponAttackModifier(
        wolf,
        engine.buildEntityUnarmedStrike(wolf),
        stats,
      ),
      STRENGTH_MODIFIER + engine.getEntityProficiencyBonus(wolf, stats) + 3,
    );
  });

  it('удар не делит бонусы с записью: правка оружия не трогает сущность', () => {
    const actor = brawler();
    const stored = bonus('a1');

    actor.system.unarmedStrikeSettings = {
      attackBonuses: [stored],
      damageBonuses: [],
    };

    const weapon = engine.buildEntityUnarmedStrike(actor);

    assert.notEqual(weapon.attackCustomBonuses[0], stored);
  });
});

describe('безоружный удар: один вход у полки и листа', () => {
  it('полка, вкладка листа и окно собирают удар движком сущности', () => {
    /**
     * Исходник клиента.
     *
     * @param {string} path - путь от корня системы
     * @returns {string} текст файла
     */
    const read = (path) => readFileSync(join(systemRoot, path), 'utf8');

    const shelf = read('src/client/composables/unarmedStrikeAction.ts');
    const tab = read('src/client/ui/actor/tabs/ActorEquipmentTab.vue');
    const modal = read('src/client/ui/actor/UnarmedStrikeModal.vue');

    assert.doesNotMatch(shelf, /buildUnarmedStrikeWeapon\(/u);
    assert.match(shelf, /buildEntityUnarmedStrike\(entity\)/u);
    assert.match(tab, /buildEntityUnarmedStrike\(props\.entity\)/u);

    // Окно считает черновик тем же сборщиком удара — по своим бонусам
    assert.match(modal, /buildUnarmedStrikeWeapon\(\{/u);
    assert.match(modal, /toStoredUnarmedStrikeSettings\(/u);
  });
});
