<script setup lang="ts">
  /**
   * Поле единицы расстояния в записи (оружие, заклинание, передвижение,
   * действие существа). Единицу выбирает мастер для всего мира в настройках
   * мира, поэтому поле неактивно: оно показывает единицу мира и подсказкой
   * говорит, где её менять. Числа записи форма показывает в этой единице, а
   * хранит в футах.
   */
  import type { DistanceUnit } from '@vtt/shared';

  import { computed } from 'vue';

  import { DISTANCE_UNIT_LABELS, isDistanceUnit } from '@vtt/shared';
  import {
    resolveWorldRecordUnit,
    RULES_DISTANCE_UNIT,
  } from '@vtt/shared/system/dnd.js';

  import { useWorldDistance } from '../../composables/worldDistance';
  import { WORLD_UNIT_FIELD_LABELS } from './constants';

  const props = withDefaults(
    defineProps<{
      /** Единица правил записи: футы либо мили (крупная) */
      rulesUnit?: DistanceUnit;
      /** Размер поля */
      size?: 'xs' | 'sm' | 'md';
    }>(),
    { rulesUnit: RULES_DISTANCE_UNIT, size: 'sm' },
  );

  const { measure } = useWorldDistance();

  /** Единица мира, в которой форма показывает числа записи */
  const worldUnit = computed(() =>
    resolveWorldRecordUnit(props.rulesUnit, measure.value),
  );

  /** Единственный пункт списка — единица мира */
  const items = computed(() => [
    {
      value: worldUnit.value,
      label: isDistanceUnit(worldUnit.value)
        ? DISTANCE_UNIT_LABELS[worldUnit.value]
        : worldUnit.value,
    },
  ]);
</script>

<template>
  <!-- Неактивное поле не ловит наведение — подсказку держит обёртка -->
  <UTooltip :text="WORLD_UNIT_FIELD_LABELS.hint">
    <div :title="WORLD_UNIT_FIELD_LABELS.hint">
      <USelect
        :model-value="worldUnit"
        :items="items"
        value-key="value"
        label-key="label"
        :size="size"
        disabled
        class="pointer-events-none w-full"
      />
    </div>
  </UTooltip>
</template>
