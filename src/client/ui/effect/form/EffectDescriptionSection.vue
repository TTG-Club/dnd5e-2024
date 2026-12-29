<!--
  Вкладка «Описание»: текст для подсказки и списка эффектов. Кнопка
  подставляет фразу живой сводки.
-->
<script setup lang="ts">
  import {
    EFFECT_DESCRIPTION_LABELS,
    EFFECT_DESCRIPTION_ROWS,
  } from '../constants';
  import EffectFormBlock from './EffectFormBlock.vue';

  const props = defineProps<{
    /** Фраза живой сводки */
    scenario: string;
  }>();

  const description = defineModel<string>('description', { required: true });

  /** Заменяет описание фразой сводки */
  function fillFromSummary(): void {
    description.value = props.scenario;
  }
</script>

<template>
  <EffectFormBlock :title="EFFECT_DESCRIPTION_LABELS.title">
    <template #actions>
      <UButton
        icon="tabler:wand"
        color="neutral"
        variant="ghost"
        size="xs"
        :label="EFFECT_DESCRIPTION_LABELS.fillFromSummary"
        :title="EFFECT_DESCRIPTION_LABELS.fillFromSummaryHint"
        @click.left.exact.prevent="fillFromSummary"
      />
    </template>

    <UTextarea
      v-model="description"
      variant="none"
      :rows="EFFECT_DESCRIPTION_ROWS"
      autoresize
      class="w-full"
      :ui="{ base: 'p-0' }"
      :placeholder="EFFECT_DESCRIPTION_LABELS.placeholder"
    />
  </EffectFormBlock>
</template>
