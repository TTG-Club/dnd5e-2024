/**
 * Безоружный удар (правила 2024): рукопашная атака Силой с бонусом
 * мастерства, урон 1 + модификатор Силы, дробящий.
 *
 * Удара нет в инвентаре: он собирается «виртуальным оружием» и идёт общим
 * путём удара оружием — цена хода, дистанция, окно броска, срабатывания. Вид
 * оружия `unarmed-strike` нарочно не заводится в справочниках видов оружия и
 * владений: владение у удара всегда, а замены оружия от эффектов находят его
 * только по условию `weapon.baseType === "unarmed-strike"`.
 *
 * @module system/dnd/unarmedStrike
 */

import type { DnDGameItem, DnDSceneEntity } from './dndEntities.js';
import type {
  DefensibleDamageType,
  DnDUnarmedStrikeSettings,
} from './types.js';

import { DAMAGE_TYPE_TOKEN_PREFIX } from './formulaTokens.js';
import { parseUnarmedStrikeSettings } from './unarmedStrikeSettings.js';

/**
 * Id предмета удара. Постоянный: по нему окно броска узнаёт повторный удар и
 * заменяет прежнее окно, а не открывает второе
 */
export const UNARMED_STRIKE_ITEM_ID = 'unarmed-strike';

/** Вид оружия удара — для условия `weapon.baseType` у замен и бонусов */
export const UNARMED_STRIKE_BASE_TYPE = 'unarmed-strike';

/** Название удара: заголовок окна броска и запись в чате */
export const UNARMED_STRIKE_NAME = 'Безоружный удар';

/** Урон удара без характеристики — Сила прибавляется правилом оружия */
const UNARMED_STRIKE_DAMAGE = '1';

/** Тип урона удара */
export const UNARMED_STRIKE_DAMAGE_TYPE: DefensibleDamageType = 'bludgeoning';

/**
 * Собирает безоружный удар как оружие: рукопашное, без свойств (иначе
 * «Фехтовальное» включило бы Скрытую атаку), без приёма и боеприпасов,
 * владение всегда. Характеристика не задана — рукопашному оружию правило
 * даёт Силу, и она же идёт в урон.
 *
 * Свои бонусы удара ложатся в свои бонусы оружия: тогда разбор и итог атаки
 * и урона (`describeWeaponAttack` / `describeWeaponDamage`) считают их тем же
 * кодом, что у любого оружия, без отдельной ветки для кулака.
 *
 * @param settings - настройка удара; нет — удар по правилам
 * @returns оружие безоружного удара; каждый раз новый объект
 */
export function buildUnarmedStrikeWeapon(
  settings?: DnDUnarmedStrikeSettings,
): DnDGameItem {
  const attackBonuses = settings?.attackBonuses ?? [];
  const damageBonuses = settings?.damageBonuses ?? [];

  return {
    id: UNARMED_STRIKE_ITEM_ID,
    name: UNARMED_STRIKE_NAME,
    description: '',
    type: 'weapon',
    quantity: 1,
    weight: 0,
    cost: '',
    rarity: 'none',
    equipped: true,
    isReadOnly: true,
    baseType: UNARMED_STRIKE_BASE_TYPE,
    rangeType: 'melee',
    weaponProperties: [],
    proficiencyMode: 'always',
    damageParts: [
      {
        formula: `${UNARMED_STRIKE_DAMAGE}${DAMAGE_TYPE_TOKEN_PREFIX}${UNARMED_STRIKE_DAMAGE_TYPE}`,
      },
    ],
    ...(attackBonuses.length > 0
      ? { attackCustomBonuses: attackBonuses.map((bonus) => ({ ...bonus })) }
      : {}),
    ...(damageBonuses.length > 0
      ? { damageCustomBonuses: damageBonuses.map((bonus) => ({ ...bonus })) }
      : {}),
  };
}

/**
 * Безоружный удар этой сущности — с её настройкой. Единственный вход для
 * полки действий, строки листа, броска и подсказок: соберись удар где-то
 * без настройки, полка и лист показали бы разные числа.
 *
 * @param entity - кто бьёт: персонаж или существо
 * @returns оружие безоружного удара сущности; каждый раз новый объект
 */
export function buildEntityUnarmedStrike(entity: DnDSceneEntity): DnDGameItem {
  return buildUnarmedStrikeWeapon(
    parseUnarmedStrikeSettings(entity.system.unarmedStrikeSettings),
  );
}

/**
 * Безоружный ли это удар.
 *
 * @param item - оружие удара
 * @returns `true` у оружия безоружного удара
 */
export function isUnarmedStrikeWeapon(
  item: Pick<DnDGameItem, 'baseType'>,
): boolean {
  return item.baseType === UNARMED_STRIKE_BASE_TYPE;
}
