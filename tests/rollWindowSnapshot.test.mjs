import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { describe, it } from 'vitest';

import { loadPerformRoll } from './helpers/diceRollWindow.mjs';
import { RollRefusedError } from './helpers/serverRollPorts.mjs';
import { loadHandler } from './helpers/sourceHandler.mjs';

/**
 * Пока сервер бросает кубики, цель и поля окна могут смениться, окно — закрыться,
 * а сам сервер — отказать. Бросок применяется таким, каким его начали; отказ
 * ничего не съедает; ждущий результата всегда получает ответ.
 */

const MODAL_PATH = 'src/client/ui/actor/DiceRollModal.vue';

/** Нападение на цель с КД 10 */
const ORC = { tokenId: 'token_orc', entityId: 'orc', name: 'Орк' };
const GOBLIN = { tokenId: 'token_goblin', entityId: 'goblin', name: 'Гоблин' };

/** Значение из контекста VM — обычным объектом */
const plain = (value) => JSON.parse(JSON.stringify(value));

/**
 * Окно атаки, чьи броски отвечает тест.
 *
 * @param {object} [options] - окно
 * @param {object} [options.props] - свойства окна
 * @param {object} [options.state] - состояние и порты поверх общих
 * @returns {Promise<object>} бросок, порты и журнал
 */
async function mountWindow({ props = {}, state = {} } = {}) {
  const requests = [];
  const log = [];
  const store = { selected: ORC };

  const chatStore = {
    isPrivateRoll: false,
    isGmOnlyRoll: false,
    sendMessage: (content, type, _rollData, _card, options) => {
      log.push({
        kind: 'chat',
        content,
        type,
        gmOnly: chatStore.isGmOnlyRoll || options?.gmOnly === true,
      });

      return 'message';
    },
  };

  const ports = {
    console: { error: () => {} },
    props: {
      open: true,
      rollLabel: 'Меч',
      attackerId: 'hero',
      attackModifier: 5,
      onCancel: () => log.push({ kind: 'cancel' }),
      ...props,
    },
    hasAttackRoll: { value: true },
    targetAc: { value: 10 },
    targetStore: {
      get targetActorId() {
        return store.selected?.entityId ?? null;
      },
      get targetName() {
        return store.selected?.name ?? null;
      },
      getTargetFlags: () => new Set(),
    },
    chatStore,
    diceRollerStore: { enable3dDice: false, isDiceBoxReady: false },
    rollOnServer: (formula) =>
      new Promise((resolve, reject) => {
        requests.push({
          formula,
          answer: (total, value = total) =>
            resolve({
              formula,
              total,
              dice: [{ sides: 20, values: [value], dropped: [] }],
              serverRollIds: [`id-${requests.length}`],
            }),
          refuse: () => reject(new RollRefusedError('Слишком часто')),
        });
      }),
    dispatchAttackRollTriggers: (attackerId, { targetIds, rollMode }) => {
      log.push({
        kind: 'spend',
        targetId: targetIds[0],
        rollMode,
      });

      return {
        attackerId,
        targetIds,
        held: new Map(),
      };
    },
    reportAttackRoll: (_attackerId, targetIds, rollMode) =>
      log.push({ kind: 'report', targetIds: [...targetIds], rollMode }),
    damageWorldEntity: (entityId, amount, _isHealing, damageType) => {
      log.push({ kind: 'damage', entityId, amount, damageType });

      return {
        result: { actorName: entityId, hpBefore: 20, hpAfter: 20 - amount },
        consequences: {},
      };
    },
    buildCombatChatOptions: () => ({}),
    sendDamageToChat: () => {},
    waitForAttackDisplay: () => Promise.resolve(),
    DICE_ROLL_LOG_PREFIX: 'test',
    DICE_ROLL_LABELS: { targetFallback: 'цель' },
    ...state,
  };

  return {
    performRoll: await loadPerformRoll(ports),
    ports,
    requests,
    log,
    store,
  };
}

