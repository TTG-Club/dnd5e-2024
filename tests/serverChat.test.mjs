import assert from 'node:assert/strict';

import { afterEach, beforeEach, describe, it, vi } from 'vitest';

import { loadEngineBundle } from './helpers/engineBundle.mjs';
import {
  answeredSave,
  createActor,
  createCreature,
  createEffect,
  createRequestRoll,
  createZone,
  MIN_ROLL,
  PLAYER_ID,
  strikeEntity,
  withHp,
  withRandom,
} from './scenarios/_fixtures.mjs';

/**
 * Сводки срабатываний, которые система пишет в чат сама
 * (`src/engine/triggerChatPost.ts`, чат ядра — `src/server/serverChat.ts`):
 * урон — с окраской боя, бросок существа ведущего — «только ведущему». Из
 * исхода для ядра они уходят, остальное ядро пишет как раньше.
 */

// Класс системы и движок — из одного бандла: журналы движка живут в WeakMap

const server = await loadEngineBundle(`
  export * from './src/engine/index.ts';
  export { Dnd5eSystem } from './src/server/dnd5eSystem.ts';
  export { pickServerChat } from './src/server/serverChat.ts';
`);

/** Ведущие мира: пишет первый, если действие не второго */
const GM_ID = 'user_gm';
const SECOND_GM_ID = 'user_gm_second';

/** Участники мира: пароль — как в записи ядра, системе он не нужен */
const USERS = [
  { id: PLAYER_ID, role: 'user', password: 'x' },
  { id: GM_ID, role: 'admin' },
  { id: SECOND_GM_ID, role: 'admin' },
];

/**
 * Урон в начале хода: к4 огнём и 2 ядом. Кости уходят сообщением-броском,
 * урон без костей — сводкой: исход несёт и то и другое
 */
const BURN = {
  triggers: [
    {
      id: 'trigger_burn',
      event: 'turnStart',
      actions: [{ type: 'damage', parts: [{ formula: '1к4', type: 'fire' }] }],
    },
    {
      id: 'trigger_smoke',
      event: 'turnStart',
      actions: [{ type: 'damage', parts: [{ formula: '2', type: 'poison' }] }],
    },
  ],
};

/** Урон огнём в начале хода со спасброском: провал — полный урон */
const BURN_WITH_SAVE = {
  triggers: [
    {
      id: 'trigger_burn_save',
      event: 'turnStart',
      save: { ability: 'constitution', dc: 15 },
      actions: [
        {
          type: 'damage',
          parts: [{ formula: '1к4', type: 'fire' }],
          halfOnSave: true,
        },
      ],
    },
  ],
};

/** Лечение в начале хода: урона нет */
const REGENERATION = {
  triggers: [
    {
      id: 'trigger_heal',
      event: 'turnStart',
      actions: [{ type: 'damage', parts: [{ formula: '1к4@heal' }] }],
    },
  ],
};

/**
 * Чат мира глазами серверной части: запоминает сообщения.
 *
 * @param {object} options - участники и ответ чата
 * @param {object[]} [options.users] - участники мира
 * @param {(message: object, index: number) => string | null} [options.answer] -
 *   id сообщения либо `null` — не принято
 * @returns {{ api: object, posts: object[] }} API системы и журнал сообщений
 */
function createWorldApi({
  users = USERS,
  answer = (_message, index) => `msg_${index}`,
} = {}) {
  const posts = [];

  return {
    posts,
    api: {
      chat: {
        post: (message) => {
          const id = answer(message, posts.length);

          if (id !== null) {
            posts.push(message);
          }

          return id;
        },
      },
      state: { getUsers: () => users },
    },
  };
}

/**
 * Запущенный мир с чатом.
 *
 * @param {object} [options] - как у {@link createWorldApi}
 * @returns {{ system: object, posts: object[] }} система и журнал сообщений
 */
function startWorld(options) {
  const world = createWorldApi(options);
  const system = new server.Dnd5eSystem();

  system.init(world.api);

  return { system, posts: world.posts };
}

/**
 * Герой с хитами и одним эффектом.
 *
 * @param {object} effect - поля эффекта
 * @param {object} overrides - поля героя
 * @returns {object} герой
 */
function heroWith(effect, overrides = {}) {
  return withHp(
    createActor,
    20,
    { activeEffects: [createEffect('Пламя', effect)], ...overrides },
    40,
  );
}

