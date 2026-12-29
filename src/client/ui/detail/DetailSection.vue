<script setup lang="ts">
  /**
   * Раздел окна просмотра: заголовок засечками и содержимое. Без линии после
   * названия: в карточке разделы и так разделены отступами и плитками.
   */
  defineProps<{
    title: string;
  }>();
</script>

<template>
  <section class="flex flex-col gap-2">
    <h3 class="font-serif text-sm tracking-wider text-toned">
      {{ title }}
    </h3>

    <slot />
  </section>
</template>
