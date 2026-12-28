<script setup lang="ts">
  /**
   * Пояснение к строке настройки, которое нужно видеть сразу: итог, который
   * расходится с полем над ним. Обычные подсказки прячутся под значок строки.
   */
  defineProps<{
    text: string;
  }>();
</script>

<template>
  <p class="px-4 py-2.5 text-xs text-primary">
    {{ text }}
  </p>
</template>
