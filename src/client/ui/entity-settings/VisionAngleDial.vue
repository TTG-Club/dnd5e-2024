<script setup lang="ts">
  /**
   * Схема угла обзора: кружок с закрашенным сектором. Число «120°» мало что
   * говорит, пока не увидишь, какую часть круга токен видит перед собой.
   */
  import { computed } from 'vue';

  import { TOKEN_VISION_ANGLE_MAX } from '../actor/constants';
  import {
    VISION_DIAL_CENTER,
    VISION_DIAL_EYE_RADIUS,
    VISION_DIAL_FILL_OPACITY,
    VISION_DIAL_RADIUS,
    VISION_DIAL_SIZE,
    VISION_DIAL_VIEW_BOX,
  } from './constants';
  import { buildVisionSectorPath } from './utils/visionDial';

  const props = defineProps<{
    /** Угол обзора в градусах */
    angle: number;
  }>();

  /** Полный круг дугой не нарисовать — у него совпадают начало и конец */
  const isFullCircle = computed(() => props.angle >= TOKEN_VISION_ANGLE_MAX);

  const sectorPath = computed(() => buildVisionSectorPath(props.angle));
</script>

<template>
  <svg
    :viewBox="VISION_DIAL_VIEW_BOX"
    :width="VISION_DIAL_SIZE"
    :height="VISION_DIAL_SIZE"
    class="shrink-0 text-primary"
    aria-hidden="true"
  >
    <circle
      :cx="VISION_DIAL_CENTER"
      :cy="VISION_DIAL_CENTER"
      :r="VISION_DIAL_RADIUS"
      class="fill-elevated/40 stroke-default"
      stroke-width="1"
    />

    <circle
      v-if="isFullCircle"
      :cx="VISION_DIAL_CENTER"
      :cy="VISION_DIAL_CENTER"
      :r="VISION_DIAL_RADIUS"
      fill="currentColor"
      :fill-opacity="VISION_DIAL_FILL_OPACITY"
      stroke="currentColor"
      stroke-width="1"
    />

    <path
      v-else
      :d="sectorPath"
      fill="currentColor"
      :fill-opacity="VISION_DIAL_FILL_OPACITY"
      stroke="currentColor"
      stroke-width="1"
      stroke-linejoin="round"
    />

    <circle
      :cx="VISION_DIAL_CENTER"
      :cy="VISION_DIAL_CENTER"
      :r="VISION_DIAL_EYE_RADIUS"
      fill="currentColor"
    />
  </svg>
</template>