/** Даёт отработать промисам броска */
function settle() {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

describe('снимок окна', () => {
  it('цель, режим и бонус сменили во время броска — урон, расход и отчёт идут по прежним', async () => {
    const { performRoll, ports, requests, log, store } = await mountWindow({
      props: { damageType: 'slashing' },
      state: {
        effectiveFormula: { value: '1к8+3' },
        resolvedDamageType: { value: 'slashing' },
        attackRollMode: { value: 'advantage' },
        bonusValue: { value: 2 },
      },
    });

    const rolling = performRoll();

    assert.equal(requests[0].formula, '2к20kh1+7');

    store.selected = GOBLIN;
    ports.targetAc.value = 30;
    ports.attackRollMode.value = 'disadvantage';
    ports.bonusValue.value = -10;
    ports.effectiveFormula.value = '9к9';
    ports.resolvedDamageType.value = 'fire';

    requests[0].answer(17, 10);
    await settle();
    assert.equal(requests[1].formula, '1к8+3', 'урон прежней атаки');
    requests[1].answer(8);
    await rolling;

    assert.deepEqual(plain(log.filter(({ kind }) => kind !== 'chat')), [
      { kind: 'spend', targetId: 'orc', rollMode: 'advantage' },
      { kind: 'damage', entityId: 'orc', amount: 8, damageType: 'slashing' },
      { kind: 'report', targetIds: ['orc'], rollMode: 'advantage' },
    ]);

    assert.equal(store.selected, GOBLIN, 'новый выбор игрока не тронут');
  });

  it('части урона: цель, круг, видимость и обработчик — с момента нажатия', async () => {
    const applied = [];

    const { performRoll, ports, requests, log, store } = await mountWindow({
      props: {
        spellLevel: 1,
        spellScalingDice: '1к6',
        onSpellSlotConsume: (level) => log.push({ kind: 'slot', level }),
      },
      state: {
        hasAttackRoll: { value: false },
        hasSpellCast: { value: true },
        selectedSpellLevel: { value: 3 },
        rollType: { value: 'gm' },
        rollDamageParts: {
          value: [
            {
              formula: '1к6',
              type: 'fire',
              isHealing: false,
              applySlotScaling: true,
            },
          ],
        },
      },
    });

    ports.rollOnRollParts.value = (parts, _attack, targetId) =>
      applied.push({
        targetId,
        formulas: parts.map(({ formula }) => formula),
        hidden: ports.chatStore.isGmOnlyRoll,
      });

    const rolling = performRoll();

    ports.selectedSpellLevel.value = 1;
    ports.rollType.value = 'public';
    store.selected = GOBLIN;

    ports.rollOnRollParts.value = () =>
      assert.fail('обработчик другого набора');

    assert.deepEqual(plain(log), [], 'ячейка цела, пока кубики не брошены');
    requests[0].answer(9);
    await rolling;

    assert.deepEqual(plain(log), [{ kind: 'slot', level: 3 }]);

    assert.deepEqual(plain(applied), [
      { targetId: 'orc', formulas: ['1к6+2к6'], hidden: true },
    ]);

    assert.equal(ports.chatStore.isGmOnlyRoll, false, 'переключатель вернулся');
  });

  it.each([
    [
      'урон без броска атаки — в первую урон-часть',
      { hasAttackRoll: false, healing: [true, false, false] },
      ['1к6', '1к6+5', '1к6'],
    ],
    [
      'лечение — в первую часть',
      { hasAttackRoll: false, healing: [true, true] },
      ['1к6+5', '1к6'],
    ],
    [
      'атака — в бросок атаки, урон прежний',
      { hasAttackRoll: true, healing: [false] },
      ['1к6'],
    ],
  ])(
    '«Доп. бонус» окна: %s',
    async (_name, { hasAttackRoll, healing }, expected) => {
      const applied = [];

      const { performRoll, ports, requests } = await mountWindow({
        state: {
          hasAttackRoll: { value: hasAttackRoll },
          bonusValue: { value: 5 },
          rollDamageParts: {
            value: healing.map((isHealing) => ({
              formula: '1к6',
              type: 'fire',
              isHealing,
            })),
          },
        },
      });

      ports.rollOnRollParts.value = (parts) =>
        applied.push(...parts.map(({ formula }) => formula));

      const rolling = performRoll();

      for (let index = 0; index < healing.length + 1; index += 1) {
        requests[index]?.answer(15);
        // Следующий бросок окно просит после ответа на прежний

        await settle();
      }

      await rolling;
      assert.deepEqual(plain(applied), expected);
    },
  );

  it('скрытую атаку потратило другое окно, пока сервер бросал, — её костей в уроне нет', async () => {
    const shown = [];

    const { performRoll, requests } = await mountWindow({
      props: {
        sneakAttack: { isSpent: () => true, spend: () => assert.fail() },
      },
      state: {
        rollDamageParts: {
          value: [
            { formula: '1к4', type: 'piercing', isHealing: false },
            {
              formula: '3к6',
              type: 'piercing',
              isHealing: false,
              sneakAttack: true,
            },
          ],
        },
        showRolledParts: (_snapshot, parts) => {
          shown.push(...parts.map(({ part }) => part.formula));

          return Promise.resolve();
        },
      },
    });

    const rolling = performRoll();

    requests[0].answer(15, 10);
    await settle();
    requests[1].answer(2);
    requests[2].answer(9);
    await rolling;
    await settle();

    assert.deepEqual(shown, ['1к4']);
  });

  for (const { title, targetDc, expected } of [
    {
      title: 'формула со Сл — проверка (перезарядка): выбранную цель не бьёт',
      targetDc: 5,
      expected: [],
    },
    {
      title: 'формула без Сл — урон: достаётся выбранной цели',
      targetDc: undefined,
      expected: [{ kind: 'damage', entityId: 'orc', amount: 4 }],
    },
  ]) {
    it(title, async () => {
      const { performRoll, requests, log } = await mountWindow({
        props: { formula: '1к6', attackModifier: undefined, targetDc },
        state: {
          hasAttackRoll: { value: false },
          rollFormula: { value: '1к6' },
          effectiveFormula: { value: '1к6' },
        },
      });

      const rolling = performRoll();

      await settle();
      requests[0].answer(4);
      await rolling;

      assert.deepEqual(
        plain(log.filter((entry) => entry.kind === 'damage')),
        expected,
      );
    });
  }

  it('поля окна гаснут одной рамкой, пока идёт бросок', () => {
    const modal = readFileSync(MODAL_PATH, 'utf8');

    assert.match(modal, /<fieldset\s+:disabled="areFieldsLocked"/u);
  });
});

describe('отказ сервера', () => {
  it('ничего не съедает: окно открыто, повтор бросает заново и один раз платит', async () => {
    let paid = 0;

    const { performRoll, ports, requests, log } = await mountWindow({
      props: {
        beforeRoll: () => {
          paid = 1;

          return true;
        },
      },
    });

    const first = performRoll();

    requests[0].refuse();
    await first;

    assert.equal(ports.isOpen.value, true);
    assert.equal(ports.hasRolled.value, false);
    assert.equal(ports.isRollRefused.value, true);
    assert.equal(ports.resumableAttempt.value, null, 'ничего ещё не выпало');
    assert.deepEqual(log, []);

    ports.bonusValue.value = 1;

    const second = performRoll();

    assert.equal(
      requests[1].formula,
      '1к20+6',
      'поля окна можно было поменять',
    );

    requests[1].answer(3, 2);
    await second;

    assert.equal(paid, 1);
    assert.equal(ports.isOpen.value, false);
    assert.ok(log.every(({ kind }) => kind !== 'cancel'));
  });

  it('отказ на уроне: попадание остаётся прежним, повтор бросает только урон', async () => {
    const { performRoll, ports, requests, log, store } = await mountWindow({
      props: { beforeRoll: () => true },
      state: { effectiveFormula: { value: '1к8' } },
    });

    const first = performRoll();

    requests[0].answer(18, 13);
    await settle();
    requests[1].refuse();
    await first;

    assert.equal(ports.isOpen.value, true);
    assert.notEqual(ports.resumableAttempt.value, null);
    assert.deepEqual(log, [], 'попадание не показано, ничего не потрачено');

    store.selected = GOBLIN;
    ports.props.beforeRoll = () => assert.fail('второй раз не платят');

    const second = performRoll();

    await settle();
    assert.equal(requests.length, 3, 'к20 заново не бросается');
    assert.equal(requests[2].formula, '1к8');
    requests[2].answer(6);
    await second;

    assert.equal(log.find(({ kind }) => kind === 'damage').entityId, 'orc');
    assert.equal(ports.isOpen.value, false);
  });

  it('ход и заряд тратятся вместе с применением: отказ сервера их не трогает', async () => {
    const { performRoll, ports, requests, log } = await mountWindow({
      props: {
        beforeRoll: () => true,
        commitRoll: () => {
          log.push({ kind: 'commit' });

          return true;
        },
      },
      state: { effectiveFormula: { value: '1к8' } },
    });

    const first = performRoll();

    requests[0].answer(18, 13);
    await settle();
    assert.deepEqual(log, [], 'пока летят кубики, ничего не потрачено');
    requests[1].refuse();
    await first;
    assert.deepEqual(log, []);

    const second = performRoll();

    await settle();
    requests[2].answer(6);
    await second;

    assert.equal(log[0].kind, 'commit', 'расход — раньше эффектов броска');
    assert.equal(log.filter(({ kind }) => kind === 'commit').length, 1);
    assert.equal(ports.isOpen.value, false);
  });

  it('платить стало нечем, пока летели кубики: ничего не применено, перебросить нельзя', async () => {
    let canPay = false;

    const { performRoll, ports, requests, log } = await mountWindow({
      props: { commitRoll: () => canPay },
    });

    const first = performRoll();

    requests[0].answer(3, 2);
    await first;

    assert.deepEqual(log, []);
    assert.equal(ports.isOpen.value, true);
    assert.equal(ports.hasRolled.value, false);

    canPay = true;
    await performRoll();

    assert.equal(requests.length, 1, 'выпавшее осталось прежним');
    assert.ok(log.some(({ kind }) => kind === 'spend'));
    assert.equal(ports.isOpen.value, false);
  });

  it('платить нечем, а окно уже закрыли — ждущий узнаёт об отмене', async () => {
    const { performRoll, ports, requests, log } = await mountWindow({
      props: { commitRoll: () => false },
    });

    const rolling = performRoll();

    ports.props.open = false;
    requests[0].answer(3, 2);
    await rolling;

    assert.deepEqual(plain(log), [{ kind: 'cancel' }]);
  });

  it('окно закрыли, пока сервер думал: отказ доходит до ждущего отменой', async () => {
    const { performRoll, ports, requests, log } = await mountWindow();
    const rolling = performRoll();

    // Закрытие во время броска молчит: бросок ещё может состояться
    ports.props.open = false;
    ports.notifyCancel();
    assert.deepEqual(log, []);

    requests[0].refuse();
    await rolling;

    assert.deepEqual(plain(log), [{ kind: 'cancel' }]);
  });

  it('окно убрали со страницы — то же самое', async () => {
    const { performRoll, ports, requests, log } = await mountWindow();
    const rolling = performRoll();

    ports.isUnmounted = true;
    requests[0].refuse();
    await rolling;

    assert.deepEqual(plain(log), [{ kind: 'cancel' }]);
  });
});

describe('скрытый бросок', () => {
  it('набор урона «или» и строка об исходе без броска игрокам не видны', async () => {
    const { performRoll, ports, log } = await mountWindow({
      props: { skipRoll: true },
      state: {
        rollType: { value: 'gm' },
        activeDamageVariant: {
          value: { onSelect: () => assert.fail('строку увидели бы все') },
        },
      },
    });

    await performRoll();

    const sendWindowText = await loadHandler(
      MODAL_PATH,
      'sendWindowText',
      ports,
    );

    sendWindowText('Спасбросок — успех засчитан');
    assert.equal(log[0].gmOnly, true);
  });
});
