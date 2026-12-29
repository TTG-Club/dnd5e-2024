import assert from 'node:assert/strict';

import { afterEach, beforeEach, describe, it } from 'vitest';

import { loadClientModules } from './helpers/clientModules.mjs';
import { loadPerformRoll } from './helpers/diceRollWindow.mjs';
import {
  createActor,
  createCreature,
  createEffect,
  engine,
  withHp,
} from './scenarios/_fixtures.mjs';

/**
 * Сначала кубики, потом оплата: сервер отказал в кубиках — ячейка, ход и цена
 * целы, окно ждёт повтора. Здесь настоящий каст и настоящий бросок окна.
 */

/** Приложение глазами системы */
const host = {
  world: new Map(),
  requests: [],
  writes: [],
  messages: [],
  prompts: [],
  windows: [],
  spent: [],
  toasts: [],
  isFree: true,
  refuse: () => false,
  roll: () => 4,
};

const chatStore = {
  isPrivateRoll: false,
  isGmOnlyRoll: false,
  messages: [],
  getSocket: () => ({ emit: () => {} }),
  sendMessage: (content, type, _rollData, _cardData, options = {}) =>
    host.messages.push({ content, type, options }),
};

const projectileStore = {
  isActive: false,
  sessionId: 0,
  assignedTargets: new Map(),
  startTargeting() {
    this.sessionId += 1;
    this.isActive = true;
    this.assignedTargets = new Map();
  },
  stopTargeting() {
    this.isActive = false;
    this.assignedTargets = new Map();
  },
};

const targetStore = {
  targetTokenId: null,
  targetActorId: null,
  targetName: null,
  getTargetActor: () => null,
  getTargetFlags: () => new Set(),
};

const SCENE = {
  id: 'scene',
  gridSettings: { size: 50, units: 'ft', scale: 5 },
  tokens: [
    { id: 'token_a', actorId: 'a', x: 0, y: 0, scale: 1 },
    { id: 'token_b', actorId: 'b', x: 0, y: 0, scale: 1 },
    { id: 'token_mage', actorId: 'mage', x: 0, y: 0, scale: 1 },
  ],
};

let rollCount = 0;

/** Кубики приложения: сервер отвечает не сразу и может отказать */
const diceRollerStore = {
  animateRoll: () => {},
  checkFormula: () => {},
  requestRolls: async (formulas) => {
    host.requests.push(formulas);
    await Promise.resolve();

    if (host.refuse(formulas)) {
      return { ok: false, reason: 'Слишком часто' };
    }

    return {
      ok: true,
      rolls: formulas.map((formula) => {
        rollCount += 1;

        const value = host.roll(formula);
        const [, count, sides] = /^(\d+)к(\d+)/u.exec(formula) ?? ['', 1, 20];

        return {
          formula,
          total: value,
          details: '',
          dice: [
            {
              sides: Number(sides),
              values: Array.from({ length: Number(count) }, () => value),
              dropped: [],
            },
          ],
          serverRollIds: [`roll-${rollCount}`],
        };
      }),
    };
  },
};

/** Кладёт разделы листа в мир — как стор приложения */
function updateEntity(_worldId, entityId, sections) {
  host.world.set(entityId, { ...host.world.get(entityId), ...sections });
}

const modules = await loadClientModules(
  `
    export * from './src/client/composables/spellCastFlow.ts';
    export * from './src/client/composables/creatureSpellCast.ts';
    export { damageWorldEntity } from './src/client/composables/worldEntityDamage.ts';
    export { applyEffectSource } from './src/client/composables/effectActivationUse.ts';
    export * from './src/client/composables/serverRolls.ts';
    export { collectActiveEffects } from './src/engine/effectPipeline.ts';
    export { systemRegistry } from '@vtt/shared';
  `,
  {
    '@/stores/chatStore': { useChatStore: () => chatStore },
    '@/stores/diceRollerStore': { useDiceRollerStore: () => diceRollerStore },
    '@/stores/targetStore': { useTargetStore: () => targetStore },
    '@/stores/projectileStore': { useProjectileStore: () => projectileStore },
    '@/stores/worldStore': {
      useWorldStore: () => ({
        isGM: true,
        canPerformActions: host.isFree,
        currentUser: { id: 'gm' },
        currentWorld: { id: 'world', users: [{ id: 'gm', role: 'admin' }] },
        currentScene: SCENE,
        connectionState: { loggedAsUserId: 'gm', currentWorldId: 'world' },
        currentUserRestrictions: {},
        updateActor: updateEntity,
        updateCreature: updateEntity,
      }),
    },
    '@/stores/actionPromptStore': {
      useActionPromptStore: () => ({
        addPrompt: (prompt) => {
          if (!host.prompts.some(({ id }) => id === prompt.id)) {
            host.prompts.push(prompt);
          }
        },
        removePrompt: (id) => {
          host.prompts = host.prompts.filter((prompt) => prompt.id !== id);
        },
      }),
    },
    '@/stores/worldMeasureStore': {
      useWorldMeasureStore: () => ({
        measure: { key: 'imperial', small: 'ft', large: 'mi', cell: 5 },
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
        openModal: (name, props) => {
          host.windows.push({ name, props });

          return `modal-${host.windows.length}`;
        },
        closeModal: () => {},
        getModal: () => undefined,
        updateModalProps: () => {},
      }),
    },
    '@/core/entityUtils': {
      emitEntityCombatState: (_socket, entity) => {
        host.writes.push(entity.id);
        host.world.set(entity.id, entity);
      },
      emitEntityPatch: () => Promise.resolve({ ok: true, changed: true }),
      buildEntityPatchFailureToast: () => null,
      resolveTokenScale: () => 1,
      collectWorldEntities: () => [...host.world.values()],
      findEntityInWorld: (_world, id) => host.world.get(id),
    },
    '@vueuse/core': { promiseTimeout: () => Promise.resolve() },
    'stores/systemToastStore': {
      useSystemToastStore: () => ({
        add: ({ title }) => host.toasts.push(title),
      }),
    },
    'stores/systemDataStore': {
      useSystemDataStore: () => ({ damageTypes: [] }),
    },
  },
);

