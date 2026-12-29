import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import {
  answeredSave,
  authoredScenario,
  BLESS,
  BLESS_CAST_ID,
  castEndingContext,
  CELL_SIZE,
  change,
  concentratingCaster,
  createActor,
  createCreature,
  createEffect,
  createRequestRoll,
  createSpellTemplate,
  createToken,
  createZone,
  engine,
  FEET_PER_CELL,
  GRID,
  MAX_ROLL,
  MIN_ROLL,
  strikeEntity,
  withHp,
  withRandom,
} from './_fixtures.mjs';

/**
 * Каталог: заклинания (`docs/EFFECT_SCENARIOS.md`, раздел «Заклинания»).
 * Эффект собирается так, как его соберёт автор в окне заклинания, и проверяется
 * тем, что делает движок.
 */

/** Сл заклинателя */
const CASTER_DC = 15;

/** Контекст броска без преимущества и помехи */
const PLAIN_ROLL = { hasAdvantage: false, hasDisadvantage: false };

/**
 * Итоговые статы с эффектами.
 *
 * @param {object[]} effects - активные эффекты сущности
 * @param {object} overrides - поля сущности
 * @returns {object} статы
 */
function statsWith(effects, overrides = {}) {
  return engine.resolveActorStats(
    createActor({ activeEffects: effects, ...overrides }),
  );
}

/**
 * Сущность после наложения эффектов тем же путём, что каст.
 *
 * @param {object} entity - цель
 * @param {object[]} effects - эффекты заклинания
 * @returns {object} цель с эффектами
 */
function applied(entity, effects) {
  return {
    ...entity,
    activeEffects: engine.applyEffectsToEntity(entity, effects, 'spell'),
  };
}