/**
 * Дракон, потративший «Дыхание (перезарядка 5–6)».
 *
 * @param {object} overrides - владельцы, эффекты
 * @returns {object} существо
 */
function dragonWithSpentBreath(overrides = {}) {
  const creature = withHp(createCreature, 50, {
    id: 'creature_dragon',
    name: 'Дракон',
    ...overrides,
  });

  creature.system.actions = [
    { name: 'Дыхание', description: [], recharge: 'D5' },
  ];

  server.normalizeCreature(creature);

  const [breath] = creature.system.actions;

  server.writeTriggerUsage(
    creature,
    server.spendActionLimit(
      server.readTriggerUsage(creature),
      server.buildActionLimitKey(breath.id),
      server.resolveActionLimit(breath),
      true,
    ),
  );

  return creature;
}

/**
 * Начало хода с наименьшими бросками.
 *
 * @param {object} system - система мира
 * @param {object} entity - чей ход
 * @param {object} [context] - возможности ядра
 * @returns {object} исход для ядра
 */
function startTurn(system, entity, context) {
  return withRandom([MIN_ROLL], () =>
    system.runTurnEffects(entity, 'startOfTurn', context),
  );
}

// Запуск и остановку мира, как и сбой чата, система пишет в журнал сервера
beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('урон хода пишет сама система', () => {
  it('бросок, за ним сводка — с окраской боя; ядру писать нечего', () => {
    const { system, posts } = startWorld();
    const hero = heroWith(BURN);
    const result = startTurn(system, hero);

    assert.equal(result.changed, true);
    assert.equal(server.resolveEntityCurrentHp(hero), 17);
    assert.equal(result.chatSummary, null);
    assert.deepEqual(result.chatRolls, []);

    assert.equal(posts.length, 2);

    const [roll, summary] = posts;

    // Текст броска — формула, как у сообщений ядра
    assert.equal(roll.content, roll.rollData.formula);
    assert.equal(roll.tone, 'damage');
    assert.equal(roll.authorUserId, GM_ID);

    assert.match(summary.content, /Пламя/);
    assert.equal(summary.rollData, undefined);
    assert.equal(summary.tone, 'damage');
    assert.equal(summary.authorUserId, GM_ID);

    // Сообщение видят все, как и сводку ядра; подписи именем сущности нет
    for (const post of posts) {
      assert.equal(post.isGmOnly, undefined);
      assert.equal(post.audienceUserIds, undefined);
      assert.equal(post.speakerEntityId, undefined);
    }
  });

  it('исход без урона остаётся ядру нетронутым', () => {
    const { system, posts } = startWorld();
    const plainSystem = new server.Dnd5eVttSystem();

    const result = startTurn(system, heroWith(REGENERATION));

    assert.deepEqual(posts, []);
    assert.equal(result.chatRolls.length, 1);

    assert.equal(
      result.chatSummary,
      startTurn(plainSystem, heroWith(REGENERATION)).chatSummary,
    );
  });

  it('урон по ответу игрока на спасбросок — тоже', async () => {
    const { system, posts } = startWorld();
    const hero = heroWith(BURN_WITH_SAVE, { ownerIds: [PLAYER_ID] });
    const double = createRequestRoll();

    const asked = startTurn(system, hero, { requestRoll: double.requestRoll });

    assert.deepEqual(posts, []);
    double.answer(answeredSave(false));

    const apply = await asked.deferred[0].resolution;
    const applied = withRandom([MIN_ROLL], () => apply(hero));

    assert.equal(applied.changed, true);
    assert.equal(applied.chatSummary, null);

    assert.deepEqual(
      posts.map((post) => [post.tone, post.rollData !== undefined]),
      [
        ['damage', true],
        ['damage', false],
      ],
    );
  });

  it('ответ после остановки мира достаётся ядру: чата уже нет', async () => {
    const { system, posts } = startWorld();
    const hero = heroWith(BURN_WITH_SAVE, { ownerIds: [PLAYER_ID] });
    const double = createRequestRoll();
    const asked = startTurn(system, hero, { requestRoll: double.requestRoll });

    system.destroy();
    double.answer(answeredSave(false));

    const apply = await asked.deferred[0].resolution;

    assert.match(apply(hero).chatSummary, /Пламя/);
    assert.deepEqual(posts, []);
  });
});

