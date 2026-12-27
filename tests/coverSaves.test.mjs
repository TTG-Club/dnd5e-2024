import assert from 'node:assert/strict';

import { afterEach, beforeEach, describe, it } from 'vitest';

import { loadEngineBundle } from './helpers/engineBundle.mjs';
import {
  loadProjectileSeries,
  PUBLIC_VISIBILITY,
} from './helpers/projectileSeries.mjs';
import { loadHandler } from './helpers/sourceHandler.mjs';
import {
  allCreaturesAura,
  CELL_SIZE,
  createActor,
  createCreature,
  createEffect,
  createRequestRoll,
  createToken,
  engine,
  withRandom,
} from './scenarios/_fixtures.mjs';

/**
 * Укрытие на спасбросках Ловкости: сервер (ауры, эффекты на других), запрос
 * игроку и действия клиента. Стена в 3 фута стоит между носителем ауры и
 * героем: укрытие наполовину, +2.
 */

const GRID = {
  type: 'custom',
  cellSize: CELL_SIZE,
  scale: 5,
  units: 'ft',
  color: '',
  visible: true,
};

/** Стена в 3 фута между первой и второй клеткой */
const LOW_WALL = {
  id: 'low-wall',
  type: 'wall',
  points: [CELL_SIZE, 0, CELL_SIZE, 500],
  height: 3,
};

/** Середина к20: 0.5 → 11 */
const MIDDLE_ROLL = 0.5;

/** Герой, который бросает сам */
function createHero(overrides = {}) {
  return createActor({ autoSaves: true, ...overrides });
}

/**
 * Дракон с аурой жара: спасбросок Ловкости.
 *
 * @param {object} effect - поля ауры
 * @returns {object} существо
 */
function createDragon(effect) {
  const dragon = createCreature({ id: 'creature_dragon', name: 'Дракон' });

  dragon.system.traits = [
    {
      id: 'trait_heat',
      name: 'Жар',
      description: '',
      activeEffects: [
        createEffect('heat', { aura: allCreaturesAura(10), ...effect }),
      ],
    },
  ];

  return dragon;
}

/** Срабатывание начала хода: спасбросок Ловкости против урона */
const TURN_SAVE = {
  triggers: [
    {
      id: 'trigger_heat',
      event: 'turnStart',
      save: { ability: 'dexterity', dc: 12 },
      actions: [{ type: 'damage', parts: [{ formula: '1', type: 'fire' }] }],
    },
  ],
};

/** Срабатывание входа с тем же спасброском */
const ENTER_SAVE = {
  triggers: [{ ...TURN_SAVE.triggers[0], event: 'enter' }],
};

/**
 * Возможности ядра на ходу героя: сцена вокруг него и аура дракона.
 *
 * @param {object} hero - герой
 * @param {object} dragon - носитель ауры
 * @param {object} walls - стены в окружении; пусто — ядро их не передаёт
 * @param {object} overrides - другие возможности
 * @returns {object} контекст
 */
function turnContext(hero, dragon, walls, overrides = {}) {
  const [effect] = dragon.system.traits[0].activeEffects;
  const dragonToken = createToken(dragon.id, 0, 0);

  return {
    isInCombat: () => true,
    isAutoCoverEnabled: engine.isAutoCoverEnabled,
    getSceneSurroundings: () => ({
      token: createToken(hero.id, 1, 0),
      gridSettings: GRID,
      neighbors: [{ token: dragonToken, entity: dragon }],
      areas: [],
      ...walls,
    }),
    resolveAmbientEffects: () => [
      {
        ...effect,
        id: `heat_aura_${dragonToken.id}`,
        sourceActorId: dragon.id,
      },
    ],
    ...overrides,
  };
}

/**
 * Прибавка спасброска героя на его ходу в ауре дракона.
 *
 * @param {object} walls - стены окружения
 * @param {object} heroOverrides - поля героя
 * @returns {number} итог минус кость
 */
function rollTurnSaveBonus(walls, heroOverrides = {}) {
  const hero = createHero(heroOverrides);
  const dragon = createDragon(TURN_SAVE);
  const context = turnContext(hero, dragon, walls);

  const result = withRandom([MIDDLE_ROLL], () =>
    engine.processTurnEffects(hero, 'startOfTurn', {
      ambientEffects: context.resolveAmbientEffects(),
      cover: engine.createContextSceneCover(hero, context),
    }),
  );

  const [save] = result.saveOutcomes;

  return save.total - save.roll;
}

