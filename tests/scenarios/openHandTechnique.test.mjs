import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import {
  CELL_SIZE,
  createActor,
  createCreature,
  createRequestRoll,
  createToken,
  engine,
  GRID,
  MIN_ROLL,
  PLAYER_ID,
  withHp,
  withRandom,
} from './_fixtures.mjs';
import { openHandTechnique } from './openHandTechniqueEffect.mjs';

/**
 * «Техника Открытой ладони» монаха (2024) одним эффектом: при попадании
 * ударом из запаса «Шквала ударов» владелец выбирает ОДИН из трёх приёмов
 * одним вопросом. Эффект записан так, как его сохраняет редактор системы и
 * как его должна отдавать мастерская сайта. Проверяется серверный путь
 * броска атаки: событие клиента → `handleClientEvent` → вопрос → ответ.
 */

/** Монах */
const MONK_ID = 'actor_monk';

/** Цель удара */
const WOLF_ID = 'creature_wolf';

/** Вид атаки безоружного удара, как его шлёт окно броска */
const UNARMED_KINDS = ['melee', 'unarmed'];

/**
 * Монах с эффектом, Мудростью 16 и ресурсами листа.
 *
 * @param {object[]} effects - эффекты
 * @param {object[]} classCounters - счётчики листа
 * @returns {object} монах
 */
function createMonk(effects, classCounters = []) {
  const monk = withHp(createActor, 30, {
    id: MONK_ID,
    name: 'Монах',
    activeEffects: effects,
  });

  monk.system.abilities.wisdom = 16;
  monk.system.classCounters = classCounters;

  return monk;
}

/**
 * Сцена: монах и волк вплотную, вопросы — двойнику ядра.
 *
 * @param {object} monk - монах
 * @param {object} wolf - волк
 * @returns {object} контекст ядра, запросы и перемещения
 */
function createScene(monk, wolf) {
  const asked = createRequestRoll();
  const moves = [];

  const entities = new Map([
    [monk.id, monk],
    [wolf.id, wolf],
  ]);

  const context = {
    getEntity: (entityId) => entities.get(entityId),
    canControl: () => true,
    requestRoll: asked.requestRoll,
    isInCombat: () => true,
    getActiveTurnActorId: () => MONK_ID,
    getSceneSurroundings: (entity) =>
      entity.id === MONK_ID
        ? {
            token: createToken(MONK_ID, 0, 0),
            gridSettings: GRID,
            neighbors: [{ token: createToken(WOLF_ID, 1, 0), entity: wolf }],
          }
        : null,
    moveToken: (tokenId, position) => moves.push({ tokenId, position }),
  };

  return { asked, moves, context };
}

/**
 * Событие клиента: монах бьёт волка безоружным ударом.
 *
 * @param {object} options - попал ли и из запаса ли «Шквала»
 * @param {boolean} [options.landed] - попал ли
 * @param {boolean} [options.flurry] - удар из запаса
 * @returns {object} событие `system:client-event`
 */
function strikeEvent({ landed = true, flurry = true } = {}) {
  return engine.buildAttackRollEvent(
    MONK_ID,
    [WOLF_ID],
    'normal',
    landed,
    false,
    false,
    { kinds: UNARMED_KINDS, flurry },
  );
}

/**
 * Ответ владельца: выбранный вариант вопроса.
 *
 * @param {string} optionId - ключ ответа
 * @returns {object} исход запроса
 */
function answered(optionId) {
  return {
    status: 'answered',
    result: { optionId },
    respondedByUserId: PLAYER_ID,
  };
}

/**
 * Ключ ответа варианта в вопросе.
 *
 * @param {string} variantId - id варианта
 * @returns {string} ключ ответа
 */
function variantOption(variantId) {
  return `${engine.TRIGGER_VARIANT_QUESTION.optionPrefix}${variantId}`;
}

/**
 * Удар монаха на сервере с ответом владельца; спасбросок волк бросает сам —
 * единицей (провал).
 *
 * @param {object} scene - сцена
 * @param {object} monk - монах
 * @param {object} wolf - волк
 * @param {object} event - событие удара
 * @param {object | undefined} reply - ответ на вопрос; нет — вопрос висит
 * @returns {Promise<object[]>} вопросы, заданные этим ударом
 */
async function strike(scene, monk, wolf, event, reply) {
  const before = scene.asked.requests.length;
  const system = new engine.Dnd5eVttSystem();
  const results = system.handleClientEvent(event, scene.context);
  const questions = scene.asked.requests.slice(before);

  if (questions.length === 0 || reply === undefined) {
    return questions;
  }

  scene.asked.answer(reply);

  const [deferred] = results.flatMap((result) => result.deferred ?? []);
  const outcome = (await deferred.resolution)(monk);

  for (const nested of outcome.deferred ?? []) {
    const apply = await nested.resolution;

    if (apply) {
      withRandom([MIN_ROLL], () => apply(wolf));
    }
  }

  return questions;
}

