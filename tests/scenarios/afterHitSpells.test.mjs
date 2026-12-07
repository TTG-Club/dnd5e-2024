import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { loadEntityWrites } from '../helpers/combatWrite.mjs';
import { loadEngineBundle } from '../helpers/engineBundle.mjs';
import { loadHandler } from '../helpers/sourceHandler.mjs';
import {
  createActor,
  createCreature,
  createEffect,
  engine,
} from './_fixtures.mjs';

/**
 * Заклинание «сразу после попадания» (время `bonus-action-after-hit`, PHB
 * 2024): кары паладина и любое заклинание с этим временем.
 *
 * Правило общее: попал в свой ход рукопашным ударом оружием или безоружным
 * ударом — система один раз предлагает готовое заклинание с этим временем,
 * если бонусное действие свободно и есть чем заплатить. Согласие накладывает
 * его обычным путём каста по цели удара: тратятся ячейка и бонусное действие,
 * урон заклинания — урон этой атаки (крит удваивает его кости тем же
 * правилом, что кости оружия). Отказ ничего не тратит.
 *
 * Движок решает, что предлагать (`afterHitSpells.ts`); вопрос и каст — у
 * клиента бьющего (`afterHitSpellCast.ts` → `spellCastFlow.ts` → окно
 * броска). Здесь всё это — настоящими функциями; хост — портами.
 */

const AFTER_HIT_PATH = 'src/client/composables/afterHitSpellCast.ts';
const FLOW_PATH = 'src/client/composables/spellCastFlow.ts';
const REFUSAL_PATH = 'src/client/composables/actionRefusal.ts';
const BONUS_PARTS_PATH = 'src/client/composables/useBonusDamageParts.ts';
const MODAL_PATH = 'src/client/ui/actor/DiceRollModal.vue';

// Подписи — настоящие константы клиента

const constants = await loadEngineBundle(`
  export {
    ACTION_REFUSAL_LABELS,
    ACTOR_SPELLS_TAB_LABELS,
    AFTER_HIT_SPELL_LABELS,
    DAMAGE_ONLY_ROLL_TITLE_PREFIX,
    SPELL_CAST_PROMPT_ID_PREFIX,
    SPELL_FREE_CAST_LABELS,
    SPELL_LEVEL_SUFFIX,
    SPELL_MENU_LABELS,
    SPELL_ROLL_BUTTON_LABELS,
  } from './src/client/ui/actor/constants.ts';
  export { EFFECT_QUESTION_PROMPT_MODAL } from './src/client/ui/effect/constants.ts';
`);

// Формы записей: перевод данных записи в форму и обратно — настоящий

const editors = await loadEngineBundle(`
  export { buildFeatData, featDataToGrants } from './src/client/ui/actor/feat/featEditorTypes.ts';
  export { buildFeature, toEditableFeature } from './src/client/ui/actor/class/classEditorTypes.ts';
  export { buildCounterOptions } from './src/client/ui/actor/counterEditorTypes.ts';
`);

/** Ресурс «Удара паладина»: раз в долгий отдых */
const SMITE_COUNTER_KEY = 'paladins-smite';

/** Паладин */
const PALADIN_ID = 'actor_paladin';

/** Цель удара */
const TARGET_ID = 'creature_target';

/** Второе существо рядом — не цель удара */
const BYSTANDER_ID = 'creature_bystander';

/** Пустой расход ячеек: девять кругов */
const NO_SLOTS_USED = [0, 0, 0, 0, 0, 0, 0, 0, 0];

/** Все ячейки паладина 5 уровня потрачены: 4 первого и 2 второго круга */
const ALL_SLOTS_USED = [4, 2, 0, 0, 0, 0, 0, 0, 0];

/** Общее у заклинаний листа в формате системы */
const SPELL_BASE = {
  school: 'evocation',
  castingTimeValue: 1,
  castingTimeUnit: 'bonus-action-after-hit',
  components: { verbal: true, somatic: false, material: false },
  range: 0,
  rangeUnit: 'ft',
  rangeSpecial: 'На себя',
  durationValue: 0,
  durationUnit: 'instantaneous',
  concentration: false,
  ritual: false,
  targetType: 'creature',
  deliveryType: 'self',
  saveType: 'none',
  description: '',
  type: 'spell',
};

/**
 * «Божественная кара» (PHB 2024) — как её отдаёт компендиум: 2к8 излучением
 * и ещё 1к8 по исчадию или нежити; +1к8 за круг выше первого. Подготовлена
 * всегда — её даёт умение «Удар паладина».
 */
const DIVINE_SMITE = {
  ...SPELL_BASE,
  id: 'spell_divine_smite',
  name: 'Божественная кара',
  level: 1,
  damageParts: [
    {
      formula:
        '2к8@dmg.radiant + 1к8@dmg.radiant@target.type.fiend + 1к8@dmg.radiant@target.type.undead',
      type: 'radiant',
    },
  ],
  scaling: { additionalDice: '1к8' },
  prepared: true,
  alwaysPrepared: true,
};

/** Испуг «Гневной кары»: спасбросок Мудрости при наложении, Сл заклинателя */
const WRATHFUL_FEAR = createEffect('Гневная кара: испуг', {
  effectTarget: 'target',
  conditionKey: 'frightened',
  applySave: { ability: 'wisdom', dc: 0 },
  duration: { type: 'special' },
});

/**
 * «Гневная кара» (PHB 2024), собранная по правилам: +1к6 психического урона,
 * спасбросок Мудрости, иначе «Испуган»; концентрация до минуты.
 */
const WRATHFUL_SMITE = {
  ...SPELL_BASE,
  id: 'spell_wrathful_smite',
  name: 'Гневная кара',
  level: 1,
  school: 'necromancy',
  concentration: true,
  durationValue: 1,
  durationUnit: 'minute',
  damageParts: [{ formula: '1к6@dmg.psychic', type: 'psychic' }],
  activeEffects: [WRATHFUL_FEAR],
  prepared: true,
};

