<script setup lang="ts">
  /** Карточка вложенной записи: умение класса, особенность вида, подвид */
  defineProps<{
    title: string;
    /** Английское название рядом с основным */
    subtitle?: string;
    /** Уровень получения: «3 ур.» */
    level?: string;
  }>();
</script>

<template>
  <article
    class="rounded-lg border border-default/50 bg-elevated/30 px-3 py-2.5"
  >
    <header class="mb-1.5 flex items-start gap-2">
      <div class="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
        <h4 class="font-serif text-base tracking-wide text-primary">
          {{ title }}
        </h4>

        <span
          v-if="subtitle"
          class="text-xs text-dimmed"
          >{{ subtitle }}</span
        >

        <slot name="badges" />
      </div>

      <UBadge
        v-if="level"
        :label="level"
        color="neutral"
        variant="subtle"
        size="sm"
        class="mt-0.5 shrink-0"
      />

      <slot name="actions" />
    </header>

    <slot />
  </article>
</template>
