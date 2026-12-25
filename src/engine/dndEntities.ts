/**
 * D&D 5e-сущности верхнего уровня (актор/существо/предмет/заклинание) и их
 * алиасы + спелл-структуры. Это D&D-ФОРМА сущностей — ядро с ней не работает
 * (у ядра нейтральные `BaseActor`/`BaseCreature`/`BaseGameItem`). Код системы
 * D&D импортит эти типы через субпуть `@vtt/shared/system/dnd.js`.
 *
 * Определения ПЕРЕЕХАЛИ СЮДА из `types/index.ts` (Ф3 A/X3) — теперь ядро типов
 * не зависит от system/dnd (движок правил приватен для системы).
 *
 * @module system/dnd/dndEntities
 */

import type {
  BaseActor,
  BaseCreature,
  BaseGameItem,
  CompendiumSeparator,
  DistanceUnit,
  EquipmentCategory,
  SourceDefinition,
} from '@vtt/shared';

import type { ActiveEffect, EffectUseArea } from './activeEffectTypes.js';
import type {
  BackgroundAbilityGrant,
  BackgroundEquipmentOption,
  BackgroundFeatGrant,
  BackgroundSkillGrant,
  BackgroundToolGrant,
} from './backgroundTypes.js';
import type { ClassDefinition, ClassKey } from './classTypes.js';
import type { DND_EQUIPMENT_CATEGORIES } from './consts.js';
import type { CreatureSystem } from './creatureTypes.js';
import type { FeatData } from './featTypes.js';
import type { SpeciesDefinition } from './speciesTypes.js';
import type {
  SaveDamageEffect,
  SpellAreaOfEffect,
  SpellCastingTimeUnit,
  SpellComponents,
  SpellDeliveryType,
  SpellDurationUnit,
  SpellSaveType,
  SpellScaling,
  SpellSchool,
  SpellTargetType,
} from './spellTypes.js';
import type { StartingEquipmentItem } from './startingEquipment.js';
import type {
  AbilityType,
  DamagePart,
  DamageType,
  DnDActorSystem,
  DnDCustomBonus,
} from './types.js';

// ── Понятия предметов D&D: оружие, доспехи, инструменты, особенности ──────
// Свои объявления системы. Справочники из `data/` ядро присылает как есть
// (`system:reference`), их форму проверяет `systemReferenceData` по этим типам.

/** Категория инструмента D&D 5e */
export type ToolCategory = 'artisan' | 'gaming' | 'musical' | 'other';

/** Режим учёта владения инструментом */
export type ToolProficiencyMode =
  'auto' | 'none' | 'half' | 'proficient' | 'expertise';

/** Определение свойства инструмента */
export interface ToolPropertyDefinition {
  key: string;
  name: string;
  nameEn: string;
  source: string;
  description: string;
}

export type { ArmorCategory } from './rulesConcepts.js';

/** Категории оружия D&D 5e — ключи справочника `weapon-categories` */
export const WEAPON_CATEGORIES = ['simple', 'martial'] as const;

/** Категория оружия D&D 5e */
export type WeaponCategory = (typeof WEAPON_CATEGORIES)[number];

/** Типы дальности оружия */
export const WEAPON_RANGE_TYPES = ['melee', 'ranged'] as const;

/** Тип дальности оружия */
export type WeaponRangeType = (typeof WEAPON_RANGE_TYPES)[number];

/** Свойства оружия D&D 5e — ключи справочника `weapon-properties` */
export const WEAPON_PROPERTIES = [
  'ammunition',
  'finesse',
  'heavy',
  'light',
  'loading',
  'reach',
  'special',
  'thrown',
  'two-handed',
  'versatile',
  'range',
  'reload',
  'burst-fire',
  'adamantine',
  'magical',
] as const;

/** Свойство оружия D&D 5e */
export type WeaponProperty = (typeof WEAPON_PROPERTIES)[number];

/** Тип боеприпаса D&D 5e */
export type AmmunitionType =
  'arrows' | 'bolts' | 'bullets' | 'blowgun-needles' | 'sling-bullets';

/**
 * Режим учёта бонуса мастерства для оружия.
 *
 * - `auto` — автоматически: проверяет владение актёра по baseType
 * - `always` — всегда учитывать бонус мастерства
 * - `never` — никогда не учитывать бонус мастерства
 */
export type WeaponProficiencyMode = 'auto' | 'always' | 'never';

/** Определение свойства оружия (SRD / модуль) */
export interface WeaponPropertyDefinition {
  /** Уникальный ключ (совпадает с WeaponProperty) */
  key: WeaponProperty;
  /** Русское название */
  name: string;
  /** Английское название */
  nameEn: string;
  /** Источник (PHB, DMG, модуль) */
  source: string;
  /** Полное описание правила */
  description: string;
}

