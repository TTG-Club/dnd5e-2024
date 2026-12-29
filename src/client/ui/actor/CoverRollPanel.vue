<script setup lang="ts">
  import type { CoverChoice } from './diceRollTypes';

  import { computed } from 'vue';

  import { COVER_CHOICE_OPTIONS, DICE_ROLL_LABELS } from './constants';

  /**
   * Укрытие цели в окне атаки: что показывает карта и кнопки, которыми это
   * меняют — карта не всегда знает, что стоит на сцене.
   */
  const props = defineProps<{
    /** Строка «что показывает карта» */
    detectedText: string;
  }>();

  /** Выбранное укрытие */
  const choice = defineModel<CoverChoice>({ required: true });

  /** Кнопки с видом: выбранная подсвечена */
  const optionButtons = computed(() =>
    COVER_CHOICE_OPTIONS.map((option) => ({
      ...option,
      pressed: option.value === choice.value,
      color:
        option.value === choice.value
          ? ('primary' as const)
          : ('neutral' as const),
    })),
  );

  /**
   * Меняет укрытие.
   *
   * @param value - выбранная степень
   */
  function selectCover(value: CoverChoice): void {
    choice.value = value;
  }
</script>

<template>
  <div class="space-y-2">
    <span class="text-xs tracking-wider text-muted uppercase">
      {{ DICE_ROLL_LABELS.cover }}
    </span>

    <div
      role="group"
      :aria-label="DICE_ROLL_LABELS.cover"
      class="grid grid-cols-4 gap-2"
    >
      <UButton
        v-for="option in optionButtons"
        :key="option.value"
        variant="soft"
        :color="option.color"
        :aria-pressed="option.pressed"
        size="md"
        block
        @click.left.exact.prevent="selectCover(option.value)"
      >
        {{ option.label }}
      </UButton>
    </div>

    <p class="text-sm text-muted">
      {{ props.detectedText }}
    </p>
  </div>
</template>
