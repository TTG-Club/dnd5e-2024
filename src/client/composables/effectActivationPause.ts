/**
 * Включение эффекта и пауза: что идёт, а что ждёт.
 *
 * Включить своё умение или предмет на паузе можно, пока это касается одного
 * носителя. Включение, чьи срабатывания задевают других или ранят самого
 * носителя без костей (такой урон считает боевой канал, а на паузе он закрыт),
 * ждёт её конца. Одно правило на эффект листа и эффект предмета.
 *
 * @module client/composables/effectActivationPause
 */

import type {
  ActiveEffect,
  DnDSceneEntity,
  SystemClientEvent,
} from '@vtt/shared/system/dnd.js';

import {
  buildEffectActivatedEvent,
  effectActivationRollsDice,
  listEffectEventTriggers,
  selfTriggersCostHitPoints,
  selfTriggersReachOthers,
} from '@vtt/shared/system/dnd.js';

import {
  isHeldByPause,
  refuseEventWhilePaused,
  refuseWhilePaused,
} from './pauseLock';
import { listAmbientEffects } from './useResolvedStats';

/**
 * Дотянутся ли срабатывания включения до других.
 *
 * @param entity - носитель
 * @param effect - включаемый эффект
 * @returns `true`, если на паузе включение ждёт
 */
function activationReachesOthers(
  entity: DnDSceneEntity,
  effect: ActiveEffect,
): boolean {
  return selfTriggersReachOthers(
    entity,
    listEffectEventTriggers(effect, 'activate'),
    // Включаемый эффект ещё выключен и среди действующих не числится
    [effect, ...listAmbientEffects(entity.id)],
  );
}

/**
 * Событие «эффект включили» для сервера: на паузе — с обещанием, что
 * срабатывания останутся на носителе, если это правда так.
 *
 * @param entity - носитель
 * @param effect - включаемый эффект
 * @param itemId - предмет, чей эффект включают; нет — эффект самой сущности
 * @returns событие правил
 */
export function buildActivationEvent(
  entity: DnDSceneEntity,
  effect: ActiveEffect,
  itemId?: string,
): SystemClientEvent {
  return buildEffectActivatedEvent(
    entity.id,
    effect.id,
    itemId,
    isHeldByPause() && !activationReachesOthers(entity, effect),
  );
}

/**
 * Останавливает включение, которое на паузе ждёт, и говорит почему. Отказ
 * ничего не тратит и ничего не пишет.
 *
 * @param entity - носитель
 * @param effect - включаемый эффект
 * @param itemId - предмет, чей эффект включают; нет — эффект самой сущности
 * @returns `true`, если включение надо остановить
 */
export function refuseActivationWhilePaused(
  entity: DnDSceneEntity,
  effect: ActiveEffect,
  itemId?: string,
): boolean {
  if (!isHeldByPause()) {
    return false;
  }

  // Кости бросит сервер: примет ли он событие сейчас
  if (effectActivationRollsDice(effect)) {
    return refuseEventWhilePaused(buildActivationEvent(entity, effect, itemId));
  }

  const waits =
    selfTriggersCostHitPoints(listEffectEventTriggers(effect, 'activate'))
    || activationReachesOthers(entity, effect);

  return waits && refuseWhilePaused();
}