describe('перезарядка, которую бросил сервер', () => {
  const NO_RECIPIENT = { status: 'noRecipient' };

  /**
   * Начало хода дракона, чей бросок просить некого.
   *
   * @param {object} system - система мира
   * @param {object} creature - дракон
   * @returns {Promise<object>} исход для ядра
   */
  async function rechargeByServer(system, creature) {
    const double = createRequestRoll();

    const asked = startTurn(system, creature, {
      requestRoll: double.requestRoll,
    });

    double.answer(NO_RECIPIENT);

    return (await asked.deferred[0].resolution)(creature);
  }

  it('существо ведущего — строку видит только ведущий', async () => {
    const { system, posts } = startWorld();
    const applied = await rechargeByServer(system, dragonWithSpentBreath());

    assert.equal(applied.chatSummary, null);
    assert.equal(applied.guardedSummary, undefined);
    assert.equal(posts.length, 1);
    assert.match(posts[0].content, /перезарядка «Дыхание».*бросок сервера/s);
    assert.equal(posts[0].isGmOnly, true);
    assert.equal(posts[0].authorUserId, GM_ID);
    assert.equal(posts[0].tone, undefined);
  });

  it('существо, чей владелец — ведущий либо ушедший участник, — тоже секрет', async () => {
    for (const ownerId of [SECOND_GM_ID, 'user_gone']) {
      const { system, posts } = startWorld();

      const applied = await rechargeByServer(
        system,
        dragonWithSpentBreath({ ownerIds: [ownerId] }),
      );

      assert.equal(applied.chatSummary, null, ownerId);
      assert.equal(posts[0].isGmOnly, true, ownerId);
    }
  });

  it('существо игрока — строка открыта всем и остаётся ядру', async () => {
    const { system, posts } = startWorld();

    const applied = await rechargeByServer(
      system,
      dragonWithSpentBreath({ ownerIds: [PLAYER_ID] }),
    );

    assert.match(applied.chatSummary, /перезарядка «Дыхание»/);
    assert.deepEqual(posts, []);
  });

  it('с уроном того же хода не смешивается: урон — всем, бросок — ведущему', () => {
    const { system, posts } = startWorld();

    const dragon = dragonWithSpentBreath({
      activeEffects: [createEffect('Пламя', BURN)],
    });

    const result = startTurn(system, dragon);

    assert.equal(result.chatSummary, null);

    assert.deepEqual(
      posts.map((post) => [post.tone, post.isGmOnly]),
      [
        ['damage', undefined],
        ['damage', undefined],
        [undefined, true],
      ],
    );

    const open = posts.filter((post) => !post.isGmOnly);

    assert.ok(open.every((post) => !post.content.includes('Дыхание')));
  });

  it('чат не принял или ведущего нет — молчание, а не строка всем', async () => {
    const worlds = [
      startWorld({ answer: () => null }),
      startWorld({ users: [{ id: PLAYER_ID, role: 'user' }] }),
    ];

    const applied = await Promise.all(
      worlds.map(({ system }) =>
        rechargeByServer(system, dragonWithSpentBreath()),
      ),
    );

    assert.deepEqual(
      applied.map((result) => [result.chatSummary, result.guardedSummary]),
      [
        [null, undefined],
        [null, undefined],
      ],
    );

    assert.ok(worlds.every(({ posts }) => posts.length === 0));
  });
});

describe('чат недоступен — урон пишет ядро, как раньше', () => {
  /** Чат, который роняет исключение */
  const throwingChat = {
    answer: () => {
      throw new Error('чат упал');
    },
  };

  const cases = [
    ['сообщение не принято', () => startWorld({ answer: () => null })],
    ['ведущего в мире нет', () => startWorld({ users: [USERS[0]] })],
    ['участники негодной формы', () => startWorld({ users: 'никого' })],
    ['чат упал', () => startWorld(throwingChat)],
    [
      'ядро чата не отдаёт',
      () => {
        const system = new server.Dnd5eSystem();

        system.init({});

        return { system, posts: [] };
      },
    ],
  ];

  for (const [name, start] of cases) {
    it(name, () => {
      const { system, posts } = start();
      const hero = heroWith(BURN);
      const result = startTurn(system, hero);

      assert.equal(result.changed, true);
      assert.equal(result.chatRolls.length, 1);
      assert.match(result.chatSummary, /Пламя/);
      assert.deepEqual(posts, []);
    });
  }

  it('бросок принят, сводка нет — сводка остаётся ядру', () => {
    const { system, posts } = startWorld({
      answer: (message) => (message.rollData ? 'msg_roll' : null),
    });

    const result = startTurn(system, heroWith(BURN));

    assert.equal(posts.length, 1);
    assert.deepEqual(result.chatRolls, []);
    assert.match(result.chatSummary, /Пламя/);
  });
});

