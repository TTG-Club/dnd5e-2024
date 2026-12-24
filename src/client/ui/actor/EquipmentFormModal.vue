<script setup lang="ts">
  import type {
    ActiveEffect,
    DnDEquipmentCategory,
    DnDGameItem,
  } from '@vtt/shared/system/dnd.js';

  import { computed, ref } from 'vue';

  import { ItemImageField } from '@/shared_ui/components';
  import RichTextEditor from '@/shared_ui/components/RichTextEditor.vue';
  import { useModalManager } from '@/shared_ui/composables/useModalManager';
  import { getEquipmentCategoryIcon } from '@vtt/shared/system/dnd.js';

  import { createItemFormCloseHandler } from '../../composables/itemFormClose';
  import { useEquipmentForm } from '../../composables/useEquipmentForm';
  import {
    DETAIL_COLUMN_CLASS,
    DETAIL_KINDS,
    DETAIL_TABS_UI,
    DetailWindow,
  } from '../detail';
  import ActiveEffectFormModal from '../effect/ActiveEffectFormModal.vue';
  import SystemTabs from '../tabs/SystemTabs.vue';
  import {
    DEFINITION_FORM_LABELS,
    EQUIPMENT_FORM_LABELS,
    FORM_FIELD_LABELS,
    FORM_SECTION_EDITOR_CLASS,
    FORM_TAB_LABELS,
    ITEM_FORM_LABELS,
    ITEM_USES_LABELS,
    MODAL_BUTTON_LABELS,
  } from './constants';
  import FormSection from './FormSection.vue';
  import ItemActiveWhenCarriedField from './ItemActiveWhenCarriedField.vue';
  import ItemConsumableField from './ItemConsumableField.vue';
  import ItemContainerFields from './ItemContainerFields.vue';
  import ItemCostWeightFields from './ItemCostWeightFields.vue';
  import ItemUsesFields from './ItemUsesFields.vue';
  import SourceField from './SourceField.vue';

  const props = defineProps<{
    /** Открыто ли модальное окно */
    open: boolean;
    /** Скрытые пропсы от useModalManager чтобы не было ворнингов */
    allowMultiple?: boolean;
    modalId?: string;
    savedPosition?: unknown;
    savedSize?: unknown;
    /** Редактируемый доспех (null = создание) */
    item: DnDGameItem | null;
    /**
     * Тип экипировки, выбранный заранее на вкладке «Подробнее». Работает только
     * при создании: у правки тип берётся из самой записи. Так пункт меню
     * «Безделушка» открывает эту же форму, но уже безделушкой.
     */
    createCategory?: DnDEquipmentCategory;
    /**
     * Отметить запись магической. Как и {@link createCategory}, работает только
     * при создании: так пункт меню «Магический предмет» открывает эту же форму,
     * но со свойством «магическое» — вместе с редкостью, настройкой и бонусом.
     */
    createMagical?: boolean;
    /** Z-index (управляется родителем для bring-to-front) */
    zIndex?: number;
    /** Смещение позиции для каскадного расположения */
    positionOffset?: number;
  }>();

  const emit = defineEmits<{
    'close': [];
    'save': [item: DnDGameItem];
    'bring-to-front': [];
  }>();

  const { getNextZIndex } = useModalManager();

  const {
    name,
    nameEn,
    image,
    description,
    baseType,
    equipmentCategory,
    baseArmorAC,
    maxDexBonus,
    strengthRequirement,
    weight,
    costValue,
    costCurrency,
    sourceKey,
    source,
    isSRD,
    isMagical,
    magicAttunement,
    isAttuned,
    activeWhenCarried,
    magicBonus,
    rarity,
    isShield,
    isActualArmor,
    categoryOptions,
    baseTypeOptions,
    equipmentPropertyOptions,
    selectedEquipmentProperties,
    toggleEquipmentProperty,
    buildArmor,
    activeEffects,
    itemUses,
    consumable,
    isContainer,
    containerCapacity,
    containerWeightless,
  } = useEquipmentForm(
    () => props.item,
    () => props.open,
    () => props.createCategory,
    () => props.createMagical,
  );

  /** Значок предмета без своей картинки — по типу экипировки */
  const equipmentIcon = computed(() =>
    getEquipmentCategoryIcon(equipmentCategory.value),
  );

  /** Вкладки формы */
  const tabItems = [
    {
      label: FORM_TAB_LABELS.general,
      slot: 'general' as const,
    },
    {
      label: FORM_TAB_LABELS.details,
      slot: 'details' as const,
    },
    {
      label: FORM_TAB_LABELS.effects,
      slot: 'effects' as const,
    },
  ];

  // --- Состояние модалки создания/редактирования эффекта ---
  const effectModalId = 'equipment-effect-form-modal';
  const isEffectModalOpen = ref(false);
  const effectModalZIndex = ref<number | undefined>(undefined);
  const editingEffect = ref<ActiveEffect | undefined>(undefined);

  function createCustomEffect() {
    editingEffect.value = undefined;
    isEffectModalOpen.value = true;
    effectModalZIndex.value = getNextZIndex();
  }

  function editCustomEffect(effect: ActiveEffect) {
    editingEffect.value = effect;
    isEffectModalOpen.value = true;
    effectModalZIndex.value = getNextZIndex();
  }

  function deleteCustomEffect(effectId: string) {
    activeEffects.value = activeEffects.value.filter(
      (effect) => effect.id !== effectId,
    );
  }

  function toggleCustomEffect(effectId: string) {
    const effect = activeEffects.value.find(
      (existing) => existing.id === effectId,
    );

    if (effect) {
      effect.disabled = !effect.disabled;
    }
  }

  function saveCustomEffect(newEffect: ActiveEffect) {
    const index = activeEffects.value.findIndex(
      (existing) => existing.id === newEffect.id,
    );

    if (index !== -1) {
      activeEffects.value[index] = newEffect;
    } else {
      activeEffects.value.push(newEffect);
    }
  }

  /** Опции настройки магического предмета */
  const attunementOptions = [
    { label: ITEM_FORM_LABELS.attunementNone, value: 'none' as const },
    { label: ITEM_FORM_LABELS.attunementRequired, value: 'required' as const },
    { label: ITEM_FORM_LABELS.attunementOptional, value: 'optional' as const },
  ];

  /** Сохраняет форму */
  function handleSave(): void {
    emit('save', buildArmor());
    emit('close');
  }

  /** Подпись над названием: правка записи или создание новой */
  const windowLabel = computed(() =>
    props.item
      ? EQUIPMENT_FORM_LABELS.editTitle
      : EQUIPMENT_FORM_LABELS.createTitle,
  );

  const handleOpenChange = createItemFormCloseHandler({
    isEditing: () => Boolean(props.item),
    save: handleSave,
    discard: () => emit('close'),
  });
