<!--
  Главные выборы эффекта над вкладками: как он действует (постоянно, при
  применении, переключателем), на кого ложится и в какой момент срабатывает
  зона или аура. Стоят над рядом вкладок, а не на одной из них: от этих
  выборов зависит, какие вкладки вообще есть, и менять их приходится, глядя
  на остальное окно.
-->
<script setup lang="ts">
  import type {
    ActiveEffect,
    EffectFormLayout,
  } from '@vtt/shared/system/dnd.js';

  import { computed } from 'vue';

  import {
    writeEffectDelivery,
    writeEffectTrigger,
  } from '@vtt/shared/system/dnd.js';

  import {
    SegmentedChoice,
    SettingsGroup,
    SettingsRow,
  } from '../../entity-settings';
  import {
    EFFECT_ACTIVATION_CHOICE_HINTS,
    EFFECT_DELIVERY_CHOICE_LABELS,
    EFFECT_PERMANENT_ACTIVATION,
    EFFECT_TRIGGER_HINTS,
  } from '../constants';
  import {
    buildActivationOptions,
    buildDeliveryOptions,
    buildTriggerOptions,
    describeDeliveryHint,
    findTrigger,
  } from '../effectFormOptions';

  const props = defineProps<{
    /** Раскладка окна */
    layout: EffectFormLayout;
  }>();

  const effect = defineModel<ActiveEffect>('effect', { required: true });

  const activationOptions = computed(() =>
    buildActivationOptions(props.layout),
  );

  const activationChoice = computed(
    () => effect.value.activation?.mode ?? EFFECT_PERMANENT_ACTIVATION,
  );

  /**
   * Меняет способ действия эффекта: «Постоянно» убирает применение, способ
   * применения сохраняет уже заданный ресурс.
   *
   * @param value - значение переключателя
   */
  function selectActivation(value: string | number): void {
    if (value === EFFECT_PERMANENT_ACTIVATION) {
      effect.value = { ...effect.value, activation: undefined };

      return;
    }

    const mode = props.layout.activationModes.find(
      (option) => option === value,
    );

    if (mode) {
      effect.value = {
        ...effect.value,
        activation: { ...effect.value.activation, mode },
      };
    }
  }

  const deliveryOptions = computed(() => buildDeliveryOptions(props.layout));

  const triggerOptions = computed(() =>
    buildTriggerOptions(props.layout.delivery),
  );

  /** Выбор доставки нужен, только если вариантов больше одного */
  const showDeliveryChoice = computed(() => deliveryOptions.value.length > 1);

  /** Пояснение к выбору доставки: у зоны заклинания и применения своё */
  const deliveryHint = computed(() => describeDeliveryHint(props.layout));

  /**
   * Меняет доставку эффекта.
   *
   * @param value - значение переключателя
   */
  function selectDelivery(value: string | number): void {
    const delivery = props.layout.deliveryOptions.find(
      (option) => option === value,
    );

    if (delivery) {
      effect.value = writeEffectDelivery(effect.value, delivery);
    }
  }

  /**
   * Меняет момент срабатывания зоны или ауры.
   *
   * @param value - значение переключателя
   */
  function selectTrigger(value: string | number): void {
    const trigger = findTrigger(value);

    if (trigger) {
      effect.value = writeEffectTrigger(effect.value, trigger);
    }
  }
</script>

<template>
  <SettingsGroup>
    <SettingsRow
      v-if="activationOptions.length > 0"
      :label="EFFECT_DELIVERY_CHOICE_LABELS.activation"
      :hint="EFFECT_ACTIVATION_CHOICE_HINTS[activationChoice]"
    >
      <SegmentedChoice
        :model-value="activationChoice"
        :options="activationOptions"
        @update:model-value="selectActivation"
      />
    </SettingsRow>

    <SettingsRow
      v-if="showDeliveryChoice"
      :label="EFFECT_DELIVERY_CHOICE_LABELS.delivery"
      :hint="deliveryHint"
    >
      <SegmentedChoice
        :model-value="layout.delivery"
        :options="deliveryOptions"
        @update:model-value="selectDelivery"
      />
    </SettingsRow>

    <SettingsRow
      v-if="layout.showTrigger"
      :label="EFFECT_DELIVERY_CHOICE_LABELS.trigger"
      :hint="EFFECT_TRIGGER_HINTS[layout.trigger]"
    >
      <SegmentedChoice
        :model-value="layout.trigger"
        :options="triggerOptions"
        @update:model-value="selectTrigger"
      />
    </SettingsRow>
  </SettingsGroup>
</template>
