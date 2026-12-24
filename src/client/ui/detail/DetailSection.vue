<script setup lang="ts">
  /** Раздел окна просмотра: фирменный заголовок с золотой линией и содержимое */
  import { BrandSectionTitle } from '@/shared_ui/components';

  defineProps<{
    title: string;
  }>();
</script>

<template>
  <section class="flex flex-col gap-2">
    <BrandSectionTitle :title="title">
      <template
        v-if="$slots.trailing"
        #trailing
      >
        <slot name="trailing" />
      </template>
    </BrandSectionTitle>

    <slot />
  </section>
</template>
