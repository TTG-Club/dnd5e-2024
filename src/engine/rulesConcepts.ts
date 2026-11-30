/**
 * Базовые понятия правил D&D: характеристики, навыки, категории брони.
 *
 * Лист без импортов: на эти ключи опираются и типы листа персонажа
 * (`types.ts`), и сущности (`dndEntities.ts`), и классы (`classTypes.ts`).
 * Отдельный файл не даёт им замкнуться друг на друга по импортам типов.
 *
 * Это объявления самой системы: в ядре приложения понятий D&D нет, ядро
 * знает только нейтральные формы сущностей.
 */

/** Ключ характеристики D&D: сила, ловкость, телосложение, интеллект, мудрость, харизма */
export type AbilityType =
  | 'strength'
  | 'dexterity'
  | 'constitution'
  | 'intelligence'
  | 'wisdom'
  | 'charisma';

/** Ключ навыка D&D (акробатика, уход за животными, магия, атлетика и т. д.) */
export type SkillType =
  | 'acrobatics'
  | 'animalHandling'
  | 'arcana'
  | 'athletics'
  | 'deception'
  | 'history'
  | 'insight'
  | 'intimidation'
  | 'investigation'
  | 'medicine'
  | 'nature'
  | 'perception'
  | 'performance'
  | 'persuasion'
  | 'sleightOfHand'
  | 'stealth'
  | 'survival'
  | 'religion';

/** Категории, относящиеся к броне (имеют КД, модификаторы и т.д.) */
export type ArmorCategory = 'light' | 'medium' | 'heavy' | 'shield';
