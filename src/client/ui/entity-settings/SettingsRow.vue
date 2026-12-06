<script setup lang="ts">
  /**
   * Строка настройки: название слева, элемент управления справа. Пояснение
   * спрятано под значок — постоянный текст под каждой настройкой занимал
   * половину окна. Широкий элемент (сегменты размера) сам переносится под
   * название, когда окно сужают.
   */
  import { computed } from 'vue';

  import FieldHint from '../actor/FieldHint.vue';

  const props = defineProps<{
    label: string;
    /** Пояснение к настройке простыми словами */
    hint?: string;
    /** Элемент управления — отдельной строкой во всю ширину под названием */
    stacked?: boolean;
  }>();

  const controlClass = computed(() =>
    props.stacked
      ? '@container w-full'
      : 'ml-auto flex min-w-0 items-center gap-2',
  );
</script>

<template>
  <div
    class="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2.5"
  >
    <div class="flex min-w-0 items-center gap-1.5">
      <span class="text-sm text-toned">{{ label }}</span>

      <FieldHint
        v-if="hint"
        :text="hint"
      />
    </div>

    <div :class="controlClass">
      <slot />
    </div>
  </div>
</template>
