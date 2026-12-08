import assert from 'node:assert/strict';

import { it } from 'vitest';

import { loadEngineBundle } from './helpers/engineBundle.mjs';
import { loadHandler } from './helpers/sourceHandler.mjs';

/**
 * Крит на к20 объявляет сама система: у приложения своего правила крита нет,
 * и без регистрации итог броска в чате не красился бы вовсе. Регистрация
 * задаёт только правило крита — панель кубиков остаётся обычной.
 */

const engine = await loadEngineBundle(
  "export { D20_SIDES } from './src/engine/attackUtils.ts';",
);

/**
 * Запускает настоящую регистрацию клиента системы на заглушке `api` и
 * собирает все вызовы `api` по имени метода. Всё, что регистрация берёт у
 * модулей клиента и хоста, — пустые заглушки: проверяется только то, что
 * она отдаёт ядру.
 *
 * @returns {Promise<Map<string, unknown[][]>>} аргументы вызовов по методам
 */
async function registerOnStubApi() {
  /** Аргументы вызовов `api` по имени метода */
  const callsByMethod = new Map();

  const api = new Proxy(
    {},
    {
      get:
        (_target, methodName) =>
        (...methodArguments) => {
          const calls = callsByMethod.get(methodName) ?? [];

          calls.push(methodArguments);
          callsByMethod.set(methodName, calls);
        },
    },
  );

  const noop = () => {};

  const registerClientSystem = await loadHandler(
    'src/client/clientSystem.ts',
    'registerClientSystem',
    {
      D20_SIDES: engine.D20_SIDES,
      dnd5eSystemInstance: {},
      setHpDisplayDefaultResolver: noop,
      useHealthConditionsStore: noop,
      registerDnd5eMacros: noop,
      ActorDeleteConfirmModal: {},
      CreatureDeleteConfirmModal: {},
      ActiveEffectFormModal: {},
      QuickSpellsModal: {},
      QuickEquipmentModal: {},
      QuickCreatureActionsModal: {},
      SelectedEntityEscapeBar: {},
      promptInitiativeRoll: noop,
      promptRequestedRoll: noop,
      promptGmRollRequest: noop,
      DND_GROUP_RESTS: [],
      DND_AREA_EFFECT_TEMPLATES: [],
      registerDnd5eModals: noop,
      registerSystemIcons: noop,
      registerDnd5eContentModules: noop,
      registerSystemDataSync: noop,
    },
  );

  registerClientSystem(api);

  return callsByMethod;
}

it('крит и провал — на двадцатиграннике', () => {
  assert.equal(engine.D20_SIDES, 20);
});

it('клиент системы объявляет крит на к20 через api.dice, без своих кнопок панели', async () => {
  const callsByMethod = await registerOnStubApi();

  // Объекты из VM приходят со своим прототипом: сравниваются как данные
  const diceCalls = JSON.parse(JSON.stringify(callsByMethod.get('dice') ?? []));

  assert.deepEqual(diceCalls, [[{ criticalSides: [20] }]]);
});
