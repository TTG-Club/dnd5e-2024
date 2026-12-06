<!--
  Раздел «Свет»: пока эффект действует, носитель излучает свет — яркий и
  тусклый «ещё на». Итог носителя (сильнейший свет) считает движок
  (`entityLight.ts`).
-->
<script setup lang="ts">
  import type { WritableComputedRef } from 'vue';

  import type {
    ActiveEffect,
    EffectLight,
    EffectLightAnimation,
  } from '@vtt/shared/system/dnd.js';

  import { computed } from 'vue';

  import {
    DEFAULT_EFFECT_LIGHT_COLOR,
    MAX_EFFECT_LIGHT_FEET,
  } from '@vtt/shared/system/dnd.js';

  import { useWorldDistance } from '../../../composables/worldDistance';
  import WorldDistanceInput from '../../actor/WorldDistanceInput.vue';
  import { SettingsGroup, SettingsRow } from '../../entity-settings';
  import { DEFAULT_EFFECT_LIGHT, EFFECT_LIGHT_LABELS } from '../constants';
  import { EFFECT_LIGHT_ANIMATION_OPTIONS } from '../effectFormOptions';

  const effect = defineModel<ActiveEffect>('effect', { required: true });

  const { localizeLabel } = useWorldDistance();

  /**
   * Правит свет эффекта.
   *
   * @param patch - что меняется
   */
  function updateLight(patch: Partial<EffectLight>): void {
    const { light } = effect.value;

    if (light) {
      effect.value = { ...effect.value, light: { ...light, ...patch } };
    }
  }

  const enabled = computed({
    get: () => effect.value.light !== undefined,
    set: (on: boolean) => {
      effect.value = {
        ...effect.value,
        light: on ? { ...DEFAULT_EFFECT_LIGHT } : undefined,
      };
    },
  });

  /**
   * Модель радиуса: пустое поле — ноль.
   *
   * @param field - яркий или тусклый
   * @returns модель поля
   */
  function radiusModel(
    field: 'bright' | 'dim',
  ): WritableComputedRef<number, number | null> {
    return computed({
      get: () => effect.value.light?.[field] ?? 0,
      set: (feet: number | null) => updateLight({ [field]: feet ?? 0 }),
    });
  }

  const bright = radiusModel('bright');
  const dim = radiusModel('dim');

  const color = computed({
    get: () => effect.value.light?.color ?? DEFAULT_EFFECT_LIGHT_COLOR,
    set: (value: string | undefined) =>
      updateLight({
        color:
          value && value !== DEFAULT_EFFECT_LIGHT_COLOR ? value : undefined,
      }),
  });

  const animation = computed({
    get: () => effect.value.light?.animation ?? 'none',
    set: (value: EffectLightAnimation) =>
      updateLight({ animation: value === 'none' ? undefined : value }),
  });

  const swatchStyle = computed(() => ({ backgroundColor: color.value }));
</script>

<template>
  <SettingsGroup>
    <SettingsRow
      :label="EFFECT_LIGHT_LABELS.toggle"
      :hint="EFFECT_LIGHT_LABELS.toggleHint"
    >
      <USwitch v-model="enabled" />
    </SettingsRow>

    <template v-if="enabled">
      <SettingsRow :label="localizeLabel(EFFECT_LIGHT_LABELS.bright)">
        <WorldDistanceInput
          v-model="bright"
          :min="0"
          :max="MAX_EFFECT_LIGHT_FEET"
          :step="5"
          class="w-36"
        />
      </SettingsRow>

      <SettingsRow
        :label="localizeLabel(EFFECT_LIGHT_LABELS.dim)"
        :hint="EFFECT_LIGHT_LABELS.dimHint"
      >
        <WorldDistanceInput
          v-model="dim"
          :min="0"
          :max="MAX_EFFECT_LIGHT_FEET"
          :step="5"
          class="w-36"
        />
      </SettingsRow>

      <SettingsRow
        :label="EFFECT_LIGHT_LABELS.color"
        :hint="EFFECT_LIGHT_LABELS.sceneHint"
      >
        <UPopover :portal="false">
          <UButton
            color="neutral"
            variant="outline"
            :label="color"
          >
            <template #leading>
              <span
                class="size-4 rounded-sm border border-default"
                :style="swatchStyle"
              />
            </template>
          </UButton>

          <template #content>
            <UColorPicker
              v-model="color"
              size="sm"
              class="p-2"
            />
          </template>
        </UPopover>
      </SettingsRow>

      <SettingsRow :label="EFFECT_LIGHT_LABELS.animation">
        <USelect
          v-model="animation"
          :items="EFFECT_LIGHT_ANIMATION_OPTIONS"
          value-key="value"
          class="w-48"
          :portal="false"
        />
      </SettingsRow>
    </template>
  </SettingsGroup>
</template>
