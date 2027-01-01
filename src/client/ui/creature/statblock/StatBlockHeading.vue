<script setup lang="ts">
  /** Заголовок раздела статблока с чертой под ним */
  defineProps<{
    /** Название раздела */
    title: string;
    /** Приписка справа: сколько легендарных действий за раунд */
    note?: string;
  }>();
</script>

<template>
  <h4
    class="flex items-baseline justify-between gap-2 border-b border-primary/40 pb-0.5 font-serif text-base tracking-wide text-primary"
  >
    {{ title }}

    <span
      v-if="note"
      class="font-sans text-xs tracking-normal text-muted"
    >
      {{ note }}
    </span>
  </h4>
</template>
