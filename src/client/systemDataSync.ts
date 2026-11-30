/**
 * Синхронизация справочных данных D&D 5e (свойства оружия, типы урона, брони,
 * источники и т.д.) с сервером — ЧАСТЬ СИСТЕМЫ, а не ядра.
 *
 * Раньше ядровой `useSocket` подписывался на `system:*` события и наполнял
 * `systemDataStore`. Теперь система сама берёт активный сокет (SDK-примитив
 * `getActiveSocket` + хук `socket:setup`), подписывается на СВОИ события и
 * запрашивает данные — ядро про `system:*` и `systemDataStore` не знает.
 *
 * @module systems/dnd5e/systemDataSync
 */

import type { TypedWebSocketClient } from '@vtt/shared';

import { ClientHooks } from '@/core/clientHooks';
import { loadCompendiumManifests } from '@/core/compendiumDataClient';
import { getActiveSocket } from '@/system-runtime/activeSocket';
import { systemRegistry } from '@vtt/shared';
import { dnd5eSystemInstance } from '@vtt/shared/system/dnd.js';

import { useSystemDataStore } from './stores/systemDataStore';
import { readSystemReferenceData } from './systemReferenceData';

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
 * Подписывает переданный сокет на все справочные `system:*` события D&D и
 * запрашивает данные (`system:request-all`). Идемпотентно на уровне экземпляра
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

  // Агрегированный ответ — все справочные данные одним пакетом
  socket.on('system:all-data', (data) => {
    // Приложение гарантирует у записей только ключ и названия: поля D&D
    // проверяются здесь, негодная запись отбрасывается
    const reference = readSystemReferenceData(data);

    store.setWeaponProperties(reference.weaponProperties);
    store.setWeaponBaseTypes(reference.weaponBaseTypes);
    store.setDamageTypes(reference.damageTypes);
    store.setWeaponCategories(reference.weaponCategories);
    store.setAmmunitionTypes(reference.ammunitionTypes);
    store.setSources(data.sources);
    store.setArmorCategories(reference.equipmentCategories);
    store.setArmorBaseTypes(reference.armorBaseTypes);
    store.setEquipmentProperties(reference.equipmentProperties);
    store.setToolProperties(reference.toolProperties);
  });

  // Отдельных подписок на `system:weapon-properties`, `system:damage-types` и
  // остальные восемь здесь нет: сервер шлёт их только в ответ на такой же
  // одиночный запрос (`system:request-*`), а система запрашивает всё разом.

  // Источники записей приезжают в манифестах паков: система знает только базовые
  // книги, а в компендиуме встречается что угодно. Перечитываем и при обновлении
  // паков — вместе с контентом мог измениться и состав источников.
  socket.on('compendium:updated', () => {
    void loadPackSources(socket, store);
  });

  // Запрашиваем данные при подключении (и сразу, если сокет уже подключён —
  // случай, когда система загрузилась после установления соединения).
  socket.on('connect', () => {
    socket.emit('system:request-all');
    void loadPackSources(socket, store);
  });

  if (socket.connected) {
    socket.emit('system:request-all');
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
 * dnd5e не должен подписываться на сокет мира ЧУЖОЙ системы и слать ему
 * `system:request-all`.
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
 * сами, вписанный пользователем источник — нет.
 */
function handleWorldClosed(): void {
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