modules.systemRegistry.register({
  id: 'cast-dice-test',
  collectActiveEffects: modules.collectActiveEffects,
});

modules.systemRegistry.setActiveSessionSystem('cast-dice-test');

// Уход со страницы каст слушает у окна браузера
globalThis.window ??= {
  addEventListener: () => {},
  removeEventListener: () => {},
};

/** Даёт отработать промисам действия */
function settle() {
  return new Promise((resolve) => {
    setTimeout(resolve, 5);
  });
}

/** «Волшебная стрела»: снаряды попадают сами */
const MISSILES = {
  id: 'missiles',
  name: 'Волшебная стрела',
  level: 1,
  saveType: 'none',
  deliveryType: 'ranged',
  autoHit: true,
  projectiles: { count: 3, perSlotLevel: 1 },
  damageParts: [{ formula: '1к4+1', type: 'force' }],
  activeEffects: [],
};

/** «Палящий луч»: бросок попадания на каждый луч */
const RAY = {
  ...MISSILES,
  id: 'ray',
  name: 'Палящий луч',
  autoHit: false,
  damageParts: [{ formula: '2к6', type: 'fire' }],
};

/** Кто накладывает: открывает окно настоящим кастом и называет, чем платит */
const CASTERS = {
  персонаж: (spell) => {
    host.world.set(
      'mage',
      withHp(createActor, 40, { id: 'mage', name: 'Маг' }),
    );

    modules.openSpellCastWindow(spell, {
      casterId: 'mage',
      readCaster: () => host.world.get('mage'),
      spendSlot: () => host.spent.push('slot'),
      spendUse: () => host.spent.push('use'),
      spendFreeCast: () => {},
      refuse: () => assert.fail('каст не отклоняется'),
    });

    return 'slot';
  },
  существо: (spell) => {
    const creature = withHp(createCreature, 40, { id: 'mage', name: 'Лич' });

    host.world.set('mage', creature);

    modules.openCreatureSpellRoll(
      spell,
      creature,
      undefined,
      undefined,
      undefined,
      { check: () => true, spend: () => host.spent.push('use') },
    );

    return 'use';
  },
};

/**
 * Настоящий бросок открытого окна каста.
 *
 * @returns {Promise<object>} нажатие «Бросить», порты и свойства окна
 */
async function openedWindow() {
  const { props } = host.windows.at(-1);

  const ports = {
    console,
    props: { availableSpellLevels: [], ...props, open: true },
    hasSpellCast: { value: true },
    selectedSpellLevel: { value: props.availableSpellLevels?.[0] ?? 1 },
    consumeSpellSlot: { value: true },
    hasAttackRoll: { value: false },
    rollFormula: { value: props.formula },
    chatStore,
    targetStore,
    diceRollerStore,
    rollOnServer: modules.rollOnServer,
    createResumableRolls: modules.createResumableRolls,
    RollRefusedError: modules.RollRefusedError,
    reportRollFailure: modules.reportRollFailure,
    dispatchAttackRollTriggers: (attackerId, { targetIds }) => ({
      attackerId,
      targetIds,
      held: new Map(),
    }),
    reportAttackRoll: () => {},
    buildCombatChatOptions: () => ({}),
    damageWorldEntity: modules.damageWorldEntity,
    DICE_ROLL_LOG_PREFIX: '[test]',
  };

  return { performRoll: await loadPerformRoll(ports), ports, props };
}

/** Хиты сущности мира */
function hitPointsOf(id) {
  return engine.resolveEntityCurrentHp(host.world.get(id));
}

/** Сколько раз заплатили */
function countPayments(payment) {
  return host.spent.filter((entry) => entry === payment).length;
}

beforeEach(() => {
  Object.assign(host, {
    world: new Map(
      ['a', 'b'].map((id) => [
        id,
        withHp(createCreature, 60, { id, name: id, autoSaves: true }),
      ]),
    ),
    requests: [],
    writes: [],
    messages: [],
    prompts: [],
    windows: [],
    spent: [],
    toasts: [],
    isFree: true,
    refuse: () => false,
    roll: (formula) => (formula.includes('20') ? 18 : 4),
  });

  projectileStore.stopTargeting();
});

