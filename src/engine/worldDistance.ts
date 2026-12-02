/**
 * Расстояния правил в единицах мира — вне сцены: в листах, карточках,
 * подсказках, автоописаниях и формах.
 *
 * Данные правил D&D (записи, компендиум) всегда в футах. Мир же меряет
 * расстояния одной системой мер, которую выбирает мастер (VTTG 0.9.944):
 * «футы — мили», «метры — километры» либо своей — модуля или мастера (шаги
 * и лиги). В мире не в футах числа пересчитываются при показе и при вводе
 * пересчётом ядра через клетку: клетка — это 5 фт, 1,5 м и, скажем, 2 шага;
 * 30 фт = 9 м = 12 шагов, 1 миля = 1,5 км. Хранится по-прежнему в футах
 * (крупная единица — в милях).
 *
 * Движок стор мира не читает: систему мер ему передают параметром. Без
 * параметра — мир «футы — мили», и числа с подписями не меняются.
 *
 * @module engine/worldDistance
 */

import type { DistanceUnit, WorldMeasure } from '@vtt/shared';

import {
  convertDistanceByCells,
  convertRulesDistanceToWorld,
  convertWorldDistanceToRules,
  isDistanceUnit,
  listWorldMeasureUnitLabels,
  resolveDistanceUnitShort,
  WORLD_MEASURES,
} from '@vtt/shared';

import {
  convertRecordDistance,
  KILOMETER_DISTANCE_UNIT,
  RULES_DISTANCE,
  RULES_DISTANCE_UNIT,
  RULES_LARGE_DISTANCE_UNIT,
} from './attackUtils.js';
import { FEET_SHORT_LABEL } from './consts.js';

/**
 * Система мер в объёме, нужном пересчёту и подписям: пара единиц, клетка,
 * размер крупной единицы и подписи своих единиц
 */
export type WorldDistanceMeasure = Pick<
  WorldMeasure,
  'small' | 'large' | 'cell' | 'largeSize' | 'unitLabels'
>;

/** Система мер правил D&D — «футы — мили»: пересчёта нет */
export const RULES_WORLD_MEASURE: Readonly<WorldDistanceMeasure> =
  WORLD_MEASURES.imperial;

/**
 * Слово «фт» ({@link FEET_SHORT_LABEL}) в готовой подписи (поля, списка):
 * отдельным словом, после пробела, запятой или скобки. Точка сокращения перед
 * запятой, скобкой или концом подписи уходит вместе со словом: «(фт.)» —
 * «(м)».
 */
const FEET_WORD_PATTERN = new RegExp(
  String.raw`(^|[\s,(])${FEET_SHORT_LABEL}(?:\.(?=$|[,)]))?(?=$|[\s,.)])`,
  'g',
);

/** Крупные единицы: мили и километры */
const LARGE_DISTANCE_UNITS: ReadonlySet<DistanceUnit> = new Set([
  RULES_LARGE_DISTANCE_UNIT,
  KILOMETER_DISTANCE_UNIT,
]);

/** До скольких знаков после запятой округляются числа в единицах мира */
const WORLD_DISTANCE_ROUNDING_FACTOR = 100;

/**
 * До скольких знаков хранится число записи в милях: километры переводятся в
 * мили дробью (1 км — 0,6667 мили), и сотых не хватает, чтобы вернуть 1 км
 */
const RECORD_MILES_ROUNDING_FACTOR = 10_000;

/** Расстояние записи в единице мира: число и единица */
export interface WorldRecordDistance {
  /** Число в единице мира */
  value: number;
  /** Единица мира: мелкая либо крупная */
  unit: DistanceUnit;
}

/** Расстояние записи в единице правил: футы либо мили */
export interface RulesRecordDistance {
  /** Число в единице правил */
  value: number;
  /** Футы либо (для крупных расстояний) мили */
  unit: DistanceUnit;
}

/**
 * Округляет до сотых: пересчёт идёт в дробях, и 0,3 × 5 / 1,5 не должно
 * превращаться в 1,0000000000000002.
 *
 * @param value - число
 * @returns число до сотых
 */
export function roundWorldDistance(value: number): number {
  return (
    Math.round(value * WORLD_DISTANCE_ROUNDING_FACTOR)
    / WORLD_DISTANCE_ROUNDING_FACTOR
  );
}

/**
 * Меряет ли мир в футах — тогда числа правил показываются как есть.
 *
 * @param measure - система мер мира; нет — «футы — мили»
 * @returns `true` для мира в футах
 */