beforeEach(() => {
  engine.setAutoCoverSource(() => true);
});

afterEach(() => {
  engine.setAutoCoverSource(null);
});

describe('спасброски, которые бросает сервер', () => {
  it('аура на ходу: укрытие от носителя прибавляет 2', () => {
    const open = rollTurnSaveBonus({ drawings: [] });

    assert.equal(rollTurnSaveBonus({ drawings: [LOW_WALL] }), open + 2);
  });

  it('ядро без стен и выключенная настройка — прибавки нет', () => {
    const open = rollTurnSaveBonus({ drawings: [] });

    assert.equal(rollTurnSaveBonus({}), open);

    engine.setAutoCoverSource(() => false);
    assert.equal(rollTurnSaveBonus({ drawings: [LOW_WALL] }), open);
  });

  it('сводка хода подписывает укрытие, а без него — молчит', () => {
    const summaryOf = (walls, heroOverrides = {}) => {
      const hero = createHero(heroOverrides);
      const dragon = createDragon(TURN_SAVE);

      return withRandom(
        [MIDDLE_ROLL],
        () =>
          new engine.Dnd5eVttSystem().runTurnEffects(
            hero,
            'startOfTurn',
            turnContext(hero, dragon, walls),
          ).chatSummary,
      );
    };

    assert.match(
      summaryOf({ drawings: [LOW_WALL] }),
      /спасбросок Ловкости \[11\].* · Укрытие: наполовину \(\+2\)$/mu,
    );

    assert.doesNotMatch(summaryOf({ drawings: [] }), /Укрытие/u);

    // Автопровал прибавок не считает — подпись обещала бы лишнее
    assert.doesNotMatch(
      summaryOf(
        { drawings: [LOW_WALL] },
        {
          activeEffects: [
            createEffect('paralyzed', { flags: ['save.autoFail.dexterity'] }),
          ],
        },
      ),
      /Укрытие/u,
    );
  });

  it('ответ игрока подписан в сводке; засчитанный без броска — нет', () => {
    const spec = {
      effectName: 'Жар',
      ability: 'dexterity',
      dc: 12,
      cover: 'half',
    };

    const summaryOf = (answer, overrides = {}) =>
      engine.formatEffectsSummary(
        'Гримли',
        'аура',
        [],
        [
          engine.readEffectSaveAnswer(
            createHero(),
            { ...spec, ...overrides },
            answer,
          ),
        ],
        engine.formatEntrySaveStatus,
      );

    const rolledAnswer = { roll: 11, modifier: 2, total: 13, passed: true };

    assert.match(summaryOf(rolledAnswer), /Укрытие: наполовину \(\+2\)$/u);

    assert.doesNotMatch(
      summaryOf({ ...rolledAnswer, forced: 'success' }),
      /Укрытие/u,
    );

    // Телосложению укрытие не помогает
    assert.doesNotMatch(
      summaryOf(rolledAnswer, { ability: 'constitution' }),
      /Укрытие/u,
    );
  });

  it('эффект на самом герое — не внешний: укрытия от него нет', () => {
    const own = {
      activeEffects: [
        createEffect('burning', {
          ...TURN_SAVE,
          sourceActorId: 'creature_dragon',
        }),
      ],
    };

    const hero = createHero(own);
    const dragon = createDragon(TURN_SAVE);
    const context = turnContext(hero, dragon, { drawings: [LOW_WALL] });

    const saveOf = (cover) => {
      const { saveOutcomes } = withRandom([MIDDLE_ROLL], () =>
        engine.processTurnEffects(structuredClone(hero), 'startOfTurn', {
          cover,
        }),
      );

      return saveOutcomes[0].total;
    };

    assert.equal(
      saveOf(engine.createContextSceneCover(hero, context)),
      saveOf(undefined),
    );
  });

  it('вход в ауру: стены приходят со сценой перемещения', () => {
    const enterSave = (drawings) => {
      const hero = createHero();
      const dragon = createDragon(ENTER_SAVE);
      const near = createToken(hero.id, 1, 0);

      const entities = new Map([
        [hero.id, hero],
        [dragon.id, dragon],
      ]);

      const [outcome] = withRandom([MIDDLE_ROLL], () =>
        engine.applyAuraTriggerEffects(
          {
            tokens: [createToken(dragon.id, 0, 0), near],
            gridSettings: GRID,
            drawings,
          },
          near,
          hero,
          createToken(hero.id, 9, 0),
          (actorId) => entities.get(actorId),
          { isAutoCoverEnabled: engine.isAutoCoverEnabled },
        ),
      );

      return outcome.saveOutcomes[0].total;
    };

    assert.equal(enterSave([LOW_WALL]), enterSave([]) + 2);
  });

  it('стены окружения читаются у ядра один раз за правило', () => {
    const hero = createHero();
    const dragon = createDragon(TURN_SAVE);

    let reads = 0;

    const walls = Object.defineProperty({}, 'drawings', {
      enumerable: true,
      get: () => {
        reads += 1;

        return [LOW_WALL];
      },
    });

    const surroundings = turnContext(hero, dragon, {}).getSceneSurroundings();

    Object.defineProperty(
      surroundings,
      'drawings',
      Object.getOwnPropertyDescriptor(walls, 'drawings'),
    );

    const cover = engine.createContextSceneCover(hero, {
      getSceneSurroundings: () => surroundings,
      isAutoCoverEnabled: engine.isAutoCoverEnabled,
    });

    assert.equal(reads, 0);

    const origin = { kind: 'entity', entityId: dragon.id };

    assert.equal(cover.degreeOf(origin, { entityId: hero.id }), 'half');
    assert.equal(cover.degreeOf(origin, { entityId: hero.id }), 'half');
    assert.equal(reads, 1);
  });

  it('событие носителя, удар которого задел другого: укрытие от носителя', () => {
    const dragon = createDragon(TURN_SAVE);
    const hero = createHero();
    const context = turnContext(hero, dragon, { drawings: [LOW_WALL] });

    const eventData = engine.withSaveCover(
      {},
      engine.createContextSceneCover(hero, context),
      { kind: 'entity', entityId: dragon.id },
    );

    const [effect] = dragon.system.traits[0].activeEffects;

    const spec = engine.buildTriggerSaveSpec(effect, effect.triggers[0], {
      entity: hero,
      eventData,
    });

    assert.equal(spec.cover, 'half');

    const constitution = engine.buildTriggerSaveSpec(
      effect,
      { ...effect.triggers[0], save: { ability: 'constitution', dc: 12 } },
      { entity: hero, eventData },
    );

    assert.equal(constitution.cover, undefined);
  });

  it('заклинатель с флагом «без укрытия» лишает его только от заклинаний', () => {
    const dragon = createDragon(TURN_SAVE);
    const hero = createHero();

    dragon.activeEffects = [
      createEffect('ignore', { flags: ['cover.ignore.spellSave'] }),
    ];

    const cover = engine.createContextSceneCover(
      hero,
      turnContext(hero, dragon, { drawings: [LOW_WALL] }),
    );

    const query = {
      origin: { kind: 'entity', entityId: dragon.id },
      target: { entityId: hero.id },
      ability: 'dexterity',
    };

    assert.equal(engine.resolveSaveCover(cover, query), 'half');

    assert.equal(
      engine.resolveSaveCover(cover, { ...query, againstSpell: true }),
      undefined,
    );
  });
});

