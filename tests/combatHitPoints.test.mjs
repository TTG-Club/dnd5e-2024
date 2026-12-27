import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { loadEntityWrites } from './helpers/combatWrite.mjs';
import {
  createActor,
  createCreature,
  createEffect,
  engine,
  withHp,
} from './scenarios/_fixtures.mjs';

/**
 * Хиты в боевом снимке: сервер берёт из снимка изменение, а не числа. Урон,
 * который он нанёс между копией клиента и записью снимка, остаётся.
 */

const MAX_HP = 200;

/**
 * Персонаж с хитами и временными хитами.
 *
 * @param {number} current - текущие хиты
 * @param {number} temp - временные хиты
 * @param {number} maximum - максимум
 * @returns {object} персонаж
 */
function heroWith(current, temp = 0, maximum = MAX_HP) {
  const hero = withHp(createActor, current, {}, maximum);

  hero.system.hitPoints.temp = temp;

  return hero;
}

/**
 * Снимок клиента: копия от основы, изменённая действием.
 *
 * @param {object} base - сущность, от которой считает клиент
 * @param {(copy: object) => void} change - действие над копией
 * @returns {object} снимок, как он приходит по сети
 */
function snapshot(base, change) {
  const copy = structuredClone(base);

  engine.recordCombatBaseline(copy, base);
  change(copy);

  return JSON.parse(JSON.stringify(engine.pickCombatState(copy)));
}

/** Удар по копии */
function strike(amount, details = {}) {
  return (copy) =>
    engine.applyTargetDamage(copy, amount, false, 'slashing', details);
}

/** Лечение копии */
const heal = (amount) => (copy) => engine.applyTargetDamage(copy, amount, true);

/** Новые хиты копии числами */
function setHitPoints(current, temp) {
  return (copy) => engine.writeEntityHitPoints(copy, { current, temp });
}

/** Хиты сущности парой */
function pointsOf(entity) {
  return [
    engine.resolveEntityCurrentHp(entity),
    engine.resolveEntityTempHp(entity),
  ];
}

function settle(server, state) {
  return new engine.Dnd5eVttSystem().settleCombatState(server, state);
}

describe('сервер нанёс урон между копией и записью', () => {
  it('каст хиты не менял — урон от падения остаётся, эффект ложится', () => {
    const base = heroWith(170);
    const server = heroWith(146);

    const state = snapshot(base, (copy) => {
      copy.activeEffects = [createEffect('Концентрация')];
    });

    assert.equal(settle(server, state).accepted, true);
    assert.deepEqual(pointsOf(server), [146, 0]);
    assert.equal(server.activeEffects.length, 1);
  });

  it('снимок без изменений хитов — «менять нечего», и хиты сервера целы', () => {
    const server = heroWith(146, 3);
    const state = snapshot(heroWith(170, 8), () => {});

    assert.equal(engine.writeCombatState(server, state), 'unchanged');
    assert.deepEqual(pointsOf(server), [146, 3]);
  });

  it('урон, лечение и временные хиты ложатся на хиты сервера', () => {
    const cases = [
      [strike(20), [146, 0], [126, 0]],
      [heal(10), [146, 0], [156, 0]],
      // Временные хиты не складываются: остаётся большее
      [setHitPoints(170, 8), [146, 5], [146, 8]],
      [setHitPoints(170, 8), [146, 12], [146, 12]],
      // Урон принимают временные хиты сервера, которых клиент не видел
      [strike(20), [146, 15], [141, 0]],
    ];

    for (const [change, before, after] of cases) {
      const server = heroWith(...before);

      settle(server, snapshot(heroWith(170), change));
      assert.deepEqual(pointsOf(server), after);
    }
  });

  it('временные хиты копии сервер уже потратил — остаток урона уходит в хиты', () => {
    const server = heroWith(170, 0);

    settle(server, snapshot(heroWith(170, 10), strike(15)));
    assert.deepEqual(pointsOf(server), [155, 0]);
  });

  it('границы: не ниже нуля и не выше максимума', () => {
    const wounded = heroWith(5);

    settle(wounded, snapshot(heroWith(170), strike(20)));
    assert.deepEqual(pointsOf(wounded), [0, 0]);

    const healed = heroWith(195);

    settle(healed, snapshot(heroWith(100), heal(50)));
    assert.deepEqual(pointsOf(healed), [MAX_HP, 0]);
  });
});

