<script setup lang="ts">
  /** Число статблока, которое бросается по нажатию: «+4», «1к6 + 2» */
  defineProps<{
    /** Что написано в тексте */
    label: string;
    /** Что произойдёт: подсказка и имя для экранного диктора */
    hint: string;
  }>();

  const emit = defineEmits<{
    /** Нажали — пора бросать */
    roll: [];
  }>();
</script>

<template>
  <button
    type="button"
    class="cursor-pointer font-semibold whitespace-nowrap text-primary tabular-nums underline decoration-primary/40 underline-offset-4 transition-colors hover:text-highlighted hover:decoration-primary focus-visible:text-highlighted"
    :title="hint"
    :aria-label="`${hint}: ${label}`"
    @click.left.exact.prevent="emit('roll')"
  >
    {{ label }}
  </button>
</template>