for (const [caster, openCast] of Object.entries(CASTERS)) {
  describe(`снаряды: ${caster}`, () => {
    /**
     * Открывает окно каста с назначенными целями.
     *
     * @param {object} spell - заклинание
     * @returns {Promise<object>} окно и то, чем платят
     */
    async function openWithTargets(spell) {
      projectileStore.startTargeting();

      projectileStore.assignedTargets = new Map([
        ['token_a', 2],
        ['token_b', 1],
      ]);

      const payment = openCast(spell);

      return { ...(await openedWindow()), payment };
    }

    it('отказ → повтор: оплата одна, цели на месте', async () => {
      const { performRoll, ports, payment } = await openWithTargets(MISSILES);

      host.refuse = () => true;
      await performRoll();

      assert.equal(ports.isOpen.value, true, 'окно осталось');
      assert.equal(ports.isRollRefused.value, true);
      assert.deepEqual(host.spent, []);
      assert.deepEqual(host.writes, []);
      assert.equal(projectileStore.assignedTargets.size, 2, 'цели на месте');

      host.refuse = () => false;
      await performRoll();
      await settle();

      assert.equal(ports.isOpen.value, false);
      assert.equal(countPayments(payment), 1);
      assert.equal(hitPointsOf('a'), 52);
      assert.equal(hitPointsOf('b'), 56);
      assert.equal(projectileStore.isActive, false, 'выбор целей закончен');
    });

    it('серия атак: отказ на уроне не перебрасывает попадания', async () => {
      const { performRoll, ports, payment } = await openWithTargets(RAY);

      host.refuse = (formulas) => formulas.includes('2к6');
      await performRoll();

      assert.equal(ports.resumableAttempt.value.rolls.hasResults(), true);
      assert.deepEqual(host.spent, []);
      assert.deepEqual(host.messages, [], 'попадания ещё не показаны');

      host.refuse = () => false;
      host.roll = () => 4;
      await performRoll();
      await settle();

      assert.deepEqual(
        host.requests.map((formulas) => formulas.length),
        [3, 3, 3],
        'попадания, отказанный урон, урон',
      );

      assert.equal(countPayments(payment), 1);
      assert.equal(hitPointsOf('a'), 52);

      assert.equal(
        host.messages.filter(({ type }) => type === 'roll').length,
        3,
        'по карточке на попадание',
      );
    });

    it('отказ → окно закрыто: ничего не потрачено, выбор целей убран', async () => {
      const { performRoll, props } = await openWithTargets(MISSILES);

      host.refuse = () => true;
      await performRoll();
      props['onUpdate:open'](false);
      await settle();

      assert.deepEqual(host.spent, []);
      assert.deepEqual(host.writes, []);
      assert.equal(projectileStore.isActive, false);
      assert.deepEqual(host.prompts, []);
    });

    it('двойной щелчок — один залп и одна оплата', async () => {
      const { performRoll, payment } = await openWithTargets(MISSILES);

      await Promise.all([performRoll(), performRoll()]);
      await settle();

      assert.equal(host.requests.length, 1);
      assert.equal(countPayments(payment), 1);
    });

    it('цели — с момента нажатия: переназначенные за время ответа не в счёт', async () => {
      const { performRoll } = await openWithTargets(MISSILES);
      const rolling = performRoll();

      projectileStore.assignedTargets = new Map([['token_b', 3]]);
      await rolling;
      await settle();

      assert.equal(hitPointsOf('a'), 52);
      assert.equal(hitPointsOf('b'), 56);
    });
  });
}

describe('каст без урона и эффектов', () => {
  /** «Опознание»: бросать нечего и накладывать нечего */
  const IDENTIFY = {
    id: 'identify',
    name: 'Опознание',
    level: 1,
    saveType: 'none',
    damageParts: [],
    activeEffects: [],
  };

  /**
   * Накладывает заклинание: подтверждает окно, если каст его открыл.
   *
   * @param {Function} openCast - кто накладывает
   * @param {object} spell - заклинание
   */
  async function castConfirmed(openCast, spell) {
    openCast(spell);
    host.windows.at(-1)?.props.onRoll?.(0);
    await settle();
  }

  afterEach(() => {
    chatStore.isGmOnlyRoll = false;
  });

  for (const [caster, openCast] of Object.entries(CASTERS)) {
    it(`${caster}: одна строка в чат с выбранной видимостью`, async () => {
      chatStore.isGmOnlyRoll = true;
      await castConfirmed(openCast, IDENTIFY);

      assert.equal(host.messages.length, 1);

      const [{ content, options }] = host.messages;

      // Имя существа без «Показывать имя» игрокам не называется
      assert.equal(
        content,
        `${engine.resolvePublicEntityName(host.world.get('mage'))} накладывает «Опознание»`,
      );

      assert.doesNotMatch(content, /Лич/u);
      assert.equal(options.gmOnly, true);
      assert.equal(options.speakerEntityId, 'mage');
    });

    it(`${caster}: каст с эффектом на себя пишет одну строку — об эффекте`, async () => {
      await castConfirmed(openCast, {
        ...IDENTIFY,
        name: 'Щит веры',
        activeEffects: [createEffect('Защита', { effectTarget: 'self' })],
      });

      assert.equal(host.messages.length, 1);
      assert.match(host.messages[0].content, /Защита/u);
      assert.doesNotMatch(host.messages[0].content, /Лич/u);
    });
  }
});

