import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { loadTargetEffectResolution } from './helpers/targetEffectResolution.mjs';
import {
  createCreature,
  createEffect,
  engine,
  saveOutcome,
  withHp,
} from './scenarios/_fixtures.mjs';

/**
 * Один спасбросок на несколько эффектов и порог провала — «Ручной арбалет
 * дроу»: провал — отравлен, провал на 5 или больше — ещё и без сознания.
 */

const SAVE_DC = 12;

const TARGET_HP = 20;

const SAVE = { ability: 'constitution', dc: SAVE_DC, onSuccess: 'negate' };

const POISONED = createEffect('Отравленный', {
  id: 'poisoned',
  effectTarget: 'target',
  conditionKey: 'poisoned',
  applySave: SAVE,
});

const UNCONSCIOUS = createEffect('Бессознательный', {
  id: 'unconscious',
  effectTarget: 'target',
  conditionKey: 'unconscious',
  applySave: { ...SAVE, shared: true, failBy: 5 },
});

/**
 * Удар с эффектами целиком: спасброски и наложение.
 *
 * @param {object[]} effects - эффекты действия
 * @param {object} save - исход каждого спасброска
 * @param {object} action - поля действия и его спасбросок
 * @param {object} action.spell - поля псевдо-заклинания
 * @param {object} action.landingSave - спасбросок самого действия
 * @returns {Promise<object>} сколько бросали и что легло
 */
async function strike(effects, save, { spell = {}, landingSave } = {}) {
  const rolls = [];

  const resolution = await loadTargetEffectResolution(engine, {
    resolveSavingThrowForTarget: (target) => {
      rolls.push(target);

      return Promise.resolve(save);
    },
  });

  const input = {
    spell: {
      id: 'action',
      name: 'Ручной арбалет дроу',
      saveType: 'none',
      activeEffects: effects,
      ...spell,
    },
    entity: createCreature(),
    spellSaveDC: SAVE_DC,
    casterId: 'creature_drow',
  };

  const saves = await resolution.resolveEffectSaves(input);

  const { effects: landedEffects } = resolution.collectTargetEffects(
    input,
    landingSave,
    saves,
  );

  return {
    rolls,
    // Копия: массив из песочницы загрузчика строгому сравнению не равен
    landed: Array.from(landedEffects, (effect) => effect.id),
  };
}

/**
 * Проваленный спасбросок с итогом.
 *
 * @param {number} total - итог
 * @returns {object} исход
 */
function failed(total) {
  return { roll: total, modifier: 0, total, passed: false };
}

describe('общий спасбросок эффектов', () => {
  it.each([
    [12, true, []],
    [11, false, ['poisoned']],
    [8, false, ['poisoned']],
    [7, false, ['poisoned', 'unconscious']],
  ])('итог %i: один бросок решает оба эффекта', async (total, passed, ids) => {
    const { rolls, landed } = await strike([POISONED, UNCONSCIOUS], {
      ...failed(total),
      passed,
    });

    assert.equal(rolls.length, 1);
    assert.deepEqual(landed, ids);
  });

  it('порядок эффектов не важен: бросок идёт от основного', async () => {
    const { rolls } = await strike([UNCONSCIOUS, POISONED], failed(7));

    assert.equal(rolls.length, 1);
    assert.equal(rolls[0].againstCondition, 'poisoned');
  });

  it('без отметки каждый эффект бросает сам, как раньше', async () => {
    const separate = { ...UNCONSCIOUS, applySave: SAVE };
    const { rolls } = await strike([POISONED, separate], failed(7));

    assert.equal(rolls.length, 2);
  });

  it('другая Сл или характеристика — другой бросок', async () => {
    const other = {
      ...UNCONSCIOUS,
      applySave: { ...UNCONSCIOUS.applySave, ability: 'wisdom' },
    };

    const { rolls } = await strike([POISONED, other], failed(7));

    assert.equal(rolls.length, 2);
  });

  it('присоединяется только один непомеченный эффект', () => {
    const groups = engine.groupEffectsBySharedSave(
      [POISONED, { ...POISONED, id: 'other' }, UNCONSCIOUS],
      SAVE_DC,
    );

    assert.deepEqual(
      groups.map((group) => group.map((effect) => effect.id)),
      [['poisoned', 'unconscious'], ['other']],
    );
  });

  it('у действия свой спасбросок — эффект решает он', async () => {
    const options = { spell: { saveType: 'constitution' } };

    const weak = await strike([UNCONSCIOUS], failed(1), {
      ...options,
      landingSave: failed(8),
    });

    const strong = await strike([UNCONSCIOUS], failed(1), {
      ...options,
      landingSave: failed(7),
    });

    assert.equal(weak.rolls.length + strong.rolls.length, 0);
    assert.deepEqual(weak.landed, []);
    assert.deepEqual(strong.landed, ['unconscious']);
  });

  it('быстрый путь без окон тоже бросает один раз', async () => {
    let rolls = 0;

    const { rollEffectSaves } = await loadTargetEffectResolution(engine, {
      rollSavingThrow: () => {
        rolls += 1;

        return failed(7);
      },
    });

    const saves = rollEffectSaves({
      spell: { saveType: 'none', activeEffects: [POISONED, UNCONSCIOUS] },
      entity: createCreature(),
      spellSaveDC: SAVE_DC,
      casterId: 'creature_drow',
    });

    assert.equal(rolls, 1);
    assert.equal(saves.size, 2);
  });
});