/** Определение свойства снаряжения (SRD / модуль) */
export interface EquipmentPropertyDefinition {
  /** Уникальный ключ (напр. 'adamantine', 'magical') */
  key: string;
  /** Русское название */
  name: string;
  /** Английское название */
  nameEn: string;
  /** Источник (PHB, DMG, модуль) */
  source: string;
  /** Полное описание правила */
  description: string;
}

/** Определение базового типа оружия (SRD / модуль) */
export interface WeaponBaseTypeDefinition {
  /** Уникальный ключ (напр. 'longsword', 'dagger') */
  key: string;
  /** Русское название */
  name: string;
  /** Английское название */
  nameEn: string;
  /** Категория: простое или воинское */
  category: WeaponCategory;
  /** Тип боя: ближний или дальний */
  rangeType: WeaponRangeType;
  /** Ключ оружейного приёма этого вида оружия */
  mastery?: string;
  /**
   * Свойства вида так, как их записала книга вида на сайте (ключи
   * `weapon-properties`). По ним разворачивается владение «по свойству»
   * (`martial:finesse` у плута).
   * Необязательно: вид из модуля без свойств такому владению просто не
   * подходит.
   */
  properties?: string[];
}

/** Определение типа урона (SRD / модуль) */
export interface DamageTypeDefinition {
  /** Уникальный ключ (совпадает с DamageType) */
  key: DamageType;
  /** Русское название */
  name: string;
  /** Английское название */
  nameEn: string;
}

/** Определение категории оружия (SRD / модуль) */
export interface WeaponCategoryDefinition {
  /** Уникальный ключ (совпадает с WeaponCategory) */
  key: string;
  /** Русское название */
  name: string;
  /** Английское название */
  nameEn: string;
}

/** Определение категории снаряжения (SRD / модуль) */
export interface EquipmentCategoryDefinition {
  /** Уникальный ключ категории снаряжения */
  key: string;
  /** Русское название */
  name: string;
  /** Английское название */
  nameEn: string;
  /** Является ли бронёй (у брони есть КД, профициентность и т.д.) */
  isArmor: boolean;
}

/** Определение базового типа доспеха (SRD / модуль) */
export interface ArmorBaseTypeDefinition {
  /** Уникальный ключ (напр. 'leather', 'chain-mail') */
  key: string;
  /** Русское название */
  name: string;
  /** Английское название */
  nameEn: string;
  /** Категория снаряжения */
  category: EquipmentCategory;
  /** Иконка Tabler */
  icon: string;
}

/** Определение типа боеприпаса (SRD / модуль) */
export interface AmmunitionTypeDefinition {
  /** Уникальный ключ (совпадает с AmmunitionType) */
  key: string;
  /** Русское название */
  name: string;
  /** Английское название */
  nameEn: string;
}

/** Особенность персонажа (от вида, класса, черты, предыстории и т. п.) с описанием и уровнем получения */
export interface Feature {
  id: string;
  name: string;
  /** Английское название */
  nameEn?: string;
  description: string;
  /** Уровень, на котором получена особенность */
  level?: number;
  /** Тип особенности для вывода в UI (напр. 'Вид', 'Класс', 'Черта') */
  featureType?:
    'species' | 'class' | 'subclass' | 'feat' | 'background' | 'custom';
  /** Ключ источника из справочника sources.json (напр. 'phb', 'dmg') */
  sourceKey?: string;
  /** Принадлежит ли к System Reference Document (SRD) */
  isSRD?: boolean;
  /**
   * Происхождение выданной актёру особенности — имя класса/вида, который её
   * предоставил (напр. «Волшебник» или «Волшебник — Школа воплощения»). По нему
   * удаление класса/вида находит и снимает свои особенности. Не путать с
   * источником-книгой (его несёт `sourceKey`).
   */
  grantedBy?: string;
  /** Можно ли выбрать черту повторно */
  repeatable?: boolean;
  /** Текст с пояснением условий повторного выбора */
  repeatableText?: string;
  /**
   * ID заклинаний компендиума, которые особенность/черта предоставляет
   * автоматически. Такие заклинания всегда подготовлены и не тратят
   * лимит ручного выбора.
   */
  grantedSpells?: string[];
}

/**
 * Существо (NPC) D&D 5e — наследует нейтральную базу `BaseCreature` и добавляет
 * D&D-специфичную форму: `system: CreatureSystem` и корневые коллекции.
 */
