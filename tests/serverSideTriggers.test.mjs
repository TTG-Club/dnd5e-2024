import assert from 'node:assert/strict';

import { describe, it, vi } from 'vitest';

import {
  createServerRolls,
  loadClientModules,
  settled,
} from './helpers/clientModules.mjs';
import { loadHandler } from './helpers/sourceHandler.mjs';
import {
  createActor,
  createCreature,
  createEffect,
  engine,
  withHp,
  withRandom,
} from './scenarios/_fixtures.mjs';

/**
 * Кости срабатываний, цены и случайных выборов бросает сервер. Клиент либо
 * отдаёт событие правил, либо просит кости заранее и применяет выпавшее одним
 * шагом. Проверяются обе стороны: что ушло с клиента и что сделал сервер.
 */

const COMPOSABLES = './src/client/composables';

/** Хиты героя: текущие и максимум */
const HERO_HP = 20;
const HERO_MAX_HP = 40;

/** Случайность, при которой к8 даёт 5 */
const FIVE_OF_EIGHT = 0.5;

/** Бросок лечения «при действии» и «при включении» */
const HEAL = {
  type: 'damage',
  parts: [{ formula: '1к8@heal' }],
};

/**
 * Срабатывание с действиями.
 *
 * @param {object[]} actions - действия
 * @param {object} overrides - событие, шанс, цена
 * @returns {object} срабатывание
 */
function trigger(actions, overrides = {}) {
  return { id: 'trigger_dice', event: 'activate', actions, ...overrides };
}

/**
 * Герой с эффектами.
 *
 * @param {object[]} activeEffects - эффекты
 * @param {object} system - поля листа сверх умолчания
 * @returns {object} герой
 */
function hero(activeEffects, system = {}) {
  const actor = withHp(createActor, HERO_HP, { activeEffects }, HERO_MAX_HP);

  actor.system = { ...actor.system, ...system };

  return actor;
}

/**
 * Приложение глазами клиента: мир, чат, события и порядок отправок.
 *
 * @param {object} entity - единственная сущность мира
 * @param {object} options - что подменить
 * @param {number[]} options.values - что выпадет на сервере
 * @param {boolean} options.paused - игра на паузе
 * @param {boolean} options.hidden - бросок виден только мастеру
 * @param {(event: unknown) => boolean} options.canSendSystemEvent - ответ
 *   приложения «примет ли сервер событие»; нет — приложение старое
 * @returns {object} подмены модулей и журналы
 */
function createHost(
  entity,
  { values = [], paused = false, hidden = false, canSendSystemEvent } = {},
) {
  const log = [];
  const messages = [];
  const modals = [];
  const world = new Map([[entity.id, entity]]);
  const rolls = createServerRolls(values);

  const write = (kind) => (entityId, change) => {
    const next = change(world.get(entityId));

    log.push([kind, next]);

    return next;
  };

  return {
    log,
    messages,
    modals,
    world,
    requests: rolls.requests,
    events: () =>
      log.filter(([kind]) => kind === 'event').map(([, event]) => event),
    stubs: {
      '/stores/chatStore': {
        useChatStore: () => ({
          isGmOnlyRoll: hidden,
          isPrivateRoll: false,
          getSocket: () => ({
            emit: (_channel, event) => log.push(['event', event]),
          }),
          sendMessage: (text, _type, _rollData, _cardData, options) =>
            messages.push({
              text,
              marks: options?.serverRollIds ?? [],
              gmOnly: options?.gmOnly === true,
            }),
        }),
      },
      'useModalManager': {
        useModalManager: () => ({
          openModal: (name, props) => modals.push({ name, props }),
        }),
      },
      './serverRolls': rolls.exports,
      './useWorldEntities': {
        useWorldEntities: () => ({
          findCurrentDndEntity: (entityId) => world.get(entityId),
          findCurrentWorldEntity: (entityId) => world.get(entityId),
        }),
      },
      './entityCombatWrite': {
        changeEntityCombatState: write('combat'),
        sendComputedCombatState: (_before, after) =>
          log.push(['combat', after]),
        sendTriggerUsageSpend: () => {},
        writeOwnState: (writeState) => writeState(),
      },
      './entitySheetWrite': { changeEntitySheet: write('sheet') },
      './actionSpend': {
        recordEntityActionSpend: () => log.push(['spend']),
        warnActionCostBlocked: () => false,
      },
      './encounterTurn': {
        resolveCombatRound: () => undefined,
        isEntityInCombat: () => false,
        resolveActiveTurnActorId: () => null,
      },
      '/stores/worldStore': {
        useWorldStore: () => ({
          canPerformActions: !paused,
          ...(canSendSystemEvent ? { canSendSystemEvent } : {}),
        }),
      },
      '/stores/auraStore': {
        useAuraStore: () => ({ getAmbientEffectsForActor: () => [] }),
      },
      './sheetEditLock': { refuseWhileSheetEditing: () => false },
      './sceneSightFacts': { resolveClientSceneSight: () => undefined },
      './spellResolutionShared': { stampEffectOnApply: (effect) => effect },
      './spellCasts': {
        requestEndCasts: () => {},
        waitForCastsEnded: () => Promise.resolve(),
      },
      '/stores/systemToastStore': {
        useSystemToastStore: () => ({
          add: (toast) => log.push(['toast', toast.title]),
        }),
      },
    },
  };
}

/**
 * Прогоняет событие клиента на сервере.
 *
 * @param {object} event - событие
 * @param {object} entity - живая сущность сервера (меняется)
 * @param {number[]} random - случайность сервера
 * @param {object} context - возможности ядра сверх умолчания
 * @returns {object[]} исход
 */
function runOnServer(event, entity, random = [FIVE_OF_EIGHT], context = {}) {
  // Событие идёт по сети: форма обязана пройти проверку сервера
  assert.ok(engine.parseSystemClientEvent(structuredClone(event)));

  return withRandom(random, () =>
    new engine.Dnd5eVttSystem().handleClientEvent(structuredClone(event), {
      getEntity: (entityId) => (entityId === entity.id ? entity : undefined),
      canControl: () => true,
      ...context,
    }),
  );
}

