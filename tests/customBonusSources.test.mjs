import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { createActor, createCreature, engine } from './scenarios/_fixtures.mjs';

/**
 * Свои бонусы «от чего угодно» (этап 4): источники «Навык», «Хиты»,
 * «Уровень персонажа», «Уровень класса» и «Формула» — формулы одного
 * вычислителя, таблица доступности по окнам, хранение и отсев мусора, счёт в
 * атаке и уроне оружия и безоружного удара.
 */

/** Сила 16 — модификатор +3 */
const STRENGTH = 16;

/** Уровни персонажа: воин 3 и псионик 2 — всего 5 */
const FIGHTER_LEVEL = 3;
const PSI_LEVEL = 2;
const TOTAL_LEVEL = FIGHTER_LEVEL + PSI_LEVEL;

/** Хиты персонажа: текущие, максимум, временные */
const HP_CURRENT = 17;
const HP_MAX = 30;
const HP_TEMP = 4;

/**
 * Класс листа с полями, нужными пайплайну.
 *
 * @param {string} classKey - ключ класса
 * @param {string} className - название
 * @param {number} level - уровень в классе
 * @returns {object} запись класса
 */
function classEntry(classKey, className, level) {
  return {
    classKey,
    className,
    level,
    subclassKey: null,
    hitDie: 10,
    hitDiceUsed: 0,
    hitPointsGained: [],
    chosenSkills: [],
    featureChoices: {},
  };
}

/**
 * Персонаж-мультиклассер с хитами и владением Атлетикой.
 *
 * @returns {object} персонаж
 */
function hero() {
  const actor = createActor();

  actor.system.abilities.strength = STRENGTH;

  actor.system.classes = [
    classEntry('fighter', 'Воин', FIGHTER_LEVEL),
    classEntry('psi-warrior', 'Псионик', PSI_LEVEL),
  ];

  actor.system.hitPoints = { current: HP_CURRENT, max: HP_MAX, temp: HP_TEMP };

  actor.system.proficiencies = {
    ...actor.system.proficiencies,
    skills: { ...actor.system.proficiencies?.skills, athletics: 'proficient' },
  };

  return actor;
}

/**
 * Свой бонус-формула.
 *
 * @param {string} id - идентификатор
 * @param {string} formula - формула
 * @param {object} [fields] - прочие поля
 * @returns {object} бонус
 */
function formulaBonus(id, formula, fields = {}) {
  return {
    id,
    kind: 'formula',
    ability: 'strength',
    value: 0,
    label: '',
    formula,
    ...fields,
  };
}

/**
 * Вклад своего бонуса в атаку и урон оружия: разница с тем же оружием без
 * бонуса.
 *
 * @param {object} actor - владелец
 * @param {object} weapon - оружие без своих бонусов
 * @param {object} bonus - свой бонус
 * @returns {{attack: number, damage: number}} вклад в атаку и урон
 */
function weaponContribution(actor, weapon, bonus) {
  const stats = engine.resolveActorStats(actor);

  const withBonus = {
    ...weapon,
    attackCustomBonuses: [bonus],
    damageCustomBonuses: [bonus],
  };

  return {
    attack:
      engine.calculateWeaponAttackModifier(actor, withBonus, stats)
      - engine.calculateWeaponAttackModifier(actor, weapon, stats),
    damage:
      engine.calculateWeaponDamageModifier(actor, withBonus, stats)
      - engine.calculateWeaponDamageModifier(actor, weapon, stats),
  };
}

/** Длинный меч персонажа */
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