export interface DnDCreature extends BaseCreature {
  /** Системные данные D&D 5e */
  system: CreatureSystem;
  /**
   * Заклинания существа (D&D 2024). Хранятся на верхнем уровне (как у
   * `DnDActor.spells`); параметры заклинательства (плоский DC/бонус атаки,
   * характеристика) — в `system.spellcasting`. Существа не тратят ячейки —
   * у каждого заклинания свои заряды `uses` с откатом от отдыха.
   */
  spells?: Spell[];
  /**
   * Инвентарь существа. Корневая коллекция — как `spells` и как `equipment`
   * актёра: движок снаряжения читает оба листа одним кодом.
   *
   * Статблок при этом остаётся источником истины боя: надетое НЕ порождает
   * действие в статблоке и НЕ трогает класс доспеха, пока мастер не выбрал
   * расчёт КД «от снаряжения» (`system.armorClass.calculation === 'default'`).
   */
  equipment?: DnDGameItem[];
  /** Активные эффекты, примененные непосредственно к существу */
  activeEffects?: ActiveEffect[];
}
/**
 * Категория снаряжения D&D 2024 — список системы, единственный его источник.
 *
 * Ядро категорию не проверяет и хранит строкой: его тип `EquipmentCategory`
 * открыт для любых ключей (VTTG 0.9.641), а перечисленные там литералы —
 * подсказки редактора, не контракт. Поэтому список свой
 * (`DND_EQUIPMENT_CATEGORIES`), и новая категория («Зелье») добавляется без
 * оглядки на ядро.
 */
export type DnDEquipmentCategory = (typeof DND_EQUIPMENT_CATEGORIES)[number];

/**
 * Кто выдал предмет стартовым снаряжением: класс или предыстория персонажа.
 * Вид снаряжения не выдаёт.
 */
export interface ItemGrantSource {
  kind: 'class' | 'background';
  /** Ключ записи-источника: класса или предыстории */
  key: string;
}

/**
 * Предмет D&D 5e — наследует нейтральную базу `BaseGameItem` и добавляет
 * D&D-специфичную форму (оружие, снаряжение, черты, инструменты, предыстории,
 * заклинания, виды, классы). Зеркало `DnDActor`/`DnDCreature`. Ядро с этим
 * типом не работает — только код системы.
 */
