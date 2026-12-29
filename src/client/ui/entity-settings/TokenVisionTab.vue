<script setup lang="ts">
  /**
   * Вкладка «Зрение» персонажа и существа: включено ли зрение токена, как далеко
   * он видит и в каком секторе, и какие у сущности особые чувства. Угол показан
   * схемой — по числу градусов сектор не представить.
   *
   * Поля правят только СВОЁ значение. Черты и эффекты его не переписывают —
   * иначе после них прежнее число пропало бы, — а складываются с ним в итог,
   * который показан под полем вместе с источниками.
   */
  import type { SenseRanges } from '@vtt/shared/system/dnd.js';

  import type { VisionSummaries } from '../../composables/useVisionSummaries';
  import type { TokenVisionSettings } from '../actor/tokenVision';

  import { computed } from 'vue';

  import {
    OWN_SENSE_KINDS,
    SENSE_LABELS,
    TOKEN_DARKVISION_MIN_FEET,
    TOKEN_DARKVISION_STEP_FEET,
    TOKEN_VISION_RANGE_MIN_FEET,
    TOKEN_VISION_RANGE_STEP_FEET,
  } from '@vtt/shared/system/dnd.js';

  import { useWorldDistance } from '../../composables/worldDistance';
  import {
    clampVisionAngle,
    TOKEN_SETTINGS_LABELS,
    TOKEN_VISION_ANGLE_MAX,
    TOKEN_VISION_ANGLE_MIN,
    TOKEN_VISION_ANGLE_STEP,
  } from '../actor/constants';
  import WorldDistanceInput from '../actor/WorldDistanceInput.vue';
  import { SENSE_HINTS, TOKEN_VISION_ANGLE_SEGMENTS } from './constants';
  import SegmentedChoice from './SegmentedChoice.vue';
  import SettingsGroup from './SettingsGroup.vue';
  import SettingsNote from './SettingsNote.vue';
  import SettingsRow from './SettingsRow.vue';
  import VisionAngleDial from './VisionAngleDial.vue';

  const props = defineProps<{
    disabled: boolean;
    /** Итоги с источниками; у чувства без черт и эффектов итога нет */
    summaries: VisionSummaries;
  }>();

  const vision = defineModel<TokenVisionSettings>({ required: true });

  /** Свои дальности особых чувств, футы */
  const senses = defineModel<SenseRanges>('senses', { required: true });

  const { fieldLabel } = useWorldDistance();

  /**
   * Меняет поля зрения новым объектом — форма принадлежит окну.
   *
   * @param changes - изменённые поля
   */
  function patchVision(changes: Partial<TokenVisionSettings>): void {
    vision.value = { ...vision.value, ...changes };
  }

  /**
   * Меняет своё значение чувства новым объектом — форма принадлежит окну.
   *
   * @param changes - изменённые дальности
   */
  function patchSenses(changes: Partial<SenseRanges>): void {
    senses.value = { ...senses.value, ...changes };
  }

  /** Строки особых чувств: подпись, пояснение, своё значение и итог */
  const senseRows = computed(() =>
    OWN_SENSE_KINDS.map((kind) => ({
      kind,
      label: fieldLabel(SENSE_LABELS[kind]),
      hint: SENSE_HINTS[kind],
      range: senses.value[kind],
      summary: props.summaries.senses[kind],
    })),
  );

  const angle = computed({
    get: () => vision.value.angle,
    set: (value: number) => patchVision({ angle: value }),
  });

  /**
   * Обрезает введённый вручную угол обзора по границам.
   *
   * Делается по потере фокуса, а не на каждый символ: иначе набор «130»
   * схлопывался бы в минимум сразу после первой цифры.
   */
  function normalizeAngle(): void {
    patchVision({ angle: clampVisionAngle(vision.value.angle) });
  }
</script>

