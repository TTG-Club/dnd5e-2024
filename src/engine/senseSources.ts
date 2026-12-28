/**
 * Откуда у сущности её зрение: своё значение, особенности листа и эффекты — для
 * вкладки «Зрение» настроек. Поля вкладки правят только своё значение, поэтому
 * рядом с ним нужен итог: без него вписанные 10 футов при действующих 60
 * выглядели бы поломкой.
 *
 * @module system/dnd/senseSources
 */

import type { TokenSettings } from '@vtt/shared';

import type { ActiveEffect } from './activeEffectTypes.js';
import type { SenseRanges } from './baseSenses.js';
import type { DnDSceneEntity } from './dndEntities.js';
import type { VisionSenseKind } from './entitySenses.js';
import type { WorldDistanceMeasure } from './worldDistance.js';

import { describeChangeValue } from './activeEffectDescribe.js';
import {
  listFeatureGrants,
  listFeatureSenses,
  readOwnSenses,
} from './baseSenses.js';
import { listSheetChanges, resolveActorStats } from './effectPipeline.js';
import { isDndCreature } from './entityGuards.js';
import { resolveTokenDarkvision } from './visionUtils.js';
import { formatRulesFeetInWorld } from './worldDistance.js';

/** Одно слагаемое итога: что и сколько дало */
export interface SenseSource {
  /** Название особенности или эффекта */
  name: string;
  /** Что оно делает: «10 фт», «+60 фт», «повысить до 60 фт» */
  value: string;
}

/** Из чего сложилась дальность */
export interface SenseSummary {
  /** Своё значение, футы */
  own: number;
  /**
   * Особенность, вписавшая своё значение: тёмное зрение вид, класс и черта
   * записывают прямо в настройку фишки
   */
  ownOrigin?: string;
  /** Итог на листе, футы */
  total: number;
  /** Что его меняет сверх своего значения */
  sources: SenseSource[];
}

/** Ещё не сохранённые поля вкладки «Зрение» */
export interface VisionDraft {
  vision: NonNullable<TokenSettings['vision']>;
  senseRanges: SenseRanges;
}

/** Подписи строки итога */
const SENSE_SUMMARY_LABELS = {
  total: 'Итого',
  own: 'своё',
  separator: ', ',
} as const;

/**
 * Сущность с полями вкладки «Зрение» — чтобы итог менялся вместе с полем, до
 * сохранения.
 *
 * @param entity - персонаж или существо мира
 * @param draft - поля вкладки
 * @returns копия сущности с этими полями
 */
export function withVisionDraft(
  entity: DnDSceneEntity,
  draft: VisionDraft,
): DnDSceneEntity {
  const token = { ...entity.token, vision: { ...draft.vision } };
  const senseRanges = { ...draft.senseRanges };

  // Ветки одинаковы, но `system` у персонажа и существа разный: сузить тип,
  // не приводя его, можно только так
  return isDndCreature(entity)
    ? { ...entity, token, system: { ...entity.system, senseRanges } }
    : { ...entity, token, system: { ...entity.system, senseRanges } };
}

/**
 * Своё значение чувства и особенность, которая его вписала.
 *
 * Особенность с другой дальностью не называется: число фишки с тех пор
 * поправили, и к нему она отношения уже не имеет.
 *
 * @param entity - персонаж или существо
 * @param kind - чувство
 * @returns дальность в футах и название особенности
 */
function readOwnValue(
  entity: DnDSceneEntity,
  kind: VisionSenseKind,
): Pick<SenseSummary, 'own' | 'ownOrigin'> {
  if (kind !== 'darkvision') {
    return { own: readOwnSenses(entity)[kind] };
  }

  const own = resolveTokenDarkvision(entity.token);

  const origin = listFeatureGrants(entity).find(
    ({ featData }) => own > 0 && featData.darkvision === own,
  );

  return { own, ownOrigin: origin?.name };
}

/**
 * Из чего сложилась дальность чувства.
 *
 * @param entity - персонаж или существо
 * @param kind - чувство
 * @param options - что известно сверх листа
 * @param options.ambientEffects - эффекты от аур на карте
 * @param options.measure - система мер мира; нет — футы
 * @returns своё значение, итог и источники
 */
export function explainSense(
  entity: DnDSceneEntity,
  kind: VisionSenseKind,
  options: {
    ambientEffects?: readonly ActiveEffect[];
    measure?: WorldDistanceMeasure;
  } = {},
): SenseSummary {
  const { ambientEffects = [], measure } = options;

  const features = listFeatureSenses(entity)
    .filter(({ type }) => type === kind)
    .map(({ featureName, range }) => ({
      name: featureName,
      value: formatRulesFeetInWorld(range, measure),
    }));

  const effects = listSheetChanges(entity, `sense.${kind}`, ambientEffects).map(
    ({ effectName, change }) => ({
      name: effectName,
      value: describeChangeValue(change, measure),
    }),
  );

  return {
    ...readOwnValue(entity, kind),
    total: resolveActorStats(entity, ambientEffects).senses[kind],
    sources: [...features, ...effects],
  };
}

/**
 * Слагаемое итога словами: «Сражение вслепую» — 10 фт.
 *
 * @param source - название и значение
 * @returns строка для итога
 */
function describeSource(source: SenseSource): string {
  return `«${source.name}» — ${source.value}`;
}

/**
 * Итог словами: «Итого 60 фт: своё 10 фт, «Сражение вслепую» — 10 фт, «Облик
 * летучей мыши» — повысить до 60 фт».
 *
 * @param summary - из чего сложилась дальность
 * @param measure - система мер мира; нет — футы
 * @returns строка; `undefined` — действует ровно своё значение, пояснять нечего
 */
export function formatSenseSummary(
  summary: SenseSummary,
  measure?: WorldDistanceMeasure,
): string | undefined {
  const { own, ownOrigin, total, sources } = summary;

  if (sources.length === 0 && !ownOrigin) {
    return undefined;
  }

  const ownValue = formatRulesFeetInWorld(own, measure);

  const ownPart = ownOrigin
    ? describeSource({ name: ownOrigin, value: ownValue })
    : `${SENSE_SUMMARY_LABELS.own} ${ownValue}`;

  const parts = [...(own > 0 ? [ownPart] : []), ...sources.map(describeSource)];

  return `${SENSE_SUMMARY_LABELS.total} ${formatRulesFeetInWorld(total, measure)}: ${parts.join(SENSE_SUMMARY_LABELS.separator)}`;
}