export interface DnDGameItem extends BaseGameItem {
  /**
   * Активные эффекты предмета в D&D-форме.
   *
   * Сужение поля базы: ядро хранит эффекты опаково (`BaseActiveEffect` —
   * `changes: unknown[]`, `flags: string[]`), потому что их содержимое
   * определяет система. Здесь оно определено, и UI системы читает `changes`
   * и `flags` напрямую. Без этого сужения любой `item.activeEffects`,
   * переданный в D&D-компонент, ловил бы `unknown[]` вместо `EffectChange[]`.
   *
   * Зеркало такого же сужения у `DnDActor`/`DnDCreature`.
   */
  activeEffects?: ActiveEffect[];
  /** Универсальное оружие держится двумя руками (только для versatile) */
  twoHandedGrip?: boolean;
  /**
   * Оружие держат во второй руке: им наносят дополнительную атаку свойства
   * «Лёгкое», и положительный модификатор характеристики в её урон не идёт
   */
  offHand?: boolean;
  /**
   * Кем предмет выдан стартовым снаряжением. По этой пометке окно удаления
   * класса или предыстории предлагает забрать выданное. Поля нет у предметов,
   * добытых иначе, и у выданных до его появления.
   */
  grantedBy?: ItemGrantSource;
  // --- Weapon-specific (только для type === 'weapon') ---
  /** Базовый тип оружия (напр. 'longsword', 'dagger') */
  baseType?: string;
  /** Категория оружия */
  weaponCategory?: WeaponCategory;
  /** Оружейный приём (weapon mastery) */
  mastery?: string;
  /** Тип дальности */
  rangeType?: WeaponRangeType;
  /**
   * Дальность самого оружия, когда копия атакует другим видом
   * (`withWeaponAttackKind`: брошенный кинжал — атака дальнобойная, оружие
   * рукопашное). Есть только у копии броска, в инвентарь не пишется: по ней
   * работает условие «дальнобойное оружие» Скрытой атаки
   */
  sourceRangeType?: WeaponRangeType;
  /**
   * Части урона/лечения оружия — единый со заклинаниями движок урона.
   * Источник истины для боевой механики оружия (формулы, типы, условия,
   * лечение, versatile-альтернатива). Заменяет легаси `damageDice`/`damageType`.
   */
  damageParts?: DamagePart[];
  /** Свойства оружия */
  weaponProperties?: WeaponProperty[];
  /** Досягаемость оружия (в футах, по умолчанию 5) */
  reach?: number;
  /** Дальность (только для ranged/thrown) */
  range?: { normal: number; long?: number };
  /** Особое описание (для свойства special) */
  special?: string;
  /**
   * Тип боеприпаса: у оружия со свойством «Боеприпасы» — чем оно стреляет, у
   * расходуемого предмета — каким оружием им стреляют. Нужен только
   * автоподбору, пока оружие не заряжено (стрелы из компендиума)
   */
  ammunitionType?: AmmunitionType;
  /**
   * Чем заряжено оружие со свойством «Боеприпасы»: id расходуемого предмета
   * того же инвентаря. Нет или предмета больше нет — боеприпас подбирается
   * по типу
   */
  loadedAmmunitionId?: string;
  /**
   * Магический бонус боеприпаса, которым оружие стреляет. Есть только у оружия
   * выстрела (`withAmmunition`), в инвентарь не пишется: к атаке и урону идёт
   * отдельной строкой разбора, не смешиваясь с бонусом самого оружия
   */
  ammunitionBonus?: number;
  // --- Поля атаки (бывший Action) ---
  /**
   * Характеристика для броска атаки. Поля нет — характеристика по правилам:
   * дальнобойное от Ловкости, рукопашное от Силы, фехтовальное — бо́льшая
   * из двух.
   */
  attackAbility?: AbilityType;
  /** Режим учёта бонуса мастерства (auto / always / never) */
  proficiencyMode?: WeaponProficiencyMode;
  /** Дополнительный бонус к атаке */
  attackBonus?: number;
  /**
   * Характеристика, чей модификатор идёт в урон. Поля нет — та же, что у атаки
   * (как по правилам); `none` — урон без прибавки характеристики.
   */
  damageAbility?: AbilityType | 'none';
  /** Дополнительный бонус к урону — пара к {@link attackBonus} */
  damageBonus?: number;
  /**
   * Свои прибавки к броску атаки этим оружием сверх правил (умение, домашнее
   * правило). Считаются наравне с остальными слагаемыми атаки.
   */
  attackCustomBonuses?: DnDCustomBonus[];
  /** Свои прибавки к урону этим оружием сверх правил */
  damageCustomBonuses?: DnDCustomBonus[];
  /**
   * Тип спасброска оружия (для оружия, заставляющего цель совершить спасбросок).
   * `none`/undefined — обычная атака с броском попадания.
   */
  saveType?: SpellSaveType;
  /** Что происходит с уроном оружия при спасброске */
  saveEffect?: SaveDamageEffect;
  /** Единица измерения расстояния для оружия (по умолчанию ft) */
  distanceUnit?: DistanceUnit;
  // --- Equipment-specific (только для type === 'equipment') ---
  /** Категория снаряжения (лёгкий доспех, средний, тяжёлый, щит, кольцо, жезл...) */
  equipmentCategory?: DnDEquipmentCategory;
  /** Базовый класс доспеха (для щита — бонус к КД, напр. 2) */
  baseArmorAC?: number;
  /** Максимальный бонус Ловкости к КД (null = без ограничений) */
  maxDexBonus?: number | null;
  /** Помеха на проверки Скрытности */
  stealthDisadvantage?: boolean;
  /** Минимальное значение Силы для ношения */
  strengthRequirement?: number;
  // --- Общие свойства экипировки ---
  /** Адамантиновый предмет */
  isAdamantine?: boolean;
  /** Магический предмет */
  isMagical?: boolean;
  /** Фокусирующий предмет (заклинательная фокусировка) */
  isFocus?: boolean;
  /** Тип настройки магического предмета (none / required / optional) */
  magicAttunement?: 'none' | 'required' | 'optional';
  /** Настроен ли магический предмет на персонажа */
  isAttuned?: boolean;
  /** Магический бонус (+1, +2, +3...) — к атаке/урону для оружия, к КД для брони */
  magicBonus?: number;
  /**
   * Заряды предмета (жезл, посох, амулет с ограниченным числом применений).
   * Отсутствует — предмет применяется без ограничений. См. {@link ItemUses}.
   */
  uses?: ItemUses;
  /**
   * Расходуемый предмет (зелье, свиток, стрела): применение тратит единицу
   * количества, на нуле предмет остаётся в инвентаре закончившимся.
   */
  consumable?: boolean;
  /**
   * Магия предмета работает, пока он просто в инвентаре, без отметки «надет»:
   * Камень удачи, Клинок удачи. Нет — эффекты включает отметка «надет».
   */
  activeWhenCarried?: boolean;
  /**
   * Предмет — контейнер (рюкзак, мешок, сундук, Сумка хранения): в него можно
   * складывать другие предметы. Нет поля — обычный предмет. См. {@link ItemContainer}.
   */
  container?: ItemContainer;
  /**
   * Состав набора («Набор путешественника»): что в нём лежит. Есть поле —
   * предмет открывается как мешок, и при первом открытии состав ложится
   * внутрь, а поле снимается. Читать через `readKitContents`.
   */
  contents?: StartingEquipmentItem[];
  // --- Feature-specific (только для type === 'feat') ---
  /** Можно ли выбрать черту повторно */
  repeatable?: boolean;
  /** Текст с пояснением условий повторного выбора */
  repeatableText?: string;
  /**
   * Полные «грант»-данные черты (владения, языки, защиты, повышение
   * характеристик, предусловия, выдаваемые заклинания). Хранится во вложенном
   * блобе по аналогии со `speciesData`; переносится на актора при применении
   * черты. См. {@link FeatData}.
   */
  featData?: FeatData;
  // --- Tool-specific (только для type === 'tool') ---
  /** Категория инструмента */
  toolCategory?: ToolCategory;
  /** Базовый тип инструмента (напр. 'thieves-tools', 'herbalism-kit') */
  baseToolType?: string;
  /** Бонус инструмента (числовой модификатор к проверкам) */
  toolBonus?: number;
  /** Характеристика для проверки инструмента */
  toolAbility?: AbilityType;
  /** Режим владения инструментом */
  toolProficiencyMode?: ToolProficiencyMode;
  // --- Background-specific (только для type === 'background') ---
  /**
   * Машинный ключ предыстории (как у видов/классов). Провенанс выданных
   * предысторией даров на акторе строится как `background:<key>`, поэтому
   * ключ обязателен для корректного применения и отката. Генерируется из
   * английского названия при создании в панели «Предметы».
   */
  key?: string;
  /** Повышение характеристик от предыстории */
  abilityGrant?: BackgroundAbilityGrant;
  /** Владение навыками от предыстории */
  skillGrant?: BackgroundSkillGrant;
  /** Владение инструментами от предыстории */
  toolGrant?: BackgroundToolGrant;
  /** Черта, даруемая предысторией */
  featGrant?: BackgroundFeatGrant;
  /** Стартовое снаряжение предыстории */
  equipmentOptions?: BackgroundEquipmentOption[];
  // --- Spell-specific (только для type === 'spell') ---
  /** Специфические данные заклинания (компоненты, ячейки, уровни и т.д.) */
  spellData?: Spell;
  // --- Species-specific (только для type === 'species') ---
  /**
   * Полное определение вида (тип существа, размеры, скорость, дары,
   * особенности). Совместимо с SpeciesDefinition компендиума — этот же
   * объект перетаскивается на лист актёра и кормит мастер настройки вида.
   */
  speciesData?: SpeciesDefinition;
  // --- Class-specific (только для type === 'class') ---
  /**
   * Полное определение класса (кость хитов, владения, прогрессия по уровням,
   * особенности, подклассы, счётчики, заклинательство). Совместимо с
   * ClassDefinition компендиума — этот же объект перетаскивается на лист
   * актёра и кормит мастер настройки класса (ClassSetupWizard). Хранится в
   * блобе по аналогии со `speciesData`. Идентичность класса живёт в
   * `classData.key`, поле верхнего уровня `DnDGameItem.key` для класса не нужно.
   */
  classData?: ClassDefinition;
}
/**
 * Элемент данных компедиума — предмет или разделитель секции.
 * Дискриминируется по полю `type`: 'separator' vs 'weapon' и т.д.
 */
