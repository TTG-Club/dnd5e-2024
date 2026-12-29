import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { loadClientModules } from './helpers/clientModules.mjs';
import { loadHandler } from './helpers/sourceHandler.mjs';
import {
  createActor,
  createCreature,
  createEffect,
  engine,
  withHp,
} from './scenarios/_fixtures.mjs';

/**
 * Хуки, которые приложение ищет и в серверной, и в клиентской части системы, и
 * запись своего состояния на паузе.
 */

/** Без любого из них на клиенте приложение решает по-старому */
const SHARED_HOOKS = [
  'isClientEventAllowedOnPause',
  'getCreatureInstanceResourceFormula',
  'applyCreatureInstanceResource',
];

describe('хуки приложения', () => {
  it('клиентская часть регистрирует систему со всеми общими хуками', async () => {
    const defined = [];

    // Содержимое клиента (окна, макросы, под-модули) собирает Vite: здесь
    // нужна только сама регистрация — настоящей функцией и настоящим движком
    const registerClientSystem = await loadHandler(
      'src/client/clientSystem.ts',
      'registerClientSystem',
      { dnd5eSystemInstance: engine.dnd5eSystemInstance },
    );

    const registration = {
      defineSystem: (system) => {
        defined.push(system);

        // Дальше идут окна и под-модули — их проверяет сборка
        throw new Error('дальше не нужно');
      },
    };

    assert.throws(() => registerClientSystem(registration), /дальше не нужно/u);

    for (const hook of SHARED_HOOKS) {
      assert.equal(typeof defined[0][hook], 'function', hook);
    }
  });

  it('серверная часть отдаёт те же хуки', () => {
    for (const hook of SHARED_HOOKS) {
      assert.equal(typeof new engine.Dnd5eVttSystem()[hook], 'function', hook);
    }
  });
});

describe('формула хитов копии существа', () => {
  /**
   * Что система просит бросить.
   *
   * @param {object} hitPoints - хиты статблока
   * @returns {string | undefined} формула
   */
  function formulaOf(hitPoints) {
    const creature = createCreature({ id: 'wolf' });

    creature.system = { ...creature.system, hitPoints };

    return new engine.Dnd5eVttSystem().getCreatureInstanceResourceFormula(
      creature,
    );
  }

  it('кости — в записи роллера приложения', () => {
    assert.equal(formulaOf({ formula: '2к8 + 2' }), '2к8+2');
    assert.equal(formulaOf({ formula: '18d10+36' }), '18к10+36');
    assert.equal(formulaOf({ formula: '3к6 - 3' }), '3к6-3');
  });

  it('текст, число и пустота — броска нет', () => {
    for (const hitPoints of [
      { formula: 'половина хитов призывателя' },
      { formula: '30' },
      { formula: '' },
      { average: 11 },
      undefined,
    ]) {
      assert.equal(formulaOf(hitPoints), undefined);
    }
  });
});

describe('запись своего состояния', () => {
  /**
   * Настоящая запись боевого состояния.
   *
   * @param {boolean} isPaused - игра на паузе
   * @returns {Promise<object>} помощники, сущность и журнал отправок
   */
  async function loadWrites(isPaused) {
    const sent = [];

    const hero = withHp(createActor, 20, {
      id: 'hero',
      activeEffects: [createEffect('Стойка', { disabled: true })],
    });

    const writes = await loadClientModules(
      `
        export * from './src/client/composables/entityCombatWrite.ts';
        export { applyEntityPatch } from '@vtt/shared';
      `,
      {
        '@/stores/chatStore': {
          useChatStore: () => ({ getSocket: () => ({}) }),
        },
        '@/stores/worldStore': {
          useWorldStore: () => ({ canPerformActions: !isPaused }),
        },
        '@/core/entityUtils': {
          emitEntityCombatState: () => sent.push(['combat']),
          emitEntityPatch: (_socket, entityId, operations) => {
            sent.push(['patch', entityId, operations]);

            return Promise.resolve({ ok: true, changed: true });
          },
          buildEntityPatchFailureToast: () => null,
        },
        'stores/systemToastStore': {},
        './encounterTurn': { resolveTurnStamp: () => '' },
        './useWorldEntities': {
          useWorldEntities: () => ({ findCurrentDndEntity: () => hero }),
        },
      },
    );

    /** Включает эффект героя */
    const switchOn = () =>
      writes.changeEntityCombatState('hero', (current) => ({
        ...current,
        activeEffects: current.activeEffects.map((effect) => ({
          ...effect,
          disabled: false,
        })),
      }));

    return { writes, switchOn, sent, hero };
  }

  it('на паузе своё идёт частичной записью, вне паузы — боевым каналом', async () => {
    const paused = await loadWrites(true);

    paused.writes.writeOwnState(paused.switchOn);

    const [[kind, entityId, operations]] = paused.sent;

    assert.deepEqual([kind, entityId], ['patch', 'hero']);
    assert.ok(operations.every(({ path }) => path[0] === 'activeEffects'));

    const running = await loadWrites(false);

    running.writes.writeOwnState(running.switchOn);
    assert.deepEqual(running.sent, [['combat']]);
  });

  it('два расхода журнала в одной записи на паузе не затирают друг друга', async () => {
    const { writes, sent, hero } = await loadWrites(true);

    /** Отмечает расход по ключу */
    const spend = (key) => (current) =>
      engine.withTriggerUsage(current, {
        ...engine.readTriggerUsage(current),
        [key]: { used: 1, per: 'longRest' },
      });

    // Переключатель считает лимит на копии, трата хода — следом от стора
    writes.writeOwnState(() => {
      writes.sendComputedCombatState(hero, spend('limit')(hero));
      writes.changeEntityCombatState('hero', spend('turn'));
    });

    assert.equal(sent.length, 1, 'запись одна');

    const patched = writes.applyEntityPatch(structuredClone(hero), sent[0][2]);

    assert.equal(patched.ok, true);

    assert.deepEqual(
      Object.keys(engine.readTriggerUsage(patched.value)).sort(),
      ['limit', 'turn'],
    );

    // Порядок обратный: копия, посчитанная заранее, ложится разницей
    writes.writeOwnState(() => {
      writes.changeEntityCombatState('hero', spend('turn'));
      writes.sendComputedCombatState(hero, spend('limit')(hero));
    });

    const reversed = writes.applyEntityPatch(structuredClone(hero), sent[1][2]);

    assert.deepEqual(
      Object.keys(engine.readTriggerUsage(reversed.value)).sort(),
      ['limit', 'turn'],
    );
  });

  it('прочие записи на паузе в обход боевого канала не идут', async () => {
    const { writes, switchOn, sent } = await loadWrites(true);

    assert.throws(() =>
      writes.writeOwnState(() => {
        throw new Error('сбой');
      }),
    );

    switchOn();
    assert.deepEqual(sent, [['combat']]);
  });
});