export function isRulesFeetWorld(measure?: WorldDistanceMeasure): boolean {
  return !measure || measure.small === RULES_DISTANCE_UNIT;
}

/**
 * Футы правил в мелкой единице мира: 30 фт в метрическом мире — 9 м.
 *
 * @param feet - расстояние, футы правил
 * @param measure - система мер мира; нет — футы
 * @returns расстояние в мелкой единице мира, до сотых
 */
export function rulesFeetToWorld(
  feet: number,
  measure?: WorldDistanceMeasure,
): number {
  if (!measure || isRulesFeetWorld(measure) || !Number.isFinite(feet)) {
    return feet;
  }

  return roundWorldDistance(
    convertRulesDistanceToWorld(feet, RULES_DISTANCE, measure),
  );
}

/**
 * Обратный пересчёт: число, введённое в мелкой единице мира, — в футы
 * правил (9 м — 30 фт).
 *
 * @param value - расстояние в мелкой единице мира
 * @param measure - система мер мира; нет — футы
 * @returns расстояние в футах правил, до сотых
 */
export function worldToRulesFeet(
  value: number,
  measure?: WorldDistanceMeasure,
): number {
  if (!measure || isRulesFeetWorld(measure) || !Number.isFinite(value)) {
    return value;
  }

  return roundWorldDistance(
    convertWorldDistanceToRules(value, RULES_DISTANCE, measure),
  );
}

/**
 * Короткая подпись единицы мира рядом с числом: своя единица системы мер
 * (шаги, лиги) подписывается так, как её назвали модуль или мастер,
 * встроенная — как всегда («фт», «м»).
 *
 * @param unit - единица мира
 * @param measure - система мер мира; нет — только встроенные подписи
 * @returns подпись единицы; незнакомая единица — её ключ
 */
export function resolveWorldUnitShort(
  unit: DistanceUnit,
  measure?: WorldDistanceMeasure,
): string {
  return resolveDistanceUnitShort(
    unit,
    measure ? listWorldMeasureUnitLabels(measure) : [],
  );
}

/**
 * Подпись единицы мира рядом с числом. В мире футов остаётся подпись,
 * которую место писало всегда («фт.» или «фт»), чтобы тексты не менялись.
 *
 * @param measure - система мер мира; нет — футы
 * @param feetLabel - подпись футов в этом месте
 * @returns подпись единицы
 */
export function worldDistanceUnitLabel(
  measure: WorldDistanceMeasure | undefined,
  feetLabel: string = FEET_SHORT_LABEL,
): string {
  return !measure || isRulesFeetWorld(measure)
    ? feetLabel
    : resolveWorldUnitShort(measure.small, measure);
}

/**
 * Футы правил подписью в единице мира: «30 фт» либо «9 м».
 *
 * @param feet - расстояние, футы правил
 * @param measure - система мер мира; нет — футы
 * @param feetLabel - подпись футов в этом месте
 * @returns число с подписью единицы
 */
export function formatRulesFeetInWorld(
  feet: number,
  measure?: WorldDistanceMeasure,
  feetLabel?: string,
): string {
  return `${rulesFeetToWorld(feet, measure)} ${worldDistanceUnitLabel(measure, feetLabel)}`;
}

/**
 * Крупная ли единица: мили или километры.
 *
 * @param unit - единица
 * @returns `true` для миль и километров
 */
export function isLargeDistanceUnit(unit: DistanceUnit): boolean {
  return LARGE_DISTANCE_UNITS.has(unit);
}

/**
 * Единица правил, в которой хранится запись с единицей `unit`: мелкие
 * единицы (футы, метры) — футы, крупные (мили, километры) — мили.
 * Незнакомую единицу не пересчитать — она остаётся как есть.
 *
 * @param unit - единица записи; нет — футы
 * @returns единица правил записи
 */
export function resolveRecordRulesUnit(
  unit: DistanceUnit = RULES_DISTANCE_UNIT,
): DistanceUnit {
  if (!isDistanceUnit(unit)) {
    return unit;
  }

  return isLargeDistanceUnit(unit)
    ? RULES_LARGE_DISTANCE_UNIT
    : RULES_DISTANCE_UNIT;
}

/**
 * Расстояние записи (оружия, заклинания, скорости) в единице правил — тем
 * пересчётом, каким движок читает запись: футы как есть, метры старой записи
 * — игровым пересчётом ядра (9 м — 30 фт, 1,5 м — 5 фт), как их показывает
 * система мер мира, крупные единицы — в мили. Нужен формам: старая запись в
 * метрах при открытии приводится к футам.
 *
 * @param value - число записи
 * @param unit - единица записи; нет — футы
 * @returns число и единица правил
 */