<template>
  <div class="space-y-4 pt-4">
    <SettingsGroup>
      <SettingsRow
        :label="TOKEN_SETTINGS_LABELS.visionEnabled"
        :hint="TOKEN_SETTINGS_LABELS.visionEnabledHint"
      >
        <USwitch
          :model-value="vision.enabled"
          :disabled="disabled"
          @update:model-value="patchVision({ enabled: $event })"
        />
      </SettingsRow>

      <SettingsNote
        v-if="summaries.enablesVision"
        :text="TOKEN_SETTINGS_LABELS.darkvisionSceneEnables"
      />
    </SettingsGroup>

    <template v-if="vision.enabled">
      <SettingsGroup>
        <SettingsRow
          :label="fieldLabel(TOKEN_SETTINGS_LABELS.vision)"
          :hint="TOKEN_SETTINGS_LABELS.visionRangeHint"
        >
          <div class="w-32">
            <WorldDistanceInput
              :model-value="vision.range"
              :min="TOKEN_VISION_RANGE_MIN_FEET"
              :step="TOKEN_VISION_RANGE_STEP_FEET"
              :disabled="disabled"
              @update:model-value="patchVision({ range: $event })"
            />
          </div>
        </SettingsRow>

        <SettingsRow
          :label="fieldLabel(SENSE_LABELS.darkvision)"
          :hint="TOKEN_SETTINGS_LABELS.darkvisionRangeHint"
        >
          <div class="w-32">
            <WorldDistanceInput
              :model-value="vision.darkvision"
              :min="TOKEN_DARKVISION_MIN_FEET"
              :step="TOKEN_DARKVISION_STEP_FEET"
              :disabled="disabled"
              @update:model-value="patchVision({ darkvision: $event })"
            />
          </div>
        </SettingsRow>

        <SettingsNote
          v-if="summaries.senses.darkvision"
          :text="summaries.senses.darkvision"
        />
      </SettingsGroup>

      <SettingsGroup>
        <SettingsRow
          :label="TOKEN_SETTINGS_LABELS.visionAngle"
          :hint="TOKEN_SETTINGS_LABELS.visionAngleHint"
          stacked
        >
          <div class="flex items-center gap-3 pb-1">
            <VisionAngleDial :angle="vision.angle" />

            <div class="min-w-0 flex-1 space-y-2.5">
              <USlider
                v-model="angle"
                size="sm"
                :min="TOKEN_VISION_ANGLE_MIN"
                :max="TOKEN_VISION_ANGLE_MAX"
                :step="TOKEN_VISION_ANGLE_STEP"
                :disabled="disabled"
              />

              <SegmentedChoice
                v-model="angle"
                :options="TOKEN_VISION_ANGLE_SEGMENTS"
                :disabled="disabled"
              />
            </div>

            <UInput
              v-model.number="angle"
              type="number"
              class="w-20"
              size="sm"
              :min="TOKEN_VISION_ANGLE_MIN"
              :max="TOKEN_VISION_ANGLE_MAX"
              :step="TOKEN_VISION_ANGLE_STEP"
              :aria-label="TOKEN_SETTINGS_LABELS.visionAngle"
              :disabled="disabled"
              @blur="normalizeAngle"
            />
          </div>
        </SettingsRow>
      </SettingsGroup>
    </template>

    <!-- Особые чувства — и при выключенном зрении: слепому зрению глаза не
         нужны -->
    <SettingsGroup>
      <template
        v-for="row in senseRows"
        :key="row.kind"
      >
        <SettingsRow
          :label="row.label"
          :hint="row.hint"
        >
          <div class="w-32">
            <WorldDistanceInput
              :model-value="row.range"
              :min="TOKEN_DARKVISION_MIN_FEET"
              :step="TOKEN_DARKVISION_STEP_FEET"
              :disabled="disabled"
              @update:model-value="patchSenses({ [row.kind]: $event })"
            />
          </div>
        </SettingsRow>

        <SettingsNote
          v-if="row.summary"
          :text="row.summary"
        />
      </template>
    </SettingsGroup>
  </div>
</template>