/**
 * Паладин 5 уровня с ячейками и картами.
 *
 * @param {object} [overrides] - поля листа
 * @param {object[]} [overrides.spells] - заклинания листа
 * @param {number[]} [overrides.slotsUsed] - потраченные ячейки по кругам
 * @param {object[]} [overrides.activeEffects] - эффекты на паладине
 * @param {object} [overrides.effectUsage] - счётчики хода
 * @param {number} [overrides.smiteUses] - остаток ресурса «Удар паладина»;
 *   нет — ресурса на листе нет
 * @returns {object} паладин
 */
function createPaladin({
  spells = [DIVINE_SMITE, WRATHFUL_SMITE],
  slotsUsed = NO_SLOTS_USED,
  activeEffects = [],
  effectUsage,
  smiteUses,
} = {}) {
  const paladin = createActor({
    id: PALADIN_ID,
    name: 'Паладин',
    spells: structuredClone(spells),
    activeEffects,
  });

  paladin.system.classes = [
    {
      classKey: 'paladin',
      level: 5,
      hitDie: 10,
      casterType: 'half',
      spellcastingAbility: 'charisma',
    },
  ];

  paladin.system.spellSlotsUsed = [...slotsUsed];

  // Ресурс класса «Удар паладина»: 1 раз, возвращается долгим отдыхом
  if (smiteUses !== undefined) {
    paladin.system.classCounters = [
      {
        counterKey: SMITE_COUNTER_KEY,
        classKey: 'paladin',
        name: 'Удар паладина',
        current: smiteUses,
        max: 1,
        recovery: 'long',
      },
    ];
  }

  if (effectUsage) {
    paladin.system.effectUsage = effectUsage;
  }

  return paladin;
}

/**
 * Сколько костей к8 в брошенных формулах: усиление круга дописывает кости
 * слагаемым («2к8+1к8»), крит удваивает каждое слагаемое.
 *
 * @param {string[]} formulas - брошенные формулы частей
 * @returns {number} число костей к8
 */
function countD8(formulas) {
  return formulas
    .flatMap((formula) => [...formula.matchAll(/(\d+)к8/gu)])
    .reduce((sum, match) => sum + Number(match[1]), 0);
}

/**
 * Удар по одной цели: известное попадание рукопашной атакой в свой ход.
 *
 * @param {object} [overrides] - отличия удара
 * @returns {object} удар
 */
function meleeHit(overrides = {}) {
  return {
    landed: true,
    attackType: 'melee',
    targetIds: [TARGET_ID],
    isOwnTurn: true,
    ...overrides,
  };
}

/**
 * Что движок предложит паладину после удара: круги — по ячейкам листа и
 * запретам круга, как в окне каста.
 *
 * @param {object} paladin - бьющий
 * @param {object} [strike] - удар
 * @returns {Array<{ name: string, levels: number[] }>} предложения
 */
function offersFor(paladin, strike = meleeHit()) {
  if (!engine.isAfterHitStrike(strike)) {
    return [];
  }

  const blocks = engine.resolveEntityActionBlocks(paladin);

  return engine
    .listAfterHitSpellOffers(paladin, blocks, (spell) =>
      engine.limitCastLevels(
        blocks,
        spell,
        engine.getAvailableSpellLevels(paladin, spell.level),
      ),
    )
    .map((offer) => ({
      name: offer.spell.name,
      levels: offer.levels,
      ...(offer.freeCast
        ? {
            freeCast: `${offer.freeCast.name} ${offer.freeCast.current}/${offer.freeCast.max}`,
          }
        : {}),
    }));
}

describe('после попадания: что предлагает движок', () => {
  it('[AH01] попадание мечом и безоружным ударом (оба рукопашные) — кары с кругами ячеек', () => {
    // Безоружный удар — тоже рукопашная атака: вид у них один
    assert.equal(engine.getAttackFlagCategory('melee'), 'melee');

    assert.deepEqual(offersFor(createPaladin()), [
      { name: 'Божественная кара', levels: [1, 2] },
      { name: 'Гневная кара', levels: [1, 2] },
    ]);
  });

  it('[AH02] промах, неизвестный исход, дальнобойная атака, чужой ход, несколько целей — вопроса нет', () => {
    const paladin = createPaladin();

    for (const strike of [
      meleeHit({ landed: false }),
      meleeHit({ landed: undefined }),
      meleeHit({ attackType: 'ranged' }),
      meleeHit({ attackType: 'spell' }),
      meleeHit({ isOwnTurn: false }),
      meleeHit({ targetIds: [TARGET_ID, BYSTANDER_ID] }),
      meleeHit({ targetIds: [] }),
    ]) {
      assert.deepEqual(offersFor(paladin, strike), [], JSON.stringify(strike));
    }
  });

  it('[AH03] неподготовленное заклинание не предлагается; подготовленное всегда — предлагается', () => {
    const unprepared = { ...WRATHFUL_SMITE, prepared: false };

    assert.deepEqual(
      offersFor(createPaladin({ spells: [DIVINE_SMITE, unprepared] })),
      [{ name: 'Божественная кара', levels: [1, 2] }],
    );
  });

  it('[AH04] обычное бонусное действие и действие — не «после попадания»', () => {
    const bonus = { ...DIVINE_SMITE, castingTimeUnit: 'bonus-action' };

    assert.equal(engine.isAfterHitSpell(bonus), false);
    assert.deepEqual(offersFor(createPaladin({ spells: [bonus] })), []);
  });

  it('[AH05] бонусное действие занято или запрещено — вопроса нет', () => {
    const fresh = createPaladin();

    // Кара уже наложена в этом ходу: трата бонусного действия записана
    const spent = createPaladin({
      effectUsage: engine.recordActionSpend(fresh, 'bonus'),
    });

    assert.equal(engine.isBonusActionSpent(spent), true);
    assert.deepEqual(offersFor(spent), []);

    const noBonus = createPaladin({
      activeEffects: [
        createEffect('Электрошок', {
          flags: [engine.ACTION_RESTRICTION_FLAGS.noBonusAction],
        }),
      ],
    });

    assert.deepEqual(offersFor(noBonus), []);
  });

  it('[AH06] запреты колдовства — теми же проверками, что у обычного каста', () => {
    const noConcentration = createPaladin({
      activeEffects: [
        createEffect('Без концентрации', {
          flags: [engine.ACTION_RESTRICTION_FLAGS.noConcentration],
        }),
      ],
    });

    // Концентрация запрещена — «Гневной кары» нет, «Божественная» осталась
    assert.deepEqual(offersFor(noConcentration), [
      { name: 'Божественная кара', levels: [1, 2] },
    ]);

    const silenced = createPaladin({
      activeEffects: [
        createEffect('Тишина', {
          flags: [engine.ACTION_RESTRICTION_FLAGS.noVerbal],
        }),
      ],
    });

    assert.deepEqual(offersFor(silenced), []);
  });

  it('[AH07] нет ячеек — вопроса нет; остались только ячейки второго круга — предлагается второй', () => {
    assert.deepEqual(
      offersFor(createPaladin({ slotsUsed: ALL_SLOTS_USED })),
      [],
    );

    assert.deepEqual(
      offersFor(createPaladin({ slotsUsed: [4, 1, 0, 0, 0, 0, 0, 0, 0] })),
      [
        { name: 'Божественная кара', levels: [2] },
        { name: 'Гневная кара', levels: [2] },
      ],
    );
  });
});

