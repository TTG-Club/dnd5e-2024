/**
 * Расстояния правил в единице мира для интерфейса системы: листы,
 * карточки, подсказки и формы.
 *
 * Мастер выбирает систему мер мира в настройках (VTTG 0.9.944, стор
 * `worldMeasureStore` хоста). Данные D&D хранятся в футах; здесь они
 * пересчитываются при показе ({@link useWorldDistance} → `toWorld`,
 * `formatRulesFeet`) и при вводе (`fromWorld`). Сам пересчёт — чистые
 * функции движка (`rulesFeetToWorld` и др.), которым система мер передаётся
 * параметром.
 *
 * Сцена сюда не входит: подписи на сцене берут её собственную сетку
 * (`sceneDistanceLabel.ts`).
 *
 * @module composables/worldDistance
 */

import type {
  ComputedRef,
  MaybeRefOrGetter,
  Ref,
  WritableComputedRef,
} from 'vue';

import type { DistanceUnit } from '@vtt/shared';
import type {
  WorldDistanceMeasure,
  WorldRecordDistance,
} from '@vtt/shared/system/dnd.js';

import { computed, toValue } from 'vue';

import { useWorldMeasureStore } from '@/stores/worldMeasureStore';
import { resolveDistanceUnitShort } from '@vtt/shared';
import {
  formatRecordDistanceInWorld,
  formatRulesFeetInWorld,
  isRulesFeetWorld,
  localizeFeetLabel,
  recordDistanceToWorld,
  rulesFeetToWorld,
  switchRecordDistanceUnit,
  worldDistanceToRecord,
  worldDistanceUnitLabel,
  worldToRulesFeet,
} from '@vtt/shared/system/dnd.js';

/** Разделитель подписи поля и единицы: «Радиус, м» */
const LABEL_UNIT_SEPARATOR = ', ';

/** Что отдаёт {@link useWorldDistance} */
export interface WorldDistanceApi {
  /** Действующая система мер мира */
  measure: ComputedRef<WorldDistanceMeasure>;
  /** Меряет ли мир в футах — тогда числа правил показываются как есть */
  isFeetWorld: ComputedRef<boolean>;
  /** Короткая подпись мелкой единицы мира («фт», «м») */
  unitShort: ComputedRef<string>;
  /** Футы правил в мелкой единице мира */
  toWorld: (feet: number) => number;
  /** Число в мелкой единице мира — в футы правил */
  fromWorld: (value: number) => number;
  /** Футы правил подписью в единице мира: «30 фт», «9 м» */
  formatRulesFeet: (feet: number, feetLabel?: string) => string;
  /** Подпись единицы мира; в мире футов — подпись места */
  unitLabel: (feetLabel?: string) => string;
  /** Подпись поля с единицей мира: «Радиус, м» */
  fieldLabel: (base: string) => string;
  /** Готовая подпись с «фт» — с единицей мира: «Радиус, фт» → «Радиус, м» */
  localizeLabel: (label: string) => string;
  /** Расстояние записи (в её единице) в единице мира */
  recordToWorld: (
    value: number,
    unit: DistanceUnit | undefined,
  ) => WorldRecordDistance;
  /** Расстояние записи подписью в единице мира: «9 м», «1.5 км» */
  formatRecord: (value: number, unit: DistanceUnit | undefined) => string;
  /** Число записи (в её единице) в единице мира — без подписи */
  recordValue: (value: number, unit: DistanceUnit | undefined) => number;
  /** Короткая подпись единицы мира для записи в единице `unit` */
  recordUnitShort: (unit: DistanceUnit | undefined) => string;
  /**
   * Поле формы в единице мира поверх числа записи в единице правил (футы,
   * мили): показ — в единице мира, ввод уходит в единицу правил
   */
  recordField: (
    value: Ref<number>,
    rulesUnit: MaybeRefOrGetter<DistanceUnit>,
  ) => WritableComputedRef<number>;
  /**
   * Выбор единицы правил записи (футы, мили) поверх её чисел: смена единицы
   * не меняет показанные числа — хранимые пересчитываются в новую единицу
   */
  recordUnitField: (
    rulesUnit: Ref<DistanceUnit>,
    values: readonly Ref<number>[],
  ) => WritableComputedRef<DistanceUnit>;
}

/**
 * Система мер мира прямо сейчас. Годится и вне `setup` (обработчики, сборка
 * подсказок): стор живёт в общем pinia хоста.
 *
 * @returns система мер мира
 */
export function readWorldDistanceMeasure(): WorldDistanceMeasure {
  return useWorldMeasureStore().measure;
}

/**
 * Футы правил подписью в единице мира — для кода вне `setup`.
 *
 * @param feet - расстояние, футы правил
 * @param feetLabel - подпись футов в этом месте
 * @returns «30 фт» либо «9 м»
 */
export function formatRulesFeetInCurrentWorld(
  feet: number,
  feetLabel?: string,
): string {
  return formatRulesFeetInWorld(feet, readWorldDistanceMeasure(), feetLabel);
}

/**
 * Расстояния правил в единице мира: показ, ввод и подписи.
 *
 * @returns помощники пересчёта по действующей системе мер мира
 */
export function useWorldDistance(): WorldDistanceApi {
  const store = useWorldMeasureStore();
  const measure = computed<WorldDistanceMeasure>(() => store.measure);

  const unitShort = computed(() => worldDistanceUnitLabel(measure.value));

  return {
    measure,
    isFeetWorld: computed(() => isRulesFeetWorld(measure.value)),
    unitShort,
    toWorld: (feet) => rulesFeetToWorld(feet, measure.value),
    fromWorld: (value) => worldToRulesFeet(value, measure.value),
    formatRulesFeet: (feet, feetLabel) =>
      formatRulesFeetInWorld(feet, measure.value, feetLabel),
    unitLabel: (feetLabel) => worldDistanceUnitLabel(measure.value, feetLabel),
    fieldLabel: (base) => `${base}${LABEL_UNIT_SEPARATOR}${unitShort.value}`,
    localizeLabel: (label) => localizeFeetLabel(label, measure.value),
    recordToWorld: (value, unit) =>
      recordDistanceToWorld(value, unit, measure.value),
    formatRecord: (value, unit) =>
      formatRecordDistanceInWorld(value, unit, measure.value),
    recordValue: (value, unit) =>
      recordDistanceToWorld(value, unit, measure.value).value,
    recordUnitShort: (unit) =>
      resolveDistanceUnitShort(
        recordDistanceToWorld(0, unit, measure.value).unit,
      ),
    recordField: (value, rulesUnit) =>
      computed({
        get: () =>
          recordDistanceToWorld(value.value, toValue(rulesUnit), measure.value)
            .value,
        set: (input: number) => {
          value.value = worldDistanceToRecord(
            Number(input),
            toValue(rulesUnit),
            measure.value,
          );
        },
      }),
    recordUnitField: (rulesUnit, values) =>
      computed({
        get: () => rulesUnit.value,
        set: (nextUnit: DistanceUnit) => {
          const converted = switchRecordDistanceUnit(
            values.map((value) => value.value),
            rulesUnit.value,
            nextUnit,
            measure.value,
          );

          values.forEach((value, index) => {
            value.value = converted[index] ?? value.value;
          });

          rulesUnit.value = nextUnit;
        },
      }),
  };
}