describe('каталог: заклинания', () => {
  it('[S01] Благословение: к4 к атакам и спасброскам цели, 10 раундов', () => {
    const bless = createEffect('Благословение', {
      effectTarget: 'target',
      changes: [
        change('attack.melee', '1d4'),
        change('attack.ranged', '1d4'),
        change('attack.spell', '1d4'),
        change('save.wisdom', '1d4'),
      ],
      duration: { type: 'rounds', value: 10 },
    });

    authoredScenario(bless, 'spell');

    const target = applied(createActor(), [bless]);
    const effects = engine.collectActiveEffects(target);

    assert.ok(
      engine
        .collectBonusRollFormulas(effects, 'attack.melee', PLAIN_ROLL)
        .includes('1d4'),
    );

    assert.ok(
      engine
        .collectBonusRollFormulas(effects, 'save.wisdom', PLAIN_ROLL)
        .includes('1d4'),
    );

    for (let round = 0; round < 10; round++) {
      engine.decrementActorEffectDurations(target);
    }

    assert.equal(target.activeEffects.length, 0, 'спадает через 10 раундов');
  });

  it('[S02] Щит: +5 КД заклинателю до начала его следующего хода', () => {
    const caster = createActor();

    const shield = engine.stampTurnDuration(
      createEffect('Щит', {
        changes: [change('armorClass', '5')],
        duration: { type: 'turn', turnAnchor: 'source', turnTiming: 'start' },
      }),
      { carrierId: caster.id, sourceId: caster.id, activeTurnActorId: 'enemy' },
    );

    authoredScenario({ ...shield, sourceActorId: undefined }, 'spell');

    caster.activeEffects = [shield];

    assert.equal(engine.resolveActorStats(caster).armorClass, 15);

    engine.expireTurnEffects(caster, caster.id, 'start', new Set([caster.id]));
    assert.equal(caster.activeEffects.length, 0);
  });

  it('[S03] Доспехи мага: КД 13 + Ловкость без доспеха', () => {
    const mageArmor = createEffect('Доспехи мага', {
      effectTarget: 'target',
      changes: [
        change('armorClass', '13 + @mod.dex', {
          mode: 'override',
          condition: 'self.armor === "none"',
        }),
      ],
      duration: { type: 'hours', value: 8 },
    });

    authoredScenario(mageArmor, 'spell');

    const dexterous = {
      ...structuredClone(engine.DEFAULT_ACTOR.system),
      abilities: { ...engine.DEFAULT_ACTOR.system.abilities, dexterity: 18 },
    };

    assert.equal(statsWith([mageArmor], { system: dexterous }).armorClass, 17);

    const armored = statsWith([mageArmor], {
      system: dexterous,
      equipment: [
        {
          id: 'chain',
          name: 'Кольчуга',
          type: 'equipment',
          equipped: true,
          equipmentCategory: 'heavy',
          baseArmorAC: 16,
        },
      ],
    });

    assert.notEqual(armored.armorClass, 17, 'в доспехе условие не выполняется');
  });

  it('[S04] Удержание личности: «Парализованный» при провале спасброска заклинания, повторный спасбросок Сл 0', () => {
    const condition = engine.buildConditionActiveEffect('paralyzed');

    const holdPerson = engine.applyConditionPresetToEffect(
      createEffect('Удержание', {
        effectTarget: 'target',
        recurringSave: { ability: 'wisdom', dc: 0, timing: 'endOfTurn' },
        duration: { type: 'rounds', value: 10 },
      }),
      condition,
    );

    assert.equal(
      authoredScenario(holdPerson, 'spell'),
      'Когда заклинание задело цель: «Парализованный», повторный спасбросок Мудрости '
        + 'Сл заклинателя в конце хода снимает эффект, на 10 раундов.',
    );

    assert.deepEqual(
      engine.resolveEffectApplication(holdPerson, { landed: false }),
      {
        applyEffect: false,
        damageMultiplier: 0,
      },
    );

    const stamped = engine.stampSourceTurnSaveDc(holdPerson, CASTER_DC);
    const target = applied(createActor(), [stamped]);

    assert.ok(
      engine
        .resolveActorStats(target)
        .activeFlags.has('save.autoFail.dexterity'),
    );

    const result = withRandom([MAX_ROLL], () =>
      engine.processTurnEffects(target, 'endOfTurn'),
    );

    assert.equal(result.saveOutcomes[0].dc, CASTER_DC);
    assert.equal(target.activeEffects.length, 0, 'успех снимает');
  });

  it('[S05] Огонь фей [≈]: атаки по цели с преимуществом', () => {
    const faerieFire = createEffect('Огонь фей', {
      effectTarget: 'target',
      flags: ['attacksAgainst.advantage'],
      duration: { type: 'rounds', value: 10 },
    });

    authoredScenario(faerieFire, 'spell');

    assert.equal(
      engine.resolveAttackRollMode({
        attackerFlags: new Set(),
        attackType: 'melee',
        targetFlags: statsWith([faerieFire]).activeFlags,
      }),
      'advantage',
    );
  });

  it('[S06] Замедление [≈]: скорость вдвое, −2 КД и спасброски Ловкости', () => {
    const slow = createEffect('Замедление', {
      effectTarget: 'target',
      changes: [
        change('movement.walk', '0.5', { mode: 'multiply' }),
        change('armorClass', '-2'),
        change('save.dexterity', '-2'),
      ],
      recurringSave: { ability: 'wisdom', dc: 0, timing: 'endOfTurn' },
      duration: { type: 'rounds', value: 10 },
    });

    authoredScenario(slow, 'spell');

    const stats = statsWith([slow]);

    assert.equal(stats.movement.walk, 15);
    assert.equal(stats.armorClass, 8);
    assert.equal(stats.saves.dexterity, -2);
  });

  it('[S07] Слепота: ослеплённый атакует с помехой, по нему — с преимуществом', () => {
    const blinded = engine.applyConditionPresetToEffect(
      createEffect('Слепота', { effectTarget: 'target' }),
      engine.buildConditionActiveEffect('blinded'),
    );

    authoredScenario(blinded, 'spell');

    const flags = statsWith([blinded]).activeFlags;

    assert.equal(
      engine.resolveAttackRollMode({
        attackerFlags: flags,
        attackType: 'melee',
      }),
      'disadvantage',
    );

    assert.equal(
      engine.resolveAttackRollMode({
        attackerFlags: new Set(),
        attackType: 'melee',
        targetFlags: flags,
      }),
      'advantage',
    );
  });

  it('[S08] Защита от энергии: сопротивление огню', () => {
    const protection = createEffect('Защита от огня', {
      effectTarget: 'target',
      flags: ['resistance.fire'],
      duration: { type: 'hours', value: 1 },
    });

    authoredScenario(protection, 'spell');

    const target = applied(withHp(createActor, 30), [protection]);

    engine.applyTargetDamage(target, 20, false, 'fire');
    assert.equal(engine.resolveEntityCurrentHp(target), 20);
  });

  it('[S09] Героизм: иммунитет к Испугу и временные хиты каждый ход', () => {
    const heroism = createEffect('Героизм', {
      effectTarget: 'target',
      conditionImmunities: ['frightened'],
      recurringDamage: {
        damageParts: [{ formula: '@mod.spell@heal.temp' }],
        timing: 'startOfTurn',
      },
      duration: { type: 'rounds', value: 10 },
    });

    authoredScenario(heroism, 'spell');

    const bound = engine.bindSourceEffectFormulas(heroism, {
      ...engine.buildFormulaContext(createActor()),
      spellMod: 4,
    });

    const target = applied(createActor(), [bound]);

    engine.processTurnEffects(target, 'startOfTurn');
    assert.equal(engine.resolveEntityTempHp(target), 4);

    const frightened = engine.buildConditionActiveEffect('frightened');

    assert.equal(
      engine
        .applyEffectsToEntity(target, [frightened], 'spell')
        .some((effect) => effect.conditionKey === 'frightened'),
      false,
    );
  });

  it('[S10] Метка охотника: +1к6 урона только по своей помеченной цели', () => {
    const hunterId = 'actor_ranger';

    const mark = createEffect('Метка охотника', {
      effectTarget: 'target',
      flags: ['mark.bySource'],
      duration: { type: 'hours', value: 1 },
    });

    const bonus = createEffect('Метка охотника: урон', {
      changes: [
        change('damage.melee', '1d6', { condition: 'target.markedBySelf' }),
      ],
      duration: { type: 'hours', value: 1 },
    });

    authoredScenario(mark, 'spell');
    authoredScenario(bonus, 'spell');

    const prey = {
      ...createCreature(),
      activeEffects: [{ ...mark, sourceActorId: hunterId }],
    };

    const markedBy = engine.listEntityMarkSources(prey);
    const self = { entityId: hunterId };

    const onMarked = engine.collectBonusDamageFormulas(
      [bonus],
      'damage.melee',
      {
        ...PLAIN_ROLL,
        target: { currentHp: 10, maxHp: 10, markedBy },
        self,
      },
    );

    const onOther = engine.collectBonusDamageFormulas([bonus], 'damage.melee', {
      ...PLAIN_ROLL,
      target: { currentHp: 10, maxHp: 10, markedBy: [] },
      self,
    });

    assert.deepEqual(
      onMarked.map((formula) => formula.formula),
      ['1d6'],
    );

    assert.deepEqual(onOther, []);
  });

  it('[S11] Сглаз [≈]: помеха на проверки выбранной характеристики у цели', () => {
    const hex = createEffect('Сглаз', {
      effectTarget: 'target',
      flags: ['mark.bySource', 'abilityCheck.disadvantage.strength'],
      duration: { type: 'hours', value: 1 },
    });

    authoredScenario(hex, 'spell');

    assert.equal(
      engine.resolveAbilityCheckRollMode({
        flags: statsWith([hex]).activeFlags,
        ability: 'strength',
      }),
      'disadvantage',
    );
  });

  it('[S12] Щит веры: +2 КД на 10 минут — в бою тикает раундами', () => {
    const shieldOfFaith = createEffect('Щит веры', {
      effectTarget: 'target',
      changes: [change('armorClass', '2')],
      duration: { type: 'minutes', value: 10 },
    });

    authoredScenario(shieldOfFaith, 'spell');

    const target = applied(createActor(), [shieldOfFaith]);

    assert.equal(target.activeEffects[0].duration.remaining, 100);
    assert.equal(engine.resolveActorStats(target).armorClass, 12);

    engine.decrementActorEffectDurations(target);
    assert.equal(target.activeEffects[0].duration.remaining, 99);
  });

  it('[S13] Духовные стражи: врагам в эманации скорость вдвое и урон в конце их хода со спасбросоком', () => {
    const cleric = createActor({
      id: 'actor_cleric',
      token: { disposition: 'friendly' },
      activeEffects: [
        engine.stampSourceSaveDcs(
          createEffect('Духовные стражи', {
            origin: 'spell',
            aura: {
              radius: 15,
              target: 'enemies',
              applyToSelf: false,
              visible: true,
            },
            changes: [change('movement.walk', '0.5', { mode: 'multiply' })],
            recurringDamage: {
              damageParts: [{ formula: '3d8@dmg.radiant' }],
              timing: 'endOfTurn',
              save: { ability: 'wisdom', dc: 0, onSuccess: 'half' },
            },
          }),
          CASTER_DC,
        ),
      ],
    });

    authoredScenario({ ...cleric.activeEffects[0], origin: 'manual' }, 'spell');

    const enemy = createCreature({ id: 'creature_orc' });
    const enemyToken = createToken(enemy.id, 1, 0, { disposition: 'hostile' });

    const clericToken = createToken(cleric.id, 0, 0, {
      disposition: 'friendly',
    });

    const ambient = engine.calculateAmbientAuras(
      enemyToken,
      [{ token: clericToken, effects: engine.collectAllAuraEffects(cleric) }],
      GRID,
    );

    assert.equal(ambient.length, 1);
    assert.equal(engine.resolveActorStats(enemy, ambient).movement.walk, 15);

    const hpBefore = engine.resolveEntityCurrentHp(enemy);

    const result = withRandom([MIN_ROLL, MIN_ROLL, MAX_ROLL], () =>
      engine.processTurnEffects(enemy, 'endOfTurn', {
        ambientEffects: ambient,
      }),
    );

    assert.equal(result.saveOutcomes[0].dc, CASTER_DC);
    assert.ok(engine.resolveEntityCurrentHp(enemy) < hpBefore, 'урон нанесён');

    // Сам жрец в своей ауре не горит
    const selfResult = engine.processTurnEffects(cleric, 'endOfTurn');

    assert.equal(selfResult.damageOutcomes.length, 0);
  });

  it('[S14] Паутина: труднопроходимая зона, вход — спасбросок Ловкости или «Опутанный»', () => {
    const web = [
      createEffect('Паутина', {
        effectTarget: 'zone',
        changes: [change('terrain.movementCost', '2', { mode: 'override' })],
      }),
      engine.applyConditionPresetToEffect(
        createEffect('Паутина: опутывание', {
          effectTarget: 'zone',
          areaTrigger: 'enter',
          applySave: { ability: 'dexterity', dc: 0, onSuccess: 'negate' },
          duration: { type: 'rounds', value: 10 },
        }),
        engine.buildConditionActiveEffect('restrained'),
      ),
    ];

    for (const effect of web) {
      authoredScenario(effect, 'spell');
    }

    const zone = createZone(
      'ca_web',
      web.map((effect) => engine.stampSourceSaveDcs(effect, CASTER_DC)),
    );

    assert.equal(engine.resolveAreaTerrainCost(zone), 2);

    const orc = createCreature({ id: 'creature_orc' });

    withRandom([MIN_ROLL], () =>
      engine.syncActorAreaEffects(orc, new Set(), new Set([zone.id]), [zone]),
    );

    assert.ok(
      orc.activeEffects.some((effect) => effect.conditionKey === 'restrained'),
    );

    assert.equal(
      engine.resolveTotalMovementSpeed(engine.resolveActorStats(orc)),
      0,
    );
  });

  it('[S15] Лунный луч: зона на месте шаблона и урон с Сл заклинателя (подробно — spellZones)', () => {
    const moonbeam = createEffect('Лунный луч', {
      effectTarget: 'zone',
      recurringDamage: {
        damageParts: [{ formula: '2d10@dmg.radiant' }],
        timing: 'endOfTurn',
        save: { ability: 'constitution', dc: 0, onSuccess: 'half' },
      },
    });

    authoredScenario(moonbeam, 'spell');

    const draft = engine.buildSpellZoneDraft({
      spell: {
        name: 'Лунный луч',
        activeEffects: [moonbeam],
        durationUnit: 'minute',
        durationValue: 1,
        concentration: true,
      },
      template: createSpellTemplate('cylinder', 1),
      casterId: 'actor_druid',
      saveDc: CASTER_DC,
      formulaContext: engine.buildFormulaContext(createActor()),
      gridSize: CELL_SIZE,
      pixelsPerUnit: CELL_SIZE / FEET_PER_CELL,
    });

    assert.equal(draft.rounds, 10);
    assert.equal(draft.effects[0].recurringDamage.save.dc, CASTER_DC);
  });

  it('[S16] Облако кинжалов: урон в начале хода стоящим в зоне', () => {
    const daggers = createEffect('Облако кинжалов', {
      effectTarget: 'zone',
      recurringDamage: {
        damageParts: [{ formula: '4d4@dmg.slashing' }],
        timing: 'startOfTurn',
      },
    });

    authoredScenario(daggers, 'spell');

    const zone = createZone('ca_daggers', [daggers]);
    const orc = createCreature({ id: 'creature_orc' });

    engine.syncActorAreaEffects(orc, new Set(), new Set([zone.id]), [zone], {
      triggerOneShots: false,
    });

    const hpBefore = engine.resolveEntityCurrentHp(orc);

    withRandom([MAX_ROLL], () => engine.processTurnEffects(orc, 'startOfTurn'));

    assert.equal(
      engine.resolveEntityCurrentHp(orc),
      Math.max(0, hpBefore - 16),
    );
  });

  it('[S17] Туманное облако [≈]: стоящие в зоне слепы (стена зрения для зоны игрока — пробел)', () => {
    const fog = createEffect('Туманное облако', {
      effectTarget: 'zone',
      flags: ['vision.blinded'],
    });

    authoredScenario(fog, 'spell');

    const zone = createZone('ca_fog', [fog]);
    const orc = createCreature({ id: 'creature_orc' });

    engine.syncActorAreaEffects(orc, new Set(), new Set([zone.id]), [zone], {
      triggerOneShots: false,
    });

    assert.ok(engine.resolveActorStats(orc).activeFlags.has('vision.blinded'));
  });

  it('[S18] Шипастая поросль: труднопроходимая зона', () => {
    const spikes = createEffect('Шипастая поросль', {
      effectTarget: 'zone',
      changes: [change('terrain.movementCost', '2', { mode: 'override' })],
    });

    authoredScenario(spikes, 'spell');

    assert.equal(
      engine.resolveAreaTerrainCost(createZone('ca_spikes', [spikes])),
      2,
    );
  });

  it('[S18b] Шипастая поросль: 2к4 за каждые 5 фт пути в зоне', () => {
    const spikes = createEffect('Шипастая поросль', {
      effectTarget: 'zone',
      triggers: [
        {
          id: 'trigger_spikes_path',
          event: 'moved',
          everyFeet: 5,
          actions: [
            { type: 'damage', parts: [{ formula: '2к4@dmg.piercing' }] },
          ],
        },
      ],
    });

    authoredScenario(spikes, 'spell');

    // Две клетки шипов: колонки 2 и 3
    const zone = createZone('ca_spikes', [spikes], {
      points: [
        { x: 2 * CELL_SIZE, y: 0 },
        { x: 4 * CELL_SIZE, y: 0 },
        { x: 4 * CELL_SIZE, y: CELL_SIZE },
        { x: 2 * CELL_SIZE, y: CELL_SIZE },
      ],
    });

    const orc = withHp(createCreature, 50);
    const to = createToken('orc', 5, 0);

    // Пробежал насквозь: пять клеток, в шипах — две
    withRandom([MAX_ROLL], () =>
      new engine.Dnd5eVttSystem().applyMovementEffects(
        orc,
        {
          from: createToken('orc', 0, 0),
          to,
          distance: 5 * FEET_PER_CELL,
          steps: [1, 2, 3, 4, 5].map((column) => ({
            x: (column + 0.5) * CELL_SIZE,
            y: 0.5 * CELL_SIZE,
          })),
          forced: false,
          stopped: false,
          gridSettings: GRID,
        },
        {
          getSceneSurroundings: () => ({
            token: to,
            gridSettings: GRID,
            neighbors: [],
            areas: [zone],
          }),
        },
      ),
    );

    assert.equal(
      engine.resolveEntityCurrentHp(orc),
      50 - 2 * 8,
      'две клетки по 2к4, все кости — на максимум',
    );
  });

  it('[S19] Потеря концентрации от урона снимает эффекты каста со всех целей', () => {
    const system = new engine.Dnd5eVttSystem();
    const caster = concentratingCaster(40);

    const bless = (sourceActorId) =>
      createEffect(BLESS.name, { castId: BLESS_CAST_ID, sourceActorId });

    const allies = [
      createActor({ id: 'actor_fighter', activeEffects: [bless(caster.id)] }),
      createActor({ id: 'actor_rogue', activeEffects: [bless(caster.id)] }),
      createActor({ id: 'actor_bard', activeEffects: [bless('actor_other')] }),
    ];

    const { context, ended } = castEndingContext();

    withRandom([MIN_ROLL], () =>
      strikeEntity(system, caster, 10, 'slashing', { context }),
    );

    assert.deepEqual(ended, [[caster.id, [BLESS_CAST_ID]]]);

    // Ядро заканчивает каст по всем существам мира
    for (const [casterId, castIds] of ended) {
      for (const entity of [caster, ...allies]) {
        system.removeCastEffects(entity, casterId, new Set(castIds));
      }
    }

    assert.deepEqual(
      allies.map((ally) => ally.activeEffects.length),
      [0, 0, 1],
      'чужой каст с тем же id не снимается',
    );
  });

  it('[S20] Жезл паутины: своя Сл заклинания 15 — у спасброска и у зоны, от персонажа не зависит', () => {
    const entangle = engine.applyConditionPresetToEffect(
      createEffect('Паутина: опутывание', {
        effectTarget: 'zone',
        areaTrigger: 'enter',
        applySave: { ability: 'dexterity', dc: 0, onSuccess: 'negate' },
        duration: { type: 'rounds', value: 10 },
      }),
      engine.buildConditionActiveEffect('restrained'),
    );

    const wandSpell = {
      name: 'Паутина',
      saveDC: 15,
      activeEffects: [entangle],
      durationUnit: 'hour',
      durationValue: 1,
      concentration: true,
    };

    // Сильный и слабый заклинатель творят из жезла с одной Сл
    for (const wisdom of [8, 20]) {
      const caster = createActor({
        system: {
          ...structuredClone(engine.DEFAULT_ACTOR.system),
          abilities: { ...engine.DEFAULT_ACTOR.system.abilities, wisdom },
          classes: [
            { classKey: 'druid', level: 9, spellcastingAbility: 'wisdom' },
          ],
        },
      });

      const saveDc = engine.resolveSpellSaveDC(
        caster,
        wandSpell,
        engine.resolveActorStats(caster),
      );

      const draft = engine.buildSpellZoneDraft({
        spell: wandSpell,
        template: createSpellTemplate('circle', 2),
        casterId: caster.id,
        saveDc,
        formulaContext: engine.buildFormulaContext(caster),
        gridSize: CELL_SIZE,
        pixelsPerUnit: CELL_SIZE / FEET_PER_CELL,
      });

      assert.equal(saveDc, 15);
      assert.equal(draft.effects[0].applySave.dc, 15);
    }
  });
});

