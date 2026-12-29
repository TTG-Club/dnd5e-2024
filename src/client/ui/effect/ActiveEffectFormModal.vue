<!--
  Окно активного эффекта: шапка с живой сводкой и вкладки. Шапка и ряд вкладок
  стоят на месте, листается только содержимое вкладки; отметки на вкладках
  показывают, что уже настроено.

  Какие вкладки и поля показать, решает движок по МЕСТУ окна (`context`) и
  текущей настройке эффекта (`resolveEffectFormLayout`): у пассивной черты нет
  спасброска, у зоны «пока внутри» — урона при срабатывании, у действия
  существа — выбора «на себя». Старое ядро места не передаёт — тогда оно
  выводится из прежних пропов, а без них окно показывает всё, как раньше.

  Черновик заменяется целиком на каждое изменение: вкладки получают эффект и
  отдают новый объект, ничего не меняя на месте.
-->
<script setup lang="ts">
  import type { TabsItem } from '@nuxt/ui';

  import type {
    ActiveEffect,
    EffectFormContext,
    InertEffectField,
  } from '@vtt/shared/system/dnd.js';

  import type { EffectFormTabKey } from './effectFormTabs';

  import { computed, ref, shallowRef, watch } from 'vue';

  import { generateId } from '@vtt/shared';
  import {
    clearInertEffectFields,
    createEffectForContext,
    describeEffectScenario,
    listEffectFormSteps,
    listInertEffectFields,
    normalizeEffectDraft,
    removeEffectTrigger,
    resolveEffectFormContext,
    resolveEffectFormLayout,
    upgradeEffectDraft,
  } from '@vtt/shared/system/dnd.js';

  import { useWorldDistance } from '../../composables/worldDistance';
  import {
    ACTIVE_EFFECT_DEFAULTS,
    MODAL_BUTTON_LABELS,
  } from '../actor/constants';
  import { DetailWindow } from '../detail';
  import { ENTITY_SETTINGS_COLUMN_CLASS } from '../entity-settings';
  import SystemTabs from '../tabs/SystemTabs.vue';
  import {
    ACTIVE_EFFECT_FORM_LABELS,
    ACTIVE_EFFECT_FORM_MODAL_SIZE,
    EFFECT_FORM_TAB_BODY_CLASS,
    EFFECT_FORM_TAB_MARK_LABELS,
    EFFECT_MODIFIERS_STEP_TITLES,
  } from './constants';
  import {
    EFFECT_FORM_FALLBACK_TAB,
    hasEffectApplicationSettings,
    hasEffectDeliveryChoice,
    isEffectAuraTab,
    listEffectFormTabs,
    listEffectFormTabWarnings,
    listSecondaryEffectFormTabs,
    readEffectFormTabCount,
    resolveEffectFormTabAppearance,
    resolveEffectFormTabMarks,
    resolveInitialEffectFormTab,
  } from './effectFormTabs';
  import {
    EffectCastRuleSection,
    EffectDamageStep,
    EffectDeliveryChoice,
    EffectDescriptionSection,
    EffectDurationStep,
    EffectEscapeSection,
    EffectFormHeader,
    EffectInertFieldsNotice,
    EffectLightSection,
    EffectModifiersStep,
    EffectSaveOverrideSection,
    EffectSaveStep,
    EffectStagesSection,
    EffectTriggersStep,
    EffectTriggerStep,
  } from './form';
  import { EFFECT_FORM_TABS_UI } from './form/effectFormUi';

  /** Вкладка окна: имя слота с содержимым и отметки рядом с подписью */
  interface EffectFormTabItem extends TabsItem {
    value: EffectFormTabKey;
    slot: EffectFormTabKey;
    /** Сколько записей в списке вкладки; `null` — числа у отметки нет */
    count: number | null;
    /** Раздел вкладки включён или заполнен */
    isFilled: boolean;
    /** На вкладке есть настройка, которая в этом месте не работает */
    warning: boolean;
  }

  interface Props {
    open: boolean;
    modalId: string;
    zIndex?: number;
    /** Редактируемый эффект; без него окно заводит новый */
    effect?: ActiveEffect;
    savedPosition?: { x: number; y: number };
    savedSize?: { width: number; height: number };
    onSave?: (effect: ActiveEffect) => void;
    /**
     * Место окна: задаёт, какие вкладки и поля показать. Не задано — общее
     * окно.
     */
    context?: EffectFormContext;
    /**
     * Пропы окна зоны, которые ядро передаёт рядом с `context` для систем, не
     * знающих места окна. Раскладку задаёт `context`; пропы объявлены, чтобы
     * Vue не клал их атрибутами на корень окна.
     */
    hideAura?: boolean;
    /** Проп окна зоны от ядра — как `hideAura` */
    showAreaTrigger?: boolean;
    /**
     * Есть ли у заклинания область — где появиться зоне на месте шаблона. Не
     * задано — доставка «зоной» не прячется.
     */
    zoneAvailable?: boolean;
    /**
     * Сл источника, которую подставит «Авто» у полей Сл: окно-владелец знает
     * заклинателя или действие и показывает число. Не задано — видна только
     * подпись «Сл заклинателя».
     */
    sourceSaveDc?: number;
  }

  const props = withDefaults(defineProps<Props>(), {
    zIndex: undefined,
    effect: undefined,
    savedPosition: undefined,
    savedSize: undefined,
    onSave: () => {},
    context: undefined,
    hideAura: false,
    showAreaTrigger: false,
    zoneAvailable: undefined,
    sourceSaveDc: undefined,
  });

  const { measure } = useWorldDistance();

  const emit = defineEmits<{
    'update:open': [value: boolean];
    'save': [effect: ActiveEffect];
    'bring-to-front': [];
    'close': [];
  }>();

  const isOpen = computed({
    get: () => props.open,
    set: (value) => {
      emit('update:open', value);
    },
  });

  const context = computed(() => resolveEffectFormContext(props.context));

  /**
   * Черновик для открытия окна: копия редактируемого эффекта либо новый эффект
   * с доставкой по умолчанию для места окна.
   *
   * @returns черновик
   */
  function createDraft(): ActiveEffect {
    if (props.effect) {
      // Копия отвязывает черновик от записи владельца: отмена окна не должна
      // оставлять правок в ней
      const copy: ActiveEffect = JSON.parse(JSON.stringify(props.effect));

      return upgradeEffectDraft(copy, context.value);
    }

    return {
      ...createEffectForContext(
        context.value,
        generateId('effect'),
        ACTIVE_EFFECT_DEFAULTS.name,
      ),
      icon: ACTIVE_EFFECT_DEFAULTS.icon,
    };
  }

  /** Черновик эффекта; меняется только заменой целиком */
  const draft = shallowRef<ActiveEffect>(createDraft());

  /**
   * Ключ содержимого окна. Окно смонтировано постоянно, и без нового ключа
   * раскрытые разделы и открытые библиотеки прошлого эффекта переезжали бы в
   * следующий.
   */
  const formKey = ref(0);

  /** Открытая вкладка */
  const activeTab = ref<EffectFormTabKey>(EFFECT_FORM_FALLBACK_TAB);

  /** Показывать приоритет у всех модификаторов */
  const showPriorityField = ref(false);

  const layout = computed(() =>
    resolveEffectFormLayout(context.value, draft.value, {
      zoneAvailable: props.zoneAvailable,
    }),
  );

  const steps = computed(() => listEffectFormSteps(layout.value));

  /** Над вкладками есть главные выборы: как действует, на кого и когда */
  const showDeliveryChoice = computed(() =>
    hasEffectDeliveryChoice(layout.value),
  );

  /** Вкладки, которые есть смысл показать в этом месте */
  const tabKeys = computed(() =>
    listEffectFormTabs(
      steps.value,
      hasEffectApplicationSettings(layout.value, draft.value),
    ),
  );

  watch(
    () => props.open,
    (opened) => {
      if (!opened) {
        return;
      }

      draft.value = createDraft();
      showPriorityField.value = false;
      formKey.value += 1;

      // Каждое открытие начинается с начала: вкладка прошлого эффекта новому
      // ничего не говорит
      activeTab.value =
        resolveInitialEffectFormTab(
          tabKeys.value,
          listSecondaryEffectFormTabs(layout.value, draft.value),
        ) ?? EFFECT_FORM_FALLBACK_TAB;
    },
    { immediate: true },
  );

  // Открытая вкладка пропадает, когда её раздел перестаёт работать: сменили
  // доставку или момент срабатывания. Цикла нет: первая вкладка списка в нём
  // всегда есть, и повторный вызов ничего не меняет.
  watch(tabKeys, (keys) => {
    const [firstTab] = keys;

    if (firstTab && !keys.includes(activeTab.value)) {
      activeTab.value = firstTab;
    }
  });

  const scenario = computed(() =>
    describeEffectScenario(draft.value, context.value, measure.value),
  );

  const inertFields = computed(() =>
    listInertEffectFields(draft.value, layout.value),
  );

  const modifiersTitle = computed(
    () => EFFECT_MODIFIERS_STEP_TITLES[layout.value.delivery],
  );

  /** На вкладке `save` остался только урон: спасброска в этом месте нет */
  const isDamageOnlyTab = computed(
    () => !steps.value.includes('save') && steps.value.includes('damage'),
  );

  const tabItems = computed<EffectFormTabItem[]>(() => {
    const marks = resolveEffectFormTabMarks(draft.value);
    const warnings = listEffectFormTabWarnings(inertFields.value);

    const isAuraTab = isEffectAuraTab(layout.value, draft.value);

    return tabKeys.value.map((tab) => {
      const appearance = resolveEffectFormTabAppearance(
        tab,
        isDamageOnlyTab.value,
        isAuraTab,
      );

      return {
        value: tab,
        slot: tab,
        label: appearance.label,
        icon: appearance.icon,
        count: readEffectFormTabCount(marks[tab]),
        isFilled: marks[tab] === true,
        warning: warnings.has(tab),
      };
    });
  });

  const title = computed(() =>
    props.effect
      ? ACTIVE_EFFECT_FORM_LABELS.editTitle
      : ACTIVE_EFFECT_FORM_LABELS.createTitle,
  );

  const canSave = computed(() => draft.value.name.trim() !== '');

  const description = computed({
    get: () => draft.value.description,
    set: (value: string) => {
      draft.value = { ...draft.value, description: value };
    },
  });

  /**
   * Открывает вкладку.
   *
   * @param value - значение вкладки из ряда
   */
  function selectTab(value: string | number): void {
    const tab = tabKeys.value.find((key) => key === value);

    if (tab) {
      activeTab.value = tab;
    }
  }

  /**
   * Убирает настройки, которые в этом месте не работают.
   *
   * @param fields - какие именно: одна строка плашки или все
   */
  function clearInertFields(fields: InertEffectField[]): void {
    draft.value = clearInertEffectFields(draft.value, fields, context.value);
  }

  /**
   * Убирает одно неработающее срабатывание.
   *
   * @param triggerId - id срабатывания
   */
  function removeInertTrigger(triggerId: string): void {
    draft.value = removeEffectTrigger(draft.value, triggerId);
  }

  function handleClose(): void {
    emit('update:open', false);
  }

  function handleSave(): void {
    if (!canSave.value) {
      return;
    }

    // Глубокая копия: сохранённая запись не должна делить вложенные разделы с
    // черновиком окна
    const savedEffect: ActiveEffect = JSON.parse(
      JSON.stringify(normalizeEffectDraft(draft.value, layout.value)),
    );

    emit('save', savedEffect);
    handleClose();
  }
