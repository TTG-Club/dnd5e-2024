<script setup lang="ts" generic="TValue extends string | number | undefined">
  /**
   * Выбор одного варианта из нескольких в строку. Один компонент на размер
   * токена, отношение, вид ХП и быстрые углы обзора: раньше у каждого была
   * своя сетка крупных кнопок со своими классами.
   */
  import type { SegmentedOption } from './constants';

  import { computed } from 'vue';

  import {
    SEGMENT_ACTIVE_CLASSES,
    SEGMENT_FLOW_CLASS,
    SEGMENT_GRID_CLASS,
    SEGMENT_INACTIVE_CLASS,
  } from './constants';

  const props = defineProps<{
    options: ReadonlyArray<SegmentedOption<TValue>>;
    disabled?: boolean;
    /**
     * Ровная сетка на всю ширину строки вместо набора по содержимому — для
     * длинных наборов (шесть размеров), которые иначе переносятся с одним
     * сегментом-сиротой во второй строке
     */
    grid?: boolean;
  }>();

  const layoutClass = computed(() =>
    props.grid ? SEGMENT_GRID_CLASS : SEGMENT_FLOW_CLASS,
  );

  const selected = defineModel<TValue>({ required: true });

  /**
   * Классы сегмента: выбранный подсвечен своим цветом.
   *
   * @param option - вариант выбора
   * @returns классы кнопки
   */
  function getSegmentClass(option: SegmentedOption<TValue>): string {
    return option.value === selected.value
      ? SEGMENT_ACTIVE_CLASSES[option.tone ?? 'primary']
      : SEGMENT_INACTIVE_CLASS;
  }

  /**
   * Выбирает вариант.
   *
   * @param option - вариант выбора
   */
  function selectOption(option: SegmentedOption<TValue>): void {
    selected.value = option.value;
  }
</script>

<template>
  <div
    :class="layoutClass"
    role="radiogroup"
  >
    <button
      v-for="option in options"
      :key="option.label"
      type="button"
      role="radio"
      class="flex min-w-fit flex-1 items-center justify-center rounded-md border px-2 py-1.5 text-xs font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-60"
      :class="getSegmentClass(option)"
      :aria-checked="option.value === selected"
      :title="option.description"
      :disabled="disabled"
      @click.left.exact.prevent="selectOption(option)"
    >
      {{ option.label }}
    </button>
  </div>
</template>