export function recordDistanceToRules(
  value: number,
  unit: DistanceUnit = RULES_DISTANCE_UNIT,
): RulesRecordDistance {
  const rulesUnit = resolveRecordRulesUnit(unit);

  // Незнакомую единицу (не футы, метры, мили, километры) не пересчитать —
  // запись остаётся как есть
  if (!isDistanceUnit(unit)) {
    return { value, unit: rulesUnit };
  }

  if (rulesUnit === RULES_LARGE_DISTANCE_UNIT) {
    return { value: largeDistanceToRulesMiles(value, unit), unit: rulesUnit };
  }

  return {
    value:
      unit === RULES_DISTANCE_UNIT
        ? value
        : roundWorldDistance(convertRecordDistance(value, unit, rulesUnit)),
    unit: rulesUnit,
  };
}

/**
 * Расстояние записи в единице мира: мелкое — в мелкой единице мира,
 * крупное (мили) — в крупной.
 *
 * @param value - число записи
 * @param unit - единица записи; нет — футы
 * @param measure - система мер мира; нет — футы
 * @returns число и единица мира
 */
export function recordDistanceToWorld(
  value: number,
  unit: DistanceUnit = RULES_DISTANCE_UNIT,
  measure: WorldDistanceMeasure = RULES_WORLD_MEASURE,
): WorldRecordDistance {
  if (!isDistanceUnit(unit)) {
    return { value, unit };
  }

  const rules = recordDistanceToRules(value, unit);
  const worldUnit = resolveWorldRecordUnit(unit, measure);

  if (rules.unit === RULES_LARGE_DISTANCE_UNIT) {
    return {
      value: roundWorldDistance(
        rulesMilesToWorld(rules.value, worldUnit, measure),
      ),
      unit: worldUnit,
    };
  }

  return { value: rulesFeetToWorld(rules.value, measure), unit: worldUnit };
}

/**
 * Обратный пересчёт для форм: число, введённое в единице мира, — в единицу
 * правил записи (футы либо мили).
 *
 * @param value - число в единице мира
 * @param rulesUnit - единица правил записи: футы либо мили
 * @param measure - система мер мира; нет — футы
 * @returns число в единице правил
 */
export function worldDistanceToRecord(
  value: number,
  rulesUnit: DistanceUnit,
  measure: WorldDistanceMeasure = RULES_WORLD_MEASURE,
): number {
  if (rulesUnit === RULES_LARGE_DISTANCE_UNIT) {
    return largeDistanceToRulesMiles(
      value,
      measure.large ?? measure.small,
      measure,
    );
  }

  return worldToRulesFeet(value, measure);
}

/**
 * Мили правил в единице мира пересчётом ядра через клетку, без округления:
 * 1 миля — 1,5 км, а в мире «2 шага на клетку, лига — 3000 шагов» — 2000
 * шагов, или 2/3 лиги. Единицу, которой система мер не знает, не пересчитать
 * — число остаётся как есть.
 *
 * @param miles - расстояние, мили правил
 * @param worldUnit - единица мира: крупная либо (у меры без крупной) мелкая
 * @param measure - система мер мира; нет — только встроенные единицы
 * @returns расстояние в единице мира
 */
function rulesMilesToWorld(
  miles: number,
  worldUnit: DistanceUnit,
  measure?: WorldDistanceMeasure,
): number {
  if (worldUnit === RULES_LARGE_DISTANCE_UNIT) {
    return miles;
  }

  return (
    convertDistanceByCells(miles, RULES_LARGE_DISTANCE_UNIT, worldUnit, {
      toMeasure: measure,
    }) ?? miles
  );
}

/**
 * Число в единице мира — в мили правил пересчётом ядра через клетку, без
 * округления до сотых: 1 км — 0,6667 мили, и показ обратно даёт ровно 1 км,
 * а не 1,01. Мили остаются как есть; единица, которой система мер не знает,
 * — тоже.
 *
 * @param value - число в единице мира
 * @param unit - единица мира: мили, километры либо своя единица системы мер
 * @param measure - система мер мира; нет — только встроенные единицы
 * @returns число в милях правил, до десятитысячных
 */
function largeDistanceToRulesMiles(
  value: number,
  unit: DistanceUnit,
  measure?: WorldDistanceMeasure,
): number {
  if (!Number.isFinite(value) || unit === RULES_LARGE_DISTANCE_UNIT) {
    return value;
  }

  const worldUnitsPerMile = rulesMilesToWorld(1, unit, measure);

  return (
    Math.round((value / worldUnitsPerMile) * RECORD_MILES_ROUNDING_FACTOR)
    / RECORD_MILES_ROUNDING_FACTOR
  );
}

