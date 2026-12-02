<script setup lang="ts">
  /**
   * Числовое поле расстояния правил: значение хранится в футах, а вводится и
   * показывается в единице мира (в метрическом мире 30 фт — 9 м). Пределы и
   * шаг задаются в футах и пересчитываются тем же правилом: шаг в клетку
   * 5 фт — 1,5 м.
   *
   * Одно поле на все расстояния эффектов и срабатываний (радиусы, свет,
   * «рядом», шаг пути, цена хода), чтобы пересчёт не расходился по местам.
   */
  import { computed } from 'vue';

  import { useWorldDistance } from '../../composables/worldDistance';

  const props = withDefaults(
    defineProps<{
      /** Значение в футах правил; `null` — пусто */
      modelValue: number | null;
      /** Наименьшее значение, футы */
      min?: number;
      /** Наибольшее значение, футы */
      max?: number;
      /** Шаг, футы */
      step?: number;
      /** Подсказка пустого поля */
      placeholder?: string;
      /** Размер поля */
      size?: 'xs' | 'sm' | 'md';
      /** Поле неактивно */
      disabled?: boolean;
    }>(),
    {
      min: undefined,
      max: undefined,
      step: undefined,
      placeholder: undefined,
      size: 'sm',
      disabled: false,
    },
  );

  const emit = defineEmits<{
    /** Новое значение в футах правил */
    'update:modelValue': [feet: number];
    /** Поле очистили: поле с необязательным значением делает его пустым */
    'clear': [];
  }>();

  const { toWorld, fromWorld } = useWorldDistance();

  /**
   * Предел или шаг в единице мира.
   *
   * @param limit - число в футах либо ничего
   * @returns число в единице мира либо ничего
   */
  function toWorldLimit(limit: number | undefined): number | undefined {
    return limit === undefined ? undefined : toWorld(limit);
  }

  const worldMin = computed(() => toWorldLimit(props.min));
  const worldMax = computed(() => toWorldLimit(props.max));
  const worldStep = computed(() => toWorldLimit(props.step));

  /**
   * Значение поля в единице мира; ввод уходит в футы. Пустое поле — событие
   * `clear`: обязательное значение тогда просто остаётся прежним.
   */
  const worldValue = computed<number | null>({
    get: () => (props.modelValue === null ? null : toWorld(props.modelValue)),
    set: (value) => {
      if (value === null) {
        emit('clear');

        return;
      }

      emit('update:modelValue', fromWorld(value));
    },
  });
</script>

<template>
  <UInputNumber
    v-model="worldValue"
    :min="worldMin"
    :max="worldMax"
    :step="worldStep"
    :placeholder="placeholder"
    :size="size"
    :disabled="disabled"
    class="w-full"
  />
</template>