describe('каталог: проверки, концентрация и магия', () => {
  it('[S21] Синаптический разряд: −1к4 к проверкам и спасброскам концентрации', () => {
    const muddled = createEffect('Синаптический разряд', {
      effectTarget: 'target',
      changes: [
        change('attack.melee', '-1d4'),
        change('abilityCheck', '-1d4'),
        change('save.concentration', '-1d4'),
        change('save.concentration', '-1'),
      ],
      duration: { type: 'rounds', value: 10 },
    });

    authoredScenario(muddled, 'spell');

    const victim = createActor({ activeEffects: [muddled] });
    const stats = engine.resolveActorStats(victim);
    const roll = { hasAdvantage: false, hasDisadvantage: false };

    assert.deepEqual(
      engine.collectBonusRollFormulas([muddled], 'abilityCheck', roll),
      ['-1d4'],
    );

    const concentration = { againstConcentration: true };

    assert.deepEqual(
      engine
        .listSavingThrowBonusKeys('constitution', concentration)
        .flatMap((key) =>
          engine.collectBonusRollFormulas([muddled], key, roll),
        ),
      ['-1d4'],
    );

    assert.deepEqual(
      engine
        .listSavingThrowBonusKeys('constitution')
        .flatMap((key) =>
          engine.collectBonusRollFormulas([muddled], key, roll),
        ),
      [],
    );

    assert.equal(
      engine.resolveSavingThrowModifier(stats, 'constitution', concentration)
        - engine.resolveSavingThrowModifier(stats, 'constitution'),
      -1,
    );
  });

  it('[S22] Круг силы: успешный спасбросок против магии — без урона', () => {
    const circle = createEffect('Круг силы', {
      aura: { radius: 30, target: 'allies', applyToSelf: true, visible: true },
      flags: ['save.advantage.vsMagic', 'save.negateOnSuccess.vsMagic'],
      duration: { type: 'minutes', value: 10 },
    });

    authoredScenario(circle, 'spell');

    const flags = engine.resolveActorStats(
      createActor({ activeEffects: [circle] }),
    ).activeFlags;

    const scale = (againstMagic, passed) =>
      engine.resolveSaveEffectScale('half', passed, {
        flags,
        ability: 'dexterity',
        againstMagic,
      });

    assert.equal(scale(true, true), 0);
    assert.equal(scale(true, false), 1);
    assert.equal(scale(false, true), 0.5);
  });
});

