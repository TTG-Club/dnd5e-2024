/**
 * Видна ли чужая фишка на карте — ответ системы на вопрос ядра
 * (`VttSystem.canEntitySee`, VTTG 1.0.221).
 *
 * Ядро само знает обычное и тёмное зрение, свет, стены и туман. Правила D&D
 * добавляют то, чего оно не знает:
 *
 * - **слепое и истинное зрение** показывают фишку в своей дальности, даже если
 *   она невидима, спряталась или стоит в темноте; слепое — ещё и в тумане,
 *   истинное — в магической тьме;
 * - **невидимого** видят его союзники и тот, кто видит невидимых, — как
 *   обычного: на свету, на виду и в дальности зрения фишки. По правилам 2024
 *   невидимость прячет от врагов, а где стоит товарищ, группа знает;
 * - **спрятавшегося** («В засаде») не видит никто, кроме союзников, пока его не
 *   нашли. Искать можно и того, кого на карте нет: «Поиск» перебирает засады
 *   сам.
 *
 * В остальном система молчит, и решает ядро. Стену и перекрытие ответ «видит»
 * не отменяет — это проверяет ядро.
 *
 * Ядро помнит ответ на пару фишек, пока не изменятся они сами, их сущности и
 * сцена, поэтому ответ зависит только от аргументов: внешние ауры сюда не
 * входят, как и в `resolveEntityVision`.
 *
 * @module system/dnd/tokenSight
 */

import type { EntitySightContext } from '@vtt/shared';

import type { DnDSceneEntity } from './dndEntities.js';
import type { SightAbility, SightPair } from './sceneSight.js';

import { isWithinSceneLimit, toSceneFeetLimit } from './attackUtils.js';
import { getRelativeDisposition } from './auraMath.js';
import { computeEntityVision } from './entityVision.js';
import { findHiddenEffect } from './hiding.js';
import {
  canSeePair,
  canSensePair,
  isEntityInvisible,
  resolveSightAbility,
} from './sceneSight.js';

/**
 * Видна ли цель смотрящему как обычная фишка: по свету и сектору обзора, но не
 * дальше зрения его фишки. В правиле «видит» этого предела нет — освещённую
 * цель видно сколь угодно далеко, — а на карте дальность зрения ставит ведущий,
 * и невидимый союзник не должен быть виден дальше видимого.
 *
 * @param pair - что известно о паре фишек
 * @param ability - зрение смотрящего
 * @param viewer - смотрящий
 * @param gridSettings - сетка сцены
 * @returns `true`, если обычную фишку на этом месте было бы видно
 */
function isSeenAsOrdinary(
  pair: SightPair,
  ability: SightAbility,
  viewer: DnDSceneEntity,
  gridSettings: EntitySightContext['gridSettings'],
): boolean {
  if (!canSeePair(pair, ability)) {
    return false;
  }

  const { distance } = pair.facts;
  const { rangeUnits } = computeEntityVision(viewer);

  return (
    // Ноль — зрение без предела
    rangeUnits === 0
    || isWithinSceneLimit(distance, toSceneFeetLimit(rangeUnits, gridSettings))
    || isWithinSceneLimit(distance, ability.darkvision)
  );
}

/**
 * Видна ли смотрящему чужая фишка по правилам D&D.
 *
 * @param viewer - чьими глазами смотрят
 * @param target - чья фишка
 * @param context - факты ядра о паре, сетка и фишки с действующим отношением
 * @returns «видна», «не видна» либо `undefined` — решает ядро
 */
export function resolveTokenSight(
  viewer: DnDSceneEntity,
  target: DnDSceneEntity,
  context: EntitySightContext,
): boolean | undefined {
  const { facts, gridSettings, viewerToken, targetToken } = context;
  const ability = resolveSightAbility(viewer, gridSettings);
  const pair: SightPair = { facts };

  if (canSensePair(pair, ability)) {
    return true;
  }

  const isInvisible = isEntityInvisible(target);

  if (!isInvisible && !findHiddenEffect(target)) {
    return undefined;
  }

  const isKnownPlace =
    ability.seesInvisible
    || getRelativeDisposition(viewerToken, targetToken) === 'ally';

  if (!isKnownPlace) {
    return false;
  }

  // Спрятавшийся без невидимости для своих — обычная фишка: ядро рассудит само.
  // Невидимого же ядро прячет от всех, поэтому за него отвечает система
  return isInvisible
    ? isSeenAsOrdinary(pair, ability, viewer, gridSettings)
    : undefined;
}