/**
 * Окружение клиента бьющего: мир, помощники записи листа, разбор каста
 * персонажа, вопрос после попадания — настоящие; окна, чат, карта и разбор
 * урона по целям — журналом.
 *
 * @param {object} paladin - бьющий
 * @param {object} target - цель удара
 * @returns {Promise<object>} порты, мир, окна и журнал
 */
async function loadClientEnvironment(paladin, target) {
  const world = new Map(
    [paladin, target].map((entity) => [entity.id, structuredClone(entity)]),
  );

  const log = [];
  const windows = [];
  const resolved = [];
  const prompts = [];
  const state = { selectedTargetId: target.id, ownTurn: true };

  let idCounter = 0;

  const writes = await loadEntityWrites({
    world,
    recordCombatBaseline: engine.recordCombatBaseline,
  });

  const ports = {
    ...engine,
    ...constants,
    console,
    world,
    dispatchSpellCastTriggers: () => {},
    changeEntitySheet: writes.changeEntitySheet,
    changeEntityCombatState: writes.changeEntityCombatState,
    generateId: (prefix) => `${prefix}-${(idCounter += 1)}`,
    SPELL_CAST_KEY_PREFIX: 'cast',
    SPELL_ATTACK_KEY: 'attack.spell',
    PAGE_UNLOAD_EVENT: 'beforeunload',
    OPTION_ID_SEPARATOR: ':',
    FREE_CAST_OPTION_KEY: 'free',
    window: { addEventListener() {}, removeEventListener() {} },
    useWorldEntities: () => ({
      findCurrentDndEntity: (entityId) => world.get(entityId),
      getCurrentWorldEntities: () => [...world.values()],
    }),
    useWorldStore: () => ({ currentScene: { id: 'scene' } }),
    useChatStore: () => ({ getSocket: () => ({}), sendMessage() {} }),
    useTargetStore: () => ({
      getTargetActor: () => world.get(state.selectedTargetId) ?? null,
    }),
    useModalManager: () => ({
      openModal: (name, props) => {
        windows.push({ name, props });
        log.push(`window:${name}`);

        return `modal-${windows.length}`;
      },
    }),
    useActionPromptStore: () => ({
      addPrompt: (prompt) => prompts.push(prompt),
      removePrompt() {},
    }),
    chooseAreaCastLevel: (_spell, levels, proceed) => proceed(levels[0]),
    useSpellTemplateStore: () => ({}),
    useProjectileStore: () => ({ isActive: false, stopTargeting() {} }),
    useBonusDamageParts: () => ({
      hasSpellBonusDamage: () => false,
      buildSpellBonusEvaluator: () => () => [],
      buildTargetTypeContext: () => undefined,
    }),
    collectEffectsWithAuras: () => [],
    listAmbientEffects: () => [],
    resolveEntityStats: (entity) => engine.resolveActorStats(entity),
    isEntityOwnTurn: () => state.ownTurn,
    resolveTargetedAttackRoll: () => ({ mode: 'normal' }),
    buildRollBonusEvaluator: () => () => [],
    collectProjectileRollBonuses: () => new Map(),
    isSpellCastBlockedByRange: () => false,
    isSpellTargetBlockedByRange: () => false,
    getSpellMaxRangeOnScene: () => null,
    createProjectileCastValidator: () => () => true,
    runWithCastFailureAndPay: (spell, _caster, options, proceed) =>
      proceed(spell, options.lockedLevel),
    // Трата хода — журналом
    recordEntityActionSpend: (entityId, cost) =>
      log.push(`turn:${entityId}:${cost}`),
    beginSpellCast: () => {},
    setSpellCastLevel: () => {},
    completeSpellCast: ({ spell }) => {
      log.push(`complete:${spell.name}`);

      return Promise.resolve();
    },
    afterSpellCast: (completion, proceed) => {
      completion.then(proceed);
    },
    applySpellTargetEffects: () => log.push('targets:apply'),
    useSpellResolution: () => ({
      resolveSpellDamageWithParts: (context, parts) => {
        resolved.push({
          spell: context.spell,
          parts,
          selectedTargetId: state.selectedTargetId,
          casterId: context.casterId,
        });

        log.push('targets:parts');
      },
    }),
    useSystemToastStore: () => ({
      add: ({ description }) => log.push(`toast:${description}`),
    }),
  };

  for (const name of ['refuseAction', 'refuseSpellCast']) {
    ports[name] = await loadHandler(REFUSAL_PATH, name, ports);
  }

  ports.withFlatDamageBonusPart = await loadHandler(
    BONUS_PARTS_PATH,
    'withFlatDamageBonusPart',
    ports,
  );

  for (const name of [
    'createSpellCasterPort',
    'formatSpellFreeCastOption',
    'chooseSpellCastPayment',
    'chooseSpellCastTargets',
    'startSpellCast',
    'resolveCastableSpellLevels',
    'listSlotSpellLevels',
    'findSpellCastRefusal',
    'proceedWithSpellCast',
    'spendSpellCastTurn',
    'commitSpellCastStart',
    'proceedWithPaidSpellCast',
    'resolveSpellCasterSource',
    'targetEffectsSourceOf',
    'finishSpellCast',
    'claimCastTemplate',
    'markSpellCastApplied',
    'abandonSpellCast',
    'claimChosenTargets',
    'settleSpellRoll',
    'settleSpellRollParts',
    'settleSpellCastWindowOpen',
    'openSpellCastWindow',
    'buildSpellSlotProps',
  ]) {
    ports[name] = await loadHandler(FLOW_PATH, name, ports);
  }

  for (const name of [
    'resolveAfterHitLevels',
    'buildAfterHitOptions',
    'castAfterHitSpell',
    'offerAfterHitSpells',
  ]) {
    ports[name] = await loadHandler(AFTER_HIT_PATH, name, ports);
  }

  return { ports, world, windows, resolved, log, state, prompts };
}

