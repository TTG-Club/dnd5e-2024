import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { createCreature, engine } from './scenarios/_fixtures.mjs';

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
      engine.answerSavingThrowOnServer(wolf, {
        ...SAVE_REQUEST,
        reason: 'timeout',
      }),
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
});
