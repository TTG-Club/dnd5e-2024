import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { beforeEach, it } from 'vitest';

import { hostSharedEntry } from './helpers/engineBundle.mjs';

const systemRoot = fileURLToPath(new URL('../', import.meta.url));

const require = createRequire(join(systemRoot, 'package.json'));
const { build } = require('esbuild');

const hostFixture = `
import { reactive } from 'vue';
export const fixture = reactive({
  rolls: [], formulas: [], messages: [], prompts: [], requests: [], entities: [],
  outcome: { status: 'noRecipient' }, ambient: [], modalCalls: [],
  currentUser: null, isGM: false, modalOpen: false,
});
export const worldStore = {
  connectionState: { loggedAsUserId: 'player' },
  get isGM() { return fixture.isGM; },
  get currentUser() { return fixture.currentUser; },
  get currentWorld() {
    return { actors: fixture.entities, creatures: [], users: [{ id: 'player', role: 'player' }] };
  },
};
export const diceStore = { parseAndRoll(formula) {
  fixture.formulas.push(formula);
  const result = fixture.rolls.shift();
  if (!result) throw new Error('Unexpected dice roll');
  return { ...result, formula };
} };
export const chatStore = {
  sendMessage: (...message) => fixture.messages.push(message),
  getSocket: () => null,
};
export const modalManager = { openModal(component, props) {
  fixture.prompts.push({ component, props }); return 'save-modal';
}, closeModal(modalId) { fixture.modalCalls.push(['close', modalId]); },
bringToFront(modalId) { fixture.modalCalls.push(['front', modalId]); },
getModal() { return fixture.modalOpen ? { props: { open: true } } : undefined; },
setModalMinimized(modalId, minimized) {
  fixture.modalCalls.push(['minimized', modalId, minimized]);
} };
export const requestService = { async request(options) {
  fixture.requests.push(options); return fixture.outcome;
}, async requestMany(options) {
  fixture.requests.push(...options); return options.map(() => fixture.outcome);
} };
`;

const bundle = await build({
  stdin: {
    contents: `
      export * from './src/client/composables/useSpellSavingThrows.ts';
      export { promptRequestedRoll } from './src/client/composables/requestedRollPrompt.ts';
      export { formatRequesterName } from './src/client/composables/gmApprovalRequest.ts';
      export { DND_GROUP_RESTS } from './src/client/composables/restWorldTime.ts';
      export { decrementActorEffectDurations } from './src/engine/turnEffects.ts';
      export { processTurnEffects, resolveEntryEffect } from './src/engine/effectTriggerRunner.ts';
      export { DEFAULT_ACTOR, DEFAULT_CREATURE } from './src/engine/consts.ts';
      export { SAVING_THROW_REQUEST_KIND } from './src/engine/savingThrowRequest.ts';
      export { collectActiveEffects } from './src/engine/effectPipeline.ts';
      export { systemRegistry } from '@vtt/shared';
      export * from 'test:host';
    `,
    resolveDir: systemRoot,
    sourcefile: 'saving-throw-test-entry.ts',
    loader: 'ts',
  },
  alias: {
    '@vtt/shared/system/dnd.js': join(systemRoot, 'src/engine/index.ts'),
    '@vtt/shared': hostSharedEntry,
  },
  plugins: [
    {
      name: 'saving-throw-host-fixture',
      setup(builder) {
        builder.onResolve(
          {
            filter:
              /^\.\/(?:useBonusDamageParts|incomingAttack|targetAllyAdjacent)$/,
          },
          (request) =>
            request.importer.endsWith('rollBonusEvaluator.ts')
              ? { path: request.path, namespace: 'target-fixture' }
              : null,
        );

        builder.onLoad({ filter: /.*/, namespace: 'target-fixture' }, () => ({
          // Цели у спасброска нет: контекст цели, её защиты и союзники пусты
          contents: [
            'export const useBonusDamageParts = () => ({ buildTargetHpContext: () => undefined });',
            'export const collectDefenderRollFormulas = () => [];',
            'export const findAlliesAdjacentToTarget = () => [];',
          ].join('\n'),
        }));

        builder.onResolve({ filter: /^test:host$/ }, () => ({
          path: 'host',
          namespace: 'fixture',
        }));

        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
          contents: hostFixture,
          resolveDir: systemRoot,
        }));

        builder.onResolve({ filter: /^@\// }, (request) =>
          request.path === '@/core/mimeTypes'
            ? {
                path: join(
                  systemRoot,
                  '../vttg/packages/client/src/core/mimeTypes.ts',
                ),
              }
            : { path: request.path, namespace: 'host-api' },
        );

        // Уведомления Nuxt UI отдаёт хост: запись листа сообщает ими об отказе
        // сервера, а сам пакет вне приложения не собирается
        builder.onResolve(
          { filter: /^@nuxt\/ui\/composables$/ },
          (request) => ({
            path: request.path,
            namespace: 'host-api',
          }),
        );

        builder.onLoad({ filter: /.*/, namespace: 'host-api' }, (request) => {
          const modules = {
            '@nuxt/ui/composables':
              'export const useToast = () => ({ add: () => {} });',
            '@/core/api/rollRequestService':
              'import { requestService } from "test:host"; export const getRollRequestService = () => requestService;',
            '@/stores/chatStore':
              'import { chatStore } from "test:host"; export const useChatStore = () => chatStore;',
            '@/stores/diceRollerStore':
              'import { diceStore } from "test:host"; export const useDiceRollerStore = () => diceStore;',
            '@/stores/worldStore':
              'import { worldStore } from "test:host"; export const useWorldStore = () => worldStore;',
            '@/shared_ui/composables/useModalManager':
              'import { modalManager } from "test:host"; export const useModalManager = () => modalManager;',
            '@/stores/initiativeStore':
              'export const useInitiativeStore = () => ({ encounter: null });',
            '@/system-runtime/sceneSight':
              'export const getSightBetween = () => null;',
            '@/stores/actionPromptStore':
              'export const useActionPromptStore = () => ({ addPrompt: () => {}, removePrompt: () => {} });',
            '@/stores/targetStore':
              'export const useTargetStore = () => ({ getTargetActor: () => null });',
            '@/stores/systemSettingsStore':
              'export const useSystemSettingsStore = () => ({ getValue: () => undefined });',
            '@/stores/spellTemplateStore':
              'export const useSpellTemplateStore = () => ({});',
            '@/stores/projectileStore':
              'export const useProjectileStore = () => ({ isActive: false, assignedTargets: new Map() });',
            '@/stores/auraStore':
              'import { fixture } from "test:host"; export const useAuraStore = () => ({ getAmbientEffectsForActor: () => fixture.ambient });',
            '@/core/entityUtils':
              'export const emitEntityUpdate = () => {}; export const emitEntityPatch = () => Promise.resolve({ ok: true, changed: true }); export const emitEntityChange = () => Promise.resolve({ ok: true, changed: true }); export const buildEntityPatchFailureToast = () => null; export const emitEntityCombatState = () => {}; export const collectWorldEntities = world => world?.actors ?? []; export const findEntityInWorld = (world, id) => world?.actors.find(entity => entity.id === id);',
          };

          if (!(request.path in modules)) {
            throw new Error(`Unexpected host import: ${request.path}`);
          }

          return { contents: modules[request.path], resolveDir: systemRoot };
        });
      },
    },
  ],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  target: 'node20',
});

