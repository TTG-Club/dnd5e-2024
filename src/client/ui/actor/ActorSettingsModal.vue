<script setup lang="ts">
  import type { TypedWebSocketClient } from '@vtt/shared';
  import type { CreatureType, DnDActor } from '@vtt/shared/system/dnd.js';

  import { useToast } from '@nuxt/ui/composables';
  import { computed, onMounted, ref, watch } from 'vue';

  import { requireSocket } from '@/core/entityUtils';
  import LightEmitterEditor from '@/shared_ui/components/LightEmitterEditor.vue';
  import UDraggableModal from '@/shared_ui/components/UDraggableModal.vue';
  import { typedObjectEntries } from '@vtt/shared';
  import {
    CREATURE_CATEGORIES,
    DEFAULT_ACTOR_CREATURE_TYPE,
    FEET_UNIT_LABEL,
    isCreatureCategory,
    isDndActor,
    isTokenVisionEnabled,
    readSneakAttackAutoAdd,
    resolveTokenDarkvision,
    TOKEN_SCALE_TO_CREATURE_SIZE,
  } from '@vtt/shared/system/dnd.js';

  import { saveEntityFields } from '../../composables/useEntityDraftWrite';
  import { useEntityOwnershipSettings } from '../../composables/useEntityOwnershipSettings';
  import { useEntitySettingsAccess } from '../../composables/useEntitySettingsAccess';
  import { useResolvedStats } from '../../composables/useResolvedStats';
  import { useTokenSettingsForm } from '../../composables/useTokenSettingsForm';
  import { useWorldDistance } from '../../composables/worldDistance';
  import {
    ENTITY_OWNERSHIP_CONFLICT_TOAST,
    ENTITY_OWNERSHIP_LABELS,
  } from '../entity-ownership/constants';
  import EntityOwnersSelect from '../entity-ownership/EntityOwnersSelect.vue';
  import {
    ENTITY_SETTINGS_COLUMN_CLASS,
    ENTITY_SETTINGS_MODAL_UI,
    ENTITY_SETTINGS_TABS,
    ENTITY_SETTINGS_TABS_UI,
    EntitySettingsFooter,
    EntitySettingsHeader,
    SettingsGroup,
    SettingsRow,
    TokenAppearanceTab,
    TokenImageTab,
    TokenVisionTab,
  } from '../entity-settings';
  import SystemTabs from '../tabs/SystemTabs.vue';
  import ActorDeleteConfirmModal from './ActorDeleteConfirmModal.vue';
  import {
    ACTOR_SETTINGS_LABELS,
    ACTOR_TOKEN_PLACEHOLDER_ICON,
    MISSING_SHEET_SECTIONS,
    TOAST_TITLES,
    TOKEN_SETTINGS_LABELS,
  } from './constants';

  interface Props {
    open: boolean;
    zIndex?: number;
    modalId?: string;
    actorId?: string;
    actorData?: DnDActor;
    onSave?: (updates: Partial<DnDActor>) => void;
    onDelete?: () => void;
    isAdmin?: boolean;
    worldId?: string;
    users?: Array<{ id: string; username: string; role: string }>;
    socket?: TypedWebSocketClient | null;
    worldPort?: number;
    savedPosition?: { x: number; y: number };
    savedSize?: { width: number; height: number };
  }

  const props = defineProps<Props>();

  const emit = defineEmits<{
    'update:open': [value: boolean];
    'close': [];
    'bring-to-front': [];
  }>();

  const toast = useToast();

  const {
    currentWorld,
    entity: actor,
    isAdmin,
    canEdit: canEditToken,
    isReadOnly,
    ownershipUsers,
    assetPort,
  } = useEntitySettingsAccess({
    worldId: () => props.worldId,
    isAdmin: () => props.isAdmin,
    users: () => props.users,
    worldPort: () => props.worldPort,
    resolveEntity: (world): DnDActor | null => {
      if (props.actorId && world) {
        // Если actorId задан и мир загружен — ищем только в списке актёров.
        // Возвращаем null если не найден (например, актёр был удалён),
        // чтобы watcher мог среагировать и закрыть модалку.
        //
        // Мир хоста хранит акторов в нейтральной форме (`BaseActor`, где
        // `system` — «чёрный ящик») — D&D-форму подтверждает гвард, иначе
        // `system.race`, `system.classes` и т.п. в этом файле недоступны.
        const found = world.actors.find((entry) => entry.id === props.actorId);

        return found && isDndActor(found) ? found : null;
      }

      return props.actorData ?? null;
    },
  });

  const { formatRulesFeet } = useWorldDistance();

  /** Путь к папке актера в проводнике файлов (data/actors/<id>) */
  const actorFolderPath = computed(() => {
    const actorId = props.actorId || props.actorData?.id;

    if (!actorId) {
      return '';
    }

    return `data/actors/${actorId}`;
  });

  const isPublic = ref(false);
  const autoSaves = ref(false);
  /** Скрытая атака добавляется в окне атаки сама — настройка листа */
  const sneakAttackAutoAdd = ref(true);
  const selectedCreatureType = ref<CreatureType>(DEFAULT_ACTOR_CREATURE_TYPE);
  const isSaving = ref(false);
  const isDeleteConfirmOpen = ref(false);

  const isOpen = computed({
    get: () => props.open,
    set: (value) => emit('update:open', value),
  });

  const { resolvedStats } = useResolvedStats(actor);

  const {
    tokenSettings,
    visionSettings,
    lightSettings,
    tokenFormChanged,
    resetTokenForm,
    buildTokenUpdate,
  } = useTokenSettingsForm(() => actor.value);

  /**
   * Итог тёмного зрения на сцене, если его меняют эффекты, предметы и умения:
   * поле настроек — только база токена, а сцена видит итог (хук системы
   * `resolveEntityVision`). Без подсказки кольцо тёмного зрения выглядело бы
   * так, будто ничего не дало.
   */
  const sceneDarkvisionHint = computed(() => {
    const resolved = resolvedStats.value?.senses.darkvision;

    if (!actor.value || resolved === undefined) {
      return undefined;
    }

    const { token } = actor.value;

    if (resolved === resolveTokenDarkvision(token)) {
      return undefined;
    }

    const enables =
      !isTokenVisionEnabled(token) && resolved > 0
        ? TOKEN_SETTINGS_LABELS.darkvisionSceneEnables
        : '';

    return `${TOKEN_SETTINGS_LABELS.darkvisionScenePrefix}${formatRulesFeet(resolved, FEET_UNIT_LABEL)}${enables}`;
  });

  watch(
    () => actor.value,
    (newActor, oldActor) => {
      // Если актера удалили, закрываем модалку
      if (oldActor && !newActor) {
        isOpen.value = false;
        emit('close');
      }
    },
  );

  /** Подпись под именем: вид и классы с уровнями */
  const headerSubtitle = computed(() => {
    if (!actor.value) {
      return '';
    }

    const { race, classes } = actor.value.system;

    const classesLabel = classes?.length
      ? classes.map((entry) => `${entry.className} ${entry.level}`).join(' / ')
      : MISSING_SHEET_SECTIONS.class.label;

    return [race, classesLabel].filter(Boolean).join(' ');
  });

  /** Тип, который задаёт выбранный вид; пусто — вид не выбран */
  const speciesCreatureType = computed<CreatureType | undefined>(() => {
    const fromSpecies = actor.value?.system.species?.creatureType;

    return isCreatureCategory(fromSpecies) ? fromSpecies : undefined;
  });

  /** Тип листа сейчас: свой выбор → вид → гуманоид (правило движка) */
  const effectiveCreatureType = computed<CreatureType>(() => {
    const chosen = actor.value?.system.creatureType;

    if (isCreatureCategory(chosen)) {
      return chosen;
    }

    return speciesCreatureType.value ?? DEFAULT_ACTOR_CREATURE_TYPE;
  });

  /** Опции выбора типа существа — единый словарь системы */
  const creatureTypeOptions = typedObjectEntries(CREATURE_CATEGORIES).map(
    ([value, label]) => ({ value, label }),
  );

  /**
   * Откуда взят показанный тип: от вида или из умолчания. Свой выбор, совпавший
   * с видом, не сохраняется — связь с видом остаётся живой, и подпись честна.
   */
  const creatureTypeSourceLabel = computed(() => {
    if (selectedCreatureType.value !== effectiveCreatureType.value) {
      return '';
    }

    if (actor.value?.system.creatureType) {
      return '';
    }

    return speciesCreatureType.value
      ? ACTOR_SETTINGS_LABELS.creatureTypeFromSpecies
      : ACTOR_SETTINGS_LABELS.creatureTypeDefault;
  });

  const {
    selectedOwnerIds,
    ownersChanged,
    ensureOwnershipCurrent,
    ownershipUpdates,
    resetOwnership,
  } = useEntityOwnershipSettings(
    () => actor.value,
    () => toast.add(ENTITY_OWNERSHIP_CONFLICT_TOAST),
  );

  const hasChanges = computed(() => {
    if (!actor.value) {
      return false;
    }

    const ownerChanged = isAdmin.value && ownersChanged.value;
    const publicChanged = isPublic.value !== (actor.value.isPublic || false);

    const autoSavesChanged =
      autoSaves.value !== (actor.value.autoSaves ?? false)
      || sneakAttackAutoAdd.value !== readSneakAttackAutoAdd(actor.value);

    const creatureTypeChanged =
      selectedCreatureType.value !== effectiveCreatureType.value;

    return (
      ownerChanged
      || publicChanged
      || autoSavesChanged
      || creatureTypeChanged
      || tokenFormChanged.value
    );
  });

  function initData(): void {
    if (!actor.value) {
      return;
    }

    resetOwnership();
    isPublic.value = actor.value.isPublic || false;
    autoSaves.value = actor.value.autoSaves ?? false;
    sneakAttackAutoAdd.value = readSneakAttackAutoAdd(actor.value);
    selectedCreatureType.value = effectiveCreatureType.value;
    resetTokenForm();
  }

  async function saveSettings(): Promise<void> {
    if (!actor.value || !currentWorld.value) {
      return;
    }

    if (!canEditToken.value) {
      return;
    }

    if (isAdmin.value && !ensureOwnershipCurrent()) {
      return;
    }

    isSaving.value = true;

    try {
      // Свой тип хранится, только если он отличается от вида: совпал — поле
      // снимается, и лист снова следует за видом (сменит вид — сменится тип)
      const ownCreatureType =
        selectedCreatureType.value === speciesCreatureType.value
          ? undefined
          : selectedCreatureType.value;

      // Синхронизация размера персонажа с масштабом токена. Произвольный
      // масштаб (токен растянут на сцене вручную) в таблицу не попадает —
      // тогда оставляем размер персонажа как есть, а не понижаем до среднего.
      const updatedSystem = {
        ...actor.value.system,
        // «Добавлять сама» — по умолчанию: поле хранится только у отказа
        sneakAttackAutoAdd: sneakAttackAutoAdd.value ? undefined : false,
        size:
          TOKEN_SCALE_TO_CREATURE_SIZE[tokenSettings.value.scale]
          ?? actor.value.system.size,
        creatureType: ownCreatureType,
      };

      const updates: Partial<DnDActor> = {
        ...(isAdmin.value
          ? { ...ownershipUpdates.value, isPublic: isPublic.value }
          : {}),
        autoSaves: autoSaves.value,
        token: buildTokenUpdate(),
        system: updatedSystem,
      };

      if (props.actorId) {
        requireSocket(props.socket);

        // Серверу — только то, чем поля окна отличаются от персонажа мира:
        // урон, пришедший, пока окно было открыто, сохранение не возвращает
        if (!(await saveEntityFields(props.socket, actor.value, updates))) {
          return;
        }
      } else if (props.onSave) {
        props.onSave(updates);
      }

      toast.add({
        title: TOKEN_SETTINGS_LABELS.savedTitle,
        color: 'success',
      });

      isOpen.value = false;
    } catch (error) {
      console.error(error);

      toast.add({
        title: TOAST_TITLES.error,
        description: TOKEN_SETTINGS_LABELS.errorSave,
        color: 'error',
      });
    } finally {
      isSaving.value = false;
    }
  }

  /**
   * Вызывается после успешного удаления персонажа через ActorDeleteConfirmModal
   */
  function handleActorDeleted(): void {
    isOpen.value = false;

    if (props.onDelete) {
      props.onDelete();
    }
  }

  function openDeleteConfirm(): void {
    isDeleteConfirmOpen.value = true;
  }

  function closeModal(): void {
    isOpen.value = false;
  }

  watch(
    () => props.open,
    (opened) => {
      if (opened) {
        initData();
      }
    },
  );

  onMounted(() => {
    if (props.open) {
      initData();
    }
  });