</script>

<template>
  <DetailWindow
    :open="open"
    :kind="DETAIL_KINDS.equipment"
    :kind-label="windowLabel"
    :title="name"
    :subtitle="nameEn"
    :image="image"
    :icon="equipmentIcon"
    :initial-width="500"
    :z-index="zIndex"
    :position-offset="positionOffset"
    persist-key="EquipmentFormModal"
    @update:open="handleOpenChange"
    @bring-to-front="emit('bring-to-front')"
  >
    <template #default>
      <SystemTabs
        :items="tabItems"
        :class="DETAIL_COLUMN_CLASS"
        :ui="DETAIL_TABS_UI"
      >
        <!-- Вкладка «Общие» -->
        <template #general>
          <div class="flex flex-col gap-4">
            <FormSection
              :title="DEFINITION_FORM_LABELS.generalTitle"
              icon="tabler:id"
            >
              <div class="flex flex-col gap-3">
                <!-- Название и Английское название -->
                <div class="grid grid-cols-2 gap-3">
                  <UFormField :label="FORM_FIELD_LABELS.name">
                    <UInput
                      v-model="name"
                      :placeholder="EQUIPMENT_FORM_LABELS.namePlaceholder"
                      class="w-full"
                    />
                  </UFormField>

                  <UFormField :label="FORM_FIELD_LABELS.nameEn">
                    <UInput
                      v-model="nameEn"
                      :placeholder="EQUIPMENT_FORM_LABELS.nameEnPlaceholder"
                      class="w-full"
                    />
                  </UFormField>
                </div>

                <!-- Своя картинка вместо значка -->
                <ItemImageField
                  v-model="image"
                  :icon="equipmentIcon"
                  :name="name"
                />
              </div>
            </FormSection>

            <!-- Описание -->
            <FormSection
              :title="FORM_FIELD_LABELS.description"
              icon="tabler:file-text"
              flush
            >
              <RichTextEditor
                v-model="description"
                :placeholder="EQUIPMENT_FORM_LABELS.descriptionPlaceholder"
                :class="FORM_SECTION_EDITOR_CLASS"
              />
            </FormSection>

            <!-- Стоимость + Вес -->
            <FormSection
              :title="ITEM_FORM_LABELS.costWeightTitle"
              icon="tabler:coins"
            >
              <ItemCostWeightFields
                v-model:cost-value="costValue"
                v-model:cost-currency="costCurrency"
                v-model:weight="weight"
                v-model:rarity="rarity"
              />
            </FormSection>

            <!-- Источник -->
            <FormSection
              :title="FORM_FIELD_LABELS.source"
              icon="tabler:book-2"
            >
              <SourceField
                v-model:source-key="sourceKey"
                v-model:source="source"
              />

              <UCheckbox
                v-model="isSRD"
                :label="FORM_FIELD_LABELS.srd"
                class="mt-2"
              />
            </FormSection>
          </div>
        </template>

        <!-- Вкладка «Подробнее» -->
        <template #details>
          <div class="flex flex-col gap-4">
            <!-- Основное -->
            <FormSection
              :title="FORM_TAB_LABELS.main"
              icon="tabler:category"
              :hint="EQUIPMENT_FORM_LABELS.categoryHint"
            >
              <div class="flex flex-col gap-3">
                <!-- Тип экипировки -->
                <UFormField :label="EQUIPMENT_FORM_LABELS.category">
                  <USelect
                    v-model="equipmentCategory"
                    :items="categoryOptions"
                    value-key="value"
                    class="w-full"
                  />
                </UFormField>

                <!-- Базовый тип (только для брони) -->
                <UFormField
                  v-if="isActualArmor"
                  :label="ITEM_FORM_LABELS.baseType"
                >
                  <USelect
                    v-model="baseType"
                    :items="baseTypeOptions"
                    value-key="value"
                    :placeholder="ITEM_FORM_LABELS.selectTypePlaceholder"
                    class="w-full"
                  />

                  <p class="mt-1 text-xs text-dimmed">
                    {{ EQUIPMENT_FORM_LABELS.baseTypeHelp }}
                  </p>
                </UFormField>
              </div>
            </FormSection>

            <!-- Свойства экипировки -->
            <FormSection
              :title="EQUIPMENT_FORM_LABELS.propertiesTitle"
              icon="tabler:tags"
              :hint="EQUIPMENT_FORM_LABELS.propertiesHint"
            >
              <div class="flex flex-wrap gap-2">
                <UPopover
                  v-for="prop in equipmentPropertyOptions"
                  :key="prop.value"
                  mode="hover"
                  :open-delay="300"
                  :ui="{ content: 'max-w-xs p-3' }"
                >
                  <UButton
                    :label="prop.label"
                    size="xs"
                    :color="
                      selectedEquipmentProperties.includes(prop.value)
                        ? 'primary'
                        : 'neutral'
                    "
                    :variant="
                      selectedEquipmentProperties.includes(prop.value)
                        ? 'solid'
                        : 'outline'
                    "
                    class="cursor-pointer"
                    @click.left.exact.prevent="
                      toggleEquipmentProperty(prop.value)
                    "
                  />

                  <template #content>
                    <p class="text-xs leading-relaxed text-toned">
                      {{ prop.description }}
                    </p>
                  </template>
                </UPopover>
              </div>
            </FormSection>

            <!-- Защита (только для брони) -->
            <FormSection
              v-if="isActualArmor"
              :title="EQUIPMENT_FORM_LABELS.protectionTitle"
              icon="tabler:shield-half"
              :hint="EQUIPMENT_FORM_LABELS.protectionHint"
            >
              <div class="flex flex-col gap-3">
                <!-- КЗ -->
                <div class="grid grid-cols-2 gap-3">
                  <UFormField
                    :label="
                      isShield
                        ? EQUIPMENT_FORM_LABELS.shieldBonus
                        : EQUIPMENT_FORM_LABELS.baseArmorClass
                    "
                  >
                    <UInput
                      v-model.number="baseArmorAC"
                      type="number"
                      :min="0"
                      class="w-full"
                    />
                  </UFormField>

                  <!-- Макс. бонус Ловкости (не для щита) -->
                  <UFormField
                    v-if="!isShield"
                    :label="EQUIPMENT_FORM_LABELS.maxDexBonus"
                  >
                    <UInput
                      v-model.number="maxDexBonus"
                      type="number"
                      :min="0"
                      :placeholder="
                        equipmentCategory === 'light'
                          ? EQUIPMENT_FORM_LABELS.unlimitedDexPlaceholder
                          : ''
                      "
                      class="w-full"
                    />
                  </UFormField>
                </div>

                <!-- Разница пустого значения и нуля у «Макс. +Лов.» -->
                <p
                  v-if="!isShield"
                  class="text-xs text-dimmed"
                >
                  {{ EQUIPMENT_FORM_LABELS.maxDexBonusHelp }}
                </p>

                <!-- Требование Силы -->
                <UFormField
                  v-if="!isShield"
                  :label="EQUIPMENT_FORM_LABELS.strengthRequirement"
                >
                  <UInput
                    v-model.number="strengthRequirement"
                    type="number"
                    :min="0"
                    :placeholder="ITEM_FORM_LABELS.zeroPlaceholder"
                    class="w-full"
                  />

                  <p class="mt-1 text-xs text-dimmed">
                    {{ EQUIPMENT_FORM_LABELS.strengthRequirementHelp }}
                  </p>
                </UFormField>
              </div>
            </FormSection>

            <!-- Блок «Магическое» -->
            <FormSection
              v-if="isMagical"
              :title="ITEM_FORM_LABELS.magicalTitle"
              icon="tabler:sparkles"
              :hint="EQUIPMENT_FORM_LABELS.magicalHint"
            >
              <div class="flex flex-col gap-3">
                <div class="grid grid-cols-2 items-start gap-3">
                  <UFormField :label="ITEM_FORM_LABELS.attunement">
                    <USelect
                      v-model="magicAttunement"
                      :items="attunementOptions"
                      value-key="value"
                      class="w-full"
                    />
                  </UFormField>

                  <UFormField :label="ITEM_FORM_LABELS.magicBonus">
                    <UInput
                      v-model.number="magicBonus"
                      type="number"
                      :min="0"
                      :max="10"
                      :placeholder="ITEM_FORM_LABELS.magicBonusPlaceholder"
                      class="w-full"
                    />
                  </UFormField>
                </div>

                <UCheckbox
                  v-if="
                    magicAttunement === 'required'
                    || magicAttunement === 'optional'
                  "
                  v-model="isAttuned"
                  :label="ITEM_FORM_LABELS.attuned"
                />

                <ItemActiveWhenCarriedField v-model="activeWhenCarried" />
              </div>
            </FormSection>

            <!-- Блок «Заряды» -->
            <FormSection
              v-if="isMagical"
              :title="ITEM_USES_LABELS.title"
              icon="tabler:battery-2"
            >
              <ItemUsesFields v-model="itemUses" />
            </FormSection>

            <!-- Блок «Расход»: зелья, свитки, стрелы -->
            <FormSection
              :title="EQUIPMENT_FORM_LABELS.consumptionTitle"
              icon="tabler:flask"
            >
              <ItemConsumableField v-model="consumable" />
            </FormSection>

            <!-- Блок «Контейнер»: рюкзак, мешок, сундук -->
            <FormSection
              :title="EQUIPMENT_FORM_LABELS.containerTitle"
              icon="tabler:backpack"
            >
              <ItemContainerFields
                v-model:is-container="isContainer"
                v-model:capacity="containerCapacity"
                v-model:weightless="containerWeightless"
              />
            </FormSection>
          </div>
        </template>

        <!-- Вкладка «Эффекты» -->
        <template #effects>
          <FormSection
            :title="FORM_TAB_LABELS.effects"
            icon="tabler:sparkles"
            :add-label="MODAL_BUTTON_LABELS.addEffect"
            @add="createCustomEffect"
          >
            <div class="space-y-1">
              <div
                v-for="effect in activeEffects"
                :key="effect.id"
                class="group flex min-h-11 items-center gap-2 rounded-lg bg-elevated/50 p-2 transition-colors hover:bg-accented/50"
                :class="{ 'opacity-50 grayscale': effect.disabled }"
              >
                <UIcon
                  :name="effect.icon || 'tabler:bolt'"
                  class="size-5 shrink-0"
                  :class="effect.disabled ? 'text-dimmed' : 'text-primary'"
                />

                <div class="min-w-0 flex-1">
                  <div
                    class="flex items-center gap-2 text-sm leading-none font-medium"
                  >
                    <span class="truncate">{{ effect.name }}</span>
                  </div>

                  <div
                    v-if="effect.description"
                    class="mt-0.5 truncate text-[10px] text-dimmed"
                  >
                    {{ effect.description }}
                  </div>
                </div>

                <div class="flex shrink-0 items-center gap-1.5">
                  <USwitch
                    :model-value="!effect.disabled"
                    size="sm"
                    checked-icon="tabler:check"
                    unchecked-icon="tabler:x"
                    @update:model-value="toggleCustomEffect(effect.id)"
                  />

                  <div class="ml-1 flex gap-1">
                    <UButton
                      icon="tabler:pencil"
                      size="xs"
                      variant="ghost"
                      color="neutral"
                      class="px-1.5"
                      @click.left.exact.prevent="editCustomEffect(effect)"
                    />

                    <UButton
                      icon="tabler:trash"
                      size="xs"
                      variant="ghost"
                      color="error"
                      class="px-1.5"
                      @click.left.exact.prevent="deleteCustomEffect(effect.id)"
                    />
                  </div>
                </div>
              </div>
            </div>
          </FormSection>
        </template>
      </SystemTabs>
    </template>

    <template #footer>
      <div class="flex justify-end gap-3">
        <UButton
          :label="MODAL_BUTTON_LABELS.cancel"
          color="neutral"
          variant="ghost"
          @click.left.exact.prevent="emit('close')"
        />

        <UButton
          :label="item ? MODAL_BUTTON_LABELS.save : MODAL_BUTTON_LABELS.create"
          color="primary"
          :disabled="!name.trim()"
          @click.left.exact.prevent="handleSave"
        />
      </div>
    </template>
  </DetailWindow>

  <ActiveEffectFormModal
    v-model:open="isEffectModalOpen"
    :modal-id="effectModalId"
    :z-index="effectModalZIndex"
    :effect="editingEffect"
    context="item"
    @save="saveCustomEffect"
  />
</template>