describe('какие хуки перехвачены', () => {
  it('зона — нет: её сводку ядро адресует тем, кому видна фишка', () => {
    const { system, posts } = startWorld();
    const hero = withHp(createActor, 20);

    const zone = createZone('zone_fire', [
      createEffect('Костёр', {
        areaTrigger: 'enter',
        damageParts: [{ formula: '3', type: 'fire' }],
      }),
    ]);

    const result = withRandom([MIN_ROLL], () =>
      system.syncAreaEffects(hero, new Set(), new Set([zone.id]), [zone]),
    );

    assert.match(result.chatSummary, /Костёр/);
    assert.deepEqual(posts, []);
  });

  const CASTER_ID = 'actor_caster';
  const CAST_ID = 'cast_curse';

  /**
   * Срабатывание с уроном числом: итог весь в сводке, костей нет.
   *
   * @param {object} trigger - событие и его поля
   * @param {object} [effect] - поля эффекта
   * @returns {object} эффект
   */
  const scorch = (trigger, effect = {}) =>
    createEffect('Ожог', {
      triggers: [
        {
          id: 'trigger_scorch',
          actions: [
            { type: 'damage', parts: [{ formula: '2', type: 'fire' }] },
          ],
          ...trigger,
        },
      ],
      ...effect,
    });

  /** Урон в миг, когда испуг кончился по сроку */
  const afterFright = scorch({
    event: 'conditionLost',
    conditionKey: 'frightened',
  });

  /**
   * Испуг с заданным сроком.
   *
   * @param {object} duration - срок
   * @returns {object} эффект
   */
  const fright = (duration) => ({
    ...server.buildConditionActiveEffect('frightened'),
    duration,
  });

  /** Перехваченные хуки: эффекты героя и сам вызов ядра */
  const hooks = {
    runTurnEffects: {
      effects: [scorch({ event: 'turnStart' })],
      run: (system, hero) => system.runTurnEffects(hero, 'startOfTurn', {}),
    },
    runSourceTurnEffects: {
      effects: [
        scorch(
          { event: 'turnStart', turnOf: 'source' },
          { sourceActorId: CASTER_ID },
        ),
      ],
      run: (system, hero) =>
        system.runSourceTurnEffects(hero, CASTER_ID, 'startOfTurn', {
          getEntity: (id) =>
            id === CASTER_ID ? createActor({ id: CASTER_ID }) : undefined,
          isInCombat: () => true,
        }),
    },
    expireTurnEffects: {
      effects: [
        afterFright,
        fright({ type: 'turn', turnAnchor: 'carrier', turnTiming: 'end' }),
      ],
      run: (system, hero) =>
        system.expireTurnEffects(hero, hero.id, 'end', new Set([hero.id]), {}),
    },
    decrementEffectDurations: {
      effects: [
        afterFright,
        fright({ type: 'rounds', value: 1, remaining: 1 }),
      ],
      run: (system, hero) => system.decrementEffectDurations(hero, {}),
    },
    expireTimedEffects: {
      effects: [afterFright, fright({ type: 'minutes', expiresAt: 10 })],
      run: (system, hero) => system.expireTimedEffects(hero, 20, {}),
    },
    removeCastEffects: {
      effects: [
        scorch(
          { event: 'castEnd' },
          { sourceActorId: CASTER_ID, castId: CAST_ID },
        ),
      ],
      run: (system, hero) =>
        system.removeCastEffects(hero, CASTER_ID, new Set([CAST_ID]), {}),
    },
    settleCombatState: {
      effects: [scorch({ event: 'damageTaken' })],
      run: (system, hero) => strikeEntity(system, hero, 1, 'cold'),
    },
    handleClientEvent: {
      effects: [scorch({ event: 'activate' }, { id: 'effect_scorch' })],
      run: (system, hero) =>
        system.handleClientEvent(
          server.buildOwnEffectActionEvent(hero.id, 'effect_scorch'),
          {
            userId: PLAYER_ID,
            isGameMaster: false,
            getEntity: (id) => (id === hero.id ? hero : undefined),
            canControl: () => true,
          },
        ),
    },
  };

  for (const [name, { effects, run }] of Object.entries(hooks)) {
    it(`${name} — да: урон в чате окрашен, ядру сводка не достаётся`, () => {
      const { system, posts } = startWorld();
      const hero = withHp(createActor, 20, { activeEffects: effects });
      const [result] = [run(system, hero)].flat();

      assert.equal(result.changed, true);
      assert.equal(result.chatSummary, null);

      const painted = posts.filter((post) => post.tone === 'damage');

      assert.equal(painted.length, 1);
      assert.match(painted[0].content, /Ожог.*−2/s);
    });
  }

  it('событие клиента пишет игрок от имени нажавшего кнопку', () => {
    const { system, posts } = startWorld();
    const { effects, run } = hooks.handleClientEvent;
    const hero = withHp(createActor, 20, { activeEffects: effects });

    run(system, hero);

    assert.deepEqual(
      posts.map((post) => [post.authorUserId, post.speakerEntityId]),
      [[PLAYER_ID, hero.id]],
    );
  });

  it('боевой снимок: ответ о приёме снимка сохраняется', () => {
    const { system } = startWorld();
    const hero = withHp(createActor, 20);

    const result = system.settleCombatState(hero, { hp: 'много' });

    assert.equal(result.accepted, false);
    assert.equal(result.rejection, 'invalid');
  });

  it('миры на одном сервере пишут каждый в свой чат', () => {
    const first = startWorld();
    const second = startWorld();

    startTurn(first.system, heroWith(BURN));

    assert.equal(first.posts.length, 2);
    assert.equal(second.posts.length, 0);

    first.system.destroy();
    startTurn(second.system, heroWith(BURN));

    assert.equal(first.posts.length, 2);
    assert.equal(second.posts.length, 2);
  });
});

