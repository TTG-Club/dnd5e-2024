/**
 * Руки и стопки оружия: взять оружие во вторую руку и убрать из неё.
 *
 * Одинаковое оружие лежит в инвентаре стопкой («Кинжал ×2»), а рука держит
 * один предмет. Поэтому оружие, взятое во вторую руку из стопки, отделяется в
 * свою строку — на листе видно, что в какой руке и какой у него урон, — а
 * убранное из руки возвращается в стопку такого же оружия.
 *
 * Все функции не мутируют вход: инвентарь приезжает из сторов хоста.
 *
 * @module system/dnd/weaponHands
 */

import type { DnDGameItem } from './dndEntities.js';

import { generateId, isRecord } from '@vtt/shared';

import { canHoldInOffHand } from './calculations.js';
import { INVENTORY_ITEM_ID_PREFIX } from './itemTransfer.js';

/**
 * Глубокое сравнение значений записи предмета (JSON-подобные данные мира).
 *
 * @param left - первое значение
 * @param right - второе значение
 * @returns `true`, если значения совпадают по содержимому
 */
function isSameValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) {
    return true;
  }

  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left)
      && Array.isArray(right)
      && left.length === right.length
      && left.every((entry, index) => isSameValue(entry, right[index]))
    );
  }

  if (isRecord(left) && isRecord(right)) {
    return [...new Set([...Object.keys(left), ...Object.keys(right)])].every(
      (key) => isSameValue(left[key], right[key]),
    );
  }

  return false;
}

/**
 * Запись оружия без того, чем отличаются части одной стопки: своего id,
 * количества и состояния рук.
 *
 * @param item - оружие
 * @returns остальные поля записи
 */
function withoutHandState(item: DnDGameItem): Record<string, unknown> {
  const {
    id: _id,
    quantity: _quantity,
    equipped: _equipped,
    offHand: _offHand,
    twoHandedGrip: _twoHandedGrip,
    ...rest
  } = item;

  return rest;
}

/**
 * Возвращает оружие в стопку такого же, если она есть.
 *
 * Стопка остаётся в своём состоянии: снятый кинжал ложится к надетому в
 * основной руке, как лежал до разделения. Одного не делает — не снимает
 * надетое: оружие в руке к лежащей в сумке стопке не уходит.
 *
 * @param equipment - инвентарь
 * @param weaponId - оружие, только что убранное из второй руки
 * @returns инвентарь; тот же список, если складывать не с чем
 */
function mergeIntoWeaponStack(
  equipment: DnDGameItem[],
  weaponId: string,
): DnDGameItem[] {
  const weapon = equipment.find((entry) => entry.id === weaponId);

  if (!weapon) {
    return equipment;
  }

  const weaponRecord = withoutHandState(weapon);

  const stack = equipment.find(
    (entry) =>
      entry.id !== weaponId
      && entry.type === 'weapon'
      && !entry.offHand
      && (Boolean(entry.equipped) || !weapon.equipped)
      && isSameValue(withoutHandState(entry), weaponRecord),
  );

  if (!stack) {
    return equipment;
  }

  return equipment
    .filter((entry) => entry.id !== weaponId)
    .map((entry) =>
      entry.id === stack.id
        ? { ...entry, quantity: entry.quantity + weapon.quantity }
        : entry,
    );
}

/**
 * Убирает оружие из второй руки — в основную либо снимает совсем — и
 * возвращает его в стопку такого же оружия, если она есть.
 *
 * @param equipment - инвентарь владельца
 * @param weaponId - оружие во второй руке
 * @param unequip - снять оружие (`true`) или переложить в основную руку
 * @returns новый инвентарь
 */
export function releaseOffHandWeapon(
  equipment: readonly DnDGameItem[],
  weaponId: string,
  unequip: boolean,
): DnDGameItem[] {
  return mergeIntoWeaponStack(
    equipment.map((entry) =>
      entry.id === weaponId
        ? { ...entry, offHand: false, equipped: !unequip }
        : entry,
    ),
    weaponId,
  );
}

/**
 * Берёт оружие во вторую руку.
 *
 * Вторая рука одна: оружие, которое в ней было, перекладывается в основную.
 * Из стопки берётся один предмет — он становится отдельной строкой сразу под
 * стопкой. Взятое оружие надето и держится одной рукой.
 *
 * @param equipment - инвентарь владельца
 * @param weaponId - оружие или стопка оружия
 * @returns новый инвентарь; копия прежнего, если оружие во вторую руку не берётся
 */
export function takeWeaponInOffHand(
  equipment: readonly DnDGameItem[],
  weaponId: string,
): DnDGameItem[] {
  const freed = equipment
    .filter((entry) => entry.offHand && entry.id !== weaponId)
    .reduce<DnDGameItem[]>(
      (list, entry) => releaseOffHandWeapon(list, entry.id, false),
      [...equipment],
    );

  const weapon = freed.find((entry) => entry.id === weaponId);

  if (!weapon || !canHoldInOffHand(weapon)) {
    return freed;
  }

  const held: DnDGameItem = {
    ...weapon,
    offHand: true,
    equipped: true,
    twoHandedGrip: false,
  };

  return freed.flatMap((entry) => {
    if (entry.id !== weaponId) {
      return [entry];
    }

    return entry.quantity > 1
      ? [
          { ...entry, quantity: entry.quantity - 1 },
          {
            ...held,
            id: generateId(INVENTORY_ITEM_ID_PREFIX),
            quantity: 1,
          },
        ]
      : [held];
  });
}