describe('спасброски, которые бросает игрок', () => {
  it('в запросе хода едет укрытие, и нейтральная формула его уже учла', () => {
    const formulaOf = (walls) => {
      const hero = createActor({ autoSaves: false });
      const dragon = createDragon(TURN_SAVE);
      const { requests, requestRoll } = createRequestRoll();
      const system = new engine.Dnd5eVttSystem();

      system.runTurnEffects(
        hero,
        'startOfTurn',
        turnContext(hero, dragon, walls, { requestRoll }),
      );

      assert.equal(requests.length, 1);

      return requests[0];
    };

    const covered = formulaOf({ drawings: [LOW_WALL] });
    const open = formulaOf({ drawings: [] });

    assert.equal(covered.payload.cover, 'half');
    assert.equal(open.payload.cover, undefined);
    assert.notEqual(covered.fallbackFormula, open.fallbackFormula);
  });

  it('сервер, отвечая за мастера, берёт укрытие из запроса', () => {
    const wolf = createCreature();

    const answer = (cover) =>
      withRandom([MIDDLE_ROLL], () =>
        engine.answerSavingThrowOnServer(wolf, {
          reason: 'timeout',
          payload: {
            kind: engine.SAVING_THROW_REQUEST_KIND,
            ability: 'dexterity',
            dc: 15,
            againstMagic: true,
            ...(cover ? { cover } : {}),
          },
        }),
      );

    assert.equal(
      answer('threeQuarters').result.total,
      answer().result.total + 5,
    );

    assert.match(
      answer('threeQuarters').chatSummary,
      /Укрытие: на три четверти \(\+5\)/u,
    );

    // Чужое значение запрос не роняет
    assert.equal(answer('полное').result.total, answer().result.total);
  });
});