describe('порядок и автор у события клиента', () => {
  /** Луч накрыл сущность: урон броском и сводкой */
  const BEAM_HIT = {
    changed: true,
    chatSummary: 'Герой: −7 HP',
    chatTone: 'damage',
    chatRolls: [
      {
        formula: '2к10',
        total: 7,
        dice: [],
        details: '[3, 4]',
        label: 'Луч',
      },
    ],
  };

  /** Тот же итог закрытой строкой: карточки с кубиками у неё нет */
  const BEAM_LINE = 'Луч: [3, 4] = 7\nГерой: −7 HP';

  /**
   * Исход одной сущности со сводкой.
   *
   * @param {string} text - сводка
   * @param {object} overrides - окраска, другие стороны
   * @returns {object} исход
   */
  function outcome(text, overrides = {}) {
    return {
      entity: createActor({ id: `actor_${text}` }),
      changed: true,
      chatSummary: text,
      ...overrides,
    };
  }

  it('строки до урона система пишет тоже, строки после — ядро', () => {
    const world = createWorldApi();
    const chat = server.pickServerChat(world.api);

    const results = server.announceTriggerResults(
      [
        outcome('первая', {
          related: [outcome('урон другому', { chatTone: 'damage' })],
        }),
        outcome('последняя'),
      ],
      () => chat,
      { userId: PLAYER_ID },
    );

    assert.deepEqual(
      world.posts.map((post) => [post.content, post.tone]),
      [
        ['первая', undefined],
        ['урон другому', 'damage'],
      ],
    );

    assert.deepEqual(
      results.map((result) => [result.entity.id, result.chatSummary]),
      [
        ['actor_первая', null],
        ['actor_последняя', 'последняя'],
      ],
    );

    assert.equal(results[0].related[0].entity.id, 'actor_урон другому');
    assert.equal(results[0].related[0].chatSummary, null);
  });

  it('открытое пишет тот, чьё действие, закрытое — всегда ведущий', () => {
    const CARRIER_ID = 'actor_carrier';

    const authorsOf = (acting) => {
      const world = createWorldApi();
      const chat = server.pickServerChat(world.api);

      server.announceTriggerResults(
        [outcome('урон', { chatTone: 'damage', guardedSummary: 'секрет' })].map(
          (result) => ({ ...result, entity: createCreature() }),
        ),
        () => chat,
        acting,
      );

      assert.deepEqual(
        world.posts.map((post) => post.isGmOnly),
        [undefined, true],
      );

      return world.posts.map((post) => [
        post.authorUserId,
        post.speakerEntityId,
      ]);
    };

    // Игрока подписывает его сущность: без неё ядро взяло бы последнего
    // персонажа, за которого он играл
    assert.deepEqual(authorsOf({ userId: PLAYER_ID, entityId: CARRIER_ID }), [
      [PLAYER_ID, CARRIER_ID],
      [GM_ID, undefined],
    ]);

    // Существо ведущего может быть скрыто — его имя подпись не называет
    assert.deepEqual(
      authorsOf({ userId: SECOND_GM_ID, entityId: CARRIER_ID }),
      [
        [SECOND_GM_ID, undefined],
        [SECOND_GM_ID, undefined],
      ],
    );

    for (const acting of [undefined, { userId: 'user_gone' }]) {
      assert.deepEqual(authorsOf(acting), [
        [GM_ID, undefined],
        [GM_ID, undefined],
      ]);
    }
  });

  it('ведущего нет: открытое пишет игрок, закрытое не видит никто', () => {
    const world = createWorldApi({ users: [USERS[0]] });
    const chat = server.pickServerChat(world.api);

    const [remaining] = server.announceTriggerResults(
      [
        {
          ...outcome('урон', { chatTone: 'damage', guardedSummary: 'секрет' }),
          entity: createCreature(),
        },
      ],
      () => chat,
      { userId: PLAYER_ID },
    );

    assert.deepEqual(
      world.posts.map((post) => [post.authorUserId, post.content]),
      [[PLAYER_ID, 'урон']],
    );

    assert.equal(remaining.chatSummary, null);
    assert.equal(remaining.guardedSummary, undefined);
  });

  it('итог о скрытой фишке — только ведущему, даже у персонажа игрока', () => {
    const hero = createActor();

    const secret = server.toGuardedResult(BEAM_HIT, { isSecret: true });

    const world = createWorldApi();
    const chat = server.pickServerChat(world.api);

    const [remaining] = server.announceTriggerResults(
      [{ entity: hero, ...secret }],
      () => chat,
      { userId: PLAYER_ID },
    );

    assert.deepEqual(world.posts, [
      {
        authorUserId: GM_ID,
        content: BEAM_LINE,
        isGmOnly: true,
      },
    ]);

    // Ядру не остаётся ничего, что оно показало бы всем
    assert.equal(remaining.chatSummary, null);
    assert.deepEqual(remaining.chatRolls ?? [], []);
    assert.equal(remaining.guardedSummary, undefined);
    assert.equal(remaining.isSummarySecret, undefined);

    // Чата нет — молчание, а не строка всем
    const [silent] = server.announceTriggerResults(
      [{ entity: hero, ...secret }],
      () => null,
      { userId: PLAYER_ID },
    );

    assert.equal(silent.chatSummary, null);
    assert.deepEqual(silent.chatRolls ?? [], []);
  });

  it('закрытая строка без тайны: у персонажа игрока открыта, у существа — нет', () => {
    const guarded = server.toGuardedResult(BEAM_HIT, { isSecret: false });

    const postsAbout = (entity) => {
      const world = createWorldApi();
      const chat = server.pickServerChat(world.api);

      const [remaining] = server.announceTriggerResults(
        [{ entity, ...guarded }],
        () => chat,
        { userId: PLAYER_ID },
      );

      return { posts: world.posts, remaining };
    };

    const aboutHero = postsAbout(createActor());

    assert.deepEqual(aboutHero.posts, []);
    assert.equal(aboutHero.remaining.chatSummary, BEAM_LINE);

    const aboutOrc = postsAbout(createCreature());

    assert.deepEqual(
      aboutOrc.posts.map((post) => [post.content, post.isGmOnly]),
      [[BEAM_LINE, true]],
    );

    assert.equal(aboutOrc.remaining.chatSummary, null);
  });

  it('исход без пометок и ожиданий возвращается тем же объектом', () => {
    const world = createWorldApi();
    const chat = server.pickServerChat(world.api);
    const plain = { changed: false, chatSummary: null };

    assert.equal(
      server.announceTriggerResult(createActor(), plain, () => chat),
      plain,
    );
  });
});