describe('порог провала', () => {
  it('засчитанный без броска провал порога не достигает', () => {
    assert.ok(
      engine.missesSaveFailThreshold(
        { failBy: 5 },
        { total: 0, passed: false, forced: 'failure' },
        SAVE_DC,
      ),
    );
  });

  it('действует и при входе в зону', () => {
    const zoneEffect = {
      ...UNCONSCIOUS,
      effectTarget: undefined,
      areaTrigger: 'enter',
    };

    const enter = (total) =>
      engine.applyEntryEffect(
        createCreature(),
        zoneEffect,
        saveOutcome(false, { dc: SAVE_DC, total }),
      ).statusApplied;

    assert.equal(enter(8), false);
    assert.equal(enter(7), true);
  });

  it('сон ложится на уже отравленную цель и уходит вместе с ядом', () => {
    const system = new engine.Dnd5eVttSystem();

    const sleep = {
      ...UNCONSCIOUS,
      triggers: [
        {
          id: 'trigger_poison_end',
          event: 'conditionLost',
          conditionKey: 'poisoned',
          actions: [{ type: 'removeSelf' }],
        },
      ],
    };

    const target = withHp(createCreature, TARGET_HP, {
      activeEffects: [{ ...POISONED, id: 'first_poison' }],
    });

    const settle = (activeEffects) => {
      const { accepted } = system.settleCombatState(target, {
        hpCurrent: TARGET_HP,
        hpTemp: 0,
        activeEffects,
      });

      assert.equal(accepted, true);

      return Array.from(target.activeEffects, (effect) => effect.id);
    };

    // Новое отравление заменило прежнее — цель отравлена без перерыва
    assert.deepEqual(
      settle(
        engine.mergeAppliedEffects(target.activeEffects, [
          { ...POISONED, id: 'second_poison' },
          sleep,
        ]),
      ),
      ['second_poison', sleep.id],
    );

    // Яд вылечили — сон кончается с ним
    assert.deepEqual(settle([sleep]), []);
  });

  it('поля переживают разбор, а негодный порог выбрасывается один', () => {
    const [kept, broken] = [
      UNCONSCIOUS,
      {
        ...UNCONSCIOUS,
        id: 'broken',
        applySave: { ...SAVE, shared: 'да', failBy: 0 },
      },
    ].map((stored) => engine.ActiveEffectSchema.parse(stored));

    assert.equal(kept.applySave.shared, true);
    assert.equal(kept.applySave.failBy, 5);
    assert.equal(broken.applySave.shared, undefined);
    assert.equal(broken.applySave.failBy, undefined);
    assert.equal(broken.applySave.dc, SAVE_DC);
  });

  it('сводка называет общий бросок и порог', () => {
    const summary = engine.describeEffectScenario(
      UNCONSCIOUS,
      'creatureAction',
    );

    assert.match(summary, /общий с другими эффектами/);
    assert.match(summary, /Провал на 5 или больше — /);
  });
});