/**
 * Урон удара брошен: клиент бьющего сообщает об ударе так, как это делает
 * удар оружием (`weaponAttackRoll.ts`).
 *
 * @param {object} env - окружение
 * @param {object} [overrides] - отличия удара
 * @param {boolean} [overrides.critical] - крит
 * @param {boolean} [overrides.landed] - попал ли
 * @param {string} [overrides.attackType] - вид атаки
 */
function reportStrike(
  env,
  { critical = false, landed = true, attackType = 'melee' } = {},
) {
  env.ports.offerAfterHitSpells(PALADIN_ID, {
    attack: {
      attackerId: PALADIN_ID,
      targetIds: [TARGET_ID],
      held: new Map(),
      landed,
    },
    critical,
    attackType,
  });
}

/**
 * Открытая плашка вопроса после попадания.
 *
 * @param {object} env - окружение
 * @returns {object | undefined} свойства плашки
 */
function findQuestion(env) {
  return env.windows.find(
    ({ name }) => name === constants.EFFECT_QUESTION_PROMPT_MODAL,
  )?.props;
}

/**
 * Ответ на вопрос вариантом с этой подписью.
 *
 * @param {object} question - плашка
 * @param {string} label - подпись варианта
 */
function answer(question, label) {
  const option = question.options.find((entry) => entry.label === label);

  assert.ok(option, `нет варианта «${label}»`);
  question.onAnswer(option.id);
}

/**
 * Бросок открытого окна каста настоящими функциями окна: проверка и расход
 * перед броском, списание ячейки, части урона с усилением круга и удвоением
 * костей при крите. Кости роллера — журналом формул, каждая кость выпадает 1.
 *
 * @param {object} env - окружение
 * @param {number} level - круг окна
 * @returns {Promise<string[]>} брошенные формулы частей
 */
async function rollCastWindow(env, level) {
  const window = env.windows.find(({ name }) => name === 'DiceRollModal');

  assert.ok(window, 'окно каста не открылось');

  const { props } = window;

  if (props.beforeRoll && !props.beforeRoll(level, true, false)) {
    return [];
  }

  // Без ячейки окну списывать нечего: обработчика нет
  props.onSpellSlotConsume?.(level, true, false);

  const rolled = [];

  const modalPorts = {
    props,
    diceRollerStore: {
      enable3dDice: false,
      isDiceBoxReady: false,
      parseAndRoll: (formula) => {
        rolled.push(formula);

        return { total: 1, dice: [] };
      },
    },
    hasSpellCast: { value: true },
    selectedSpellLevel: { value: level },
    scaleDamageFormula: engine.scaleDamageFormula,
    doubleDiceInFormula: engine.doubleDiceInFormula,
    isDeductionFormula: engine.isDeductionFormula,
    toRollerFormula: engine.toRollerFormula,
    raiseDiceToMinimum: engine.raiseDiceToMinimum,
    rerollLowDice: engine.rerollLowDice,
    rollSingleDie: () => 1,
    buildDiceNote: () => ({}),
    rollOnRollParts: { value: props.onRollParts },
  };

  modalPorts.rollPartsSequentially = await loadHandler(
    MODAL_PATH,
    'rollPartsSequentially',
    modalPorts,
  );

  const performPartsRoll = await loadHandler(
    MODAL_PATH,
    'performPartsRoll',
    modalPorts,
  );

  performPartsRoll(props.damageParts);

  // Части катаются по очереди, затем доводится каст и разбираются цели
  for (let i = 0; i < 6; i++) {
    await Promise.resolve();
  }

  return rolled;
}

