/**
 * Особое зрение сущности — слепое и истинное: чем существо видит там, где
 * обычных глаз мало (темнота, невидимость, слепота).
 *
 * Источники у сторон разные. Персонажу чувства дают черты и активные эффекты
 * (`collectActorSenses`). У существа они записаны текстом статблока
 * (`system.senses`: «слепое зрение 60 фт., тёмное зрение 120 фт.») — отсюда
 * разбор строки; эффекты добавляются и к нему. Источники одного чувства не
 * складываются — берётся большая дальность.
 *
 * Чувства вибрации здесь нет намеренно: по правилам 2024 оно лишь называет
 * место существа на той же поверхности и зрением не считается — «видит» по
 * нему не выполняется.
 *
 * @module system/dnd/sightSenses
 */

import type { DistanceUnit, GridSettings } from '@vtt/shared';

import type { ResolvedSenseRanges } from './actorSenses.js';
import type { DnDSceneEntity } from './dndEntities.js';

import { collectActorSenses } from './actorSenses.js';
import {
  convertRecordDistance,
  isWithinSceneLimit,
  METER_DISTANCE_UNIT,
  RULES_DISTANCE_UNIT,
  toSceneFeetLimit,
} from './attackUtils.js';
import { resolveActorStats } from './effectPipeline.js';
import { isDndCreature } from './entityGuards.js';

/** Чувство, которое считается зрением */
export type SightSenseType = 'blindsight' | 'truesight';

/** Дальности особого зрения в футах правил; 0 — чувства нет */
export type SightSenseRanges = Readonly<Record<SightSenseType, number>>;

/**
 * Чувство вместе с дальностью в тексте статблока: название по-русски в любом
 * падеже или по-английски, число и слово после него — единица.
 *
 * Между названием и числом бывают «до» и скобка, но не знаки препинания:
 * иначе чувство без числа забрало бы дальность соседнего.
 */
const SENSE_PATTERNS: Record<SightSenseType, RegExp> = {
  blindsight:
    /(?:слеп\p{L}*\s+зрени|слепозрени|blind\s?sight)[^\d.,;\n]*(\d+(?:[.,]\d+)?)\s*(\p{L}*)/giu,
  truesight:
    /(?:истинн\p{L}*\s+зрени|истинозрени|true\s?sight)[^\d.,;\n]*(\d+(?:[.,]\d+)?)\s*(\p{L}*)/giu,
};

/** Единица после числа: пусто — футы, как во всех расстояниях правил */
const SENSE_UNIT_PATTERNS: ReadonlyArray<{
  pattern: RegExp;
  unit: DistanceUnit;
}> = [
  { pattern: /^(?:фт|фут\p{L}*|ft|feet|foot)?$/iu, unit: RULES_DISTANCE_UNIT },
  {
    pattern: /^(?:м|метр\p{L}*|m|met(?:er|re)s?)$/iu,
    unit: METER_DISTANCE_UNIT,
  },
];

/**
 * Дальность из текста в футах. Метры переводятся игровым пересчётом (3 м —
 * 10 фт), как остальные записи листа.
 *
 * @param amount - число из текста, дробь через точку или запятую
 * @param unitText - слово после числа
 * @returns дальность в футах; незнакомая единица — 0
 */
function readRangeFeet(amount: string, unitText: string): number {
  const known = SENSE_UNIT_PATTERNS.find(({ pattern }) =>
    pattern.test(unitText),
  );

  return known
    ? convertRecordDistance(
        Number(amount.replace(',', '.')),
        known.unit,
        RULES_DISTANCE_UNIT,
      )
    : 0;
}

/**
 * Дальность одного чувства в тексте статблока. Названо несколько раз —
 * берётся большая.
 *
 * @param text - строка чувств
 * @param sense - чувство
 * @returns дальность в футах; не названо или без числа — 0
 */
function findSenseRange(text: string, sense: SightSenseType): number {
  return Math.max(
    0,
    ...[...text.matchAll(SENSE_PATTERNS[sense])].map(
      ([, amount = '', unitText = '']) => readRangeFeet(amount, unitText),
    ),
  );
}

/**
 * Слепое и истинное зрение из строки чувств статблока.
 *
 * @param text - `system.senses` существа; строкой её держит `normalizeCreature`
 * @returns дальности в футах
 */
export function parseSightSenses(text: string): SightSenseRanges {
  return {
    blindsight: findSenseRange(text, 'blindsight'),
    truesight: findSenseRange(text, 'truesight'),
  };
}

/**
 * Слепое и истинное зрение персонажа: черты и активные эффекты.
 *
 * @param senses - чувства персонажа
 * @param type - чувство
 * @returns дальность в футах; нет чувства — 0
 */
function findActorSenseRange(
  senses: ReturnType<typeof collectActorSenses>,
  type: SightSenseType,
): number {
  return senses.find((sense) => sense.type === type)?.range ?? 0;
}

/**
 * Дальности особого зрения сущности из всех источников.
 *
 * @param entity - персонаж или существо
 * @param resolvedSenses - дальности чувств от эффектов (`sense.*`)
 * @returns дальности в футах правил
 */
export function resolveSightSenses(
  entity: DnDSceneEntity,
  resolvedSenses: ResolvedSenseRanges,
): SightSenseRanges {
  if (isDndCreature(entity)) {
    const written = parseSightSenses(entity.system.senses);

    return {
      blindsight: Math.max(written.blindsight, resolvedSenses.blindsight),
      truesight: Math.max(written.truesight, resolvedSenses.truesight),
    };
  }

  const senses = collectActorSenses(entity, resolvedSenses);

  return {
    blindsight: findActorSenseRange(senses, 'blindsight'),
    truesight: findActorSenseRange(senses, 'truesight'),
  };
}

/**
 * Дотягивается ли чувство до цели.
 *
 * @param range - дальность чувства в единицах сцены; 0 — чувства нет
 * @param distance - расстояние до цели в единицах сцены
 * @returns `true`, если цель в дальности чувства
 */
export function isWithinSense(range: number, distance: number): boolean {
  return range > 0 && isWithinSceneLimit(distance, range);
}

/**
 * Дотягивается ли до цели слепое зрение существа. Что между ними стоит, ответ
 * не говорит.
 *
 * @param entity - чьё зрение
 * @param distance - расстояние до цели в единицах сцены
 * @param gridSettings - сетка сцены: единица и масштаб
 * @returns `true`, если цель в дальности слепого зрения
 */
export function isWithinBlindsight(
  entity: DnDSceneEntity,
  distance: number,
  gridSettings: Pick<GridSettings, 'units' | 'scale'>,
): boolean {
  const { blindsight } = resolveSightSenses(
    entity,
    resolveActorStats(entity).senses,
  );

  return isWithinSense(toSceneFeetLimit(blindsight, gridSettings), distance);
}
