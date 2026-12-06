/**
 * Хиты по записи листа — без активных эффектов.
 *
 * Отдельный модуль без зависимостей от пайплайна: эти чтения нужны и самому
 * пайплайну (хиты сущности для своих бонусов оружия), а `hitPoints.ts` сам
 * зависит от пайплайна — импорт оттуда замкнул бы порядок сборки движка.
 * `hitPoints.ts` отдаёт их дальше как свои.
 *
 * @module system/dnd/sheetHitPoints
 */

import type { DnDSceneEntity } from './dndEntities.js';

import { isCreatureEntity } from '@vtt/shared';

/**
 * Записанный в лист максимум хитов — БЕЗ активных эффектов.
 *
 * У существа: явный `max`, иначе `average` из статблока, иначе 0 (у существ с
 * текстовыми хитами вида «половина хитов призывателя» `average` равен `null`).
 *
 * Нужен там, где важен именно запас листа: «полные хиты» существа без явного
 * `current` и отсчёт самой прибавки эффектов. Все остальные чтения максимума
 * идут через `resolveEntityMaxHp` (`hitPoints.ts`) — с эффектами.
 *
 * @param entity - сущность (актор или существо)
 * @returns максимум хитов по записи листа
 */
export function resolveBaseMaxHp(entity: DnDSceneEntity): number {
  if (isCreatureEntity(entity)) {
    const { average, max } = entity.system.hitPoints;

    return max ?? average ?? 0;
  }

  return entity.system.hitPoints.max;
}

/**
 * Текущие хиты сущности.
 *
 * У существа без явного `current` — полный запас: статблок описывает существо
 * целым и невредимым, пока по нему не прошёлся урон.
 *
 * @param entity - сущность (актор или существо)
 * @returns текущие хиты
 */
export function resolveEntityCurrentHp(entity: DnDSceneEntity): number {
  if (isCreatureEntity(entity)) {
    // Запас листа, а не потолок с эффектами: статблок описывает существо целым,
    // а прибавка эффекта — временная надстройка, «полным» её не считают
    return entity.system.hitPoints.current ?? resolveBaseMaxHp(entity);
  }

  return entity.system.hitPoints.current;
}

/**
 * Временные хиты сущности (у обоих видов поле необязательное).
 *
 * @param entity - сущность (актор или существо)
 * @returns временные хиты
 */
export function resolveEntityTempHp(entity: DnDSceneEntity): number {
  return entity.system.hitPoints.temp ?? 0;
}
