import assert from 'node:assert/strict';

import { beforeEach, describe, it } from 'vitest';

import { loadClientModules } from './helpers/clientModules.mjs';
import {
  answeredSave,
  createActor,
  createCreature,
  createEffect,
  createRequestRoll,
  createToken,
  engine,
  withHp,
} from './scenarios/_fixtures.mjs';

/**
 * Урон по персонажу на нуле хитов — всеми путями, какими он приходит.
 *
 * Провал спасброска от смерти, два провала от крита, смерть от урона не меньше
 * максимума хитов и «стабилен», который урон снимает, считает сервер. Удар
 * клиента доходит до него боевым снимком: здесь снимок принимает настоящая
 * система, а мир обновляется её ответом.
 */

const MAX_HP = 20;
const HERO_ID = 'hero';
const EMPTY_SERIES = { successes: 0, failures: 0 };

/** Приложение глазами клиента: мир — ответы сервера */
const host = {
  world: new Map(),
  messages: [],
  replaced: [],
  assigned: new Map(),
  scene: null,
  /** Боевые снимки клиента */
  states: [],
  /** Возможности ядра на сервере */
  context: undefined,
  roll: () => 10,
};

const chatStore = {
  isGmOnlyRoll: false,
  isPrivateRoll: false,
  get messages() {
    return host.messages;
  },
  getSocket: () => ({}),
  sendMessage: () => 'message',
  appendFollowUp: () => true,
  replaceFollowUp: (_messageId, _followUpId, replacement) => {
    host.replaced.push(replacement);

    return true;
  },
};

const modules = await loadClientModules(
  `
    export * from './src/client/composables/attackDamageActions.ts';
    export { damageWorldEntity } from './src/client/composables/worldEntityDamage.ts';
    export { useSpellResolution } from './src/client/composables/useSpellResolution.ts';
    export { planProjectileVolley, rollProjectileVolley } from './src/client/composables/projectileVolley.ts';
    export { rollOnServer } from './src/client/composables/serverRolls.ts';
    export { changeEntityCombatState } from './src/client/composables/entityCombatWrite.ts';
    export { activateEffectOnEntity, applyDamagePartsToCopy, collectActiveEffects, Dnd5eVttSystem, pickCombatState } from '@vtt/shared/system/dnd.js';
    export { applyEntityPatch, systemRegistry } from '@vtt/shared';
  `,
  {
    '@/stores/chatStore': { useChatStore: () => chatStore },
    '@/stores/diceRollerStore': {
      useDiceRollerStore: () => ({
        isDiceBoxReady: false,
        animateRoll: () => {},
        checkFormula: () => {},
        requestRolls: (formulas) =>
          Promise.resolve({
            ok: true,
            rolls: formulas.map((formula) => ({
              formula,
              total: host.roll(formula),
              details: '',
              dice: [{ sides: 20, values: [host.roll(formula)], dropped: [] }],
              serverRollIds: ['roll'],
            })),
          }),
      }),
    },
    '@/stores/targetStore': {
      useTargetStore: () => ({
        targetTokenId: null,
        targetActorId: null,
        targetName: null,
        getTargetActor: () => null,
      }),
    },
    '@/stores/worldStore': {
      useWorldStore: () => ({
        isGM: true,
        canPerformActions: true,
        currentUser: { id: 'gm', username: 'Мастер' },
        currentWorld: { id: 'world', users: [{ id: 'gm', role: 'admin' }] },
        currentScene: host.scene,
        connectionState: { loggedAsUserId: 'gm', currentWorldId: 'world' },
        currentUserRestrictions: {},
        updateActor: () => {},
        updateCreature: () => {},
      }),
    },
    '@/stores/projectileStore': {
      useProjectileStore: () => ({
        isActive: true,
        assignedTargets: host.assigned,
        assignedProjectilesCount: 1,
        stopTargeting: () => {},
      }),
    },
    '@/stores/actionPromptStore': {
      useActionPromptStore: () => ({
        addPrompt: () => {},
        removePrompt: () => {},
      }),
    },
    '@/stores/initiativeStore': {
      useInitiativeStore: () => ({ encounter: null }),
    },
    '@/stores/auraStore': {
      useAuraStore: () => ({ getAmbientEffectsForActor: () => [] }),
    },
    '@/stores/systemSettingsStore': {
      useSystemSettingsStore: () => ({ getValue: () => undefined }),
    },
    '@/stores/spellTemplateStore': { useSpellTemplateStore: () => ({}) },
    '@/system-runtime/sceneSight': { getSightBetween: () => null },
    '@/shared_ui/composables/useModalManager': {
      useModalManager: () => ({
        openModal: () => 'modal',
        closeModal: () => {},
        getModal: () => undefined,
      }),
    },
    '@/shared_ui/composables': {
      usePermissions: () => ({ hasPermission: { value: () => true } }),
    },
    '@/core/entityUtils': {
      emitEntityCombatState: (_socket, copy) => receiveCombatState(copy),
      emitEntityPatch: (_socket, entityId, operations) =>
        Promise.resolve(receivePatch(entityId, operations)),
      collectWorldEntities: () => [...host.world.values()],
      findEntityInWorld: (_world, entityId) => host.world.get(entityId),
    },
    '@vueuse/core': { promiseTimeout: () => Promise.resolve() },
    'stores/systemToastStore': {
      useSystemToastStore: () => ({ add: () => {} }),
    },
    'stores/systemDataStore': {
      useSystemDataStore: () => ({ damageTypes: [] }),
    },
  },
);