describe('пауза и окно, открытое до неё', () => {
  for (const [caster, openCast] of Object.entries(CASTERS)) {
    it(`${caster}: нажали на паузе — кубиков и трат нет, причина сказана`, async () => {
      projectileStore.startTargeting();
      projectileStore.assignedTargets = new Map([['token_a', 3]]);

      const payment = openCast(MISSILES);
      const { performRoll, ports } = await openedWindow();

      host.isFree = false;
      await performRoll();
      await settle();

      assert.equal(ports.isOpen.value, true);
      assert.deepEqual(host.spent, []);
      assert.deepEqual(host.requests, []);
      assert.deepEqual(host.toasts, ['Игра на паузе']);

      host.isFree = true;
      await performRoll();
      await settle();
      assert.equal(countPayments(payment), 1);
      assert.equal(hitPointsOf('a'), 48);
    });

    it(`${caster}: пауза застала кубики в полёте — выпавшее ждёт её конца`, async () => {
      projectileStore.startTargeting();
      projectileStore.assignedTargets = new Map([['token_a', 3]]);

      const payment = openCast(MISSILES);
      const { performRoll, ports } = await openedWindow();
      const rolling = performRoll();

      host.isFree = false;
      await rolling;
      assert.equal(ports.isOpen.value, true);
      assert.deepEqual(host.spent, []);

      // На паузе повтор ничего не меняет
      await performRoll();
      assert.deepEqual(host.spent, []);

      host.isFree = true;
      host.roll = () => 1;
      await performRoll();
      await settle();

      assert.equal(host.requests.length, 1, 'кубики не переброшены');
      assert.equal(countPayments(payment), 1);
      assert.equal(hitPointsOf('a'), 48);
    });
  }
});