describe('после попадания: вопрос и каст у клиента бьющего', () => {
  it('[AH08] попадание — один вопрос: каждая готовая кара каждым кругом, отказ — крестиком', async () => {
    const env = await loadClientEnvironment(
      createPaladin(),
      createCreature({ id: TARGET_ID }),
    );

    reportStrike(env);

    const question = findQuestion(env);

    assert.ok(question, 'вопроса нет');
    assert.equal(question.question, constants.AFTER_HIT_SPELL_LABELS.question);

    assert.deepEqual(
      question.options.map((option) => option.label),
      [
        'Божественная кара — 1-й круг',
        'Божественная кара — 2-й круг',
        'Гневная кара — 1-й круг',
        'Гневная кара — 2-й круг',
      ],
    );

    // Без крита пометки нет; крестик плашки есть — это и есть отказ
    assert.equal(question.effectSummary, undefined);
    assert.notEqual(question.hideCancel, true);
    assert.equal(env.windows.length, 1);
  });

  it('[AH09] отказ ничего не тратит', async () => {
    const env = await loadClientEnvironment(
      createPaladin(),
      createCreature({ id: TARGET_ID }),
    );

    reportStrike(env);
    findQuestion(env).onCancel();

    assert.deepEqual(env.log, [
      `window:${constants.EFFECT_QUESTION_PROMPT_MODAL}`,
    ]);

    assert.deepEqual(
      env.world.get(PALADIN_ID).system.spellSlotsUsed,
      NO_SLOTS_USED,
    );
  });

  it('[AH10] промах, дальнобойная атака, чужой ход — вопроса нет', async () => {
    const env = await loadClientEnvironment(
      createPaladin(),
      createCreature({ id: TARGET_ID }),
    );

    reportStrike(env, { landed: false });
    reportStrike(env, { attackType: 'ranged' });

    env.state.ownTurn = false;
    reportStrike(env);

    assert.deepEqual(env.windows, []);
  });

  it('[AH11] нет ячеек и бонусное действие занято — вопроса нет', async () => {
    const empty = await loadClientEnvironment(
      createPaladin({ slotsUsed: ALL_SLOTS_USED }),
      createCreature({ id: TARGET_ID }),
    );

    reportStrike(empty);
    assert.deepEqual(empty.windows, []);

    const paladin = createPaladin();

    const busy = await loadClientEnvironment(
      createPaladin({
        effectUsage: engine.recordActionSpend(paladin, 'bonus'),
      }),
      createCreature({ id: TARGET_ID }),
    );

    reportStrike(busy);
    assert.deepEqual(busy.windows, []);
  });

  it('[AH12] согласие на 1-м круге: ячейка и бонусное действие потрачены, цели удара — 2к8 излучением', async () => {
    const env = await loadClientEnvironment(
      createPaladin(),
      createCreature({ id: TARGET_ID }),
    );

    reportStrike(env);
    answer(findQuestion(env), 'Божественная кара — 1-й круг');

    // Окно каста с закреплённым кругом: круг выбран в вопросе
    const window = env.windows.find(({ name }) => name === 'DiceRollModal');

    assert.deepEqual([...window.props.availableSpellLevels], [1]);
    assert.equal(window.props.spellLevelLocked, true);
    assert.equal(window.props.criticalDamage, undefined);

    const rolled = await rollCastWindow(env, 1);

    // Исчадия и нежити среди целей нет: их слагаемые не бросаются
    assert.deepEqual(rolled, ['2к8']);

    assert.deepEqual(
      env.world.get(PALADIN_ID).system.spellSlotsUsed,
      [1, 0, 0, 0, 0, 0, 0, 0, 0],
    );

    // Бонусное действие потрачено: по записи второй удар хода кару не
    // предложит (запись пишет `recordActionSpend` для любого бонусного)
    assert.ok(env.log.includes(`turn:${PALADIN_ID}:bonus`));

    // Урон — по цели удара, тип — излучение
    const [hit] = env.resolved;

    assert.equal(hit.selectedTargetId, TARGET_ID);
    assert.equal(hit.casterId, PALADIN_ID);
    assert.equal(hit.parts[0].type, 'radiant');
    assert.equal(hit.parts[0].critical, false);
  });

  it('[AH13] 2-й круг — 3к8; критическое попадание удваивает кости кары', async () => {
    const env = await loadClientEnvironment(
      createPaladin(),
      createCreature({ id: TARGET_ID }),
    );

    reportStrike(env);
    answer(findQuestion(env), 'Божественная кара — 2-й круг');

    // Усиление вторым кругом: +1к8 к 2к8
    assert.equal(countD8(await rollCastWindow(env, 2)), 3);

    assert.deepEqual(
      env.world.get(PALADIN_ID).system.spellSlotsUsed,
      [0, 1, 0, 0, 0, 0, 0, 0, 0],
    );

    const critical = await loadClientEnvironment(
      createPaladin(),
      createCreature({ id: TARGET_ID }),
    );

    reportStrike(critical, { critical: true });

    const question = findQuestion(critical);

    assert.equal(
      question.effectSummary,
      critical.ports.AFTER_HIT_SPELL_LABELS.criticalSummary,
    );

    answer(question, 'Божественная кара — 2-й круг');

    const window = critical.windows.find(
      ({ name }) => name === 'DiceRollModal',
    );

    assert.equal(window.props.criticalDamage, true);
    assert.ok(window.props.title.endsWith(' (критическое попадание)'));

    // Кости кары удвоены тем же правилом, что кости оружия; запись урона
    // критическая — под ней работает «Не крит»
    assert.equal(countD8(await rollCastWindow(critical, 2)), 6);
    assert.equal(critical.resolved[0].parts[0].critical, true);
  });

  it('[AH14] по исчадию и нежити — ещё 1к8', async () => {
    for (const type of ['fiend', 'undead']) {
      const target = createCreature({ id: TARGET_ID });

      target.system.type = type;

      const env = await loadClientEnvironment(createPaladin(), target);

      reportStrike(env);
      answer(findQuestion(env), 'Божественная кара — 1-й круг');

      const rolled = await rollCastWindow(env, 1);

      assert.deepEqual(
        rolled.map((formula) => formula.replaceAll(' ', '')),
        ['2к8+1к8'],
        type,
      );
    }
  });

  it('[AH15] кара со спасброском и состоянием: «Гневная кара» ложится на цель удара, концентрация доводится', async () => {
    const env = await loadClientEnvironment(
      createPaladin(),
      createCreature({ id: TARGET_ID }),
    );

    reportStrike(env);
    answer(findQuestion(env), 'Гневная кара — 1-й круг');

    assert.deepEqual(await rollCastWindow(env, 1), ['1к6']);

    // Каст доведён — концентрация «Гневной кары» начинается обычным путём
    assert.ok(env.log.includes('complete:Гневная кара'));

    // Разбор урона с эффектом на цель: спасбросок Мудрости против Сл
    // заклинателя и «Испуган» при провале — у цели удара
    const [hit] = env.resolved;

    assert.equal(hit.selectedTargetId, TARGET_ID);
    assert.equal(hit.parts[0].type, 'psychic');

    const [fear] = engine.getTargetSpellEffects(hit.spell);

    assert.equal(fear.conditionKey, 'frightened');
    assert.equal(fear.applySave.ability, 'wisdom');
    assert.equal(engine.targetEffectsNeedResolution(hit.spell), true);
  });

  it('[AH16] цель сменили, пока стоял вопрос, — каст не начинается и объясняет почему', async () => {
    const env = await loadClientEnvironment(
      createPaladin(),
      createCreature({ id: TARGET_ID }),
    );

    reportStrike(env);
    env.state.selectedTargetId = BYSTANDER_ID;
    answer(findQuestion(env), 'Божественная кара — 1-й круг');

    assert.equal(
      env.windows.some(({ name }) => name === 'DiceRollModal'),
      false,
    );

    assert.ok(
      env.log.includes(
        `toast:Божественная кара: ${constants.AFTER_HIT_SPELL_LABELS.targetChangedText}`,
      ),
    );

    assert.deepEqual(
      env.world.get(PALADIN_ID).system.spellSlotsUsed,
      NO_SLOTS_USED,
    );
  });

  it('[AH17] вручную из листа — как раньше: выбор круга в окне, без крита и без закреплённой цели', async () => {
    const env = await loadClientEnvironment(
      createPaladin(),
      createCreature({ id: TARGET_ID }),
    );

    env.ports.openSpellCastWindow(
      env.world.get(PALADIN_ID).spells[0],
      env.ports.createSpellCasterPort(PALADIN_ID, env.ports.refuseSpellCast),
    );

    const window = env.windows.find(({ name }) => name === 'DiceRollModal');

    assert.deepEqual([...window.props.availableSpellLevels], [1, 2]);
    assert.equal(window.props.spellLevelLocked, false);
    assert.equal(window.props.criticalDamage, undefined);

    assert.equal(
      window.props.title,
      `${constants.ACTOR_SPELLS_TAB_LABELS.rollTitlePrefix}Божественная кара`,
    );

    // Цель другая — ручной каст её не держит
    env.state.selectedTargetId = BYSTANDER_ID;

    assert.deepEqual(await rollCastWindow(env, 1), ['2к8']);
    assert.equal(env.resolved[0].selectedTargetId, BYSTANDER_ID);
  });
});