</script>

<template>
  <UDraggableModal
    v-model:open="isOpen"
    :draggable="true"
    :resizable="true"
    :z-index="props.zIndex"
    :title="ACTOR_SETTINGS_LABELS.title"
    :ui="ENTITY_SETTINGS_MODAL_UI"
    @bring-to-front="emit('bring-to-front')"
  >
    <template #body>
      <div
        v-if="actor"
        :class="ENTITY_SETTINGS_COLUMN_CLASS"
      >
        <EntitySettingsHeader
          :name="actor.name"
          :subtitle="headerSubtitle"
          :token="tokenSettings"
          :asset-port="assetPort"
          :placeholder-icon="ACTOR_TOKEN_PLACEHOLDER_ICON"
        />

        <SystemTabs
          :items="ENTITY_SETTINGS_TABS"
          :class="ENTITY_SETTINGS_COLUMN_CLASS"
          :ui="ENTITY_SETTINGS_TABS_UI"
        >
          <!-- Основное: доступ, автоматика и правила листа -->
          <template #main>
            <div class="space-y-4 pt-4">
              <SettingsGroup>
                <SettingsRow :label="ENTITY_OWNERSHIP_LABELS.label">
                  <EntityOwnersSelect
                    v-model="selectedOwnerIds"
                    :users="ownershipUsers"
                    :editable="isAdmin"
                  />
                </SettingsRow>

                <!-- Видимость меняет только мастер: запись от владельца
                     сервер не принимает, и переключатель молча не сохранялся -->
                <SettingsRow
                  :label="TOKEN_SETTINGS_LABELS.visibleToAll"
                  :hint="ACTOR_SETTINGS_LABELS.visibleToAllHint"
                >
                  <USwitch
                    v-model="isPublic"
                    :disabled="!isAdmin"
                  />
                </SettingsRow>

                <!-- ID — строкой настроек, как в окне настроек объекта
                     приложения: в подвале он теснил кнопки -->
                <SettingsRow
                  v-if="actorId"
                  :label="ACTOR_SETTINGS_LABELS.entityId"
                >
                  <span class="font-mono text-xs text-muted select-all">
                    {{ actorId }}
                  </span>
                </SettingsRow>
              </SettingsGroup>

              <SettingsGroup>
                <SettingsRow
                  :label="TOKEN_SETTINGS_LABELS.autoSaves"
                  :hint="TOKEN_SETTINGS_LABELS.autoSavesHint"
                >
                  <USwitch
                    v-model="autoSaves"
                    :disabled="isReadOnly"
                  />
                </SettingsRow>

                <SettingsRow
                  :label="TOKEN_SETTINGS_LABELS.sneakAttackAutoAdd"
                  :hint="TOKEN_SETTINGS_LABELS.sneakAttackAutoAddHint"
                >
                  <USwitch
                    v-model="sneakAttackAutoAdd"
                    :disabled="isReadOnly"
                  />
                </SettingsRow>
              </SettingsGroup>

              <SettingsGroup>
                <!-- Тип существа: по нему срабатывают гейты урона и эффектов -->
                <SettingsRow
                  :label="ACTOR_SETTINGS_LABELS.creatureType"
                  :hint="ACTOR_SETTINGS_LABELS.creatureTypeHint"
                >
                  <span
                    v-if="creatureTypeSourceLabel"
                    class="text-xs text-dimmed"
                  >
                    {{ creatureTypeSourceLabel }}
                  </span>

                  <USelect
                    v-model="selectedCreatureType"
                    :items="creatureTypeOptions"
                    value-key="value"
                    label-key="label"
                    size="sm"
                    class="w-44"
                    :disabled="isReadOnly"
                  />
                </SettingsRow>
              </SettingsGroup>
            </div>
          </template>

          <template #appearance>
            <TokenAppearanceTab
              v-model="tokenSettings"
              :disabled="isReadOnly"
              :vision-angle="visionSettings.angle"
            />
          </template>

          <template #image>
            <TokenImageTab
              v-model="tokenSettings"
              :disabled="isReadOnly"
              :asset-port="assetPort"
              :world-port="props.worldPort"
              :folder-path="actorFolderPath"
              :placeholder-icon="ACTOR_TOKEN_PLACEHOLDER_ICON"
            />
          </template>

          <template #vision>
            <TokenVisionTab
              v-model="visionSettings"
              :disabled="isReadOnly"
            >
              <template
                v-if="sceneDarkvisionHint"
                #darkvision-note
              >
                <p class="px-4 py-2.5 text-xs text-primary">
                  {{ sceneDarkvisionHint }}
                </p>
              </template>
            </TokenVisionTab>
          </template>

          <template #light>
            <div class="pt-4">
              <LightEmitterEditor
                v-model="lightSettings"
                :disabled="isReadOnly"
              />
            </div>
          </template>
        </SystemTabs>
      </div>

      <div
        v-else
        class="flex items-center justify-center p-8"
      >
        <USpinner />
      </div>
    </template>

    <template #footer>
      <EntitySettingsFooter
        :can-delete="Boolean(actorId)"
        :can-edit="canEditToken"
        :is-saving="isSaving"
        :has-changes="hasChanges"
        @remove="openDeleteConfirm"
        @cancel="closeModal"
        @save="saveSettings"
      />
    </template>
  </UDraggableModal>

  <ActorDeleteConfirmModal
    v-model:open="isDeleteConfirmOpen"
    :actor="actor"
    :socket="props.socket ?? null"
    @deleted="handleActorDeleted"
  />
</template>