describe('оплата ячейкой настоящего листа', () => {
  /**
   * Маг с настоящим листом и ячейками.
   *
   * @param {object} system - поля листа сверх умолчания
   * @returns {object} порт заклинателя
   */
  function createMage(system) {
    const mage = withHp(createActor, 40, { id: 'mage', name: 'Маг' });

    mage.system = { ...mage.system, ...system };
    host.world.set('mage', mage);

    return modules.createSpellCasterPort('mage', (_spell, { title }) =>
      host.toasts.push(title),
    );
  }

  const WIZARD = {
    classes: [{ classKey: 'wizard', level: 1, hitDie: 6, casterType: 'full' }],
    spellSlotsUsed: [0, 0, 0, 0, 0, 0, 0, 0, 0],
  };

  /** Меняет лист мага, как это сделало бы другое окно */
  function changeSheet(system) {
    const mage = host.world.get('mage');

    host.world.set('mage', {
      ...mage,
      system: { ...mage.system, ...system },
    });
  }

  function assignTargets() {
    projectileStore.startTargeting();
    projectileStore.assignedTargets = new Map([['token_a', 3]]);
  }

  it('последняя ячейка ушла, пока летели кубики, — каста нет и он не бесплатный', async () => {
    assignTargets();
    modules.openSpellCastWindow(MISSILES, createMage(WIZARD));

    const { performRoll, ports } = await openedWindow();
    const rolling = performRoll();

    changeSheet({ spellSlotsUsed: [2, 0, 0, 0, 0, 0, 0, 0, 0] });
    await rolling;
    await settle();

    assert.equal(ports.isOpen.value, true);
    assert.equal(hitPointsOf('a'), 60);
    assert.equal(host.world.get('mage').system.spellSlotsUsed[0], 2);
    assert.equal(host.toasts.length, 1);

    // Ячейка вернулась (отдых) — продолжается с выпавшим
    changeSheet({ spellSlotsUsed: [1, 0, 0, 0, 0, 0, 0, 0, 0] });
    await performRoll();
    await settle();
    assert.equal(host.requests.length, 1);
    assert.equal(hitPointsOf('a'), 48);
    assert.equal(host.world.get('mage').system.spellSlotsUsed[0], 2);
  });

  it('колдун без галочки платит ячейкой договора, а не несуществующей обычной', async () => {
    assignTargets();

    modules.openSpellCastWindow(
      MISSILES,
      createMage({
        classes: [
          { classKey: 'warlock', level: 1, hitDie: 8, casterType: 'pact' },
        ],
        pactSlotsUsed: 0,
      }),
    );

    const { performRoll } = await openedWindow();

    await performRoll();
    await settle();

    const { system } = host.world.get('mage');

    assert.equal(system.pactSlotsUsed, 1);
    assert.equal(system.spellSlotsUsed?.[0] ?? 0, 0);
    assert.equal(hitPointsOf('a'), 48);
  });

  /** Каст с ценой сверх ячейки: две Кости Хитов */
  const COSTLY = {
    id: 'costly',
    name: 'Кровавый обет',
    level: 1,
    saveType: 'none',
    activeEffects: [
      createEffect('Обет', {
        effectTarget: 'self',
        pay: [{ kind: 'hitDice', amount: '2' }],
      }),
    ],
  };

  const VETERAN = {
    classes: [{ classKey: 'wizard', level: 5, hitDie: 6, casterType: 'full' }],
    spellSlotsUsed: [0, 0, 0, 0, 0, 0, 0, 0, 0],
  };

  const readHitDiceUsed = () =>
    host.world.get('mage').system.classes[0].hitDiceUsed ?? 0;

  it('цена сверх ячейки: закрытое окно ничего не стоит', async () => {
    modules.proceedWithSpellCast(COSTLY, createMage(VETERAN));

    const { props } = await openedWindow();

    assert.equal(readHitDiceUsed(), 0);
    props['onUpdate:open'](false);
    await settle();

    assert.equal(readHitDiceUsed(), 0);
    assert.deepEqual(host.messages, []);
  });

  it('цена сверх ячейки списывается один раз, вместе с ячейкой', async () => {
    modules.proceedWithSpellCast(COSTLY, createMage(VETERAN));

    const { performRoll } = await openedWindow();

    await performRoll();
    await settle();

    assert.equal(readHitDiceUsed(), 2);
    assert.equal(host.world.get('mage').system.spellSlotsUsed[0], 1);

    assert.equal(
      host.messages.filter(({ content }) => /цена/u.test(content)).length,
      1,
    );
  });

  it('костей Хитов к броску не осталось — отказ, ячейка цела', async () => {
    modules.proceedWithSpellCast(COSTLY, createMage(VETERAN));

    const { performRoll, ports } = await openedWindow();

    changeSheet({ classes: [{ ...VETERAN.classes[0], hitDiceUsed: 4 }] });
    await performRoll();
    await settle();

    assert.equal(ports.isOpen.value, true);
    assert.equal(readHitDiceUsed(), 4);
    assert.equal(host.world.get('mage').system.spellSlotsUsed[0], 0);
    assert.match(host.toasts[0], /Цена не по карману/u);
  });

  /** Урон — сумма двух потраченных Костей Хитов: цена лежит в пустом эффекте */
  const BLOOD_BOLT = {
    id: 'blood-bolt',
    name: 'Кровавая стрела',
    level: 1,
    saveType: 'none',
    deliveryType: 'ranged',
    autoHit: true,
    damageParts: [{ formula: '@paid.hitDiceRoll + 1к8', type: 'necrotic' }],
    activeEffects: [
      createEffect('Цена', { pay: [{ kind: 'hitDice', amount: '2' }] }),
    ],
  };

  /** Кости цены — 2к6 — выпадают двойками, остальное — четвёрками */
  const rollPrice = (formula) => (formula === '2к6' ? 2 : 4);

  /** Бросает ли окно части урона: формулы и типы */
  const listWindowFormulas = ({ damageParts, formula }) =>
    damageParts?.map((part) => part.formula) ?? [formula];

  describe('сумма костей цены в формулах', () => {
    beforeEach(() => {
      host.roll = rollPrice;
      targetStore.targetTokenId = 'token_a';
      targetStore.targetActorId = 'a';
      targetStore.getTargetActor = () => host.world.get('a') ?? null;
    });

    afterEach(() => {
      targetStore.targetTokenId = null;
      targetStore.targetActorId = null;
      targetStore.getTargetActor = () => null;
    });

    /** Открывает окно каста, как это делает нажатие на листе */
    function openCast(spell, port) {
      modules.proceedWithSpellCast(spell, port);

      return openedWindow();
    }

    /** Кто сколько раз просил кости цены */
    const countPriceRolls = () =>
      host.requests.filter((formulas) => formulas.includes('2к6')).length;

    it('окно закрыто: кости не брошены, ничего не потрачено; формула — подписью', async () => {
      const { props } = await openCast(BLOOD_BOLT, createMage(VETERAN));
      const [formula] = listWindowFormulas(props);

      assert.match(
        engine.labelPendingPaid(formula, props.priceDice.label),
        /^сумма 2к6 \(Кости Хитов\) \+ 1к8$/u,
      );

      assert.doesNotMatch(formula, /@paid/u);
      props['onUpdate:open'](false);
      await settle();

      assert.deepEqual(host.requests, []);
      assert.equal(readHitDiceUsed(), 0);
      assert.deepEqual(host.messages, []);
    });

    it('применил: кости цены — первыми, урон равен сумме, списано один раз', async () => {
      const { performRoll } = await openCast(BLOOD_BOLT, createMage(VETERAN));

      await Promise.all([performRoll(), performRoll()]);
      await settle();

      // Две двойки, единица к8 здесь выпадает четвёркой
      assert.deepEqual(host.requests, [['2к6'], ['4 + 1к8']]);
      assert.equal(readHitDiceUsed(), 2);
      assert.equal(host.world.get('mage').system.spellSlotsUsed[0], 1);
      assert.equal(hitPointsOf('a'), 56);

      const [price] = host.messages.filter(({ content }) =>
        /цена/u.test(content),
      );

      assert.match(price.content, /2 \+ 2 = 4/u);
      assert.equal(price.options.serverRollIds.length, 1);
    });

    it('урон — ровно сумма костей цены: полная запись заклинания', async () => {
      const { performRoll } = await openCast(
        {
          ...BLOOD_BOLT,
          school: 'necromancy',
          castingTimeValue: 1,
          castingTimeUnit: 'action',
          components: { verbal: true, somatic: true, material: false },
          range: 60,
          rangeUnit: 'ft',
          durationValue: 0,
          durationUnit: 'instantaneous',
          concentration: false,
          ritual: false,
          targetType: 'creature',
          description: '',
          prepared: true,
          damageParts: [{ formula: '@paid.hitDiceRoll', type: 'necrotic' }],
        },
        createMage(VETERAN),
      );

      host.roll = (formula) => (formula === '2к6' ? 5 : Number(formula));
      await performRoll();
      await settle();

      assert.deepEqual(host.requests, [['2к6'], ['10']]);
      assert.equal(hitPointsOf('a'), 50);
      assert.equal(readHitDiceUsed(), 2);
    });

    it('отказ после костей цены → закрыл → открыл: те же кости', async () => {
      const port = createMage(VETERAN);
      const first = await openCast(BLOOD_BOLT, port);

      host.refuse = (formulas) => !formulas.includes('2к6');
      await first.performRoll();
      assert.equal(first.ports.isOpen.value, true);
      assert.equal(readHitDiceUsed(), 0);

      first.props['onUpdate:open'](false);
      host.refuse = () => false;
      host.roll = (formula) => (formula === '2к6' ? 6 : 4);

      const second = await openCast(BLOOD_BOLT, port);

      await second.performRoll();
      await settle();

      assert.equal(countPriceRolls(), 1, 'кости цены не переброшены');
      assert.deepEqual(host.requests.at(-1), ['4 + 1к8']);
      assert.equal(readHitDiceUsed(), 2);

      // Оплачено — следующий каст бросает новые
      const third = await openCast(BLOOD_BOLT, port);

      await third.performRoll();
      await settle();
      assert.equal(countPriceRolls(), 2);
      assert.deepEqual(host.requests.at(-1), ['12 + 1к8']);
    });

    it('пауза застала кости в полёте — выпавшее ждёт, списания нет', async () => {
      const { performRoll } = await openCast(BLOOD_BOLT, createMage(VETERAN));
      const rolling = performRoll();

      host.isFree = false;
      await rolling;
      assert.equal(readHitDiceUsed(), 0);

      host.isFree = true;
      await performRoll();
      await settle();
      assert.equal(countPriceRolls(), 1);
      assert.equal(readHitDiceUsed(), 2);
    });

    it('набор костей сменился — отказ с причиной, ничего не списано', async () => {
      const { performRoll, ports } = await openCast(
        BLOOD_BOLT,
        createMage(VETERAN),
      );

      const rolling = performRoll();

      changeSheet({ classes: [{ ...VETERAN.classes[0], hitDie: 8 }] });
      await rolling;
      await settle();

      assert.equal(ports.isOpen.value, true);
      assert.equal(readHitDiceUsed(), 0);
      assert.equal(host.world.get('mage').system.spellSlotsUsed[0], 0);
      assert.match(host.toasts.at(-1), /Цена не по карману/u);
    });

    it('скрытый каст: строка о цене — только мастеру', async () => {
      const { performRoll, ports } = await openCast(
        BLOOD_BOLT,
        createMage(VETERAN),
      );

      ports.rollType.value = 'gm';
      await performRoll();
      await settle();

      const price = host.messages.find(({ content }) => /цена/u.test(content));

      assert.equal(price.options.gmOnly, true);
    });

    it('залп: сумма цены — в уроне каждого снаряда', async () => {
      projectileStore.startTargeting();

      projectileStore.assignedTargets = new Map([
        ['token_a', 2],
        ['token_b', 1],
      ]);

      const { performRoll } = await openCast(
        {
          ...MISSILES,
          damageParts: [{ formula: '1к4 + @paid.hitDiceRoll', type: 'force' }],
          activeEffects: BLOOD_BOLT.activeEffects,
        },
        createMage(VETERAN),
      );

      await performRoll();
      await settle();

      assert.deepEqual(host.requests, [
        ['2к6'],
        ['1к4 + 4', '1к4 + 4', '1к4 + 4'],
      ]);

      assert.equal(readHitDiceUsed(), 2);
    });

    it('эффект: сумма — в изменении и в сроке, который бросают следом', async () => {
      const [effect] = COSTLY.activeEffects;

      const { performRoll } = await openCast(
        {
          ...COSTLY,
          activeEffects: [
            {
              ...effect,
              duration: { type: 'rounds' },
              durationFormula: '1к4 + @paid.hitDiceRoll',
              changes: [
                {
                  key: 'armorClass',
                  mode: 'add',
                  value: '@paid.hitDiceRoll',
                  priority: 20,
                },
              ],
            },
          ],
        },
        createMage(VETERAN),
      );

      await performRoll();
      await settle();

      assert.equal(countPriceRolls(), 1);
      assert.equal(host.requests.at(-1)[0].replaceAll(' ', ''), '1к4+4');

      const [landed] = host.world.get('mage').activeEffects;

      assert.equal(landed.changes[0].value, '4');
      assert.equal(landed.paid.hitDiceRoll, 4);
    });

    it('несколько выбранных целей: у каждой — число, а не токен, и цены нет', async () => {
      const gift = {
        id: 'gift',
        name: 'Дар крови',
        level: 1,
        prepared: true,
        saveType: 'none',
        targetCount: 2,
        activeEffects: [
          createEffect('Дар', {
            effectTarget: 'target',
            variant: { group: 'Дар', label: 'Стойкость', pick: 'choose' },
            pay: [{ kind: 'hitDice', amount: '2' }],
            changes: [
              {
                key: 'armorClass',
                mode: 'add',
                value: '@paid.hitDiceRoll',
                priority: 20,
              },
              {
                key: 'speed.walk',
                mode: 'add',
                value: '5 * @paid.hitDice',
                priority: 20,
              },
            ],
          }),
          createEffect('Другой дар', {
            effectTarget: 'target',
            variant: { group: 'Дар', label: 'Сила', pick: 'choose' },
          }),
        ],
      };

      const port = createMage(VETERAN);

      host.world.set('mage', { ...host.world.get('mage'), spells: [gift] });
      modules.startSpellCast(gift, port);
      host.windows.at(-1).props.onConfirm({ Дар: 'Стойкость' });

      projectileStore.assignedTargets = new Map([
        ['token_a', 1],
        ['token_b', 1],
      ]);

      host.windows.at(-1).props.onConfirm(1);

      const { performRoll } = await openedWindow();

      await performRoll();
      await settle();

      for (const id of ['a', 'b']) {
        const [landed, ...others] = host.world.get(id).activeEffects;

        assert.equal(landed.name, 'Дар');
        assert.deepEqual(others, [], 'лёг только выбранный вариант');

        assert.deepEqual(
          landed.changes.map(({ value }) => value),
          ['4', '5 * 2'],
        );

        assert.equal(landed.pay, undefined);
        assert.equal(landed.paid.hitDiceRoll, 4);
      }

      assert.equal(readHitDiceUsed(), 2);
    });

    it('второй каст нажат, пока летят кости первого: одним броском платит один', async () => {
      const port = createMage(VETERAN);

      let release;

      const answerRolls = diceRollerStore.requestRolls;

      const gate = new Promise((resolve) => {
        release = resolve;
      });

      diceRollerStore.requestRolls = async (formulas) => {
        await gate;

        return answerRolls(formulas);
      };

      try {
        const first = await openCast(BLOOD_BOLT, port);
        const firstRoll = first.performRoll();

        first.ports.props.open = false;
        first.props['onUpdate:open'](false);

        const second = await openCast(BLOOD_BOLT, port);
        const secondRoll = second.performRoll();

        release();
        await Promise.all([firstRoll, secondRoll]);
        await settle();

        assert.equal(countPriceRolls(), 1);
        assert.equal(readHitDiceUsed(), 2, 'заплатил один каст');
        assert.equal(host.world.get('mage').system.spellSlotsUsed[0], 1);
        assert.equal(second.ports.isOpen.value, true);
        assert.match(host.toasts.at(-1), /Цена не по карману/u);

        // То же окно бросает новые кости, и урон считается от них
        host.roll = (formula) => (formula === '2к6' ? 6 : 4);
        await second.performRoll();
        await settle();

        assert.equal(countPriceRolls(), 2);
        assert.deepEqual(host.requests.at(-1), ['12 + 1к8']);
        assert.equal(readHitDiceUsed(), 4);
        assert.equal(second.ports.isOpen.value, false);

        const marks = host.messages
          .filter(({ content }) => /цена/u.test(content))
          .map(({ options }) => options.serverRollIds[0]);

        assert.equal(new Set(marks).size, 2, 'у каждой цены свой бросок');
      } finally {
        diceRollerStore.requestRolls = answerRolls;
      }
    });

    it('применение умения: строка цены видна тем, кому была при нажатии', async () => {
      createMage(VETERAN);

      const [effect] = COSTLY.activeEffects;

      chatStore.isGmOnlyRoll = true;

      modules.applyEffectSource(
        {
          ...COSTLY,
          level: 0,
          activeEffects: [
            {
              ...effect,
              changes: [
                {
                  key: 'armorClass',
                  mode: 'add',
                  value: '@paid.hitDiceRoll',
                  priority: 20,
                },
              ],
            },
          ],
        },
        host.world.get('mage'),
        10,
        () => {},
      );

      chatStore.isGmOnlyRoll = false;
      await settle();

      const price = host.messages.find(({ content }) => /цена/u.test(content));

      assert.equal(price.options.gmOnly, true);
      assert.equal(chatStore.isGmOnlyRoll, false);
    });

    it('каст без окна: кости → списание → применение; отказ человека ничего не тратит', async () => {
      const [effect] = COSTLY.activeEffects;

      const cantrip = {
        ...COSTLY,
        level: 0,
        activeEffects: [
          {
            ...effect,
            changes: [
              {
                key: 'armorClass',
                mode: 'add',
                value: '@paid.hitDiceRoll',
                priority: 20,
              },
            ],
          },
        ],
      };

      const port = createMage(VETERAN);

      host.refuse = () => true;
      modules.proceedWithSpellCast(cantrip, port);
      await settle();
      assert.equal(readHitDiceUsed(), 0);
      host.prompts[0].actions.at(-1).onClick();
      await settle();
      assert.equal(readHitDiceUsed(), 0);
      assert.deepEqual(host.world.get('mage').activeEffects ?? [], []);

      host.refuse = () => false;
      modules.proceedWithSpellCast(cantrip, port);
      await settle();
      assert.equal(readHitDiceUsed(), 2);

      assert.equal(
        host.world.get('mage').activeEffects[0].changes[0].value,
        '4',
      );
    });
  });
});

