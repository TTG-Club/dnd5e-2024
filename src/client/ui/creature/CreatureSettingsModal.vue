<script setup lang="ts">
  import type { TypedWebSocketClient } from '@vtt/shared';
  import type { DnDCreature } from '@vtt/shared/system/dnd.js';

  import { useToast } from '@nuxt/ui/composables';
  import { computed, onMounted, ref, watch } from 'vue';

  import { requireSocket } from '@/core/entityUtils';
  import LightEmitterEditor from '@/shared_ui/components/LightEmitterEditor.vue';
  import UDraggableModal from '@/shared_ui/components/UDraggableModal.vue';
  import {
    CREATURE_CATEGORIES,
    CREATURE_SIZE_LABELS,
    getAlignmentLabel,
    isDndCreature,
    readAutoRecharge,
    readSneakAttackAutoAdd,
    resolveCreatureHitPointsByRules,
    TOKEN_SCALE_TO_CREATURE_SIZE,
  } from '@vtt/shared/system/dnd.js';

  import { saveEntityFields } from '../../composables/useEntityDraftWrite';
  import { useEntityOwnershipSettings } from '../../composables/useEntityOwnershipSettings';
  import { useEntitySettingsAccess } from '../../composables/useEntitySettingsAccess';
  import { useTokenSettingsForm } from '../../composables/useTokenSettingsForm';
  import { useVisionSummaries } from '../../composables/useVisionSummaries';
  import { TOAST_TITLES, TOKEN_SETTINGS_LABELS } from '../actor/constants';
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
  import {
    CREATURE_ICON,
    CREATURE_NO_ALIGNMENT,
    CREATURE_SETTINGS_LABELS,
  } from './constants';
  import CreatureDeleteConfirmModal from './CreatureDeleteConfirmModal.vue';

  interface Props {
    open: boolean;
    zIndex?: number;
    modalId?: string;
    creatureId?: string;
    creatureData?: DnDCreature;
    onSave?: (updates: Partial<DnDCreature>) => void;
    onPersistedSave?: (updates: Partial<DnDCreature>) => void;
    onDelete?: () => void;
    isAdmin?: boolean;
    users?: Array<{ id: string; username: string; role: string }>;
    socket?: TypedWebSocketClient | null;
    worldPort?: number;
    worldId?: string;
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
    entity: creature,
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
    resolveEntity: (world): DnDCreature | null => {
      if (props.creatureId && world) {
        const found = world.creatures.find(
          (entry) => entry.id === props.creatureId,
        );

        return found && isDndCreature(found) ? found : null;
      }

      return props.creatureData ?? null;
    },
  });

  /** Путь к папке существа в проводнике файлов (data/creatures/<id>) */
  const creatureFolderPath = computed(() => {
    const entityId = props.creatureId || props.creatureData?.id;

    if (!entityId) {
      return '';
    }

    return `data/creatures/${entityId}`;
  });

  const isSaving = ref(false);
  const autoSaves = ref(true);
  /** Скрытая атака добавляется в окне атаки сама — настройка листа */
  const sneakAttackAutoAdd = ref(true);
  /** Бросок перезарядки в начале хода кидается сам — настройка листа */
  const autoRecharge = ref(false);
  const isPublic = ref(false);
  const isDeleteConfirmOpen = ref(false);

  const isOpen = computed({
    get: () => props.open,
    set: (value) => emit('update:open', value),
  });

  const {
    tokenSettings,
    visionSettings,
    senseSettings,
    lightSettings,
    tokenFormChanged,
    resetTokenForm,
    buildTokenUpdate,
    buildSenseUpdate,
  } = useTokenSettingsForm(() => creature.value);

  const visionSummaries = useVisionSummaries(
    () => creature.value,
    visionSettings,
    senseSettings,
  );

  watch(
    () => creature.value,
    (newCreature, oldCreature) => {
      // Если существо удалили, закрываем модалку
      if (oldCreature && !newCreature) {
        isOpen.value = false;
        emit('close');
      }
    },
  );

  /** Подпись под именем: размер, тип и мировоззрение */
  const headerSubtitle = computed(() => {
    if (!creature.value) {
      return '';
    }

    const { size, type, alignment } = creature.value.system;

    return `${CREATURE_SIZE_LABELS[size]}, ${CREATURE_CATEGORIES[type]} — ${getAlignmentLabel(alignment) || CREATURE_NO_ALIGNMENT}`;
  });

  const {
    selectedOwnerIds,
    ownersChanged,
    ensureOwnershipCurrent,
    ownershipUpdates,
    resetOwnership,
  } = useEntityOwnershipSettings(
    () => creature.value,
    () => toast.add(ENTITY_OWNERSHIP_CONFLICT_TOAST),
  );

  const hasChanges = computed(() => {
    if (!creature.value) {
      return false;
    }

    const autoSavesChanged =
      autoSaves.value !== (creature.value.autoSaves ?? true)
      || sneakAttackAutoAdd.value !== readSneakAttackAutoAdd(creature.value)
      || autoRecharge.value !== readAutoRecharge(creature.value);

    const ownerChanged = isAdmin.value && ownersChanged.value;
    const publicChanged = isPublic.value !== (creature.value.isPublic || false);

    return (
      tokenFormChanged.value
      || autoSavesChanged
      || ownerChanged
      || publicChanged
    );
  });

  function initData(): void {
    if (!creature.value) {
      return;
    }

    resetTokenForm();
    autoSaves.value = creature.value.autoSaves ?? true;
    sneakAttackAutoAdd.value = readSneakAttackAutoAdd(creature.value);
    autoRecharge.value = readAutoRecharge(creature.value);
    resetOwnership();
    isPublic.value = creature.value.isPublic || false;
  }

  async function saveSettings(): Promise<void> {
    if (!creature.value) {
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
      const updatedToken = buildTokenUpdate();

      // Синхронизация размера существа с масштабом токена. Произвольный
      // масштаб (токен растянут на сцене вручную) в таблицу не попадает —
      // тогда оставляем размер существа как есть, а не понижаем до среднего.
      const updatedSize =
        TOKEN_SCALE_TO_CREATURE_SIZE[tokenSettings.value.scale]
        ?? creature.value.system.size;

      // Размер сменили руками — выбор из размеров статблока этим сделан, и
      // существо о нём больше не спрашивает
      const { sizeOptions: _resolvedOptions, ...systemWithoutSizeOptions } =
        creature.value.system;

      const ownSenses = buildSenseUpdate();

      const updatedSystem = {
        ...(updatedSize === creature.value.system.size
          ? creature.value.system
          : systemWithoutSizeOptions),
        size: updatedSize,
        // «Добавлять сама» — по умолчанию: поле хранится только у отказа
        sneakAttackAutoAdd: sneakAttackAutoAdd.value ? undefined : false,
        // «Не автоматически» — по умолчанию: поле хранится только у согласия
        autoRecharge: autoRecharge.value ? true : undefined,
        senseRanges: ownSenses ?? creature.value.system.senseRanges,
      };

      const systemChanged =
        updatedSystem.size !== creature.value.system.size
        || sneakAttackAutoAdd.value !== readSneakAttackAutoAdd(creature.value)
        || autoRecharge.value !== readAutoRecharge(creature.value)
        || ownSenses !== undefined;

      const adjustedHitPoints =
        updatedSystem.size !== creature.value.system.size
          ? resolveCreatureHitPointsByRules({
              ...creature.value,
              token: updatedToken,
              system: updatedSystem,
            })
          : undefined;

      const updates: Partial<DnDCreature> = {
        token: updatedToken,
        ...(systemChanged
          ? {
              system: {
                ...updatedSystem,
                ...(adjustedHitPoints ? { hitPoints: adjustedHitPoints } : {}),
              },
            }
          : {}),
        autoSaves: autoSaves.value,
        // Владельца меняет только ГМ
        ...(isAdmin.value
          ? { ...ownershipUpdates.value, isPublic: isPublic.value }
          : {}),
      };

      if (props.creatureId) {
        requireSocket(props.socket);

        // Серверу — только то, чем поля окна отличаются от существа мира:
        // урон, пришедший, пока окно было открыто, сохранение не возвращает
        if (!(await saveEntityFields(props.socket, creature.value, updates))) {
          return;
        }

        props.onPersistedSave?.(updates);
      } else {
        props.onSave?.(updates);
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
   * Вызывается после успешного удаления существа через CreatureDeleteConfirmModal
   */
  function handleCreatureDeleted(): void {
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
    :title="CREATURE_SETTINGS_LABELS.title"
    :ui="ENTITY_SETTINGS_MODAL_UI"
    @bring-to-front="emit('bring-to-front')"
  >
    <template #body>
      <div
        v-if="creature"
        :class="ENTITY_SETTINGS_COLUMN_CLASS"
      >
        <EntitySettingsHeader
          :name="creature.name"
          :subtitle="headerSubtitle"
          :token="tokenSettings"
          :asset-port="assetPort"
          :placeholder-icon="CREATURE_ICON"
        />

        <SystemTabs
          :items="ENTITY_SETTINGS_TABS"
          :class="ENTITY_SETTINGS_COLUMN_CLASS"
          :ui="ENTITY_SETTINGS_TABS_UI"
        >
          <!-- Основное: доступ и автоматика листа -->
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

                <SettingsRow
                  :label="TOKEN_SETTINGS_LABELS.visibleToAll"
                  :hint="CREATURE_SETTINGS_LABELS.visibleToAllHint"
                >
                  <USwitch
                    v-model="isPublic"
                    :disabled="!isAdmin"
                  />
                </SettingsRow>

                <!-- ID — строкой настроек, как в окне настроек объекта
                     приложения: в подвале он теснил кнопки -->
                <SettingsRow
                  v-if="creatureId"
                  :label="CREATURE_SETTINGS_LABELS.entityId"
                >
                  <span class="font-mono text-xs text-muted select-all">
                    {{ creatureId }}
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

                <SettingsRow
                  :label="TOKEN_SETTINGS_LABELS.autoRecharge"
                  :hint="TOKEN_SETTINGS_LABELS.autoRechargeHint"
                >
                  <USwitch
                    v-model="autoRecharge"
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
              :folder-path="creatureFolderPath"
              :placeholder-icon="CREATURE_ICON"
            />
          </template>

          <template #vision>
            <TokenVisionTab
              v-model="visionSettings"
              v-model:senses="senseSettings"
              :disabled="isReadOnly"
              :summaries="visionSummaries"
            />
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
        :can-delete="Boolean(creatureId)"
        :can-edit="canEditToken"
        :is-saving="isSaving"
        :has-changes="hasChanges"
        @remove="openDeleteConfirm"
        @cancel="closeModal"
        @save="saveSettings"
      />
    </template>
  </UDraggableModal>

  <CreatureDeleteConfirmModal
    v-model:open="isDeleteConfirmOpen"
    :creature="creature"
    :socket="props.socket ?? null"
    @deleted="handleCreatureDeleted"
  />
</template>
