import type { InventorySortMode } from '@vtt/shared/system/dnd.js';

import { z } from 'zod';

import { INVENTORY_SORT_MODES } from '@vtt/shared/system/dnd.js';

/** Ключ хранилища браузера: порядок показа инвентаря — выбор игрока */
export const INVENTORY_SORT_STORAGE_KEY = 'dnd5e:inventory-sort';

/** Ключ хранилища браузера: делить ли список на группы */
export const INVENTORY_GROUPING_STORAGE_KEY = 'dnd5e:inventory-grouping';

/** Порядок, пока игрок ничего не выбрал */
export const DEFAULT_INVENTORY_SORT_MODE: InventorySortMode = 'manual';

/**
 * Запись хранилища. Чужое или устаревшее значение — порядок по умолчанию:
 * хранилище браузера правят и руками, и другие версии системы.
 */
const STORED_SORT_MODE_SCHEMA = z
  .enum(INVENTORY_SORT_MODES)
  .catch(DEFAULT_INVENTORY_SORT_MODE);

/**
 * Читает порядок показа из записи хранилища браузера.
 *
 * @param raw - сырая запись
 * @returns порядок показа
 */
export function parseInventorySortMode(raw: string): InventorySortMode {
  return STORED_SORT_MODE_SCHEMA.parse(raw);
}
