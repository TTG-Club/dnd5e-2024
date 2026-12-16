<script setup lang="ts">
  import { computed } from 'vue';

  import {
    SHEET_COLUMN_HANDLE_CLASSES,
    SHEET_COLUMN_HANDLE_HINT,
  } from './constants';

  interface Props {
    /** Места ручек от левого края колонок (px) — середины промежутков */
    offsets: number[];
    /** Номер ручки, которую тянут прямо сейчас: её линия видна без наведения */
    activeIndex: number | null;
  }

  const props = defineProps<Props>();

  const emit = defineEmits<{
    'resize-start': [index: number, event: PointerEvent];
    'reset': [];
  }>();

  /** Ручка с готовыми положением и классами линии */
  interface DecoratedHandle {
    index: number;
    positionStyle: { left: string };
    lineClass: string[];
  }

  // Тянутую ручку видно всегда, остальные — при наведении
  const handles = computed<DecoratedHandle[]>(() =>
    props.offsets.map((offset, index) => ({
      index,
      positionStyle: { left: `${offset}px` },
      lineClass: [
        SHEET_COLUMN_HANDLE_CLASSES.line,
        index === props.activeIndex
          ? SHEET_COLUMN_HANDLE_CLASSES.lineActive
          : SHEET_COLUMN_HANDLE_CLASSES.lineIdle,
      ],
    })),
  );

  function handlePointerDown(index: number, event: PointerEvent): void {
    emit('resize-start', index, event);
  }

  function handleReset(): void {
    emit('reset');
  }
</script>

<template>
  <!-- Ручки между колонками листа: стоят поверх промежутков и места в ряду
    не занимают. Видны при наведении, тянутся мышью, двойной щелчок
    возвращает ширины по умолчанию -->
  <div
    v-for="handle in handles"
    :key="handle.index"
    role="separator"
    aria-orientation="vertical"
    :aria-label="SHEET_COLUMN_HANDLE_HINT"
    :title="SHEET_COLUMN_HANDLE_HINT"
    :class="SHEET_COLUMN_HANDLE_CLASSES.root"
    :style="handle.positionStyle"
    @pointerdown="handlePointerDown(handle.index, $event)"
    @dblclick.left.exact.prevent="handleReset"
  >
    <div :class="handle.lineClass" />
  </div>
</template>