/** «Божественная кара», выданная «Ударом паладина» со связью с его ресурсом */
const LINKED_SMITE = { ...DIVINE_SMITE, freeCastCounter: SMITE_COUNTER_KEY };

/** Подпись варианта «без ячейки» у полного ресурса */
const FREE_OPTION = 'Божественная кара — без ячейки: Удар паладина 1/1';

/**
 * Последняя открытая плашка вопроса.
 *
 * @param {object} env - окружение
 * @returns {object | undefined} свойства плашки
 */
function lastQuestion(env) {
  return env.windows.findLast(
    ({ name }) => name === constants.EFFECT_QUESTION_PROMPT_MODAL,
  )?.props;
}

/**
 * Ресурс «Удар паладина» на листе мира.
 *
 * @param {object} env - окружение
 * @returns {number} остаток
 */
function smiteUsesLeft(env) {
  const { classCounters } = env.world.get(PALADIN_ID).system;

  const smite = classCounters.find(
    (counter) => counter.counterKey === SMITE_COUNTER_KEY,
  );

  return smite.current;
}

describe('без ячейки за счёт ресурса листа («Удар паладина»)', () => {
  it('[AH18] движок предлагает «без ячейки», пока ресурс не пуст, — и без ячеек тоже', () => {
    const [offer] = engine.listAfterHitSpellOffers(
      createPaladin({ spells: [LINKED_SMITE], smiteUses: 1 }),
      engine.resolveEntityActionBlocks(createPaladin()),
      () => [1, 2],
    );

    assert.deepEqual(offer.freeCast, {
      counterKey: SMITE_COUNTER_KEY,
      name: 'Удар паладина',
      current: 1,
      max: 1,
    });

    // Ячеек нет, ресурс есть — кара всё равно предлагается, только без ячейки
    const noSlots = createPaladin({
      spells: [LINKED_SMITE],
      smiteUses: 1,
      slotsUsed: ALL_SLOTS_USED,
    });

    assert.deepEqual(
      offersFor(noSlots).map((entry) => [entry.levels, entry.freeCast]),
      [[[], 'Удар паладина 1/1']],
    );

    // Ресурс пуст — варианта нет; ячеек тоже нет — нет и предложения
    assert.deepEqual(
      offersFor(
        createPaladin({
          spells: [LINKED_SMITE],
          smiteUses: 0,
          slotsUsed: ALL_SLOTS_USED,
        }),
      ),
      [],
    );
  });

  it('[AH21] после попадания: вариант наравне с кругами, тратит ресурс, а не ячейку, и исчезает после траты', async () => {
    const env = await loadClientEnvironment(
      createPaladin({ spells: [LINKED_SMITE], smiteUses: 1 }),
      createCreature({ id: TARGET_ID }),
    );

    reportStrike(env);

    assert.deepEqual(
      Array.from(lastQuestion(env).options, (option) => option.label),
      [
        'Божественная кара — 1-й круг',
        'Божественная кара — 2-й круг',
        FREE_OPTION,
      ],
    );

    answer(lastQuestion(env), FREE_OPTION);

    const window = env.windows.find(({ name }) => name === 'DiceRollModal');

    // Базовый круг, закреплён; ячейку окну списывать нечем
    assert.deepEqual([...window.props.availableSpellLevels], [1]);
    assert.equal(window.props.spellLevelLocked, true);
    assert.equal(window.props.onSpellSlotConsume, undefined);
    assert.ok(window.props.title.endsWith(' (без ячейки: Удар паладина)'));

    assert.equal(countD8(await rollCastWindow(env, 1)), 2);
    assert.equal(env.resolved[0].selectedTargetId, TARGET_ID);

    assert.deepEqual(
      env.world.get(PALADIN_ID).system.spellSlotsUsed,
      NO_SLOTS_USED,
    );

    assert.equal(smiteUsesLeft(env), 0);
    assert.ok(env.log.includes(`turn:${PALADIN_ID}:bonus`));

    // Следующий удар (бонусное действие в журнале теста не держится):
    // варианта «без ячейки» больше нет, круги ячеек — на месте
    reportStrike(env);

    assert.deepEqual(
      Array.from(lastQuestion(env).options, (option) => option.label),
      ['Божественная кара — 1-й круг', 'Божественная кара — 2-й круг'],
    );
  });

  it('[AH22] ресурс возвращается долгим отдыхом — общим восстановлением счётчиков', () => {
    const spent = createPaladin({
      spells: [LINKED_SMITE],
      smiteUses: 0,
      slotsUsed: ALL_SLOTS_USED,
    });

    assert.deepEqual(offersFor(spent), []);

    const rested = { ...spent, ...engine.applyActorRest(spent, 'long') };

    assert.equal(engine.resolveSpellFreeCast(rested, LINKED_SMITE)?.current, 1);

    assert.deepEqual(
      offersFor(rested).map((entry) => entry.freeCast),
      ['Удар паладина 1/1'],
    );
  });

  it('[AH23] без ячеек: после попадания предлагается только «без ячейки», ячейки не трогаются', async () => {
    const env = await loadClientEnvironment(
      createPaladin({
        spells: [LINKED_SMITE],
        smiteUses: 1,
        slotsUsed: ALL_SLOTS_USED,
      }),
      createCreature({ id: TARGET_ID }),
    );

    reportStrike(env);

    assert.deepEqual(
      Array.from(lastQuestion(env).options, (option) => option.label),
      [FREE_OPTION],
    );

    answer(lastQuestion(env), FREE_OPTION);

    assert.equal(countD8(await rollCastWindow(env, 1)), 2);
    assert.equal(smiteUsesLeft(env), 0);

    assert.deepEqual(
      env.world.get(PALADIN_ID).system.spellSlotsUsed,
      ALL_SLOTS_USED,
    );
  });

  it('[AH24] каст из листа тоже предлагает «без ячейки»; «Ячейкой» — как раньше; без ячеек — сразу без ячейки', async () => {
    const env = await loadClientEnvironment(
      createPaladin({ spells: [LINKED_SMITE], smiteUses: 1 }),
      createCreature({ id: TARGET_ID }),
    );

    const port = env.ports.createSpellCasterPort(
      PALADIN_ID,
      env.ports.refuseSpellCast,
    );

    env.ports.startSpellCast(env.world.get(PALADIN_ID).spells[0], port);

    const question = lastQuestion(env);

    assert.equal(question.question, constants.SPELL_FREE_CAST_LABELS.question);

    assert.deepEqual(
      Array.from(question.options, (option) => option.label),
      ['Ячейкой', 'без ячейки: Удар паладина 1/1'],
    );

    answer(question, 'без ячейки: Удар паладина 1/1');

    // Подтверждение «Применить заклинание?» — плашкой, как у любого каста
    env.prompts.at(-1).actions[0].onClick();

    const window = env.windows.find(({ name }) => name === 'DiceRollModal');

    assert.deepEqual([...window.props.availableSpellLevels], [1]);
    assert.equal(window.props.onSpellSlotConsume, undefined);

    await rollCastWindow(env, 1);

    assert.equal(smiteUsesLeft(env), 0);

    assert.deepEqual(
      env.world.get(PALADIN_ID).system.spellSlotsUsed,
      NO_SLOTS_USED,
    );

    // «Ячейкой» — окно с кругами, как раньше
    const bySlot = await loadClientEnvironment(
      createPaladin({ spells: [LINKED_SMITE], smiteUses: 1 }),
      createCreature({ id: TARGET_ID }),
    );

    bySlot.ports.startSpellCast(
      bySlot.world.get(PALADIN_ID).spells[0],
      bySlot.ports.createSpellCasterPort(
        PALADIN_ID,
        bySlot.ports.refuseSpellCast,
      ),
    );

    answer(lastQuestion(bySlot), 'Ячейкой');
    bySlot.prompts.at(-1).actions[0].onClick();

    const slotWindow = bySlot.windows.find(
      ({ name }) => name === 'DiceRollModal',
    );

    assert.deepEqual([...slotWindow.props.availableSpellLevels], [1, 2]);
    assert.equal(slotWindow.props.spellLevelLocked, false);

    // Ячеек нет — вопроса нет, каст идёт без ячейки
    const noSlots = await loadClientEnvironment(
      createPaladin({
        spells: [LINKED_SMITE],
        smiteUses: 1,
        slotsUsed: ALL_SLOTS_USED,
      }),
      createCreature({ id: TARGET_ID }),
    );

    noSlots.ports.startSpellCast(
      noSlots.world.get(PALADIN_ID).spells[0],
      noSlots.ports.createSpellCasterPort(
        PALADIN_ID,
        noSlots.ports.refuseSpellCast,
      ),
    );

    assert.equal(lastQuestion(noSlots), undefined);
    noSlots.prompts.at(-1).actions[0].onClick();

    assert.ok(
      noSlots.windows
        .find(({ name }) => name === 'DiceRollModal')
        .props.title.endsWith(' (без ячейки: Удар паладина)'),
    );
  });

  it('[AH25] формы черты и умения класса: ресурс выбирается из ресурсов записи и переживает «открыл → сохранил»', () => {
    const smiteRef = {
      name: 'Божественная кара',
      spellId: 'divine-smite-phb',
      alwaysPrepared: true,
      freeCastCounter: 'smite-key',
    };

    const featData = {
      type: 'feat',
      grantedSpells: [smiteRef],
      counters: [
        { key: 'smite-key', name: 'Кара', max: '1', recovery: 'long' },
      ],
    };

    const grants = editors.featDataToGrants(featData);

    assert.equal(grants.grantedSpellGroups[0].freeCastCounter, 'smite-key');

    // Выбор — из ресурсов этой же записи, без ввода ключа
    assert.deepEqual(editors.buildCounterOptions(grants.counters), [
      { value: 'smite-key', label: 'Кара' },
    ]);

    assert.deepEqual(
      editors.buildFeatData(grants).grantedSpells,
      featData.grantedSpells,
    );

    // Умение класса: перечень лежит полями записи, связь — в блобе даров
    const feature = {
      key: 'paladins-smite-feature',
      name: 'Удар паладина',
      description: '',
      level: 2,
      grantedSpells: ['divine-smite-phb'],
      featData: {
        grantedSpells: [{ ...smiteRef, freeCastCounter: SMITE_COUNTER_KEY }],
      },
    };

    const editable = editors.toEditableFeature(feature);

    assert.equal(
      editable.grants.grantedSpellGroups[0].freeCastCounter,
      SMITE_COUNTER_KEY,
    );

    const built = editors.buildFeature(editable);

    assert.deepEqual(built.grantedSpells, feature.grantedSpells);

    assert.deepEqual(
      built.featData.grantedSpells,
      feature.featData.grantedSpells,
    );

    // Запись без связи — без поля и после сохранения
    const plain = editors.buildFeature(
      editors.toEditableFeature({
        ...feature,
        featData: {
          grantedSpells: [{ ...smiteRef, freeCastCounter: undefined }],
        },
      }),
    );

    assert.equal('freeCastCounter' in plain.featData.grantedSpells[0], false);
  });

  it('[AH26] связь доходит до листа выдачей и сверкой; запись без поля работает как раньше', () => {
    const feature = {
      key: 'paladins-smite-feature',
      name: 'Удар паладина',
      description: '',
      level: 2,
      classLevel: 5,
      grantedSpells: ['divine-smite-phb'],
      featData: {
        grantedSpells: [
          {
            name: 'Божественная кара',
            spellId: 'divine-smite-phb',
            alwaysPrepared: true,
            freeCastCounter: SMITE_COUNTER_KEY,
          },
        ],
      },
    };

    // Выдача умением на уровне класса
    const [source] = engine.collectGrantedSpellSourcesForClassLevel(
      [feature],
      2,
    );

    assert.equal(source.freeCastCounter, SMITE_COUNTER_KEY);

    const [granted] = engine.appendGrantedSpells(
      [],
      [engine.toResolvedGrantedSpell(source, { ...DIVINE_SMITE })],
    );

    assert.equal(granted.freeCastCounter, SMITE_COUNTER_KEY);

    // Лист, собранный до связи: сверка с записью досылает её
    const oldSheetSpell = {
      ...DIVINE_SMITE,
      grantedByFeature: 'Удар паладина',
      grantKind: 'class',
    };

    const [synced] = engine.syncClassGrantedSpells([oldSheetSpell], [feature]);

    assert.equal(synced.freeCastCounter, SMITE_COUNTER_KEY);

    // Запись без поля — лист не меняется, «без ячейки» нет
    const withoutLink = {
      ...feature,
      featData: {
        grantedSpells: [
          { ...feature.featData.grantedSpells[0], freeCastCounter: undefined },
        ],
      },
    };

    const unchanged = [oldSheetSpell];

    assert.equal(
      engine.syncClassGrantedSpells(unchanged, [withoutLink]),
      unchanged,
    );

    assert.deepEqual(
      offersFor(createPaladin({ spells: [DIVINE_SMITE], smiteUses: 1 })),
      [{ name: 'Божественная кара', levels: [1, 2] }],
    );
  });

  it('[AH20] бонусное действие, потраченное другим способом, тоже закрывает кару — без новых запретов', () => {
    const fresh = createPaladin();

    // «Слово исцеления» бонусным действием у паладина без правил хода: трата
    // пишется, кару удар уже не предлагает
    const ledger = engine.recordActionSpend(fresh, 'bonus');

    assert.ok(ledger);

    const spent = createPaladin({ effectUsage: ledger });

    assert.deepEqual(offersFor(spent), []);

    // Запись — только знание: запрета траты и каста она не даёт
    assert.equal(engine.resolveActionCostBlock(spent, 'bonus'), null);

    assert.equal(
      engine.resolveSpellCastBlock(spent, { castingTimeUnit: 'bonus-action' }),
      null,
    );
  });

  it.todo('[AH19] одно заклинание с ячейкой за ход');
});
