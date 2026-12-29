import assert from 'node:assert/strict';

import { beforeEach, describe, it } from 'vitest';

import { loadClientModules } from './helpers/clientModules.mjs';
import {
  createActor,
  createCreature,
  createEffect,
  engine,
  withHp,
} from './scenarios/_fixtures.mjs';

/**
 * Разбор целей с кубиками сервера: сначала бросается всё, потом применяется
 * одним шагом; отказ по одной цели не срывает остальные; скрытый мастером каст
 * не показывает игрокам ничего.
 */

/** Приложение глазами системы */
const host = {
  world: new Map(),
  requests: [],
  messages: [],
  writes: [],
  toasts: [],
  modals: [],
  prompts: [],
  scene: null,
  selectedId: null,
  assigned: new Map(),
  refuse: () => false,
  roll: () => 10,
};

const chatStore = {
  isPrivateRoll: false,
  isGmOnlyRoll: false,
  messages: [],
  getSocket: () => ({}),
  sendMessage: (content, type, rollData, _card, options) => {
    host.messages.push({
      content,
      type,
      label: rollData?.label,
      speakerEntityId: options?.speakerEntityId,
      hidden:
        options?.gmOnly === true
        || (type === 'roll'
          && (chatStore.isGmOnlyRoll || chatStore.isPrivateRoll)),
      serverRollIds: rollData?.serverRollIds ?? options?.serverRollIds ?? [],
    });

    return `message-${host.messages.length}`;
  },
};

let rollCount = 0;

const diceRollerStore = {
  enable3dDice: false,
  isDiceBoxReady: false,
  animateRoll: () => {},
  checkFormula: () => {},
  parseAndRoll: () => assert.fail('бросок мимо сервера'),
  requestRolls: async (formulas, label) => {
    host.requests.push({ formulas, label });

    // Ответ сервера приходит не сразу
    await Promise.resolve();

    if (host.refuse(formulas, label)) {
      return { ok: false, reason: 'Слишком часто' };
    }

    return {
      ok: true,
      rolls: formulas.map((formula) => {
        rollCount += 1;

        const value = host.roll(formula);

        return {
          formula,
          total: value,
          details: '',
          dice: [{ sides: 20, values: [value], dropped: [] }],
          serverRollIds: [`roll-${rollCount}`],
        };
      }),
    };
  },
};

const targetStore = {
  get targetTokenId() {
    return host.selectedId && `token_${host.selectedId}`;
  },
  get targetActorId() {
    return host.selectedId;
  },
  get targetName() {
    return host.selectedId;
  },
  getTargetActor: () => host.world.get(host.selectedId) ?? null,
};

const modules = await loadClientModules(
  `
    export { useSpellResolution } from './src/client/composables/useSpellResolution.ts';
    export { planProjectileVolley, rollProjectileVolley } from './src/client/composables/projectileVolley.ts';
    export { rollOnServer } from './src/client/composables/serverRolls.ts';
    export { useSpellSavingThrows } from './src/client/composables/useSpellSavingThrows.ts';
    export { sendGmRollRequest } from './src/client/composables/gmRollRequest.ts';
    export { answerActionRechargeInTurn } from './src/client/composables/actionRechargeRoll.ts';
    export { useEntityActiveEffects } from './src/client/composables/useEntityActiveEffects.ts';
    export { applySpellTargetEffects } from './src/client/composables/spellEffectTargeting.ts';
    export { completeWithApplyTimeRolls } from './src/client/composables/applyTimeRolls.ts';
    export { runWithDamageTypeChoices } from './src/client/composables/damageTypeChoice.ts';
    export { collectActiveEffects } from './src/engine/effectPipeline.ts';
    export { systemRegistry } from '@vtt/shared';
  `,
  {
    '@/stores/chatStore': { useChatStore: () => chatStore },
    '@/stores/diceRollerStore': { useDiceRollerStore: () => diceRollerStore },
    '@/stores/targetStore': { useTargetStore: () => targetStore },
    '@/stores/worldStore': {
      useWorldStore: () => ({
        isGM: true,
        canPerformActions: true,
        currentUser: { id: 'gm', username: 'Мастер' },
        currentWorld: { id: 'world', users: [{ id: 'gm', role: 'admin' }] },
        currentScene: host.scene,
        connectionState: { loggedAsUserId: 'gm' },
        currentUserRestrictions: {},
      }),
    },
    '@/stores/projectileStore': {
      useProjectileStore: () => ({
        isActive: true,
        assignedTargets: host.assigned,
        assignedProjectilesCount: [...host.assigned.values()].reduce(
          (sum, count) => sum + count,
          0,
        ),
        stopTargeting: () => {},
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
        openModal: (_name, props) => {
          host.modals.push(props);

          return 'modal';
        },
        closeModal: () => {},
        getModal: () => undefined,
      }),
    },
    '@/core/entityUtils': {
      emitEntityCombatState: (_socket, entity) => {
        host.writes.push({ id: entity.id, requests: host.requests.length });
        host.world.set(entity.id, entity);
      },
      collectWorldEntities: () => [...host.world.values()],
      findEntityInWorld: (_world, id) => host.world.get(id),
    },
    '@vueuse/core': { promiseTimeout: () => Promise.resolve() },
    'stores/systemToastStore': {
      useSystemToastStore: () => ({ add: (toast) => host.toasts.push(toast) }),
    },
    'stores/systemDataStore': {
      useSystemDataStore: () => ({ damageTypes: [] }),
    },
  },
);