/**
 * Эффекты волка с отметками и состояниями.
 *
 * @param {object} wolf - волк
 * @returns {object[]} эффекты
 */
function wolfEffects(wolf) {
  return wolf.activeEffects ?? [];
}

describe('[US43–US50] Техника Открытой ладони — варианты «на выбор»', () => {
  it('[US43] образец проходит схему эффекта без потерь', () => {
    const effect = openHandTechnique();
    const [parsed] = engine.ActiveEffectsArraySchema.parse([effect]);

    assert.deepEqual(parsed.triggers, effect.triggers);
  });

  it('[US44] один вопрос с тремя вариантами и «Не применять»; «Сбить с ног» — «Ничком» с механикой шаблона, остальное нет', async () => {
    const monk = createMonk([openHandTechnique()]);
    const wolf = withHp(createCreature, 30, { id: WOLF_ID });
    const scene = createScene(monk, wolf);

    const questions = await strike(
      scene,
      monk,
      wolf,
      strikeEvent(),
      answered(variantOption('topple')),
    );

    assert.equal(questions.length, 1, 'один вопрос');
    assert.equal(questions[0].entityId, MONK_ID, 'спрашивают владельца монаха');

    assert.deepEqual(
      questions[0].payload.options.map((option) => option.label),
      ['Спутать', 'Оттолкнуть', 'Сбить с ног', 'Не применять'],
    );

    const prone = wolfEffects(wolf).find(
      (effect) => effect.conditionKey === 'prone',
    );

    assert.ok(prone, 'провал — «Ничком»');

    assert.deepEqual(
      prone.flags,
      engine.buildConditionActiveEffect('prone').flags,
      'механика шаблона «Ничком»',
    );

    assert.equal(scene.moves.length, 0, 'не толкает');

    assert.ok(
      !wolfEffects(wolf).some((effect) => effect.tag === 'open-hand-addle'),
      'не путает',
    );
  });

  it('[US45] «Спутать» — отметка с запретом провоцированных атак до начала хода цели, без спасброска', async () => {
    const monk = createMonk([openHandTechnique()]);
    const wolf = withHp(createCreature, 30, { id: WOLF_ID });
    const scene = createScene(monk, wolf);

    await strike(
      scene,
      monk,
      wolf,
      strikeEvent(),
      answered(variantOption('addle')),
    );

    const addled = wolfEffects(wolf).find(
      (effect) => effect.tag === 'open-hand-addle',
    );

    assert.ok(addled, 'отметка на цели');
    assert.equal(addled.duration.turnAnchor, 'carrier', 'ход носителя — цели');
    assert.equal(addled.duration.turnTiming, 'start');

    assert.ok(
      engine
        .resolveActorStats(wolf)
        .activeFlags.has('actions.noOpportunityAttack'),
    );

    assert.ok(
      !wolfEffects(wolf).some((effect) => effect.conditionKey === 'prone'),
    );

    assert.equal(scene.moves.length, 0);
  });

  it('[US46] «Оттолкнуть» — спасбросок Силы, толчок от монаха на 15 футов', async () => {
    const monk = createMonk([openHandTechnique()]);
    const wolf = withHp(createCreature, 30, { id: WOLF_ID });
    const scene = createScene(monk, wolf);

    await strike(
      scene,
      monk,
      wolf,
      strikeEvent(),
      answered(variantOption('push')),
    );

    assert.equal(scene.moves.length, 1);
    assert.equal(scene.moves[0].tokenId, `token_${WOLF_ID}`);

    assert.equal(
      scene.moves[0].position.x,
      4 * CELL_SIZE,
      'на три клетки дальше от монаха',
    );

    assert.equal(wolfEffects(wolf).length, 0, 'больше ничего');

    // Запись сайта с `from: "source"`: у своего эффекта носителя наложивший —
    // сам монах, и толчок тот же. `subject` однозначнее: это носитель всегда
    const fromSource = openHandTechnique();

    fromSource.triggers[0].variants[1].actions[0].from = 'source';

    const sourceMonk = createMonk([fromSource]);
    const sourceWolf = withHp(createCreature, 30, { id: WOLF_ID });
    const sourceScene = createScene(sourceMonk, sourceWolf);

    await strike(
      sourceScene,
      sourceMonk,
      sourceWolf,
      strikeEvent(),
      answered(variantOption('push')),
    );

    assert.equal(sourceScene.moves[0]?.position.x, 4 * CELL_SIZE);
  });

  it('[US47] отказ и молчание — ничего, ни лимит, ни цена не тратятся', async () => {
    const effect = openHandTechnique();
    const [trigger] = effect.triggers;

    trigger.limit = { max: 1, per: 'turn' };

    trigger.variants[2].pay = [
      { kind: 'counter', counter: 'focus', amount: '1' },
    ];

    const monk = createMonk(
      [effect],
      [{ counterKey: 'focus', classKey: 'monk', current: 2, max: 2 }],
    );

    const wolf = withHp(createCreature, 30, { id: WOLF_ID });
    const scene = createScene(monk, wolf);

    for (const reply of [
      answered(engine.EFFECT_PROMPT_CONFIRM.no),
      { status: 'timeout' },
    ]) {
      const questions = await strike(scene, monk, wolf, strikeEvent(), reply);

      assert.equal(questions.length, 1, 'вопрос снова: лимит не потрачен');
    }

    assert.equal(wolfEffects(wolf).length, 0);
    assert.equal(monk.system.classCounters[0].current, 2, 'цена не списана');

    // Согласие тратит и цену выбранного варианта, и лимит «раз в ход»
    await strike(
      scene,
      monk,
      wolf,
      strikeEvent(),
      answered(variantOption('topple')),
    );

    assert.equal(monk.system.classCounters[0].current, 1);

    assert.equal(
      (await strike(scene, monk, wolf, strikeEvent(), undefined)).length,
      0,
      'лимит на срабатывание, а не на вариант',
    );
  });

  it('[US48] удар не из запаса «Шквала» и промах — вопроса нет; два удара из запаса — вопрос на каждый', async () => {
    const monk = createMonk([openHandTechnique()]);
    const wolf = withHp(createCreature, 30, { id: WOLF_ID });
    const scene = createScene(monk, wolf);

    for (const event of [
      strikeEvent({ flurry: false }),
      strikeEvent({ landed: false }),
    ]) {
      assert.equal(
        (await strike(scene, monk, wolf, event, undefined)).length,
        0,
      );
    }

    for (const variantId of ['addle', 'topple']) {
      assert.equal(
        (
          await strike(
            scene,
            monk,
            wolf,
            strikeEvent(),
            answered(variantOption(variantId)),
          )
        ).length,
        1,
        'у умения лимита нет',
      );
    }
  });

  it('[US49] вариант с ценой без ресурса и вариант с ложным условием в вопрос не попадают; не осталось ни одного — вопроса нет', async () => {
    const effect = openHandTechnique();
    const [, push, topple] = effect.triggers[0].variants;

    effect.triggers[0].variants = [
      { ...push, pay: [{ kind: 'counter', counter: 'focus', amount: '1' }] },
      { ...topple, condition: 'target.hp.value <= (target.hp.max / 2)' },
      effect.triggers[0].variants[0],
    ];

    const broke = [
      { counterKey: 'focus', classKey: 'monk', current: 0, max: 2 },
    ];

    const monk = createMonk([effect], broke);
    const wolf = withHp(createCreature, 30, { id: WOLF_ID });
    const scene = createScene(monk, wolf);

    const [question] = await strike(
      scene,
      monk,
      wolf,
      strikeEvent(),
      undefined,
    );

    assert.deepEqual(
      question.payload.options.map((option) => option.label),
      ['Спутать', 'Не применять'],
    );

    // Раненый волк — условие варианта выполнено
    const bloodied = withHp(createCreature, 10, { id: WOLF_ID }, 30);
    const second = createScene(createMonk([effect], broke), bloodied);

    const [again] = await strike(
      second,
      createMonk([effect], broke),
      bloodied,
      strikeEvent(),
      undefined,
    );

    assert.deepEqual(
      again.payload.options.map((option) => option.label),
      ['Сбить с ног', 'Спутать', 'Не применять'],
    );

    // Без бесплатного варианта предложить нечего
    const onlyPaid = structuredClone(effect);

    onlyPaid.triggers[0].variants = onlyPaid.triggers[0].variants.slice(0, 2);

    const lonely = createMonk([onlyPaid], broke);
    const third = createScene(lonely, wolf);

    assert.equal(
      (await strike(third, lonely, wolf, strikeEvent(), undefined)).length,
      0,
    );
  });

  it('[US50] клиент сам такое срабатывание не выполняет, событие удара несёт попадание и запас «Шквала»', () => {
    const monk = createMonk([openHandTechnique()]);

    assert.equal(
      engine.isClientAttackRollTrigger(monk.activeEffects[0].triggers[0]),
      false,
    );

    assert.equal(engine.hasServerAttackRollTriggers(monk, 'attacker'), true);

    const event = strikeEvent();

    assert.equal(event.landed, true);
    assert.equal(event.flurry, true);
    assert.deepEqual(event.kinds, UNARMED_KINDS);
    assert.equal(engine.runAttackRollTriggers(monk, 'attacker').changed, false);
  });
});