describe('каталог: срабатывания заклинаний', () => {
  it('[S23] Слово силы: оглушение — только если хитов не больше 150', () => {
    const stun = createEffect('Слово силы: оглушение', {
      effectTarget: 'target',
      triggers: [
        {
          id: 'trigger_stun',
          event: 'applied',
          condition: 'self.hp.value <= 150',
          actions: [
            {
              type: 'applyCondition',
              conditionKey: 'stunned',
              recurringSave: {
                ability: 'constitution',
                dc: 0,
                timing: 'endOfTurn',
              },
            },
          ],
        },
        {
          id: 'trigger_done',
          event: 'applied',
          actions: [{ type: 'removeSelf' }],
        },
      ],
    });

    authoredScenario(stun, 'spell');

    const system = new engine.Dnd5eVttSystem();

    const stunnedAt = (hitPoints) => {
      const target = withHp(createCreature, hitPoints);
      const landing = structuredClone(target);

      landing.activeEffects = [engine.stampSourceTurnSaveDc(stun, 17)];
      system.settleCombatState(target, engine.pickCombatState(landing));

      return target.activeEffects.map((effect) => effect.conditionKey);
    };

    assert.deepEqual(stunnedAt(120), ['stunned']);
    assert.deepEqual(stunnedAt(200), []);
  });

  it('[S24] Жуткий смех Таши: спасбросок от урона — с преимуществом', () => {
    const laughter = createEffect('Жуткий смех Таши', {
      effectTarget: 'target',
      conditionKey: 'incapacitated',
      flags: ['incapacitated'],
      duration: { type: 'rounds', value: 10 },
      recurringSave: { ability: 'wisdom', dc: 0, timing: 'endOfTurn' },
      triggers: [
        {
          id: 'trigger_hurt',
          event: 'damageTaken',
          save: { ability: 'wisdom', dc: 0, mode: 'advantage' },
          actions: [{ type: 'removeSelf', on: 'saved' }],
        },
      ],
    });

    authoredScenario(laughter, 'spell');

    const saveSpec = engine.buildTriggerSaveSpec(
      laughter,
      laughter.triggers[0],
    );

    assert.equal(saveSpec.mode, 'advantage');

    assert.equal(
      saveSpec.againstSpell,
      false,
      'эффект ещё не наложен заклинанием',
    );

    assert.equal(
      engine.resolveSavingThrowRollMode({
        flags: new Set(),
        ability: 'wisdom',
        mode: saveSpec.mode,
      }),
      'advantage',
    );

    assert.match(
      engine.describeEffectTrigger(laughter.triggers[0], {
        formatDc: () => 'Сл заклинателя',
      }),
      /спасбросок Мудрости с преимуществом/,
    );
  });

  it('[S25] Ускорение: вялость после конца заклинания', () => {
    const haste = createEffect('Ускорение', {
      effectTarget: 'target',
      castId: BLESS_CAST_ID,
      sourceActorId: 'actor_wizard',
      changes: [change('armorClass', '2')],
      duration: { type: 'rounds', value: 10 },
      triggers: [
        {
          id: 'trigger_lethargy',
          event: 'castEnd',
          actions: [
            {
              type: 'applyCondition',
              conditionKey: 'incapacitated',
              duration: { type: 'rounds', value: 1 },
            },
          ],
        },
      ],
    });

    authoredScenario(haste, 'spell');

    const system = new engine.Dnd5eVttSystem();
    const hero = createActor({ activeEffects: [haste] });

    const result = system.removeCastEffects(
      hero,
      'actor_wizard',
      new Set([BLESS_CAST_ID]),
    );

    assert.equal(result.changed, true);

    assert.deepEqual(
      hero.activeEffects.map((effect) => [effect.conditionKey, effect.castId]),
      [['incapacitated', undefined]],
      'вялость не уходит вместе с кастом',
    );
  });

  it('[S26] Окаменение: три провала — окаменение, счётчик отметок', () => {
    const failures = 'petrifyFail';

    const petrify = createEffect('Окаменение', {
      effectTarget: 'target',
      conditionKey: 'restrained',
      triggers: [
        {
          id: 'trigger_count',
          event: 'turnEnd',
          save: { ability: 'constitution', dc: 0 },
          actions: [
            {
              type: 'applyTag',
              tag: failures,
              stack: true,
              duration: { type: 'permanent' },
              on: 'failed',
            },
          ],
        },
        {
          id: 'trigger_stone',
          event: 'turnEnd',
          condition: `self.tagCount["${failures}"] >= 3`,
          actions: [
            { type: 'applyCondition', conditionKey: 'petrified' },
            { type: 'removeSelf' },
          ],
        },
      ],
    });

    authoredScenario(petrify, 'spell');

    const target = createCreature({
      activeEffects: [engine.stampSourceTurnSaveDc(petrify, 15)],
    });

    const failTurn = () =>
      withRandom([MIN_ROLL], () =>
        engine.processTurnEffects(target, 'endOfTurn'),
      );

    failTurn();
    failTurn();

    assert.equal(engine.countEffectTag(target, failures), 2);

    assert.ok(
      !target.activeEffects.some(
        (effect) => effect.conditionKey === 'petrified',
      ),
    );

    failTurn();

    assert.ok(
      target.activeEffects.some(
        (effect) => effect.conditionKey === 'petrified',
      ),
      'третий провал — окаменение',
    );
  });

  it('[S26b] Мгновенная лихорадка: урон на третьем провале, а не на четвёртом', () => {
    const failures = 'feverFail';

    const fever = createEffect('Мгновенная лихорадка', {
      effectTarget: 'target',
      triggers: [
        {
          id: 'trigger_count',
          event: 'turnEnd',
          save: { ability: 'constitution', dc: 0 },
          actions: [
            {
              type: 'applyTag',
              tag: failures,
              stack: true,
              duration: { type: 'permanent' },
              on: 'failed',
            },
          ],
        },
        {
          id: 'trigger_burst',
          event: 'turnEnd',
          condition: `self.tagCount["${failures}"] >= 3`,
          actions: [
            { type: 'damage', parts: [{ formula: '8d6', type: 'necrotic' }] },
          ],
        },
      ],
    });

    authoredScenario(fever, 'spell');

    const target = createCreature({
      activeEffects: [engine.stampSourceTurnSaveDc(fever, 15)],
    });

    const failTurn = () =>
      withRandom([MIN_ROLL], () =>
        engine.processTurnEffects(target, 'endOfTurn'),
      );

    assert.equal(failTurn().damageTotal, 0, 'первый провал — только отметка');
    assert.equal(failTurn().damageTotal, 0, 'второй провал — только отметка');

    const third = failTurn();

    assert.equal(engine.countEffectTag(target, failures), 3);
    assert.ok(third.damageTotal > 0, 'третий провал — урон в тот же ход');
  });

  /**
   * «Мгновенная лихорадка» как на сайте: спасбросок ставит отметку провала
   * или успеха, пороги на трёх отметках бьют и заканчивают заклинание.
   *
   * @param {string} ending - чем заканчивается: `removeSelf` или `endCast`
   * @returns {object} эффект
   */
  const createFlashFever = (ending) =>
    createEffect('Мгновенная лихорадка', {
      effectTarget: 'target',
      castId: 'cast-flash-fever',
      triggers: [
        {
          id: 'trigger_flash_fever_save',
          event: 'turnEnd',
          save: { ability: 'constitution', dc: 0 },
          actions: [
            {
              type: 'applyTag',
              tag: 'flash-fever-fail',
              label: 'Лихорадка: провал',
              stack: true,
              duration: { type: 'minutes', value: 1 },
              on: 'failed',
            },
            {
              type: 'applyTag',
              tag: 'flash-fever-success',
              label: 'Лихорадка: успех',
              stack: true,
              duration: { type: 'minutes', value: 1 },
              on: 'saved',
            },
          ],
        },
        {
          id: 'trigger_flash_fever_burst',
          event: 'turnEnd',
          condition: 'self.tagCount["flash-fever-fail"] >= 3',
          actions: [
            { type: 'damage', parts: [{ formula: '8d6', type: 'fire' }] },
            { type: ending },
          ],
        },
        {
          id: 'trigger_flash_fever_recover',
          event: 'turnEnd',
          condition: 'self.tagCount["flash-fever-success"] >= 3',
          actions: [{ type: ending }],
        },
      ],
    });

  /**
   * Конец хода, спасбросок которого спросили у игрока, и его ответ.
   *
   * @param {object} target - цель лихорадки
   * @param {boolean} passed - прошёл ли игрок спасбросок
   * @param {Function} endCast - конец каста от ядра
   * @returns {Promise<{ prompts: number, damage: number }>} сколько спросили и урон ответа
   */
  const answeredFeverTurn = async (target, passed, endCast) => {
    const turnOptions = {
      deferRecurringSave: () => true,
      deferRecurringDamageSave: () => true,
      endCast,
    };

    const turn = engine.processTurnEffects(target, 'endOfTurn', turnOptions);
    const double = createRequestRoll();

    let damage = turn.damageTotal;

    for (const deferred of turn.deferredTriggers) {
      const request = engine.requestTurnTriggerSave(
        target,
        deferred,
        'endOfTurn',
        double.requestRoll,
        { endCast },
        turnOptions,
      );

      double.answer(answeredSave(passed));

      const outcome = (await request.resolution)(target);

      damage += outcome.damageOutcomes.reduce(
        (sum, rolled) => sum + rolled.total,
        0,
      );
    }

    return { prompts: double.requests.length, damage };
  };

  it('[S26c] Мгновенная лихорадка: третий провал по ответу игрока бьёт в тот же ход', async () => {
    const target = createCreature({
      activeEffects: [
        engine.stampSourceTurnSaveDc(createFlashFever('removeSelf'), 15),
      ],
    });

    const first = await answeredFeverTurn(target, false);
    const second = await answeredFeverTurn(target, false);

    assert.deepEqual(
      [first, second],
      [
        { prompts: 1, damage: 0 },
        { prompts: 1, damage: 0 },
      ],
    );

    const third = await answeredFeverTurn(target, false);

    assert.equal(third.prompts, 1);
    assert.ok(third.damage > 0, 'третий провал — 8к6 по тому же ответу');

    assert.ok(
      !target.activeEffects.some(
        (effect) => effect.name === 'Мгновенная лихорадка',
      ),
      'заклинание закончилось',
    );

    const fourth = await answeredFeverTurn(target, false);

    assert.deepEqual(
      fourth,
      { prompts: 0, damage: 0 },
      'четвёртого вопроса нет',
    );
  });

  it('[S26d] Мгновенная лихорадка с «Закончить каст»: три провала и три успеха', async () => {
    const endedCasts = [];

    /**
     * Ядро заканчивает каст: эффекты каста снимаются со всех.
     *
     * @param {object} effect - эффект, закончивший каст
     */
    const endCast = (effect) => {
      endedCasts.push(effect.castId);
    };

    const failing = createCreature({
      activeEffects: [
        engine.stampSourceTurnSaveDc(createFlashFever('endCast'), 15),
      ],
    });

    await answeredFeverTurn(failing, false, endCast);
    await answeredFeverTurn(failing, false, endCast);

    assert.deepEqual(endedCasts, []);

    const burst = await answeredFeverTurn(failing, false, endCast);

    assert.ok(burst.damage > 0, 'третий провал — урон');
    assert.deepEqual(endedCasts, ['cast-flash-fever'], 'каст закончен');

    const recovering = createCreature({
      activeEffects: [
        engine.stampSourceTurnSaveDc(createFlashFever('endCast'), 15),
      ],
    });

    await answeredFeverTurn(recovering, true, endCast);
    await answeredFeverTurn(recovering, true, endCast);

    const recovered = await answeredFeverTurn(recovering, true, endCast);

    assert.equal(recovered.damage, 0, 'успехи не бьют');

    assert.deepEqual(
      endedCasts,
      ['cast-flash-fever', 'cast-flash-fever'],
      'третий успех заканчивает каст',
    );

    assert.deepEqual(
      await answeredFeverTurn(recovering, true, endCast),
      { prompts: 0, damage: 0 },
      'после третьего успеха спрашивать нечего',
    );
  });

  it('[S26e] Отметка по чужому порогу ложится один раз за ход, когда спасбросок спрашивают у игрока', async () => {
    // Счётчик «отметка B, если отметок A не меньше 1» на втором ходу уже
    // выполнен до ответа — ответ на спасбросок A не должен выполнить его снова
    const target = createCreature({
      activeEffects: [
        engine.stampSourceTurnSaveDc(
          createEffect('Цепочка отметок', {
            effectTarget: 'target',
            triggers: [
              {
                id: 'trigger_chain_save',
                event: 'turnEnd',
                save: { ability: 'constitution', dc: 0 },
                actions: [
                  {
                    type: 'applyTag',
                    tag: 'chain-a',
                    label: 'Отметка A',
                    stack: true,
                    duration: { type: 'minutes', value: 1 },
                    on: 'failed',
                  },
                ],
              },
              {
                id: 'trigger_chain_follow',
                event: 'turnEnd',
                condition: 'self.tagCount["chain-a"] >= 1',
                actions: [
                  {
                    type: 'applyTag',
                    tag: 'chain-b',
                    label: 'Отметка B',
                    stack: true,
                    duration: { type: 'minutes', value: 1 },
                  },
                ],
              },
            ],
          }),
          15,
        ),
      ],
    });

    const counts = [];

    for (let turn = 0; turn < 2; turn++) {
      await answeredFeverTurn(target, false);

      counts.push([
        engine.countEffectTag(target, 'chain-a'),
        engine.countEffectTag(target, 'chain-b'),
      ]);
    }

    assert.deepEqual(
      counts,
      [
        [1, 1],
        [2, 2],
      ],
      'B — одна отметка за ход: первый ход по ответу, второй до него',
    );
  });
});