describe('свои бонусы: новые токены формул', () => {
  it('@hp.value и @hp.max читают запись листа, @hp.temp — как раньше', () => {
    const context = engine.buildFormulaContext(hero());

    assert.equal(engine.evaluateFormula('@hp.value', context), HP_CURRENT);
    assert.equal(engine.evaluateFormula('@hp.max', context), HP_MAX);
    assert.equal(engine.evaluateFormula('@hp.temp', context), HP_TEMP);
  });

  it('@classLevel.<класс> — уровень в названном классе, дефис пишется _', () => {
    const context = engine.buildFormulaContext(hero());

    assert.equal(
      engine.evaluateFormula('@classLevel.fighter', context),
      FIGHTER_LEVEL,
    );

    assert.equal(
      engine.evaluateFormula('@classLevel.psi_warrior', context),
      PSI_LEVEL,
    );

    assert.equal(engine.evaluateFormula('@classLevel.wizard', context), 0);
    assert.equal(engine.toFormulaClassKey('psi-warrior'), 'psi_warrior');

    // Старый `@classLevel` без ключа считает как раньше — общий уровень
    assert.equal(engine.evaluateFormula('@classLevel', context), TOTAL_LEVEL);
  });

  it('@skill.<навык> без итогов навыков — ошибка, с итогами — число', () => {
    const context = engine.buildFormulaContext(hero());

    assert.throws(() => engine.evaluateFormula('@skill.athletics', context));
    assert.throws(() => engine.evaluateFormula('@skill.flying', context));

    assert.equal(
      engine.evaluateFormula('@skill.athletics + 1', {
        ...context,
        skills: { athletics: 7 },
      }),
      8,
    );
  });

  it('новые токены есть в подписях формул', () => {
    assert.equal(engine.labelFormulaVariable('@hp.value'), 'текущие хиты');
    assert.equal(engine.labelFormulaVariable('@hp.max'), 'максимум хитов');
  });
});

describe('свои бонусы: хранение и разбор', () => {
  it('формула хранится и читается; ability и value у неё необязательны', () => {
    const parsed = engine.parseCustomBonuses([
      formulaBonus('f1', '  @skill.athletics  '),
      { id: 'f2', kind: 'formula', label: 'Сайт', formula: '@level' },
    ]);

    assert.deepEqual(parsed, [
      formulaBonus('f1', '@skill.athletics'),
      formulaBonus('f2', '@level', { label: 'Сайт' }),
    ]);
  });

  it('мусор выпадает поштучно', () => {
    const parsed = engine.parseCustomBonuses([
      formulaBonus('ok', 'floor(@level / 2) + @prof'),
      formulaBonus('unknownSkill', '@skill.flying'),
      formulaBonus('empty', '   '),
      formulaBonus('syntax', '@level +'),
      formulaBonus('foreignToken', '@str'),
      formulaBonus('dice', '1к4'),
      { id: 'noFormula', kind: 'formula', label: '' },
      { id: 'noLabel', kind: 'formula', formula: '@level' },
      42,
    ]);

    assert.deepEqual(
      parsed.map((bonus) => bonus.id),
      ['ok'],
    );
  });

  it('старые виды читаются как раньше', () => {
    const old = [
      { id: 'a', kind: 'flat', ability: 'strength', value: 2, label: 'Плащ' },
      { id: 'b', kind: 'ability', ability: 'wisdom', value: 1, label: '' },
      {
        id: 'c',
        kind: 'proficiency',
        ability: 'strength',
        value: 1,
        label: '',
      },
    ];

    assert.deepEqual(engine.parseCustomBonuses(old), old);

    assert.deepEqual(
      engine.parseCustomBonuses([
        { id: 'd', kind: 'flat', value: 2, label: '' },
        { id: 'e', kind: 'magic', ability: 'strength', value: 1, label: '' },
      ]),
      [],
    );
  });

  it('к записи: формула без крайних пробелов, пустая не пишется', () => {
    assert.equal(
      engine.toStoredCustomBonus(formulaBonus('f', '  @level  ')).formula,
      '@level',
    );

    assert.equal(
      'formula'
        in engine.toStoredCustomBonus({
          id: 'x',
          kind: 'flat',
          ability: 'strength',
          value: 1,
          label: '',
          formula: '  ',
        }),
      false,
    );
  });

  it('старые три вида считают как раньше', () => {
    const context = {
      abilityMods: {
        strength: 3,
        dexterity: 1,
        constitution: 0,
        intelligence: 0,
        wisdom: 2,
        charisma: -1,
      },
      proficiencyBonus: 2,
    };

    const values = [
      { kind: 'flat', ability: 'strength', value: 4 },
      { kind: 'ability', ability: 'wisdom', value: 9 },
      { kind: 'proficiency', ability: 'strength', value: 9 },
    ].map((fields) =>
      engine.getCustomBonusValue(context, { id: 'x', label: '', ...fields }),
    );

    assert.deepEqual(values, [4, 2, 2]);
  });
});