modules.systemRegistry.register({
  id: 'spell-resolution-test',
  collectActiveEffects: modules.collectActiveEffects,
});

modules.systemRegistry.setActiveSessionSystem('spell-resolution-test');

/** Даёт отработать промисам действия */
function settle() {
  return new Promise((resolve) => {
    setTimeout(resolve, 5);
  });
}

/** Существо мастера с авто-спасбросками */
function creature(id, overrides = {}) {
  return withHp(createCreature, 40, {
    id,
    name: id,
    autoSaves: true,
    ...overrides,
  });
}

/** Залп: по две стрелы в двоих */
const MISSILES = {
  id: 'missiles',
  name: 'Волшебная стрела',
  level: 1,
  saveType: 'none',
  damageParts: [{ formula: '1к4+1@dmg.force' }],
  activeEffects: [],
};

const SCENE = {
  tokens: [
    { id: 'token_a', actorId: 'a' },
    { id: 'token_b', actorId: 'b' },
  ],
};

/** Контекст каста мастера */
function castOf(spell, overrides = {}) {
  return {
    spell,
    damageTotal: 0,
    spellSaveDC: 15,
    actors: [...host.world.values()],
    socket: {},
    casterId: 'mage',
    ...overrides,
  };
}

/**
 * Залп целиком, как его ведёт окно каста: план, кубики, применение.
 *
 * @param {object} context - контекст каста
 * @param {object} options - что известно до броска
 * @param {string} options.resolvedDamageFormula - урон одного снаряда
 * @param {object} options.scene - сцена с фишками целей
 * @param {object} options.projectileAttack - бросок атаки серии; нет —
 *   снаряды попадают сами
 */
async function castVolley(
  context,
  { resolvedDamageFormula, scene, projectileAttack },
) {
  host.scene = scene;

  const plan = modules.planProjectileVolley({
    spell: context.spell,
    casterId: context.casterId,
    damageFormula: resolvedDamageFormula,
    bonusDamageParts: [],
    attack: projectileAttack,
  });

  const volley = await modules.rollProjectileVolley(plan, (formula) =>
    modules.rollOnServer(formula, context.spell.name),
  );

  await modules
    .useSpellResolution()
    .resolveSpellDamage(context, { volley, scene });
}

/** Нажимает кнопку плашки «кубики не брошены» */
function answerRepeatPrompt(label) {
  assert.equal(host.prompts.length, 1, 'плашка одна на все ждущие броски');
  host.prompts[0].actions.find((action) => action.label === label).onClick();
}