describe('каталог: варианты заклинаний', () => {
  it('[S30] Сон: наложенное состояние просыпается от урона само', () => {
    const sleep = createEffect('Сон', {
      effectTarget: 'target',
      triggers: [
        {
          id: 'trigger_sleep',
          event: 'applied',
          actions: [
            {
              type: 'applyCondition',
              conditionKey: 'unconscious',
              triggers: [
                {
                  id: 'trigger_wake',
                  event: 'damageTaken',
                  actions: [{ type: 'removeSelf' }],
                },
              ],
            },
          ],
        },
      ],
    });

    authoredScenario(sleep, 'spell');

    const target = createCreature({ activeEffects: [sleep] });

    engine.applyTriggerEffectActions(
      target,
      {
        effect: sleep,
        trigger: sleep.triggers[0],
        ambient: false,
        instance: true,
        scope: sleep.id,
      },
      false,
      {},
    );

    const applied = target.activeEffects.find(
      (effect) => effect.conditionKey === 'unconscious',
    );

    assert.ok(applied, 'состояние наложено');

    assert.deepEqual(
      (applied.triggers ?? []).map((trigger) => [
        trigger.event,
        trigger.actions[0].type,
      ]),
      [['damageTaken', 'removeSelf']],
      'у состояния своё срабатывание: каст заканчивать не нужно',
    );

    assert.deepEqual(
      engine.ActiveEffectsArraySchema.parse([sleep]),
      [sleep],
      'схема записи вложенные срабатывания не теряет',
    );
  });

  it('[S27] Глухота/слепота: ложится один выбранный вариант', () => {
    const blinded = createEffect('Слепота', {
      effectTarget: 'target',
      conditionKey: 'blinded',
      variant: { group: 'чувство', label: 'Слепота' },
    });

    const deafened = createEffect('Глухота', {
      effectTarget: 'target',
      conditionKey: 'deafened',
      variant: { group: 'чувство', label: 'Глухота' },
    });

    authoredScenario(blinded, 'spell');

    assert.match(
      engine.describeEffectScenario(blinded, 'spell'),
      /^Вариант «Слепота»\. /,
    );

    const effects = [blinded, deafened, createEffect('Без варианта')];

    assert.deepEqual(
      engine
        .pickEffectVariants(effects, { чувство: 'Глухота' })
        .map((effect) => effect.name),
      ['Глухота', 'Без варианта'],
    );

    assert.deepEqual(
      engine.pickEffectVariants(effects, {}).map((effect) => effect.name),
      ['Без варианта'],
      'без выбора группа не ложится вовсе',
    );
  });
});