describe('цели залпа', () => {
  for (const [caster, openCast] of Object.entries(CASTERS)) {
    it(`${caster}: целей нет — отказ до броска, ячейка цела`, async () => {
      projectileStore.startTargeting();
      openCast(MISSILES);

      const { performRoll, ports } = await openedWindow();

      await performRoll();

      assert.equal(ports.isOpen.value, true);
      assert.deepEqual(host.requests, []);
      assert.deepEqual(host.spent, []);
      assert.deepEqual(host.toasts, ['Волшебная стрела']);
    });

    it(`${caster}: цель исчезла, пока летели кубики, — урона ей в чате нет`, async () => {
      projectileStore.startTargeting();

      projectileStore.assignedTargets = new Map([
        ['token_a', 2],
        ['token_b', 1],
      ]);

      openCast(MISSILES);

      const { performRoll } = await openedWindow();
      const rolling = performRoll();

      host.world.delete('a');
      await rolling;
      await settle();

      const summary = host.messages.at(-1).content;

      // Скрытое имя существа в общем тексте не называется
      assert.equal(summary.match(/→/gu).length, 1, 'строка одна — уцелевшей');
      assert.match(summary, /: -4 HP\n.*Снаряд 3/u);
      assert.equal(hitPointsOf('b'), 56);
    });
  }
});

