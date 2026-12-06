<!--
  Вкладка «Срок»: сколько держится эффект. Повторный спасбросок и снятие
  после атаки — строки списка на вкладке «События».
-->
<script setup lang="ts">
  import type {
    ActiveEffect,
    EffectDurationType,
    EffectFormLayout,
    EffectTurnAnchor,
    EffectTurnTiming,
  } from '@vtt/shared/system/dnd.js';

  import { computed } from 'vue';

  import {
    SegmentedChoice,
    SettingsGroup,
    SettingsRow,
  } from '../../entity-settings';
  import { EFFECT_DURATION_STEP_LABELS } from '../constants';
  import {
    durationHint,
    EFFECT_DURATION_TYPE_OPTIONS,
    EFFECT_TURN_ANCHOR_OPTIONS,
    EFFECT_TURN_TIMING_OPTIONS,
    isCountedDuration,
    writeDurationType,
    writeDurationValue,
  } from '../effectFormOptions';

  defineProps<{
    /** Раскладка окна */
    layout: EffectFormLayout;
  }>();

  const effect = defineModel<ActiveEffect>('effect', { required: true });

  const durationType = computed({
    get: () => effect.value.duration.type,
    set: (type: EffectDurationType) => {
      effect.value = {
        ...effect.value,
        duration: writeDurationType(effect.value.duration, type),
      };
    },
  });

  const hasDurationValue = computed(() =>
    isCountedDuration(effect.value.duration.type),
  );

  const isTurnDuration = computed(() => effect.value.duration.type === 'turn');

  const durationDescription = computed(() =>
    durationHint(effect.value.duration.type),
  );

  const durationValue = computed({
    get: () => effect.value.duration.value ?? null,
    set: (value: number | null) => {
      effect.value = {
        ...effect.value,
        duration: writeDurationValue(effect.value.duration, value ?? undefined),
      };
    },
  });

  /**
   * Срок формулой. Число и формулу вместе задать нельзя: заполненное число у
   * формулы движок считает её результатом и кость не перебрасывает
   */
  const useDurationFormula = computed({
    get: () => effect.value.durationFormula !== undefined,
    set: (enabled: boolean) => {
      effect.value = {
        ...effect.value,
        durationFormula: enabled ? '' : undefined,
        duration: writeDurationValue(effect.value.duration, undefined),
      };
    },
  });

  /** Срок задан формулой — у длительности, которая вообще считается */
  const showsDurationFormula = computed(
    () => hasDurationValue.value && useDurationFormula.value,
  );

  /** Срок задан числом */
  const showsDurationNumber = computed(
    () => hasDurationValue.value && !useDurationFormula.value,
  );

  const durationFormula = computed({
    get: () => effect.value.durationFormula ?? '',
    set: (formula: string) => {
      effect.value = { ...effect.value, durationFormula: formula };
    },
  });

  const turnTiming = computed({
    get: () => effect.value.duration.turnTiming ?? 'end',
    set: (timing: EffectTurnTiming) => {
      effect.value = {
        ...effect.value,
        duration: { ...effect.value.duration, turnTiming: timing },
      };
    },
  });

  // «До конца ТЕКУЩЕГО хода»: эффект, наложенный в ход якоря, кончается с ним
  const turnCurrent = computed({
    get: () => effect.value.turnCurrent === true,
    set: (enabled: boolean) => {
      effect.value = {
        ...effect.value,
        turnCurrent: enabled ? true : undefined,
      };
    },
  });

  // «Складывается с одноимёнными»: снятая отметка не пишется вовсе
  const stackable = computed({
    get: () => effect.value.stackable === true,
    set: (enabled: boolean) => {
      effect.value = {
        ...effect.value,
        stackable: enabled ? true : undefined,
      };
    },
  });

  const turnAnchor = computed({
    get: () => effect.value.duration.turnAnchor ?? 'carrier',
    set: (anchor: EffectTurnAnchor) => {
      effect.value = {
        ...effect.value,
        duration: { ...effect.value.duration, turnAnchor: anchor },
      };
    },
  });
</script>

<template>
  <SettingsGroup v-if="layout.showDuration">
    <SettingsRow
      :label="EFFECT_DURATION_STEP_LABELS.durationTitle"
      :hint="durationDescription"
    >
      <UInputNumber
        v-if="showsDurationNumber"
        v-model="durationValue"
        :min="0"
        :placeholder="EFFECT_DURATION_STEP_LABELS.valuePlaceholder"
        class="w-28"
      />

      <UInput
        v-if="showsDurationFormula"
        v-model="durationFormula"
        :placeholder="EFFECT_DURATION_STEP_LABELS.formulaPlaceholder"
        class="w-40"
      />

      <USelect
        v-model="durationType"
        :items="EFFECT_DURATION_TYPE_OPTIONS"
        value-key="value"
        class="w-48"
        :portal="false"
      />
    </SettingsRow>

    <SettingsRow
      v-if="hasDurationValue"
      :label="EFFECT_DURATION_STEP_LABELS.formulaToggle"
      :hint="EFFECT_DURATION_STEP_LABELS.formulaToggleHint"
    >
      <USwitch v-model="useDurationFormula" />
    </SettingsRow>

    <template v-if="isTurnDuration">
      <SettingsRow :label="EFFECT_DURATION_STEP_LABELS.turnTiming">
        <SegmentedChoice
          v-model="turnTiming"
          :options="EFFECT_TURN_TIMING_OPTIONS"
        />
      </SettingsRow>

      <SettingsRow :label="EFFECT_DURATION_STEP_LABELS.turnAnchor">
        <USelect
          v-model="turnAnchor"
          :items="EFFECT_TURN_ANCHOR_OPTIONS"
          value-key="value"
          class="w-56"
          :portal="false"
        />
      </SettingsRow>

      <SettingsRow
        v-if="turnTiming === 'end'"
        :label="EFFECT_DURATION_STEP_LABELS.turnCurrent"
        :hint="EFFECT_DURATION_STEP_LABELS.turnCurrentHint"
      >
        <USwitch v-model="turnCurrent" />
      </SettingsRow>
    </template>

    <SettingsRow
      :label="EFFECT_DURATION_STEP_LABELS.stackable"
      :hint="EFFECT_DURATION_STEP_LABELS.stackableHint"
    >
      <USwitch v-model="stackable" />
    </SettingsRow>
  </SettingsGroup>
</template>
