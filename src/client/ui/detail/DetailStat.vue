<script setup lang="ts">
  /** Плитка показателя: подпись, значение и пояснение мелкой строкой */
  import type { DetailStatTone } from './constants';

  import { DETAIL_STAT_TONE_CLASS } from './constants';

  withDefaults(
    defineProps<{
      /** Подпись показателя */
      label: string;
      /** Значение; сложное передают слотом */
      value?: string | number;
      /** Пояснение под значением */
      hint?: string;
      /** Плитка во всю ширину — для длинных значений */
      wide?: boolean;
      /** Цвет значения */
      tone?: DetailStatTone;
    }>(),
    { value: undefined, hint: undefined, wide: false, tone: 'default' },
  );
</script>

<template>
  <div
    class="min-w-0 grow rounded-lg border border-default/50 bg-elevated/30 px-3 py-2"
    :class="wide ? 'basis-full' : 'basis-30'"
  >
    <dt class="text-xs text-dimmed">{{ label }}</dt>

    <dd
      class="mt-0.5 text-sm font-medium wrap-break-word"
      :class="DETAIL_STAT_TONE_CLASS[tone]"
    >
      <slot>{{ value }}</slot>
    </dd>

    <dd
      v-if="hint"
      class="mt-0.5 text-xs leading-relaxed text-dimmed"
    >
      {{ hint }}
    </dd>
  </div>
</template>