describe('кости наложения на заклинателе', () => {
  /** Заклинание «на себя», чей срок бросают кубиком */
  const WARD = {
    id: 'ward',
    name: 'Оберег',
    level: 1,
    saveType: 'none',
    activeEffects: [
      createEffect('Оберег', {
        effectTarget: 'self',
        duration: { type: 'rounds' },
        durationFormula: '1к4',
      }),
    ],
  };

  it('каст с окном: отказ не тратит ячейку, повтор тратит одну', async () => {
    CASTERS.персонаж(WARD);

    const { performRoll, ports } = await openedWindow();

    host.refuse = () => true;
    await performRoll();
    assert.equal(ports.isOpen.value, true);
    assert.deepEqual(host.spent, []);

    host.refuse = () => false;
    await performRoll();
    await settle();

    assert.equal(countPayments('slot'), 1);

    assert.equal(
      host.world.get('mage').activeEffects[0].duration.value,
      4,
      'срок — выпавший',
    );
  });

  it('каст без окна: сначала кости, потом трата; отказ человека ничего не стоит', async () => {
    host.refuse = () => true;
    CASTERS.существо(WARD);
    await settle();

    assert.deepEqual(host.spent, []);
    assert.equal(host.prompts.length, 1);

    host.prompts[0].actions.at(-1).onClick();
    await settle();
    assert.deepEqual(host.spent, []);
    assert.deepEqual(host.writes, []);

    host.refuse = () => false;
    CASTERS.существо(WARD);
    await settle();

    assert.deepEqual(host.spent, ['use']);
    assert.equal(host.world.get('mage').activeEffects.length, 1);
  });

  it('пока ждали кубиков, игру поставили на паузу — применения нет и заряд цел', async () => {
    const user = withHp(createActor, 40, { id: 'mage', name: 'Маг' });

    host.world.set('mage', user);

    modules.applyEffectSource(WARD, user, 10, () => host.spent.push('charge'));
    host.isFree = false;
    await settle();

    assert.deepEqual(host.spent, []);
    assert.deepEqual(host.writes, []);
    assert.deepEqual(host.toasts, ['Игра на паузе']);
  });

  it('пока ждали кубиков, ход заняли — применения нет и заряд цел', async () => {
    const user = withHp(createActor, 40, { id: 'mage', name: 'Маг' });

    host.world.set('mage', user);

    modules.applyEffectSource(WARD, user, 10, () => host.spent.push('charge'), {
      cost: 'bonus',
    });

    host.world.set('mage', {
      ...user,
      activeEffects: [
        createEffect('Оцепенение', {
          flags: [engine.ACTION_RESTRICTION_FLAGS.noBonusAction],
        }),
      ],
    });

    await settle();
    assert.deepEqual(host.spent, []);
    assert.equal(host.toasts.length, 1);
  });

  it('применение умения: заряд тратится после костей', async () => {
    const user = withHp(createActor, 40, { id: 'mage', name: 'Маг' });

    host.world.set('mage', user);
    host.refuse = () => true;

    modules.applyEffectSource(WARD, user, 10, () => host.spent.push('charge'));
    await settle();
    assert.deepEqual(host.spent, []);

    host.refuse = () => false;
    host.prompts[0].actions[0].onClick();
    await settle();

    assert.deepEqual(host.spent, ['charge']);
    assert.equal(host.world.get('mage').activeEffects.length, 1);
  });
});
