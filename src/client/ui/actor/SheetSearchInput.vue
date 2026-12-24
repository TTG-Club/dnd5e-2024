<script setup lang="ts">
  import { FILTER_ROW_CONTROL_SIZE, SHEET_FILTER_LABELS } from './constants';

  /** Строка поиска: по ней хозяин ряда сужает свой список */
  const searchQuery = defineModel<string>({ required: true });

  /** Очистка поля крестиком */
  function clearSearch(): void {
    searchQuery.value = '';
  }
</script>

<template>
  <!-- Поле поиска ряда отбора — одно на все вкладки обоих листов -->
  <UInput
    v-model="searchQuery"
    icon="tabler:search"
    :placeholder="SHEET_FILTER_LABELS.search"
    :size="FILTER_ROW_CONTROL_SIZE"
    class="w-40 shrink-0"
    :ui="{ trailing: 'pe-0.5' }"
  >
    <template
      v-if="searchQuery"
      #trailing
    >
      <UButton
        icon="tabler:x"
        color="neutral"
        variant="link"
        :size="FILTER_ROW_CONTROL_SIZE"
        :aria-label="SHEET_FILTER_LABELS.clear"
        @click.left.exact.prevent="clearSearch"
      />
    </template>
  </UInput>
</template>