beforeEach(() => {
  Object.assign(host, {
    world: new Map(
      [
        withHp(createActor, 40, { id: 'mage', name: 'Маг' }),
        creature('a'),
        creature('b'),
      ].map((entity) => [entity.id, entity]),
    ),
    requests: [],
    messages: [],
    writes: [],
    toasts: [],
    modals: [],
    prompts: [],
    scene: null,
    selectedId: null,
    assigned: new Map(),
    refuse: () => false,
    roll: () => 10,
  });

  chatStore.isGmOnlyRoll = false;
  chatStore.isPrivateRoll = false;
});

it('карточку спасброска подписывает бросающий', async () => {
  await modules
    .useSpellSavingThrows()
    .resolveSavingThrowsForTargets([
      { entity: host.world.get('a'), ability: 'dexterity', dc: 12 },
    ]);

  const [card] = host.messages;

  assert.equal(card.speakerEntityId, 'a');
  assert.match(card.label, /^Спасбросок Ловкости — /u);
});

describe('сначала все кубики, потом применение', () => {
  it('автопопадающие снаряды: урон всех целей — одной просьбой и до первой записи', async () => {
    host.assigned = new Map([
      ['token_a', 2],
      ['token_b', 2],
    ]);

    host.roll = () => 4;

    await castVolley(castOf(MISSILES), {
      resolvedDamageFormula: '1к4+1',
      scene: SCENE,
    });

    assert.deepEqual(
      host.requests.map(({ formulas }) => formulas),
      [['1к4+1', '1к4+1', '1к4+1', '1к4+1']],
    );

    assert.deepEqual(host.writes, [
      { id: 'a', requests: 1 },
      { id: 'b', requests: 1 },
    ]);

    assert.equal(engine.resolveEntityCurrentHp(host.world.get('a')), 32);

    const [summary] = host.messages;

    assert.equal(summary.serverRollIds.length, 4, 'карточка несёт все отметки');
  });

  it('серия атак: спасброски и урон эффектов по всем целям — до первой записи', async () => {
    host.assigned = new Map([
      ['token_a', 1],
      ['token_b', 1],
    ]);

    host.roll = (formula) => (formula.includes('20') ? 18 : 3);

    const ray = {
      ...MISSILES,
      name: 'Луч',
      activeEffects: [
        createEffect('Ожог', {
          effectTarget: 'target',
          applySave: { ability: 'constitution', dc: 30, onSuccess: 'negate' },
          damageParts: [{ formula: '1к6@dmg.fire' }],
        }),
      ],
    };

    await castVolley(castOf(ray), {
      resolvedDamageFormula: '1к10',
      scene: SCENE,
      projectileAttack: {
        attackModifier: 5,
        rollMode: 'normal',
        attackType: 'ranged',
        bonusDiceFormulasByTarget: new Map(),
      },
    });

    // Попадания, урон, спасброски эффекта, урон эффекта — по просьбе на шаг
    assert.deepEqual(
      host.requests.map(({ formulas }) => formulas.length),
      [2, 2, 2, 2],
    );

    assert.deepEqual(
      host.writes.map(({ requests }) => requests),
      [4, 4],
    );

    assert.equal(engine.resolveEntityCurrentHp(host.world.get('b')), 34);
  });

  /** Стрела, чьё попадание ещё и жжёт */
  const BURNING = {
    ...MISSILES,
    activeEffects: [
      createEffect('Ожог', {
        effectTarget: 'target',
        damageParts: [{ formula: '1к6@dmg.fire' }],
      }),
    ],
  };

  /** Залп одной стрелой, чей ожог бросается уже после оплаты */
  function castBurning() {
    host.assigned = new Map([['token_a', 1]]);

    return castVolley(castOf(BURNING), {
      resolvedDamageFormula: '1к4+1',
      scene: SCENE,
    });
  }

  it('сервер отказал уроном эффекта — повтор сам, урон не потерян', async () => {
    let refusals = 0;

    host.refuse = (formulas) => {
      const isBurn = formulas[0] === '1к6';

      refusals += isBurn ? 1 : 0;

      return isBurn && refusals === 1;
    };

    await castBurning();

    assert.equal(engine.resolveEntityCurrentHp(host.world.get('a')), 20);
    assert.ok(host.toasts.some(({ title }) => title === 'Повторяем бросок'));
    assert.deepEqual(host.prompts, []);
  });

  it('повторы кончились — действие ждёт, и щелчок продолжает его с того же места', async () => {
    host.refuse = (formulas) => formulas[0] === '1к6';

    const casting = castBurning();

    await settle();
    assert.deepEqual(host.writes, [], 'ничего не применено наполовину');

    host.refuse = () => false;
    answerRepeatPrompt('Бросить ещё раз');
    await casting;

    assert.deepEqual(host.prompts, []);
    assert.equal(engine.resolveEntityCurrentHp(host.world.get('a')), 20);

    assert.equal(
      host.requests.filter(({ formulas }) => formulas[0] === '1к4+1').length,
      1,
      'выпавший урон не перебрасывается',
    );
  });

  it('человек отказался повторять — пропадает только этот шаг', async () => {
    host.refuse = (formulas) => formulas[0] === '1к6';

    const casting = castBurning();

    await settle();
    answerRepeatPrompt('Отказаться');
    await casting;

    assert.deepEqual(host.prompts, []);
    assert.equal(engine.resolveEntityCurrentHp(host.world.get('a')), 30);
  });
});

