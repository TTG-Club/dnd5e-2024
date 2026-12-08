import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { loadEngineBundle } from './helpers/engineBundle.mjs';
import { loadHandler } from './helpers/sourceHandler.mjs';

const engine = await loadEngineBundle(`
  export * from './src/engine/index.ts';
  export {
    formatDistance,
    getEntityOwnerIds,
    listWorldMeasureUnitLabels,
    WORLD_MEASURES,
    withTokenDisposition,
  } from '@vtt/shared';
`);

const labels = await loadEngineBundle(
  "export * from './src/client/ui/stealth/hideLabels.ts';",
);

/**
 * Засада и поиск на столе (`hideAction.ts`): права, ход, пауза, цена, отбор
 * союзников, двойное нажатие, засада существа ведущего, выход из засады.
 * Функции — настоящие, окружение (окна, чат, мир) — журналом.
 */

const HIDE_PATH = 'src/client/composables/hideAction.ts';

/** Функции модуля в порядке зависимостей */
const HIDE_FUNCTIONS = [
  'warn',
  'resolveEntitySide',
  'areAllies',
  'refuseOutsideOwnTurn',
  'refuseAction',
  'appendToRollCard',
  'announceHide',
  'settleHide',
  'rollHide',
  'startHide',
  'removeHide',
  'findLiveHide',
  'settleSearch',
  'openSearchCheck',
  'listSearchableHides',
  'startSearch',
  'revealHide',
  'leaveHide',
];

const GM_ID = 'user-gm';
const PLAYER_ID = 'user-player';

/**
 * Сущность мира.
 *
 * @param {string} id - id
 * @param {object} overrides - поля
 * @returns {object} сущность
 */
function entity(id, overrides = {}) {
  return { id, name: id, system: {}, activeEffects: [], ...overrides };
}

/**
 * Сущность в засаде.
 *
 * @param {string} id - id
 * @param {number} searchDc - Сл поиска
 * @param {object} overrides - поля
 * @returns {object} сущность
 */
function hiddenEntity(id, searchDc, overrides = {}) {
  const effect = { ...engine.buildHiddenEffect(searchDc), id: `hide_${id}` };

  return entity(id, { activeEffects: [effect], ...overrides });
}

/**
 * Фишка сцены.
 *
 * @param {string} actorId - сущность
 * @param {string} disposition - отношение
 * @returns {object} фишка
 */
function token(actorId, disposition) {
  return { id: `token_${actorId}`, actorId, disposition, x: 0, y: 0 };
}

/**
 * Окружение засады: мир, сцена, пользователь и журналы.
 *
 * @param {object} options - что подменить
 * @param {object[]} options.entities - сущности мира
 * @param {object[]} options.tokens - фишки сцены
 * @param {string} options.userId - кто нажимает
 * @param {Set<string>} options.flags - флаги действующего
 * @param {boolean} options.paused - игра на паузе
 * @param {string[]} options.offTurn - кто в бою и не ходит
 * @param {number} options.answer - какой вариант выбрать в плашке
 * @param {number} options.rollTotal - итог броска окна; нет — окно не бросает
 * @param {string} options.rollMessageId - id сообщения броска; нет — броска в чате нет
 * @param {object} options.sight - видимость сцены; нет — фактов нет
 * @returns {Promise<object>} функции и журналы
 */
