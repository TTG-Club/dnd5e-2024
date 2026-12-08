<script setup lang="ts">
  /**
   * Группа настроек окна: строки в одной рамке через разделители. Рамка одна
   * на группу, а не на каждую настройку — иначе окно из десятка
   * переключателей превращается в стену плиток. Заголовка у группы нет:
   * названия строк говорят сами за себя, а заголовки только рябили.
   */
  import {
    SETTINGS_FRAME_CLASS,
    SETTINGS_GROUP_DIVIDER_CLASS,
  } from './constants';
</script>

<template>
  <div :class="[SETTINGS_GROUP_DIVIDER_CLASS, SETTINGS_FRAME_CLASS]">
    <slot />
  </div>
</template>
