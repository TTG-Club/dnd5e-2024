/**
 * Части условия о САМОМ оружии броска: вид удара (безоружный или нет), вид
 * оружия, категория, свойство и дальность.
 *
 * Такие части известны без броска — по оружию листа. Поэтому одно правило
 * читает их и в броске (`evaluateConditionPart`), и в разборе оружия на листе
 * (`describeWeaponAttack` / `describeWeaponDamage`): бонус «+1 к атаке
 * безоружным ударом» лист показывает тем же числом, что бросок.
 *
 * Модуль не зависит от конвейера листа: его читают и конвейер, и расчёт
 * оружия, который конвейер сам импортирует.
 *
 * @module system/dnd/weaponConditions
 */

import type { WeaponTraitCondition } from './activeEffectTypes.js';
import type { DnDGameItem } from './dndEntities.js';

import {
  NOT_UNARMED_ATTACK_CONDITION,
  parseWeaponBaseTypeCondition,
  parseWeaponTraitCondition,
  UNARMED_ATTACK_CONDITION,
} from './activeEffectTypes.js';
import { isUnarmedStrikeWeapon } from './unarmedStrike.js';

/** Оружие броска — то, что о нём нужно условиям */
export type ConditionWeapon = Pick<
  DnDGameItem,
  | 'id'
  | 'weaponProperties'
  | 'rangeType'
  | 'sourceRangeType'
  | 'baseType'
  | 'weaponCategory'
>;

/** Что известно об оружии броска для частей условия о нём */
export interface WeaponConditionFacts {
  /** Свойства оружия — для `weapon.property` */
  weaponProperties?: readonly string[];
  /**
   * Дальность САМОГО оружия — для `weapon.rangeType`: у брошенного кинжала
   * атака дальнобойная, а оружие рукопашное
   */
  weaponRangeType?: 'melee' | 'ranged';
  /** Категория оружия — для `weapon.category` */
  weaponCategory?: string;
  /** Вид оружия — для `weapon.baseType` */
  weaponBaseType?: string;
  /** Удар — безоружный: для `attack.unarmed === true / false` */
  unarmedAttack?: boolean;
}

/**
 * Что известно об оружии для условий: свойства, дальность самого оружия,
 * категория, вид и признак безоружного удара.
 *
 * @param weapon - оружие броска или листа
 * @returns сведения об оружии
 */
export function buildWeaponConditionFacts(
  weapon: ConditionWeapon,
): WeaponConditionFacts {
  return {
    ...(weapon.weaponCategory ? { weaponCategory: weapon.weaponCategory } : {}),
    ...(weapon.baseType ? { weaponBaseType: weapon.baseType } : {}),
    weaponProperties: weapon.weaponProperties ?? [],
    weaponRangeType: weapon.sourceRangeType ?? weapon.rangeType,
    unarmedAttack: isUnarmedStrikeWeapon(weapon),
  };
}

/**
 * Выполняется ли часть условия о самом оружии.
 *
 * @param part - часть условия, обрезанная по краям
 * @param facts - сведения об оружии; у броска не оружием их нет
 * @returns ответ либо `undefined`, если часть не об оружии
 */
export function weaponConditionPartHolds(
  part: string,
  facts: WeaponConditionFacts,
): boolean | undefined {
  if (part === UNARMED_ATTACK_CONDITION) {
    return facts.unarmedAttack === true;
  }

  if (part === NOT_UNARMED_ATTACK_CONDITION) {
    return facts.unarmedAttack !== true;
  }

  const baseTypes = parseWeaponBaseTypeCondition(part);

  if (baseTypes) {
    return (
      facts.weaponBaseType !== undefined
      && baseTypes.includes(facts.weaponBaseType)
    );
  }

  const trait = parseWeaponTraitCondition(part);

  return trait ? weaponTraitHolds(trait, facts) : undefined;
}

/**
 * Есть ли у оружия категория, свойство или дальность из условия. Одна сверка
 * на бросок, разбор листа и замены свойств оружия.
 *
 * @param trait - категория, свойство или дальность
 * @param facts - сведения об оружии
 * @returns `true`, если совпадает
 */
export function weaponTraitHolds(
  trait: WeaponTraitCondition,
  facts: WeaponConditionFacts,
): boolean {
  if (trait.field === 'category') {
    return facts.weaponCategory === trait.value;
  }

  if (trait.field === 'property') {
    return facts.weaponProperties?.includes(trait.value) ?? false;
  }

  return facts.weaponRangeType === trait.value;
}

/**
 * Часть ли это условия о самом оружии.
 *
 * @param part - часть условия, обрезанная по краям
 * @returns `true` для частей об оружии и виде удара
 */
export function isWeaponConditionPart(part: string): boolean {
  return weaponConditionPartHolds(part, {}) !== undefined;
}

/**
 * Выполнены ли все части условия об оружии — для этого оружия.
 *
 * @param parts - части об оружии (собраны конвейером листа)
 * @param weapon - оружие листа
 * @returns `true`, если оружие подходит
 */
export function weaponMatchesConditionParts(
  parts: readonly string[],
  weapon: ConditionWeapon,
): boolean {
  const facts = buildWeaponConditionFacts(weapon);

  return parts.every((part) => weaponConditionPartHolds(part, facts) === true);
}