async function loadHide({
  entities = [],
  tokens = [],
  userId = GM_ID,
  flags = new Set(),
  paused = false,
  offTurn = [],
  answer = 0,
  rollTotal,
  rollMessageId,
  sight,
} = {}) {
  const world = new Map(
    entities.map((item) => [item.id, structuredClone(item)]),
  );

  const log = {
    windows: [],
    questions: [],
    toasts: [],
    messages: [],
    messageOptions: [],
    appends: [],
    spends: [],
  };

  const ports = {
    ...labels,
    HIDE_MODAL_KEY_PREFIX: 'hide:',
    HIDE_COST_MODAL_KEY_PREFIX: 'hide-cost:',
    SEARCH_MODAL_KEY_PREFIX: 'search:',
    SEARCH_COST: 'action',
    GM_ONLY_ROLL: 'gm',
    WHOLE_SCENE_FEET: Number.POSITIVE_INFINITY,
    EFFECT_QUESTION_PROMPT_MODAL: 'EffectQuestionPromptModal',
    buildHiddenEffect: engine.buildHiddenEffect,
    findHiddenEffect: engine.findHiddenEffect,
    getRelativeDisposition: engine.getRelativeDisposition,
    getEntityOwnerIds: engine.getEntityOwnerIds,
    withTokenDisposition: engine.withTokenDisposition,
    HIDE_CHECK_DC: engine.HIDE_CHECK_DC,
    HIDE_SKILL: engine.HIDE_SKILL,
    SEARCH_SKILL: engine.SEARCH_SKILL,
    isHideSuccess: engine.isHideSuccess,
    listHideCosts: engine.listHideCosts,
    mergeAppliedEffects: engine.mergeAppliedEffects,
    pickFoundHides: engine.pickFoundHides,
    resolvePublicEntityName: engine.resolvePublicEntityName,
    resolveHideSearchDc: engine.resolveHideSearchDc,
    resolveActionCostBlock: () => null,
    listAmbientEffects: () => [],
    resolveEntityStats: () => ({ activeFlags: flags }),
    isGameMasterUser: (id) => id === GM_ID,
    hasPlayerOwner: (item) =>
      engine.getEntityOwnerIds(item).some((id) => id !== GM_ID),
    controlsEntityAsUser: (item) =>
      userId === GM_ID || (item.ownerIds ?? []).includes(userId),
    refuseWhileSheetEditing: () => false,
    refuseWhilePaused: () => paused,
    isEntityOwnTurn: (id) => !offTurn.includes(id),
    isEntityInCombat: () => true,
    warnActionCostBlocked: () => false,
    recordEntityActionSpend: (id, cost) => log.spends.push([id, cost]),
    listEntitiesNear: (id) =>
      [...world.values()].filter((item) => item.id !== id),
    useWorldStore: () => ({
      connectionState: { loggedAsUserId: userId },
      isGM: userId === GM_ID,
      currentScene: { tokens },
    }),
    useWorldEntities: () => ({ findCurrentDndEntity: (id) => world.get(id) }),
    changeEntityCombatState: (id, change) => {
      const current = world.get(id);
      const next = current ? change(structuredClone(current)) : null;

      if (next) {
        world.set(id, next);
      }

      return next;
    },
    resolveClientSceneSight: () => sight,
    useSystemToastStore: () => ({ add: (toast) => log.toasts.push(toast) }),
    useChatStore: () => ({
      sendMessage: (content, _type, _roll, _speaker, options) => {
        log.messages.push(content);
        log.messageOptions.push(options);

        return `msg_${log.messages.length}`;
      },
      appendToMessage: (id, content, _type, _roll, options) =>
        log.appends.push({ id, content, kind: options?.kind }),
    }),
    useModalManager: () => ({
      openModal: (name, props) => {
        log.questions.push(props);
        props.onAnswer(String(answer));
      },
    }),
    openSkillCheckModal: (who, skill, options) => {
      log.windows.push({ who: who.id, skill, options });

      if (rollTotal !== undefined) {
        options.onRoll({
          total: rollTotal,
          natural: 10,
          modifier: 0,
          ...(rollMessageId ? { messageId: rollMessageId } : {}),
        });
      }
    },
  };

  ports.chooseOne = await loadHandler(
    'src/client/composables/questionChoice.ts',
    'chooseOne',
    ports,
  );

  for (const name of HIDE_FUNCTIONS) {
    ports[name] = await loadHandler(HIDE_PATH, name, ports);
  }

  return { ...ports, world, log };
}

