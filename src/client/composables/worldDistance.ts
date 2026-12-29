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
import type { WorldDistanceMeasure } from '@vtt/shared/system/dnd.js';

import { computed, toValue } from 'vue';

import { useWorldMeasureStore } from '@/stores/worldMeasureStore';
import {
  convertRecordDistance,
  formatRecordDistanceInWorld,
  formatRulesFeetInWorld,
  isRulesFeetWorld,
  localizeFeetLabel,
  recordDistanceToRules,
  recordDistanceToWorld,
  resolveRecordRulesUnit,
  resolveWorldRecordUnit,
  resolveWorldUnitShort,
  RULES_DISTANCE_UNIT,
  RULES_FEET_PER_CELL,
  rulesFeetToWorld,
  switchRecordDistanceUnit,
  worldDistanceToRecord,
  worldDistanceUnitLabel,
  worldToRulesFeet,
} from '@vtt/shared/system/dnd.js';

import { WORLD_UNIT_COUNT_LABELS } from '../ui/actor/constants';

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
  /**
   * Подпись поля «сколько единиц» по мелкой единице мира: «Футов» либо
   * «Метров»; у своей единицы системы — `fallback`
   */
  unitCountLabel: (fallback: string) => string;
  /** Готовая подпись с «фт» — с единицей мира: «Радиус, фт» → «Радиус, м» */
  localizeLabel: (label: string) => string;
  /** Расстояние записи подписью в единице мира: «9 м», «1.5 км» */
  formatRecord: (value: number, unit: DistanceUnit | undefined) => string;
  /** Число записи (в её единице) в единице мира — без подписи */
  recordValue: (value: number, unit: DistanceUnit | undefined) => number;
  /** Короткая подпись единицы мира для записи в единице `unit` */
  recordUnitShort: (unit: DistanceUnit | undefined) => string;
  /**
   * Клетка правил (5 фт) в единице мира записи с единицей правил `rulesUnit`
   * — минимум и шаг досягаемости в форме: 5 фт, 1,5 м. В крупной единице
   * клетка меньше сотой — `undefined`, поле без шага
   */
  recordCellSize: (rulesUnit: DistanceUnit) => number | undefined;
  /**
   * Поле формы в единице мира поверх числа записи в единице правил (футы,
   * мили): показ — в единице мира, ввод уходит в единицу правил
   */
  recordField: (
    value: Ref<number>,
    rulesUnit: MaybeRefOrGetter<DistanceUnit>,
  ) => WritableComputedRef<number>;
  /**
   * То же для числа, которого может не быть: пустое поле — `undefined`, а не
   * ноль («высота неизвестна» и «высота 0» — разное)
   */
  optionalRecordField: (
    value: Ref<number | undefined>,
    rulesUnit: MaybeRefOrGetter<DistanceUnit>,
  ) => WritableComputedRef<number | undefined>;
  /**
   * Выбор единицы правил записи (футы, мили) поверх её чисел: смена единицы
   * не меняет показанные числа — хранимые пересчитываются в новую единицу
   */
  recordUnitField: (
    rulesUnit: Ref<DistanceUnit>,
    values: readonly Ref<number | undefined>[],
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
 * Есть ли в поле число. Очищенное поле `v-model.number` отдаёт пустую
 * строку — она остаётся в поле как есть, а не превращается в 0.
 *
 * @param value - значение поля
 * @returns `true` для конечного числа
 */
function isFieldNumber(value: number | undefined): value is number {
  return Number.isFinite(value);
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
    unitCountLabel: (fallback) =>
      WORLD_UNIT_COUNT_LABELS[measure.value.small] ?? fallback,
    localizeLabel: (label) => localizeFeetLabel(label, measure.value),
    formatRecord: (value, unit) =>
      formatRecordDistanceInWorld(value, unit, measure.value),
    recordValue: (value, unit) =>
      recordDistanceToWorld(value, unit, measure.value).value,
    recordUnitShort: (unit) =>
      resolveWorldUnitShort(
        resolveWorldRecordUnit(unit, measure.value),
        measure.value,
      ),
    recordCellSize: (rulesUnit) => {
      const cell = recordDistanceToWorld(
        convertRecordDistance(
          RULES_FEET_PER_CELL,
          RULES_DISTANCE_UNIT,
          rulesUnit,
        ),
        rulesUnit,
        measure.value,
      ).value;

      return cell > 0 ? cell : undefined;
    },
    recordField: (value, rulesUnit) =>
      computed({
        get: () =>
          isFieldNumber(value.value)
            ? recordDistanceToWorld(
                value.value,
                toValue(rulesUnit),
                measure.value,
              ).value
            : value.value,
        set: (input: number) => {
          // Очищенное поле — как у обычного `v-model.number`: пустое значение
          // записывается как есть, без пересчёта
          value.value = isFieldNumber(input)
            ? worldDistanceToRecord(input, toValue(rulesUnit), measure.value)
            : input;
        },
      }),
    optionalRecordField: (value, rulesUnit) =>
      computed({
        get: () =>
          isFieldNumber(value.value)
            ? recordDistanceToWorld(
                value.value,
                toValue(rulesUnit),
                measure.value,
              ).value
            : undefined,
        set: (input: number | undefined) => {
          value.value = isFieldNumber(input)
            ? worldDistanceToRecord(input, toValue(rulesUnit), measure.value)
            : undefined;
        },
      }),
    recordUnitField: (rulesUnit, values) =>
      computed({
        get: () => rulesUnit.value,
        set: (nextUnit: DistanceUnit) => {
          const converted = switchRecordDistanceUnit(
            // Пустое поле пересчитывать нечего: ниже оно остаётся как было
            values.map((value) => value.value ?? Number.NaN),
            rulesUnit.value,
            nextUnit,
            measure.value,
          );

          values.forEach((value, index) => {
            value.value = isFieldNumber(value.value)
              ? (converted[index] ?? value.value)
              : value.value;
          });

          rulesUnit.value = nextUnit;
        },
      }),
  };
}