/** Вариант единицы в поле записи: единица правил и её единица мира */
export interface WorldRecordUnitOption {
  /** Единица правил записи: футы либо мили */
  rulesUnit: DistanceUnit;
  /** Та же единица в системе мер мира */
  worldUnit: DistanceUnit;
}

/**
 * Единицы, которые можно выбрать в поле записи: мелкая единица мира (запись
 * в футах) и, если у системы мер она есть, крупная (запись в милях).
 * Единиц другой системы мер в списке нет.
 *
 * @param measure - система мер мира; нет — футы — мили
 * @returns варианты: один, если у системы мер одна единица
 */
export function listWorldRecordUnitOptions(
  measure: WorldDistanceMeasure = RULES_WORLD_MEASURE,
): WorldRecordUnitOption[] {
  const smallOption: WorldRecordUnitOption = {
    rulesUnit: RULES_DISTANCE_UNIT,
    worldUnit: measure.small,
  };

  return measure.large === undefined
    ? [smallOption]
    : [
        smallOption,
        { rulesUnit: RULES_LARGE_DISTANCE_UNIT, worldUnit: measure.large },
      ];
}

/**
 * Числа записи после смены единицы в форме: показанное число остаётся тем же
 * (ввели 1 и выбрали мили — остаётся 1 миля), а хранимое пересчитывается в
 * новую единицу правил.
 *
 * @param values - числа записи в прежней единице правил
 * @param fromUnit - прежняя единица правил
 * @param toUnit - новая единица правил
 * @param measure - система мер мира; нет — футы — мили
 * @returns числа в новой единице правил
 */
export function switchRecordDistanceUnit(
  values: readonly number[],
  fromUnit: DistanceUnit,
  toUnit: DistanceUnit,
  measure: WorldDistanceMeasure = RULES_WORLD_MEASURE,
): number[] {
  if (fromUnit === toUnit) {
    return [...values];
  }

  return values.map((value) =>
    worldDistanceToRecord(
      recordDistanceToWorld(value, fromUnit, measure).value,
      toUnit,
      measure,
    ),
  );
}

/**
 * Единица мира, в которой показывается запись с единицей `unit`: мелкая
 * (футы, метры) — мелкая единица мира, крупная (мили, километры) — крупная.
 * Незнакомая единица остаётся как есть. Число не пересчитывается — нужна
 * только подпись.
 *
 * @param unit - единица записи; нет — футы
 * @param measure - система мер мира; нет — футы
 * @returns единица мира
 */
export function resolveWorldRecordUnit(
  unit: DistanceUnit = RULES_DISTANCE_UNIT,
  measure: WorldDistanceMeasure = RULES_WORLD_MEASURE,
): DistanceUnit {
  if (!isDistanceUnit(unit)) {
    return unit;
  }

  return resolveRecordRulesUnit(unit) === RULES_LARGE_DISTANCE_UNIT
    ? (measure.large ?? measure.small)
    : measure.small;
}

/**
 * Расстояние записи подписью в единице мира: «30 фт», «9 м», «1,5 км».
 *
 * @param value - число записи
 * @param unit - единица записи; нет — футы
 * @param measure - система мер мира; нет — футы
 * @returns число с короткой подписью единицы
 */
export function formatRecordDistanceInWorld(
  value: number,
  unit: DistanceUnit | undefined,
  measure?: WorldDistanceMeasure,
): string {
  const world = recordDistanceToWorld(value, unit, measure);

  return `${world.value} ${resolveWorldUnitShort(world.unit, measure)}`;
}

/**
 * Готовая подпись с футами («Досягаемость, фт», «Радиус, фт») — с единицей
 * мира: в метрическом мире «фт» заменяется на «м», в мире шагов — на «ш.». В
 * мире футов подпись не меняется.
 *
 * @param label - подпись с «фт» отдельным словом
 * @param measure - система мер мира; нет — футы
 * @returns подпись с единицей мира
 */
export function localizeFeetLabel(
  label: string,
  measure?: WorldDistanceMeasure,
): string {
  if (!measure || isRulesFeetWorld(measure)) {
    return label;
  }

  const unit = worldDistanceUnitLabel(measure);

  return label.replace(
    FEET_WORD_PATTERN,
    (_match, before: string) => `${before}${unit}`,
  );
}