const rogue = entity('rogue', { ownerIds: [PLAYER_ID] });
const goblin = entity('goblin');

describe('засада на столе', () => {
  it('чужой персонаж, чужой ход и пауза — засады нет', async () => {
    const stranger = await loadHide({
      entities: [rogue],
      userId: 'user-other',
    });

    assert.equal(stranger.startHide(stranger.world.get('rogue')), false);
    assert.deepEqual(stranger.log.windows, []);

    const offTurn = await loadHide({ entities: [rogue], offTurn: ['rogue'] });

    assert.equal(offTurn.startHide(offTurn.world.get('rogue')), false);
    assert.equal(offTurn.log.toasts.length, 1, 'причина не глотается');

    const paused = await loadHide({ entities: [rogue], paused: true });

    assert.equal(paused.startHide(paused.world.get('rogue')), false);
    assert.deepEqual(paused.log.windows, []);
  });

  it('цена: без умения — действие без вопроса; с «Хитрым действием» — выбор', async () => {
    const plain = await loadHide({ entities: [rogue], rollTotal: 18 });

    plain.startHide(plain.world.get('rogue'));

    assert.deepEqual(plain.log.questions, [], 'один вариант — без плашки');
    assert.deepEqual(plain.log.spends, [['rogue', 'action']]);

    assert.equal(
      plain.log.messages[0],
      'Входит в засаду действием. Сл поиска: 18',
      'броска в чате нет — Сл в самом сообщении',
    );

    const cunning = await loadHide({
      entities: [rogue],
      flags: new Set([engine.HIDE_AS_BONUS_FLAG]),
      answer: 0,
      rollTotal: 18,
    });

    cunning.startHide(cunning.world.get('rogue'));

    assert.equal(cunning.log.questions.length, 1);
    assert.equal(cunning.log.questions[0]._modalKey, 'hide-cost:rogue');
    assert.deepEqual(cunning.log.spends, [['rogue', 'bonus']]);

    assert.equal(
      cunning.log.messages[0],
      'Входит в засаду бонусным действием. Сл поиска: 18',
    );

    const byAction = await loadHide({
      entities: [rogue],
      flags: new Set([engine.HIDE_AS_BONUS_FLAG]),
      answer: 1,
      rollTotal: 18,
    });

    byAction.startHide(byAction.world.get('rogue'));

    assert.deepEqual(
      byAction.log.spends,
      [['rogue', 'action']],
      'выбор за игроком',
    );
  });

  it('двойное нажатие: окно и плашка с постоянным ключом — вторые не открываются', async () => {
    const env = await loadHide({ entities: [rogue] });

    env.startHide(env.world.get('rogue'));
    env.startHide(env.world.get('rogue'));

    assert.deepEqual(
      env.log.windows.map((window) => window.options.modalKey),
      ['hide:rogue', 'hide:rogue'],
      'менеджер окон второе окно с тем же ключом не открывает',
    );
  });

  it('персонаж игрока: сообщение всем; существо ведущего — бросок и сообщение только ведущему', async () => {
    const player = await loadHide({ entities: [rogue], rollTotal: 17 });

    player.startHide(player.world.get('rogue'));

    assert.equal(player.log.windows[0].options.rollVisibility, undefined);

    assert.equal(
      player.log.windows[0].options.signedByRoller,
      true,
      'имя — в шапке карточки',
    );

    assert.equal(player.log.messages.length, 1);

    assert.equal(
      player.log.messageOptions[0].gmOnly,
      undefined,
      'засада персонажа игрока видна всем',
    );

    assert.equal(player.world.get('rogue').activeEffects[0].searchDc, 17);

    const gm = await loadHide({ entities: [goblin], rollTotal: 19 });

    gm.startHide(gm.world.get('goblin'));

    assert.equal(gm.log.windows[0].options.rollVisibility, 'gm');

    assert.deepEqual(gm.log.messages, [
      'Входит в засаду действием. Сл поиска: 19',
    ]);

    assert.equal(gm.log.messageOptions[0].gmOnly, true);
    assert.deepEqual(gm.log.toasts, [], 'уведомление не нужно');
    assert.equal(gm.world.get('goblin').activeEffects[0].searchDc, 19);
  });
});

