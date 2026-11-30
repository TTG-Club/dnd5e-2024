/**
 * Проверка справочников системы, которые присылает сервер (`system:all-data`).
 *
 * Приложение пересылает записи справочников из папки данных системы как есть
 * и гарантирует у них только ключ и названия (`SystemReferenceEntry`).
 * Остальные поля — форма D&D: здесь они проверяются запись за записью, и
 * негодная запись отбрасывается, не стирая соседние.
 *
 * @module systems/dnd5e/systemReferenceData
 */

import type {
  AmmunitionTypeDefinition,
  ArmorBaseTypeDefinition,
  DamageTypeDefinition,
  EquipmentCategoryDefinition,
  EquipmentPropertyDefinition,
  ToolPropertyDefinition,
  WeaponBaseTypeDefinition,
  WeaponCategoryDefinition,
  WeaponPropertyDefinition,
} from '@vtt/shared/system/dnd.js';

import { z } from 'zod';

import {
  isDamageType,
  WEAPON_CATEGORIES,
  WEAPON_PROPERTIES,
  WEAPON_RANGE_TYPES,
} from '@vtt/shared/system/dnd.js';

/** Ключ и названия — общая часть всех записей справочников */
const referenceNamesShape = {
  name: z.string(),
  nameEn: z.string(),
};

/** Запись-правило со ссылкой на книгу и полным описанием */
const ruleReferenceShape = {
  ...referenceNamesShape,
  source: z.string(),
  description: z.string(),
};

const weaponPropertySchema = z.object({
  ...ruleReferenceShape,
  key: z.enum(WEAPON_PROPERTIES),
});

const equipmentPropertySchema = z.object({
  ...ruleReferenceShape,
  key: z.string().min(1),
});

const toolPropertySchema = equipmentPropertySchema;

const weaponBaseTypeSchema = z.object({
  ...referenceNamesShape,
  key: z.string().min(1),
  category: z.enum(WEAPON_CATEGORIES),
  rangeType: z.enum(WEAPON_RANGE_TYPES),
  icon: z.string(),
  mastery: z.string().optional(),
});

const damageTypeSchema = z.object({
  ...referenceNamesShape,
  key: z.string().refine(isDamageType),
});

const namedReferenceSchema = z.object({
  ...referenceNamesShape,
  key: z.string().min(1),
});

const equipmentCategorySchema = z.object({
  ...referenceNamesShape,
  key: z.string().min(1),
  isArmor: z.boolean(),
});

const armorBaseTypeSchema = z.object({
  ...referenceNamesShape,
  key: z.string().min(1),
  category: z.string().min(1),
  icon: z.string(),
});

/**
 * Читает список записей справочника: годные остаются, негодные отбрасываются.
 *
 * @param entries - записи, как их прислал сервер
 * @param schema - схема записи
 * @returns проверенные записи
 */
function readReferenceList<Entry>(
  entries: unknown,
  schema: z.ZodType<Entry, z.ZodTypeDef, unknown>,
): Entry[] {
  if (!Array.isArray(entries)) {
    return [];
  }

  return entries.flatMap((entry: unknown) => {
    const parsed = schema.safeParse(entry);

    return parsed.success ? [parsed.data] : [];
  });
}

/** Справочники D&D после проверки — в форме стора системы */
export interface SystemReferenceData {
  weaponProperties: WeaponPropertyDefinition[];
  weaponBaseTypes: WeaponBaseTypeDefinition[];
  damageTypes: DamageTypeDefinition[];
  weaponCategories: WeaponCategoryDefinition[];
  ammunitionTypes: AmmunitionTypeDefinition[];
  equipmentCategories: EquipmentCategoryDefinition[];
  equipmentProperties: EquipmentPropertyDefinition[];
  armorBaseTypes: ArmorBaseTypeDefinition[];
  toolProperties: ToolPropertyDefinition[];
}

/** Справочники, как их прислал сервер: поля ответа `system:all-data` */
export interface ReceivedSystemReferenceData {
  weaponProperties: unknown;
  weaponBaseTypes: unknown;
  damageTypes: unknown;
  weaponCategories: unknown;
  ammunitionTypes: unknown;
  equipmentCategories: unknown;
  equipmentProperties: unknown;
  armorBaseTypes: unknown;
  toolProperties: unknown;
}

/**
 * Проверяет справочники из ответа сервера.
 *
 * @param data - ответ `system:all-data`
 * @returns справочники в форме D&D
 */
export function readSystemReferenceData(
  data: ReceivedSystemReferenceData,
): SystemReferenceData {
  return {
    weaponProperties: readReferenceList(
      data.weaponProperties,
      weaponPropertySchema,
    ),
    weaponBaseTypes: readReferenceList(
      data.weaponBaseTypes,
      weaponBaseTypeSchema,
    ),
    damageTypes: readReferenceList(data.damageTypes, damageTypeSchema),
    weaponCategories: readReferenceList(
      data.weaponCategories,
      namedReferenceSchema,
    ),
    ammunitionTypes: readReferenceList(
      data.ammunitionTypes,
      namedReferenceSchema,
    ),
    equipmentCategories: readReferenceList(
      data.equipmentCategories,
      equipmentCategorySchema,
    ),
    equipmentProperties: readReferenceList(
      data.equipmentProperties,
      equipmentPropertySchema,
    ),
    armorBaseTypes: readReferenceList(data.armorBaseTypes, armorBaseTypeSchema),
    toolProperties: readReferenceList(data.toolProperties, toolPropertySchema),
  };
}
