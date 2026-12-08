<!--
  Раздел раскрытой строки события: «когда», «спасбросок», «что сделать».
  Строка события длинная, и без заголовков разделов её поля шли одним
  столбцом — не было видно, где кончается условие и начинается действие.
-->
<script setup lang="ts">
  defineProps<{
    /** Заголовок раздела */
    title: string;
    /** Значок раздела */
    icon: string;
  }>();

  defineSlots<{
    /** Поля раздела */
    default: () => unknown;
    /** Элементы в строке заголовка: переключатель раздела, кнопка «добавить» */
    actions?: () => unknown;
  }>();
</script>

<template>
  <section
    class="flex flex-col gap-2.5 border-t border-default/50 pt-3 first:border-t-0 first:pt-0"
  >
    <header class="flex min-h-6 items-center gap-1.5">
      <UIcon
        :name="icon"
        class="size-4 shrink-0 text-primary/80"
      />

      <h4 class="font-serif text-sm tracking-wide text-highlighted">
        {{ title }}
      </h4>

      <div
        v-if="$slots.actions"
        class="ml-auto flex shrink-0 items-center gap-2"
      >
        <slot name="actions" />
      </div>
    </header>

    <slot />
  </section>
</template>
