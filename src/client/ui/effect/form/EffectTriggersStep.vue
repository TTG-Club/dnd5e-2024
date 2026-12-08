<!--
  Шаг «Срабатывания»: урон каждый ход, повторный спасбросок, снятие после атаки
  и свои срабатывания одним списком. Запись — «сначала старые поля»: то, что
  выражает старое поле, пишется в него, остальное — в `triggers`.
-->
<script setup lang="ts">
  import type {
    ActiveEffect,
    EffectFormLayout,
    EffectTrigger,
    EffectTriggerPreset,
  } from '@vtt/shared/system/dnd.js';

  import { computed, ref } from 'vue';

  import {
    createEffectTriggerPreset,
    DEFAULT_EFFECT_CHARGES,
    describeEffectTriggerInPlace,
    listEffectListTriggers,
    listEffectTriggerPresets,
    listTriggerTags,
    MAX_EFFECT_CHARGES,
    MIN_EFFECT_CHARGES,
    writeEffectTriggerRow,
  } from '@vtt/shared/system/dnd.js';

  import { useWorldDistance } from '../../../composables/worldDistance';
  import {
    SETTINGS_FRAME_CLASS,
    SettingsGroup,
    SettingsRow,
  } from '../../entity-settings';
  import {
    EFFECT_TRIGGER_EVENT_LABELS,
    EFFECT_TRIGGER_PRESET_ICONS,
    EFFECT_TRIGGER_PRESET_LABELS,
    EFFECT_TRIGGER_ROW_EXPANDED_CLASS,
    EFFECT_TRIGGER_ROW_LABELS,
    EFFECT_TRIGGERS_STEP_LABELS,
  } from '../triggerLabels';
  import EffectTriggerRow from './EffectTriggerRow.vue';

  const props = defineProps<{
    /** Раскладка окна */
    layout: EffectFormLayout;
    /** Сл источника для «Авто», если окно её знает */
    sourceSaveDc?: number;
  }>();

  /** Эффект окна: строки списка пишутся в него «сначала старые поля» */
  const effect = defineModel<ActiveEffect>('effect', { required: true });

  const { measure } = useWorldDistance();

  const rows = computed(() => listEffectListTriggers(effect.value));

  /**
   * Фраза каждой строки: то же, что о срабатывании говорит сводка в шапке.
   * Строка, которую ещё не настроили, называется своим событием.
   */
  const rowSummaries = computed(() =>
    rows.value.map(
      (row) =>
        describeEffectTriggerInPlace(row, props.layout.context, measure.value)
        || EFFECT_TRIGGER_EVENT_LABELS[row.event]
        || EFFECT_TRIGGERS_STEP_LABELS.rowFallback,
    ),
  );

  /**
   * Номера раскрытых строк. Свёрнуты все, кроме той, что правят: иначе два-три
   * срабатывания занимают несколько экранов и список не охватить взглядом.
   */
  const expandedRows = ref<ReadonlySet<number>>(new Set());

  /**
   * Строки списка для шаблона: срабатывание, его фраза и раскрыта ли строка.
   * Шаблон берёт готовое, а не считает вид строки вызовами функций.
   */
  const rowViews = computed(() =>
    rows.value.map((row, index) => {
      const isExpanded = expandedRows.value.has(index);

      return {
        key: `${index}-${row.id}`,
        index,
        trigger: row,
        summary: rowSummaries.value[index],
        isExpanded,
        chevronClass: isExpanded
          ? EFFECT_TRIGGER_ROW_EXPANDED_CLASS
          : undefined,
      };
    }),
  );

  /**
   * Сворачивает или раскрывает строку.
   *
   * @param index - номер строки
   */
  function toggleRow(index: number): void {
    const next = new Set(expandedRows.value);

    if (!next.delete(index)) {
      next.add(index);
    }

    expandedRows.value = next;
  }

  /** Заряды: выключены — поля нет вовсе, а не ноль зарядов */
  const hasCharges = computed({
    get: () => effect.value.charges !== undefined,
    set: (enabled: boolean) => {
      effect.value = {
        ...effect.value,
        charges: enabled
          ? { max: DEFAULT_EFFECT_CHARGES, current: DEFAULT_EFFECT_CHARGES }
          : undefined,
      };
    },
  });

  const chargesMax = computed({
    get: () => effect.value.charges?.max ?? DEFAULT_EFFECT_CHARGES,
    set: (max: number | null) => {
      const value = Math.max(
        MIN_EFFECT_CHARGES,
        Math.trunc(max ?? DEFAULT_EFFECT_CHARGES),
      );

      effect.value = {
        ...effect.value,
        charges: { ...effect.value.charges, max: value, current: value },
      };
    },
  });

  const chargesEndsWhenEmpty = computed({
    get: () => effect.value.charges?.endsWhenEmpty === true,
    set: (ends: boolean) => {
      const charges = effect.value.charges;

      if (!charges) {
        return;
      }

      effect.value = {
        ...effect.value,
        charges: { ...charges, endsWhenEmpty: ends ? true : undefined },
      };
    },
  });

  const knownTags = computed(() => listTriggerTags(rows.value));

  const presets = computed(() => listEffectTriggerPresets(props.layout));

  /**
   * Записывает строку.
   *
   * @param index - номер строки
   * @param trigger - новая строка; `null` — убрать
   */
  function writeRow(index: number, trigger: EffectTrigger | null): void {
    effect.value = writeEffectTriggerRow(effect.value, index, trigger);
  }

  /**
   * Убирает строку. Строки ниже сдвигаются вверх, и их раскрытие едет за ними.
   *
   * @param index - номер строки
   */
  function removeRow(index: number): void {
    expandedRows.value = new Set(
      [...expandedRows.value]
        .filter((expanded) => expanded !== index)
        .map((expanded) => (expanded > index ? expanded - 1 : expanded)),
    );

    writeRow(index, null);
  }

  /**
   * Добавляет готовое срабатывание в конец списка и раскрывает его: новую
   * строку заводят, чтобы сразу настроить.
   *
   * @param preset - пресет
   */
  function addPreset(preset: EffectTriggerPreset): void {
    const index = rows.value.length;

    writeRow(
      index,
      createEffectTriggerPreset(preset, effect.value, props.layout),
    );

    expandedRows.value = new Set([...expandedRows.value, index]);
  }
