/**
 * Настройка безоружного удара сущности: свои бонусы к атаке и к урону сверх
 * правил (умение, предмет, домашнее правило).
 *
 * Хранится в системных данных персонажа и существа одним форматом. Поле
 * читается разбором, а не типом: у сущностей старых миров его нет, а запись
 * могла приехать в мир и правкой руками.
 *
 * @module system/dnd/unarmedStrikeSettings
 */

import type { DnDUnarmedStrikeSettings } from './types.js';

import { isRecord } from '@vtt/shared';

import { parseCustomBonuses, toStoredCustomBonus } from './customBonuses.js';

/** Удар по правилам: без своих бонусов */
export const DEFAULT_UNARMED_STRIKE_SETTINGS: DnDUnarmedStrikeSettings = {
  attackBonuses: [],
  damageBonuses: [],
};

/**
 * Разбирает настройку безоружного удара из системных данных. Испорченные
 * строки бонусов отбрасываются поштучно — остальные остаются в счёте.
 *
 * @param value - значение поля `unarmedStrikeSettings` системных данных
 * @returns настройка либо `undefined`, если её нет или бонусов в ней нет
 */
export function parseUnarmedStrikeSettings(
  value: unknown,
): DnDUnarmedStrikeSettings | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  const settings: DnDUnarmedStrikeSettings = {
    attackBonuses: parseCustomBonuses(value.attackBonuses),
    damageBonuses: parseCustomBonuses(value.damageBonuses),
  };

  return isChangedUnarmedStrikeSettings(settings) ? settings : undefined;
}

/**
 * Удар считается не по правилам: есть хоть один свой бонус.
 *
 * @param settings - настройка удара (может отсутствовать)
 * @returns `true`, если у удара есть свои бонусы
 */
export function isChangedUnarmedStrikeSettings(
  settings: DnDUnarmedStrikeSettings | undefined,
): boolean {
  if (!settings) {
    return false;
  }

  return settings.attackBonuses.length > 0 || settings.damageBonuses.length > 0;
}

/**
 * Приведение настройки удара к записи в сущность: бонусы чистятся так же, как
 * у остальных настроек листа. Пустая настройка не пишется вовсе — у удара по
 * правилам поля нет, и запись сущности не обрастает пустыми списками.
 *
 * @param settings - настройка из черновика окна
 * @returns настройка для записи либо `undefined`, если писать нечего
 */
export function toStoredUnarmedStrikeSettings(
  settings: DnDUnarmedStrikeSettings,
): DnDUnarmedStrikeSettings | undefined {
  if (!isChangedUnarmedStrikeSettings(settings)) {
    return undefined;
  }

  return {
    attackBonuses: settings.attackBonuses.map(toStoredCustomBonus),
    damageBonuses: settings.damageBonuses.map(toStoredCustomBonus),
  };
}
