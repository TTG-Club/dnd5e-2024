/**
 * Переключатель эффекта предмета: «Язык пламени» зажигают и гасят командным
 * словом, «Ослепительное оружие» светит по желанию владельца.
 *
 * Эффект предмета лежит в инвентаре, а не среди эффектов листа, поэтому
 * включение — правка инвентаря обычным сохранением сущности (боевой канал
 * инвентаря не несёт). Включение проверяет запрет траты хода, берёт цену
 * ресурсом (заряды предмета — та же «Цена»), будит срабатывания «При
 * включении» тем же путём, что и переключатель листа, и пишет трату в счёт
 * хода; выключение ничего не стоит.
 */

import type {
  DnDGameItem,
  DnDSceneEntity,
  EffectPaid,
} from '@vtt/shared/system/dnd.js';

import {
  activateItemEffectOnEntity,
  isDnDEffect,
  isToggleActivatedEffect,
  resolvePublicEntityName,
  switchItemToggle,
  usesPaidHitDiceRoll,
  withSheetResources,
} from '@vtt/shared/system/dnd.js';

import { ITEM_TOGGLE_LABELS } from '../ui/effect/constants';
import { recordEntityActionSpend, warnActionCostBlocked } from './actionSpend';
import {
  emitActedEntity,
  runWithEffectPay,
  sendSelfTriggerReport,
} from './effectPayChoice';
import { resolveCombatRound } from './encounterTurn';
import { changeEntitySheet } from './entitySheetWrite';
import { resolveClientSceneSight } from './sceneSightFacts';
import { refuseWhileSheetEditing } from './sheetEditLock';
import { useWorldEntities } from './useWorldEntities';

/**
 * Сущность с переключённым эффектом предмета.
 *
 * @param entity - владелец предмета
 * @param item - предмет
 * @param effectId - переключатель
 * @param on - включить или выключить
 * @param paid - потраченное ценой при включении
 * @returns новая сущность: живую запись стора меняет только ответ сервера
 */
function withItemToggle(
  entity: DnDSceneEntity,
  item: DnDGameItem,
  effectId: string,
  on: boolean,
  paid?: EffectPaid,
): DnDSceneEntity {
  return {
    ...entity,
    equipment: switchItemToggle(
      entity.equipment ?? [],
      item.id,
      effectId,
      on,
      paid,
    ),
  };
}

/**
 * Выключает эффект предмета: правка инвентаря обычным сохранением.
 *
 * @param entity - владелец предмета
 * @param item - предмет
 * @param effectId - переключатель
 */
function commitItemToggleOff(
  entity: DnDSceneEntity,
  item: DnDGameItem,
  effectId: string,
): void {
  const toggled = withItemToggle(entity, item, effectId, false);

  // Ресурсы и предметы переносятся на свежую сущность, хиты и эффекты — её
  changeEntitySheet(entity.id, (current) =>
    withSheetResources(current, toggled),
  );
}

/**
 * Включает эффект предмета и выполняет его срабатывания «При включении»:
 * инвентарь и потраченное — сохранением листа, хиты и эффекты, изменённые
 * срабатываниями, — боевым каналом (`emitActedEntity`), сводка — в чат.
 *
 * @param before - владелец предмета до включения (до оплаты цены)
 * @param paidEntity - владелец с уже оплаченной ценой
 * @param item - предмет
 * @param effectId - переключатель
 * @param paid - потраченное ценой при включении
 */
function commitItemToggleOn(
  before: DnDSceneEntity,
  paidEntity: DnDSceneEntity,
  item: DnDGameItem,
  effectId: string,
  paid?: EffectPaid,
): void {
  const report = { notes: [], results: [] };

  const activated = activateItemEffectOnEntity(
    withItemToggle(paidEntity, item, effectId, true, paid),
    item.id,
    effectId,
    resolveCombatRound(),
    { report, sight: resolveClientSceneSight() },
  );

  emitActedEntity(before, activated);
  sendSelfTriggerReport(resolvePublicEntityName(before), report);
}

/**
 * Включает выключенный эффект предмета или выключает включённый.
 *
 * @param entityId - владелец предмета
 * @param itemId - предмет
 * @param effectId - эффект-переключатель предмета
 */
export function toggleEntityItemEffect(
  entityId: string,
  itemId: string,
  effectId: string,
): void {
  // Лист в режиме правки — переключатель ждёт «Сохранить» или отмены
  if (refuseWhileSheetEditing(entityId)) {
    return;
  }

  const entity = useWorldEntities().findCurrentDndEntity(entityId);
  const item = entity?.equipment?.find((candidate) => candidate.id === itemId);

  const effect = item?.activeEffects
    ?.filter(isDnDEffect)
    .find((candidate) => candidate.id === effectId);

  if (!entity || !item || !effect || !isToggleActivatedEffect(effect)) {
    return;
  }

  // Выключение ничего не стоит
  if (effect.disabled !== true) {
    commitItemToggleOff(entity, item, effectId);

    return;
  }

  const cost = effect.activation?.cost;

  if (
    warnActionCostBlocked(
      entity,
      cost,
      `${ITEM_TOGGLE_LABELS.blockedTitle}: ${effect.name}`,
    )
  ) {
    return;
  }

  if (!effect.pay) {
    commitItemToggleOn(entity, entity, item, effectId);
    recordEntityActionSpend(entityId, cost);

    return;
  }

  // Цена и включение — одним сохранением: два подряд затёрли бы друг друга
  let paidEntity = entity;

  runWithEffectPay(
    {
      payer: entity,
      pay: effect.pay,
      sourceName: `${item.name}: ${effect.name}`,
      context: { itemId, rollHitDice: usesPaidHitDiceRoll(effect) },
      commit: (settled) => {
        paidEntity = settled;
      },
    },
    (paid) => {
      commitItemToggleOn(entity, paidEntity, item, effectId, paid);
      recordEntityActionSpend(entityId, cost);
    },
  );
}
