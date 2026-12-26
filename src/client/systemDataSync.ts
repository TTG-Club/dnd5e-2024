/**
 * Синхронизация справочных данных D&D 5e (свойства оружия, типы урона, брони,
 * источники и т.д.) с сервером — ЧАСТЬ СИСТЕМЫ, а не ядра.
 *
 * Система сама берёт активный сокет (`getActiveSocket` + хук `socket:setup`),
 * подписывается на ответ `system:reference` и запрашивает свои справочники по
 * ключу (`system:request-reference`). Ядро не знает ни ключей справочников, ни
 * `systemDataStore`.
 *
 * @module systems/dnd5e/systemDataSync
 */

import type { TypedWebSocketClient } from '@vtt/shared';

import type { SystemReference } from './systemReferenceData';

import { ClientHooks } from '@/core/clientHooks';
import { loadCompendiumManifests } from '@/core/compendiumDataClient';
import { getActiveSocket } from '@/system-runtime/activeSocket';
import { systemRegistry } from '@vtt/shared';
import { dnd5eSystemInstance } from '@vtt/shared/system/dnd.js';

import { abandonWaitingRolls } from './composables/rollRepeatOffer';
import { useSystemDataStore } from './stores/systemDataStore';
import {
  readSystemReference,
  SYSTEM_REFERENCE_KINDS,
} from './systemReferenceData';

/**
 * Достаёт набор уже подписанных сокетов.
 *
 * В режиме разработки (`npm run dev:hot`) модуль исполняется заново при каждой
 * правке движка, и набор, объявленный просто переменной, каждый раз был бы
 * пустым. Поэтому там он лежит в `import.meta.hot.data`, которое повторное
 * исполнение переживает. В собранном бандле это обычный набор на всю сессию.
 *
 * @returns набор сокетов, на которые система уже подписалась
 */
function readSubscribedSockets(): WeakSet<object> {
  const hot = import.meta.hot;

  if (!hot) {
    return new WeakSet<object>();
  }

  const kept: unknown = hot.data.subscribedSockets;
  const sockets = kept instanceof WeakSet ? kept : new WeakSet<object>();

  hot.data.subscribedSockets = sockets;

  return sockets;
}

/** Сокеты, на которые система уже подписалась. */
const subscribedSockets = readSubscribedSockets();

/**
 * Раскладывает проверенный справочник в стор системы.
 *
 * @param reference - справочник после проверки
 * @param store - хранилище справочных данных системы
 */
function applySystemReference(
  reference: SystemReference,
  store: ReturnType<typeof useSystemDataStore>,
): void {
  switch (reference.kind) {
    case 'weapon-properties':
      store.setWeaponProperties(reference.entries);

      break;
    case 'weapon-base-types':
      store.setWeaponBaseTypes(reference.entries);

      break;
    case 'damage-types':
      store.setDamageTypes(reference.entries);

      break;
    case 'weapon-categories':
      store.setWeaponCategories(reference.entries);

      break;
    case 'ammunition-types':
      store.setAmmunitionTypes(reference.entries);

      break;
    case 'sources':
      store.setSources(reference.entries);

      break;
    case 'equipment-categories':
      store.setArmorCategories(reference.entries);

      break;
    case 'equipment-properties':
      store.setEquipmentProperties(reference.entries);

      break;
    case 'armor-base-types':
      store.setArmorBaseTypes(reference.entries);

      break;
    case 'tool-properties':
      store.setToolProperties(reference.entries);

      break;
  }
}

/**
 * Запрашивает у сервера все справочники D&D по их ключам.
 *
 * @param socket - активный WebSocket-клиент
 */
function requestSystemReferences(socket: TypedWebSocketClient): void {
  for (const kind of SYSTEM_REFERENCE_KINDS) {
    socket.emit('system:request-reference', kind);
  }
}

/**
 * Подписывает переданный сокет на ответы со справочниками D&D и запрашивает их
 * (`system:request-reference` по каждому ключу). Идемпотентно на уровне экземпляра
 * сокета: `socket:setup` эмитится по одному разу на клиент (в т.ч. реконнект).
 *
 * @param socket - активный WebSocket-клиент
 */