describe('исход по каждой цели', () => {
  it('спасброски пачки — одна просьба; отказ одной цели остальных не срывает', async () => {
    const saves = modules.useSpellSavingThrows();

    // Второй авто-бросок сервер не принимает: формула у цели своя
    host.world.get('b').activeEffects = [
      createEffect('Проклятие', {
        changes: [
          { key: 'save.dexterity', mode: 'add', value: '-1d4', priority: 20 },
        ],
      }),
    ];

    const targets = ['a', 'b'].map((id) => ({
      entity: host.world.get(id),
      ability: 'dexterity',
      dc: 5,
    }));

    const together = await saves.resolveSavingThrowsForTargets(targets);

    assert.equal(host.requests.length, 1, 'подписи разные, просьба одна');
    assert.equal(together.get('a').passed, true);

    const checkFormula = diceRollerStore.checkFormula;

    diceRollerStore.checkFormula = (formula) => {
      if (formula.includes('1d4')) {
        throw new Error('Формула не разобрана');
      }
    };

    const originalError = console.error;

    console.error = () => {};

    try {
      const results = await saves.resolveSavingThrowsForTargets(targets);

      assert.equal(results.get('a').passed, true);
      assert.equal(results.get('b'), null);

      assert.ok(
        host.messages.some(({ content }) =>
          /эффект не применён/u.test(content),
        ),
        'чат говорит почему',
      );
    } finally {
      diceRollerStore.checkFormula = checkFormula;
      console.error = originalError;
    }
  });

  it('запрос мастера: существа бросают одной просьбой, отказ — «не бросили», итог есть', async () => {
    await modules.sendGmRollRequest({
      entityIds: ['a', 'b'],
      kind: 'ability',
      ability: 'strength',
      skill: 'athletics',
      dc: 10,
    });

    assert.equal(host.requests.length, 1);
    assert.equal(host.toasts.length, 1);

    host.toasts.length = 0;
    host.refuse = () => true;

    await modules.sendGmRollRequest({
      entityIds: ['a', 'b'],
      kind: 'ability',
      ability: 'strength',
      skill: 'athletics',
      dc: 10,
    });

    assert.match(host.toasts.at(-1).description, /a, b/u);
  });

  it('перезарядка: сервер не бросил — инициатор получает отказ, а не тишину', async () => {
    const replies = [];

    host.refuse = () => true;

    modules.answerActionRechargeInTurn(
      host.world.get('a'),
      { actionName: 'Дыхание', recharge: '5-6' },
      {
        answer: () => replies.push('answer'),
        decline: () => replies.push('decline'),
        onCancelled: () => {},
      },
    );

    await settle();
    assert.deepEqual(replies, ['decline']);
  });
});

