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
  withHp,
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
          attack: context.attack,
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
    'afterHitStrikeSnapshot',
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
 * @param {string} [overrides.chatMessageId] - карточка броска удара в чате
 */
function reportStrike(
  env,
  { critical = false, landed = true, attackType = 'melee', chatMessageId } = {},
) {
  env.ports.offerAfterHitSpells(PALADIN_ID, {
    attack: {
      attackerId: PALADIN_ID,
      targetIds: [TARGET_ID],
      held: new Map(),
      landed,
      ...(chatMessageId ? { chatMessageId } : {}),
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
    resolveCriticalDamageFormula: engine.resolveCriticalDamageFormula,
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

/** Умение класса, выдающее весь список заклинаний паладина */
const CLASS_LIST_FEATURE = 'Сотворение заклинаний';

/** Умение «Удар паладина» */
const SMITE_FEATURE = 'Удар паладина';

/** «Божественная кара» компендиума — без полей листа */
const COMPENDIUM_SMITE = (() => {
  const {
    prepared: _prepared,
    alwaysPrepared: _alwaysPrepared,
    ...entry
  } = DIVINE_SMITE;

  return entry;
})();

/** Выдача кары списком класса «весь сразу»: готовить надо, связи нет */
const LIST_GRANT = {
  spell: COMPENDIUM_SMITE,
  featureName: CLASS_LIST_FEATURE,
  grantKind: 'class',
};

/** Выдача кары «Ударом паладина»: без подготовки и со связью с ресурсом */
const SMITE_GRANT = {
  spell: COMPENDIUM_SMITE,
  featureName: SMITE_FEATURE,
  alwaysPrepared: true,
  grantKind: 'class',
  freeCastCounter: SMITE_COUNTER_KEY,
};

/**
 * Умение «Удар паладина» на листе паладина 5 уровня — как его видит сверка.
 *
 * @param {string | null} [counterKey] - связь в записи умения; null — связи нет
 * @returns {object} умение
 */
function smiteFeature(counterKey = SMITE_COUNTER_KEY) {
  return {
    key: 'paladins-smite-feature',
    name: SMITE_FEATURE,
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
          ...(counterKey ? { freeCastCounter: counterKey } : {}),
        },
      ],
    },
  };
}

/**
 * Подписи вариантов вопроса после попадания у паладина с этими заклинаниями.
 *
 * @param {object[]} spells - заклинания листа
 * @returns {Promise<string[]>} подписи
 */
async function afterHitLabels(spells) {
  const env = await loadClientEnvironment(
    createPaladin({ spells, smiteUses: 1 }),
    createCreature({ id: TARGET_ID }),
  );

  reportStrike(env);

  return Array.from(lastQuestion(env).options, (option) => option.label);
}

/**
 * Подписи вопроса «чем платить» при касте из листа.
 *
 * @param {object[]} spells - заклинания листа
 * @returns {Promise<string[]>} подписи
 */
async function sheetCastLabels(spells) {
  const env = await loadClientEnvironment(
    createPaladin({ spells, smiteUses: 1 }),
    createCreature({ id: TARGET_ID }),
  );

  env.ports.startSpellCast(
    env.world.get(PALADIN_ID).spells[0],
    env.ports.createSpellCasterPort(PALADIN_ID, env.ports.refuseSpellCast),
  );

  return Array.from(lastQuestion(env)?.options ?? [], (option) => option.label);
}

describe('связь «без ячейки», когда кара уже на листе из другого источника', () => {
  it('[AH27] кара из списка класса, «Удар паладина» выдал её повторно — связь есть, «без ячейки» после попадания и из листа', async () => {
    const fromList = engine.appendGrantedSpells([], [LIST_GRANT]);
    const spells = engine.appendGrantedSpells(fromList, [SMITE_GRANT]);

    // Запись одна и остаётся за списком класса
    assert.equal(spells.length, 1);

    const [smite] = spells;

    assert.equal(smite.grantedByFeature, CLASS_LIST_FEATURE);
    assert.equal(smite.alwaysPrepared, true);

    assert.deepEqual(smite.borrowedFreeCast, [
      { featureName: SMITE_FEATURE, counterKey: SMITE_COUNTER_KEY },
    ]);

    assert.ok((await afterHitLabels(spells)).includes(FREE_OPTION));

    assert.deepEqual(await sheetCastLabels(spells), [
      'Ячейкой',
      'без ячейки: Удар паладина 1/1',
    ]);
  });

  it('[AH28] лист, собранный до правки (кара из списка, подготовка взаймы, связи нет), получает связь при сверке', async () => {
    const oldSheetSpell = {
      ...COMPENDIUM_SMITE,
      id: 'spell_old',
      prepared: true,
      alwaysPrepared: true,
      grantedByFeature: CLASS_LIST_FEATURE,
      grantKind: 'class',
      borrowedPreparation: { sources: [SMITE_FEATURE], wasPrepared: false },
    };

    const [synced] = engine.syncClassGrantedSpells(
      [oldSheetSpell],
      [smiteFeature()],
    );

    assert.deepEqual(synced.borrowedFreeCast, [
      { featureName: SMITE_FEATURE, counterKey: SMITE_COUNTER_KEY },
    ]);

    assert.deepEqual(synced.borrowedPreparation, {
      sources: [SMITE_FEATURE],
      wasPrepared: false,
    });

    assert.ok((await afterHitLabels([synced])).includes(FREE_OPTION));

    // Повторная сверка ничего не меняет — цикл записи листа обрывается
    const again = [synced];

    assert.equal(engine.syncClassGrantedSpells(again, [smiteFeature()]), again);

    // Автор снял связь в записи умения — сверка снимает её и с листа
    const [unlinked] = engine.syncClassGrantedSpells(
      [synced],
      [smiteFeature(null)],
    );

    assert.equal('borrowedFreeCast' in unlinked, false);
    assert.equal(unlinked.alwaysPrepared, true);
  });

  it('[AH29] потеря умения снимает связь и подготовку взаймы, кара из списка остаётся', async () => {
    const spells = engine.appendGrantedSpells(
      engine.appendGrantedSpells([], [LIST_GRANT]),
      [SMITE_GRANT],
    );

    const [left] = engine.removeGrantedSpellsByFeatureNames(spells, [
      SMITE_FEATURE,
    ]);

    assert.equal(left.grantedByFeature, CLASS_LIST_FEATURE);
    assert.equal('borrowedFreeCast' in left, false);
    assert.equal('borrowedPreparation' in left, false);
    assert.equal(left.alwaysPrepared, false);

    const prepared = { ...left, prepared: true };

    assert.equal(
      (await afterHitLabels([prepared])).includes(FREE_OPTION),
      false,
    );
  });

  it('[AH30] порядок источников не важен: сначала умение, потом список — связь та же', async () => {
    const listFirst = engine.appendGrantedSpells(
      engine.appendGrantedSpells([], [LIST_GRANT]),
      [SMITE_GRANT],
    );

    const featureFirst = engine.appendGrantedSpells(
      engine.appendGrantedSpells([], [SMITE_GRANT]),
      [LIST_GRANT],
    );

    // И одним пакетом в любом порядке
    const batchFeatureFirst = engine.appendGrantedSpells(
      [],
      [SMITE_GRANT, LIST_GRANT],
    );

    const batchListFirst = engine.appendGrantedSpells(
      [],
      [LIST_GRANT, SMITE_GRANT],
    );

    for (const spells of [
      listFirst,
      featureFirst,
      batchFeatureFirst,
      batchListFirst,
    ]) {
      assert.equal(spells.length, 1);

      assert.deepEqual(engine.listSpellFreeCastCounters(spells[0]), [
        SMITE_COUNTER_KEY,
      ]);

      assert.equal(spells[0].alwaysPrepared, true);
      assert.ok((await afterHitLabels(spells)).includes(FREE_OPTION));
    }
  });

  it('[AH31] два источника с разными ресурсами: оба помнятся, предлагается первый непустой', () => {
    const otherKey = 'other-smite';

    const spells = engine.appendGrantedSpells(
      engine.appendGrantedSpells(engine.appendGrantedSpells([], [LIST_GRANT]), [
        SMITE_GRANT,
      ]),
      [
        {
          ...SMITE_GRANT,
          featureName: 'Другое умение',
          freeCastCounter: otherKey,
        },
      ],
    );

    assert.deepEqual(engine.listSpellFreeCastCounters(spells[0]), [
      SMITE_COUNTER_KEY,
      otherKey,
    ]);

    const paladin = createPaladin({ spells, smiteUses: 0 });

    paladin.system.classCounters.push({
      counterKey: otherKey,
      classKey: 'paladin',
      name: 'Другое',
      current: 1,
      max: 1,
      recovery: 'long',
    });

    // Первый пуст — предлагается второй
    assert.equal(
      engine.resolveSpellFreeCast(paladin, spells[0])?.counterKey,
      otherKey,
    );

    // Снято первое умение — второе остаётся
    const [left] = engine.removeGrantedSpellsByFeatureNames(spells, [
      SMITE_FEATURE,
    ]);

    assert.deepEqual(engine.listSpellFreeCastCounters(left), [otherKey]);
  });

  it('[AH32] правка умения на листе (снять и выдать заново) переносит связь, данную взаймы', () => {
    const spells = engine.appendGrantedSpells(
      engine.appendGrantedSpells([], [LIST_GRANT]),
      [SMITE_GRANT],
    );

    const carried = engine.collectCarriedFeatureSpells(
      spells,
      SMITE_FEATURE,
      'Удар паладина (правка)',
    );

    const reissued = engine.appendGrantedSpells(
      engine.removeGrantedSpellsByFeatureNames(spells, [SMITE_FEATURE]),
      carried,
    );

    assert.deepEqual(reissued[0].borrowedFreeCast, [
      { featureName: 'Удар паладина (правка)', counterKey: SMITE_COUNTER_KEY },
    ]);
  });
});

/** Карточка броска удара мечом в чате */
const STRIKE_MESSAGE_ID = 'message_strike';

/** Хиты цели в проверке записи урона */
const TARGET_HP = 60;

/**
 * Наносит цели урон части, как его наносит разбор, и собирает запись урона
 * для кнопок под ним — тем же правилом записи, что у удара.
 *
 * @param {object} entity - цель до урона
 * @param {object} part - брошенная часть: формула, итог, кости, крит, тип
 * @param {string} label - чем нанесён урон
 * @returns {{ entity: object, record: object }} цель после урона и запись
 */
function dealRecordedPart(entity, part, label) {
  const updated = structuredClone(entity);
  const details = { critical: part.critical };

  const result = engine.applyTargetDamage(
    updated,
    part.total,
    false,
    part.type,
    details,
  );

  const record = engine.buildSingleTargetDamageRecord({
    label,
    formula: part.formula,
    damageType: part.type,
    targetId: entity.id,
    result,
    details,
    roll: { total: part.total, values: part.values },
  });

  return { entity: updated, record };
}

/**
 * Формула, которую окно броска покажет до броска, — настоящим вычислением
 * окна.
 *
 * @param {object} props - свойства окна
 * @returns {Promise<string>} показанная формула
 */
async function shownFormula(props) {
  const ports = {
    props,
    computed: (getter) => ({
      get value() {
        return getter();
      },
    }),
    rollFormulaDisplay: { value: props.formulaDisplay },
    effectiveFormula: { value: props.formula },
    rollFormula: { value: props.formula },
    hasAttackRoll: { value: false },
    currentConditionalBonuses: { value: { damageBonus: 0, attackBonus: 0 } },
    resolveCriticalDamageFormula: engine.resolveCriticalDamageFormula,
    buildAttackFormula: engine.buildAttackFormula,
  };

  const displayFormula = await loadHandler(MODAL_PATH, 'displayFormula', ports);

  return displayFormula.value;
}

describe('урон «после попадания» в карточке удара и окно броска', () => {
  it('[AH33] итог кары дописывается в карточку удара своей записью урона: «Отменить» возвращает ровно урон кары, «Не крит» снимает только её удвоенные кости', async () => {
    const env = await loadClientEnvironment(
      createPaladin(),
      createCreature({ id: TARGET_ID }),
    );

    reportStrike(env, { critical: true, chatMessageId: STRIKE_MESSAGE_ID });
    answer(findQuestion(env), 'Божественная кара — 1-й круг');
    await rollCastWindow(env, 1);

    // Разбор кары получает карточку удара: итог ложится туда дополнением с
    // записью урона (под ним кнопки), а не отдельной карточкой без кнопок.
    // Израсходованного ударом и его Скрытой атаки в снимке нет — отмена кары
    // их не вернёт
    const [smiteHit] = env.resolved;

    assert.equal(smiteHit.attack.chatMessageId, STRIKE_MESSAGE_ID);
    assert.equal(smiteHit.attack.attackerId, PALADIN_ID);
    assert.deepEqual([...smiteHit.attack.targetIds], [TARGET_ID]);
    assert.equal(smiteHit.attack.held.size, 0);
    assert.equal(smiteHit.attack.sneakAttackTurn, undefined);

    const [smitePart] = smiteHit.parts;

    assert.equal(smitePart.formula, '4к8');
    assert.equal(smitePart.critical, true);

    // Записи удара и кары — отдельные: у каждой свои кнопки
    const sword = dealRecordedPart(
      withHp(createCreature, TARGET_HP, { id: TARGET_ID }),
      {
        formula: '2d6+3',
        total: 20,
        values: [4, 2, 5, 6],
        critical: true,
        type: 'slashing',
      },
      'Длинный меч',
    );

    // Кара: 4к8 по криту — первая пара обычные кости, вторая — кости крита
    const smite = dealRecordedPart(
      sword.entity,
      {
        formula: smitePart.formula,
        total: 26,
        values: [8, 7, 6, 5],
        critical: true,
        type: smitePart.type,
      },
      smiteHit.spell.name,
    );

    assert.equal(
      engine.resolveEntityCurrentHp(smite.entity),
      TARGET_HP - 20 - 26,
    );

    assert.equal(engine.supportsDamageModes(smite.record), true);

    // «Отменить урон» кары — цели возвращается ровно урон кары
    const reverted = engine.revertRecordedDamage(
      smite.entity,
      smite.record.targets[0],
    );

    assert.equal(engine.resolveEntityCurrentHp(reverted), TARGET_HP - 20);

    // «Не крит» под уроном кары — остаётся 2к8 (8 + 7), урон меча прежний
    const notCritical = engine.changeRecordedDamageModes(
      smite.entity,
      smite.record,
      smite.record.targets[0],
      { ...engine.readDamageModes(smite.record), critical: false },
      true,
    );

    assert.equal(
      engine.resolveEntityCurrentHp(notCritical.updatedEntity),
      TARGET_HP - 20 - 15,
    );

    assert.equal(sword.record.targets[0].hpLost, 20);
    assert.equal(sword.record.critical, true);
  });

  it('[AH34] без карточки удара и при касте из листа — итог отдельной карточкой, как раньше', async () => {
    const env = await loadClientEnvironment(
      createPaladin(),
      createCreature({ id: TARGET_ID }),
    );

    reportStrike(env);
    answer(findQuestion(env), 'Божественная кара — 1-й круг');
    await rollCastWindow(env, 1);

    assert.equal(env.resolved[0].attack, undefined);

    const sheet = await loadClientEnvironment(
      createPaladin(),
      createCreature({ id: TARGET_ID }),
    );

    sheet.ports.openSpellCastWindow(
      sheet.world.get(PALADIN_ID).spells[0],
      sheet.ports.createSpellCasterPort(
        PALADIN_ID,
        sheet.ports.refuseSpellCast,
      ),
    );

    await rollCastWindow(sheet, 1);

    assert.equal(sheet.resolved[0].attack, undefined);
  });

  it('[AH35] окно броска кары по критическому удару показывает то же, что бросает: 4к8, а не 2к8', async () => {
    const critical = await loadClientEnvironment(
      createPaladin(),
      createCreature({ id: TARGET_ID }),
    );

    reportStrike(critical, { critical: true });
    answer(findQuestion(critical), 'Божественная кара — 1-й круг');

    const window = critical.windows.find(
      ({ name }) => name === 'DiceRollModal',
    );

    const shown = await shownFormula(window.props);
    const rolled = await rollCastWindow(critical, 1);

    assert.equal(shown, '4к8');
    assert.equal(countD8([shown]), countD8(rolled));
    assert.ok(window.props.title.endsWith(' (критическое попадание)'));

    // Без крита — как было: 2к8
    const plain = await loadClientEnvironment(
      createPaladin(),
      createCreature({ id: TARGET_ID }),
    );

    reportStrike(plain);
    answer(findQuestion(plain), 'Божественная кара — 1-й круг');

    const plainWindow = plain.windows.find(
      ({ name }) => name === 'DiceRollModal',
    );

    assert.equal(await shownFormula(plainWindow.props), '2к8');

    // Лечение и вычет крит не удваивает — одно правило с броском
    assert.equal(engine.resolveCriticalDamageFormula('2к8', true, true), '2к8');
    assert.equal(engine.resolveCriticalDamageFormula('-1к8', true), '-1к8');
  });
});
