/**
 * Прибавки, которые считаются не на листе, а в момент события: «+5 к
 * получаемым временным хитам» — при выдаче хитов, «досягаемость +10 футов» —
 * при проверке расстояния атаки.
 *
 * Такая строка эффекта — обычная прибавка (`add`) с формулой, но числа на
 * листе у неё нет: конвейер статов её пропускает (`isOffSheetChangeKey`), а
 * читает тот, кому она нужна ({@link sumOffSheetChange}).
 *
 * @module system/dnd/offSheetChanges
 */

import type { DistanceUnit } from '@vtt/shared';

import type { DnDSceneEntity } from './dndEntities.js';

import { convertDistance } from '@vtt/shared';

import { ATTACK_REACH_KEY } from './activeEffectTypes.js';
import { resolveRecordReach, RULES_DISTANCE_UNIT } from './attackUtils.js';
import { collectActiveEffects } from './effectPipeline.js';
import { evaluateFormula } from './formulaParser.js';
import { buildResolvedFormulaContext } from './resolvedFormulaContext.js';

/**
 * Сумма прибавок события по ключу со всех действующих эффектов сущности.
 * Формула с ошибкой ничего не прибавляет.
 *
 * @param entity - носитель эффектов
 * @param key - ключ прибавки
 * @returns сумма, целым числом
 */
export function sumOffSheetChange(entity: DnDSceneEntity, key: string): number {
  const changes = collectActiveEffects(entity).flatMap((effect) =>
    effect.changes.filter(
      (change) => change.key === key && change.mode === 'add',
    ),
  );

  if (changes.length === 0) {
    return 0;
  }

  const context = buildResolvedFormulaContext(entity);

  const total = changes.reduce((sum, change) => {
    try {
      return sum + evaluateFormula(change.value, context);
    } catch {
      // Автор ошибся в формуле — прибавки нет
      return sum;
    }
  }, 0);

  return Math.trunc(total);
}

/**
 * Оружие или действие с досягаемостью атакующего: «увеличить досягаемость
 * этой атаки на 10 футов» (строка `attack.reach` его эффектов). Дальнобойной
 * атаке прибавка ничего не меняет — её дистанцию досягаемость не задаёт.
 *
 * @param source - оружие или действие существа
 * @param attacker - кто атакует
 * @returns тот же источник, если прибавки нет, иначе копия
 */
export function withMeleeReachBonus<
  Source extends { reach?: number; distanceUnit?: DistanceUnit },
>(source: Source, attacker: DnDSceneEntity): Source {
  const bonus = sumOffSheetChange(attacker, ATTACK_REACH_KEY);

  if (bonus === 0) {
    return source;
  }

  // Прибавка и досягаемость по умолчанию — в футах правил, а досягаемость
  // записи — в её единице: у записи в метрах футы сначала переводятся в метры
  const unit = source.distanceUnit ?? RULES_DISTANCE_UNIT;

  return {
    ...source,
    reach: Math.max(
      0,
      resolveRecordReach(source)
        + convertDistance(bonus, RULES_DISTANCE_UNIT, unit),
    ),
  };
}