describe('скрытый мастером каст', () => {
  /** Заклинание со спасброском */
  const BLAST = { ...MISSILES, name: 'Взрыв', saveType: 'dexterity' };

  it('спасброски и сводка скрыты, хотя переключатели чата уже вернулись', async () => {
    host.selectedId = 'a';
    chatStore.isGmOnlyRoll = true;

    const resolving = modules
      .useSpellResolution()
      .resolveSpellDamage(castOf(BLAST, { damageTotal: 12 }), {
        hasProjectiles: false,
        resolvedDamageFormula: '',
        scene: null,
      });

    // Окно вернуло переключатели, пока сервер бросает
    chatStore.isGmOnlyRoll = false;
    host.selectedId = 'b';

    await resolving;

    assert.ok(host.messages.length >= 2, 'спасбросок и сводка');
    assert.ok(host.messages.every(({ hidden }) => hidden));

    assert.deepEqual(
      host.writes.map(({ id }) => id),
      ['a'],
      'цель — по которой кастовали',
    );
  });

  it('видимость контекста доходит до бросков серии снарядов', async () => {
    host.assigned = new Map([['token_a', 2]]);

    await castVolley(
      castOf(MISSILES, {
        visibility: { isGmOnlyRoll: false, isPrivateRoll: true },
      }),
      {
        resolvedDamageFormula: '1к10',
        scene: SCENE,
        projectileAttack: {
          attackModifier: 5,
          rollMode: 'normal',
          attackType: 'ranged',
          bonusDiceFormulasByTarget: new Map(),
        },
      },
    );

    assert.equal(host.messages.length, 3, 'два броска атаки и сводка');
    assert.ok(host.messages.every(({ hidden }) => hidden));
    assert.equal(chatStore.isPrivateRoll, false);
  });

  it('многочастный урон: итог, спасбросок и окно спасброска цели скрыты', async () => {
    host.selectedId = 'a';
    host.world.get('a').autoSaves = false;

    const visibility = { isGmOnlyRoll: true, isPrivateRoll: false };

    const resolving = modules.useSpellResolution().resolveSpellDamageWithParts(
      castOf(BLAST, { visibility }),
      [
        {
          amount: 8,
          formula: '2к6',
          values: [4, 4],
          type: 'fire',
          isHealing: false,
          target: 'selected',
          requiresDamage: false,
        },
      ],
      { scene: null },
    );

    await settle();

    const [saveWindow] = host.modals;

    assert.equal(saveWindow.initialRollVisibility, 'gm');
    saveWindow.onCheckRoll({ total: 3, natural: 2, modifier: 1 });
    await resolving;

    assert.ok(host.messages.length > 0);
    assert.ok(host.messages.every(({ hidden }) => hidden));
  });

  it('открытый бросок остаётся открытым', async () => {
    host.selectedId = 'a';

    await modules
      .useSpellResolution()
      .resolveSpellDamage(castOf(BLAST, { damageTotal: 12 }), {
        hasProjectiles: false,
        resolvedDamageFormula: '',
        scene: null,
      });

    assert.ok(host.messages.length > 0);
    assert.ok(host.messages.every(({ hidden }) => !hidden));
  });
});

