/**
 * Справочники D&D, которые присылает сервер из папки данных системы.
 *
 * Приложение отдаёт справочник по ключу (`system:request-reference` →
 * `system:reference`): ключ — имя файла `<ключ>.json` в `data/`. Какие ключи
 * есть, знает только система — их список здесь. Приложение гарантирует у
 * записей только ключ и названия (`SystemReferenceEntry`); остальные поля —
 * форма D&D: здесь они проверяются запись за записью, и негодная запись
 * отбрасывается, не стирая соседние.
 *
 * @module systems/dnd5e/systemReferenceData
 */

import type { SourceDefinition } from '@vtt/shared';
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

/** Свойство оружия (`weapon-properties.json`): ключ — из словаря свойств D&D */
const weaponPropertySchema = z.object({
  ...ruleReferenceShape,
  key: z.enum(WEAPON_PROPERTIES),
});

/** Свойство снаряжения (`equipment-properties.json`): правило с описанием */
const equipmentPropertySchema = z.object({
  ...ruleReferenceShape,
  key: z.string().min(1),
});

/** Свойство инструмента (`tool-properties.json`): та же форма, что у снаряжения */
const toolPropertySchema = equipmentPropertySchema;

/**
 * Базовый вид оружия (`weapon-base-types.json`): категория, дальность, иконка,
 * необязательный оружейный приём и свойства
 */
const weaponBaseTypeSchema = z.object({
  ...referenceNamesShape,
  key: z.string().min(1),
  category: z.enum(WEAPON_CATEGORIES),
  rangeType: z.enum(WEAPON_RANGE_TYPES),
  icon: z.string(),
  mastery: z.string().optional(),
  properties: z.array(z.string()).optional(),
});

/** Тип урона (`damage-types.json`): ключ — из словаря типов урона D&D */
const damageTypeSchema = z.object({
  ...referenceNamesShape,
  key: z.string().refine(isDamageType),
});

/**
 * Запись из одного ключа и названий: категории оружия
 * (`weapon-categories.json`) и боеприпасы (`ammunition-types.json`)
 */
const namedReferenceSchema = z.object({
  ...referenceNamesShape,
  key: z.string().min(1),
});

/** Категория снаряжения (`equipment-categories.json`): доспех или нет */
const equipmentCategorySchema = z.object({
  ...referenceNamesShape,
  key: z.string().min(1),
  isArmor: z.boolean(),
});

/** Базовый вид доспеха (`armor-base-types.json`): категория и иконка */
const armorBaseTypeSchema = z.object({
  ...referenceNamesShape,
  key: z.string().min(1),
  category: z.string().min(1),
  icon: z.string(),
});

/** Книга-источник (`sources.json`): ключ, названия и аббревиатура */
const sourceDefinitionSchema = z.object({
  ...referenceNamesShape,
  key: z.string().min(1),
  abbreviation: z.string(),
});

/**
 * Ключи справочников D&D — имена файлов в `data/` без `.json`. Система
 * запрашивает их все при подключении.
 */
export const SYSTEM_REFERENCE_KINDS: readonly string[] = [
  'weapon-properties',
  'weapon-base-types',
  'damage-types',
  'weapon-categories',
  'ammunition-types',
  'sources',
  'equipment-categories',
  'equipment-properties',
  'armor-base-types',
  'tool-properties',
];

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

/** Справочник D&D после проверки: ключ и записи в форме стора системы */
export type SystemReference =
  | { kind: 'weapon-properties'; entries: WeaponPropertyDefinition[] }
  | { kind: 'weapon-base-types'; entries: WeaponBaseTypeDefinition[] }
  | { kind: 'damage-types'; entries: DamageTypeDefinition[] }
  | { kind: 'weapon-categories'; entries: WeaponCategoryDefinition[] }
  | { kind: 'ammunition-types'; entries: AmmunitionTypeDefinition[] }
  | { kind: 'sources'; entries: SourceDefinition[] }
  | { kind: 'equipment-categories'; entries: EquipmentCategoryDefinition[] }
  | { kind: 'equipment-properties'; entries: EquipmentPropertyDefinition[] }
  | { kind: 'armor-base-types'; entries: ArmorBaseTypeDefinition[] }
  | { kind: 'tool-properties'; entries: ToolPropertyDefinition[] };

/** Справочник, как его прислал сервер: ответ `system:reference` */
export interface ReceivedSystemReference {
  /** Ключ справочника из запроса */
  kind: string;
  /** Записи справочника — форма D&D ещё не проверена */
  entries: unknown;
}

/**
 * Проверяет справочник из ответа сервера.
 *
 * @param response - ответ `system:reference`
 * @returns справочник в форме D&D; `undefined` — ключ не из справочников D&D
 */
export function readSystemReference(
  response: ReceivedSystemReference,
): SystemReference | undefined {
  const { kind, entries } = response;

  switch (kind) {
    case 'weapon-properties':
      return {
        kind,
        entries: readReferenceList(entries, weaponPropertySchema),
      };
    case 'weapon-base-types':
      return {
        kind,
        entries: readReferenceList(entries, weaponBaseTypeSchema),
      };
    case 'damage-types':
      return { kind, entries: readReferenceList(entries, damageTypeSchema) };
    case 'weapon-categories':
      return {
        kind,
        entries: readReferenceList(entries, namedReferenceSchema),
      };
    case 'ammunition-types':
      return {
        kind,
        entries: readReferenceList(entries, namedReferenceSchema),
      };
    case 'sources':
      return {
        kind,
        entries: readReferenceList(entries, sourceDefinitionSchema),
      };
    case 'equipment-categories':
      return {
        kind,
        entries: readReferenceList(entries, equipmentCategorySchema),
      };
    case 'equipment-properties':
      return {
        kind,
        entries: readReferenceList(entries, equipmentPropertySchema),
      };
    case 'armor-base-types':
      return { kind, entries: readReferenceList(entries, armorBaseTypeSchema) };
    case 'tool-properties':
      return { kind, entries: readReferenceList(entries, toolPropertySchema) };
    default:
      return undefined;
  }
}
