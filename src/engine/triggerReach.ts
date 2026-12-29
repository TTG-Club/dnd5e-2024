/**
 * Дотянется ли действие на самом себе до других.
 *
 * Отдых и включение эффекта идут и на паузе — но только пока касаются одного
 * носителя. Пауза останавливает игру за столом: урон чужим и сдвиг фишек ждут
 * её конца, даже если начались с кнопки на своём листе.
 */

import type { ActiveEffect } from './activeEffectTypes.js';
import type { DnDSceneEntity } from './dndEntities.js';
import type {
  EffectTrigger,
  EffectTriggerAction,
} from './effectTriggerTypes.js';

import { listCarrierEventSources } from './effectTriggerRunner.js';
import { listEffectEventTriggers } from './effectTriggers.js';
import { DAMAGE_TRIGGER_EVENTS } from './effectTriggerTypes.js';
import { damagePartIsHealing } from './spellUtils.js';

/**
 * Действия, от которых у носителя убывают хиты: они будят события урона. Урон
 * частями — отдельно: тем же действием и лечат
 */
const HIT_POINT_LOSS_ACTIONS: readonly EffectTriggerAction['type'][] = [
  'setHp',
  'reduceMaxHp',
  'kill',
];

/**
 * Действия, которые выходят за носителя, кому бы ни достались: двигают фишки и
 * области на карте, снимают каст со всех, на ком он лежит
 */
const OUTREACHING_ACTIONS: readonly EffectTriggerAction['type'][] = [
  'move',
  'moveArea',
  'endCast',
  'dispel',
];

/**
 * Все действия срабатывания вместе с действиями его вариантов.
 *
 * @param trigger - срабатывание
 * @returns действия
 */
function listTriggerActions(
  trigger: EffectTrigger,
): readonly EffectTriggerAction[] {
  return [
    ...trigger.actions,
    ...(trigger.variants ?? []).flatMap((variant) => variant.actions),
  ];
}

/**
 * Достаются ли действия срабатывания кому-то кроме носителя.
 *
 * @param trigger - срабатывание
 * @returns `true`, если получатель — другой
 */
function targetsOthers(trigger: EffectTrigger): boolean {
  return trigger.recipient !== undefined && trigger.recipient !== 'subject';
}

/**
 * Отнимают ли срабатывания хиты у самого носителя.
 *
 * @param triggers - срабатывания
 * @returns `true`, если отнимают
 */
export function selfTriggersCostHitPoints(
  triggers: readonly EffectTrigger[],
): boolean {
  return triggers.some((trigger) =>
    listTriggerActions(trigger).some((action) =>
      action.type === 'damage'
        ? action.parts.some((part) => !damagePartIsHealing(part))
        : HIT_POINT_LOSS_ACTIONS.includes(action.type),
    ),
  );
}

/**
 * Дотянутся ли срабатывания на самом носителе до других: их действия достаются
 * не ему, двигают карту, снимают каст либо ранят его, а на его урон откликается
 * эффект с чужими получателями («когда получаете урон — урон всем рядом»).
 *
 * @param entity - носитель
 * @param triggers - срабатывания: «при включении», «после отдыха»
 * @param nearbyEffects - что действует на носителя помимо его листа: ауры
 *   соседей и ещё не включённый эффект
 * @returns `true`, если на паузе такое действие ждёт
 */
export function selfTriggersReachOthers(
  entity: DnDSceneEntity,
  triggers: readonly EffectTrigger[],
  nearbyEffects: readonly ActiveEffect[] = [],
): boolean {
  if (
    triggers.some(
      (trigger) =>
        targetsOthers(trigger)
        || listTriggerActions(trigger).some((action) =>
          OUTREACHING_ACTIONS.includes(action.type),
        ),
    )
  ) {
    return true;
  }

  if (!selfTriggersCostHitPoints(triggers)) {
    return false;
  }

  /**
   * Отклики эффекта на урон носителя, которые достаются другим.
   *
   * @param effect - эффект
   * @returns срабатывания
   */
  const reactionsOf = (effect: ActiveEffect): EffectTrigger[] =>
    DAMAGE_TRIGGER_EVENTS.flatMap((event) =>
      listEffectEventTriggers(effect, event),
    ).filter(targetsOthers);

  return (
    listCarrierEventSources(entity, reactionsOf).length > 0
    || nearbyEffects.some((effect) => reactionsOf(effect).length > 0)
  );
}
