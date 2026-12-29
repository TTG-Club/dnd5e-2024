/**
 * Урон и лечение сущности мира по id. Окно броска бьёт по цели, запомненной при
 * нажатии: стор целей приложения наносит урон только той, что выбрана сейчас.
 *
 * @module client/composables/worldEntityDamage
 */

import type {
  AttackHitConsequences,
  DamageApplyResult,
  DamageHitDetails,
} from '@vtt/shared/system/dnd.js';

import {
  applyTargetDamage,
  captureHitConsequences,
  cloneEntityData,
} from '@vtt/shared/system/dnd.js';

import { changeEntityCombatState } from './entityCombatWrite';

/** Что урон сделал с целью */
export interface TargetDamageOutcome {
  /** Сводка изменения хитов */
  result: DamageApplyResult;
  /** Что удар изменил помимо хитов: отмена вернёт и это */
  consequences: AttackHitConsequences;
}

/**
 * Наносит урон или лечит сущность мира по id, а не по нынешнему выбору цели.
 *
 * @param entityId - кого бьют
 * @param amount - величина до защит
 * @param isHealing - лечение вместо урона
 * @param damageType - тип урона
 * @param details - крит и кто бил
 * @returns итог; `null` — сущности или соединения нет, никто не задет
 */
export function damageWorldEntity(
  entityId: string,
  amount: number,
  isHealing: boolean,
  damageType: string | undefined,
  details: DamageHitDetails,
): TargetDamageOutcome | null {
  const outcomes: TargetDamageOutcome[] = [];

  changeEntityCombatState(entityId, (current) => {
    const updated = cloneEntityData(current);

    const result = applyTargetDamage(
      updated,
      amount,
      isHealing,
      damageType,
      details,
    );

    outcomes.push({
      result,
      consequences: isHealing ? {} : captureHitConsequences(current, updated),
    });

    return updated;
  });

  return outcomes[0] ?? null;
}
