<script setup lang="ts">
  import type {
    ActiveEffect,
    DnDGameItem,
    Spell,
    SpellSaveDCSource,
  } from '@vtt/shared/system/dnd.js';

  import { computed, ref, watch } from 'vue';

  import { ItemImageField } from '@/shared_ui/components';
  import RichTextEditor from '@/shared_ui/components/RichTextEditor.vue';
  import UDraggableModal from '@/shared_ui/components/UDraggableModal.vue';
  import { useModalManager } from '@/shared_ui/composables/useModalManager';
  import {
    ABILITY_OPTIONS,
    areaShapeUsesHeight,
    areaShapeUsesWidth,
    getAreaSizeLabel,
    readSpellOwnSaveDC,
    SPELL_ICON,
    SPELL_USES_RECOVERY_OPTIONS,
  } from '@vtt/shared/system/dnd.js';

  import { useSpellForm } from '../../composables/useSpellForm';
  import {
    DETAIL_COLUMN_CLASS,
    DETAIL_KINDS,
    DETAIL_TABS_UI,
    DetailWindow,
  } from '../detail';
  import ActiveEffectFormModal from '../effect/ActiveEffectFormModal.vue';
  import { SaveDcField } from '../effect/form';
  import SystemTabs from '../tabs/SystemTabs.vue';
  import {
    AREA_FIELD_LABELS,
    AREA_HEIGHT_HINTS,
    DEFINITION_FORM_LABELS,
    FORM_FIELD_LABELS,
    FORM_SECTION_EDITOR_CLASS,
    FORM_SECTION_TOGGLE_UI,
    FORM_TAB_LABELS,
    MODAL_BUTTON_LABELS,
    SPELL_FORM_LABELS,
    UNSAVED_CHANGES_LABELS,
  } from './constants';
  import DamagePartRow from './DamagePartRow.vue';
  import DamagePartsEditor from './DamagePartsEditor.vue';
  import FormSection from './FormSection.vue';
  import SourceField from './SourceField.vue';
  import { extractSpellFromGameItem } from './utils/extractSpellFromGameItem';
  import WorldUnitSelect from './WorldUnitSelect.vue';

  defineOptions({ inheritAttrs: false });

  const props = defineProps<{
    /** Открыто ли модальное окно */
    open: boolean;
    /** Скрытые пропсы от useModalManager чтобы не было ворнингов */
    allowMultiple?: boolean;
    modalId?: string;
    savedPosition?: unknown;
    savedSize?: unknown;
    /** Редактируемое заклинание (при открытии из листа персонажа) */
    spell?: Spell | null;
    /** Редактируемый предмет (при открытии из ItemsPanel) */
    item?: DnDGameItem | null;
    actorId?: string;
    /**
     * Сл заклинателя для этого заклинания — окно-владелец знает лист персонажа
     * или блок существа. Нужна, чтобы «Авто» у Сл показывало число.
     */
    resolveCasterSaveDc?: (spell: SpellSaveDCSource) => number | undefined;
    /** Z-index (управляется родителем для bring-to-front) */
    zIndex?: number;
    /** Смещение позиции для каскадного расположения */
    positionOffset?: number;
  }>();

  const emit = defineEmits<{
    'close': [];
    'save': [spell: Spell];
    'bring-to-front': [];
  }>();

  /**
   * Вычисляет целевое заклинание из props.spell или props.item.spellData
   */
  const targetSpell = computed<Spell | null>(() => {
    if (props.spell) {
      return props.spell;
    }

    if (props.item && props.item.type === 'spell') {
      return extractSpellFromGameItem(props.item);
    }

    return null;
  });

  const isEditing = computed(() => !!targetSpell.value);

  const { getNextZIndex } = useModalManager();

  const {
    name,
    nameEn,
    image,
    level,
    school,
    castingTimeValue,
    castingTimeUnit,
    reactionTrigger,
    verbal,
    somatic,
    material,
    materialDescription,
    materialCost,
    materialConsumed,
    rangeInWorld,
    rangeUnitInWorld,
    rangeSpecial,
    durationValue,
    durationUnit,
    concentration,
    ritual,
    areaShape,
    areaSizeInWorld,
    areaWidthInWorld,
    areaHeightInWorld,
    areaUnitInWorld,
    areaResizable,
    targetType,
    targetCount,
    deliveryType,
    damageParts,
    autoHit,
    ignoresCover,
    saveType,
    saveEffect,
    attackAbility,
    attackBonus,
    saveDC,
    hasProjectiles,
    projectileCount,
    projectilePerSlotLevel,
    projectileTargetDistribution,
    projectileTiers,
    addProjectileTier,
    removeProjectileTier,
    hasScaling,
    scalingAdditionalDice,
    scalingAdditionalTargets,
    scalingAdditionalAreaSizeInWorld,
    scalingDescription,
    cantripScalingTiers,
    addCantripTier,
    removeCantripTier,
    addCantripTierPart,
    removeCantripTierPart,
    description,
    higherLevelDescription,
    hasUses,
    usesMax,
    usesCurrent,
    usesRecovery,
    sourceKey,
    source,
    isSRD,
    classKeys,
    activeEffects,
    SPELL_SCHOOL_OPTIONS,
    CASTING_TIME_OPTIONS,
    CLASS_KEY_OPTIONS,
    DURATION_UNIT_OPTIONS,
    TARGET_TYPE_OPTIONS,
    AREA_SHAPE_OPTIONS,
    DELIVERY_TYPE_OPTIONS,
    PROJECTILE_DISTRIBUTION_OPTIONS,
    SAVE_TYPE_OPTIONS,
    SAVE_EFFECT_OPTIONS,
    SPELL_LEVEL_OPTIONS,
    damageTypeOptions,
    buildSpell,
  } = useSpellForm(
    () => targetSpell.value,
    () => props.open,
  );

  /** Сл от заклинателя с характеристикой из формы — если лист известен */
  const casterSaveDc = computed(() =>
    props.resolveCasterSaveDc?.({
      attackAbility: attackAbility.value || undefined,
    }),
  );

  /** Сл, которую получат эффекты заклинания в «Авто» */
  const effectSourceSaveDc = computed(
    () => readSpellOwnSaveDC({ saveDC: saveDC.value }) ?? casterSaveDc.value,
  );

  /**
   * Способ применения «На себя»: атаковать себя не нужно — автоматически
   * проставляем «Автопопадание», если оно ещё не включено. Чекбокс не
   * блокируем — игрок при желании может снять галочку вручную.
   */
  watch(deliveryType, (newDeliveryType) => {
    if (newDeliveryType === 'self' && !autoHit.value) {
      autoHit.value = true;
    }
  });

  /**
   * Подсказка секции «Снаряды»: нужен ли бросок атаки на каждый снаряд,
   * не настраивается отдельно — выводится из «Способа применения» и
   * «Автопопадания», поэтому противоречивую комбинацию задать нельзя.
   */
  const projectileHintText = computed(() => {
    if (autoHit.value) {
      return SPELL_FORM_LABELS.projectileHintAuto;
    }

    if (['melee', 'ranged'].includes(deliveryType.value)) {
      return SPELL_FORM_LABELS.projectileHintAttack;
    }

    return SPELL_FORM_LABELS.projectileHintSpread;
  });

  /**
   * Показывать ли секцию «Снаряды». Снаряды осмысленны при цели-существе или
   * цели-предмете, но уже включённые не прячем: иначе после смены типа цели
   * заклинание молча сохраняло бы снаряды, которых в форме не видно.
   */
  const showProjectilesSection = computed(
    () =>
      ['creature', 'object'].includes(targetType.value) || hasProjectiles.value,
  );

  /** Заголовок секции масштабирования: у заговоров и уровневых свой */
  const scalingSectionTitle = computed(() =>
    level.value === 0
      ? SPELL_FORM_LABELS.cantripScalingTitle
      : SPELL_FORM_LABELS.scalingTitle,
  );

  /** Подсказка секции масштабирования: у заговоров и уровневых своя */
  const scalingSectionHint = computed(() =>
    level.value === 0
      ? SPELL_FORM_LABELS.cantripScalingHint
      : SPELL_FORM_LABELS.scalingHint,
  );

  /** Есть ли контент у секции масштабирования (у заговоров тиры всегда видны) */
  const scalingSectionHasContent = computed(
    () => level.value === 0 || hasScaling.value,
  );

  /** Подпись поля основного размера области (радиус либо размер стороны) */
  const areaSizeLabel = computed(() => getAreaSizeLabel(areaShape.value));

  /** Нужно ли поле ширины для текущей формы области */
  const showAreaWidth = computed(() => areaShapeUsesWidth(areaShape.value));

  /** Нужно ли поле высоты для текущей формы области */
  const showAreaHeight = computed(() => areaShapeUsesHeight(areaShape.value));

  /** Что значит пустая высота у этой формы; у форм без высоты — пусто */
  const areaHeightHint = computed(() => AREA_HEIGHT_HINTS[areaShape.value]);

  /** Классы сетки полей размеров области: по колонке на ширину и высоту */
  const areaSizeGridClass = computed(() => {
    if (showAreaWidth.value && showAreaHeight.value) {
      return 'grid-cols-[1fr_1fr_1fr_80px]';
    }

    return showAreaWidth.value || showAreaHeight.value
      ? 'grid-cols-[1fr_1fr_80px]'
      : 'grid-cols-[1fr_80px]';
  });

  // --- Эффекты ---
  const effectModalId = 'spell-effect-form-modal';
  const isEffectModalOpen = ref(false);
  const effectModalZIndex = ref<number | undefined>(undefined);
  const editingEffect = ref<ActiveEffect | undefined>(undefined);

  /** Вкладки формы */
  const tabItems = [
    { label: FORM_TAB_LABELS.main, slot: 'main' as const },
    { label: FORM_TAB_LABELS.usage, slot: 'usage' as const },
    { label: FORM_TAB_LABELS.combat, slot: 'combat' as const },
    { label: FORM_TAB_LABELS.effects, slot: 'effects' as const },
  ];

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

  /** Сохраняет форму */
  function handleSave(): void {
    emit('save', buildSpell());
    emit('close');
  }

  // --- Несохранённые изменения ---

  /** Снапшот состояния формы на момент открытия (для определения «грязности») */
  const initialFormSnapshot = ref('');

  /** Открыт ли диалог подтверждения закрытия с несохранёнными изменениями */
  const isDiscardConfirmOpen = ref(false);

  /** Z-index диалога подтверждения (поверх формы заклинания) */
  const discardConfirmZIndex = ref<number | undefined>(undefined);

  /**
   * Сериализует текущее состояние формы для сравнения с начальным снапшотом.
   * `id` обнуляется: для нового заклинания buildSpell генерирует его заново
   * при каждом вызове, что давало бы ложную «грязность».
   */
  function serializeFormState(): string {
    return JSON.stringify({ ...buildSpell(), id: '' });
  }

  // Снапшот формы при каждом открытии. Watcher объявлен ПОСЛЕ useSpellForm,
  // поэтому по порядку регистрации срабатывает после инициализации полей формы.
  watch(
    () => props.open,
    (isModalOpen) => {
      if (isModalOpen) {
        initialFormSnapshot.value = serializeFormState();
      }
    },
    { immediate: true },
  );

  /**
   * Закрывает форму («Отмена», крестик, клик мимо окна): при несохранённых
   * изменениях сначала показывает диалог подтверждения — раньше «Отмена»
   * молча теряла правки, а крестик молча сохранял.
   */
  function handleCancel(): void {
    if (serializeFormState() === initialFormSnapshot.value) {
      emit('close');

      return;
    }

    discardConfirmZIndex.value = getNextZIndex();
    isDiscardConfirmOpen.value = true;
  }

  /**
   * Обрабатывает закрытие окна (крестик/клик мимо) — как «Отмена».
   *
   * @param isModalOpen - новое состояние открытости окна
   */
  function handleOpenChange(isModalOpen: boolean): void {
    if (!isModalOpen) {
      handleCancel();
    }
  }

  /** Возвращает к редактированию (кнопка «Назад» в диалоге подтверждения) */
  function closeDiscardConfirm(): void {
    isDiscardConfirmOpen.value = false;
  }

  /** Закрывает форму без сохранения (кнопка «Отменить изменения») */
  function confirmDiscard(): void {
    isDiscardConfirmOpen.value = false;
    emit('close');
  }

  /** Сохраняет и закрывает форму (кнопка «Сохранить» в диалоге) */
  function confirmSave(): void {
    isDiscardConfirmOpen.value = false;
    handleSave();
  }

  /** Подпись над названием: правка записи или создание новой */
  const windowLabel = computed(() =>
    isEditing.value
      ? SPELL_FORM_LABELS.editTitle
      : SPELL_FORM_LABELS.createTitle,
  );