describe('укрытие в окне атаки и действиях клиента', () => {
  it('выбор руками главнее карты и черты, «по карте» черту учитывает', async () => {
    const settleCoverChoice = await loadHandler(
      'src/client/composables/useAttackCover.ts',
      'settleCoverChoice',
      {
        isGrantedCover: engine.isGrantedCover,
        toGrantedCover: engine.toGrantedCover,
      },
    );

    assert.equal(settleCoverChoice('auto', 'half', false), 'half');
    assert.equal(settleCoverChoice('auto', 'half', true), undefined);
    assert.equal(settleCoverChoice('auto', undefined, false), undefined);
    assert.equal(settleCoverChoice('auto', 'total', false), 'threeQuarters');
    assert.equal(settleCoverChoice('none', 'threeQuarters', false), undefined);

    assert.equal(
      settleCoverChoice('threeQuarters', 'none', true),
      'threeQuarters',
    );
  });

  it('у области укрываются от её точки, без области — от заклинателя', async () => {
    const asked = [];

    const pickSaveCoverOrigin = await loadHandler(
      'src/client/composables/sceneCover.ts',
      'pickSaveCoverOrigin',
      {},
    );

    const createActionSaveCover = await loadHandler(
      'src/client/composables/sceneCover.ts',
      'createActionSaveCover',
      {
        pickSaveCoverOrigin,
        COVER_SAVE_ABILITY: engine.COVER_SAVE_ABILITY,
        resolveClientSceneCover: () => ({}),
        useTargetStore: () => ({
          targetActorId: 'goblin',
          targetTokenId: 'token_goblin_2',
        }),
        useWorldEntities: () => ({ findCurrentDndEntity: () => undefined }),
        resolveSaveCover: (_cover, query) => {
          asked.push(query);

          return 'half';
        },
      },
    );

    const area = { originX: 300, originY: 50 };

    createActionSaveCover({ casterId: 'mage', againstSpell: true, area })(
      'goblin',
      'dexterity',
    );

    createActionSaveCover({ casterId: 'mage', againstSpell: true })(
      'goblin',
      'dexterity',
    );

    assert.deepEqual({ ...asked[0].origin }, { kind: 'area', area });
    assert.equal(asked[0].target.tokenId, undefined);

    assert.deepEqual(
      { ...asked[1].origin },
      { kind: 'entity', entityId: 'mage' },
    );

    assert.equal(asked[1].target.tokenId, 'token_goblin_2');

    const sacredFlame = createActionSaveCover({
      casterId: 'mage',
      againstSpell: true,
      ignoresCover: true,
    });

    assert.equal(sacredFlame('goblin', 'dexterity'), undefined);
  });
});