</script>

<template>
  <DetailWindow
    v-model:open="isOpen"
    :kind-label="title"
    :title="draft.name"
    :initial-width="ACTIVE_EFFECT_FORM_MODAL_SIZE.width"
    :initial-height="ACTIVE_EFFECT_FORM_MODAL_SIZE.height"
    :min-width="ACTIVE_EFFECT_FORM_MODAL_SIZE.minWidth"
    :min-height="ACTIVE_EFFECT_FORM_MODAL_SIZE.minHeight"
    :z-index="props.zIndex"
    :saved-position="savedPosition"
    :saved-size="savedSize"
    persist-key="ActiveEffectFormModal"
    @bring-to-front="emit('bring-to-front')"
  >
    <!-- Название и значок эффекта правятся прямо в шапке окна -->
    <template #heading>
      <EffectFormHeader
        :key="formKey"
        v-model:effect="draft"
        :scenario="scenario"
        :show-status-toggle="layout.showStatusToggle"
      />
    </template>

    <template #default>
      <div
        :key="formKey"
        :class="ENTITY_SETTINGS_COLUMN_CLASS"
      >
        <!-- Главные выборы стоят над вкладками: от них зависит, какие
             вкладки есть, и менять их приходится, глядя на остальное окно -->
        <EffectDeliveryChoice
          v-if="showDeliveryChoice"
          v-model:effect="draft"
          class="mb-4 shrink-0"
          :layout="layout"
        />

        <EffectInertFieldsNotice
          v-if="inertFields.length > 0"
          class="mb-4 max-h-40 shrink-0 overflow-y-auto"
          :fields="inertFields"
          :effect="draft"
          :layout="layout"
          @clear="clearInertFields"
          @remove-trigger="removeInertTrigger"
        />

        <!-- Вкладки не размонтируются при переключении: раскрытые строки и
             открытые библиотеки остаются как были, когда на вкладку
             возвращаются -->
        <SystemTabs
          :model-value="activeTab"
          :items="tabItems"
          :unmount-on-hide="false"
          :class="ENTITY_SETTINGS_COLUMN_CLASS"
          :ui="EFFECT_FORM_TABS_UI"
          @update:model-value="selectTab"
        >
          <template #trailing="{ item }">
            <UIcon
              v-if="item.warning"
              name="tabler:alert-triangle"
              class="size-3.5 shrink-0 text-warning"
              :title="EFFECT_FORM_TAB_MARK_LABELS.warning"
            />

            <span
              v-else-if="item.count !== null"
              class="shrink-0 rounded-full bg-primary/15 px-1.5 font-sans text-xs leading-4 font-medium tracking-normal text-primary"
            >
              {{ item.count }}
            </span>

            <span
              v-else-if="item.isFilled"
              class="size-1.5 shrink-0 rounded-full bg-primary"
              :title="EFFECT_FORM_TAB_MARK_LABELS.filled"
            />
          </template>

          <template #application>
            <div :class="EFFECT_FORM_TAB_BODY_CLASS">
              <EffectTriggerStep
                v-model:effect="draft"
                :layout="layout"
              />
            </div>
          </template>

          <template #save>
            <div :class="EFFECT_FORM_TAB_BODY_CLASS">
              <EffectSaveStep
                v-model:effect="draft"
                :layout="layout"
                :source-save-dc="sourceSaveDc"
              />

              <EffectDamageStep
                v-model:effect="draft"
                :layout="layout"
              />
            </div>
          </template>

          <template #changes>
            <div :class="EFFECT_FORM_TAB_BODY_CLASS">
              <EffectModifiersStep
                v-model:effect="draft"
                v-model:show-priority-field="showPriorityField"
                :layout="layout"
                :title="modifiersTitle"
              >
                <template #sections>
                  <EffectStagesSection
                    v-if="layout.showStages"
                    v-model:effect="draft"
                    :show-priority-field="showPriorityField"
                  />

                  <EffectLightSection v-model:effect="draft" />

                  <EffectSaveOverrideSection
                    v-if="layout.showSaveOverride"
                    v-model:effect="draft"
                  />

                  <EffectCastRuleSection
                    v-model:effect="draft"
                    :layout="layout"
                    :source-save-dc="sourceSaveDc"
                  />
                </template>
              </EffectModifiersStep>
            </div>
          </template>

          <template #duration>
            <div :class="EFFECT_FORM_TAB_BODY_CLASS">
              <EffectDurationStep
                v-model:effect="draft"
                :layout="layout"
              />

              <EffectEscapeSection
                v-if="layout.showEscape"
                v-model:effect="draft"
                :layout="layout"
                :source-save-dc="sourceSaveDc"
              />
            </div>
          </template>

          <template #events>
            <div :class="EFFECT_FORM_TAB_BODY_CLASS">
              <EffectTriggersStep
                v-model:effect="draft"
                :layout="layout"
                :source-save-dc="sourceSaveDc"
              />
            </div>
          </template>

          <template #description>
            <div :class="EFFECT_FORM_TAB_BODY_CLASS">
              <EffectDescriptionSection
                v-model:description="description"
                :scenario="scenario"
              />
            </div>
          </template>
        </SystemTabs>
      </div>
    </template>

    <template #footer>
      <div class="flex w-full items-center justify-end gap-2">
        <UButton
          variant="soft"
          color="neutral"
          :label="MODAL_BUTTON_LABELS.cancel"
          @click.left.exact.prevent="handleClose"
        />

        <UButton
          color="primary"
          :label="MODAL_BUTTON_LABELS.save"
          :disabled="!canSave"
          @click.left.exact.prevent="handleSave"
        />
      </div>
    </template>
  </DetailWindow>
</template>