describe('хитов больше максимума', () => {
  const OVER = 30;
  const LIMIT = 20;

  /** Существо без своего максимума: им служит среднее статблока */
  function creatureOver() {
    const creature = withHp(createCreature, OVER, {}, LIMIT);

    creature.system.hitPoints = {
      average: LIMIT,
      formula: '',
      current: OVER,
    };

    return creature;
  }

  const KINDS = {
    персонаж: () => heroWith(OVER, 0, LIMIT),
    существо: creatureOver,
  };

  for (const [title, create] of Object.entries(KINDS)) {
    it(`${title} 30/20: на сервере столько же, сколько в карточке`, () => {
      for (const [amount, expected] of [
        [5, 20],
        [10, 20],
        [15, 15],
        [25, 5],
      ]) {
        const server = create();

        let card;

        settle(
          server,
          snapshot(create(), (copy) => {
            card = strike(amount)(copy).hpAfter;
          }),
        );

        assert.equal(card, expected);
        assert.equal(pointsOf(server)[0], expected, `урон ${amount}`);
      }
    });

    it(`${title} 30/20: эффект и временные хиты хитов не отнимают`, () => {
      const server = create();

      settle(
        server,
        snapshot(create(), (copy) => {
          copy.activeEffects = [createEffect('Метка')];
          setHitPoints(OVER, 5)(copy);
        }),
      );

      assert.deepEqual(pointsOf(server), [OVER, 5]);
    });
  }
});

describe('дробный урон', () => {
  it('удар 2,5 считается ударом, а хиты остаются целыми', () => {
    const server = heroWith(4, 10);

    // Временных хитов сервера копия не видела: удар принимают они
    settle(
      server,
      snapshot(heroWith(10), (copy) => {
        setHitPoints(7.5, 0)(copy);

        engine.recordDamageHit(copy, {
          amount: 2.5,
          dealt: 2.5,
          taken: 2.5,
          types: [],
          critical: false,
        });
      }),
    );

    assert.deepEqual(pointsOf(server), [4, 7]);
  });
});

