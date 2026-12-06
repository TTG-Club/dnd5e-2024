/**
 * Кнопка «Безоружная атака» полки действий: безоружный удар выделенной
 * сущностью — персонажем или существом.
 *
 * Удара нет в инвентаре: движок собирает его «виртуальным оружием» вместе со
 * своими бонусами сущности (`buildEntityUnarmedStrike`) — тем же входом, что
 * у строки листа, и дальше он идёт тем же путём, что удар оружием с
 * листа и с горячей панели (`startWeaponAttack`): правка листа, пауза, цена
 * хода, дистанция до цели, окно броска. Отказ — тем же уведомлением, что у
 * оружия на горячей панели.
 */

import type { ActionShelfButton } from '@/core/registries/actionShelfRegistry';
import type {
  DnDGameItem,
  DnDSceneEntity,
  ResolvedActorStats,
} from '@vtt/shared/system/dnd.js';

import {
  buildEntityUnarmedStrike,
  DAMAGE_TYPE_LABELS,
  describeWeaponAttack,
  describeWeaponDamage,
  formatWeaponDamageFormula,
  getWeaponPrimaryDamageType,
  isDefensibleDamageType,
  resolveUnarmedManeuverDc,
  sumWeaponModifierParts,
} from '@vtt/shared/system/dnd.js';

import { resolveSystemIcon } from '../icons/systemIcons';
import { formatSignedNumber } from '../ui/actor/utils/formatSignedNumber';
import { ACTION_SHELF_BUTTONS } from '../ui/stealth/hideLabels';
import { refuseWeaponAttack } from './actionRefusal';
import { formatDamageTileFormula } from './damageTypeChoice';
import { resolveEntityStats } from './useResolvedStats';
import { createWeaponAttackPort, startWeaponAttack } from './weaponAttackRoll';

/**
 * Значок безоружного удара — свой кулак системы. Один на полку и строку
 * листа; имя ему ядро даёт при регистрации набора, поэтому оно берётся при
 * рисовании, а не при загрузке модуля.
 *
 * @returns имя значка для кнопки полки и `UIcon`
 */
export function resolveUnarmedStrikeIcon(): string {
  return resolveSystemIcon(
    ACTION_SHELF_BUTTONS.attackIcon,
    ACTION_SHELF_BUTTONS.attackFallbackIcon,
  );
}

/**
 * Неизменная часть кнопки «Безоружная атака».
 *
 * @returns неизменная часть кнопки
 */
export function buildUnarmedStrikeShelfButtonBase(): ActionShelfButton {
  return {
    id: ACTION_SHELF_BUTTONS.attackId,
    icon: resolveUnarmedStrikeIcon(),
    label: ACTION_SHELF_BUTTONS.attack,
    hotkey: ACTION_SHELF_BUTTONS.attackHotkey,
  };
}

/** Итог удара подписями: то, что видно в подсказке полки и шапке окна */
export interface UnarmedStrikeSummary {
  /** Бонус атаки со знаком: «+5» */
  attack: string;

  /** Урон формулой плитки: «1+3» */
  damage: string;

  /** Тип урона строчными: «дробящий урон»; пусто — типа нет */
  damageType: string;

  /** Сл спасброска захвата и толчка: «13» */
  maneuverDc: string;
}

/**
 * Итог удара подписями. Числа — из разбора атаки и урона оружия движка: тот
 * же счёт, что у броска, и без своего пересчёта.
 *
 * @param entity - кто бьёт
 * @param weapon - оружие удара (`buildEntityUnarmedStrike` либо черновик окна)
 * @param stats - итоговые статы сущности
 * @returns итог удара подписями
 */
export function summarizeUnarmedStrike(
  entity: DnDSceneEntity,
  weapon: DnDGameItem,
  stats: ResolvedActorStats | undefined,
): UnarmedStrikeSummary {
  const attack = sumWeaponModifierParts(
    describeWeaponAttack(entity, weapon, stats),
  );

  const damage = formatDamageTileFormula(
    formatWeaponDamageFormula(weapon, stats),
    sumWeaponModifierParts(describeWeaponDamage(entity, weapon, stats)),
  );

  const damageType = getWeaponPrimaryDamageType(weapon, stats);

  return {
    attack: formatSignedNumber(attack),
    damage,
    damageType:
      damageType && isDefensibleDamageType(damageType)
        ? DAMAGE_TYPE_LABELS[damageType].toLowerCase()
        : '',
    maneuverDc: String(resolveUnarmedManeuverDc(entity, weapon, stats)),
  };
}

/**
 * Краткий разбор удара одной строкой: ядро схлопывает переносы подсказки, а
 * ширина её узкая.
 *
 * @param entity - кто бьёт
 * @returns строка вида «Атака +5 · 1+3 дробящий урон»
 */
function describeUnarmedStrike(entity: DnDSceneEntity): string {
  const summary = summarizeUnarmedStrike(
    entity,
    buildEntityUnarmedStrike(entity),
    resolveEntityStats(entity),
  );

  return ACTION_SHELF_BUTTONS.attackTooltip(
    summary.attack,
    summary.damage,
    summary.damageType,
    summary.maneuverDc,
  );
}

/**
 * Безоружный удар сущностью — общим путём удара оружием.
 *
 * @param entity - кто бьёт
 */
export function startUnarmedStrike(entity: DnDSceneEntity): void {
  startWeaponAttack(
    buildEntityUnarmedStrike(entity),
    createWeaponAttackPort(entity.id, refuseWeaponAttack),
  );
}

/**
 * Кнопка «Безоружная атака» для выделенной сущности: доступна всегда —
 * запреты (пауза, цена хода, дистанция) объясняет сам удар при нажатии.
 *
 * @param entity - выделенная сущность
 * @param onClick - нажатие: удар за сущность, какой она стала к нажатию
 * @returns кнопка полки
 */
export function buildUnarmedStrikeShelfButton(
  entity: DnDSceneEntity,
  onClick: () => void,
): ActionShelfButton {
  return {
    ...buildUnarmedStrikeShelfButtonBase(),
    tooltip: describeUnarmedStrike(entity),
    onClick,
  };
}
