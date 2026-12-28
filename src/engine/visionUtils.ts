/**
 * Утилиты представления настроек зрения токена D&D 5e.
 *
 * Дальность зрения хранится в футах, при этом `0` — не «слепой токен»,
 * а признак безграничного зрения (см. `TokenSettings.vision.range`).
 * Из-за этого значение нельзя подставлять в шаблон напрямую и нельзя
 * восстанавливать через `||` — обе ошибки уже приводили к тому, что
 * сохранённый ноль подменялся значением по умолчанию.
 */

import type { TokenSettings } from '@vtt/shared';

import type { EffectFlagKey } from './activeEffectTypes.js';
import type { WorldDistanceMeasure } from './worldDistance.js';

import { RULES_FEET_PER_CELL } from './attackUtils.js';
import { FEET_UNIT_LABEL } from './consts.js';
import { formatRulesFeetInWorld } from './worldDistance.js';

/** Значение дальности, означающее зрение без ограничений. */
const VISION_RANGE_UNLIMITED = 0;

/**
 * Дальность обычного зрения фишки по умолчанию, футы правил: так читается
 * фишка без записанной дальности
 */
export const TOKEN_VISION_RANGE_DEFAULT_FEET = 60;

/** Наименьшая дальность обычного зрения в окне настроек, футы правил */
export const TOKEN_VISION_RANGE_MIN_FEET = 0;

/** Шаг поля дальности обычного зрения в окне настроек: клетка правил, футы */
export const TOKEN_VISION_RANGE_STEP_FEET = RULES_FEET_PER_CELL;

/** Тёмное зрение фишки по умолчанию, футы правил; 0 — тёмного зрения нет */
export const TOKEN_DARKVISION_DEFAULT_FEET = 0;

/** Наименьшая дальность тёмного зрения в окне настроек, футы правил */
export const TOKEN_DARKVISION_MIN_FEET = 0;

/** Шаг поля тёмного зрения в окне настроек: клетка правил, футы */
export const TOKEN_DARKVISION_STEP_FEET = RULES_FEET_PER_CELL;

/** Флаг «ослеплён» (состояние «Ослеплённый»): глаза носителя не видят */
export const VISION_BLINDED_FLAG: EffectFlagKey = 'vision.blinded';

/** Флаг «невидим» (состояние «Невидимый»): носителя видят не все */
export const VISION_INVISIBLE_FLAG: EffectFlagKey = 'vision.invisible';

/** Подпись для зрения без ограничения по дальности. */
const VISION_RANGE_UNLIMITED_LABEL = 'без ограничений';

/**
 * Форматирует дальность зрения для отображения в интерфейсе.
 * @param range - дальность в футах; `0` трактуется как безграничное зрение
 * @param measure - система мер мира: дальность в её единице; нет — футы
 * @returns строка вида `60 фт.` (`18 м`) либо `без ограничений`
 */
export function formatVisionRange(
  range: number,
  measure?: WorldDistanceMeasure,
): string {
  return range > VISION_RANGE_UNLIMITED
    ? formatRulesFeetInWorld(range, measure, FEET_UNIT_LABEL)
    : VISION_RANGE_UNLIMITED_LABEL;
}

/**
 * Включено ли зрение токена. Нет блока `vision` — это не слепота, а обычное
 * зрение с умолчаниями: так читает сцена приложения (`resolveEntityVision`
 * хоста). Лист, окна настроек и пайплайн обязаны читать так же, иначе шапка
 * теряла обычное зрение, а сохранение настроек ослепляло видящую фишку.
 *
 * @param token - настройки токена сущности
 * @returns `true`, если зрение включено
 */
export function isTokenVisionEnabled(
  token: TokenSettings | undefined,
): boolean {
  return token?.vision?.enabled ?? true;
}

/**
 * Тёмное зрение, настроенное на токене: база, поверх которой эффекты, предметы
 * и умения считают итог. При выключенном зрении тёмного зрения нет.
 *
 * @param token - настройки токена сущности
 * @returns дальность в футах; `0` — нет
 */
export function resolveTokenDarkvision(
  token: TokenSettings | undefined,
): number {
  return isTokenVisionEnabled(token) ? (token?.vision?.darkvision ?? 0) : 0;
}
