import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import {
  createCreature,
  createEffect,
  engine,
} from './scenarios/_fixtures.mjs';

/**
 * Кто бросает за цель: нажавший, владелец цели или мастер. Существо мастера
 * при касте игрока бросает мастер, а без мастера — сервер.
 */

describe('кто бросает за цель', () => {
  it('своя цель — сам нажавший', () => {
    assert.equal(engine.resolveRollAddressee(['p1'], 'p1', false), 'self');
  });

  it('цель другого игрока — её владельцы, и у мастера тоже', () => {
    assert.equal(engine.resolveRollAddressee(['p2'], 'p1', false), 'owners');
    assert.equal(engine.resolveRollAddressee(['p2'], 'gm', true), 'owners');
  });

  it('существо без владельцев: игрок — мастеру, мастер — сам', () => {
    assert.equal(engine.resolveRollAddressee([], 'p1', false), 'gm');
    assert.equal(engine.resolveRollAddressee([], 'gm', true), 'self');
  });

  it('владельцы — только мастера: игрок просит мастера, мастер бросает сам', () => {
    const isGameMasterId = (ownerId) => ownerId === 'gm';

    assert.equal(
      engine.resolveRollAddressee(['gm'], 'p1', false, isGameMasterId),
      'gm',
    );

    assert.equal(
      engine.resolveRollAddressee(['gm2'], 'gm', true, (id) => id === 'gm2'),
      'self',
    );

    // Есть и игрок-владелец — запрос владельцам, как раньше
    assert.equal(
      engine.resolveRollAddressee(['gm', 'p2'], 'p1', false, isGameMasterId),
      'owners',
    );
  });

  it('неизвестный нажавший не считается владельцем', () => {
    assert.equal(engine.resolveRollAddressee([], null, false), 'gm');
    assert.equal(engine.resolveRollAddressee(['p1'], null, false), 'owners');
  });
});

describe('спасбросок за мастера на сервере', () => {
  /**
   * Волк с Ловкостью 15 (+2) и скрытым именем.
   *
   * @returns {object} существо
   */
  function hiddenWolf() {
    const wolf = createCreature({
      name: 'Тайный волк',
      token: { showName: false },
    });

    engine.normalizeCreature(wolf);
    wolf.system.abilities.dexterity = 15;

    return wolf;
  }

  /**
   * Подменяет кость к20 на время сценария.
   *
   * @param {number} natural - выпавшее значение
   * @param {() => unknown} run - сценарий
   * @returns {unknown} итог сценария
   */
  function withD20(natural, run) {
    const original = Math.random;

    Math.random = () => (natural - 1) / 20;

    try {
      return run();
    } finally {
      Math.random = original;
    }
  }

  const SAVE_REQUEST = {
    entityId: 'creature_wolf',
    payload: {
      kind: engine.SAVING_THROW_REQUEST_KIND,
      ability: 'dexterity',
      dc: 15,
      againstMagic: true,
      sourceName: 'Огненный шар',
    },
    reason: 'noRecipient',
  };

  it('бросок по своей сущности, ответ в форме результата спасброска', () => {
    const wolf = hiddenWolf();

    const answer = withD20(10, () =>
      engine.answerSavingThrowOnServer(wolf, SAVE_REQUEST),
    );

    assert.deepEqual(answer.result, {
      roll: 10,
      modifier: 2,
      total: 12,
      passed: false,
    });

    assert.deepEqual(
      engine.parseSavingThrowResult(answer.result),
      answer.result,
    );
  });

  it('в чат — публичное имя и причина, настоящее имя не уходит', () => {
    const wolf = hiddenWolf();

    const answer = withD20(18, () =>
      engine.answerSavingThrowOnServer(
        wolf,
        { ...SAVE_REQUEST, reason: 'timeout' },
        { resolveAmbientEffects: () => [] },
      ),
    );

    assert.ok(!answer.chatSummary.includes('Тайный волк'));
    assert.ok(answer.chatSummary.includes(engine.HIDDEN_ENTITY_NAME));
    assert.match(answer.chatSummary, /Огненный шар/u);

    assert.match(
      answer.chatSummary,
      /успех\. Ведущий не ответил — бросил сервер$/u,
    );
  });

  it('чужая нагрузка — система не отвечает', () => {
    assert.equal(
      engine.answerSavingThrowOnServer(hiddenWolf(), {
        ...SAVE_REQUEST,
        payload: { kind: 'abilityCheck' },
      }),
      undefined,
    );
  });

  it('хук системы отвечает тем же', () => {
    const system = new engine.Dnd5eVttSystem();

    const answer = withD20(3, () =>
      system.answerRollRequestOnServer(hiddenWolf(), SAVE_REQUEST),
    );

    assert.equal(answer.result.roll, 3);
    assert.equal(answer.result.passed, false);
  });

  it('ауры окружения от ядра учитываются в броске', () => {
    const wolf = hiddenWolf();

    // Аура чужой фишки: автопровал спасбросков Ловкости
    const aura = createEffect('aura_curse', {
      flags: ['save.autoFail.dexterity'],
    });

    const withAura = withD20(18, () =>
      engine.answerSavingThrowOnServer(wolf, SAVE_REQUEST, {
        resolveAmbientEffects: () => [aura],
      }),
    );

    const withoutAura = withD20(18, () =>
      engine.answerSavingThrowOnServer(wolf, SAVE_REQUEST, {
        resolveAmbientEffects: () => [],
      }),
    );

    assert.equal(withoutAura.result.passed, true);
    assert.equal(withAura.result.passed, false);
    assert.ok(!withAura.chatSummary.includes('без учёта аур'));
  });

  it('старое ядро без окружения — бросок без аур, и чат это говорит', () => {
    const answer = withD20(10, () =>
      engine.answerSavingThrowOnServer(hiddenWolf(), SAVE_REQUEST),
    );

    assert.match(answer.chatSummary, /без учёта аур/u);
  });
});