describe('каталог: условия атаки по носителю', () => {
  it('[S28] Защита от добра и зла: помеха атакам исчадий и нежити', () => {
    const ward = createEffect('Защита от добра и зла', {
      effectTarget: 'target',
      flags: ['attacksAgainst.disadvantage'],
      rollCondition:
        'incoming.attackerCreatureType === "aberration, celestial, elemental, fey, fiend, undead"',
    });

    authoredScenario(ward, 'spell');

    const warded = createActor({ activeEffects: [ward] });

    assert.equal(
      engine
        .resolveActorStats(warded)
        .activeFlags.has('attacksAgainst.disadvantage'),
      false,
      'помеха не всем атакующим',
    );

    const modeOf = (attackerCreatureType) =>
      engine.resolveAttackRollMode({
        attackType: 'melee',
        attackerFlags: new Set(),
        targetFlags: new Set(
          engine.collectIncomingAttackFlags([ward], {
            attackType: 'melee',
            attackerCreatureType,
          }),
        ),
      });

    assert.equal(modeOf('fiend'), 'disadvantage');
    assert.equal(modeOf('undead'), 'disadvantage');
    assert.equal(modeOf('humanoid'), 'normal');
    assert.equal(modeOf(undefined), 'normal', 'тип неизвестен — не применяем');
  });

  it('[S28b] Защита от добра и зла: преимущество на спасброски от этих типов', () => {
    const ward = createEffect('Защита от добра и зла (спасброски)', {
      effectTarget: 'target',
      flags: ['save.advantage'],
      rollCondition:
        'source.creatureType === "aberration, celestial, elemental, fey, fiend, undead"',
    });

    authoredScenario(ward, 'spell');

    const adjustments = (sourceCreatureType) =>
      engine.resolveSaveSourceAdjustments([ward], 'charisma', {
        sourceCreatureType,
      }).flags;

    assert.deepEqual(adjustments('undead'), ['save.advantage']);
    assert.deepEqual(adjustments('humanoid'), []);
  });

  it('[S29] Защита от клинков: атакующий вычитает 1к4', () => {
    const bladeWard = createEffect('Защита от клинков', {
      changes: [change('attacksAgainst', '-1d4')],
      duration: { type: 'minutes', value: 1 },
    });

    authoredScenario(bladeWard, 'spell');

    const caster = createActor({ activeEffects: [bladeWard] });
    const bare = createActor();

    assert.deepEqual(
      engine.resolveActorStats(caster).armorClass,
      engine.resolveActorStats(bare).armorClass,
      'числа листа не меняются',
    );

    assert.deepEqual(
      engine.collectIncomingAttackRollFormulas([bladeWard], {
        attackType: 'ranged',
      }),
      ['-1d4'],
    );

    const rangedOnly = createEffect('Только от стрел', {
      changes: [
        change('attacksAgainst', '-2', {
          condition: 'incoming.attackType === "ranged"',
        }),
      ],
    });

    assert.deepEqual(
      engine.collectIncomingAttackRollFormulas([rangedOnly], {
        attackType: 'melee',
      }),
      [],
    );

    assert.deepEqual(
      engine.collectIncomingAttackRollFormulas([rangedOnly], {
        attackType: 'ranged',
      }),
      ['-2'],
    );
  });
});

