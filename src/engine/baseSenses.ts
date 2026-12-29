/**
 * Чувства существа до эффектов: слепое и истинное зрение, чувство вибрации,
 * телепатия. От них конвейер эффектов считает итог (`ResolvedActorStats.senses`)
 * — один на всех, кто спрашивает: правило «видит», лист, окно настроек.
 *
 * Источников два:
 *
 * 1. **Своё значение** (`system.senseRanges`) — вписывают во вкладке «Зрение»
 *    настроек персонажа и существа. У существа, которому его ещё не вписывали,
 *    оно читается из строки чувств статблока (`system.senses`: «слепое зрение
 *    60 фт., тёмное зрение 120 фт.») — так чувства приходят с сайта. Вписали —
 *    строка больше не читается;
 * 2. **Черты** персонажа — `featData.modifiers.senses` и `telepathyRange`.
 *
 * Источники не складываются — берётся большая дальность. Тёмное зрение здесь ни
 * при чём: его база — настройка зрения фишки, её читает и сцена приложения.
 *
 * Черты считаются на лету, а не переписывают своё значение: снятая черта уносит
 * своё чувство сама, и вписанное руками не теряется.
 *
 * @module system/dnd/baseSenses
 */

import type { DistanceUnit } from '@vtt/shared';

import type { DnDSceneEntity, Feature } from './dndEntities.js';
import type { FeatData, FeatSenseKind } from './featTypes.js';

import { z } from 'zod';

import {
  convertRecordDistance,
  METER_DISTANCE_UNIT,
  RULES_DISTANCE_UNIT,
} from './attackUtils.js';
import { isDndCreature } from './entityGuards.js';

/** Дальности чувств без пропусков, футы правил; 0 — чувства нет */
export type SenseRanges = Readonly<Record<FeatSenseKind, number>>;

/** Чувства, у которых есть своё значение, — в порядке показа */
export const OWN_SENSE_KINDS: readonly FeatSenseKind[] = [
  'blindsight',
  'truesight',
  'tremorsense',
];

/** Особых чувств нет */
export const NO_SENSES: SenseRanges = {
  blindsight: 0,
  truesight: 0,
  tremorsense: 0,
};

/** Чувство, которое дала особенность листа */
export interface FeatureSense {
  /** Название особенности */
  featureName: string;
  type: FeatSenseKind;
  /** Дальность, футы */
  range: number;
}

/**
 * Чувство вместе с дальностью в тексте статблока: название по-русски в любом
 * падеже или по-английски, число и слово после него — единица.
 *
 * Между названием и числом бывают «до» и скобка, но не знаки препинания:
 * иначе чувство без числа забрало бы дальность соседнего.
 */
const SENSE_PATTERNS: Record<FeatSenseKind, RegExp> = {
  blindsight:
    /(?:слеп\p{L}*\s+зрени|слепозрени|blind\s?sight)[^\d.,;\n]*(\d+(?:[.,]\d+)?)\s*(\p{L}*)/giu,
  truesight:
    /(?:истинн\p{L}*\s+зрени|истинозрени|true\s?sight)[^\d.,;\n]*(\d+(?:[.,]\d+)?)\s*(\p{L}*)/giu,
  tremorsense:
    /(?:чувств\p{L}*\s+вибраци|tremor\s?sense)[^\d.,;\n]*(\d+(?:[.,]\d+)?)\s*(\p{L}*)/giu,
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
function findSenseRange(text: string, sense: FeatSenseKind): number {
  return Math.max(
    0,
    ...[...text.matchAll(SENSE_PATTERNS[sense])].map(
      ([, amount = '', unitText = '']) => readRangeFeet(amount, unitText),
    ),
  );
}

/**
 * Чувства из строки статблока.
 *
 * @param text - `system.senses` существа
 * @returns дальности в футах
 */
export function parseSenseText(text: string): SenseRanges {
  return {
    blindsight: findSenseRange(text, 'blindsight'),
    truesight: findSenseRange(text, 'truesight'),
    tremorsense: findSenseRange(text, 'tremorsense'),
  };
}

/**
 * Дальность из записи мира. Негодное число — чувства нет: одно испорченное поле
 * не должно отнимать остальные.
 */
const SenseRangeSchema = z.number().finite().nonnegative().catch(0);

/** Вписанные дальности (`system.senseRanges`) — без пропусков */
const SenseRangesSchema = z.object({
  blindsight: SenseRangeSchema,
  truesight: SenseRangeSchema,
  tremorsense: SenseRangeSchema,
});

/**
 * Своё значение чувств — без черт и эффектов: вписанное в настройках, а у
 * существа, которому его не вписывали, — из строки статблока.
 *
 * @param entity - персонаж или существо
 * @returns дальности в футах
 */
export function readOwnSenses(entity: DnDSceneEntity): SenseRanges {
  const { senseRanges } = entity.system;
  const entered = senseRanges && SenseRangesSchema.safeParse(senseRanges);

  if (entered?.success) {
    return entered.data;
  }

  return isDndCreature(entity)
    ? parseSenseText(entity.system.senses)
    : NO_SENSES;
}

/**
 * «Дары»-блоб особенности листа.
 *
 * Базовый `Feature` о `featData` не знает — блоб добавляет система, — поэтому
 * особенность читается через тип с одним необязательным полем: он совместим с
 * любой особенностью и не требует приведения.
 */
interface FeatureWithGrants extends Feature {
  featData?: FeatData;
}

/**
 * Особенности листа вместе с их дарами; у существа особенностей нет.
 *
 * @param entity - персонаж или существо
 * @returns названия и дары
 */
export function listFeatureGrants(
  entity: DnDSceneEntity,
): Array<{ name: string; featData: FeatData }> {
  if (isDndCreature(entity)) {
    return [];
  }

  const features: FeatureWithGrants[] = entity.features ?? [];

  return features.flatMap(({ name, featData }) =>
    featData ? [{ name, featData }] : [],
  );
}

/**
 * Чувства, которые дают особенности листа.
 *
 * @param entity - персонаж или существо
 * @returns чувства с дальностью больше нуля
 */
export function listFeatureSenses(entity: DnDSceneEntity): FeatureSense[] {
  return listFeatureGrants(entity).flatMap(({ name, featData }) =>
    (featData.modifiers?.senses ?? [])
      .filter(({ range }) => range > 0)
      .map(({ type, range }) => ({ featureName: name, type, range })),
  );
}

/**
 * Чувства до эффектов: большее из своего значения и черт.
 *
 * @param entity - персонаж или существо
 * @returns дальности в футах, у телепатии — наибольшая из черт
 */
export function resolveBaseSenses(
  entity: DnDSceneEntity,
): SenseRanges & { telepathy: number } {
  const own = readOwnSenses(entity);
  const granted = listFeatureSenses(entity);

  const widest = (kind: FeatSenseKind): number =>
    Math.max(
      own[kind],
      ...granted.filter(({ type }) => type === kind).map(({ range }) => range),
    );

  return {
    blindsight: widest('blindsight'),
    truesight: widest('truesight'),
    tremorsense: widest('tremorsense'),
    telepathy: Math.max(
      0,
      ...listFeatureGrants(entity).map(
        ({ featData }) => featData.modifiers?.telepathyRange ?? 0,
      ),
    ),
  };
}