/** Что отдаёт {@link useRecordDistanceGroup} */
export interface RecordDistanceGroup {
  /** Поле формы в единице мира поверх числа группы в единице правил */
  field: (value: Ref<number>) => WritableComputedRef<number>;
  /** То же для числа группы, которого может не быть: пустое — `undefined` */
  optionalField: (
    value: Ref<number | undefined>,
  ) => WritableComputedRef<number | undefined>;
  /** Выбор единицы группы: смена не меняет показанные числа */
  unitField: WritableComputedRef<DistanceUnit>;
  /**
   * Заполняет группу из записи: числа записи в её единице переводятся в
   * единицу правил (футы, мили) тем пересчётом, каким запись читает движок,
   * единица — единица правил записи
   */
  load: (
    recordUnit: DistanceUnit | undefined,
    entries: ReadonlyArray<
      | readonly [Ref<number>, number]
      | readonly [Ref<number | undefined>, number | undefined]
    >,
  ) => void;
}

/**
 * Группа расстояний записи с одной единицей (дальность и досягаемость
 * оружия, размеры области): форма держит числа в единице правил — футах либо
 * милях, — а показывает и принимает их в единице мира. Старая запись в
 * метрах при загрузке приводится к футам, в километрах — к милям.
 *
 * @param rulesUnit - единица правил группы
 * @param values - числа группы в единице правил: их пересчитывает смена единицы
 * @returns поля в единице мира, выбор единицы и загрузка из записи
 */
export function useRecordDistanceGroup(
  rulesUnit: Ref<DistanceUnit>,
  values: readonly Ref<number | undefined>[],
): RecordDistanceGroup {
  const { recordField, optionalRecordField, recordUnitField } =
    useWorldDistance();

  return {
    field: (value) => recordField(value, rulesUnit),
    optionalField: (value) => optionalRecordField(value, rulesUnit),
    unitField: recordUnitField(rulesUnit, values),
    load: (recordUnit, entries) => {
      for (const [value, recordValue] of entries) {
        value.value =
          recordValue === undefined
            ? undefined
            : recordDistanceToRules(recordValue, recordUnit).value;
      }

      rulesUnit.value = resolveRecordRulesUnit(recordUnit);
    },
  };
}

/** Что отдаёт {@link useWorldSpeed} */
export interface WorldSpeedApi {
  /** Короткая подпись единицы скорости — единица мира («фт», «м») */
  unitLabel: ComputedRef<string>;
  /** Скорость записи (в её единице) в единице мира */
  toWorldSpeed: (value: number) => number;
}

/**
 * Скорость листа (персонажа, существа) в единице мира: запись в футах, мир
 * может мерить метрами.
 *
 * @param units - единица скоростей записи (`movement.units`); нет — футы
 * @returns подпись единицы и пересчёт скорости
 */
export function useWorldSpeed(
  units: MaybeRefOrGetter<DistanceUnit | undefined>,
): WorldSpeedApi {
  const { recordValue, recordUnitShort } = useWorldDistance();

  return {
    unitLabel: computed(() => recordUnitShort(toValue(units))),
    toWorldSpeed: (value) => recordValue(value, toValue(units)),
  };
}
