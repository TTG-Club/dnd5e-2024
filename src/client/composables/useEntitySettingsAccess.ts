import type { ComputedRef } from 'vue';

/**
 * Кто открыл окно настроек персонажа или существа и что ему в нём можно.
 *
 * Мир, текущий пользователь, права мастера и владельца, список игроков и порт
 * файлов мира у двух окон вычислялись одинаково, двумя копиями: поправь одну —
 * и окна начинали по-разному решать, кому доступно сохранение.
 */
import type { DnDSceneEntity } from '@vtt/shared/system/dnd.js';

import { computed } from 'vue';

import { useWorldStore } from '@/stores/worldStore';
import { isEntityOwner } from '@vtt/shared';

/** Пользователь мира в списке управляющих */
export interface EntitySettingsUser {
  id: string;
  username: string;
  role: string;
}

/** Мир приложения, в котором окно ищет сущность */
export type EntitySettingsWorld = NonNullable<
  ReturnType<ReturnType<typeof useWorldStore>['getWorldById']>
>;

/** Откуда окно берёт мир, права и сущность */
export interface EntitySettingsAccessOptions<TEntity extends DnDSceneEntity> {
  /** Мир, заданный окну явно; не задан — мир текущего подключения */
  worldId: () => string | undefined;
  /** Окно открыто мастером по словам вызывающего */
  isAdmin: () => boolean | undefined;
  /** Список игроков от вызывающего; пуст — берётся из мира */
  users: () => EntitySettingsUser[] | undefined;
  /** Порт мира от вызывающего — запасной, когда мир ещё не найден */
  worldPort: () => number | undefined;
  /**
   * Находит сущность окна в мире; `null` — её нет (например, удалили), и
   * окно закрывается. Мир не найден — `undefined`
   */
  resolveEntity: (world: EntitySettingsWorld | undefined) => TEntity | null;
}

/** Мир окна настроек и права текущего пользователя */
export interface UseEntitySettingsAccessReturn<TEntity extends DnDSceneEntity> {
  currentWorld: ComputedRef<EntitySettingsWorld | undefined>;
  /** Персонаж или существо, чьи настройки открыты */
  entity: ComputedRef<TEntity | null>;
  isAdmin: ComputedRef<boolean>;
  /** Править может мастер или владелец сущности */
  canEdit: ComputedRef<boolean>;
  /** Окно только для чтения: не мастер и не владелец */
  isReadOnly: ComputedRef<boolean>;
  ownershipUsers: ComputedRef<ReadonlyArray<EntitySettingsUser>>;
  /** Порт сервера мира — для показа картинок токена из файлов мира */
  assetPort: ComputedRef<number | undefined>;
}

/**
 * Мир окна настроек и права текущего пользователя на сущность.
 *
 * Сущность ищет сам композабл: ей нужен мир, а правам — она, и порознь
 * одно пришлось бы объявлять раньше другого.
 *
 * @param options - откуда брать мир, права и сущность
 * @returns мир, права и данные для полей окна
 */
export function useEntitySettingsAccess<TEntity extends DnDSceneEntity>(
  options: EntitySettingsAccessOptions<TEntity>,
): UseEntitySettingsAccessReturn<TEntity> {
  const worldStore = useWorldStore();

  const currentWorld = computed(() => {
    const worldId =
      options.worldId() ?? worldStore.connectionState.currentWorldId;

    if (worldId) {
      return worldStore.getWorldById(worldId);
    }

    return (
      worldStore.worlds.find((world) => world.isRunning) || worldStore.worlds[0]
    );
  });

  const currentUser = computed(() => {
    const userId = worldStore.connectionState.loggedAsUserId;

    if (!currentWorld.value || !userId) {
      return undefined;
    }

    return currentWorld.value.users.find((user) => user.id === userId);
  });

  const isAdmin = computed(() => options.isAdmin() === true || worldStore.isGM);

  const entity = computed(() => options.resolveEntity(currentWorld.value));

  const isOwner = computed(() => {
    if (!entity.value || !currentUser.value) {
      return false;
    }

    return isEntityOwner(entity.value, currentUser.value.id);
  });

  const canEdit = computed(() => isAdmin.value || isOwner.value);
  const isReadOnly = computed(() => !canEdit.value);

  const ownershipUsers = computed(() => {
    const users = options.users();

    return users?.length ? users : (currentWorld.value?.users ?? []);
  });

  const assetPort = computed(
    () => currentWorld.value?.port || options.worldPort(),
  );

  return {
    currentWorld,
    entity,
    isAdmin,
    canEdit,
    isReadOnly,
    ownershipUsers,
    assetPort,
  };
}
