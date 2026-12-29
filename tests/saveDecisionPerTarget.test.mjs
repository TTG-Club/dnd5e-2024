import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { loadHandler } from './helpers/sourceHandler.mjs';
import { createActor, engine, withHp } from './scenarios/_fixtures.mjs';

/**
 * Решение по спасброску — отдельно за каждую цель: бросить, засчитать успех
 * или провал без броска, отказаться. Отказ по цели прерывает цепочку только
 * для неё, остальные цели получают свои исходы.
 */

const singlePath = 'src/client/composables/useSpellResolution.ts';

/** Огненный шар: спасбросок Ловкости, половина урона на успехе */
const FIREBALL = {
  name: 'Огненный шар',
  saveType: 'dexterity',
  activeEffects: [],
};

/**
 * Настоящий разбор целей с запрошенными спасбросками: исходы спасбросков
 * подменены, применение (`applyPreparedTarget`) записывает, кому что легло.
 *
 * @param {Map<string, object | null>} saves - исход спасброска по цели
 * @param {Map<string, object | null>} [effectSaves] - исход спасбросков эффектов
 * @returns {Promise<{ run: Function, applied: object[], summaries: string[] }>} разбор и записи применённого
 */
async function loadResolver(saves, effectSaves = new Map()) {
  const applied = [];
  const summaries = [];

  const ports = {
    console,
    RESOLUTION_LOG_PREFIX: '[test]',
    isSaveAbility: (value) => typeof value === 'string' && value !== 'none',
    targetNeedsSpellSave: () => true,
    resolveSavingThrowsForTargets: () => Promise.resolve(saves),
    getSpellSaveCondition: () => undefined,
    createSpellSaveCover: () => () => undefined,
    isSpellRoll: () => true,
    describeSpellSaveSource: () => ({}),
    resolveEffectSaves: ({ entity }) =>
      Promise.resolve(
        effectSaves.has(entity.id) ? effectSaves.get(entity.id) : new Map(),
      ),
    prepareTarget: (entity, context, { saveResult }) =>
      Promise.resolve({ entity, context, saveResult }),
    applyPreparedTarget: ({ entity, context, saveResult }) => {
      const passed = saveResult?.passed ?? false;

      const damage = passed
        ? Math.floor(context.damageTotal / 2)
        : context.damageTotal;

      applied.push({ id: entity.id, damage, save: saveResult });

      return { actorId: entity.id, damageApplied: damage };
    },
    sendSingleTargetSummary: () => summaries.push('single'),
    sendAoeSummary: () => summaries.push('aoe'),
  };

  for (const name of [
    'prepareTargetsTogether',
    'settlePreparedTarget',
    'processTargetsTogether',
  ]) {
    ports[name] = await loadHandler(singlePath, name, ports);
  }

  const run = await loadHandler(
    singlePath,
    'processTargetsWithResolvedSaves',
    ports,
  );

  return { run, applied, summaries };
}

const CONTEXT = {
  spell: FIREBALL,
  damageTotal: 24,
  spellSaveDC: 15,
  casterId: 'caster',
};

/**
 * Цели по именам.
 *
 * @param {string[]} ids - идентификаторы
 * @returns {object[]} цели
 */
const targetsOf = (ids) => ids.map((id) => ({ id, name: id }));

describe('исход на цель, а не «всё или ничего»', () => {
  it('бросок-успех, засчитанный провал, отказ — три разных исхода', async () => {
    const { run, applied, summaries } = await loadResolver(
      new Map([
        ['a', { roll: 14, modifier: 2, total: 16, passed: true }],
        ['b', engine.buildForcedSavingThrowResult('failure')],
        ['c', null],
      ]),
    );

    const results = await run(targetsOf(['a', 'b', 'c']), CONTEXT, true);

    assert.deepEqual(
      applied.map(({ id, damage }) => `${id}:${damage}`),
      ['a:12', 'b:24'],
      'успех — половина, засчитанный провал — полный, отказ — ничего',
    );

    assert.equal(applied[1].save.forced, 'failure');
    assert.equal(results.length, 2);
    assert.deepEqual(summaries, ['aoe']);
  });

  it('засчитанный успех даёт половину урона, как брошенный', async () => {
    const { run, applied } = await loadResolver(
      new Map([['a', engine.buildForcedSavingThrowResult('success')]]),
    );

    await run(targetsOf(['a']), CONTEXT, true);

    assert.deepEqual(
      applied.map(({ damage }) => damage),
      [12],
    );
  });

  it('отказ по всем целям — никому ничего, сводки нет', async () => {
    const { run, applied, summaries } = await loadResolver(
      new Map([
        ['a', null],
        ['b', null],
      ]),
    );

    // Массив из VM-контекста — сравниваем длину, а не прототип
    assert.equal((await run(targetsOf(['a', 'b']), CONTEXT, true)).length, 0);
    assert.deepEqual(applied, []);
    assert.deepEqual(summaries, []);
  });

  it('отказ от спасброска эффекта выключает только эту цель', async () => {
    const { run, applied } = await loadResolver(
      new Map([
        ['a', { roll: 3, modifier: 2, total: 5, passed: false }],
        ['b', { roll: 3, modifier: 2, total: 5, passed: false }],
      ]),
      new Map([['b', null]]),
    );

    await run(targetsOf(['a', 'b']), CONTEXT, true);

    assert.deepEqual(
      applied.map(({ id }) => id),
      ['a'],
    );
  });
});

describe('серверные пути: отказ и засчитанный исход по цели', () => {
  const SPEC = {
    effectName: 'Ядовитое облако',
    ability: 'constitution',
    dc: 13,
    againstMagic: true,
  };

  /**
   * Ответ на запрос.
   *
   * @param {unknown} result - ответ адресата
   * @returns {object} исход запроса
   */
  const answered = (result) => ({
    status: 'answered',
    result,
    respondedByUserId: 'player',
  });

  it('отказ адресата отменяет срабатывание только для этой цели', () => {
    const hero = withHp(createActor, 30);

    const acquisition = engine.settleEffectSaveOutcome(
      hero,
      SPEC,
      answered(engine.SAVING_THROW_DECLINED_ANSWER),
    );

    assert.equal(acquisition.status, 'cancelled');
    assert.match(acquisition.note, /срабатывание отменено/u);
  });

  it('засчитанный провал идёт как брошенный провал, с пометкой', () => {
    const hero = withHp(createActor, 30);

    const acquisition = engine.settleEffectSaveOutcome(
      hero,
      SPEC,
      answered(engine.buildForcedSavingThrowResult('failure')),
    );

    assert.equal(acquisition.status, 'rolled');
    assert.equal(acquisition.save.passed, false);
    assert.equal(acquisition.save.forced, 'failure');
  });

  it('сводка честно пишет «засчитан без броска», без нулевых костей', () => {
    const summary = engine.formatEffectsSummary(
      'Гримли',
      'в начале хода',
      [],
      [
        {
          effectName: 'Ядовитое облако',
          ability: 'constitution',
          dc: 13,
          roll: 0,
          total: 0,
          passed: true,
          forced: 'success',
        },
      ],
      (save) => (save.passed ? 'успех' : 'провал'),
    );

    assert.match(summary, /успех засчитан без броска — успех/u);
    assert.ok(!summary.includes('[0]'));
  });
});
