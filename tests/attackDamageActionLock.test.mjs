import assert from 'node:assert/strict';

import { beforeEach, describe, it } from 'vitest';

import { loadClientModules } from './helpers/clientModules.mjs';
import {
  createActor,
  createCreature,
  engine,
  withHp,
} from './scenarios/_fixtures.mjs';

/**
 * Кнопки под уроном в чате ждут кубиков сервера. Пока они ждут, урон не должен
 * измениться дважды: замок у кнопок один, а карточка, которую успели поменять,
 * действие прекращает.
 */

const MAX_HP = 40;

/** Приложение глазами кнопок */
const host = { world: new Map(), messages: [], rolls: [], replaced: [] };

const chatStore = {
  get messages() {
    return host.messages;
  },
  getSocket: () => ({}),
  replaceFollowUp: (messageId, followUpId, replacement) => {
    host.replaced.push({ messageId, followUpId, replacement });

    return true;
  },
};

const modules = await loadClientModules(
  `export * from './src/client/composables/attackDamageActions.ts';`,
  {
    '@/stores/chatStore': { useChatStore: () => chatStore },
    '@/stores/diceRollerStore': {
      useDiceRollerStore: () => ({
        checkFormula: () => {},
        requestRolls: (formulas) =>
          new Promise((resolve) => {
            host.rolls.push({
              formulas,
              answer: (total) =>
                resolve({
                  ok: true,
                  rolls: formulas.map((formula) => ({
                    formula,
                    total,
                    details: '',
                    dice: [{ sides: 8, values: [total], dropped: [] }],
                    serverRollIds: ['roll'],
                  })),
                }),
            });
          }),
      }),
    },
    '@/stores/worldStore': {
      useWorldStore: () => ({
        isGM: true,
        currentUser: { id: 'gm' },
        currentUserRestrictions: {},
      }),
    },
    '@/stores/initiativeStore': {
      useInitiativeStore: () => ({ encounter: null }),
    },
    '@/shared_ui/composables': {
      usePermissions: () => ({ hasPermission: { value: () => true } }),
    },
    '@/core/entityUtils': {
      emitEntityCombatState: (_socket, entity) => {
        host.world.set(entity.id, entity);
      },
      collectWorldEntities: () => [...host.world.values()],
      findEntityInWorld: (_world, id) => host.world.get(id),
    },
    'stores/systemToastStore': {
      useSystemToastStore: () => ({ add: () => {} }),
    },
    'stores/systemDataStore': {},
  },
);

/** Удар мечом на 8: цель потеряла 8 хитов */
const RECORD = {
  label: 'Меч',
  critical: false,
  sourceId: 'hero',
  parts: [
    {
      formula: '1к8',
      types: ['slashing'],
      roll: engine.describeDamagePartRoll({
        formula: '1к8',
        total: 8,
        values: [8],
        critical: false,
      }),
    },
  ],
  targets: [
    {
      entityId: 'orc',
      name: 'Орк',
      hpLost: 8,
      tempLost: 0,
      contributions: [{ part: 0, scale: 1 }],
      totals: { normal: 8 },
    },
  ],
};

/** Сообщение с дополнением об уроне и контекст кнопки под ним */
function createCard(id) {
  const followUp = {
    id,
    type: 'text',
    content: '',
    timestamp: 0,
    kind: engine.ATTACK_DAMAGE_FOLLOW_UP_KIND,
    payload: engine.serializeAttackDamageRecord(RECORD),
  };

  const message = {
    id: `message-${id}`,
    authorId: 'gm',
    followUps: [followUp],
  };

  host.messages = [message];

  return { message, followUp };
}

const hpOf = (id) => engine.resolveEntityCurrentHp(host.world.get(id));

/** Даёт отработать промисам кнопки */
function settle() {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

beforeEach(() => {
  const orc = withHp(createCreature, MAX_HP, { id: 'orc', name: 'Орк' });

  engine.writeEntityHitPoints(orc, { current: MAX_HP - 8, temp: 0 });

  Object.assign(host, {
    world: new Map([
      ['orc', orc],
      ['hero', createActor({ id: 'hero' })],
    ]),
    rolls: [],
    replaced: [],
  });
});

describe('кнопки под уроном атаки', () => {
  it('«Крит» ждёт кубиков — «Отменить» в это время пропускается', async () => {
    const card = createCard('crit-then-revert');

    modules.toggleAttackDamageCritical(card);
    await settle();
    assert.equal(host.rolls.length, 1);

    modules.revertAttackDamage(card);
    await settle();
    assert.equal(hpOf('orc'), MAX_HP - 8, 'отмена не прошла мимо замка');

    host.rolls[0].answer(5);
    await settle();
    assert.equal(hpOf('orc'), MAX_HP - 13);
    assert.equal(host.replaced.length, 1);
  });

  it('два быстрых «Отменить» возвращают хиты один раз', async () => {
    const card = createCard('double-revert');

    // Раненая цель: второй возврат был бы виден
    engine.writeEntityHitPoints(host.world.get('orc'), {
      current: 10,
      temp: 0,
    });

    modules.revertAttackDamage(card);
    await settle();
    modules.revertAttackDamage(card);
    await settle();

    assert.equal(hpOf('orc'), 18);
    assert.equal(host.replaced.length, 1);
  });

  it('карточку поменяли, пока сервер бросал, — действие прекращается', async () => {
    const card = createCard('changed');

    modules.toggleAttackDamageCritical(card);
    await settle();

    host.messages = [
      {
        ...card.message,
        followUps: [
          {
            ...card.followUp,
            kind: engine.ATTACK_DAMAGE_REVERTED_FOLLOW_UP_KIND,
          },
        ],
      },
    ];

    host.rolls[0].answer(5);
    await settle();

    assert.equal(hpOf('orc'), MAX_HP - 8);
    assert.deepEqual(host.replaced, []);
  });

  it('сообщение удалили — урон не трогается', async () => {
    const card = createCard('deleted');

    modules.toggleAttackDamageCritical(card);
    await settle();
    host.messages = [];
    host.rolls[0].answer(5);
    await settle();

    assert.equal(hpOf('orc'), MAX_HP - 8);
  });
});