describe('кто решает спасбросок без броска', () => {
  it('законный адресат и мастер — да, инициатор-игрок за адресата — нет', () => {
    assert.equal(engine.mayDecideSaveWithoutRoll(false, false), true);
    assert.equal(engine.mayDecideSaveWithoutRoll(false, true), true);
    assert.equal(engine.mayDecideSaveWithoutRoll(true, true), true);
    assert.equal(engine.mayDecideSaveWithoutRoll(true, false), false);
  });
});

describe('ответ на запрос спасброска', () => {
  it('противоречивый засчитанный исход не принимается', () => {
    const base = { roll: 0, modifier: 0, total: 0 };

    assert.equal(
      engine.parseSavingThrowResult({
        ...base,
        passed: true,
        forced: 'failure',
      }),
      null,
    );

    assert.equal(
      engine.parseSavingThrowResult({
        ...base,
        passed: false,
        forced: 'success',
      }),
      null,
    );

    assert.deepEqual(
      engine.parseSavingThrowResult(
        engine.buildForcedSavingThrowResult('failure'),
      ),
      engine.buildForcedSavingThrowResult('failure'),
    );
  });

  it('ключ действия: одна область — один ключ, разные действия — разные', () => {
    const fireball = {
      ability: 'dexterity',
      dc: 15,
      sourceName: 'Огненный шар',
    };

    assert.equal(
      engine.buildSaveRequestBatchKey('p1', fireball),
      engine.buildSaveRequestBatchKey('p1', { ...fireball }),
    );

    assert.notEqual(
      engine.buildSaveRequestBatchKey('p1', fireball),
      engine.buildSaveRequestBatchKey('p2', fireball),
    );

    assert.notEqual(
      engine.buildSaveRequestBatchKey('p1', fireball),
      engine.buildSaveRequestBatchKey('p1', {
        ...fireball,
        sourceName: 'Гром',
      }),
    );
  });
});
