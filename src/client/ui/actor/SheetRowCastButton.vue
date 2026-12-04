<script setup lang="ts">
  import { computed } from 'vue';

  import {
    SHEET_ROW_ACCENT_TILE_CLASSES,
    SHEET_ROW_CAST_BUTTON_CLASS,
    SHEET_ROW_CAST_BUTTON_ICON,
    SHEET_ROW_PLAIN_TILE_CLASSES,
    SHEET_ROW_ROLL_TILE_CLASS,
  } from './constants';

  interface Props {
    /** Подсказка: «Применить» либо причина, почему каст сейчас недоступен */
    tooltip: string;
    /** Подпись для скринридера — с названием заклинания */
    label: string;
    /**
     * Каст под запретом: кнопка гаснет, но нажимается — нажатие доходит до
     * каста, и тот называет причину отказа
     */
    blocked?: boolean;
  }

  const props = withDefaults(defineProps<Props>(), {
    blocked: false,
  });

  const emit = defineEmits<{
    /** Применить заклинание */
    cast: [];
  }>();

  /**
   * Кнопка выглядит как плитка параметра рядом: тёплая заливка у доступного
   * каста, нейтральная — у погасшего
   */
  const buttonClass = computed(() => {
    const classes = props.blocked
      ? SHEET_ROW_PLAIN_TILE_CLASSES
      : SHEET_ROW_ACCENT_TILE_CLASSES;

    return [
      SHEET_ROW_CAST_BUTTON_CLASS,
      SHEET_ROW_ROLL_TILE_CLASS,
      classes.container,
      classes.value,
    ];
  });

  function handleCast(): void {
    emit('cast');
  }
</script>

<template>
  <UTooltip :text="tooltip">
    <button
      type="button"
      :class="buttonClass"
      :aria-disabled="blocked"
      :aria-label="label"
      @click.left.exact.prevent.stop="handleCast"
    >
      <UIcon
        :name="SHEET_ROW_CAST_BUTTON_ICON"
        class="size-5"
      />
    </button>
  </UTooltip>
</template>