export type CompendiumEntry = DnDGameItem | CompendiumSeparator;
/**
 * Тир масштабирования заговора по уровню заклинателя.
 *
 * Начиная с уровня `level`, урон/лечение заговора задаётся ПОЛНЫМ набором частей
 * `parts` (целиком заменяет базовые `damageParts` заклинания). Это позволяет на
 * высоких уровнях не только увеличить кости, но и сменить тип урона, добавить
 * новую часть или условное лечение. Тиры сортируются по `level`; при касте
 * выбирается тир с наибольшим `level ≤` уровня заклинателя (ниже первого тира —
 * базовые `damageParts`).
 */
export interface CantripScalingTier {
  /** Минимальный уровень заклинателя, с которого действует этот набор частей */
  level: number;
  /** Полный набор частей урона/лечения на этом уровне (заменяет базовые) */
  parts: DamagePart[];
}
/**
 * Порог числа снарядов заговора по уровню персонажа.
 */
export interface ProjectileCountTier {
  /** Минимальный уровень персонажа, с которого действует это число снарядов */
  level: number;
  /** Полное число снарядов начиная с этого уровня (заменяет базовое) */
  count: number;
}
/**
 * Снарядный режим заклинания (Волшебная стрела, Мистический заряд, Палящий
 * луч): каждый снаряд — отдельный бросок урона (и отдельный бросок атаки,
 * если заклинание атакующее — см. `getSpellAttackType`), снаряды
 * распределяются по целям до броска.
 *
 * Инвариант: `damageParts` заклинания описывают урон ОДНОГО снаряда —
 * масштабирование снарядных заклинаний растит ЧИСЛО снарядов, а не кости.
 * Нужен ли бросок атаки на каждый снаряд, здесь не дублируется: это выводится
 * из `deliveryType`/`autoHit` самого заклинания.
 */