function subscribeSystemData(socket: TypedWebSocketClient): void {
  // Сокет уже подписан: приложение перерегистрировало систему при открытом
  // мире (режим разработки). Вторая подписка задвоила бы каждый обработчик.
  if (subscribedSockets.has(socket)) {
    return;
  }

  subscribedSockets.add(socket);

  const store = useSystemDataStore();

  // Ответ на запрос справочника по ключу. Приложение гарантирует у записей
  // только ключ и названия: поля D&D проверяются здесь, негодная запись
  // отбрасывается; чужой ключ (не из справочников D&D) пропускается
  socket.on('system:reference', (response) => {
    const reference = readSystemReference(response);

    if (reference) {
      applySystemReference(reference, store);
    }
  });

  // Источники записей приезжают в манифестах паков: система знает только базовые
  // книги, а в компендиуме встречается что угодно. Перечитываем и при обновлении
  // паков — вместе с контентом мог измениться и состав источников.
  socket.on('compendium:updated', () => {
    void loadPackSources(socket, store);
  });

  // Запрашиваем данные при подключении (и сразу, если сокет уже подключён —
  // случай, когда система загрузилась после установления соединения).
  socket.on('connect', () => {
    requestSystemReferences(socket);
    void loadPackSources(socket, store);
  });

  if (socket.connected) {
    requestSystemReferences(socket);
    void loadPackSources(socket, store);
  }
}

/**
 * Собирает источники всех паков компендиума в хранилище системы.
 *
 * @param socket - активный WebSocket-клиент
 * @param store - хранилище справочных данных системы
 */
async function loadPackSources(
  socket: TypedWebSocketClient,
  store: ReturnType<typeof useSystemDataStore>,
): Promise<void> {
  try {
    const manifests = await loadCompendiumManifests(socket);

    store.setPackSources(
      manifests.flatMap((manifest) => manifest.sources ?? []),
    );
  } catch (error) {
    console.warn('[Dnd5eSystemData] Источники паков не загрузились:', error);
  }
}

/**
 * Хук `socket:setup` уже установлен (регистрация системы перезапускается при
 * каждом входе в мир — без флага подписки копились бы N-кратно).
 */
let hookInstalled = false;

/**
 * Активна ли сейчас ИМЕННО НАША система. Сравнение по ЭКЗЕМПЛЯРУ (не по id):
 * у копии системы движок вбандлен свой, поэтому и оригинал, и копия корректно
 * узнают «себя» независимо от id, под которым их зарегистрировал загрузчик.
 */
function isOwnSystemActive(): boolean {
  try {
    return systemRegistry.getActiveSystem() === dnd5eSystemInstance;
  } catch {
    return false;
  }
}

/**
 * Обработчик `socket:setup`. Подписка ставится один раз и живёт до конца
 * сессии — система её не снимает, — поэтому гейтим по активной системе: код
 * dnd5e не должен подписываться на сокет мира ЧУЖОЙ системы и запрашивать
 * у него свои справочники.
 *
 * @param socket - создаваемый WebSocket-клиент
 */
function handleSocketSetup(socket: TypedWebSocketClient): void {
  if (!isOwnSystemActive()) {
    return;
  }

  subscribeSystemData(socket);
}

/**
 * Обработчик `world:closed`: пользователь ушёл из мира — данные мира
 * отпускаются. Обычное переподключение сокета хук не зовёт, но зовёт отказ в
 * авторизации при переподключении (сессия истекла, пока мир перезапускался):
 * для ядра это тот же выход из мира. Справочники после нового входа приедут
 * сами, вписанный пользователем источник — нет. Броски, что ждали ответа на
 * плашке, отпускаются.
 */
function handleWorldClosed(): void {
  abandonWaitingRolls();
  useSystemDataStore().releaseWorldData();
}

/**
 * Включает синхронизацию справочных данных D&D. Вызывается при регистрации
 * клиентской системы. Покрывает оба порядка загрузки: если сокет уже создан —
 * подписывается сразу; на будущие подключения (реконнект/поздний коннект) —
 * через хук `socket:setup`. Повторные вызовы (повторный вход в мир) хук не
 * дублируют.
 */
export function registerSystemDataSync(): void {
  const existing = getActiveSocket();

  if (existing) {
    subscribeSystemData(existing);
  }

  if (!hookInstalled) {
    hookInstalled = true;
    ClientHooks.on('socket:setup', handleSocketSetup);
    ClientHooks.on('world:closed', handleWorldClosed);
  }
}