const runtime = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`
);

runtime.systemRegistry.register({
  id: 'saving-throw-test',
  collectActiveEffects: runtime.collectActiveEffects,
});

runtime.systemRegistry.setActiveSessionSystem('saving-throw-test');

beforeEach(() => {
  for (const key of [
    'rolls',
    'formulas',
    'messages',
    'prompts',
    'requests',
    'entities',
    'ambient',
    'modalCalls',
  ]) {
    runtime.fixture[key].length = 0;
  }

  runtime.fixture.outcome = { status: 'noRecipient' };
  runtime.fixture.currentUser = null;
  runtime.fixture.isGM = false;
  runtime.fixture.modalOpen = false;
});

/** Создаёт эффект с полями реального контракта системы. */
function createEffect(id, overrides = {}) {
  return {
    id,
    name: id,
    description: '',
    origin: 'spell',
    disabled: false,
    transfer: false,
    duration: { type: 'permanent' },
    changes: [],
    flags: [],
    ...overrides,
  };
}

/** Создаёт Благословение для спасброска Телосложения. */
function createBless(overrides = {}) {
  return createEffect('bless', {
    changes: [
      { key: 'save.constitution', mode: 'add', value: '1d4', priority: 20 },
    ],
    ...overrides,
  });
}

/** Создаёт персонажа или существо с модификатором Телосложения +2. */
function createEntity(kind = 'actor', overrides = {}) {
  const base = structuredClone(
    kind === 'actor' ? runtime.DEFAULT_ACTOR : runtime.DEFAULT_CREATURE,
  );

  const entity = {
    ...base,
    id: `saving-${kind}`,
    name: kind,
    ownerId: 'player',
    autoSaves: true,
    system: {
      ...base.system,
      abilities: { ...base.system.abilities, constitution: 14 },
    },
    activeEffects: [createBless()],
    ...overrides,
  };

  runtime.fixture.entities.push(entity);

  return runtime.fixture.entities.at(-1);
}

/** Создаёт итог роллера, сохраняя отброшенные d20 и отдельную бонусную кость. */
function rolled(total, d20Values = [12], dropped = [], bonusValues = [3]) {
  return {
    formula: '',
    total,
    details: '',
    dice: [
      {
        count: d20Values.length,
        sides: 20,
        values: d20Values,
        dropped,
        critSuccesses: [],
        critFailures: [],
      },
      ...(bonusValues.length
        ? [
            {
              count: bonusValues.length,
              sides: 4,
              values: bonusValues,
              dropped: [],
              critSuccesses: [],
              critFailures: [],
            },
          ]
        : []),
    ],
  };
}

/** Выполняет серверный сценарий с определёнными результатами костей. */
function withDice(randomValues, runScenario) {
  const originalRandom = Math.random;
  const pending = [...randomValues];

  Math.random = () => {
    assert.ok(pending.length > 0, 'Unexpected random roll');

    return pending.shift();
  };

  try {
    const result = runScenario();

    assert.equal(pending.length, 0, 'Expected dice were not rolled');

    return result;
  } finally {
    Math.random = originalRandom;
  }
}

it('local auto saves add Bless for actors and creatures and retain the kept advantage d20', async () => {
  for (const kind of ['actor', 'creature']) {
    const entity = createEntity(kind);

    entity.activeEffects.push(
      createEffect('advantage', { flags: ['save.advantage.constitution'] }),
    );

    runtime.fixture.rolls.push(rolled(23, [5, 18], [0]));

    const result = await runtime
      .useSpellSavingThrows()
      .rollSavingThrow({ entity, ability: 'constitution', dc: 22 });

    assert.deepEqual(result, {
      roll: 18,
      modifier: 5,
      total: 23,
      passed: true,
    });

    assert.match(runtime.fixture.formulas.at(-1), /1d4/);
    assert.match(runtime.fixture.formulas.at(-1), /2[кd]20/);
  }
});

it('manual save uses the selected mode for bonus conditions and keeps user bonuses outside natural d20', () => {
  const entity = createEntity('actor', { autoSaves: false });

  entity.activeEffects.push(
    createEffect('conditional', {
      changes: [
        {
          key: 'save.constitution',
          mode: 'add',
          value: '1d6',
          priority: 20,
          condition: 'roll.hasAdvantage === true',
        },
      ],
    }),
  );

  const results = [];

  runtime.useSpellSavingThrows().openSavingThrowModal(
    { entity, ability: 'constitution', dc: 18 },
    {
      onResult: (result) => results.push(result),
      onCancel: () => assert.fail('Unexpected cancel'),
    },
  );

  const modal = runtime.fixture.prompts[0].props;

  assert.deepEqual(
    modal.evaluateBonusRollFormulas({
      hasAdvantage: false,
      hasDisadvantage: false,
    }),
    ['1d4'],
  );

  assert.deepEqual(
    modal.evaluateBonusRollFormulas({
      hasAdvantage: true,
      hasDisadvantage: false,
    }),
    ['1d4', '1d6'],
  );

  modal.onCheckRoll({ total: 21, natural: 12, modifier: 9 });

  assert.deepEqual(results, [
    { roll: 12, modifier: 9, total: 21, passed: true },
  ]);
});

it('окно спасброска подписывает прибавку укрытия — только у Ловкости', () => {
  const noteOf = (ability, cover) => {
    runtime.fixture.prompts.length = 0;

    runtime.useSpellSavingThrows().openSavingThrowModal(
      {
        entity: createEntity('actor', { autoSaves: false }),
        ability,
        dc: 12,
        cover,
      },
      { onResult() {}, onCancel() {} },
    );

    return runtime.fixture.prompts[0].props.modifierNote;
  };

  assert.equal(noteOf('dexterity', 'half'), 'Укрытие: наполовину (+2)');
  assert.equal(noteOf('dexterity', undefined), undefined);
  assert.equal(noteOf('constitution', 'half'), undefined);
});

it('disabled and removed Bless stop contributing and auto-fail does not roll a bonus die', async () => {
  const entity = createEntity();

  entity.activeEffects[0].disabled = true;
  runtime.fixture.rolls.push(rolled(14, [12], [], []));

  const saves = runtime.useSpellSavingThrows();

  await saves.rollSavingThrow({ entity, ability: 'constitution', dc: 15 });
  assert.doesNotMatch(runtime.fixture.formulas[0], /1d4/);

  entity.activeEffects = [
    createEffect('auto-fail', { flags: ['save.autoFail.constitution'] }),
    createBless(),
  ];

  assert.equal(
    (await saves.rollSavingThrow({ entity, ability: 'constitution', dc: 1 }))
      .passed,
    false,
  );

  assert.equal(runtime.fixture.formulas.length, 1);
});

it('manual bonus callbacks use the replacement entity and updated ambient effects after the window opens', () => {
  const entity = createEntity('actor', { autoSaves: false });

  runtime
    .useSpellSavingThrows()
    .openSavingThrowModal(
      { entity, ability: 'constitution', dc: 16 },
      { onResult() {}, onCancel() {} },
    );

  const modal = runtime.fixture.prompts[0].props;
  const mode = { hasAdvantage: false, hasDisadvantage: false };

  assert.deepEqual(modal.evaluateBonusRollFormulas(mode), ['1d4']);
  runtime.fixture.entities[0] = { ...entity, activeEffects: [] };
  assert.deepEqual(modal.evaluateBonusRollFormulas(mode), []);
  runtime.fixture.ambient.push(createBless({ id: 'ambient-bless' }));
  assert.deepEqual(modal.evaluateBonusRollFormulas(mode), ['1d4']);
  runtime.fixture.ambient.length = 0;
  assert.deepEqual(modal.evaluateBonusRollFormulas(mode), []);
  runtime.fixture.entities[0] = entity;
  assert.deepEqual(modal.evaluateBonusRollFormulas(mode), ['1d4']);
  runtime.fixture.entities.length = 0;
  assert.deepEqual(modal.evaluateBonusRollFormulas(mode), []);
});

it('auto saves receive ambient Bless once when the same native spell is also present', async () => {
  const entity = createEntity();

  runtime.fixture.ambient.push(createBless({ id: 'ambient-bless' }));
  runtime.fixture.rolls.push(rolled(17));

  await runtime
    .useSpellSavingThrows()
    .rollSavingThrow({ entity, ability: 'constitution', dc: 16 });

  assert.equal(runtime.fixture.formulas[0].match(/1d4/g)?.length, 1);
  entity.activeEffects = [];
  runtime.fixture.rolls.push(rolled(17));

  await runtime
    .useSpellSavingThrows()
    .rollSavingThrow({ entity, ability: 'constitution', dc: 16 });

  assert.equal(runtime.fixture.formulas[1].match(/1d4/g)?.length, 1);
});

it('foreign-owner requests include Bless in fallback and decode the kept neutral d20', async () => {
  const entity = createEntity('actor', { ownerId: 'other-player' });
  const rollData = rolled(7, [17, 2], [0]);

  runtime.fixture.outcome = {
    status: 'answered',
    result: { neutral: true, formula: '2d20kl1+2+1d4', total: 7, rollData },
  };

  const result = await runtime
    .useSpellSavingThrows()
    .resolveSavingThrowForTarget({
      entity,
      ability: 'constitution',
      dc: 8,
      sourceEntityId: 'caster',
    });

  assert.match(runtime.fixture.requests[0].fallbackFormula, /1d4/);
  assert.deepEqual(result, { roll: 2, modifier: 5, total: 7, passed: false });
  assert.equal(runtime.fixture.formulas.length, 0);
});

it('a foreign neutral answer without a kept d20 folds the action instead of throwing or rerolling', async () => {
  const entity = createEntity('actor', { ownerId: 'other-player' });
  const warnings = [];
  const originalWarn = console.warn;

  runtime.fixture.outcome = {
    status: 'answered',
    result: {
      neutral: true,
      formula: '1d6',
      total: 4,
      rollData: { dice: [{ sides: 6, values: [4], dropped: [] }] },
    },
  };

  console.warn = (...message) => warnings.push(message);

  try {
    const result = await runtime
      .useSpellSavingThrows()
      .resolveSavingThrowForTarget({
        entity,
        ability: 'constitution',
        dc: 8,
        sourceEntityId: 'caster',
      });

    assert.equal(result, null);
  } finally {
    console.warn = originalWarn;
  }

  assert.equal(warnings.length, 1);
  assert.equal(runtime.fixture.formulas.length, 0);
});

it('the recipient uses its own active Bless for a requested saving throw', async () => {
  const entity = createEntity();

  runtime.fixture.rolls.push(rolled(17));

  const answers = [];

  assert.equal(
    runtime.promptRequestedRoll(
      {
        entityId: entity.id,
        requestId: 'remote-save',
        payload: {
          kind: runtime.SAVING_THROW_REQUEST_KIND,
          ability: 'constitution',
          dc: 16,
          againstMagic: true,
        },
      },
      {
        answer: (result) => answers.push(result),
        decline: () => assert.fail('Unexpected decline'),
        onCancelled() {},
      },
    ),
    true,
  );

  await settleRolls();

  assert.deepEqual(answers, [
    { roll: 12, modifier: 5, total: 17, passed: true },
  ]);

  assert.match(runtime.fixture.formulas[0], /1d4/);
});

it('closing a manual saving throw declines this target: no result, one chat line', async () => {
  const entity = createEntity('actor', { autoSaves: false });

  const pending = runtime
    .useSpellSavingThrows()
    .resolveSavingThrowForTarget({ entity, ability: 'constitution', dc: 16 });

  // Своё окно: закрытие — отказ, поэтому окно сначала спрашивает подтверждение
  assert.match(
    runtime.fixture.prompts[0].props.confirmCancelText,
    /не получит от этого действия ни урона, ни эффектов/u,
  );

  runtime.fixture.prompts[0].props.onCancel();
  assert.equal(await pending, null);
  assert.equal(runtime.fixture.messages.length, 1);

  assert.equal(
    runtime.fixture.messages[0][0],
    'actor: спасбросок отклонён — эффект не применён',
  );
});

it('server recurring saves add Bless without changing the selected natural d20', () => {
  const entity = createEntity();

  entity.activeEffects.push(
    createEffect('save-target', {
      recurringSave: { ability: 'constitution', dc: 16, timing: 'endOfTurn' },
    }),
  );

  const result = withDice([0.55, 0.5], () =>
    runtime.processTurnEffects(entity, 'endOfTurn'),
  );

  assert.deepEqual(
    result.saveOutcomes.map((save) => [save.roll, save.total, save.passed]),
    [[12, 17, true]],
  );

  assert.deepEqual(
    entity.activeEffects.map((effect) => effect.id),
    ['bless'],
  );
});

it('an expired Bless and a Bless removed by the preceding save do not affect later saves', () => {
  const entity = createEntity();

  entity.activeEffects[0].duration = { type: 'rounds', value: 1, remaining: 1 };

  entity.activeEffects.push(
    createEffect('save-target', {
      recurringSave: { ability: 'constitution', dc: 16, timing: 'endOfTurn' },
    }),
  );

  runtime.decrementActorEffectDurations(entity);

  const expiredResult = withDice([0.55], () =>
    runtime.processTurnEffects(entity, 'endOfTurn'),
  );

  assert.equal(expiredResult.saveOutcomes[0].total, 14);

  entity.activeEffects.unshift(
    createBless({
      recurringSave: { ability: 'constitution', dc: 1, timing: 'endOfTurn' },
    }),
  );

  const removedResult = withDice([0.55, 0.5, 0.55], () =>
    runtime.processTurnEffects(entity, 'endOfTurn'),
  );

  assert.deepEqual(
    removedResult.saveOutcomes.map((save) => save.total),
    [17, 14],
  );
});

it('server area entry saves receive Bless and keep advantage dice separate from the bonus', () => {
  const entity = createEntity();

  entity.activeEffects.push(
    createEffect('advantage', { flags: ['save.advantage.constitution'] }),
  );

  const area = createEffect('area', {
    applySave: { ability: 'constitution', dc: 22, onSuccess: 'negate' },
  });

  const result = withDice([0.2, 0.85, 0.5], () =>
    runtime.resolveEntryEffect(entity, area),
  );

  assert.deepEqual(
    [
      result.saveOutcome.roll,
      result.saveOutcome.total,
      result.saveOutcome.passed,
    ],
    [18, 23, true],
  );
});

it('провал владелец может превратить в успех за «Легендарное сопротивление» — до ответа', async () => {
  const creature = createEntity('creature', { activeEffects: [] });

  creature.system.traits = [
    {
      name: 'Легендарное сопротивление',
      description: [],
      saveSuccessPerDay: 3,
    },
  ];

  runtime.fixture.rolls.push(rolled(5, [3], [], []));

  const pending = runtime.useSpellSavingThrows().resolveSavingThrowForTarget({
    entity: creature,
    ability: 'wisdom',
    dc: 16,
  });

  await settleRolls();

  const prompt = runtime.fixture.prompts.at(-1);

  assert.equal(prompt.component, 'EffectQuestionPromptModal');
  // Остаток — в вопросе; кнопок две, и крестика нет: отказ уже среди них
  assert.match(prompt.props.question, /осталось 3/);

  assert.deepEqual(
    prompt.props.options.map((option) => option.label),
    ['Преуспеть', 'Оставить провал'],
  );

  assert.equal(prompt.props.hideCancel, true);

  prompt.props.onAnswer('accept');

  assert.equal((await pending).passed, true);

  assert.match(
    runtime.fixture.messages.at(-1)[0],
    /Легендарное сопротивление — провал спасброска становится успехом \(осталось 2\)/,
  );
});

it('отказ оставляет провал, а успешный бросок вопроса не вызывает', async () => {
  const creature = createEntity('creature', { activeEffects: [] });

  creature.system.traits = [
    {
      name: 'Легендарное сопротивление',
      description: [],
      saveSuccessPerDay: 1,
    },
  ];

  runtime.fixture.rolls.push(rolled(5, [3], [], []));

  const failed = runtime.useSpellSavingThrows().resolveSavingThrowForTarget({
    entity: creature,
    ability: 'wisdom',
    dc: 16,
  });

  await settleRolls();
  runtime.fixture.prompts.at(-1).props.onAnswer('decline');

  assert.equal((await failed).passed, false);

  const promptsBefore = runtime.fixture.prompts.length;

  runtime.fixture.rolls.push(rolled(20, [18], [], []));

  const passed = await runtime
    .useSpellSavingThrows()
    .resolveSavingThrowForTarget({
      entity: creature,
      ability: 'wisdom',
      dc: 16,
    });

  assert.equal(passed.passed, true);
  assert.equal(runtime.fixture.prompts.length, promptsBefore);
});

/**
 * Дожидается ответа сервера на броски: он приходит промисом.
 *
 * @returns {Promise<void>} всё начатое доведено
 */
function settleRolls() {
  return new Promise((resolve) => {
    setTimeout(resolve);
  });
}

/**
 * Ответ на чужой запрос с записью всего, что система отдала ядру.
 *
 * @returns {object} ответ и журнал: ответы, отказы, карточки, снятие
 */
function createReply() {
  const log = { answers: [], declines: 0, cards: [], cancelHandlers: [] };

  return {
    log,
    reply: {
      answer: (result) => log.answers.push(result),
      decline: () => {
        log.declines += 1;
      },
      onCancelled: (handler) => log.cancelHandlers.push(handler),
      present: (card) => log.cards.push(card),
    },
  };
}

it('согласие ведущего — карточка центра запросов «Разрешить / Запретить», а не плашка', () => {
  const { log, reply } = createReply();

  assert.equal(
    runtime.promptRequestedRoll(
      {
        entityId: 'any',
        requestId: 'gm-approval',
        takeover: false,
        payload: {
          kind: 'effectPrompt',
          question: 'Разрешить лечение дальше касания?',
          options: [
            { id: 'yes', label: 'Разрешить' },
            { id: 'no', label: 'Запретить' },
          ],
          effectSummary: 'Лечение 2к8',
        },
      },
      reply,
    ),
    true,
  );

  assert.equal(runtime.fixture.prompts.length, 0);
  assert.equal(log.cards.length, 1);

  const [card] = log.cards;

  assert.equal(card.text, 'Разрешить лечение дальше касания?');
  assert.match(card.details, /Лечение 2к8/);

  assert.deepEqual(card.actions, [
    { id: 'yes', label: 'Разрешить', color: 'primary' },
    { id: 'no', label: 'Запретить' },
  ]);

  card.onAction('yes', []);
  card.onAction('no', []);

  // Ответ — ровно один, первый
  assert.deepEqual(log.answers, [{ optionId: 'yes' }]);
  assert.equal(log.declines, 0);
});

it('выбор цели по запросу — карточка с выбором: min/max и отмеченные цели в ответе', () => {
  const { log, reply } = createReply();

  runtime.promptRequestedRoll(
    {
      entityId: 'any',
      requestId: 'target-choice',
      takeover: true,
      payload: {
        kind: 'targetChoice',
        candidates: [
          { id: 'ally-1', name: 'Арагорн', hp: { current: 7, max: 12 } },
          { id: 'ally-2', name: 'Гимли' },
          { id: 'ally-3', name: 'Леголас' },
        ],
        count: 2,
      },
    },
    reply,
  );

  assert.equal(runtime.fixture.prompts.length, 0);

  const [card] = log.cards;

  assert.deepEqual(card.pick, {
    options: [
      { id: 'ally-1', label: 'Арагорн', hint: 'Хиты 7/12' },
      { id: 'ally-2', label: 'Гимли' },
      { id: 'ally-3', label: 'Леголас' },
    ],
    min: 1,
    max: 2,
  });

  assert.deepEqual(
    card.actions.map((action) => [action.id, action.requiresPick]),
    [['confirm', true]],
  );

  card.onAction('confirm', ['ally-1', 'ally-3']);

  assert.deepEqual(log.answers, [{ chosenIds: ['ally-1', 'ally-3'] }]);
});

it('добровольный выбор цели: можно ничего не выбрать, «Отказаться» — пустой ответ', () => {
  const { log, reply } = createReply();

  runtime.promptRequestedRoll(
    {
      entityId: 'any',
      requestId: 'target-choice-optional',
      takeover: false,
      payload: {
        kind: 'targetChoice',
        candidates: [{ id: 'ally-1', name: 'Арагорн' }],
        count: 1,
        optional: true,
      },
    },
    reply,
  );

  const [card] = log.cards;

  assert.equal(card.pick.min, 0);
  card.onAction('decline', ['ally-1']);
  assert.deepEqual(log.answers, [{ chosenIds: [] }]);
});

it('снятый ядром запрос не отвечает поздним щелчком по карточке', () => {
  const { log, reply } = createReply();

  runtime.promptRequestedRoll(
    {
      entityId: 'any',
      requestId: 'withdrawn-question',
      takeover: false,
      payload: {
        kind: 'effectPrompt',
        question: 'Потратить реакцию?',
        options: [
          { id: 'yes', label: 'Да' },
          { id: 'no', label: 'Нет' },
        ],
      },
    },
    reply,
  );

  for (const handler of log.cancelHandlers) {
    handler();
  }

  log.cards[0].onAction('yes', []);

  assert.deepEqual(log.answers, []);
  assert.equal(log.declines, 0);
});

it('«провал в успех» у ведущего — карточка, согласие тратит ресурс', () => {
  const creature = createEntity('creature', { activeEffects: [] });

  creature.system.traits = [
    {
      name: 'Легендарное сопротивление',
      description: [],
      saveSuccessPerDay: 3,
    },
  ];

  const { log, reply } = createReply();

  assert.equal(
    runtime.promptRequestedRoll(
      {
        entityId: creature.id,
        requestId: 'save-override',
        requesterUserId: 'player',
        takeover: false,
        payload: { kind: 'saveOverride', ability: 'wisdom' },
      },
      reply,
    ),
    true,
  );

  assert.equal(runtime.fixture.prompts.length, 0);

  const [card] = log.cards;

  assert.match(card.text, /осталось 3/);

  assert.deepEqual(
    card.actions.map((action) => [action.label, action.color]),
    [
      ['Преуспеть', 'primary'],
      ['Оставить провал', undefined],
    ],
  );

  card.onAction('accept', []);

  assert.deepEqual(log.answers, [{ optionId: 'accept' }]);

  const [spendMessage, answerMessage] = runtime.fixture.messages.slice(-2);

  assert.match(
    spendMessage[0],
    /Легендарное сопротивление — провал спасброска становится успехом \(осталось 2\)/,
  );

  // Ответ ведущего — строкой в чат участникам запроса
  assert.match(answerMessage[0], / — Преуспеть$/);
  assert.deepEqual(answerMessage[4]?.audienceUserIds, ['player']);
});

it('«провал в успех» без ресурса — отказ сразу, без карточки', () => {
  const creature = createEntity('creature', { activeEffects: [] });
  const { log, reply } = createReply();

  runtime.promptRequestedRoll(
    {
      entityId: creature.id,
      requestId: 'save-override-empty',
      takeover: false,
      payload: { kind: 'saveOverride', ability: 'wisdom' },
    },
    reply,
  );

  assert.deepEqual(log.answers, [{ optionId: 'decline' }]);
  assert.equal(log.cards.length, 0);
});

it('повторный вызов слота по открытому окну спасброска поднимает его, второго окна нет', () => {
  const entity = createEntity('actor', { autoSaves: false });

  // Бросок «за адресата»: окно без карточки центра запросов
  const request = {
    entityId: entity.id,
    requestId: 'open-save-window',
    takeover: true,
    payload: {
      kind: runtime.SAVING_THROW_REQUEST_KIND,
      ability: 'constitution',
      dc: 16,
      againstMagic: false,
    },
  };

  const first = createReply();
  const second = createReply();

  assert.equal(runtime.promptRequestedRoll(request, first.reply), true);
  assert.equal(runtime.fixture.prompts.length, 1);

  runtime.promptRequestedRoll(request, second.reply);

  assert.equal(runtime.fixture.prompts.length, 1);
  assert.equal(second.log.cards.length, 0);

  assert.deepEqual(runtime.fixture.modalCalls, [
    ['minimized', 'save-modal', false],
    ['front', 'save-modal'],
  ]);

  // Снятие запроса закрывает то самое окно
  for (const handler of second.log.cancelHandlers) {
    handler();
  }

  assert.deepEqual(runtime.fixture.modalCalls.at(-1), ['close', 'save-modal']);
});

/**
 * Вопрос «Разрешить / Запретить» по чужому запросу.
 *
 * @param {object} overrides - поля запроса поверх обычных
 * @returns {object} запрос от ядра
 */
function createQuestionRequest(overrides = {}) {
  return {
    entityId: 'any',
    requestId: 'question-chat',
    requesterUserId: 'player-2',
    title: 'Разрешение: продолжительный отдых',
    takeover: false,
    payload: {
      kind: 'effectPrompt',
      question: 'Игрок 2 (Плут) просит продолжительный отдых.',
      options: [
        { id: 'yes', label: 'Разрешить' },
        { id: 'no', label: 'Запретить', hint: 'Отдых не начнётся' },
      ],
    },
    ...overrides,
  };
}

it('ответ на вопрос по запросу — строкой в чат «<заголовок> — <вариант>» просившему', () => {
  const { log, reply } = createReply();

  runtime.promptRequestedRoll(createQuestionRequest(), reply);

  // До ответа в чат ничего не пишется
  assert.equal(runtime.fixture.messages.length, 0);

  log.cards[0].onAction('no', []);

  assert.equal(runtime.fixture.messages.length, 1);

  const [text, , , , options] = runtime.fixture.messages[0];

  assert.equal(text, 'Разрешение: продолжительный отдых — Запретить');
  assert.deepEqual(options.audienceUserIds, ['player-2']);
  assert.equal(options.speakerEntityId, null);
});

it('запрос от сервера — ответ в чате видят только ответивший и ведущий', () => {
  const { log, reply } = createReply();

  runtime.promptRequestedRoll(
    createQuestionRequest({ requesterKind: 'server' }),
    reply,
  );

  log.cards[0].onAction('yes', []);

  const [text, , , , options] = runtime.fixture.messages[0];

  assert.equal(text, 'Разрешение: продолжительный отдых — Разрешить');
  assert.deepEqual(options.audienceUserIds, []);
});

it('пояснение варианта ответа доходит до кнопки карточки (`hint`)', () => {
  const { log, reply } = createReply();

  runtime.promptRequestedRoll(createQuestionRequest(), reply);

  assert.deepEqual(log.cards[0].actions, [
    { id: 'yes', label: 'Разрешить', color: 'primary' },
    { id: 'no', label: 'Запретить', hint: 'Отдых не начнётся' },
  ]);
});

/**
 * Выбор целей по чужому запросу.
 *
 * @param {boolean} optional - можно ли отказаться
 * @returns {object} запрос от ядра
 */
function createTargetChoiceRequest(optional) {
  return {
    entityId: 'any',
    requestId: `target-chat-${optional}`,
    requesterUserId: 'player-2',
    title: 'Лечащее слово',
    takeover: false,
    payload: {
      kind: 'targetChoice',
      candidates: [
        { id: 'ally-1', name: 'Арагорн' },
        { id: 'ally-2', name: 'Гимли' },
      ],
      count: 2,
      optional,
    },
  };
}

it('выбор целей по запросу — имена через запятую в чате', () => {
  const { log, reply } = createReply();

  runtime.promptRequestedRoll(createTargetChoiceRequest(false), reply);
  log.cards[0].onAction('confirm', ['ally-1', 'ally-2']);

  const [text, , , , options] = runtime.fixture.messages[0];

  assert.equal(text, 'Лечащее слово — Арагорн, Гимли');
  assert.deepEqual(options.audienceUserIds, ['player-2']);
});

it('отказ от добровольного выбора целей — «без цели» в чате', () => {
  const { log, reply } = createReply();

  runtime.promptRequestedRoll(createTargetChoiceRequest(true), reply);
  log.cards[0].onAction('decline', ['ally-1']);

  assert.deepEqual(log.answers, [{ chosenIds: [] }]);
  assert.equal(runtime.fixture.messages[0][0], 'Лечащее слово — без цели');
});

it('окно броска по запросу: крестик прячет окно без отказа, слот открывает новое', () => {
  // Запрос на себя взял мастер: ему доступен и отказ за цель
  runtime.fixture.isGM = true;

  const entity = createEntity('actor', { autoSaves: false });

  const request = {
    entityId: entity.id,
    requestId: 'hidden-save-window',
    takeover: true,
    payload: {
      kind: runtime.SAVING_THROW_REQUEST_KIND,
      ability: 'constitution',
      dc: 16,
      againstMagic: false,
    },
  };

  const first = createReply();
  const second = createReply();

  runtime.promptRequestedRoll(request, first.reply);
  assert.equal(runtime.fixture.prompts.length, 1);

  // Крестик: окно прячется, запрос ждёт
  runtime.fixture.prompts[0].props.onCancel();

  assert.equal(first.log.declines, 0);
  assert.deepEqual(first.log.answers, []);

  // Карточка центра запросов вызывает слот заново — открывается НОВОЕ окно
  runtime.promptRequestedRoll(request, second.reply);

  assert.equal(runtime.fixture.prompts.length, 2);

  assert.equal(
    runtime.fixture.modalCalls.some(([call]) => call === 'front'),
    false,
  );

  // Отказ — кнопкой окна, ровно один раз: ответом «отказываюсь» по цели
  const { onDecline } = runtime.fixture.prompts[1].props;

  onDecline();
  onDecline();

  assert.deepEqual(second.log.answers, [{ declined: true }]);
  assert.equal(first.log.answers.length, 0);
  assert.equal(second.log.declines, 0);
});

it('игрок взял чужой запрос на себя: в окне только бросок — ни «Засчитать», ни «Отказаться»', () => {
  runtime.fixture.isGM = false;

  const entity = createEntity('actor', { autoSaves: false });

  const request = {
    entityId: entity.id,
    requestId: 'player-takeover-save',
    takeover: true,
    payload: {
      kind: runtime.SAVING_THROW_REQUEST_KIND,
      ability: 'dexterity',
      dc: 15,
      againstMagic: true,
    },
  };

  runtime.promptRequestedRoll(request, createReply().reply);

  const { props } = runtime.fixture.prompts.at(-1);

  assert.equal(props.allowForcedOutcome, false);
  assert.equal(props.onDecline, undefined);
});

it('«Бросить за всех» — только за цели одного действия', async () => {
  const fireballPayload = {
    kind: runtime.SAVING_THROW_REQUEST_KIND,
    ability: 'dexterity',
    dc: 15,
    againstMagic: true,
    sourceName: 'Огненный шар',
  };

  const first = createEntity('creature', { autoSaves: false });
  const second = createEntity('creature', { autoSaves: false });
  const third = createEntity('creature', { autoSaves: false });

  /**
   * Отправляет запрос спасброска карточкой.
   *
   * @param {object} entity - цель
   * @param {string} requestId - запрос
   * @param {string} requesterUserId - инициатор
   * @returns {object} журнал ответа
   */
  function ask(entity, requestId, requesterUserId) {
    const { log, reply } = createReply();

    runtime.promptRequestedRoll(
      {
        entityId: entity.id,
        requestId,
        requesterUserId,
        takeover: false,
        payload: fireballPayload,
      },
      reply,
    );

    return log;
  }

  const fromCaster = [
    ask(first, 'batch-a-1', 'caster-batch'),
    ask(second, 'batch-a-2', 'caster-batch'),
  ];

  // Тот же огненный шар, но от другого инициатора — своё действие
  const fromOther = ask(third, 'batch-b-1', 'other-batch');

  const rollAllOf = (log) =>
    log.cards.at(-1).actions.find((action) => action.id === 'rollAll');

  assert.match(rollAllOf(fromCaster[0]).label, /2$/);
  assert.equal(rollAllOf(fromOther), undefined);

  runtime.fixture.rolls.push(rolled(14), rolled(16));
  fromCaster[0].cards.at(-1).onAction('rollAll', []);
  await settleRolls();

  assert.equal(fromCaster[0].answers.length, 1);
  assert.equal(fromCaster[1].answers.length, 1);
  assert.equal(fromOther.answers.length, 0);

  // Запрос другого инициатора снят: очередь окон следующих проверок пуста
  fromOther.cancelHandlers.at(-1)();
});

it('снятие запроса по карточке регистрируется один раз, сколько бы окно ни открывали', () => {
  const entity = createEntity('creature', { autoSaves: false });
  const { log, reply } = createReply();

  runtime.promptRequestedRoll(
    {
      entityId: entity.id,
      requestId: 'card-cancel-once',
      requesterUserId: 'caster-once',
      takeover: false,
      payload: {
        kind: runtime.SAVING_THROW_REQUEST_KIND,
        ability: 'wisdom',
        dc: 12,
        againstMagic: true,
      },
    },
    reply,
  );

  const card = log.cards.at(-1);

  card.onAction('roll', []);
  card.onAction('roll', []);

  assert.equal(log.cancelHandlers.length, 1);

  // Запрос снят: очередь окон следующих проверок пуста
  log.cancelHandlers[0]();
});

it('законный адресат по окну броска может засчитать исход и отказаться', () => {
  runtime.fixture.isGM = true;

  const entity = createEntity('actor', { autoSaves: false });

  runtime.promptRequestedRoll(
    {
      entityId: entity.id,
      requestId: 'gm-takeover-save',
      takeover: true,
      payload: {
        kind: runtime.SAVING_THROW_REQUEST_KIND,
        ability: 'dexterity',
        dc: 15,
        againstMagic: true,
      },
    },
    createReply().reply,
  );

  const { props } = runtime.fixture.prompts.at(-1);

  assert.equal(props.allowForcedOutcome, true);
  assert.equal(typeof props.onDecline, 'function');
});

it('подпись просящего: имя игрока и, в скобках, персонаж', () => {
  assert.equal(runtime.formatRequesterName('Плут'), 'Плут');

  runtime.fixture.currentUser = { username: 'Игрок 1' };

  assert.equal(runtime.formatRequesterName('Плут'), 'Игрок 1 (Плут)');
});

it('отдых группы: короткие подписи для меню часов, полные — прежние', () => {
  assert.deepEqual(
    runtime.DND_GROUP_RESTS.map((rest) => [
      rest.id,
      rest.label,
      rest.shortLabel,
    ]),
    [
      ['short', 'Короткий отдых', 'Короткий'],
      ['long', 'Продолжительный отдых', 'Продолжительный'],
    ],
  );
});

// ── Кто бросает за существо мастера ─────────────────────────────────────────

/**
 * Существо мастера без владельцев.
 *
 * @param {object} overrides - поля сущности
 * @returns {object} существо
 */
function createGmCreature(overrides = {}) {
  return createEntity('creature', {
    ownerId: undefined,
    ownerIds: [],
    ...overrides,
  });
}

it('игрок по существу мастера: запрос мастеру с ответом сервера, сам не бросает', async () => {
  const wolf = createGmCreature();

  runtime.fixture.outcome = {
    status: 'answered',
    result: { roll: 9, modifier: 3, total: 12, passed: false },
    respondedByUserId: 'gm',
  };

  const result = await runtime
    .useSpellSavingThrows()
    .resolveSavingThrowForTarget({
      entity: wolf,
      ability: 'constitution',
      dc: 15,
      sourceEntityId: 'caster',
    });

  assert.equal(runtime.fixture.requests.length, 1);
  assert.equal(runtime.fixture.requests[0].recipient, 'gm');
  assert.equal(runtime.fixture.requests[0].serverFallback, true);
  assert.deepEqual(result, { roll: 9, modifier: 3, total: 12, passed: false });
  assert.equal(runtime.fixture.formulas.length, 0, 'клиент игрока не бросал');
  assert.equal(runtime.fixture.prompts.length, 0, 'окна у игрока нет');
});

it('игрок по существу мастера с ручными спасбросками: окна у игрока нет', async () => {
  const wolf = createGmCreature({ autoSaves: false });

  runtime.fixture.outcome = {
    status: 'answered',
    result: { roll: 15, modifier: 3, total: 18, passed: true },
    respondedByUserId: 'gm',
  };

  const results = await runtime
    .useSpellSavingThrows()
    .resolveSavingThrowsForTargets([
      {
        entity: wolf,
        ability: 'constitution',
        dc: 15,
        sourceEntityId: 'caster',
      },
    ]);

  assert.equal(runtime.fixture.requests[0].recipient, 'gm');
  assert.equal(runtime.fixture.prompts.length, 0);

  assert.deepEqual(results.get(wolf.id), {
    roll: 15,
    modifier: 3,
    total: 18,
    passed: true,
  });
});

it('мастера нет и сервер не ответил: игрок не бросает за существо, действие сворачивается', async () => {
  const wolf = createGmCreature();
  const warn = console.warn;

  console.warn = () => {};

  try {
    for (const outcome of [
      { status: 'noRecipient' },
      { status: 'timeout' },
      { status: 'rejected', reason: 'нет права' },
    ]) {
      runtime.fixture.outcome = outcome;

      const result = await runtime
        .useSpellSavingThrows()
        .resolveSavingThrowForTarget({
          entity: wolf,
          ability: 'constitution',
          dc: 15,
          sourceEntityId: 'caster',
        });

      assert.equal(result, null, outcome.status);
    }
  } finally {
    console.warn = warn;
  }

  assert.equal(runtime.fixture.formulas.length, 0);
});

it('ответ сервера за мастера (takenOver) засчитывается как бросок', async () => {
  const wolf = createGmCreature();

  runtime.fixture.outcome = {
    status: 'takenOver',
    result: { roll: 4, modifier: 3, total: 7, passed: false },
    respondedByUserId: '__server__',
  };

  const result = await runtime
    .useSpellSavingThrows()
    .resolveSavingThrowForTarget({
      entity: wolf,
      ability: 'constitution',
      dc: 15,
      sourceEntityId: 'caster',
    });

  assert.deepEqual(result, { roll: 4, modifier: 3, total: 7, passed: false });
});

it('мастер по своему существу: бросает сам, без запроса', async () => {
  runtime.fixture.isGM = true;

  const wolf = createGmCreature({ activeEffects: [] });

  runtime.fixture.rolls.push(rolled(12, [7], [], []));

  const result = await runtime
    .useSpellSavingThrows()
    .resolveSavingThrowForTarget({
      entity: wolf,
      ability: 'constitution',
      dc: 15,
    });

  assert.equal(runtime.fixture.requests.length, 0);
  assert.equal(result?.roll, 7);
});

it('цель с владельцем-игроком: запрос владельцу, без адресата «мастер»', async () => {
  const hero = createEntity('actor', { ownerId: 'other-player' });

  runtime.fixture.outcome = {
    status: 'answered',
    result: { roll: 11, modifier: 5, total: 16, passed: true },
    respondedByUserId: 'other-player',
  };

  await runtime.useSpellSavingThrows().resolveSavingThrowForTarget({
    entity: hero,
    ability: 'constitution',
    dc: 15,
    sourceEntityId: 'caster',
  });

  assert.equal(runtime.fixture.requests[0].recipient, undefined);
  assert.equal(runtime.fixture.requests[0].serverFallback, undefined);
});

// ── Решение по каждой цели: бросить, засчитать, отказаться ─────────────────

/**
 * Запрос спасброска по цели.
 *
 * @param {object} entity - цель
 * @param {string} requestId - идентификатор запроса
 * @returns {object} запрос от ядра
 */
function saveRequestFor(entity, requestId) {
  return {
    entityId: entity.id,
    requestId,
    takeover: false,
    title: 'Огненный шар — Спасбросок Ловкости (Сл 15)',
    payload: {
      kind: runtime.SAVING_THROW_REQUEST_KIND,
      ability: 'constitution',
      dc: 15,
      againstMagic: true,
    },
  };
}

it('три цели одного адресата: окно броска сразу и по одному, на карточке — «Бросить», «Отказаться» и «бросить за всех»', () => {
  // Менеджер окон отвечает, что учтённое окно открыто — как в приложении
  runtime.fixture.modalOpen = true;

  const heroes = ['a', 'b', 'c'].map((suffix) =>
    createEntity('actor', {
      id: `hero-${suffix}`,
      name: `Герой ${suffix}`,
      autoSaves: false,
    }),
  );

  const replies = heroes.map((hero, index) => {
    const reply = createReply();

    assert.equal(
      runtime.promptRequestedRoll(
        saveRequestFor(hero, `rq-${index}`),
        reply.reply,
      ),
      true,
    );

    return reply;
  });

  const { prompts } = runtime.fixture;

  // Окно первой цели открылось само; остальные ждут своей очереди карточками
  assert.equal(prompts.length, 1);

  const lastCard = (reply) => reply.log.cards.at(-1);

  assert.deepEqual(
    lastCard(replies[0]).actions.map((action) => action.id),
    ['roll', 'decline', 'rollAll'],
  );

  assert.equal(lastCard(replies[0]).text, 'Герой a');
  assert.match(lastCard(replies[2]).actions.at(-1).label, /3$/u);

  // Засчитать исход без броска можно в самом окне
  assert.equal(prompts[0].props.allowForcedOutcome, true);

  // Окно по запросу: закрытие — возврат к карточке, без подтверждения
  assert.equal(prompts[0].props.confirmCancelText, undefined);

  runtime.fixture.rolls.push(rolled(20, [15], [], [2]));

  prompts[0].props.onCheckRoll({
    total: 20,
    natural: 15,
    modifier: 5,
  });

  // Ответили — открылось окно следующей цели
  assert.equal(prompts.length, 2);

  // Крестик: окно спрятано, запрос ждёт на карточке, следующее окно не лезет
  prompts[1].props.onCancel();

  assert.equal(prompts.length, 2);
  assert.deepEqual(replies[1].log.answers, []);

  // «Бросить» на карточке открывает окно заново; провал засчитан в окне
  lastCard(replies[1]).onAction('roll', []);
  assert.equal(prompts.length, 3);

  prompts[2].props.onCheckRoll({ forced: 'failure' });

  // Третья цель — её окно открылось следом; отказ — кнопкой карточки
  assert.equal(prompts.length, 4);
  lastCard(replies[2]).onAction('decline', []);

  assert.deepEqual(replies[0].log.answers, [
    { roll: 15, modifier: 5, total: 20, passed: true },
  ]);

  assert.deepEqual(replies[1].log.answers, [
    { roll: 0, modifier: 0, total: 0, passed: false, forced: 'failure' },
  ]);

  assert.deepEqual(replies[2].log.answers, [{ declined: true }]);

  // Окно отказавшейся цели закрыто вместе с ответом
  assert.deepEqual(runtime.fixture.modalCalls.at(-1), ['close', 'save-modal']);

  // Ответы приняты ровно по разу: повторный щелчок ничего не шлёт
  lastCard(replies[1]).onAction('decline', []);
  assert.equal(replies[1].log.answers.length, 1);
});

it('«бросить за всех» бросает оставшиеся цели, уже решённые не трогает', async () => {
  const heroes = ['x', 'y'].map((suffix) =>
    createEntity('actor', {
      id: `hero-${suffix}`,
      autoSaves: false,
      activeEffects: [],
    }),
  );

  const replies = heroes.map((hero, index) => {
    const reply = createReply();

    runtime.promptRequestedRoll(
      saveRequestFor(hero, `all-${index}`),
      reply.reply,
    );

    return reply;
  });

  replies[0].log.cards.at(-1).onAction('decline', []);

  // Решённая карточка ушла: у оставшейся «за всех» больше нет
  assert.deepEqual(
    replies[1].log.cards.at(-1).actions.map((action) => action.id),
    ['roll', 'decline'],
  );

  runtime.fixture.rolls.push(rolled(9, [7], [], []));
  replies[1].log.cards.at(-2).onAction('rollAll', []);
  await settleRolls();

  assert.equal(replies[0].log.answers.length, 1);
  assert.equal(replies[1].log.answers.length, 1);
  assert.equal(replies[1].log.answers[0].roll, 7);
});

it('снятый ядром запрос уходит из очереди, остальные карточки остаются', () => {
  const heroes = ['p', 'q'].map((suffix) =>
    createEntity('actor', { id: `hero-${suffix}`, autoSaves: false }),
  );

  const replies = heroes.map((hero, index) => {
    const reply = createReply();

    runtime.promptRequestedRoll(
      saveRequestFor(hero, `cancel-${index}`),
      reply.reply,
    );

    return reply;
  });

  for (const handler of replies[0].log.cancelHandlers) {
    handler();
  }

  replies[0].log.cards.at(-1).onAction('decline', []);
  assert.equal(replies[0].log.answers.length, 0, 'снятый запрос не отвечает');

  replies[1].log.cards.at(-1).onAction('decline', []);
  assert.deepEqual(replies[1].log.answers, [{ declined: true }]);
});

it('инициатор: три цели — бросок, засчитанный провал, отказ; отказ одной строкой', async () => {
  const targets = ['r', 's', 't'].map((suffix) =>
    createEntity('actor', {
      id: `hero-${suffix}`,
      name: `Герой ${suffix}`,
      ownerId: 'other-player',
    }),
  );

  const outcomes = [
    {
      status: 'answered',
      result: { roll: 12, modifier: 5, total: 17, passed: true },
      respondedByUserId: 'other-player',
    },
    {
      status: 'answered',
      result: {
        roll: 0,
        modifier: 0,
        total: 0,
        passed: false,
        forced: 'failure',
      },
      respondedByUserId: 'other-player',
    },
    {
      status: 'answered',
      result: { declined: true },
      respondedByUserId: 'other-player',
    },
  ];

  const service = runtime.requestService;
  const original = service.requestMany;

  service.requestMany = (options) => {
    runtime.fixture.requests.push(...options);

    return Promise.resolve(outcomes);
  };

  try {
    const results = await runtime
      .useSpellSavingThrows()
      .resolveSavingThrowsForTargets(
        targets.map((entity) => ({
          entity,
          ability: 'constitution',
          dc: 15,
          sourceEntityId: 'caster',
        })),
      );

    assert.deepEqual(results.get('hero-r'), outcomes[0].result);
    assert.deepEqual(results.get('hero-s'), outcomes[1].result);
    assert.equal(results.get('hero-t'), null);
  } finally {
    service.requestMany = original;
  }

  assert.deepEqual(
    runtime.fixture.messages.map(([text]) => text),
    ['Герой t: спасбросок отклонён — эффект не применён'],
  );
});

it('своё окно: «засчитать успех» отдаёт успех без костей и честную строку', async () => {
  const entity = createEntity('actor', { autoSaves: false });

  const pending = runtime
    .useSpellSavingThrows()
    .resolveSavingThrowForTarget({ entity, ability: 'constitution', dc: 30 });

  const { props } = runtime.fixture.prompts[0];

  assert.equal(props.allowForcedOutcome, true);
  assert.match(props.forcedChatLine('success'), /успех засчитан без броска/u);

  props.onCheckRoll({ total: 0, natural: 0, modifier: 0, forced: 'success' });

  assert.deepEqual(await pending, {
    roll: 0,
    modifier: 0,
    total: 0,
    passed: true,
    forced: 'success',
  });

  assert.equal(runtime.fixture.formulas.length, 0, 'костей не бросали');
});
