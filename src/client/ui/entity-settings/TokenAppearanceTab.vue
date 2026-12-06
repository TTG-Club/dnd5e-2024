<script setup lang="ts">
  /**
   * Вкладка «Токен»: как токен выглядит и ведёт себя на сцене — размер,
   * отношение, подписи над ним и стрелка направления.
   */
  import type { TokenSettingsForm } from '../../composables/useTokenSettingsForm';

  import { computed } from 'vue';

  import {
    TOKEN_SETTINGS_LABELS,
    TOKEN_VISION_ANGLE_MAX,
  } from '../actor/constants';
  import {
    TOKEN_DISPOSITION_SEGMENTS,
    TOKEN_HP_DISPLAY_SEGMENTS,
    TOKEN_SIZE_SEGMENTS,
  } from './constants';
  import SegmentedChoice from './SegmentedChoice.vue';
  import SettingsGroup from './SettingsGroup.vue';
  import SettingsRow from './SettingsRow.vue';

  const props = defineProps<{
    disabled: boolean;
    /** Угол обзора со вкладки «Зрение»: сектор включает вращение сам */
    visionAngle: number;
  }>();

  const token = defineModel<TokenSettingsForm>({ required: true });

  /**
   * Меняет поля токена новым объектом — форма принадлежит окну.
   *
   * @param changes - изменённые поля
   */
  function patchToken(changes: Partial<TokenSettingsForm>): void {
    token.value = { ...token.value, ...changes };
  }

  /**
   * Сектор обзора уже полного круга требует направления: стрелка и поворот у
   * такого токена включены всегда, переключатель лишь показывает это и
   * заблокирован. Свой выбор при этом не теряется — вернётся вместе с 360°.
   */
  const isFacingForced = computed(
    () => props.visionAngle < TOKEN_VISION_ANGLE_MAX,
  );

  /** Что показывает переключатель «Вращение»: принуждение сектором либо свой выбор */
  const isFacingEnabled = computed(
    () => isFacingForced.value || token.value.facingEnabled,
  );

  /** Подсказка объясняет, почему переключатель заблокирован */
  const facingHint = computed(() =>
    isFacingForced.value
      ? TOKEN_SETTINGS_LABELS.facingForcedHint
      : TOKEN_SETTINGS_LABELS.facingEnabledHint,
  );

  const isFacingDisabled = computed(
    () => isFacingForced.value || props.disabled,
  );
</script>

<template>
  <div class="space-y-4 pt-4">
    <SettingsGroup>
      <SettingsRow
        :label="TOKEN_SETTINGS_LABELS.tokenSize"
        stacked
      >
        <SegmentedChoice
          grid
          :model-value="token.scale"
          :options="TOKEN_SIZE_SEGMENTS"
          :disabled="disabled"
          @update:model-value="patchToken({ scale: $event })"
        />
      </SettingsRow>

      <SettingsRow
        :label="TOKEN_SETTINGS_LABELS.disposition"
        :hint="TOKEN_SETTINGS_LABELS.dispositionHint"
      >
        <SegmentedChoice
          :model-value="token.disposition"
          :options="TOKEN_DISPOSITION_SEGMENTS"
          :disabled="disabled"
          @update:model-value="patchToken({ disposition: $event })"
        />
      </SettingsRow>

      <SettingsRow
        :label="TOKEN_SETTINGS_LABELS.facingEnabled"
        :hint="facingHint"
      >
        <USwitch
          :model-value="isFacingEnabled"
          :disabled="isFacingDisabled"
          @update:model-value="patchToken({ facingEnabled: $event })"
        />
      </SettingsRow>
    </SettingsGroup>

    <SettingsGroup>
      <SettingsRow
        :label="TOKEN_SETTINGS_LABELS.showName"
        :hint="TOKEN_SETTINGS_LABELS.showNameHint"
      >
        <USwitch
          :model-value="token.showName"
          :disabled="disabled"
          @update:model-value="patchToken({ showName: $event })"
        />
      </SettingsRow>

      <SettingsRow
        :label="TOKEN_SETTINGS_LABELS.hpDisplay"
        stacked
      >
        <SegmentedChoice
          :model-value="token.hpDisplayMode"
          :options="TOKEN_HP_DISPLAY_SEGMENTS"
          :disabled="disabled"
          @update:model-value="patchToken({ hpDisplayMode: $event })"
        />
      </SettingsRow>
    </SettingsGroup>
  </div>
</template>