describe('случай решает сервер, а не браузер', () => {
  /** «Замешательство»: срок к4 раунда и сохранённый бросок в уроне хода */
  const CONFUSION = createEffect('Замешательство', {
    effectTarget: 'target',
    duration: { type: 'rounds' },
    durationFormula: '1к4',
    savedRoll: '2к6',
    changes: [
      { key: 'armor.class', mode: 'add', value: '@roll', priority: 20 },
    ],
  });

  const RANDOM_BURN = createEffect('Ожог', {
    effectTarget: 'target',
    damageParts: [{ formula: '1к6@dmg.random(fire,cold)' }],
  });

  /** Выпавшее по формуле */
  const rollBy = (values) => (formula) => values[formula] ?? 1;

  it('срок формулой и сохранённый бросок ложатся числами сервера, отметки — в карточке', async () => {
    host.selectedId = 'a';
    host.roll = rollBy({ '1к4': 3, '2к6': 7 });

    await modules
      .useSpellResolution()
      .resolveSpellDamageWithParts(
        castOf({ ...MISSILES, activeEffects: [CONFUSION] }),
        [],
        { scene: null },
      );

    const [landed] = host.world.get('a').activeEffects;

    assert.equal(landed.duration.value, 3);
    assert.equal(landed.duration.remaining, 3);
    assert.equal(landed.savedRollValue, 7);
    assert.equal(landed.changes[0].value, '7');

    assert.deepEqual(host.requests.flatMap(({ formulas }) => formulas).sort(), [
      '1к4',
      '2к6',
    ]);

    assert.equal(host.messages.at(-1).serverRollIds.length, 2);
  });

  it('случайный тип урона эффекта — кость сервера: защита цели считается по нему', async () => {
    const target = host.world.get('a');

    target.system.defenses = {
      ...target.system.defenses,
      immunities: ['cold'],
    };

    host.selectedId = 'a';
    host.roll = rollBy({ '1к2': 2, '1к6': 6 });

    await modules
      .useSpellResolution()
      .resolveSpellDamageWithParts(
        castOf({ ...MISSILES, activeEffects: [RANDOM_BURN] }),
        [],
        { scene: null },
      );

    assert.equal(
      engine.resolveEntityCurrentHp(host.world.get('a')),
      40,
      'выпал холод — иммунитет',
    );

    assert.deepEqual(host.requests[0].formulas, ['1к2', '1к6']);
    assert.equal(host.messages.at(-1).serverRollIds.length, 2);
  });

  it('прямое наложение без спасброска: у каждой цели свои кости, строка с отметками', async () => {
    host.selectedId = 'a';
    host.roll = rollBy({ '1к4': 2, '2к6': 9 });

    modules.applySpellTargetEffects(
      { ...MISSILES, activeEffects: [CONFUSION] },
      { casterId: 'mage', spellSaveDC: 13, targetId: 'b' },
    );

    await settle();

    assert.equal(host.world.get('b').activeEffects[0].duration.value, 2);
    assert.equal(host.world.get('a').activeEffects.length, 0);
    assert.equal(host.messages.at(-1).serverRollIds.length, 2);
  });

  it('эффект на заклинателе: кости — до доведения каста, строка с отметкой', async () => {
    host.roll = rollBy({ '1к4': 4 });

    const completed = [];

    const spell = {
      ...MISSILES,
      activeEffects: [
        createEffect('Щит', {
          effectTarget: 'self',
          duration: { type: 'rounds' },
          durationFormula: '1к4',
        }),
      ],
    };

    chatStore.isGmOnlyRoll = true;

    const completing = modules.completeWithApplyTimeRolls(
      spell,
      (rolledSpell) => {
        completed.push(rolledSpell.activeEffects[0].duration.value);

        return Promise.resolve();
      },
    );

    chatStore.isGmOnlyRoll = false;
    await completing;

    assert.deepEqual(completed, [4]);
    assert.match(host.messages[0].content, /^Щит: 1к4 = 4$/u);
    assert.equal(host.messages[0].hidden, true);
    assert.equal(host.messages[0].serverRollIds.length, 1);
  });

  it('правка эффекта владельцем: срок формулой бросает сервер', async () => {
    const stored = [];

    host.roll = rollBy({ '1к4': 3 });

    const { saveEffect } = modules.useEntityActiveEffects({
      effects: { value: [] },
      onChange: (effects) => stored.push(effects),
    });

    saveEffect(
      createEffect('Замедление', {
        duration: { type: 'rounds' },
        durationFormula: '1к4',
      }),
    );

    assert.deepEqual(stored, [], 'без кубиков не сохраняется');
    await settle();
    assert.equal(stored[0][0].duration.remaining, 3);

    saveEffect(createEffect('Метка'));
    assert.equal(stored.length, 2, 'без костей — сразу');
  });

  it('случайный тип без окна броска: строка чата несёт отметку, урон — выпавшим типом', async () => {
    const chosen = [];

    host.roll = rollBy({ '1к2': 1 });

    modules.runWithDamageTypeChoices(
      {
        name: 'Вспышка',
        damageParts: [{ formula: '3к8@dmg.random(acid,cold)' }],
      },
      (source) => chosen.push(source.damageParts[0].formula),
      { actorId: 'hero' },
    );

    await settle();

    assert.deepEqual(chosen, ['3к8@dmg.acid']);
    assert.match(host.messages[0].content, /случайно/u);
    assert.equal(host.messages[0].serverRollIds.length, 1);
  });
});