describe('серия снарядов', () => {
  /**
   * Попал ли луч ровно на КД цели при таком укрытии.
   *
   * @param {string} coverChoice - выбор в окне
   * @param {string} degree - степень по карте
   * @returns {Promise<object>} блок карточки броска
   */
  async function rollBeam(coverChoice, degree) {
    const blocks = [];
    const armorClass = 15;

    const settleCoverChoice = await loadHandler(
      'src/client/composables/useAttackCover.ts',
      'settleCoverChoice',
      {
        isGrantedCover: engine.isGrantedCover,
        toGrantedCover: engine.toGrantedCover,
      },
    );

    const castSeries = await loadProjectileSeries({
      ...engine,
      settleCoverChoice,
      useProjectileStore: () => ({
        isActive: true,
        assignedTargets: new Map([['one', 1]]),
        assignedProjectilesCount: 1,
        stopTargeting() {},
      }),
      useDiceRollerStore: () => ({
        parseAndRoll: (formula) => ({
          formula,
          total: armorClass,
          details: '',
          dice: [{ sides: 20, values: [10], dropped: [] }],
        }),
        animateRoll() {},
      }),
      resolveClientSceneCover: () => ({}),
      resolveAttackCover: () => ({ degree, ignored: false }),
      isDndSceneEntity: () => true,
      resolveActorStats: () => ({ armorClass, activeFlags: new Set() }),
      evaluateDefensiveACBonus: () => 0,
      collectActiveEffects: () => [],
      buildCombatChatOptions: () => ({}),
      SPELL_SUMMARY_LABELS: { projectile: 'Снаряд' },
      SPELL_NO_TARGETS_LABELS: { noTarget: 'none' },
      chatStore: {
        sendMessage: (_formula, _kind, roll) => blocks.push(roll.block),
      },
      resolveEntityCurrentHp: () => 10,
      applyPreparedTarget: ({ entity }) => ({ actorName: entity.name }),
      sendAoeSummary() {},
    });

    await castSeries(
      {
        spell: { name: 'Луч' },
        actors: [{ id: 'goblin', name: 'Гоблин' }],
        visibility: PUBLIC_VISIBILITY,
      },
      {
        attack: {
          attackModifier: 5,
          rollMode: 'normal',
          attackType: 'ranged',
          bonusDiceFormulasByTarget: new Map(),
          coverChoice,
        },
        resolvedDamageFormula: '',
        scene: { tokens: [{ id: 'one', actorId: 'goblin' }] },
      },
    );

    return blocks[0];
  }

  it('укрытие поднимает КД цели, выбор в окне его отменяет', async () => {
    const open = await rollBeam('auto', 'none');
    const covered = await rollBeam('auto', 'half');
    const overridden = await rollBeam('none', 'half');

    assert.equal(open.badge.label, 'Попадание');
    assert.equal(covered.badge.label, 'Промах');
    assert.match(covered.note, /Укрытие: наполовину \(\+2\)/u);
    assert.equal(overridden.badge.label, 'Попадание');
    assert.equal(overridden.note, undefined);
  });
});

describe('настройка укрытия на сервере', () => {
  /**
   * Поднимает мир на общем коде системы.
   *
   * @param {object} server - собранная серверная часть
   * @param {() => unknown} readSetting - значение настройки укрытия
   * @returns {object} система этого мира
   */
  function startWorld(server, readSetting) {
    const system = new server.Dnd5eSystem();

    system.init({
      settings: {
        get: (key) =>
          key === engine.AUTO_COVER_SETTING_KEY ? readSetting() : undefined,
      },
    });

    return system;
  }

  /**
   * Укрытие в запросе спасброска героя на его ходу в ауре дракона.
   *
   * @param {object} system - система мира
   * @param {string} heroId - герой: пока один ждёт броска, его не переспросят
   * @returns {string | undefined} укрытие
   */
  function coverOnTurn(system, heroId) {
    const hero = createActor({ id: heroId, autoSaves: false });
    const dragon = createDragon(TURN_SAVE);
    const { requests, requestRoll } = createRequestRoll();
    const walls = { drawings: [LOW_WALL] };

    const { isAutoCoverEnabled: _unused, ...hostContext } = turnContext(
      hero,
      dragon,
      walls,
      { requestRoll },
    );

    system.runTurnEffects(hero, 'startOfTurn', hostContext);

    return requests[0].payload.cover;
  }

  it('у каждого мира своя, читается заново при каждом вопросе', async () => {
    const server = await loadEngineBundle(`
      export { Dnd5eSystem } from './src/server/dnd5eSystem.ts';
    `);

    // Значения поднимаются позже запуска: до них действует умолчание
    let stored;

    const first = startWorld(server, () => stored);
    const second = startWorld(server, () => false);

    assert.equal(coverOnTurn(first, 'hero_1'), 'half');
    assert.equal(coverOnTurn(second, 'hero_2'), undefined);

    stored = false;
    assert.equal(coverOnTurn(first, 'hero_3'), undefined);

    stored = true;
    second.destroy();
    assert.equal(coverOnTurn(first, 'hero_4'), 'half');
  });
});