describe('свои бонусы: готовые источники — формулы одного токена', () => {
  it('источник узнаётся по формуле', () => {
    const cases = [
      ['@skill.stealth', { source: 'skill', option: 'stealth' }],
      ['@hp.max', { source: 'hitPoints', option: 'max' }],
      ['@level', { source: 'level' }],
      ['@classLevel.fighter', { source: 'classLevel', option: 'fighter' }],
      ['@level + 1', { source: 'formula' }],
      ['@prof', { source: 'formula' }],
    ];

    for (const [formula, preset] of cases) {
      assert.deepEqual(engine.matchCustomBonusPreset(formula), preset, formula);
    }
  });

  it('смена источника и выбора пишет формулу, число не теряется', () => {
    const flat = {
      id: 'b',
      kind: 'flat',
      ability: 'strength',
      value: 3,
      label: '',
    };

    const context = engine.buildWeaponCustomBonusContext(hero());
    const skill = engine.withCustomBonusSource(flat, 'skill', context);

    assert.equal(skill.kind, 'formula');
    assert.equal(skill.value, 3);
    assert.equal(engine.getCustomBonusSource(skill), 'skill');

    assert.equal(
      engine.withCustomBonusOption(skill, 'athletics').formula,
      '@skill.athletics',
    );

    assert.equal(
      engine.withCustomBonusSource(flat, 'classLevel', context).formula,
      '@classLevel.fighter',
    );

    assert.equal(
      engine.withCustomBonusSource(flat, 'hitPoints', context).formula,
      '@hp.value',
    );

    assert.equal(engine.withCustomBonusSource(skill, 'flat', context).value, 3);
  });
});

describe('свои бонусы: таблица доступности', () => {
  it('окно навыка не предлагает навык и хиты, оружие — всё', () => {
    const full = engine.buildWeaponCustomBonusContext(
      hero(),
      engine.resolveActorStats(hero()),
    );

    assert.deepEqual(engine.getAvailableCustomBonusSources(full), [
      'flat',
      'proficiency',
      'ability',
      'skill',
      'hitPoints',
      'level',
      'classLevel',
      'formula',
    ]);

    const skillWindow = engine.withCustomBonusScope(full, 'skill');

    assert.deepEqual(engine.getAvailableCustomBonusSources(skillWindow), [
      'flat',
      'proficiency',
      'ability',
      'level',
      'classLevel',
      'formula',
    ]);

    assert.deepEqual(
      engine.getAvailableCustomBonusSources(
        engine.withCustomBonusScope(full, 'proficiency'),
      ),
      ['flat', 'ability', 'formula'],
    );
  });

  it('в окне навыка навык не считается: ноль и «не действует»', () => {
    const full = engine.buildWeaponCustomBonusContext(
      hero(),
      engine.resolveActorStats(hero()),
    );

    const skillWindow = engine.withCustomBonusScope(full, 'skill');
    const bonus = formulaBonus('s', '@skill.athletics');

    assert.ok(engine.getCustomBonusValue(full, bonus) > 0);
    assert.equal(engine.getCustomBonusValue(skillWindow, bonus), 0);
    assert.equal(engine.isCustomBonusActive(skillWindow, bonus), false);

    assert.match(
      engine.getCustomBonusFormulaError('@hp.max + @level', skillWindow),
      /@hp\.max/,
    );

    assert.equal(
      engine.getCustomBonusFormulaError('@level', skillWindow),
      undefined,
    );
  });

  it('пайплайн: навык от навыка не считается, навык от уровня — считается', () => {
    const plain = hero();
    const base = engine.resolveActorStats(plain).skills.stealth;

    const loop = hero();

    loop.system.skillSettings = {
      skills: {
        stealth: { bonuses: [formulaBonus('loop', '@skill.stealth')] },
      },
    };

    assert.equal(engine.resolveActorStats(loop).skills.stealth, base);

    const leveled = hero();

    leveled.system.skillSettings = {
      skills: { stealth: { bonuses: [formulaBonus('lvl', '@level')] } },
    };

    assert.equal(
      engine.resolveActorStats(leveled).skills.stealth,
      base + TOTAL_LEVEL,
    );
  });

  it('у существа уровней нет — источники «Уровень» не предлагаются', () => {
    const wolf = createCreature();

    const context = engine.buildWeaponCustomBonusContext(
      wolf,
      engine.resolveActorStats(wolf),
    );

    const sources = engine.getAvailableCustomBonusSources(context);

    assert.equal(sources.includes('level'), false);
    assert.equal(sources.includes('classLevel'), false);
    assert.equal(sources.includes('skill'), true);
  });

  it('без итоговых статов хитов и навыков нет — источник не действует', () => {
    const context = engine.buildWeaponCustomBonusContext(hero());
    const sources = engine.getAvailableCustomBonusSources(context);

    assert.equal(sources.includes('skill'), false);
    assert.equal(sources.includes('hitPoints'), false);
    assert.equal(sources.includes('level'), true);
  });
});

