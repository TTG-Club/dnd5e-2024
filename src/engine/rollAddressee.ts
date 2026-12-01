/**
 * Кто бросает за цель действия: сам нажавший, владелец цели или мастер.
 *
 * Одно правило на все броски, которые действие одной стороны требует от
 * другой (спасбросок цели заклинания, эффекта, удара существа):
 * - цель своя — бросает нажавший у себя;
 * - у цели есть владельцы, и нажавший не из них, — запрос владельцам;
 * - владельцев нет (существо мастера): бросает мастер. Если нажал сам
 *   мастер — у себя; если игрок — запросом мастеру. Клиент игрока за
 *   существо мастера не бросает: модификаторы и окно — дело мастера.
 *
 * @module system/dnd/rollAddressee
 */

/** Кто бросает за цель */
export type RollAddressee = 'self' | 'owners' | 'gm';

/**
 * Решает, кто бросает за цель.
 *
 * @param ownerIds - владельцы цели (`getEntityOwnerIds`)
 * @param userId - кто нажал; `null` — неизвестно (считается не владельцем)
 * @param isGameMaster - нажавший — мастер
 * @returns кто бросает
 */
export function resolveRollAddressee(
  ownerIds: readonly string[],
  userId: string | null,
  isGameMaster: boolean,
): RollAddressee {
  if (userId !== null && ownerIds.includes(userId)) {
    return 'self';
  }

  if (ownerIds.length > 0) {
    return 'owners';
  }

  return isGameMaster ? 'self' : 'gm';
}