const server = new modules.Dnd5eVttSystem();

modules.systemRegistry.register({
  id: 'death-saves-test',
  collectActiveEffects: modules.collectActiveEffects,
});

modules.systemRegistry.setActiveSessionSystem('death-saves-test');

/** Боевой снимок клиента ложится на сущность сервера */
function receiveCombatState(copy) {
  const entity = structuredClone(host.world.get(copy.id));

  const state = modules.pickCombatState(copy);

  host.states.push(state);
  server.settleCombatState(entity, state, host.context);

  server.normalizeActor?.(entity);
  host.world.set(entity.id, entity);
}

/** Правка листа ложится на сущность сервера */
function receivePatch(entityId, operations) {
  const applied = modules.applyEntityPatch(
    structuredClone(host.world.get(entityId)),
    operations,
  );

  assert.ok(applied.ok, 'правка листа легла');
  server.normalizeActor(applied.value);
  host.world.set(entityId, applied.value);

  return { ok: true, changed: true };
}

/** Даёт отработать промисам действия */
function settle() {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/**
 * Ставит в мир персонажа.
 *
 * @param {number} hitPoints - текущие хиты
 * @param {object} deathSaves - серия спасбросков от смерти
 * @param {object} overrides - остальные поля
 */
function placeHero(hitPoints = 0, deathSaves = EMPTY_SERIES, overrides = {}) {
  const placed = withHp(
    createActor,
    hitPoints,
    {
      id: HERO_ID,
      name: 'Гримли',
      ownerIds: ['gm'],
      autoSaves: true,
      ...overrides,
    },
    MAX_HP,
  );

  placed.system.deathSaves = { ...deathSaves };
  host.world.set(HERO_ID, placed);

  return placed;
}

const hero = () => host.world.get(HERO_ID);
const series = () => engine.readDeathSaves(hero());

/** Мёртв ли персонаж: метка состояния */
function isDead() {
  return hero().activeEffects.some(
    (effect) => effect.conditionKey === engine.DEATH_CONDITION_KEY,
  );
}

/** Контекст каста мастера */
function castOf(spell) {
  return {
    spell,
    damageTotal: 0,
    spellSaveDC: 30,
    actors: [...host.world.values()],
    socket: {},
    casterId: 'mage',
  };
}

/** Заклинание без эффектов */
function spellOf(overrides = {}) {
  return {
    id: 'spell',
    name: 'Огонь',
    level: 1,
    saveType: 'none',
    damageParts: [{ formula: '1к8@dmg.fire' }],
    activeEffects: [],
    ...overrides,
  };
}

/** Урон частями: оружие с частями, действия существ, эффекты при попадании */
async function dealParts(amount, isCritical = false) {
  await modules.useSpellResolution().resolveSpellDamageWithParts(
    castOf(spellOf()),
    [
      {
        formula: '1к8',
        amount,
        values: [amount],
        type: 'fire',
        isHealing: false,
        target: 'selected',
        critical: isCritical,
      },
    ],
    { scene: null, cachedTemplate: null, targetEntities: [hero()] },
  );
}

/** Залп одним снарядом */
async function dealVolley(amount) {
  const scene = { tokens: [{ id: 'token_hero', actorId: HERO_ID }] };
  const context = castOf(spellOf());

  host.assigned = new Map([['token_hero', 1]]);
  host.scene = scene;
  host.roll = () => amount;

  const volley = await modules.rollProjectileVolley(
    modules.planProjectileVolley({
      spell: context.spell,
      casterId: 'mage',
      damageFormula: '1к8',
      bonusDamageParts: [],
      attack: undefined,
    }),
    (formula) => modules.rollOnServer(formula, 'Огонь'),
  );

  await modules
    .useSpellResolution()
    .resolveSpellDamage(context, { volley, scene });
}

/** Область со спасброском: спасбросок провален, половина — при успехе */
async function dealSaved(amount) {
  host.roll = () => 5;

  await modules.useSpellResolution().resolveSpellDamage(
    {
      ...castOf(spellOf({ saveType: 'dexterity', saveEffect: 'half' })),
      damageTotal: amount,
    },
    { scene: null, cachedTemplate: null, targetEntities: [hero()] },
  );
}

/** Одна формула урона: удар оружием */
function dealWeapon(amount, critical = false) {
  modules.damageWorldEntity(HERO_ID, amount, false, 'fire', { critical });
}

/** Провал «Вырваться»: урон частями в копию цели */
function dealEscapeFailure(amount) {
  modules.changeEntityCombatState(
    HERO_ID,
    (current) =>
      modules.applyDamagePartsToCopy(current, [
        { total: amount, type: 'fire', formula: `${amount}` },
      ]).entity,
  );
}

const CLIENT_PATHS = [
  ['удар одной формулой', dealWeapon],
  ['урон частями', dealParts],
  ['залп', dealVolley],
  ['область со спасброском', dealSaved],
  ['провал «Вырваться»', dealEscapeFailure],
];

beforeEach(() => {
  Object.assign(host, {
    world: new Map([['mage', createActor({ id: 'mage', name: 'Маг' })]]),
    messages: [],
    replaced: [],
    assigned: new Map(),
    scene: null,
    states: [],
    context: undefined,
    roll: () => 10,
  });
});

describe('урон клиента по персонажу на нуле хитов', () => {
  for (const [title, deal] of CLIENT_PATHS) {
    it(`${title}: провал, у стабильного серия начинается заново`, async () => {
      placeHero(0, { successes: 1, failures: 1 });
      await deal(5);
      assert.deepEqual(series(), { successes: 1, failures: 2 });

      placeHero(0, { successes: 3, failures: 0, stable: true });
      await deal(5);
      assert.deepEqual(series(), { successes: 0, failures: 1 });
    });

    it(`${title}: урон не меньше максимума — смерть`, async () => {
      placeHero();
      await deal(MAX_HP);
      assert.equal(isDead(), true);
    });

    it(`${title}: остаток удара до нуля не меньше максимума — смерть`, async () => {
      placeHero(5);
      await deal(MAX_HP + 5);
      assert.equal(isDead(), true);

      placeHero(5);
      await deal(MAX_HP + 4);
      assert.equal(isDead(), false);
      assert.deepEqual(series(), EMPTY_SERIES);
    });

    it(`${title}: временные хиты и иммунитет провала не дают`, async () => {
      placeHero();
      hero().system.hitPoints.temp = 8;
      await deal(5);
      assert.deepEqual(series(), EMPTY_SERIES);
      assert.equal(engine.resolveEntityTempHp(hero()), 3);

      // Сверх временных хитов урон до персонажа дошёл
      await deal(5);
      assert.deepEqual(series(), { successes: 0, failures: 1 });

      placeHero(0, EMPTY_SERIES, {
        activeEffects: [
          createEffect('Огнеупорный', { flags: ['immunity.fire'] }),
        ],
      });

      await deal(5);
      assert.deepEqual(series(), EMPTY_SERIES);
    });

    it(`${title}: у существа на нуле спасбросков нет`, async () => {
      const wolf = withHp(createCreature, 0, { id: HERO_ID, autoSaves: true });

      host.world.set(HERO_ID, wolf);
      await deal(5);
      assert.equal(hero().system.deathSaves, undefined);
    });
  }

  it('крит — два провала', async () => {
    placeHero();
    dealWeapon(5, true);
    assert.deepEqual(series(), { successes: 0, failures: 2 });

    placeHero();
    await dealParts(5, true);
    assert.deepEqual(series(), { successes: 0, failures: 2 });
  });

  it('эффект «при включении» с уроном числом — тоже провал', () => {
    const cursed = createEffect('Проклятый клинок', {
      disabled: true,
      triggers: [
        {
          id: 'trigger_cost',
          event: 'activate',
          actions: [
            { type: 'damage', parts: [{ formula: '5', type: 'necrotic' }] },
          ],
        },
      ],
    });

    placeHero(0, EMPTY_SERIES, { activeEffects: [cursed] });

    modules.changeEntityCombatState(HERO_ID, (current) =>
      modules.activateEffectOnEntity(current, cursed.id),
    );

    assert.deepEqual(series(), { successes: 0, failures: 1 });
    assert.equal(host.states.at(-1).damage[0].taken, 5);
  });
});

describe('серия атак по лежащему', () => {
  /**
   * «Палящий луч» по герою: у каждого луча свой бросок попадания.
   *
   * @param {number[]} attacks - выпавшее на d20 по лучам
   * @param {number[]} damages - урон попавших лучей
   */
  async function castRays(attacks, damages) {
    const scene = { tokens: [{ id: 'token_hero', actorId: HERO_ID }] };
    const context = castOf(spellOf());
    const attackRolls = [...attacks];
    const damageRolls = [...damages];

    host.scene = scene;
    host.assigned = new Map([['token_hero', attacks.length]]);

    // Стенд спрашивает значение дважды: итогом и гранью кости
    const drawn = [];

    host.roll = (formula) => {
      if (drawn.length === 0) {
        const value = (
          formula.includes('20') ? attackRolls : damageRolls
        ).shift();

        drawn.push(value);

        return value;
      }

      return drawn.pop();
    };

    const volley = await modules.rollProjectileVolley(
      modules.planProjectileVolley({
        spell: context.spell,
        casterId: 'mage',
        damageFormula: '2к6',
        bonusDamageParts: [],
        attack: {
          attackModifier: 30,
          rollMode: 'normal',
          attackType: 'ranged',
          bonusDiceFormulasByTarget: new Map(),
        },
      }),
      (formula) => modules.rollOnServer(formula, 'Луч'),
    );

    await modules
      .useSpellResolution()
      .resolveSpellDamage(context, { volley, scene });
  }

  it('каждое попадание — свой провал, промах не в счёт', async () => {
    placeHero();
    await castRays([15, 1, 15], [7, 7]);
    assert.deepEqual(series(), { successes: 0, failures: 2 });
  });

  it('крит даёт два провала только своему лучу', async () => {
    placeHero();
    await castRays([20, 15], [4, 4]);
    assert.equal(isDead(), true, 'два провала крита и один обычный');

    placeHero();
    await castRays([20], [4]);
    assert.deepEqual(series(), { successes: 0, failures: 2 });
  });

  it('с максимумом сверяется каждый луч, а не их сумма', async () => {
    placeHero();
    await castRays([15, 15], [12, 12]);
    assert.equal(isDead(), false);
    assert.deepEqual(series(), { successes: 0, failures: 2 });

    placeHero();
    await castRays([15], [MAX_HP]);
    assert.equal(isDead(), true);
  });

  it('луч, опустивший до нуля, провала не даёт, следующие — дают', async () => {
    placeHero(10);
    await castRays([15, 15, 15], [4, 8, 5]);
    assert.equal(engine.resolveEntityCurrentHp(hero()), 0);
    assert.deepEqual(series(), { successes: 0, failures: 1 });
  });

  it('сопротивление и временные хиты делятся по лучам без потери урона', async () => {
    placeHero(20, EMPTY_SERIES, {
      activeEffects: [createEffect('Стойкий', { flags: ['resistance.fire'] })],
    });

    hero().system.hitPoints.temp = 4;
    await castRays([15, 15], [7, 7]);

    // 14 пополам — 7: 4 приняли временные хиты, 3 — текущие
    assert.equal(engine.resolveEntityTempHp(hero()), 0);
    assert.equal(engine.resolveEntityCurrentHp(hero()), 17);
  });

  it('спасбросок концентрации — на каждое попадание', async () => {
    const concentrating = createEffect('Концентрация', {
      triggers: [
        {
          id: 'trigger_concentration',
          event: 'damageTaken',
          save: {
            ability: 'constitution',
            dc: 10,
            dcFormula: engine.CONCENTRATION_SAVE_DC_FORMULA,
          },
          actions: [{ type: 'removeSelf', on: 'failed' }],
        },
      ],
    });

    placeHero(MAX_HP, EMPTY_SERIES, {
      autoSaves: false,
      activeEffects: [concentrating],
    });

    const asked = createRequestRoll();

    host.context = { requestRoll: asked.requestRoll };
    await castRays([15, 15], [3, 4]);
    assert.equal(asked.requests.length, 2);
  });
});

describe('кнопки под уроном', () => {
  /**
   * Бьёт персонажа и кладёт карточку удара в чат.
   *
   * @param {number} amount - урон 1к8
   * @returns {object} контекст кнопок
   */
  function strikeWithCard(amount) {
    const details = { critical: false };

    const { result, consequences } = modules.damageWorldEntity(
      HERO_ID,
      amount,
      false,
      'slashing',
      details,
    );

    return cardOf(
      engine.buildSingleTargetDamageRecord({
        label: 'Меч',
        formula: '1к8',
        damageType: 'slashing',
        targetId: HERO_ID,
        result,
        details,
        roll: { total: amount, values: [amount] },
        consequences,
      }),
      engine.ATTACK_DAMAGE_FOLLOW_UP_KIND,
    );
  }

  /** Карточка чата с записью урона */
  function cardOf(record, kind) {
    const followUp = {
      id: `follow-up-${host.replaced.length}-${kind}`,
      type: 'text',
      content: '',
      timestamp: 0,
      kind,
      payload: engine.serializeAttackDamageRecord(record),
    };

    const message = { id: 'message', authorId: 'gm', followUps: [followUp] };

    host.messages = [message];

    return { message, followUp };
  }

  /** Новое состояние серии названо и в блоке, и в запасном тексте карточки */
  function assertSeriesNote(pattern) {
    const { blocks, content } = host.replaced.at(-1);

    assert.match(blocks[0].note, pattern);
    assert.match(content, pattern);
  }

  /** Карточка после нажатия: её дополнение заменила кнопка */
  function nextCard() {
    const replacement = host.replaced.at(-1);
    const followUp = { id: `next-${host.replaced.length}`, ...replacement };
    const message = { id: 'message', authorId: 'gm', followUps: [followUp] };

    host.messages = [message];

    return { message, followUp };
  }

  it('«Крит» добавляет провал, «Не крит» убирает, «Отменить» возвращает серию', async () => {
    placeHero(0, { successes: 2, failures: 0 });

    const card = strikeWithCard(5);

    assert.deepEqual(series(), { successes: 2, failures: 1 });

    host.roll = () => 3;
    modules.toggleAttackDamageCritical(card);
    await settle();
    assert.deepEqual(series(), { successes: 2, failures: 2 });
    assertSeriesNote(/успехи 2\/3, провалы 2\/3/u);

    modules.toggleAttackDamageCritical(nextCard());
    await settle();
    assert.deepEqual(series(), { successes: 2, failures: 1 });

    modules.revertAttackDamage(nextCard());
    await settle();
    assert.deepEqual(series(), { successes: 2, failures: 0 });
    assertSeriesNote(/успехи 2\/3, провалы 0\/3/u);
  });

  it('«Половина» снимает смерть от урона не меньше максимума, полный урон возвращает', async () => {
    placeHero();

    const card = strikeWithCard(MAX_HP);

    assert.equal(isDead(), true);

    modules.toggleAttackDamageHalf(card);
    await settle();
    assert.equal(isDead(), false);
    assert.deepEqual(series(), { successes: 0, failures: 1 });

    modules.toggleAttackDamageHalf(nextCard());
    await settle();
    assert.equal(isDead(), true);
    assertSeriesNote(/Гримли: погибает/u);

    modules.revertAttackDamage(nextCard());
    await settle();
    assert.equal(isDead(), false);
    assert.deepEqual(series(), EMPTY_SERIES);
  });

  it('«Отменить» мгновенную смерть: хиты выше нуля, серия закрыта', async () => {
    placeHero(5);

    const card = strikeWithCard(MAX_HP + 5);

    assert.equal(isDead(), true);
    modules.revertAttackDamage(card);
    await settle();

    assert.equal(isDead(), false);
    assert.equal(engine.resolveEntityCurrentHp(hero()), 5);
    assertSeriesNote(/хиты выше нуля/u);
  });

  it('удар, не тронувший серию, о ней и не говорит', async () => {
    placeHero(MAX_HP);
    modules.revertAttackDamage(strikeWithCard(5));
    await settle();

    const [block] = host.replaced.at(-1).blocks;

    assert.equal(block.note, undefined);
  });

  it('«Отменить» возвращает «стабилен»', async () => {
    const stable = { successes: 3, failures: 0, stable: true };

    placeHero(0, stable);

    const card = strikeWithCard(5);

    assert.deepEqual(series(), { successes: 0, failures: 1 });

    modules.revertAttackDamage(card);
    await settle();
    assert.deepEqual(series(), stable);
    assertSeriesNote(/стабилен/u);
  });

  it('«Нанести урон» после отмены снова даёт провал', async () => {
    placeHero();

    const card = strikeWithCard(5);

    modules.revertAttackDamage(card);
    await settle();
    assert.deepEqual(series(), EMPTY_SERIES);

    host.roll = () => 6;
    modules.reapplyAttackDamage(nextCard());
    await settle();
    assert.deepEqual(series(), { successes: 0, failures: 1 });
  });
});

describe('кнопки под несколькими ударами', () => {
  /** Номер карточки: дополнения чата различаются по id */
  let cardCount = 0;

  /**
   * Бьёт персонажа и отдаёт его карточку: кнопки под ней нажимаются в любом
   * порядке с кнопками под другими ударами.
   *
   * @param {number} amount - урон
   * @param {boolean} critical - крит: половина урона — кости крита
   * @returns {object} кнопки карточки
   */
  function hit(amount, critical = false) {
    const details = { critical };

    const { result, consequences } = modules.damageWorldEntity(
      HERO_ID,
      amount,
      false,
      'slashing',
      details,
    );

    const record = engine.buildSingleTargetDamageRecord({
      label: 'Меч',
      formula: critical ? '2к8' : '1к8',
      damageType: 'slashing',
      targetId: HERO_ID,
      result,
      details,
      roll: {
        total: amount,
        values: critical ? [amount / 2, amount / 2] : [amount],
      },
      consequences,
    });

    let fields = {
      kind: engine.ATTACK_DAMAGE_FOLLOW_UP_KIND,
      payload: engine.serializeAttackDamageRecord(record),
    };

    /** Нажимает кнопку под этой карточкой и ждёт замены дополнения */
    async function press(action) {
      cardCount += 1;

      const followUp = { id: `card-${cardCount}`, timestamp: 0, ...fields };

      const message = {
        id: `message-${cardCount}`,
        authorId: 'gm',
        followUps: [followUp],
      };

      host.messages = [message];
      action({ message, followUp });
      await settle();
      fields = host.replaced.at(-1);
    }

    return {
      critical: () => press(modules.toggleAttackDamageCritical),
      half: () => press(modules.toggleAttackDamageHalf),
      revert: () => press(modules.revertAttackDamage),
      /** Карточка, записанная до появления хитов и падения */
      forgetBeforeHit: () => {
        const parsed = engine.parseAttackDamageRecord(fields.payload);

        delete parsed.targets[0].beforeHit;
        fields.payload = engine.serializeAttackDamageRecord(parsed);
      },
    };
  }

  const counters = () => {
    const { successes, failures } = series();

    return [successes, failures];
  };

  it('«Крит» на раннем ударе: остаток считается от хитов до него, а не от снятого', async () => {
    placeHero(20);

    const first = hit(10);

    hit(10);
    host.roll = () => 20;

    // Удар стал 30 по 20 хитам: остаток 10 меньше максимума
    await first.critical();
    assert.equal(isDead(), false);
    assert.deepEqual(counters(), [0, 0]);
  });

  it('«Крит» на раннем ударе убивает, если остаток не меньше максимума', async () => {
    placeHero(20);

    const first = hit(10);

    hit(10);
    host.roll = () => 30;
    await first.critical();
    assert.equal(isDead(), true);

    await first.critical();
    assert.equal(isDead(), false);
    assert.deepEqual(counters(), [0, 0]);
  });

  it('старая карточка: удар, не исчерпавший хиты, серию не трогает', async () => {
    placeHero(20);

    const first = hit(10);

    hit(10);
    first.forgetBeforeHit();
    host.roll = () => 30;
    await first.critical();
    assert.equal(isDead(), false);
  });

  it('«Половина» на ударе до смертельного: персонаж мёртв, отмена смертельного возвращает провал', async () => {
    placeHero();

    const early = hit(4);
    const deadly = hit(20);

    assert.equal(isDead(), true);
    await early.half();
    assert.equal(isDead(), true);
    assert.deepEqual(counters(), [0, 3]);

    await deadly.revert();
    assert.equal(isDead(), false);
    assert.deepEqual(counters(), [0, 1]);
  });

  it('«Не крит» на раннем ударе: двух провалов мало — персонаж жив', async () => {
    placeHero();

    const early = hit(4, true);
    const last = hit(4);

    assert.equal(isDead(), true);
    await early.critical();
    assert.equal(isDead(), false);
    assert.deepEqual(counters(), [0, 2]);

    await early.critical();
    assert.equal(isDead(), true);

    await last.revert();
    assert.equal(isDead(), false);
    assert.deepEqual(counters(), [0, 2]);
  });

  it('«Отменить» ранний удар, когда третий провал дал другой', async () => {
    placeHero();

    const early = hit(4, true);

    hit(4);
    await early.revert();
    assert.equal(isDead(), false);
    assert.deepEqual(counters(), [0, 1]);
  });

  it('два урона не меньше максимума: без одного из них персонаж всё равно мёртв', async () => {
    placeHero();

    const first = hit(26);
    const second = hit(12);

    host.roll = () => 15;
    await second.critical();
    await first.half();
    assert.equal(isDead(), true);

    await first.revert();
    assert.equal(isDead(), true);

    await second.revert();
    assert.equal(isDead(), false);
    assert.deepEqual(counters(), [0, 0]);
  });

  it('причина смерти, пережившая уменьшение провалов, в счёт не идёт', () => {
    placeHero(0, {
      successes: 0,
      failures: 1,
      death: { failures: 3, massiveHits: 0 },
    });

    assert.deepEqual(series(), { successes: 0, failures: 1 });
  });

  it('«Отменить» ранний удар не оживляет убитого уроном не меньше максимума', async () => {
    placeHero();

    const early = hit(4);
    const deadly = hit(20);

    await early.revert();
    assert.equal(isDead(), true);

    await deadly.revert();
    assert.equal(isDead(), false);
    assert.deepEqual(counters(), [0, 0]);
  });

  it('четыре провала: убрать один — всё ещё смерть', async () => {
    placeHero();

    const first = hit(4, true);
    const second = hit(4);

    await second.revert();
    hit(4, true);
    assert.equal(isDead(), true);

    // Без двух провалов первого остаются два второго крита
    await first.critical();
    assert.equal(isDead(), true, 'один и два — три');

    await first.revert();
    assert.equal(isDead(), false);
    assert.deepEqual(counters(), [0, 2]);
  });

  it('карточка прежнего падения новую серию не меняет', async () => {
    placeHero();

    const old = hit(4);

    // Подняли лечением, уронили снова
    modules.damageWorldEntity(HERO_ID, 5, true, undefined, {});
    hit(5);
    hit(4);
    assert.deepEqual(counters(), [0, 1]);

    host.roll = () => 4;
    await old.critical();
    assert.deepEqual(counters(), [0, 1]);

    await old.revert();
    assert.deepEqual(counters(), [0, 1]);
  });

  it('падение и подъём мимо боя тоже начинают новую серию', async () => {
    placeHero();

    const old = hit(4);

    for (const current of [5, 0]) {
      const entity = structuredClone(hero());

      entity.system.hitPoints.current = current;
      server.normalizeActor(entity);
      host.world.set(HERO_ID, entity);
    }

    hit(4);
    await old.revert();
    assert.deepEqual(counters(), [0, 1]);
  });

  it('смерть неизвестно отчего кнопка чужого удара не снимает', async () => {
    placeHero();

    const early = hit(4);
    const entity = structuredClone(hero());

    entity.activeEffects = engine.withActorDeathMark([], true);
    host.world.set(HERO_ID, entity);

    await early.revert();
    assert.equal(isDead(), true);
    assert.deepEqual(counters(), [0, 1]);
  });
});

describe('урон сервера по персонажу на нуле хитов', () => {
  /** Эффект с уроном числом по событию */
  function harmful(event, overrides = {}) {
    return createEffect(`harm_${event}`, {
      triggers: [
        {
          id: `trigger_${event}`,
          event,
          actions: [
            { type: 'damage', parts: [{ formula: '5', type: 'fire' }] },
          ],
          ...overrides,
        },
      ],
    });
  }

  it('урон эффекта в начале хода — провал, сводка о нём говорит', () => {
    const victim = placeHero(0, EMPTY_SERIES, {
      activeEffects: [harmful('turnStart')],
    });

    const result = new engine.Dnd5eVttSystem().runTurnEffects(
      victim,
      'startOfTurn',
      {},
    );

    assert.equal(engine.readDeathSaves(victim).failures, 1);
    assert.match(result.chatSummary, /урон на 0 хитов — провал/u);
  });

  it('временные хиты приняли урон хода — провала нет', () => {
    const victim = placeHero(0, EMPTY_SERIES, {
      activeEffects: [harmful('turnStart')],
    });

    victim.system.hitPoints.temp = 10;
    new engine.Dnd5eVttSystem().runTurnEffects(victim, 'startOfTurn', {});
    assert.equal(engine.readDeathSaves(victim).failures, 0);
  });

  it('урон в ответ другому на нуле — провал у него', () => {
    const system = new engine.Dnd5eVttSystem();
    const attacker = placeHero();

    const shielded = withHp(createActor, MAX_HP, {
      id: 'shielded',
      activeEffects: [harmful('damageTaken', { recipient: 'other' })],
    });

    const copy = structuredClone(shielded);

    engine.applyTargetDamage(copy, 6, false, 'slashing', {
      sourceId: HERO_ID,
    });

    system.settleCombatState(shielded, engine.pickCombatState(copy), {
      getEntity: (entityId) => (entityId === HERO_ID ? attacker : undefined),
    });

    assert.equal(engine.readDeathSaves(attacker).failures, 1);
  });

  it('урон после ответа на спасбросок хода — провал один', async () => {
    const double = createRequestRoll();

    const victim = placeHero(0, EMPTY_SERIES, {
      autoSaves: false,
      ownerId: 'player',
      activeEffects: [
        harmful('turnStart', {
          save: { ability: 'constitution', dc: 15 },
          actions: [
            {
              type: 'damage',
              parts: [{ formula: '5', type: 'fire' }],
              on: 'failed',
            },
          ],
        }),
      ],
    });

    const result = new engine.Dnd5eVttSystem().runTurnEffects(
      victim,
      'startOfTurn',
      { requestRoll: double.requestRoll },
    );

    assert.equal(engine.readDeathSaves(victim).failures, 0);
    double.answer(answeredSave(false));
    (await result.deferred[0].resolution)(victim);
    assert.equal(engine.readDeathSaves(victim).failures, 1);
  });

  it('падение на нуле хитов — провал', () => {
    const victim = placeHero();

    new engine.Dnd5eVttSystem().applyMovementEffects(victim, {
      from: createToken(HERO_ID, 0, 0, { aboveFloor: 10 }),
      to: createToken(HERO_ID, 0, 0),
      distance: 0,
      steps: [],
      forced: false,
      stopped: false,
      verticalDistance: 10,
      fell: true,
    });

    assert.equal(engine.readDeathSaves(victim).failures, 1);
  });
});