</script>

<template>
  <DetailWindow
    :open="open"
    :kind="DETAIL_KINDS.spell"
    :kind-label="windowLabel"
    :title="name"
    :subtitle="nameEn"
    :image="image"
    :initial-width="780"
    :z-index="zIndex"
    :position-offset="positionOffset"
    persist-key="SpellFormModal"
    @update:open="handleOpenChange"
    @bring-to-front="emit('bring-to-front')"
  >
    <template #default>
      <SystemTabs
        :items="tabItems"
        :class="DETAIL_COLUMN_CLASS"
        :ui="DETAIL_TABS_UI"
      >
        <!-- Вкладка «Основное» -->
        <template #main>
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
                      :placeholder="SPELL_FORM_LABELS.namePlaceholder"
                      class="w-full"
                    />
                  </UFormField>

                  <UFormField :label="FORM_FIELD_LABELS.nameEn">
                    <UInput
                      v-model="nameEn"
                      :placeholder="SPELL_FORM_LABELS.nameEnPlaceholder"
                      class="w-full"
                    />
                  </UFormField>
                </div>

                <!-- Своя картинка вместо значка -->
                <ItemImageField
                  v-model="image"
                  :icon="SPELL_ICON"
                  :name="name"
                />

                <!-- Круг и Школа -->
                <div class="grid grid-cols-2 gap-3">
                  <UFormField :label="SPELL_FORM_LABELS.level">
                    <USelect
                      v-model="level"
                      :items="SPELL_LEVEL_OPTIONS"
                      value-key="value"
                      class="w-full"
                    />
                  </UFormField>

                  <UFormField :label="SPELL_FORM_LABELS.school">
                    <USelect
                      v-model="school"
                      :items="SPELL_SCHOOL_OPTIONS"
                      value-key="value"
                      class="w-full"
                    />
                  </UFormField>
                </div>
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
                :placeholder="SPELL_FORM_LABELS.descriptionPlaceholder"
                :class="FORM_SECTION_EDITOR_CLASS"
              />
            </FormSection>

            <!-- Описание на высших кругах -->
            <FormSection
              :title="SPELL_FORM_LABELS.higherLevels"
              icon="tabler:trending-up"
              flush
            >
              <RichTextEditor
                v-model="higherLevelDescription"
                :placeholder="SPELL_FORM_LABELS.higherLevelsPlaceholder"
                :class="FORM_SECTION_EDITOR_CLASS"
              />
            </FormSection>

            <!-- Доступность классов -->
            <FormSection
              :title="SPELL_FORM_LABELS.classAvailabilityTitle"
              icon="tabler:school"
            >
              <UFormField :label="SPELL_FORM_LABELS.classKeys">
                <USelectMenu
                  v-model="classKeys"
                  :items="CLASS_KEY_OPTIONS"
                  value-key="value"
                  label-key="label"
                  multiple
                  :placeholder="SPELL_FORM_LABELS.classKeysPlaceholder"
                  class="w-full"
                />
              </UFormField>

              <p class="mt-2 text-xs text-dimmed">
                {{ SPELL_FORM_LABELS.classKeysHint }}
              </p>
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

        <!-- Вкладка «Применение» -->
        <template #usage>
          <div class="flex flex-col gap-4">
            <div class="grid grid-cols-2 gap-4">
              <!-- Время сотворения -->
              <FormSection
                :title="SPELL_FORM_LABELS.castingTitle"
                icon="tabler:clock"
              >
                <template #actions>
                  <UCheckbox
                    v-model="ritual"
                    :label="SPELL_FORM_LABELS.ritual"
                    indicator="end"
                    :ui="FORM_SECTION_TOGGLE_UI"
                  />
                </template>

                <div class="grid grid-cols-[100px_1fr] gap-3">
                  <UFormField :label="FORM_FIELD_LABELS.amount">
                    <UInput
                      v-model.number="castingTimeValue"
                      type="number"
                      class="w-full"
                    />
                  </UFormField>

                  <UFormField
                    :label="SPELL_FORM_LABELS.unit"
                    class="min-w-0"
                  >
                    <USelect
                      v-model="castingTimeUnit"
                      :items="CASTING_TIME_OPTIONS"
                      value-key="value"
                      class="w-full min-w-0"
                      :ui="{ base: 'min-w-0', value: 'truncate min-w-0' }"
                    >
                      <template #item-label="{ item: option }">
                        <UTooltip
                          :text="option.label"
                          :delay-duration="0"
                        >
                          <span class="block truncate">{{ option.label }}</span>
                        </UTooltip>
                      </template>
                    </USelect>
                  </UFormField>
                </div>

                <UFormField
                  v-if="castingTimeUnit === 'reaction'"
                  :label="SPELL_FORM_LABELS.reactionTrigger"
                  class="mt-3"
                >
                  <UInput
                    v-model="reactionTrigger"
                    class="w-full"
                  />
                </UFormField>
              </FormSection>

              <!-- Длительность -->
              <FormSection
                :title="SPELL_FORM_LABELS.durationTitle"
                icon="tabler:hourglass"
              >
                <template #actions>
                  <UCheckbox
                    v-model="concentration"
                    :label="SPELL_FORM_LABELS.concentration"
                    indicator="end"
                    :ui="FORM_SECTION_TOGGLE_UI"
                  />
                </template>

                <div class="grid grid-cols-[100px_1fr] gap-3">
                  <UFormField :label="FORM_FIELD_LABELS.amount">
                    <UInput
                      v-model.number="durationValue"
                      type="number"
                      :disabled="
                        [
                          'instantaneous',
                          'special',
                          'until-dispelled',
                        ].includes(durationUnit)
                      "
                      class="w-full"
                    />
                  </UFormField>

                  <UFormField :label="SPELL_FORM_LABELS.unit">
                    <USelect
                      v-model="durationUnit"
                      :items="DURATION_UNIT_OPTIONS"
                      value-key="value"
                      class="w-full"
                    />
                  </UFormField>
                </div>
              </FormSection>
            </div>

            <!-- Компоненты -->
            <FormSection
              :title="SPELL_FORM_LABELS.componentsTitle"
              icon="tabler:puzzle"
              :hint="SPELL_FORM_LABELS.componentsHint"
            >
              <div
                class="flex flex-wrap gap-4"
                :class="{ 'mb-3': material }"
              >
                <UCheckbox
                  v-model="verbal"
                  :label="SPELL_FORM_LABELS.verbal"
                />

                <UCheckbox
                  v-model="somatic"
                  :label="SPELL_FORM_LABELS.somatic"
                />

                <UCheckbox
                  v-model="material"
                  :label="SPELL_FORM_LABELS.material"
                />
              </div>

              <template v-if="material">
                <div class="rounded bg-elevated/30 p-3">
                  <div class="flex w-full items-start gap-3">
                    <UFormField
                      :label="SPELL_FORM_LABELS.materialDescription"
                      class="flex-1"
                    >
                      <UTextarea
                        v-model="materialDescription"
                        autoresize
                        :rows="1"
                        class="w-full"
                      />
                    </UFormField>

                    <UFormField
                      :label="SPELL_FORM_LABELS.materialCost"
                      class="w-30 shrink-0"
                    >
                      <UInput
                        v-model.number="materialCost"
                        type="number"
                        class="w-full"
                      />
                    </UFormField>

                    <div class="flex h-8 shrink-0 items-center self-end pb-0.5">
                      <UCheckbox
                        v-model="materialConsumed"
                        :label="SPELL_FORM_LABELS.materialConsumed"
                      />
                    </div>
                  </div>
                </div>
              </template>
            </FormSection>

            <!-- Заряды использования (врождённая магия вида, заклинания существ) -->
            <FormSection
              :title="SPELL_FORM_LABELS.usesTitle"
              icon="tabler:battery-2"
              :hint="SPELL_FORM_LABELS.usesHint"
            >
              <UCheckbox
                v-model="hasUses"
                :label="SPELL_FORM_LABELS.hasUses"
              />

              <div
                v-if="hasUses"
                class="mt-3 grid grid-cols-3 gap-3"
              >
                <UFormField :label="FORM_FIELD_LABELS.max">
                  <UInput
                    v-model.number="usesMax"
                    type="number"
                    :min="1"
                    class="w-full"
                  />
                </UFormField>

                <UFormField :label="SPELL_FORM_LABELS.usesCurrent">
                  <UInput
                    v-model.number="usesCurrent"
                    type="number"
                    :min="0"
                    :max="usesMax"
                    class="w-full"
                  />
                </UFormField>

                <UFormField :label="FORM_FIELD_LABELS.recovery">
                  <USelect
                    v-model="usesRecovery"
                    :items="[...SPELL_USES_RECOVERY_OPTIONS]"
                    value-key="value"
                    class="w-full"
                  />
                </UFormField>
              </div>
            </FormSection>
          </div>
        </template>

        <!-- Вкладка «Бой»: как применяется → куда достаёт → во что целится →
             что происходит → как растёт -->
        <template #combat>
          <div class="flex flex-col gap-4">
            <!-- Способ применения -->
            <FormSection
              :title="SPELL_FORM_LABELS.deliveryTitle"
              icon="tabler:wand"
            >
              <div class="grid grid-cols-3 gap-3">
                <UFormField :label="SPELL_FORM_LABELS.deliveryType">
                  <USelect
                    v-model="deliveryType"
                    :items="DELIVERY_TYPE_OPTIONS"
                    value-key="value"
                    class="w-full"
                  />
                </UFormField>

                <template v-if="['ranged', 'melee'].includes(deliveryType)">
                  <UFormField :label="FORM_FIELD_LABELS.ability">
                    <USelect
                      v-model="attackAbility"
                      :items="ABILITY_OPTIONS"
                      value-key="value"
                      :placeholder="SPELL_FORM_LABELS.attackAbilityPlaceholder"
                      class="w-full"
                    />
                  </UFormField>

                  <UFormField :label="SPELL_FORM_LABELS.attackBonus">
                    <UInput
                      v-model.number="attackBonus"
                      type="number"
                      class="w-full"
                    >
                      <template #trailing>
                        <UTooltip :text="SPELL_FORM_LABELS.attackBonusHint">
                          <UIcon
                            name="tabler:help-circle-filled"
                            class="size-4.5 cursor-help text-dimmed transition-colors hover:text-default"
                          />
                        </UTooltip>
                      </template>
                    </UInput>
                  </UFormField>
                </template>
              </div>

              <p class="mt-2 text-xs text-dimmed">
                {{ SPELL_FORM_LABELS.deliveryTypeHelp }}
              </p>
            </FormSection>

            <!-- Дистанция -->
            <FormSection
              :title="SPELL_FORM_LABELS.rangeTitle"
              icon="tabler:ruler-measure"
              :hint="SPELL_FORM_LABELS.rangeHint"
            >
              <div class="grid grid-cols-2 gap-3">
                <div class="grid grid-cols-[1fr_90px] gap-2">
                  <UFormField :label="FORM_FIELD_LABELS.range">
                    <UInput
                      v-model.number="rangeInWorld"
                      type="number"
                      class="w-full"
                    />
                  </UFormField>

                  <UFormField :label="FORM_FIELD_LABELS.unitShort">
                    <WorldUnitSelect
                      v-model="rangeUnitInWorld"
                      size="md"
                    />
                  </UFormField>
                </div>

                <UFormField :label="SPELL_FORM_LABELS.rangeSpecial">
                  <UInput
                    v-model="rangeSpecial"
                    class="w-full"
                  />
                </UFormField>
              </div>
            </FormSection>

            <!-- Цель -->
            <FormSection
              :title="SPELL_FORM_LABELS.targetTitle"
              icon="tabler:target-arrow"
            >
              <div class="grid grid-cols-3 gap-3">
                <UFormField :label="SPELL_FORM_LABELS.targetType">
                  <USelect
                    v-model="targetType"
                    :items="TARGET_TYPE_OPTIONS"
                    value-key="value"
                    class="w-full"
                  />
                </UFormField>

                <template
                  v-if="
                    ['creature', 'object'].includes(targetType)
                    && !hasProjectiles
                  "
                >
                  <UFormField :label="SPELL_FORM_LABELS.targetCount">
                    <UInput
                      v-model.number="targetCount"
                      type="number"
                      :min="1"
                      class="w-full"
                    />
                  </UFormField>

                  <UFormField
                    v-if="level > 0"
                    :label="SPELL_FORM_LABELS.scalingTargets"
                  >
                    <UInput
                      v-model.number="scalingAdditionalTargets"
                      type="number"
                      :min="0"
                      class="w-full"
                    />
                  </UFormField>
                </template>
              </div>

              <p class="mt-2 text-xs text-dimmed">
                {{ SPELL_FORM_LABELS.targetTypeHelp }}
              </p>
            </FormSection>

            <!-- Область действия (Шаблон) -->
            <FormSection
              v-if="targetType === 'area'"
              :title="SPELL_FORM_LABELS.areaTitle"
              icon="tabler:shape"
              class="transition-all duration-200"
            >
              <div class="grid grid-cols-3 gap-3">
                <UFormField
                  :label="AREA_FIELD_LABELS.shape"
                  class="col-span-1"
                >
                  <USelect
                    v-model="areaShape"
                    :items="AREA_SHAPE_OPTIONS"
                    value-key="value"
                    class="w-full"
                  />
                </UFormField>

                <div
                  class="col-span-2 grid gap-2"
                  :class="areaSizeGridClass"
                >
                  <UFormField :label="areaSizeLabel">
                    <UInput
                      v-model.number="areaSizeInWorld"
                      type="number"
                      class="w-full"
                    />
                  </UFormField>

                  <UFormField
                    v-if="showAreaWidth"
                    :label="AREA_FIELD_LABELS.width"
                  >
                    <UInput
                      v-model.number="areaWidthInWorld"
                      type="number"
                      class="w-full"
                    />
                  </UFormField>

                  <UFormField
                    v-if="showAreaHeight"
                    :label="AREA_FIELD_LABELS.height"
                  >
                    <UInput
                      v-model.number="areaHeightInWorld"
                      type="number"
                      class="w-full"
                    />
                  </UFormField>

                  <UFormField :label="FORM_FIELD_LABELS.unitShort">
                    <WorldUnitSelect
                      v-model="areaUnitInWorld"
                      size="md"
                    />
                  </UFormField>
                </div>

                <p
                  v-if="areaHeightHint"
                  class="col-span-3 text-xs text-dimmed"
                >
                  {{ areaHeightHint }}
                </p>

                <!-- Отдельной строкой: сетка размеров считает свои колонки,
                  и лишнее поле в ней сжималось в узкую полосу -->
                <UFormField
                  v-if="level > 0"
                  :label="SPELL_FORM_LABELS.scalingAreaSize"
                  :help="SPELL_FORM_LABELS.scalingAreaSizeHint"
                  class="col-span-3"
                >
                  <UInput
                    v-model.number="scalingAdditionalAreaSizeInWorld"
                    type="number"
                    :min="0"
                    class="w-40"
                  />
                </UFormField>

                <div class="col-span-3 mt-2">
                  <UCheckbox
                    v-model="areaResizable"
                    :label="AREA_FIELD_LABELS.resizable"
                    :help="SPELL_FORM_LABELS.areaResizableHelp"
                  />
                </div>
              </div>
            </FormSection>

            <!-- Снаряды -->
            <FormSection
              v-if="showProjectilesSection"
              :title="SPELL_FORM_LABELS.projectilesTitle"
              icon="tabler:meteor"
              :hint="SPELL_FORM_LABELS.projectilesHint"
              :has-content="hasProjectiles"
              class="transition-all duration-200"
            >
              <template #actions>
                <UCheckbox
                  v-model="hasProjectiles"
                  :label="SPELL_FORM_LABELS.projectilesEnable"
                  indicator="end"
                  :ui="FORM_SECTION_TOGGLE_UI"
                />
              </template>

              <div
                v-if="hasProjectiles"
                class="flex flex-col gap-3"
              >
                <p class="text-xs text-dimmed">
                  {{ projectileHintText }}
                </p>

                <div class="grid grid-cols-2 gap-3">
                  <UFormField :label="SPELL_FORM_LABELS.projectileCount">
                    <UInput
                      v-model.number="projectileCount"
                      type="number"
                      :min="1"
                      class="w-full"
                    />
                  </UFormField>

                  <UFormField
                    v-if="level > 0"
                    :label="SPELL_FORM_LABELS.projectilePerSlotLevel"
                  >
                    <UInput
                      v-model.number="projectilePerSlotLevel"
                      type="number"
                      :min="0"
                      class="w-full"
                    />
                  </UFormField>
                </div>

                <UFormField :label="SPELL_FORM_LABELS.projectileDistribution">
                  <URadioGroup
                    v-model="projectileTargetDistribution"
                    :items="[...PROJECTILE_DISTRIBUTION_OPTIONS]"
                    value-key="value"
                  />
                </UFormField>

                <!-- Пороги уровня персонажа (заговоры) -->
                <template v-if="level === 0">
                  <p class="text-xs text-dimmed">
                    {{ SPELL_FORM_LABELS.projectileTiersHint }}
                  </p>

                  <div
                    v-for="(tier, tierIndex) in projectileTiers"
                    :key="tierIndex"
                    class="grid grid-cols-[1fr_1fr_auto] items-end gap-3"
                  >
                    <UFormField :label="SPELL_FORM_LABELS.projectileTierLevel">
                      <UInput
                        v-model.number="tier.level"
                        type="number"
                        :min="1"
                        :max="20"
                        class="w-full"
                      />
                    </UFormField>

                    <UFormField :label="SPELL_FORM_LABELS.projectileTierCount">
                      <UInput
                        v-model.number="tier.count"
                        type="number"
                        :min="1"
                        class="w-full"
                      />
                    </UFormField>

                    <UButton
                      icon="tabler:trash"
                      color="error"
                      variant="ghost"
                      size="xs"
                      :aria-label="SPELL_FORM_LABELS.projectileTierRemove"
                      class="mb-1"
                      @click.left.exact.prevent="
                        removeProjectileTier(tierIndex)
                      "
                    />
                  </div>

                  <UButton
                    icon="tabler:plus"
                    variant="soft"
                    size="sm"
                    class="self-start"
                    @click.left.exact.prevent="addProjectileTier"
                  >
                    {{ SPELL_FORM_LABELS.projectileTierAdd }}
                  </UButton>
                </template>
              </div>
            </FormSection>

            <!-- Спасбросок -->
            <FormSection
              :title="FORM_FIELD_LABELS.savingThrow"
              icon="tabler:shield"
              :hint="SPELL_FORM_LABELS.saveHint"
            >
              <div class="grid grid-cols-2 gap-3">
                <UFormField :label="FORM_FIELD_LABELS.ability">
                  <USelect
                    v-model="saveType"
                    :items="SAVE_TYPE_OPTIONS"
                    value-key="value"
                    class="w-full"
                  />
                </UFormField>

                <UFormField
                  v-if="saveType !== 'none'"
                  :label="FORM_FIELD_LABELS.saveEffect"
                >
                  <USelect
                    v-model="saveEffect"
                    :items="SAVE_EFFECT_OPTIONS"
                    value-key="value"
                    class="w-full"
                  />
                </UFormField>

                <SaveDcField
                  v-model="saveDC"
                  class="col-span-2"
                  :label="SPELL_FORM_LABELS.ownSaveDc"
                  :description="SPELL_FORM_LABELS.ownSaveDcHint"
                  :auto-allowed="true"
                  :auto-label="SPELL_FORM_LABELS.ownSaveDcAuto"
                  :auto-value="casterSaveDc"
                />

                <UCheckbox
                  v-model="ignoresCover"
                  class="col-span-2"
                  :label="SPELL_FORM_LABELS.ignoresCover"
                  :description="SPELL_FORM_LABELS.ignoresCoverHint"
                />
              </div>
            </FormSection>

            <!-- Урон и лечение -->
            <FormSection
              :title="SPELL_FORM_LABELS.damageTitle"
              icon="tabler:swords"
              :hint="SPELL_FORM_LABELS.damageHint"
            >
              <template #actions>
                <UCheckbox
                  v-model="autoHit"
                  :label="SPELL_FORM_LABELS.autoHit"
                  indicator="end"
                  :ui="FORM_SECTION_TOGGLE_UI"
                />
              </template>

              <DamagePartsEditor
                v-model="damageParts"
                :damage-type-options="damageTypeOptions"
                :allow-empty="true"
              />
            </FormSection>

            <!-- Масштабирование -->
            <FormSection
              class="transition-all duration-200"
              :title="scalingSectionTitle"
              icon="tabler:trending-up"
              :hint="scalingSectionHint"
              :has-content="scalingSectionHasContent"
            >
              <template
                v-if="level > 0"
                #actions
              >
                <UCheckbox
                  v-model="hasScaling"
                  :label="SPELL_FORM_LABELS.hasScaling"
                  indicator="end"
                  :ui="FORM_SECTION_TOGGLE_UI"
                />
              </template>

              <!-- Для заклинаний уровня > 0 -->
              <div
                v-if="level > 0"
                class="w-full"
              >
                <div
                  v-if="hasScaling"
                  class="flex flex-col gap-3"
                >
                  <UFormField :label="SPELL_FORM_LABELS.scalingDice">
                    <UInput
                      v-model="scalingAdditionalDice"
                      :placeholder="SPELL_FORM_LABELS.scalingDicePlaceholder"
                      class="w-full"
                    />
                  </UFormField>

                  <UFormField :label="SPELL_FORM_LABELS.scalingDescription">
                    <UInput
                      v-model="scalingDescription"
                      class="w-full"
                    />
                  </UFormField>
                </div>
              </div>

              <!-- Для заговоров (уровень 0) -->
              <div
                v-else
                class="flex flex-col gap-3"
              >
                <p class="text-xs text-dimmed">
                  {{ SPELL_FORM_LABELS.cantripTiersHint }}
                </p>

                <!-- Тиры масштабирования -->
                <div
                  v-for="(tier, tierIndex) in cantripScalingTiers"
                  :key="tierIndex"
                  class="flex flex-col gap-3 rounded-lg border border-default p-3"
                >
                  <div class="flex items-center justify-between gap-3">
                    <UFormField
                      :label="SPELL_FORM_LABELS.cantripTierLevel"
                      class="flex-1"
                    >
                      <UInput
                        v-model.number="tier.level"
                        type="number"
                        :min="1"
                        :max="20"
                        :placeholder="
                          SPELL_FORM_LABELS.cantripTierLevelPlaceholder
                        "
                        class="w-full"
                      />
                    </UFormField>

                    <UButton
                      icon="tabler:trash"
                      color="error"
                      variant="ghost"
                      size="xs"
                      :aria-label="SPELL_FORM_LABELS.cantripTierRemove"
                      class="mt-5 shrink-0"
                      @click.left.exact.prevent="removeCantripTier(tierIndex)"
                    />
                  </div>

                  <DamagePartRow
                    v-for="(_part, partIndex) in tier.parts"
                    :key="partIndex"
                    v-model="tier.parts[partIndex]"
                    :index="partIndex"
                    :damage-type-options="damageTypeOptions"
                    :can-remove="tier.parts.length > 1"
                    @remove="removeCantripTierPart(tierIndex, partIndex)"
                  />

                  <UButton
                    icon="tabler:plus"
                    variant="soft"
                    size="sm"
                    class="self-start"
                    @click.left.exact.prevent="addCantripTierPart(tierIndex)"
                  >
                    {{ SPELL_FORM_LABELS.cantripTierAddPart }}
                  </UButton>
                </div>

                <UButton
                  icon="tabler:plus"
                  variant="soft"
                  size="sm"
                  class="self-start"
                  @click.left.exact.prevent="addCantripTier"
                >
                  {{ SPELL_FORM_LABELS.cantripTierAdd }}
                </UButton>
              </div>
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
          @click.left.exact.prevent="handleCancel"
        />

        <UButton
          :label="
            isEditing ? MODAL_BUTTON_LABELS.save : MODAL_BUTTON_LABELS.create
          "
          color="primary"
          :disabled="!name.trim()"
          @click.left.exact.prevent="handleSave"
        />
      </div>
    </template>
  </DetailWindow>

  <!-- Подтверждение закрытия с несохранёнными изменениями -->
  <UDraggableModal
    v-model:open="isDiscardConfirmOpen"
    :draggable="false"
    :resizable="false"
    :blocking="true"
    :min-width="400"
    :min-height="160"
    :z-index="discardConfirmZIndex"
    :title="UNSAVED_CHANGES_LABELS.title"
  >
    <template #body>
      <div class="space-y-4">
        <p class="text-sm text-toned">
          {{ SPELL_FORM_LABELS.discardQuestion }}
        </p>

        <div class="flex justify-end gap-2">
          <UButton
            variant="ghost"
            color="neutral"
            size="sm"
            @click.left.exact.prevent="closeDiscardConfirm"
          >
            {{ MODAL_BUTTON_LABELS.back }}
          </UButton>

          <UButton
            variant="ghost"
            color="error"
            size="sm"
            @click.left.exact.prevent="confirmDiscard"
          >
            {{ UNSAVED_CHANGES_LABELS.discard }}
          </UButton>

          <UButton
            color="primary"
            size="sm"
            :disabled="!name.trim()"
            @click.left.exact.prevent="confirmSave"
          >
            {{ MODAL_BUTTON_LABELS.save }}
          </UButton>
        </div>
      </div>
    </template>
  </UDraggableModal>

  <ActiveEffectFormModal
    v-model:open="isEffectModalOpen"
    :modal-id="effectModalId"
    :z-index="effectModalZIndex"
    :effect="editingEffect"
    context="spell"
    :zone-available="targetType === 'area'"
    :source-save-dc="effectSourceSaveDc"
    @save="saveCustomEffect"
  />
</template>