export interface SpellProjectiles {
  /** Базовое число снарядов (на базовом круге / до первого порога уровня) */
  count: number;
  /** Дополнительные снаряды за каждый круг ячейки выше базового (уровневые заклинания) */
  perSlotLevel?: number;
  /** Пороги уровня персонажа → полное число снарядов (заговоры) */
  countByCharacterLevel?: ProjectileCountTier[];
  /**
   * Распределение снарядов по целям при касте:
   * - не задано — свободно, в одну цель или в несколько (Палящий луч,
   *   Волшебная стрела: «в 1 цель или в несколько»);
   * - `'single'` — за каст выбирается ровно ОДНА цель, все снаряды летят в
   *   неё (хоумбрю-вариации «все лучи в одного»);
   * - `'distinct'` — каждый снаряд строго в свою цель (Цепная молния,
   *   Молитва исцеления, Множественное лечащее слово).
   */
  targetDistribution?: 'single' | 'distinct';
}
/**
 * Способ восстановления зарядов заклинания.
 * - `atWill` — без лимита (заклинание «по желанию», заряды не тратятся);
 * - `shortRest` — заряды восстанавливаются после короткого отдыха;
 * - `longRest` — заряды восстанавливаются после продолжительного отдыха.
 */
export type SpellUsesRecovery = 'atWill' | 'shortRest' | 'longRest';
/**
 * Заряды использования заклинания (для врождённых/расовых заклинаний и
 * заклинаний существ, не тратящих ячейки). При `recovery === 'atWill'`
 * заряды не расходуются.
 */
export interface SpellUses {
  /** Максимум зарядов */
  max: number;
  /** Текущее число зарядов */
  current: number;
  /** Способ восстановления зарядов */
  recovery: SpellUsesRecovery;
}
/**
 * Способ восстановления зарядов предмета.
 *
 * - `dawn` — «на рассвете»: самая частая формулировка у магических предметов;
 * - `shortRest` — после короткого отдыха;
 * - `longRest` — после продолжительного отдыха;
 * - `manual` — только вручную (заряды не возвращает ни отдых, ни рассвет).
 *
 * Рассвет откатывается **вместе с продолжительным отдыхом**: отдельного счётчика
 * игрового времени в листе нет, а продолжительный отдых — единственное событие,
 * которое в партии стабильно совпадает с наступлением утра. Предмет, заряды
 * которого должны вернуться строго по календарю, ставится на `manual`.
 */
export type ItemUsesRecovery = 'dawn' | 'shortRest' | 'longRest' | 'manual';
/**
 * Контейнер: что предмет вмещает. Само содержимое лежит не в предмете, а в
 * хранилище ядра (`storageId`), поэтому здесь только правила D&D — вместимость
 * и «содержимое не весит».
 */
export interface ItemContainer {
  /**
   * Сколько фунтов влезает внутрь (рюкзак — 30, Сумка хранения — 500). Нет —
   * вместимость не ограничена.
   */
  capacityWeight?: number;
  /**
   * Содержимое не добавляет веса носителю (Сумка хранения, Удобный рюкзак
   * Хеварда): в нагрузку идёт только вес самого контейнера.
   */
  weightless?: boolean;
}

/**
 * Заряды магического предмета (жезл на 7 зарядов, амулет на 3 применения).
 *
 * Отдельный тип от {@link SpellUses}: у предмета нет режима «по желанию», зато
 * есть рассвет, возврат броском (`formula`) и расход больше одного заряда за
 * применение (`cost`).
 */
export interface ItemUses {
  /** Максимум зарядов */
  max: number;
  /** Текущее число зарядов */
  current: number;
  /** Способ восстановления зарядов */
  recovery: ItemUsesRecovery;
  /**
   * Формула возврата зарядов («1к6+4»). Пусто — восстанавливается до максимума.
   * Результат броска прибавляется к текущему остатку, но не выше `max`.
   */
  formula?: string;
  /** Сколько зарядов тратит одно применение (по умолчанию 1) */
  cost?: number;
}
/** Что, кроме заклинания, разыгрывается путём заклинания */
export type SpellRollSource = 'weapon' | 'creatureAction' | 'item' | 'effect';

/** Чем выдано заклинание листу: умением класса, видом, предысторией, чертой */
export type SpellGrantKind = 'class' | 'species' | 'background' | 'feat';

/**
 * Отметка «Подготавливать не нужно», которую записи листа дала чужая выдача:
 * домен выдал заклинание, уже выбранное игроком. Запись остаётся за прежним
 * источником — иначе откат выдачи унёс бы её с листа, — а отметка помнит, кто
 * её дал и что вернуть, когда дававших не останется.
 */
export interface SpellBorrowedPreparation {
  /** Названия умений, давших отметку: тем же ключом выдача и снимается */
  sources: string[];
  /** Была ли запись подготовлена до отметки — к этому она вернётся */
  wasPrepared: boolean;
}