describe('двойного счёта нет', () => {
  it('два снимка от одной основы складываются по разу', () => {
    const base = heroWith(100);
    const server = heroWith(100);

    settle(server, snapshot(base, strike(10)));
    settle(server, snapshot(base, strike(7)));
    assert.deepEqual(pointsOf(server), [83, 0]);

    settle(server, snapshot(base, heal(5)));
    assert.deepEqual(pointsOf(server), [88, 0]);
  });

  it('две прибавки временных хитов от одной основы не складываются', () => {
    const base = heroWith(100);
    const server = heroWith(100);

    settle(server, snapshot(base, setHitPoints(100, 8)));
    settle(server, snapshot(base, setHitPoints(100, 8)));
    assert.deepEqual(pointsOf(server), [100, 8]);
  });

  it('несколько частей в одной копии — одно изменение', () => {
    const server = heroWith(100);

    settle(
      server,
      snapshot(heroWith(100), (copy) => {
        strike(10)(copy);
        strike(5)(copy);
        heal(3)(copy);
      }),
    );

    assert.deepEqual(pointsOf(server), [88, 0]);
  });

  it('помощник записи шлёт основу, стор до ответа сервера не меняет', async () => {
    const stored = heroWith(100);

    const { changeEntityCombatState, emitted } = await loadEntityWrites({
      world: new Map([[stored.id, stored]]),
      recordCombatBaseline: engine.recordCombatBaseline,
      changesCombatState: engine.changesCombatState,
    });

    const server = heroWith(100);

    for (const amount of [10, 7]) {
      changeEntityCombatState(stored.id, (current) => {
        const copy = structuredClone(current);

        strike(amount)(copy);

        return copy;
      });
    }

    assert.deepEqual(pointsOf(stored), [100, 0]);

    for (const copy of emitted) {
      const state = engine.pickCombatState(copy);

      assert.deepEqual(state.hpBase, { current: 100, temp: 0 });
      settle(server, state);
    }

    assert.deepEqual(pointsOf(server), [83, 0]);
  });

  it('«Половина» и «Отменить» от устаревшей копии правят только свою разницу', () => {
    const base = heroWith(80);
    const server = heroWith(74);

    const record = {
      hpLost: 20,
      tempLost: 0,
    };

    settle(
      server,
      snapshot(base, (copy) => {
        const { updatedEntity } = engine.shiftRecordedDamage(
          copy,
          record,
          20,
          10,
        );

        setHitPoints(...pointsOf(updatedEntity))(copy);
      }),
    );

    assert.deepEqual(pointsOf(server), [84, 0]);

    settle(
      server,
      snapshot(heroWith(90), (copy) => {
        setHitPoints(
          ...pointsOf(
            engine.revertRecordedDamage(copy, { hpLost: 10, tempLost: 0 }),
          ),
        )(copy);
      }),
    );

    assert.deepEqual(pointsOf(server), [94, 0]);
  });
});

describe('спасброски от смерти — от хитов сервера', () => {
  const HERO_MAX = 20;

  it('сервер уже опустил до нуля — удар даёт провал', () => {
    const server = heroWith(0, 0, HERO_MAX);

    settle(server, snapshot(heroWith(15, 0, HERO_MAX), strike(5)));
    assert.equal(engine.readDeathSaves(server).failures, 1);
  });

  it('мгновенная смерть: остаток считается от хитов сервера', () => {
    const base = heroWith(15, 0, HERO_MAX);
    const fresh = heroWith(15, 0, HERO_MAX);
    const wounded = heroWith(4, 0, HERO_MAX);

    settle(fresh, snapshot(base, strike(25)));
    settle(wounded, snapshot(base, strike(25)));

    assert.equal(engine.isActorDead(fresh), false);
    assert.equal(engine.isActorDead(wounded), true);
  });

  it('временные хиты сервера приняли удар — провала нет', () => {
    const server = heroWith(0, 10, HERO_MAX);

    settle(server, snapshot(heroWith(0, 0, HERO_MAX), strike(5)));
    assert.deepEqual(pointsOf(server), [0, 5]);
    assert.equal(engine.readDeathSaves(server).failures, 0);
  });

  it('два удара в снимке: до нуля опустил второй — провала нет', () => {
    const server = heroWith(10, 0, HERO_MAX);

    settle(
      server,
      snapshot(server, (copy) => {
        strike(4)(copy);
        strike(8)(copy);
      }),
    );

    assert.equal(engine.readDeathSaves(server).failures, 0);
  });
});

describe('форма снимка', () => {
  it('старый клиент без основы — числа снимка, как есть', () => {
    const server = heroWith(146);
    const { hpBase, ...state } = snapshot(heroWith(170), strike(20));

    assert.deepEqual(hpBase, { current: 170, temp: 0 });
    settle(server, state);
    assert.deepEqual(pointsOf(server), [150, 0]);
  });

  it('негодная основа — снимок отвергнут, сущность цела', () => {
    const state = snapshot(heroWith(170), strike(20));

    for (const hpBase of [
      null,
      '170',
      { current: '170', temp: 0 },
      { current: 170 },
      { current: Number.NaN, temp: 0 },
    ]) {
      const server = heroWith(146);

      assert.equal(
        engine.writeCombatState(server, { ...state, hpBase }),
        'invalid',
      );

      assert.deepEqual(pointsOf(server), [146, 0]);
    }
  });
});