describe('свои бонусы: счёт в атаке и уроне', () => {
  const actor = hero();
  const stats = engine.resolveActorStats(actor);
  const proficiency = engine.getEntityProficiencyBonus(actor, stats);

  /** Источник → формула и ожидаемое число */
  const sources = [
    ['навык', '@skill.athletics', stats.skills.athletics],
    ['текущие хиты', '@hp.value', HP_CURRENT],
    ['максимальные хиты', '@hp.max', HP_MAX],
    ['временные хиты', '@hp.temp', HP_TEMP],
    ['уровень персонажа', '@level', TOTAL_LEVEL],
    ['уровень класса', '@classLevel.psi_warrior', PSI_LEVEL],
    [
      'формула',
      'floor(@level / 2) + @prof + @mod.str',
      Math.floor(TOTAL_LEVEL / 2) + proficiency + 3,
    ],
  ];

  for (const [name, formula, expected] of sources) {
    it(`оружие: ${name}`, () => {
      assert.deepEqual(
        weaponContribution(actor, LONGSWORD, formulaBonus('b', formula)),
        { attack: expected, damage: expected },
      );
    });

    it(`безоружный удар: ${name}`, () => {
      const striker = hero();

      striker.system.unarmedStrikeSettings = {
        attackBonuses: [formulaBonus('a', formula)],
        damageBonuses: [formulaBonus('d', formula)],
      };

      const strikerStats = engine.resolveActorStats(striker);
      const plain = engine.buildUnarmedStrikeWeapon();
      const strike = engine.buildEntityUnarmedStrike(striker);

      assert.equal(
        engine.calculateWeaponAttackModifier(striker, strike, strikerStats)
          - engine.calculateWeaponAttackModifier(striker, plain, strikerStats),
        expected,
      );

      assert.equal(
        engine.calculateWeaponDamageModifier(striker, strike, strikerStats)
          - engine.calculateWeaponDamageModifier(striker, plain, strikerStats),
        expected,
      );
    });
  }

  it('разбор: подпись источника без пометки, пометка — как есть', () => {
    const weapon = {
      ...LONGSWORD,
      attackCustomBonuses: [
        formulaBonus('s', '@skill.athletics'),
        formulaBonus('c', '@classLevel.fighter'),
        formulaBonus('n', '@level', { label: 'Перчатки' }),
      ],
    };

    const labels = engine
      .describeWeaponAttack(actor, weapon, stats)
      .filter((part) => part.key.startsWith('custom-'))
      .map((part) => part.label);

    assert.deepEqual(labels, [
      'Навык: Атлетика',
      'Уровень класса: Воин',
      'Перчатки',
    ]);
  });

  it('без статов разбор помечает бонус от хитов недействующим', () => {
    const weapon = {
      ...LONGSWORD,
      attackCustomBonuses: [formulaBonus('h', '@hp.max')],
    };

    const part = engine
      .describeWeaponAttack(actor, weapon)
      .find((entry) => entry.key === 'custom-h');

    assert.equal(part?.value, 0);
    assert.equal(part?.note, engine.WEAPON_INACTIVE_CUSTOM_BONUS_NOTE);
  });
});
