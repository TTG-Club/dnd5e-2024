<script setup lang="ts">
  import {
    WINDOW_HEADER_BUTTON_CLASS,
    WINDOW_HEADER_ICON_CLASS,
  } from './constants';

  defineProps<{
    /** Значок кнопки (`tabler:…`) */
    icon: string;
    /** Подпись: всплывает при наведении и читается экранным диктором */
    label: string;
  }>();

  const emit = defineEmits<{
    click: [];
  }>();
</script>

<template>
  <!-- Круглая кнопка шапки окна: тот же вид, что у «свернуть» и «закрыть» ядра -->
  <button
    type="button"
    :class="WINDOW_HEADER_BUTTON_CLASS"
    :title="label"
    :aria-label="label"
    @click.left.exact.prevent="emit('click')"
  >
    <UIcon
      :name="icon"
      :class="WINDOW_HEADER_ICON_CLASS"
    />
  </button>
</template>