describe('каталог: заклинания, меняющие оружие', () => {
  /** Условие «Дубинки»: дубинка или боевой посох */
  const SHILLELAGH_WEAPONS = 'weapon.baseType === "club, quarterstaff"';

  /** Кость «Дубинки» по уровню заклинателя */
  const SHILLELAGH_DICE =
    '(1 + steps(@level, 17))к(8 + 2 * steps(@level, 5, 11) - 6 * steps(@level, 17))';

  /**
   * Вариант «Дубинки»: кость и заклинательная характеристика, у «Силового» —
   * ещё и тип урона.
   *
   * @param {string} label - подпись варианта
   * @param {string} [damageType] - тип урона варианта
   * @returns {object} эффект
   */
  const shillelagh = (label, damageType) =>
    createEffect(`Дубинка: ${label}`, {
      name: 'Дубинка',
      effectTarget: 'self',
      variant: { group: 'урон', label },
      changes: [
        change('weapon.damageDice', SHILLELAGH_DICE, {
          mode: 'override',
          condition: SHILLELAGH_WEAPONS,
        }),
        change('weapon.attackAbility', 'spell', {
          mode: 'override',
          condition: SHILLELAGH_WEAPONS,
        }),
        ...(damageType
          ? [
              change('weapon.damageType', damageType, {
                mode: 'override',
                condition: SHILLELAGH_WEAPONS,
              }),
            ]
          : []),
      ],
    });

  /**
   * Друид с Мудростью 16 и Силой 8 — атака Силой дала бы −1.
   *
   * @param {number} level - уровень
   * @returns {object} персонаж
   */
  const druid = (level) => {
    const system = structuredClone(engine.DEFAULT_ACTOR.system);

    return createActor({
      system: {
        ...system,
        classes: [{ classKey: 'druid', level, spellcastingAbility: 'wisdom' }],
        abilities: {
          ...system.abilities,
          strength: 8,
          dexterity: 14,
          wisdom: 16,
        },
      },
    });
  };

  const staff = {
    id: 'staff',
    name: 'Боевой посох',
    type: 'weapon',
    baseType: 'quarterstaff',
    rangeType: 'melee',
    weaponProperties: ['versatile'],
    twoHandedGrip: true,
    damageParts: [
      {
        formula: '1d6@dmg.bludgeoning',
        versatileFormula: '1d8@dmg.bludgeoning',
      },
    ],
  };

  const dagger = {
    id: 'dagger',
    name: 'Кинжал',
    type: 'weapon',
    baseType: 'dagger',
    rangeType: 'melee',
    weaponProperties: ['finesse'],
    damageParts: [{ formula: '1d4', type: 'piercing' }],
  };

  /**
   * Эффект, каким он ложится на заклинателя: числа и характеристика
   * подставлены при сотворении.
   *
   * @param {object} effect - эффект заклинания
   * @param {object} caster - заклинатель
   * @returns {object} наложенный эффект
   */
  const landed = (effect, caster) =>
    engine.bindWeaponSpellAbility(
      engine.bindSourceEffectFormulas(
        effect,
        engine.buildFormulaContext(caster),
      ),
      'wisdom',
    );

  it('[S31] Дубинка: кость по уровню, заклинательная характеристика, силовой урон вариантом', () => {
    const bludgeoning = shillelagh('Дробящий');
    const force = shillelagh('Силовой', 'force');

    authoredScenario(bludgeoning, 'spell');
    authoredScenario(force, 'spell');

    // Кость растёт с уровнем, хват двумя руками её не меняет
    const diceByLevel = [3, 5, 11, 17].map((level) => {
      const caster = druid(level);

      const stats = engine.resolveActorStats({
        ...caster,
        activeEffects: [landed(bludgeoning, caster)],
      });

      return engine.formatWeaponDamageFormula(staff, stats);
    });

    assert.deepEqual(diceByLevel, ['1к8', '1к10', '1к12', '2к6']);

    const caster = druid(3);

    const withBludgeoning = {
      ...caster,
      activeEffects: [landed(bludgeoning, caster)],
    };

    const stats = engine.resolveActorStats(withBludgeoning);

    // Атака и урон — Мудростью, и в разборе видно, чей это эффект
    const attackAbility = engine
      .describeWeaponAttack(withBludgeoning, staff, stats)
      .find((part) => part.key === 'ability');

    assert.deepEqual(
      { label: attackAbility.label, value: attackAbility.value },
      { label: 'Мудрость (Дубинка)', value: 3 },
    );

    assert.equal(
      engine.resolveWeaponDamageAbility(withBludgeoning, staff, stats),
      'wisdom',
    );

    assert.equal(
      engine.getWeaponPrimaryDamageType(staff, stats),
      'bludgeoning',
      'вариант «Дробящий» тип не меняет',
    );

    // Кинжал не дубинка и не посох — остаётся при своих
    assert.equal(engine.formatWeaponDamageFormula(dagger, stats), '1к4');

    assert.equal(
      engine.resolveWeaponAttackAbility(withBludgeoning, dagger, stats),
      'dexterity',
    );

    // Вариант «Силовой» меняет тип урона посоха
    const forceStats = engine.resolveActorStats({
      ...caster,
      activeEffects: [landed(force, caster)],
    });

    assert.deepEqual(engine.getWeaponDamageParts(staff, forceStats), [
      { formula: '1к8@dmg.force' },
    ]);

    // Без эффекта — обычный посох двумя руками, удар Силой
    const plainStats = engine.resolveActorStats(caster);

    assert.equal(engine.formatWeaponDamageFormula(staff, plainStats), '1к8');

    assert.equal(
      engine.resolveWeaponAttackAbility(caster, staff, plainStats),
      'strength',
    );
  });

  it('[S31b] Замена оружия от предмета касается только его, «spell» без сотворения не действует', () => {
    const enchantment = createEffect('Громовой посох', {
      transfer: true,
      changes: [
        change('weapon.damageType', 'thunder', { mode: 'override' }),
        change('weapon.attackAbility', 'spell', { mode: 'override' }),
      ],
    });

    const enchantedStaff = {
      ...staff,
      equipped: true,
      activeEffects: [enchantment],
    };

    const plainStaff = { ...staff, id: 'plain-staff', equipped: true };

    const hero = { ...druid(3), equipment: [enchantedStaff, plainStaff] };
    const stats = engine.resolveActorStats(hero);

    assert.equal(
      engine.getWeaponPrimaryDamageType(enchantedStaff, stats),
      'thunder',
    );

    assert.equal(
      engine.getWeaponPrimaryDamageType(plainStaff, stats),
      'bludgeoning',
      'второй посох эффекта не несёт',
    );

    assert.equal(
      engine.resolveWeaponAttackAbility(hero, enchantedStaff, stats),
      'strength',
      'незаменённое «spell» оставляет характеристику оружия',
    );
  });

  it('[S32] Цветной шарик и Духовные стражи: тип урона на выбор до броска, эффект на цели — выбранным типом', () => {
    const guardians = createEffect('Духовные стражи', {
      effectTarget: 'target',
      recurringDamage: {
        damageParts: [{ formula: '3к8@dmg.choice(radiant,necrotic)' }],
        timing: 'endOfTurn',
      },
    });

    authoredScenario(guardians, 'spell');

    const spell = {
      id: 'chromatic-orb',
      name: 'Цветной шарик',
      damageParts: [
        { formula: '3к8@dmg.choice(acid,cold,fire,lightning,poison,thunder)' },
      ],
      activeEffects: [guardians],
    };

    // Один вопрос на каждый список; случайных нет
    assert.deepEqual(
      engine.listSourceDamageTypeChoices(spell).map((choice) => choice.mode),
      ['choose', 'choose'],
    );

    const picked = engine.applySourceDamageTypeChoices(
      spell,
      new Map([
        ['choose:acid,cold,fire,lightning,poison,thunder', 'fire'],
        ['choose:radiant,necrotic', 'necrotic'],
      ]),
    );

    assert.deepEqual(
      engine
        .expandDamageParts(picked.damageParts, true, (formula) => formula)
        .map((part) => [part.formula, part.type]),
      [['3к8', 'fire']],
    );

    // Цель с сопротивлением излучению: некротический урон — целиком
    const enemy = createCreature({ id: 'creature_orc' });

    enemy.system.defenses = {
      ...enemy.system.defenses,
      resistances: ['radiant'],
    };

    /** Урон за ход, когда на костях выпало 12 */
    const settleTurnDamage = (source) =>
      engine.settleEffectDamage(
        engine.listEffectDamageSegments(
          source.activeEffects[0].recurringDamage.damageParts,
          enemy,
        ),
        [{ total: 12, values: [] }],
        engine.resolveActorStats(enemy),
      );

    const rolled = settleTurnDamage(picked);

    assert.deepEqual(rolled.types, ['necrotic']);
    assert.equal(rolled.total, 12);

    const radiant = engine.applySourceDamageTypeChoices(
      spell,
      new Map([['choose:radiant,necrotic', 'radiant']]),
    );

    assert.equal(
      settleTurnDamage(radiant).total,
      6,
      'излучение — с сопротивлением',
    );
  });

  it('[S33] Подмога и Лунный луч: числа растут от круга ячейки', () => {
    const aid = createEffect('Подмога', {
      effectTarget: 'target',
      changes: [change('hitPoints.max', '5 * (@castLevel - 1)')],
      duration: { type: 'hours', value: 8 },
    });

    authoredScenario(aid, 'spell');

    const context = (castLevel) => ({
      ...engine.buildFormulaContext(createActor()),
      castLevel,
    });

    const [aidAt2, aidAt5] = [2, 5].map(
      (castLevel) =>
        engine.bindTargetEffectsToSource(
          [aid],
          createActor(),
          context(castLevel),
        )[0].changes[0].value,
    );

    assert.equal(aidAt2, '5 * (2 - 1)');
    assert.equal(aidAt5, '5 * (5 - 1)');

    const beam = createEffect('Лунный луч', {
      effectTarget: 'zone',
      recurringDamage: {
        damageParts: [{ formula: '(@castLevel)к10@dmg.radiant' }],
        timing: 'startOfTurn',
      },
    });

    assert.equal(
      engine.bindSourceEffectFormulas(beam, context(3)).recurringDamage
        .damageParts[0].formula,
      '3к10@dmg.radiant',
    );
  });

  describe('[S33b] Подмога кончилась — хиты не выше максимума', () => {
    /** Игровое время каста, секунды */
    const CAST_TIME = 1000;

    /** Восемь часов «Подмоги» в секундах */
    const AID_SECONDS = 8 * 3600;

    /**
     * Цель после «Подмоги» 2-го круга: максимум +5, лечение тоже на 5.
     *
     * @param {number} current - хиты до каста (максимум 20)
     * @returns {object} цель
     */
    function aidedTarget(current) {
      const aid = createEffect('Подмога', {
        origin: 'spell',
        castId: 'cast_aid',
        sourceActorId: 'actor_cleric',
        effectTarget: 'target',
        changes: [change('hitPoints.max', '5')],
        duration: { type: 'hours', value: 8, remaining: 4800 },
      });

      const target = withHp(createActor, current, { activeEffects: [aid] }, 20);

      // Лечение «при наложении» — тем же числом
      target.system.hitPoints = {
        ...target.system.hitPoints,
        current: current + 5,
        temp: 3,
      };

      return target;
    }

    /**
     * Хиты цели: текущие, максимум с эффектами, временные.
     *
     * @param {object} target - цель
     * @returns {number[]} хиты
     */
    function hitPointsOf(target) {
      return [
        engine.resolveEntityCurrentHp(target),
        engine.resolveEntityMaxHp(target),
        engine.resolveEntityTempHp(target),
      ];
    }

    it('конец срока по часам: 25/25 → 20/20, 17/25 → 17/20', () => {
      const system = new engine.Dnd5eVttSystem();

      for (const [start, after] of [
        [20, 20],
        [12, 17],
      ]) {
        const target = aidedTarget(start);

        assert.deepEqual(hitPointsOf(target), [start + 5, 25, 3]);

        system.expireTimedEffects(target, CAST_TIME, {});

        const result = system.expireTimedEffects(
          target,
          CAST_TIME + AID_SECONDS,
          {},
        );

        assert.equal(result.changed, true);
        assert.equal(target.activeEffects.length, 0);
        assert.deepEqual(hitPointsOf(target), [after, 20, 3]);
      }
    });

    it('конец каста и правка листа опускают хиты так же', () => {
      const system = new engine.Dnd5eVttSystem();
      const ended = aidedTarget(20);

      system.removeCastEffects(ended, 'actor_cleric', new Set(['cast_aid']));
      assert.deepEqual(hitPointsOf(ended), [20, 20, 3]);

      const sheet = aidedTarget(20);
      const patch = engine.buildEntityEffectsPatch(sheet, []);

      assert.deepEqual(hitPointsOf({ ...sheet, ...patch }), [20, 20, 3]);
      assert.equal(sheet.system.hitPoints.current, 25, 'исходник не тронут');

      assert.equal(
        engine.buildEntityEffectsPatch(aidedTarget(12), []).system,
        undefined,
        'хиты ниже максимума — запись хитов не нужна',
      );
    });
  });

  it('[S34] Электрошок: цель без реакций до своего хода', () => {
    const shock = createEffect('Электрошок', {
      effectTarget: 'target',
      flags: ['actions.noReaction'],
      duration: { type: 'turn', value: 1 },
    });

    authoredScenario(shock, 'spell');

    const target = createActor({ activeEffects: [shock] });

    assert.equal(
      engine.resolveSpellCastBlock(target, { castingTimeUnit: 'reaction' }),
      'Реакция недоступна: Электрошок',
    );

    assert.equal(engine.resolveActionCostBlock(target, 'action'), null);
  });

  it('[S34b] Замедление: за ход действие или бонусное, не оба', () => {
    const slow = createEffect('Замедление', {
      effectTarget: 'target',
      flags: ['actions.noReaction', 'actions.oneActionOrBonus'],
      duration: { type: 'minutes', value: 1 },
    });

    authoredScenario(slow, 'spell');

    const target = createActor({ activeEffects: [slow] });

    const acted = {
      ...target,
      system: {
        ...target.system,
        effectUsage: engine.recordActionSpend(target, 'bonus'),
      },
    };

    assert.notEqual(engine.resolveActionCostBlock(acted, 'action'), null);
    assert.notEqual(engine.resolveActionCostBlock(target, 'reaction'), null);
  });
});
