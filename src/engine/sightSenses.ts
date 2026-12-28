/**
 * Дотягивается ли чувство до цели — для правил «видит» (`sceneSight.ts`) и
 * «достаёт ли удар» (`sceneCover.ts`). Сами дальности считает конвейер эффектов
 * (`ResolvedActorStats.senses`), их основу — `baseSenses.ts`.
 *
 * Чувства вибрации в этих правилах нет намеренно: по правилам 2024 оно лишь
 * называет место существа на той же поверхности и зрением не считается —
 * «видит» по нему не выполняется.
 *
 * @module system/dnd/sightSenses
 */

import type { GridSettings } from '@vtt/shared';

import type { DnDSceneEntity } from './dndEntities.js';

import { isWithinSceneLimit, toSceneFeetLimit } from './attackUtils.js';
import { resolveActorStats } from './effectPipeline.js';
import { VISION_BLINDED_FLAG } from './visionUtils.js';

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
 * Дотягивается ли до цели истинное зрение существа. Это взгляд: ослеплённому
 * оно не помогает. Что между ними стоит, ответ не говорит.
 *
 * @param entity - чьё зрение
 * @param distance - расстояние до цели в единицах сцены
 * @param gridSettings - сетка сцены: единица и масштаб
 * @returns `true`, если цель в дальности истинного зрения
 */
export function isWithinTruesight(
  entity: DnDSceneEntity,
  distance: number,
  gridSettings: Pick<GridSettings, 'units' | 'scale'>,
): boolean {
  const { senses, activeFlags } = resolveActorStats(entity);

  return (
    !activeFlags.has(VISION_BLINDED_FLAG)
    && isWithinSense(toSceneFeetLimit(senses.truesight, gridSettings), distance)
  );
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
  const { blindsight } = resolveActorStats(entity).senses;

  return isWithinSense(toSceneFeetLimit(blindsight, gridSettings), distance);
}
