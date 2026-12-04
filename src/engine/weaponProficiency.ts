/**
 * Ключи владения оружием в данных класса и даров и их разворот в конкретные
 * виды.
 *
 * Владение задаётся тремя видами ключей: категорией (`simple`, `martial`),
 * категорией со свойством (`martial:finesse` — воинское фехтовальное, так
 * владеет плут) и конкретным видом (`rapier`). Ключ по свойству на актёра
 * всегда ложится конкретными видами — и от мастера класса, и от даров черты,
 * предыстории, вида или умения, — поэтому проверке владения
 * (`resolveWeaponProficiency`) свойства знать не нужно.
 *
 * @module system/dnd/weaponProficiency
 */

import type {
  WeaponBaseTypeDefinition,
  WeaponCategory,
  WeaponProperty,
} from './dndEntities.js';

import {
  WEAPON_PROFICIENCY_PROPERTY_SEPARATOR,
  WEAPON_PROPERTY_PROFICIENCY_CATEGORY_LABELS,
  WEAPON_PROPERTY_PROFICIENCY_LABEL_SEPARATOR,
} from './consts.js';
import { WEAPON_CATEGORIES, WEAPON_PROPERTIES } from './dndEntities.js';
import weaponBaseTypeReference from './weapon-base-types.json';
import weaponPropertyReference from './weapon-properties.json';

/**
 * Базовый вид оружия в том объёме, который нужен развороту ключа. Категория —
 * строкой: так её отдаёт и разобранный справочник мира, и JSON системы.
 */
interface WeaponBaseTypeForProficiency {
  /** Ключ вида */
  key: WeaponBaseTypeDefinition['key'];
  /** Категория вида */
  category: string;
  /** Свойства вида */
  properties?: readonly string[];
}

// Множества строк, а не `includes` по кортежу: кортеж литералов не принимает
// произвольную строку, а приведение типа запрещено правилами репозитория
/** Ключи категорий оружия */
const WEAPON_CATEGORY_KEYS: ReadonlySet<string> = new Set(WEAPON_CATEGORIES);

/** Ключи свойств оружия */
const WEAPON_PROPERTY_KEYS: ReadonlySet<string> = new Set(WEAPON_PROPERTIES);

/** Названия свойств оружия по ключу — из справочника системы */
const WEAPON_PROPERTY_NAMES: ReadonlyMap<string, string> = new Map(
  weaponPropertyReference.map((property) => [property.key, property.name]),
);

/** Разобранный ключ владения «категория со свойством» */
export interface WeaponPropertyProficiency {
  /** Категория оружия */
  category: WeaponCategory;
  /** Ключ свойства оружия */
  property: WeaponProperty;
}

/**
 * Является ли строка категорией оружия.
 *
 * @param value - проверяемая строка
 * @returns `true` для `simple` и `martial`
 */
export function isWeaponCategory(value: string): value is WeaponCategory {
  return WEAPON_CATEGORY_KEYS.has(value);
}

/**
 * Является ли строка ключом свойства оружия из справочника.
 *
 * @param value - проверяемая строка
 * @returns `true`, если такое свойство есть в `weapon-properties`
 */
export function isWeaponProperty(value: string): value is WeaponProperty {
  return WEAPON_PROPERTY_KEYS.has(value);
}

/**
 * Похож ли ключ владения на «категорию со свойством» — по разделителю, без
 * проверки частей. Нужен, чтобы не выдать такой ключ сырой строкой, когда
 * свойство системе ещё неизвестно.
 *
 * @param key - ключ владения из данных класса
 * @returns `true`, если в ключе есть разделитель
 */
export function isWeaponPropertyProficiencyKey(key: string): boolean {
  return key.includes(WEAPON_PROFICIENCY_PROPERTY_SEPARATOR);
}

/**
 * Разбирает ключ владения вида `martial:finesse`.
 *
 * @param key - ключ владения из данных класса
 * @returns категория и свойство или `undefined`, если ключ другого вида либо
 *   его части системе неизвестны
 */
export function parseWeaponPropertyProficiencyKey(
  key: string,
): WeaponPropertyProficiency | undefined {
  const parts = key.split(WEAPON_PROFICIENCY_PROPERTY_SEPARATOR);

  if (parts.length !== 2) {
    return undefined;
  }

  const [category, property] = parts;

  if (!isWeaponCategory(category) || !isWeaponProperty(property)) {
    return undefined;
  }

  return { category, property };
}

/**
 * Собирает ключ владения «категория со свойством».
 *
 * @param category - категория оружия
 * @param property - ключ свойства оружия
 * @returns ключ вида `martial:finesse`
 */
export function buildWeaponPropertyProficiencyKey(
  category: WeaponCategory,
  property: WeaponProperty,
): string {
  return `${category}${WEAPON_PROFICIENCY_PROPERTY_SEPARATOR}${property}`;
}

