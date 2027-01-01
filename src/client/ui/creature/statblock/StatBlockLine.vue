<script setup lang="ts">
  /** Строка статблока: подпись и значение рядом, как в книге */
  defineProps<{
    /** Подпись строки */
    label: string;
  }>();

  defineSlots<{
    /** Значение строки */
    default: () => unknown;
  }>();
</script>

<template>
  <div class="leading-relaxed">
    <span
      class="mr-1.5 text-xs font-bold tracking-wide text-toned uppercase select-none"
    >
      {{ label }}
    </span>

    <slot />
  </div>
</template>