describe('засада в карточке броска', () => {
  it('исход дописывается в сообщение броска одной строкой, без кнопок', async () => {
    const player = await loadHide({
      entities: [rogue],
      rollTotal: 16,
      rollMessageId: 'roll_1',
    });

    player.startHide(player.world.get('rogue'));

    assert.deepEqual(player.log.messages, [], 'отдельного сообщения нет');

    assert.deepEqual(player.log.appends, [
      {
        id: 'roll_1',
        content: 'Входит в засаду действием',
        kind: undefined,
      },
    ]);
  });

  it('провал: в карточку ничего не дописывается', async () => {
    const player = await loadHide({
      entities: [rogue],
      rollTotal: 9,
      rollMessageId: 'roll_1',
    });

    player.startHide(player.world.get('rogue'));

    assert.deepEqual(player.log.appends, []);
    assert.deepEqual(player.log.messages, []);
  });
});

describe('поиск', () => {
  it('«Поиск» видит засады врагов и нейтральных, но не союзников', async () => {
    const env = await loadHide({
      entities: [
        rogue,
        hiddenEntity('goblin', 14),
        hiddenEntity('ally', 12, { ownerIds: [PLAYER_ID] }),
        hiddenEntity('cat', 10),
      ],
      tokens: [
        token('rogue', 'friendly'),
        token('goblin', 'hostile'),
        token('ally', 'friendly'),
        token('cat', 'neutral'),
      ],
    });

    assert.deepEqual(
      env
        .listSearchableHides(env.world.get('rogue'))
        .map((hide) => hide.entityId),
      ['goblin', 'cat'],
    );
  });

  it('«Поиск» не находит тех, кого ищущий не видит; без фактов — всех', async () => {
    const entities = [
      rogue,
      hiddenEntity('goblin', 14),
      hiddenEntity('wolf', 12),
    ];

    const tokens = [
      token('rogue', 'friendly'),
      token('goblin', 'hostile'),
      token('wolf', 'hostile'),
    ];

    // Волк — за стеной; про гоблина фактов нет (неизвестно)
    const env = await loadHide({
      entities,
      tokens,
      sight: {
        canSee: (_viewer, target) => (target.id === 'wolf' ? false : undefined),
      },
    });

    assert.deepEqual(
      env
        .listSearchableHides(env.world.get('rogue'))
        .map((hide) => hide.entityId),
      ['goblin'],
    );

    const unknown = await loadHide({ entities, tokens });

    assert.deepEqual(
      unknown
        .listSearchableHides(unknown.world.get('rogue'))
        .map((hide) => hide.entityId),
      ['goblin', 'wolf'],
      'видимость неизвестна — решает ведущий',
    );
  });

  it('ищущий без фишки: сторона по владельцу — засады своих не находит', async () => {
    const env = await loadHide({
      entities: [
        rogue,
        hiddenEntity('ally', 12, { ownerIds: [PLAYER_ID] }),
        hiddenEntity('goblin', 14),
      ],
      tokens: [token('ally', 'friendly'), token('goblin', 'hostile')],
    });

    assert.deepEqual(
      env
        .listSearchableHides(env.world.get('rogue'))
        .map((hide) => hide.entityId),
      ['goblin'],
    );
  });

  it('«Поиск» с полки: один бросок, снимаются все перебитые засады', async () => {
    const env = await loadHide({
      entities: [rogue, hiddenEntity('goblin', 14), hiddenEntity('wolf', 20)],
      tokens: [
        token('rogue', 'friendly'),
        token('goblin', 'hostile'),
        token('wolf', 'hostile'),
      ],
      rollTotal: 15,
    });

    env.startSearch(env.world.get('rogue'));

    assert.equal(
      env.log.windows[0].options.targetDc,
      undefined,
      'окно Сл не показывает',
    );

    assert.equal(env.log.windows[0].options.signedByRoller, true);

    assert.equal(env.findHiddenEffect(env.world.get('goblin')), undefined);
    assert.notEqual(env.findHiddenEffect(env.world.get('wolf')), undefined);
    assert.deepEqual(env.log.spends, [['rogue', 'action']]);

    assert.equal(
      env.log.messages[0],
      'Находит: goblin',
      'броска в чате нет — отдельным сообщением, без имени ищущего',
    );
  });

  it('итог поиска — в карточку броска Внимательности, без имени ищущего', async () => {
    const tokens = [token('rogue', 'friendly'), token('goblin', 'hostile')];

    const found = await loadHide({
      entities: [rogue, hiddenEntity('goblin', 14)],
      tokens,
      rollTotal: 15,
      rollMessageId: 'roll_1',
    });

    found.startSearch(found.world.get('rogue'));

    assert.deepEqual(found.log.messages, [], 'отдельного сообщения нет');

    assert.deepEqual(found.log.appends, [
      { id: 'roll_1', content: 'Находит: goblin', kind: undefined },
    ]);

    const nobody = await loadHide({
      entities: [rogue, hiddenEntity('goblin', 20)],
      tokens,
      rollTotal: 15,
      rollMessageId: 'roll_1',
    });

    nobody.startSearch(nobody.world.get('rogue'));

    assert.deepEqual(
      nobody.log.appends.map((append) => append.content),
      ['Никого не находит'],
    );
  });

  it('выход из засады по своей воле: в чужой ход тоже, без траты действия; чужой — нет', async () => {
    const hidden = hiddenEntity('rogue', 15, { ownerIds: [PLAYER_ID] });

    const owner = await loadHide({
      entities: [hidden],
      userId: PLAYER_ID,
      offTurn: ['rogue'],
    });

    assert.equal(owner.leaveHide(owner.world.get('rogue')), true);
    assert.equal(owner.findHiddenEffect(owner.world.get('rogue')), undefined);
    assert.deepEqual(owner.log.messages, ['Выходит из засады']);
    assert.deepEqual(owner.log.spends, []);

    const stranger = await loadHide({
      entities: [hidden],
      userId: 'user-other',
    });

    assert.equal(stranger.leaveHide(stranger.world.get('rogue')), false);

    assert.notEqual(
      stranger.findHiddenEffect(stranger.world.get('rogue')),
      undefined,
    );
  });
});