</script>

<template>
  <p class="px-1 text-sm text-muted">
    {{ EFFECT_TRIGGERS_STEP_LABELS.hint }}
  </p>

  <p
    v-if="rows.length === 0"
    class="rounded-lg border border-dashed border-default px-4 py-3 text-center text-sm text-dimmed"
  >
    {{ EFFECT_TRIGGERS_STEP_LABELS.empty }}
  </p>

  <!-- Строка свёрнута в одну фразу: список из нескольких срабатываний виден
       целиком, а раскрыта только та строка, которую правят -->
  <div
    v-for="view in rowViews"
    :key="view.key"
    :class="SETTINGS_FRAME_CLASS"
  >
    <div class="flex items-center gap-1 py-1.5 pr-2 pl-1">
      <button
        type="button"
        class="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-elevated/60"
        :aria-expanded="view.isExpanded"
        @click.left.exact.prevent="toggleRow(view.index)"
      >
        <UIcon
          name="tabler:chevron-right"
          class="size-4 shrink-0 text-muted transition-transform duration-200"
          :class="view.chevronClass"
        />

        <span class="min-w-0 text-sm text-default first-letter:uppercase">
          {{ view.summary }}
        </span>
      </button>

      <UButton
        color="neutral"
        variant="ghost"
        size="sm"
        icon="tabler:trash"
        :title="EFFECT_TRIGGER_ROW_LABELS.remove"
        :aria-label="EFFECT_TRIGGER_ROW_LABELS.remove"
        @click.left.exact.prevent="removeRow(view.index)"
      />
    </div>

    <div
      v-if="view.isExpanded"
      class="border-t border-default/50 px-3 py-3"
    >
      <EffectTriggerRow
        :trigger="view.trigger"
        :layout="layout"
        :source-save-dc="sourceSaveDc"
        :known-tags="knownTags"
        @update:trigger="writeRow(view.index, $event)"
      />
    </div>
  </div>

  <div class="flex flex-wrap items-center gap-1.5 px-1">
    <span class="text-sm text-muted">
      {{ EFFECT_TRIGGERS_STEP_LABELS.addTitle }}
    </span>

    <UButton
      v-for="preset in presets"
      :key="preset"
      color="primary"
      variant="soft"
      size="xs"
      :icon="EFFECT_TRIGGER_PRESET_ICONS[preset]"
      :label="EFFECT_TRIGGER_PRESET_LABELS[preset]"
      @click.left.exact.prevent="addPreset(preset)"
    />
  </div>

  <SettingsGroup v-if="layout.showCharges">
    <SettingsRow
      :label="EFFECT_TRIGGERS_STEP_LABELS.chargesToggle"
      :hint="EFFECT_TRIGGERS_STEP_LABELS.chargesToggleHint"
    >
      <USwitch v-model="hasCharges" />
    </SettingsRow>

    <template v-if="hasCharges">
      <SettingsRow :label="EFFECT_TRIGGERS_STEP_LABELS.chargesMax">
        <UInputNumber
          v-model="chargesMax"
          :min="MIN_EFFECT_CHARGES"
          :max="MAX_EFFECT_CHARGES"
          class="w-28"
        />
      </SettingsRow>

      <SettingsRow :label="EFFECT_TRIGGERS_STEP_LABELS.chargesEndsWhenEmpty">
        <USwitch v-model="chargesEndsWhenEmpty" />
      </SettingsRow>
    </template>
  </SettingsGroup>
</template>