/**
 * Связь «без ячейки за счёт ресурса», которую записи листа дала чужая выдача:
 * «Удар паладина» выдал «Божественную кару», уже лежащую на листе из списка
 * класса. Запись остаётся за прежним источником, а связь помнит, кто её дал, —
 * с этим умением она и снимается.
 */
export interface SpellBorrowedFreeCast {
  /** Название умения, давшего связь: тем же ключом выдача и снимается */
  featureName: string;
  /** Ключ счётчика листа (`system.classCounters[].counterKey`) */
  counterKey: string;
}

export interface Spell {
  id: string;
  name: string;
  /** Английское название */
  nameEn?: string;
  /** Своя картинка: путь файла мира или адрес в интернете; нет — значок */
  image?: string;
  /** Круг заклинания (0 = заговор, 1-9 = круги) */
  level: number;
  /** Школа магии */
  school: SpellSchool;
  // --- Время сотворения ---
  /** Количество единиц времени */
  castingTimeValue: number;
  /** Единица времени */
  castingTimeUnit: SpellCastingTimeUnit;
  /** Условие реакции (если castingTimeUnit === 'reaction') */
  reactionTrigger?: string;
  // --- Компоненты ---
  components: SpellComponents;
  // --- Дистанция ---
  /** Дальность в единицах (0 = на себя) */
  range: number;
  /** Единица дистанции */
  rangeUnit: DistanceUnit;
  /** Специальная дистанция (напр. "Касание", "На себя") */
  rangeSpecial?: string;
  // --- Длительность ---
  /** Количество единиц длительности */
  durationValue: number;
  /** Единица длительности */
  durationUnit: SpellDurationUnit;
  /** Требуется ли концентрация */
  concentration: boolean;
  /** Может ли быть выполнено как ритуал */
  ritual: boolean;
  // --- Область воздействия ---
  /** Область воздействия (если null — заклинание одиночной цели) */
  areaOfEffect?: SpellAreaOfEffect;
  /**
   * Области вариантов применения по id эффекта — только у псевдо-заклинания
   * применения (`buildUseSpell`), в данные не пишется. Шаблон ставят по
   * области ВЫБРАННОГО варианта: у «луча» камня сияния области нет, у
   * «вспышки» — конус
   */
  useEffectAreas?: Record<string, EffectUseArea>;
  // --- Цели ---
  /** Тип цели */
  targetType: SpellTargetType;
  /**
   * Максимальное число разных целей эффекта (Благословение: 3). Пишется только
   * при значении больше 1 и только у заклинаний БЕЗ `projectiles` (у
   * снарядных число целей определяют снаряды и их `targetDistribution`).
   */
  targetCount?: number;
  // --- Боевая механика ---
  /** Тип совершения (дальнобойная/рукопашная/на себя/касание) */
  deliveryType: SpellDeliveryType;
  /**
   * Части урона/лечения заклинания. Единственный источник истины для боевой
   * механики (legacy-поля `damageFormula`/`damageType`/`isHealing` удалены).
   */
  damageParts?: DamagePart[];
  /** Автоматическое попадание (без броска и спасброска, напр. Волшебная стрела) */
  autoHit?: boolean;
  /**
   * Снарядный режим: каждый снаряд — отдельный бросок урона (и атаки, если
   * заклинание атакующее), снаряды распределяются по целям. `damageParts`
   * описывают урон одного снаряда. Единственный источник истины снарядности
   * (`targetCount` задаёт число разных целей эффекта, а не снаряды).
   */
  projectiles?: SpellProjectiles;
  /** Тип спасброска (какой спасбросок должна совершить цель) */
  saveType: SpellSaveType;
  /** Что происходит с уроном при спасброске */
  saveEffect?: SaveDamageEffect;
  /**
   * Цель не получает прибавку за укрытие наполовину и на три четверти — ни к
   * спасброску, ни к КД («Священное пламя»). Полное укрытие действует
   */
  ignoresCover?: boolean;
  /** Характеристика для броска атаки заклинанием */
  attackAbility?: AbilityType;
  /**
   * Характеристика записи справочника: у заклинания, которое считается не от
   * класса, а от своей характеристики (хоумбрю и заклинания от черт), её задаёт
   * сам компендиум. Слабее {@link attackAbility}: та — переопределение на листе,
   * и её ставит игрок, а эта приезжает вместе с записью.
   */
  spellcastingAbility?: AbilityType;
  /** Дополнительный бонус к атаке заклинанием */
  attackBonus?: number;
  /**
   * Своя Сл спасброска заклинания — не зависит от заклинателя: заклинание из
   * жезла, свитка или предмета («Жезл огненных шаров» — Сл 15). Не задана — Сл
   * считается от заклинателя. Действует на спасбросок самого заклинания, на Сл 0
   * его эффектов и на зону на месте шаблона.
   */
  saveDC?: number;
  // --- Масштабирование ---
  /** Масштабирование при усилении на высших кругах */
  scaling?: SpellScaling;
  /**
   * Поуровневые тиры масштабирования заговора: на каждом пороге уровня — полный
   * набор частей урона/лечения, заменяющий базовые `damageParts`. Источник
   * истины для масштабирования заговоров (авто-умножение кубиков отключено).
   */
  cantripScalingTiers?: CantripScalingTier[];
  // --- Описание и мета ---
  description: string;
  /** Описание на высших кругах */
  higherLevelDescription?: string;
  /** Активные эффекты, накладываемые заклинанием */
  activeEffects?: ActiveEffect[];
  /**
   * Из чего собран бросок, если это не заклинание: удар оружием, действие
   * существа и применение предмета идут тем же путём псевдо-заклинанием. У
   * настоящего заклинания поля нет — от этого зависят флаги «против
   * заклинаний».
   */
  rollSource?: SpellRollSource;
  /**
   * Удар оружием: атакующий владеет приёмом этого оружия. Читает условие
   * наложения `source.weaponMastery`.
   */
  weaponMastery?: boolean;
  // --- Использование ---
  /**
   * Заряды использования с откатом от отдыха (врождённые/расовые заклинания,
   * заклинания существ). Если не задано — заклинание тратит ячейки (актор) или
   * считается «по желанию» (существо).
   */
  uses?: SpellUses;
  /** Подготовлено ли заклинание (для классов с подготовкой) */
  prepared?: boolean;
  /** Всегда подготовлено (например, сигнатурные от подкласса) */
  alwaysPrepared?: boolean;
  /**
   * Ключ счётчика листа (`system.classCounters[].counterKey`), за счёт
   * которого заклинание можно наложить без ячейки базовым кругом. Ставит выдача
   * записи (`GrantedSpellRef.freeCastCounter`); нет — только ячейками.
   */
  freeCastCounter?: string;
  /**
   * Название умения, которое автоматически предоставило заклинание
   * (напр. «Избранный враг»). Заполняется при выдаче через `grantedSpells`
   * и используется для отображения источника и отката при замене источника.
   */
  grantedByFeature?: string;
  /**
   * Чем выдано заклинание: умением класса, видом, предысторией или чертой.
   * Колонки «Заговоры» и «Подг. закл.» таблицы класса — про заклинания самого
   * класса, поэтому выданное видом, предысторией или чертой места в них не
   * занимает. Поля нет у заклинаний книги и у выданных до его появления.
   */
  grantKind?: SpellGrantKind;
  /**
   * Отметка «Подготавливать не нужно» дана чужой выдачей, а не источником самой
   * записи. Поля нет — отметка своя: от источника записи или поставлена руками.
   */
  borrowedPreparation?: SpellBorrowedPreparation;
  /**
   * Связи «без ячейки», данные чужими выдачами, в порядке выдачи. Своя связь
   * записи — {@link freeCastCounter}; наложение без ячейки берёт первую
   * непустую: сперва свою, затем эти по порядку.
   */
  borrowedFreeCast?: SpellBorrowedFreeCast[];
  // --- Метаданные ---
  /** Ключ источника-книги — аббревиатура в нижнем регистре (напр. 'phb', 'dmg') */
  sourceKey?: string;
  /** Название источника, если его нет ни во встроенном справочнике, ни в паке */
  source?: SourceDefinition;
  isSRD?: boolean;
  /**
   * `false` — запись вне SRD скачана без подписки TTG, и источник вырезал её
   * эффекты (остальное на месте). У полных записей поля нет.
   */
  automation?: boolean;
  /** Ключи классов, которым доступно это заклинание */
  classKeys?: ClassKey[];
  /** Тип объекта (для различения Spell от GameItem при сохранении) */
  type?: 'spell';
}
/**
 * Актор D&D 5e — наследует нейтральную базу `BaseActor` и добавляет D&D-форму.
 * Поле `system` — «чёрный ящик»: содержимое определяется игровой системой.
 */
export interface DnDActor extends BaseActor {
  system: DnDActorSystem;
  /** Заклинания */
  spells: Spell[];
  /** Снаряжение */
  equipment: DnDGameItem[];
  /** Особенности */
  features: Feature[];
  /** Активные эффекты (комбинация изменений и флагов) */
  activeEffects: ActiveEffect[];
  /** Заметки */
  notes: string;
}
/**
 * Сущность сцены в D&D-форме — используется ВНУТРИ системы D&D (system/dnd/**),
 * где нужен доступ к D&D-полям (`system.hitPoints`, `activeEffects`, `spells`).
 * Ядро с этим типом не работает.
 */
export type DnDSceneEntity = DnDActor | DnDCreature;
