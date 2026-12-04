<script setup lang="ts">
  /**
   * Поле единицы расстояния в записи (оружие, заклинание, передвижение,
   * действие существа). Систему мер выбирает мастер для всего мира в
   * настройках мира, поэтому список — только из её пары: в мире «футы —
   * мили» — футы и мили, в мире «метры — километры» — метры и километры.
   * Единиц другой системы мер в списке нет; у системы мер из одной единицы
   * поле неактивно.
   *
   * Значение поля — единица правил записи: мелкая единица мира хранится как
   * футы, крупная — как мили. Числа записи форма показывает в выбранной
   * единице мира.
   *
   * Режим «только показ» (`display-only`, без `v-model`) показывает мелкую
   * единицу мира неактивным полем: так подписана скорость, единицу которой
   * правила не читают.
   */
  import type { DistanceUnit } from '@vtt/shared';

  import { computed } from 'vue';

  import {
    listDistanceUnitOptions,
    listWorldMeasureUnitLabels,
  } from '@vtt/shared';
  import {
    listWorldRecordUnitOptions,
    resolveWorldUnitShort,
    RULES_DISTANCE_UNIT,
  } from '@vtt/shared/system/dnd.js';

  import { useWorldDistance } from '../../composables/worldDistance';
  import { WORLD_UNIT_FIELD_LABELS } from './constants';

  const props = withDefaults(
    defineProps<{
      /**
       * Только показ: мелкая единица мира неактивным полем, без выбора и без
       * `v-model`
       */
      displayOnly?: boolean;
      /** Размер поля */
      size?: 'xs' | 'sm' | 'md';
      /**
       * Рисовать список в `body` (как у `USelect`); `false` — внутри окна:
       * так список не уходит за перетаскиваемое окно
       */
      portal?: boolean;
    }>(),
    { displayOnly: false, size: 'sm', portal: true },
  );

  /** Единица правил записи: футы (мелкая единица мира) либо мили (крупная) */
  const rulesUnit = defineModel<DistanceUnit>({ default: RULES_DISTANCE_UNIT });

  const { measure } = useWorldDistance();

  /**
   * Полные названия единиц пары мира — как их называет ядро в настройках
   * сцены: «Метры (m)», а у своей единицы системы мер — её название («Шаги»)
   */
  const worldUnitLabels = computed(
    () =>
      new Map(
        listDistanceUnitOptions(
          listWorldMeasureUnitLabels(measure.value),
          undefined,
          measure.value,
        ).map((option) => [option.value, option.label]),
      ),
  );

  /** Пункты списка: единицы пары мира со значением — единицей правил */
  const items = computed(() =>
    listWorldRecordUnitOptions(measure.value)
      .slice(0, props.displayOnly ? 1 : undefined)
      .map((option) => ({
        value: option.rulesUnit,
        label: worldUnitLabels.value.get(option.worldUnit) ?? option.worldUnit,
        short: resolveWorldUnitShort(option.worldUnit, measure.value),
      })),
  );

  /** Выбирать не из чего: у системы мер одна единица либо поле только показ */
  const isLocked = computed(() => props.displayOnly || items.value.length < 2);

  /**
   * Выбранный пункт. Запись в единице, которой нет в списке (мили в мире
   * своей единицы системы), показывается первой единицей мира — так её
   * числа и выводит форма.
   */
  const selectedUnit = computed<DistanceUnit>(() =>
    !props.displayOnly
    && items.value.some((item) => item.value === rulesUnit.value)
      ? rulesUnit.value
      : (items.value[0]?.value ?? RULES_DISTANCE_UNIT),
  );

  /** Короткая подпись выбранной единицы: поле бывает узким («м», «км») */
  const selectedShort = computed(
    () =>
      items.value.find((item) => item.value === selectedUnit.value)?.short
      ?? '',
  );

  /**
   * Выбор единицы из списка.
   *
   * @param value - значение пункта
   */
  function handleSelect(value: unknown): void {
    const picked = items.value.find((item) => item.value === value);

    if (!props.displayOnly && picked && picked.value !== rulesUnit.value) {
      rulesUnit.value = picked.value;
    }
  }
</script>

<template>
  <!-- Неактивное поле не ловит наведение — подсказку держит обёртка -->
  <UTooltip :text="WORLD_UNIT_FIELD_LABELS.hint">
    <div>
      <USelect
        :model-value="selectedUnit"
        :items="items"
        value-key="value"
        label-key="label"
        :size="size"
        :disabled="isLocked"
        :portal="portal"
        :ui="{ content: 'min-w-40' }"
        class="w-full"
        :class="{ 'pointer-events-none': isLocked }"
        @update:model-value="handleSelect"
      >
        <!-- В поле — короткая подпись, в списке — полное название -->
        <span class="truncate">{{ selectedShort }}</span>
      </USelect>
    </div>
  </UTooltip>
</template>