describe('полка действий', () => {
  /**
   * Режим вида перемещения ядра, в котором ничего не включено. Постоянный вид
   * фишки (`setActive` / `activeOf`) ядро VTTG 0.9.945+ даёт всегда
   */
  const IDLE_MOVEMENT_MODE = {
    set: () => {},
    current: () => null,
    setActive: () => Promise.resolve(true),
    activeOf: () => null,
  };

  /**
   * Регистрация засады на заглушке API ядра.
   *
   * @param {object} selected - выделенная сущность
   * @param {object} [movementMode] - режим вида перемещения ядра
   * @param {object[]} [sceneTokens] - фишки текущей сцены
   * @returns {Promise<object>} журнал регистраций
   */
  async function registerOn(
    selected,
    movementMode = IDLE_MOVEMENT_MODE,
    sceneTokens = [],
  ) {
    const calls = [];
    const registered = { shelf: null, followUps: null, calls };

    const api = {
      chatFollowUpActions: (registration) => {
        registered.followUps = registration;
      },
      movementMode,
      actionShelf: (provider) => {
        registered.shelf = provider;

        return { refresh: () => {} };
      },
    };

    const ports = {
      ...labels,
      findHiddenEffect: engine.findHiddenEffect,
      useWorldEntities: () => ({
        findCurrentDndEntity: (id) =>
          id === selected.id ? selected : undefined,
      }),
      startHide: () => {
        calls.push('startHide');

        return true;
      },
      leaveHide: () => {
        calls.push('leaveHide');

        return true;
      },
      startSearch: () => true,
      // Удар оружием — журналом: оружие и порт входа
      startWeaponAttack: (weapon, port) => {
        calls.push(`strike:${weapon.id}:${port.attackerId}`);
      },
      createWeaponAttackPort: (attackerId, refuse) => ({ attackerId, refuse }),
      refuseWeaponAttack: () => {},
      buildEntityUnarmedStrike: engine.buildEntityUnarmedStrike,
      describeWeaponAttack: engine.describeWeaponAttack,
      describeWeaponDamage: engine.describeWeaponDamage,
      sumWeaponModifierParts: engine.sumWeaponModifierParts,
      formatWeaponDamageFormula: engine.formatWeaponDamageFormula,
      getWeaponPrimaryDamageType: engine.getWeaponPrimaryDamageType,
      isDefensibleDamageType: engine.isDefensibleDamageType,
      resolveUnarmedManeuverDc: engine.resolveUnarmedManeuverDc,
      DAMAGE_TYPE_LABELS: engine.DAMAGE_TYPE_LABELS,
      formatSignedNumber: (value) => (value < 0 ? `−${-value}` : `+${value}`),
      formatDamageTileFormula: (base, modifier) =>
        modifier === 0 ? base : `${base}${modifier > 0 ? '+' : ''}${modifier}`,
      // Ядро приняло набор значков системы под её id
      resolveSystemIcon: (name) => `dnd5e-2024:${name}`,
      resolveEntityStats: (carrier) => engine.resolveActorStats(carrier),
      resolveJumpDistances: engine.resolveJumpDistances,
      resolveTurnSpeed: engine.resolveTurnSpeed,
      JUMP_MOVEMENT_MODE_ID: engine.JUMP_MOVEMENT_MODE_ID,
      FLY_MOVEMENT_MODE_ID: engine.FLY_MOVEMENT_MODE_ID,
      LEVITATE_MOVEMENT_MODE_ID: engine.LEVITATE_MOVEMENT_MODE_ID,
      buildVerticalMovementModes: engine.buildVerticalMovementModes,
      resolveMovementModesState: engine.resolveMovementModesState,
      useWorldStore: () => ({ currentScene: { tokens: sceneTokens } }),
      JUMP_RUN_UP_FEET: engine.JUMP_RUN_UP_FEET,
      LEVITATE_VERTICAL_FEET: engine.LEVITATE_VERTICAL_FEET,
      formatDistance: engine.formatDistance,
      // Мир «футы — мили»: своих подписей единиц у меры нет
      listWorldMeasureUnitLabels: engine.listWorldMeasureUnitLabels,
      useWorldMeasureStore: () => ({ measure: engine.WORLD_MEASURES.imperial }),
      RULES_DISTANCE_UNIT: engine.RULES_DISTANCE_UNIT,
      toSceneFeetLimit: engine.toSceneFeetLimit,
    };

    ports.formatRulesFeetOnScene = await loadHandler(
      'src/client/composables/sceneDistanceLabel.ts',
      'formatRulesFeetOnScene',
      ports,
    );

    for (const name of [
      'describeJump',
      'JUMP_SHELF_BUTTON_BASE',
      'buildJumpShelfButton',
    ]) {
      ports[name] = await loadHandler(
        'src/client/composables/jumpAction.ts',
        name,
        ports,
      );
    }

    for (const name of [
      'FLIGHT_BUTTON_SPECS',
      'resolveSpecTooltip',
      'findEntityTokenId',
      'buildFlightShelfButtons',
    ]) {
      ports[name] = await loadHandler(
        'src/client/composables/flightAction.ts',
        name,
        ports,
      );
    }

    ports.resolveUnarmedStrikeIcon = await loadHandler(
      'src/client/composables/unarmedStrikeIcon.ts',
      'resolveUnarmedStrikeIcon',
      ports,
    );

    for (const name of [
      'buildUnarmedStrikeShelfButtonBase',
      'summarizeUnarmedStrike',
      'describeUnarmedStrike',
      'startUnarmedStrike',
      'buildUnarmedStrikeShelfButton',
    ]) {
      ports[name] = await loadHandler(
        'src/client/composables/unarmedStrikeAction.ts',
        name,
        ports,
      );
    }

    for (const name of [
      'runWithLiveEntity',
      'HIDE_SHELF_BUTTON_BASE',
      'SEARCH_SHELF_BUTTON_BASE',
      'NO_HERO_STATE',
      'buildIdleShelfButtons',
    ]) {
      ports[name] = await loadHandler(
        'src/client/modules/stealth/register.ts',
        name,
        ports,
      );
    }

    const register = await loadHandler(
      'src/client/modules/stealth/register.ts',
      'register',
      ports,
    );

    register(api);

    return registered;
  }

  it('полка регистрируется; кнопок под сообщением нет никогда', async () => {
    const registered = await registerOn(rogue);

    assert.notEqual(registered.shelf, null);
    assert.equal(registered.followUps, null);
  });

  it('четыре кнопки по порядку; недоступные без обработчика; «Спрятаться» горит в засаде', async () => {
    // Герою полки нужны Сила и Скорость: по ним кнопка «Прыжок» пишет дальность
    const heroSystem = { abilities: { strength: 10 }, movement: { walk: 30 } };
    const plain = await registerOn(entity('rogue', { system: heroSystem }));
    const buttons = plain.shelf.list({ entityId: 'rogue' });

    assert.deepEqual(
      Array.from(buttons, (button) => button.id),
      ['attack', 'jump', 'hide', 'search'],
    );

    // У «Атаки» свой значок системы — кулак, а не меч tabler
    assert.equal(buttons[0].icon, 'dnd5e-2024:fist');

    assert.deepEqual(
      Array.from(buttons, (button) => button.hotkey),
      ['KeyQ', 'KeyW', 'KeyE', 'KeyR'],
      'клавиши Q W E R по порядку',
    );

    // «Безоружная атака» включена и в подсказке — разбор одной строкой:
    // Сила 10 и мастерство персонажа 1-го уровня
    assert.equal(buttons[0].disabled, undefined);

    assert.equal(
      buttons[0].tooltip,
      'Атака +2 · 1 дробящий урон · Захват и толчок Сл 10',
    );

    assert.ok(!buttons[0].tooltip.includes('\n'), 'одной строкой');
    buttons[0].onClick();

    assert.deepEqual(
      plain.calls,
      ['strike:unarmed-strike:rogue'],
      'удар — общим путём удара оружием, за выделенную сущность',
    );

    plain.calls.length = 0;

    assert.equal(
      typeof buttons[1].onClick,
      'function',
      'режим прыжка у ядра есть всегда',
    );

    assert.equal(buttons[2].active, false);
    assert.equal(typeof buttons[3].onClick, 'function');

    const hidden = await registerOn(
      hiddenEntity('rogue', 15, { system: heroSystem }),
    );

    assert.equal(hidden.shelf.list({ entityId: 'rogue' })[2].active, true);

    buttons[2].onClick();
    hidden.shelf.list({ entityId: 'rogue' })[2].onClick();
    assert.deepEqual(plain.calls, ['startHide'], 'не в засаде — прячется');
    assert.deepEqual(hidden.calls, ['leaveHide'], 'горящая — выходит');

    const idle = hidden.shelf.list({ entityId: 'nobody' });

    assert.deepEqual(
      Array.from(idle, (button) => button.id),
      ['attack', 'jump', 'hide', 'search'],
      'без своего героя полка та же',
    );

    assert.deepEqual(
      Array.from(idle, (button) => button.hotkey),
      ['KeyQ', 'KeyW', 'KeyE', 'KeyR'],
      'и клавиши те же',
    );

    for (const button of idle) {
      assert.equal(button.disabled, true, 'и вся погашена');
      assert.equal(button.onClick, undefined);
    }
  });

  it('«Полёт» включает вид состоянием фишки и приземляет', async () => {
    const active = new Map();
    const calls = [];

    const movementMode = {
      set: () => {},
      current: () => null,
      setActive: (tokenId, modeId) => {
        calls.push([tokenId, modeId]);
        active.set(tokenId, modeId);
      },
      activeOf: (tokenId) => active.get(tokenId) ?? null,
    };

    const flyer = entity('flyer', {
      ownerIds: [PLAYER_ID],
      system: { abilities: { strength: 10 }, movement: { walk: 30, fly: 60 } },
    });

    const tokens = [
      { id: 'flyer-token', actorId: 'flyer', x: 0, y: 0, scale: 1 },
    ];

    const shelf = (await registerOn(flyer, movementMode, tokens)).shelf;

    const findFly = () =>
      shelf
        .list({ entityId: 'flyer', tokenId: 'flyer-token' })
        .find((button) => button.id === 'fly');

    assert.equal(findFly().active, false);

    findFly().onClick();
    assert.deepEqual(calls[0], ['flyer-token', 'fly']);
    assert.equal(findFly().active, true, 'горит, пока фишка в полёте');

    findFly().onClick();
    assert.deepEqual(calls[1], ['flyer-token', null], 'приземлиться');

    const withoutToken = (await registerOn(flyer, IDLE_MOVEMENT_MODE, []))
      .shelf;

    assert.equal(
      withoutToken
        .list({ entityId: 'flyer', tokenId: 'flyer-token' })
        .some((button) => button.id === 'fly'),
      false,
      'без фишки героя на сцене — кнопки нет',
    );
  });

  it('«Прыжок» включает и выключает режим прыжка у ядра', async () => {
    let current = null;

    const sets = [];

    const movementMode = {
      set: (selection) => {
        sets.push(selection);
        current = selection;
      },
      current: () => current,
    };

    const jumper = entity('jumper', {
      ownerIds: [PLAYER_ID],
      system: { abilities: { strength: 15 }, movement: { walk: 30 } },
    });

    const shelf = (await registerOn(jumper, movementMode)).shelf;
    const idleJump = shelf.list({ entityId: 'jumper' })[1];

    assert.equal(idleJump.disabled, undefined);
    assert.equal(idleJump.active, false);
    assert.match(idleJump.tooltip, /7 фт с места, 15 фт с разбегом/);

    idleJump.onClick();
    // Выбор собран в песочнице обработчика — сравнивается копией
    assert.deepEqual({ ...sets[0] }, { entityId: 'jumper', modeId: 'jump' });

    const activeJump = shelf.list({ entityId: 'jumper' })[1];

    assert.equal(activeJump.active, true, 'горит, пока режим включён');

    activeJump.onClick();
    assert.equal(sets.at(-1), null, 'горящая выключает режим');

    // Без хода прыгать некуда
    const still = entity('still', {
      ownerIds: [PLAYER_ID],
      system: { abilities: { strength: 15 }, movement: { walk: 0 } },
    });

    const stuck = (await registerOn(still, movementMode)).shelf.list({
      entityId: 'still',
    })[1];

    assert.equal(stuck.disabled, true);
    assert.equal(stuck.disabledReason, 'Нет хода на прыжок в этот ход');
  });
});
