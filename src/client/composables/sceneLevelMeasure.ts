/**
 * 3D-мера текущей сцены для проверок дальности и досягаемости на клиенте.
 *
 * Правило — в движке (`sceneLevels.ts`): этажи, высота полёта, рост по
 * размеру, перекрытие без проёма и стены на высоте своего отрезка (удар и
 * заклинание по цели идут тем же 3D-лучом, что и взгляд, но туман их не
 * останавливает; с включённым укрытием — по линиям углов, и преграда — ещё и
 * стекло). Здесь только подстановка сцены, масштаба фишки и сущности мира.
 * Модель вертикали и луч строятся один раз на меру: в цикле по фишкам сцены их
 * не пересобирать.
 */

import type { Scene, Token } from '@vtt/shared';
import type {
  LevelDistance,
  ReachMeasureOptions,
} from '@vtt/shared/system/dnd.js';

import { resolveTokenScale } from '@/core/entityUtils';
import { useWorldStore } from '@/stores/worldStore';
import { createReachMeasure, toLevelSubject } from '@vtt/shared/system/dnd.js';

import { useWorldEntities } from './useWorldEntities';

/** Мера удара: от фишки атакующего до фишки цели на одной сцене */
export type SceneLevelMeasure = (
  attackerToken: Token,
  targetToken: Token,
) => LevelDistance;

/**
 * Мера расстояния между фишками сцены в 3D с признаком преграды: перекрытия
 * или стены.
 *
 * @param scene - сцена фишек
 * @param options - чего требует удар от цели
 * @returns мера
 */
export function createSceneLevelMeasure(
  scene: Scene,
  options?: ReachMeasureOptions,
): SceneLevelMeasure {
  const { currentWorld } = useWorldStore();
  const { findCurrentDndEntity } = useWorldEntities();
  const measureReach = createReachMeasure(scene, options);

  /**
   * Фишка как участник меры: масштаб и рост её сущности.
   *
   * @param token - фишка
   * @returns участник
   */
  const toSubject = (token: Token) =>
    toLevelSubject(
      token,
      scene.gridSettings,
      findCurrentDndEntity(token.actorId),
      resolveTokenScale(currentWorld, token),
    );

  return (attackerToken, targetToken) =>
    measureReach(
      toSubject(attackerToken),
      toSubject(targetToken),
      findCurrentDndEntity(attackerToken.actorId),
    );
}