describe('кнопка «При действии»: срабатывания на себе', () => {
  const surge = createEffect('Второе дыхание', { triggers: [trigger([HEAL])] });

  it('клиент костей не бросает: трата хода, затем событие серверу', async () => {
    const actor = hero([surge]);
    const host = createHost(actor);

    const { runEntityEffectAction } = await loadClientModules(
      `export * from '${COMPOSABLES}/effectActiveAction.ts';`,
      host.stubs,
    );

    runEntityEffectAction(actor.id, surge.id);

    // Боевой снимок траты несёт хиты числом: ушедший вторым, он стёр бы лечение
    assert.deepEqual(
      host.log.map(([kind]) => kind),
      ['spend', 'event'],
    );

    assert.deepEqual(host.events(), [
      {
        type: 'effectAction',
        entityId: actor.id,
        effectId: surge.id,
        own: true,
      },
    ]);

    assert.deepEqual(host.requests, []);
  });

  it('сервер бросает лечение, меняет хиты и пишет сводку', () => {
    const actor = hero([surge]);

    const [result] = runOnServer(
      engine.buildOwnEffectActionEvent(actor.id, surge.id),
      actor,
    );

    assert.equal(engine.resolveEntityCurrentHp(actor), HERO_HP + 5);
    assert.equal(result.changed, true);
    // Кости уходят карточкой броска, как у остальных срабатываний сервера
    assert.equal(result.chatRolls.length, 1);
  });

  it('чужим эффектом распорядиться нельзя', () => {
    const actor = hero([surge]);

    const results = runOnServer(
      engine.buildOwnEffectActionEvent(actor.id, surge.id),
      actor,
      [FIVE_OF_EIGHT],
      { canControl: () => false },
    );

    assert.deepEqual(results, []);
    assert.equal(engine.resolveEntityCurrentHp(actor), HERO_HP);
  });

  it('выбранная цена едет в событии и списывается сервером', () => {
    const paid = createEffect('Запас', {
      triggers: [
        trigger([HEAL], { pay: [{ kind: 'hitDice', amount: '1', max: '3' }] }),
      ],
    });

    const actor = hero([paid], {
      classes: [{ classKey: 'fighter', level: 5, hitDie: 10 }],
    });

    const plan = engine.planEffectPay(actor, paid.triggers[0].pay);
    const [, two] = plan.prices[0].options;

    runOnServer(
      engine.buildOwnEffectActionEvent(actor.id, paid.id, new Set([two.id])),
      actor,
    );

    assert.equal(actor.system.classes[0].hitDiceUsed, 2);
  });

  /** Лечение ценой реакции */
  const REACTION_TRIGGER = { cost: 'reaction' };

  it('двойной щелчок — одно событие; позже кнопка снова работает', async () => {
    const actor = hero([surge]);
    const host = createHost(actor);

    const { runEntityEffectAction } = await loadClientModules(
      `export * from '${COMPOSABLES}/effectActiveAction.ts';`,
      host.stubs,
    );

    vi.useFakeTimers();

    try {
      runEntityEffectAction(actor.id, surge.id);
      runEntityEffectAction(actor.id, surge.id);
      assert.equal(host.events().length, 1);

      vi.advanceTimersByTime(600);
      runEntityEffectAction(actor.id, surge.id);
      assert.equal(host.events().length, 2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('реакция в бою — одна за раунд, вне боя счёта нет', () => {
    for (const [inCombat, healed] of [
      [true, 5],
      [false, 10],
    ]) {
      const parry = createEffect('Парирование', {
        triggers: [trigger([HEAL], REACTION_TRIGGER)],
      });

      const actor = hero([parry]);
      const event = engine.buildOwnEffectActionEvent(actor.id, parry.id);
      const context = { isInCombat: () => inCombat };

      runOnServer(event, actor, [FIVE_OF_EIGHT], context);
      runOnServer(event, actor, [FIVE_OF_EIGHT], context);

      assert.equal(engine.resolveEntityCurrentHp(actor), HERO_HP + healed);
    }
  });

  it('реакция с ценой: при потраченной реакции ресурс цел', () => {
    const parry = createEffect('Парирование', {
      triggers: [
        trigger([HEAL], { ...REACTION_TRIGGER, pay: [{ kind: 'hitDice' }] }),
      ],
    });

    const actor = hero([parry], {
      classes: [{ classKey: 'fighter', level: 5, hitDie: 10 }],
    });

    const event = engine.buildOwnEffectActionEvent(actor.id, parry.id);
    const context = { isInCombat: () => true };

    runOnServer(event, actor, [FIVE_OF_EIGHT], context);
    runOnServer(event, actor, [FIVE_OF_EIGHT], context);

    assert.equal(engine.resolveEntityCurrentHp(actor), HERO_HP + 5);
    assert.equal(actor.system.classes[0].hitDiceUsed, 1);
  });

  it('уже записанная трата хода срабатыванию не мешает', () => {
    const costly = createEffect('Рывок', {
      triggers: [trigger([HEAL], { cost: 'bonus' })],
    });

    const slow = createEffect('Замедление', {
      flags: ['actions.oneActionOrBonus'],
    });

    const actor = hero([costly, slow]);

    // Трату клиент записал раньше события: повторная сверка запретила бы его
    actor.system.effectUsage = engine.recordActionSpend(actor, 'action');

    runOnServer(
      engine.buildOwnEffectActionEvent(actor.id, costly.id),
      actor,
      [FIVE_OF_EIGHT],
      { isInCombat: () => true },
    );

    assert.equal(engine.resolveEntityCurrentHp(actor), HERO_HP + 5);
  });
});

describe('включение эффекта', () => {
  /** Переключатель, который лечит при включении */
  const stance = (actions, overrides) =>
    createEffect('Стойка', {
      disabled: true,
      activation: { mode: 'toggle' },
      triggers: [trigger(actions, overrides)],
    });

  /**
   * Нажимает переключатель листа.
   *
   * @param {object} effect - переключатель
   * @param {object} options - см. `createHost`
   * @returns {Promise<object>} приложение после нажатия
   */
  async function toggle(effect, options) {
    const actor = hero([effect]);
    const host = createHost(actor, options);

    const { toggleEntityEffect } = await loadClientModules(
      `export * from '${COMPOSABLES}/effectToggle.ts';`,
      host.stubs,
    );

    toggleEntityEffect(actor.id, effect.id);

    return host;
  }

  it('срабатывание с костями уходит событием после записи включения', async () => {
    const effect = stance([HEAL]);
    const host = await toggle(effect);

    assert.deepEqual(
      host.log.map(([kind]) => kind),
      ['combat', 'spend', 'event'],
    );

    const [, sent] = host.log[0];

    assert.equal(sent.activeEffects[0].disabled, false);
    assert.equal(engine.resolveEntityCurrentHp(sent), HERO_HP);

    runOnServer(host.events()[0], sent);
    assert.equal(engine.resolveEntityCurrentHp(sent), HERO_HP + 5);
  });

  it('срабатывание без случайности клиент выполняет сам, как раньше', async () => {
    const host = await toggle(stance([{ type: 'applyTag', tag: 'ready' }]));

    assert.deepEqual(host.events(), []);

    assert.ok(host.log[0][1].activeEffects.some(({ tag }) => tag === 'ready'));
  });

  it('старое приложение: на паузе включение с костями ждёт', async () => {
    const host = await toggle(stance([HEAL]), { paused: true });

    assert.deepEqual(host.log, [['toast', 'Игра на паузе']]);
  });

  /** Откликается на урон носителя ударом по всем рядом */
  const RETALIATION = createEffect('Взрывной нрав', {
    triggers: [
      trigger([{ type: 'damage', parts: [{ formula: '1к8', type: 'fire' }] }], {
        event: 'damageTaken',
        recipient: 'area',
        area: { radius: 10 },
      }),
    ],
  });

  /** Бьёт самого носителя */
  const SELF_HARM = {
    type: 'damage',
    parts: [{ formula: '1к8', type: 'psychic' }],
  };

  /** Приложение, где на паузе решает хук системы */
  const PAUSED = {
    paused: true,
    canSendSystemEvent: (event) =>
      new engine.Dnd5eVttSystem().isClientEventAllowedOnPause(
        structuredClone(event),
      ),
  };

  it('на паузе своё включение с костями идёт: запись, трата, событие', async () => {
    const host = await toggle(stance([HEAL]), PAUSED);

    assert.deepEqual(
      host.log.map(([kind]) => kind),
      ['combat', 'spend', 'event'],
    );

    assert.equal(host.events()[0].selfOnly, true);

    const [, sent] = host.log[0];

    runOnServer(host.events()[0], sent);
    assert.equal(engine.resolveEntityCurrentHp(sent), HERO_HP + 5);
  });

  it('на паузе включение, которое заденет других, ждёт', async () => {
    const effect = stance([SELF_HARM]);
    const actor = hero([effect, RETALIATION]);
    const host = createHost(actor, PAUSED);

    const { toggleEntityEffect } = await loadClientModules(
      `export * from '${COMPOSABLES}/effectToggle.ts';`,
      host.stubs,
    );

    toggleEntityEffect(actor.id, effect.id);
    assert.deepEqual(host.log, [['toast', 'Игра на паузе']]);

    const others = await toggle(
      stance([HEAL], { recipient: 'area', area: { radius: 10 } }),
      PAUSED,
    );

    assert.deepEqual(others.log, [['toast', 'Игра на паузе']]);
  });

  it('на паузе урон себе без костей ждёт: считать его последствия некому', async () => {
    const host = await toggle(
      stance([{ type: 'damage', parts: [{ formula: '3', type: 'fire' }] }]),
      PAUSED,
    );

    assert.deepEqual(host.log, [['toast', 'Игра на паузе']]);
  });

  it('подделанное «только на себе» до других не дотягивается', () => {
    const effect = { ...stance([SELF_HARM]), disabled: false };
    const actor = hero([effect, RETALIATION]);
    const neighbour = withHp(createCreature, 30, { id: 'neighbour' });
    const asked = [];

    const surroundings = {
      getEntity: (entityId) =>
        [actor, neighbour].find(({ id }) => id === entityId),
      getSceneSurroundings: () => {
        asked.push('scene');

        return null;
      },
      moveToken: () => assert.fail('карта на паузе стоит'),
    };

    runOnServer(
      engine.buildEffectActivatedEvent(actor.id, effect.id, undefined, true),
      actor,
      [FIVE_OF_EIGHT],
      surroundings,
    );

    assert.equal(engine.resolveEntityCurrentHp(actor), HERO_HP - 5);
    assert.deepEqual(asked, [], 'соседей сервер не спрашивал');
    assert.equal(engine.resolveEntityCurrentHp(neighbour), 30);
  });

  it('повтор события при том же включении второй раз не лечит', () => {
    const effect = { ...stance([HEAL]), disabled: false };
    const actor = hero([effect]);
    const event = engine.buildEffectActivatedEvent(actor.id, effect.id);

    runOnServer(event, actor);
    runOnServer(event, actor);
    assert.equal(engine.resolveEntityCurrentHp(actor), HERO_HP + 5);

    // Отметка — часть записи мира: проверка эффектов её не теряет
    const [stored] = engine.ActiveEffectsArraySchema.parse(actor.activeEffects);

    assert.equal(stored.activationSettled, true);

    // Новое включение — новые кости
    const again = engine.activateEffectOnEntity(
      { ...actor, activeEffects: [{ ...stored, disabled: true }] },
      effect.id,
      undefined,
      undefined,
      { deferTriggers: true },
    );

    runOnServer(event, again);
    assert.equal(engine.resolveEntityCurrentHp(again), HERO_HP + 10);
  });

  it('у эффекта предмета отметка та же и снимается выключением', () => {
    const effect = { ...stance([HEAL]), disabled: false };

    const actor = {
      ...hero([]),
      equipment: [
        {
          id: 'item_ring',
          name: 'Кольцо',
          type: 'equipment',
          equipped: true,
          activeEffects: [effect],
        },
      ],
    };

    const event = engine.buildEffectActivatedEvent(
      actor.id,
      effect.id,
      'item_ring',
    );

    runOnServer(event, actor);
    runOnServer(event, actor);
    assert.equal(engine.resolveEntityCurrentHp(actor), HERO_HP + 5);

    const [ring] = engine.switchItemToggle(
      actor.equipment,
      'item_ring',
      effect.id,
      false,
    );

    assert.equal(ring.activeEffects[0].activationSettled, undefined);
  });

  it('срабатывание без костей клиент уже выполнил — событие его не повторяет', () => {
    const effect = {
      ...stance([{ type: 'damage', parts: [{ formula: '4', type: 'fire' }] }]),
      disabled: false,
    };

    const actor = hero([effect]);

    runOnServer(engine.buildEffectActivatedEvent(actor.id, effect.id), actor);
    assert.equal(engine.resolveEntityCurrentHp(actor), HERO_HP);
  });

  it('двойной щелчок по переключателю с костями — одно включение', async () => {
    const actor = hero([stance([HEAL])]);
    const host = createHost(actor);

    const { toggleEntityEffect } = await loadClientModules(
      `export * from '${COMPOSABLES}/effectToggle.ts';`,
      host.stubs,
    );

    toggleEntityEffect(actor.id, actor.activeEffects[0].id);
    toggleEntityEffect(actor.id, actor.activeEffects[0].id);
    assert.equal(host.events().length, 1);
  });

  it('выключенный к приходу события эффект не срабатывает', () => {
    const effect = stance([HEAL]);
    const actor = hero([effect]);

    runOnServer(engine.buildEffectActivatedEvent(actor.id, effect.id), actor);
    assert.equal(engine.resolveEntityCurrentHp(actor), HERO_HP);
  });

  it('эффект предмета: включение — листом, кости — событием с предметом', async () => {
    const effect = stance([HEAL]);

    const ring = {
      id: 'item_ring',
      name: 'Кольцо',
      type: 'equipment',
      equipped: true,
      activeEffects: [effect],
    };

    const actor = { ...hero([]), equipment: [ring] };
    const host = createHost(actor);

    const { toggleEntityItemEffect } = await loadClientModules(
      `export * from '${COMPOSABLES}/itemEffectToggle.ts';`,
      host.stubs,
    );

    toggleEntityItemEffect(actor.id, ring.id, effect.id);

    assert.equal(host.log.at(-1)[0], 'event');

    const [event] = host.events();
    const [, saved] = host.log.find(([kind]) => kind === 'sheet');

    assert.equal(event.itemId, ring.id);

    runOnServer(event, saved);
    assert.equal(engine.resolveEntityCurrentHp(saved), HERO_HP + 5);
  });
});

describe('срабатывания «после отдыха»', () => {
  /** Отметка сработавшего */
  const TAG = 'rested';

  /** Эффект «после продолжительного отдыха» с шансом 50 % и вопросом */
  const lucky = createEffect('Удача', {
    triggers: [
      trigger([{ type: 'applyTag', tag: TAG }], {
        event: 'rest',
        restType: 'long',
        ask: true,
        chancePercent: 50,
      }),
    ],
  });

  const isTagged = (entity) =>
    (entity.activeEffects ?? []).some((effect) => effect.tag === TAG);

  it('шанс с вопросом бросается один раз: применение кость не перебрасывает', async () => {
    const actor = hero([lucky]);
    const chances = [];

    const triggerAnswers = await engine.askRestTriggers(
      actor,
      'long',
      () => Promise.resolve({ optionId: engine.EFFECT_PROMPT_CONFIRM.yes }),
      {},
      (source) => {
        chances.push(source.trigger.chancePercent);

        return Promise.resolve(true);
      },
    );

    // Второй бросок провалился бы: шанс решён один раз, до вопроса
    const patch = withRandom([0.99], () =>
      engine.applyActorRest(actor, 'long', { triggerAnswers }),
    );

    assert.deepEqual(chances, [50]);
    assert.equal(isTagged(patch), true);
  });

  it('шанс не удался — вопроса нет, срабатывание молча не состоялось', async () => {
    const actor = hero([lucky]);
    const triggerReport = { notes: [], results: [] };

    const triggerAnswers = await engine.askRestTriggers(
      actor,
      'long',
      () => assert.fail('спрашивать не о чем'),
      {},
      () => Promise.resolve(false),
    );

    const patch = withRandom([0], () =>
      engine.applyActorRest(actor, 'long', { triggerAnswers, triggerReport }),
    );

    assert.equal(isTagged(patch), false);
    assert.deepEqual(triggerReport.notes, []);
  });

  /**
   * Продолжительный отдых стола целиком: вопрос, запись, событие.
   *
   * @param {object} actor - отдыхающий
   * @param {object} options - см. `createHost`
   * @param {boolean} options.applied - записан ли отдых
   * @returns {Promise<object>} приложение и отдохнувший
   */
  async function rest(actor, { applied = true, ...options } = {}) {
    const host = createHost(actor, options);

    const { runRestWithTriggers } = await loadClientModules(
      `export * from '${COMPOSABLES}/restTriggerPrompt.ts';`,
      host.stubs,
    );

    let rested = null;

    const run = runRestWithTriggers(actor, 'long', {}, (triggerOptions) => {
      rested = {
        ...actor,
        ...engine.applyActorRest(actor, 'long', triggerOptions),
      };

      return applied;
    });

    await settled();

    for (const modal of host.modals) {
      modal.props.onAnswer(engine.EFFECT_PROMPT_CONFIRM.yes);
    }

    await run;

    return { host, rested };
  }

  it('к100 бросает сервер, исход виден в чате, срабатывание — по событию', async () => {
    const { host, rested } = await rest(hero([lucky]), { values: [50] });

    assert.deepEqual(host.requests, [{ formula: '1к100', label: 'Удача' }]);
    assert.match(host.messages[0].text, /шанс 50 %, выпало 50 — сработало/);
    assert.deepEqual(host.messages[0].marks, ['roll_1']);
    assert.equal(isTagged(rested), false, 'клиент сам не выполняет');

    runOnServer(host.events()[0], rested, [0.99]);
    assert.equal(isTagged(rested), true);
  });

  it('неудачный бросок тоже виден, а сервер срабатывание пропускает', async () => {
    const { host, rested } = await rest(hero([lucky]), { values: [51] });

    assert.equal(host.modals.length, 0);
    assert.match(host.messages[0].text, /не сработало/);

    const [result] = runOnServer(host.events()[0], rested, [0]);

    assert.equal(isTagged(rested), false);
    assert.equal(result.chatSummary, null);
  });

  it('урон отдыха бросает сервер: хиты отдыха не теряются', async () => {
    const nightmare = createEffect('Кошмар', {
      triggers: [
        trigger(
          [{ type: 'damage', parts: [{ formula: '1к8', type: 'psychic' }] }],
          { event: 'rest', restType: 'long' },
        ),
      ],
    });

    const { host, rested } = await rest(hero([nightmare]));

    assert.equal(engine.resolveEntityCurrentHp(rested), HERO_MAX_HP);

    runOnServer(host.events()[0], rested);
    assert.equal(engine.resolveEntityCurrentHp(rested), HERO_MAX_HP - 5);
  });

  it('событие отдыха хитов само не поднимает', () => {
    const idle = hero([]);

    const [result] = runOnServer(
      engine.buildRestEvent(idle.id, 'long', new Map()),
      idle,
    );

    assert.equal(engine.resolveEntityCurrentHp(idle), HERO_HP);
    assert.equal(result.changed, false);

    // Срабатывание есть, но хиты оно не держало
    const marked = hero([
      createEffect('Метка', {
        triggers: [
          trigger([{ type: 'applyTag', tag: TAG }], {
            event: 'rest',
            restType: 'long',
          }),
        ],
      }),
    ]);

    runOnServer(engine.buildRestEvent(marked.id, 'long', new Map()), marked);
    assert.equal(isTagged(marked), true);
    assert.equal(engine.resolveEntityCurrentHp(marked), HERO_HP);
  });

  it('снятое срабатыванием уменьшение максимума хиты поднимает', () => {
    const drained = createEffect('Истощение жизни', {
      changes: [
        { key: 'hitPoints.max', mode: 'add', value: '-10', priority: 20 },
      ],
      triggers: [
        trigger([{ type: 'removeSelf' }], { event: 'rest', restType: 'long' }),
      ],
    });

    const actor = hero([drained]);

    actor.system.hitPoints.current = HERO_MAX_HP - 10;
    runOnServer(engine.buildRestEvent(actor.id, 'long', new Map()), actor);
    assert.equal(engine.resolveEntityCurrentHp(actor), HERO_MAX_HP);
  });

  it('лист ушёл в правку, пока ждали ответа, — отдых не записан', async () => {
    for (const [path, name] of [
      ['src/client/ui/actor/Dnd5eActorSheet.vue', 'finishLongRest'],
      ['src/client/ui/actor/Dnd5eActorSheet.vue', 'finishShortRest'],
      ['src/client/ui/creature/CreatureSheet.vue', 'finishRest'],
    ]) {
      const finish = await loadHandler(path, name, {
        localActor: { value: hero([]) },
        localCreature: { value: createCreature() },
        refuseWhileSheetEditing: () => true,
        handleActorUpdate: () => assert.fail('в правке не пишем'),
        handleCreatureUpdate: () => assert.fail('в правке не пишем'),
      });

      assert.equal(finish({}, {}), false, name);
    }
  });

  it('отдых не записан — серверу не сообщается', async () => {
    const { host } = await rest(hero([lucky]), {
      values: [50],
      applied: false,
    });

    assert.deepEqual(host.events(), []);
  });

  it('на паузе отдых с костями идёт, если касается одного отдыхающего', async () => {
    const canSendSystemEvent = (event) =>
      new engine.Dnd5eVttSystem().isClientEventAllowedOnPause(event);

    const { host, rested } = await rest(hero([lucky]), {
      values: [50],
      paused: true,
      canSendSystemEvent,
    });

    const [event] = host.events();

    assert.equal(event.selfOnly, true);
    runOnServer(event, rested, [0.99]);
    assert.equal(isTagged(rested), true);
  });

  it('старое приложение: на паузе отдых с костями не начинается, без костей — идёт', async () => {
    const paused = await rest(hero([lucky]), { paused: true });

    assert.equal(paused.rested, null);

    const plain = createEffect('Метка', {
      triggers: [
        trigger([{ type: 'applyTag', tag: TAG }], {
          event: 'rest',
          restType: 'long',
        }),
      ],
    });

    const free = await rest(hero([plain]), { paused: true });

    assert.equal(isTagged(free.rested), true);
    assert.deepEqual(free.host.events(), []);
  });
});

describe('пауза: что пропускает система', () => {
  const allows = (event) =>
    new engine.Dnd5eVttSystem().isClientEventAllowedOnPause(event);

  it('идут отдых и включение, оставшиеся на носителе, — остальное ждёт', () => {
    assert.equal(
      allows(engine.buildRestEvent('a', 'long', new Map(), true)),
      true,
    );

    assert.equal(
      allows(engine.buildEffectActivatedEvent('a', 'e', undefined, true)),
      true,
    );

    assert.equal(allows(engine.buildEndCastsEvent('a', ['cast'], true)), true);

    for (const event of [
      engine.buildRestEvent('a', 'long', new Map()),
      engine.buildEffectActivatedEvent('a', 'e'),
      engine.buildEndCastsEvent('a', ['cast']),
      engine.buildEffectActionEvent('a', 'e'),
      { ...engine.buildOwnEffectActionEvent('a', 'e'), selfOnly: true },
      { ...engine.buildAttackRollEvent('a', ['b'], 'normal'), selfOnly: true },
      { ...engine.buildSpellCastEvent('a', true), selfOnly: true },
      { type: 'rest', selfOnly: true },
      null,
      'rest',
    ]) {
      assert.equal(allows(event), false);
    }
  });

  it('конец концентрации отдыхом у чужих срабатываний не будит', async () => {
    const system = new engine.Dnd5eVttSystem();

    const cursed = createEffect('Проклятие', {
      castId: 'cast_curse',
      sourceActorId: 'caster',
      triggers: [
        trigger(
          [{ type: 'damage', parts: [{ formula: '1к8', type: 'necrotic' }] }],
          { event: 'castEnd' },
        ),
      ],
    });

    const caster = { ...hero([]), id: 'caster' };

    /** Снимает каст с жертвы — как ядро: следующей микрозадачей. */
    async function endCurse(onRest) {
      const victim = withHp(createCreature, 30, {
        id: 'victim',
        activeEffects: [cursed],
      });

      system.handleClientEvent(
        engine.buildEndCastsEvent('caster', ['cast_curse'], onRest),
        {
          getEntity: () => caster,
          canControl: () => true,
          endCasts: (casterId, castIds) => {
            queueMicrotask(() => {
              withRandom([FIVE_OF_EIGHT], () =>
                system.removeCastEffects(
                  victim,
                  casterId,
                  new Set(castIds),
                  {},
                ),
              );
            });
          },
        },
      );

      await settled();

      return victim;
    }

    const quiet = await endCurse(true);

    assert.deepEqual(quiet.activeEffects, []);
    assert.equal(engine.resolveEntityCurrentHp(quiet), 30);

    // Обычный конец каста — по правилам, и отметка прошлого не осталась
    assert.equal(engine.resolveEntityCurrentHp(await endCurse(false)), 25);
  });
});

describe('урон за неудачную попытку вырваться', () => {
  it('кости брошены до записи, запись несёт выпавшее, карточка — отметки', async () => {
    const web = createEffect('Лоза', {
      escape: {
        check: { skills: ['athletics'], dc: 15 },
        onFailDamage: [
          { formula: '2к6@dmg.piercing', type: 'piercing' },
          { formula: '1к4', type: 'poison' },
        ],
      },
    });

    const actor = hero([web]);
    const host = createHost(actor, { values: [3, 4, 2] });

    const { dealEscapeFailDamage } = await loadClientModules(
      `export { dealEscapeFailDamage } from '${COMPOSABLES}/effectEscapeAction.ts';`,
      host.stubs,
    );

    const dealt = dealEscapeFailDamage(actor.id, web);

    assert.deepEqual(host.log, [], 'до ответа сервера ничего не записано');
    await dealt;

    assert.deepEqual(
      host.requests.map(({ formula }) => formula),
      ['2к6', '1к4'],
    );

    assert.equal(engine.resolveEntityCurrentHp(host.log[0][1]), HERO_HP - 9);
    assert.match(host.messages[0].text, /9$/);
    assert.deepEqual(host.messages[0].marks, ['roll_1', 'roll_2']);
  });
});

describe('шанс провала каста', () => {
  it('двойной щелчок — один бросок и один каст', async () => {
    const slow = createEffect('Замедление', { castRule: { failChance: 25 } });
    const caster = hero([slow]);
    const host = createHost(caster, { values: [80] });

    const { runWithCastFailure } = await loadClientModules(
      `export * from '${COMPOSABLES}/castFailure.ts';`,
      {
        ...host.stubs,
        './useResolvedStats': { listAmbientEffects: () => [] },
        './useSpellSavingThrows': {},
      },
    );

    let casts = 0;

    const cast = () =>
      runWithCastFailure({ name: 'Щит' }, caster, {}, () => {
        casts += 1;
      });

    cast();
    cast();
    await settled();

    assert.equal(casts, 1);

    assert.deepEqual(host.requests, [
      { formula: '1к100', label: 'Замедление: Щит' },
    ]);

    assert.match(host.messages[0].text, /получилось — Замедление \(к100: 80/);
    assert.deepEqual(host.messages[0].marks, ['roll_1']);
  });
});

describe('скрытое действие', () => {
  it('строки о шансе каста и случайном варианте видят только мастера', async () => {
    const slow = createEffect('Замедление', { castRule: { failChance: 25 } });
    const caster = hero([slow]);
    const host = createHost(caster, { values: [80, 10, 2], hidden: true });

    const { runWithCastFailure, runWithEffectVariants } =
      await loadClientModules(
        `export { runWithCastFailure } from '${COMPOSABLES}/castFailure.ts';
         export { runWithEffectVariants } from '${COMPOSABLES}/effectVariantChoice.ts';`,
        {
          ...host.stubs,
          './useResolvedStats': { listAmbientEffects: () => [] },
          './useSpellSavingThrows': {},
        },
      );

    // Удача, затем провал
    runWithCastFailure({ name: 'Щит' }, caster, {}, () => {});
    await settled();
    runWithCastFailure({ name: 'Щит' }, caster, {}, () => {});
    await settled();

    runWithEffectVariants(createVariantSource('Лучи'), () => {}, caster.id);

    await settled();

    assert.deepEqual(
      host.messages.map(({ gmOnly }) => gmOnly),
      [true, true, true],
    );
  });
});

/**
 * Действие с двумя случайными вариантами эффекта.
 *
 * @param {string} name - имя действия
 * @returns {object} действие
 */
function createVariantSource(name) {
  return {
    name,
    activeEffects: ['Сон', 'Страх'].map((label) =>
      createEffect(label, {
        variant: { group: 'луч', pick: 'random', label },
      }),
    ),
  };
}

describe('одно действие разных существ', () => {
  it('общее имя действия бросок соседа не блокирует, свой повтор — да', async () => {
    const host = createHost(createCreature(), { values: [1, 2] });
    const chosen = [];

    const { runWithEffectVariants } = await loadClientModules(
      `export * from '${COMPOSABLES}/effectVariantChoice.ts';`,
      host.stubs,
    );

    for (const actorId of ['wolf_1', 'wolf_2', 'wolf_1']) {
      runWithEffectVariants(
        createVariantSource('Вой'),
        (source) => chosen.push([actorId, source.activeEffects[0].name]),
        actorId,
      );
    }

    await settled();

    assert.deepEqual(chosen, [
      ['wolf_1', 'Сон'],
      ['wolf_2', 'Страх'],
    ]);
  });
});

describe('случайный тип урона без окна броска', () => {
  /** Источник со случайным типом урона */
  const SOURCE = {
    name: 'Вспышка',
    damageParts: [{ formula: '3к8@dmg.random(acid,cold)' }],
  };

  /**
   * Выбор типа урона поверх двойника сервера.
   *
   * @param {object} host - приложение
   * @param {object} serverRolls - что подменить у бросков
   * @returns {Promise<Function>} `runWithDamageTypeChoices`
   */
  async function loadTypes(host, serverRolls = {}) {
    const { runWithDamageTypeChoices } = await loadClientModules(
      `export * from '${COMPOSABLES}/damageTypeChoice.ts';`,
      {
        ...host.stubs,
        './serverRolls': { ...host.stubs['./serverRolls'], ...serverRolls },
        '/stores/systemDataStore': {
          useSystemDataStore: () => ({ damageTypes: [] }),
        },
      },
    );

    return runWithDamageTypeChoices;
  }

  it('двойной щелчок — одно применение', async () => {
    const host = createHost(hero([]), { values: [2, 1] });
    const run = await loadTypes(host);
    const chosen = [];

    const apply = () =>
      run(SOURCE, (source) => chosen.push(source.damageParts[0].formula), {
        actorId: 'hero',
      });

    apply();
    apply();
    await settled();

    assert.deepEqual(chosen, ['3к8@dmg.cold']);
  });

  it('заряд ушёл, пока сервер бросал тип, — предмет второй раз не применяется', async () => {
    const wand = {
      id: 'item_wand',
      name: 'Жезл',
      type: 'equipment',
      equipped: true,
      uses: { current: 1, max: 1 },
      activeEffects: [
        createEffect('Искра', {
          activation: { mode: 'use' },
          effectTarget: 'self',
          damageParts: [{ formula: '1к4@dmg.random(acid,cold)' }],
          flags: ['visibility.invisible'],
        }),
      ],
    };

    const owner = { ...hero([]), equipment: [wand] };

    for (const [usesLeft, applied] of [
      [1, 1],
      [0, 0],
    ]) {
      const host = createHost(owner, { values: [1] });
      const spent = [];
      const casts = [];

      const { applyEntityItemUse } = await loadClientModules(
        `export * from '${COMPOSABLES}/effectActivationUse.ts';`,
        {
          ...host.stubs,
          './entitySheetWrite': {
            changeEntityEquipment: () => spent.push('charge'),
          },
          './spellResolutionShared': { getTargetSpellEffects: () => [] },
          './unresolvedSaveDc': { findUnresolvedTargetSaveDc: () => null },
          './spellCastCompletion': {
            completeSpellCast: ({ spell }) => {
              casts.push(spell.name);

              return Promise.resolve();
            },
            afterSpellCast: () => {},
          },
          './useResolvedStats': {
            resolveEntityStats: () => ({ spellSaveDC: 12 }),
          },
          '/stores/systemDataStore': {
            useSystemDataStore: () => ({ damageTypes: [] }),
          },
        },
      );

      applyEntityItemUse(owner.id, wand.id);

      // Пока сервер бросает, заряд мог забрать другой щелчок
      host.world.set(owner.id, {
        ...owner,
        equipment: [{ ...wand, uses: { current: usesLeft, max: 1 } }],
      });

      await settled();

      assert.equal(host.requests.length, 1);
      assert.equal(casts.length, applied);
      assert.equal(spent.length, applied);
    }
  });

  it('сервер так и не бросил — действие убирает за собой', async () => {
    const host = createHost(hero([]));
    const failures = [];
    const abandoned = [];

    const run = await loadTypes(host, {
      rollOnServer: () => Promise.reject(new Error('отказ')),
      runRollAction: (action) => {
        action.catch((error) => failures.push(error.message));
      },
    });

    run(SOURCE, () => assert.fail('применять нечего'), {
      actorId: 'wolf',
      onAbandon: () => abandoned.push('template'),
    });

    await settled();

    assert.deepEqual(abandoned, ['template']);
    assert.deepEqual(failures, ['отказ']);
  });
});

describe('цена Костями Хитов', () => {
  const FIGHTER = { classKey: 'fighter', level: 5, hitDie: 10 };

  /** Цена: две кости, сумму читает эффект */
  const REQUEST = {
    pay: [{ kind: 'hitDice', amount: '2' }],
    sourceName: 'Кровавая жертва',
    context: { rollHitDice: true },
  };

  /**
   * Приложение с платящим и настоящей оплатой.
   *
   * @param {object} system - поля листа
   * @returns {Promise<object>} приложение, платящий, оплата и итоги
   */
  async function loadPay(system = {}) {
    const payer = hero([], { classes: [{ ...FIGHTER }], ...system });
    const host = createHost(payer, { values: [7, 4] });
    const paid = [];

    const { runWithEffectPay } = await loadClientModules(
      `export * from '${COMPOSABLES}/effectPayChoice.ts';`,
      host.stubs,
    );

    const pay = (request = {}) =>
      runWithEffectPay({ ...REQUEST, payer, ...request }, (spent) =>
        paid.push(spent),
      );

    return { host, payer, pay, paid };
  }

  it('кости бросаются до списания; двойной щелчок не платит дважды', async () => {
    const { host, pay, paid } = await loadPay();

    pay();
    pay();

    assert.deepEqual(host.log, []);
    await settled();

    assert.deepEqual(host.requests, [
      { formula: '2к10', label: 'Кровавая жертва' },
    ]);

    assert.equal(paid.length, 1);
    assert.equal(paid[0].hitDiceRoll, 11);

    const [, saved] = host.log.find(([kind]) => kind === 'sheet');

    assert.equal(saved.system.classes[0].hitDiceUsed, 2);
    assert.match(host.messages[0].text, /7 \+ 4 = 11/);
    assert.deepEqual(host.messages[0].marks, ['roll_1']);
  });

  it('кости выпали, а платить стало нельзя, — повтор получает те же кости', async () => {
    const { host, pay, paid } = await loadPay();

    pay({ canSettle: () => false });
    await settled();

    assert.deepEqual(paid, []);
    assert.deepEqual(host.log, []);

    pay({ canSettle: () => true });
    await settled();

    assert.equal(host.requests.length, 1, 'кости не переброшены');
    assert.equal(paid[0].hitDiceRoll, 11);
  });

  it('сумму никто не читает — оплата сразу и без броска', async () => {
    const { host, pay, paid } = await loadPay();

    pay({ context: { rollHitDice: false } });

    assert.equal(paid.length, 1);
    assert.deepEqual(host.requests, []);
  });

  it('кости потратили, пока сервер бросал, — цена не берётся', async () => {
    const { host, payer, pay, paid } = await loadPay();

    pay();

    host.world.set(payer.id, {
      ...payer,
      system: {
        ...payer.system,
        classes: [{ ...FIGHTER, hitDiceUsed: 5 }],
      },
    });

    await settled();

    assert.deepEqual(paid, []);

    assert.deepEqual(
      host.log.map(([kind]) => kind),
      ['toast'],
    );
  });
});

describe('хиты существа по формуле', () => {
  it('кнопка занята до ответа, бросок виден только мастеру', async () => {
    const rolls = createServerRolls([3, 5]);
    const emitted = [];
    const messages = [];

    const { rollEngineFormula, useRollLock } = await loadClientModules(
      `
        export { rollEngineFormula } from '${COMPOSABLES}/serverDice.ts';
        export { useRollLock } from '${COMPOSABLES}/useRollLock.ts';
      `,
      {
        './serverRolls': rolls.exports,
        './rollRepeatOffer': { remindWaitingRolls: () => {} },
      },
    );

    const roll = await loadHandler(
      'src/client/ui/creature/CreatureCombatBlock.vue',
      'rollHitPointsFromFormula',
      {
        ...rolls.exports,
        rollEngineFormula,
        props: {
          isEditMode: true,
          system: { hitPoints: { formula: '2к8 + 4' } },
        },
        emit: (_name, patch) => emitted.push(patch.hitPoints),
        CREATURE_COMBAT_LABELS: { hitPointsRolled: 'Хиты: ' },
        ROLL_TOTAL_SEPARATOR: ' = ',
        useChatStore: () => ({
          sendMessage: (text, _type, _rollData, _cardData, options) =>
            messages.push({ text, ...options }),
        }),
      },
    );

    const { isRolling, runLocked } = useRollLock();
    const first = runLocked(roll);

    assert.equal(isRolling.value, true);
    await Promise.all([first, runLocked(roll)]);

    assert.equal(rolls.requests.length, 1, 'второй щелчок не бросает');
    assert.equal(isRolling.value, false);
    assert.deepEqual([emitted[0].max, emitted[0].current], [12, 12]);

    assert.deepEqual(
      { ...messages[0], serverRollIds: [...messages[0].serverRollIds] },
      { text: 'Хиты: 2к8 + 4 = 12', gmOnly: true, serverRollIds: ['roll_1'] },
    );
  });
});

describe('срабатывания броска атаки и каста с шансом', () => {
  /** Засада, которая кончается с вероятностью */
  const hidden = (event, overrides = {}) =>
    createEffect('Засада', {
      triggers: [
        trigger([{ type: 'removeSelf' }], {
          event,
          ...(event === 'attackRoll' ? { role: 'attacker' } : {}),
          ...overrides,
        }),
      ],
    });

  it('без случайности — клиент до урона, с шансом и костями — сервер', () => {
    const sure = hidden('attackRoll');
    const chancy = hidden('attackRoll', { chancePercent: 50 });

    const timed = hidden('attackRoll', {
      actions: [
        {
          type: 'applyCondition',
          conditionKey: 'poisoned',
          durationFormula: '1к4',
        },
      ],
    });

    assert.deepEqual(
      [sure, chancy, timed].map((effect) =>
        engine.isClientAttackRollTrigger(effect.triggers[0], effect),
      ),
      [true, false, false],
    );

    const actor = hero([sure]);

    assert.equal(engine.runAttackRollTriggers(actor, 'attacker').changed, true);
    assert.deepEqual(actor.activeEffects, []);
  });

  it('шанс на броске атаки решает сервер', () => {
    for (const [random, left] of [
      [0.49, 0],
      [0.5, 1],
    ]) {
      const attacker = hero([hidden('attackRoll', { chancePercent: 50 })]);

      assert.equal(
        engine.runAttackRollTriggers(attacker, 'attacker').changed,
        false,
      );

      runOnServer(
        engine.buildAttackRollEvent(attacker.id, [], 'normal'),
        attacker,
        [random],
      );

      assert.equal(attacker.activeEffects.length, left);
    }
  });

  it('каст: простое — клиент сразу, с шансом — событие серверу', async () => {
    const sure = { ...hidden('spellCast'), id: 'sure' };

    const chancy = {
      ...hidden('spellCast', {
        chancePercent: 50,
        condition: 'spell.verbal === true',
      }),
      id: 'chancy',
    };

    const caster = hero([sure, chancy]);
    const host = createHost(caster);

    const { dispatchSpellCastTriggers } = await loadClientModules(
      `export * from '${COMPOSABLES}/useEffectTriggerEvents.ts';`,
      host.stubs,
    );

    dispatchSpellCastTriggers(caster.id, true);

    assert.deepEqual(
      host.log.map(([kind]) => kind),
      ['combat', 'event'],
    );

    assert.deepEqual(
      host.log[0][1].activeEffects.map(({ id }) => id),
      ['chancy'],
    );

    const live = host.log[0][1];

    runOnServer(host.events()[0], live, [0.5]);
    assert.equal(live.activeEffects.length, 1);

    runOnServer(host.events()[0], live, [0.49]);
    assert.deepEqual(live.activeEffects, []);
  });
});

describe('случайный урон «или»', () => {
  it('кость сервера решает набор: граней столько, сколько наборов', async () => {
    const creature = createCreature();
    const host = createHost(creature, { values: [3] });

    const { runWithCreatureDamageChoice } = await loadClientModules(
      `export * from '${COMPOSABLES}/creatureDamageChoice.ts';`,
      {
        ...host.stubs,
        '/stores/targetStore': {
          useTargetStore: () => ({ getTargetActor: () => null }),
        },
        '/stores/systemDataStore': {
          useSystemDataStore: () => ({ damageTypes: [] }),
        },
      },
    );

    const action = {
      name: 'Лучи',
      damageParts: [{ formula: '1к4', type: 'cold' }],
      damageAlternatives: ['1к6', '1к8'].map((formula) => ({
        condition: 'random',
        damageParts: [{ formula, type: 'fire' }],
      })),
    };

    let chosen;

    runWithCreatureDamageChoice(action, creature, (picked, _sets, announce) => {
      chosen = picked;
      announce();
    });

    await settled();

    assert.deepEqual(host.requests, [{ formula: '1к3', label: 'Лучи' }]);
    assert.equal(chosen.damageParts[0].formula, '1к8');
    assert.deepEqual(host.messages[0].marks, ['roll_1']);
  });
});

describe('эффект «на себя» действия существа', () => {
  it('срок формулой бросает сервер до наложения', async () => {
    const creature = createCreature();
    const host = createHost(creature, { values: [3] });
    const landed = [];

    const { applyActionSelfEffects } = await loadClientModules(
      `export * from '${COMPOSABLES}/effectActivationUse.ts';`,
      {
        ...host.stubs,
        '/stores/systemDataStore': {},
        './spellCastCompletion': {
          applyCasterSpellEffectsToEntity: (spell, entity) =>
            landed.push([spell.activeEffects[0].duration.value, entity.id]),
        },
      },
    );

    applyActionSelfEffects(
      {
        name: 'Исчезновение',
        activeEffects: [
          createEffect('Невидимость', {
            effectTarget: 'self',
            duration: { type: 'rounds' },
            durationFormula: '1к4',
            flags: ['visibility.invisible'],
          }),
        ],
      },
      creature.id,
    );

    assert.deepEqual(landed, [], 'наложение ждёт кости');
    await settled();

    assert.deepEqual(host.requests, [{ formula: '1к4', label: 'Невидимость' }]);
    assert.deepEqual(landed, [[3, creature.id]]);
    assert.deepEqual(host.messages[0].marks, ['roll_1']);
  });
});

describe('цель броска, пока сервер отвечает', () => {
  it('удар оружием ложится на цель окна, а не на выбранную позже', async () => {
    const attacker = hero([]);
    const host = createHost(attacker);
    const contexts = [];

    const { applyWeaponAttackParts, rememberCastRoll } =
      await loadClientModules(
        `export { applyWeaponAttackParts } from '${COMPOSABLES}/weaponAttackRoll.ts';
         export { rememberCastRoll } from '${COMPOSABLES}/spellResolutionShared.ts';`,
        {
          '/stores/chatStore': host.stubs['/stores/chatStore'],
          '/stores/worldStore': {
            useWorldStore: () => ({ currentScene: null }),
          },
          '/stores/targetStore': {
            useTargetStore: () => ({ targetActorId: 'goblin' }),
          },
          '/stores/systemDataStore': {},
          '/stores/systemToastStore': {},
          './serverRolls': host.stubs['./serverRolls'],
          './useWorldEntities': {
            useWorldEntities: () => ({
              getCurrentWorldEntities: () => [attacker],
            }),
          },
          './useSpellResolution': {
            useSpellResolution: () => ({
              resolveSpellDamageWithParts: (context) => {
                contexts.push(context);

                return Promise.resolve();
              },
            }),
          },
        },
      );

    applyWeaponAttackParts(attacker.id, { name: 'Меч' }, [], 10, {
      targetId: 'orc',
    });

    assert.equal(contexts[0].targetId, 'orc');

    // Цели при броске не было — выбранная позже удар не получает
    assert.equal(rememberCastRoll(null).targetId, null);
    assert.equal(rememberCastRoll('orc').targetId, 'orc');
    assert.equal(rememberCastRoll().targetId, 'goblin', 'каст без окна');
  });
});

describe('кости движка на сервере', () => {
  it('формула для чужого роллера — та же, что считает движок', () => {
    const cases = [
      ['2к6 + 3', '2к6+3'],
      ['1к8+(5 * (2 - 1))', '1к8+5'],
      ['3 - 1к4', '3-1к4'],
      ['-1к4 + 2', '0-1к4+2'],
      ['1к6 + @mod.str', '1к6'],
      ['7', null],
    ];

    for (const [formula, expected] of cases) {
      assert.equal(engine.toRollableFormula(formula), expected, formula);
    }
  });

  it('движок получает ровно ту грань, что выпала', async () => {
    const faces = Array.from({ length: 100 }, (_, index) => index + 1);
    const rolls = createServerRolls([...faces]);

    const { rollPercentOnServer } = await loadClientModules(
      `export * from '${COMPOSABLES}/serverDice.ts';`,
      {
        './serverRolls': rolls.exports,
        './rollRepeatOffer': { remindWaitingRolls: () => {} },
      },
    );

    for (const face of faces) {
      const { random } = await rollPercentOnServer('');

      assert.equal(engine.rollCastFailChance(25, random).roll, face);

      assert.equal(
        engine.triggerChanceHolds({ chancePercent: 25 }, random),
        face <= 25,
      );
    }
  });
});