/**
 * Разворачивает один ключ владения оружием в ключи базовых видов.
 *
 * - `simple` / `martial` — все виды категории;
 * - `martial:finesse` — виды категории с этим свойством; ключ с разделителем,
 *   который не разобрался или ни с чем не совпал, даёт пустой список, чтобы
 *   непонятная строка не легла во владения актёра;
 * - иначе — сам ключ: конкретный вид из справочника или вид, которого
 *   справочник не знает (оружие модуля), как и раньше.
 *
 * @param key - ключ владения из данных класса
 * @param baseTypes - справочник базовых видов оружия
 * @returns ключи базовых видов оружия
 */
export function expandWeaponProficiencyKey(
  key: string,
  baseTypes: readonly WeaponBaseTypeForProficiency[],
): string[] {
  if (isWeaponCategory(key)) {
    return baseTypes
      .filter((baseType) => baseType.category === key)
      .map((baseType) => baseType.key);
  }

  if (isWeaponPropertyProficiencyKey(key)) {
    const parsed = parseWeaponPropertyProficiencyKey(key);

    if (!parsed) {
      return [];
    }

    return baseTypes
      .filter(
        (baseType) =>
          baseType.category === parsed.category
          && (baseType.properties ?? []).includes(parsed.property),
      )
      .map((baseType) => baseType.key);
  }

  return [key];
}

/**
 * Разворачивает список ключей владения оружием (несколько ключей — «или») в
 * плоский список ключей базовых видов без повторов, в порядке справочника для
 * каждого ключа.
 *
 * @param keys - ключи владения из данных класса
 * @param baseTypes - справочник базовых видов оружия
 * @returns ключи базовых видов оружия без дубликатов
 */
export function expandWeaponProficiencyKeys(
  keys: readonly string[],
  baseTypes: readonly WeaponBaseTypeForProficiency[],
): string[] {
  const result = new Set<string>();

  for (const key of keys) {
    for (const baseTypeKey of expandWeaponProficiencyKey(key, baseTypes)) {
      result.add(baseTypeKey);
    }
  }

  return Array.from(result);
}

/**
 * Разворачивает в списке только ключи «категория со свойством», категории и
 * конкретные виды оставляя как есть.
 *
 * Так пишутся владения из даров (черта, предыстория, вид, умение класса):
 * категорию `simple` дары всегда клали на актёра целиком, и проверка владения
 * её понимает, а ключ `martial:finesse` лист не показал бы, окно владений
 * выбросило бы при сохранении, а проверка не узнала бы. Поэтому он ложится
 * конкретными видами — как у мастера класса. Справочник по умолчанию — свой,
 * системный: дары применяет движок, у которого справочника мира нет.
 *
 * @param keys - ключи владения оружием из даров
 * @param baseTypes - справочник базовых видов оружия
 * @returns ключи для записи на актёра без дубликатов
 */
export function expandWeaponPropertyProficiencies(
  keys: readonly string[],
  baseTypes: readonly WeaponBaseTypeForProficiency[] = weaponBaseTypeReference,
): string[] {
  const result = new Set<string>();

  for (const key of keys) {
    const expanded = isWeaponPropertyProficiencyKey(key)
      ? expandWeaponProficiencyKey(key, baseTypes)
      : [key];

    for (const baseTypeKey of expanded) {
      result.add(baseTypeKey);
    }
  }

  return Array.from(result);
}

/**
 * Подпись ключа «категория со свойством»: «Воинское: фехтовальное».
 *
 * @param key - ключ владения
 * @param propertyName - название свойства из справочника мира; нет — из
 *   справочника системы
 * @returns подпись или `undefined`, если ключ другого вида
 */
export function weaponPropertyProficiencyLabel(
  key: string,
  propertyName?: string,
): string | undefined {
  const parsed = parseWeaponPropertyProficiencyKey(key);

  if (!parsed) {
    return undefined;
  }

  const name =
    propertyName
    ?? WEAPON_PROPERTY_NAMES.get(parsed.property)
    ?? parsed.property;

  return [
    WEAPON_PROPERTY_PROFICIENCY_CATEGORY_LABELS[parsed.category],
    name.toLocaleLowerCase(),
  ].join(WEAPON_PROPERTY_PROFICIENCY_LABEL_SEPARATOR);
}

/**
 * Владеет ли персонаж видом оружия по своему списку владений.
 *
 * На листе владение лежит конкретными видами, но у старых листов и у даров
 * встречается и категория целиком (`simple`): её вид наследует из справочника.
 * Нужна флагу «только оружие, которым владеете» у выбора оружейного приёма —
 * приём берут для оружия, а не для другого приёма.
 *
 * @param weapons - владения оружием с листа
 * @param weaponKey - ключ базового вида оружия
 * @param baseTypes - справочник базовых видов; по умолчанию системный
 * @returns `true`, если вид есть в списке сам или своей категорией
 */
export function isProficientWithWeaponType(
  weapons: readonly string[],
  weaponKey: string,
  baseTypes: readonly WeaponBaseTypeForProficiency[] = weaponBaseTypeReference,
): boolean {
  if (weapons.includes(weaponKey)) {
    return true;
  }

  const category = baseTypes.find(
    (baseType) => baseType.key === weaponKey,
  )?.category;

  return category !== undefined && weapons.includes(category);
}
