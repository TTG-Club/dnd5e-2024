/**
 * Трёхфазный пайплайн подготовки данных актора
 *
 * Pipeline:
 * 1. prepareBaseData — извлечение «сырых» значений из actor.system
 * 2. applyActiveEffects — применение числовых changes + сбор булевых flags
 * 3. prepareDerivedData — вычисление производных (модификаторы, AC, навыки)
 *
 * Итоговый результат — ResolvedActorStats, содержащий все вычисленные
 * значения с учётом всех активных эффектов.
 */

// IncomingAttackContext — нейтральный контрактный тип (system/contracts/combat),
// D&D его лишь реэкспортит для своих потребителей.
import type { IncomingAttackContext } from '@vtt/shared';

import type {
  ActiveEffect,
  EffectChange,
  EffectChangeMode,
  EffectFlagKey,
  EffectTargetKey,
  ResolvedActorStats,
  SenseType,
  WeaponOverrideEntry,
  WeaponOverrideKey,
  WeaponTraitCondition,
} from './activeEffectTypes.js';
import type { ArmorConditionKind, CarrierArmorState } from './armorState.js';
import type { CreatureCategory } from './creatureTypes.js';
import type { DnDCustomBonusContext } from './customBonuses.js';
import type {
  DnDActor,
  DnDCreature,
  DnDGameItem,
  DnDSceneEntity,
} from './dndEntities.js';
import type { FormulaContext } from './formulaParser.js';
import type { DnDProficiencyBonusParams } from './proficiencyBonus.js';
import type { BonusDamageFormula, TargetHpGate } from './spellUtils.js';
import type {
  AbilityType,
  DefensibleDamageType,
  MovementType,
  SkillType,
} from './types.js';
import type { ConditionWeapon } from './weaponConditions.js';

import { isCreatureEntity, isRecord } from '@vtt/shared';

import {
  ABILITY_CHECK_KEY,
  ALL_SAVES_KEY,
  ATTACK_ABILITY_CONDITION_PREFIX,
  ATTACKS_AGAINST_KEY,
  buildAbilityDamageSourceKey,
  CARRIER_ARMOR_CONDITION_PREFIX,
  CARRIER_TOOL_CONDITION_PREFIX,
  CARRIER_WEAPON_CONDITION_PREFIX,
  COMBAT_ROUND_AT_LEAST_CONDITION_PREFIX,
  COMBAT_ROUND_CONDITION_PREFIX,
  CONCENTRATION_SAVE_KEY,
  CONDITION_AND_SEPARATOR,
  conditionHolds,
  DEATH_SAVE_KEY,
  DEFAULT_CRIT_THRESHOLD,
  FLURRY_STRIKE_CONDITION,
  GRAPPLED_BY_SELF_CONDITION,
  hasConditionAlternatives,
  INCOMING_ATTACKER_IS_SOURCE_CONDITION,
  INCOMING_ATTACKER_NOT_SOURCE_CONDITION,
  INCOMING_CONDITION_PREFIX,
  isCarrierEffect,
  isEffectDormant,
  isOffSheetChangeKey,
  isSenseType,
  isSneakAttackKey,
  isUseActivatedEffect,
  isWeaponOverrideKey,
  JUMP_COST_KEY,
  JUMP_HIGH_KEY,
  JUMP_LONG_KEY,
  parseWeaponBaseTypeCondition,
  parseWeaponTraitCondition,
  ROLL_ADVANTAGE_CONDITION,
  ROLL_DISADVANTAGE_CONDITION,
  ROLL_NO_DISADVANTAGE_CONDITION,
  SNEAK_ATTACK_APPLIED_CONDITION,
  SNEAK_ATTACK_DAMAGE_KEY,
  splitConditionGroups,
  splitConditionParts,
  TARGET_ALLY_ADJACENT_CONDITION,
  TARGET_ALLY_WITH_CONDITION_PREFIX,
  TARGET_ALLY_WITHOUT_CONDITION_PREFIX,
  TARGET_ANY_ALLY_ADJACENT_CONDITION,
  TARGET_IS_SOURCE_CONDITION,
  TARGET_NOT_ACTED_CONDITION,
  TARGET_NOT_SOURCE_CONDITION,
  UNARMED_FREE_STRIKES_KEY,
  WEAPON_DAMAGE_DICE_KEY,
} from './activeEffectTypes.js';
import { isArmorProficient } from './armorProficiency.js';
import {
  armorConditionMatches,
  armorDexterityBonus,
  getCarrierArmorState,
  isArmorConditionKind,
} from './armorState.js';
import { resolveBaseSenses } from './baseSenses.js';
import {
  calculateAbilityModifier,
  calculateProficiencyBonus,
  getProficiencyContribution,
  isProficiencyLevel,
} from './calculations.js';
import { bindOwnerTokens } from './classEffectScope.js';
import { getCustomBonusLevels, getTotalLevel } from './classTypes.js';
import {
  GRAPPLED_CONDITION_KEY,
  INCAPACITATED_CONDITION_KEY,
} from './conditionKeys.js';
import {
  ABILITY_KEYS,
  BASE_UNARMORED_AC,
  HIGH_JUMP_BASE_FEET,
  isAbilityType,
  isMovementType,
  isSkillType,
  MAX_ROLL_BONUS_DICE,
  MAX_ROLL_BONUS_DIE_SIDES,
  MOVEMENT_KEYS,
  SKILLS_LIST,
} from './consts.js';
import {
  creatureTypeConditionHolds,
  parseCreatureTypeCondition,
} from './creatureTypeCondition.js';
import {
  resolveEntityCreatureType,
  resolveEntityExtraCreatureTypes,
} from './creatureTypeGate.js';
import {
  getCustomBonusesValue,
  parseAbilityBonuses,
  parseCustomBonuses,
  parseMovementBonuses,
  withCustomBonusScope,
} from './customBonuses.js';
import { DEFENSIBLE_DAMAGE_TYPES } from './damageConstants.js';
import { collectStaticDamageDefenses } from './damageUtils.js';
import { resolveDiceCountExpressions } from './diceCountExpressions.js';
import { isEffectBlockedByImmunity } from './effectAutomation.js';
import { bindLivePaid } from './effectPaidTokens.js';
import {
  buildFormulaContext,
  evaluateFormula,
  substituteFormulaVariables,
  withResolvedSheetNumbers,
} from './formulaParser.js';
import {
  isAwaitingAttunement,
  isItemDepleted,
  isItemWorn,
} from './itemUses.js';
import {
  DEFAULT_PROFICIENCY_BONUS,
  getProficiencyBonusBreakdown,
  parseProficiencySettings,
} from './proficiencyBonus.js';
import { saveSourceConditionHolds } from './saveSourceTraits.js';
import {
  getSavingThrowSetting,
  parseSavingThrowSettings,
} from './savingThrows.js';
import {
  resolveBaseMaxHp,
  resolveEntityCurrentHp,
  resolveEntityTempHp,
} from './sheetHitPoints.js';
import {
  getSkillEffectKey,
  getSkillSetting,
  getSkillSettingAbility,
  parseSkillSettings,
} from './skills.js';
import { bindSourceFormula } from './sourceFormulaBinding.js';
import {
  listEntitySpeciesNames,
  parseCarrierSpeciesCondition,
  speciesConditionHolds,
} from './speciesCondition.js';
import {
  getSpellSaveDCBreakdown,
  parseSpellcastingSettings,
} from './spellcastingSettings.js';
import { findSpellcastingAbility } from './spellUtils.js';
import { resolveTokenDarkvision } from './visionUtils.js';
import {
  buildWeaponConditionFacts,
  isWeaponConditionPart,
  weaponConditionPartHolds,
} from './weaponConditions.js';

export type { IncomingAttackContext };

// ── Константы ─────────────────────────────────────────────────

/** Все ключи навыков в порядке итерации */
const SKILL_KEYS: readonly SkillType[] = SKILLS_LIST.map((skill) => skill.key);

/**
 * Приставка строки, меняющей саму характеристику: такие строки считаются
 * первым проходом, от сырых чисел
 */
const ABILITY_CHANGE_PREFIX = 'ability.';

/** Вид атаки/урона, к которому эффект даёт бонус */
type BonusScope = keyof ResolvedActorStats['attackBonuses'];

/** Все виды атаки/урона */
const BONUS_SCOPES: readonly BonusScope[] = ['melee', 'ranged', 'spell'];

/** Множество видов атаки/урона для быстрой проверки принадлежности */
const BONUS_SCOPE_SET: ReadonlySet<string> = new Set(BONUS_SCOPES);

/**
 * Ключи, чьё число лист считает по правилам только в Фазе 3 (КД, инициатива,
 * бонус мастерства, Сл заклинаний; спасброски и навыки — по префиксу).
 *
 * В Фазе 2 такого числа ещё нет: поле там нулевой накопитель. Применять к нему
 * `override`/`upgrade`/`downgrade`/`multiply` нельзя — они сравнивались бы с
 * нулём вместо настоящего значения листа («повысить спасбросок до +5» понижал
 * бы +9 до +5, а «умножить» всегда давало бы 0). Поэтому Фаза 2 такие
 * изменения пропускает, а Фаза 3 применяет их поверх посчитанного по правилам.
 */
const DERIVED_TARGET_KEYS: ReadonlySet<string> = new Set([
  ABILITY_CHECK_KEY,
  DEATH_SAVE_KEY,
  'armorClass',
  'initiative',
  JUMP_COST_KEY,
  JUMP_HIGH_KEY,
  JUMP_LONG_KEY,
  'proficiencyBonus',
  'spellSaveDC',
]);

/** Префиксы производных ключей: у спасбросков и навыков их по шесть и восемнадцать */
const DERIVED_TARGET_PREFIXES: readonly string[] = ['save.', 'skill.'];

/**
 * Производный ли ключ, то есть считается ли он по правилам в Фазе 3.
 *
 * @param targetKey - ключ изменения эффекта
 * @returns `true`, если изменение нужно применять после расчёта по правилам
 */
function isDerivedTargetKey(targetKey: string): boolean {
  return (
    DERIVED_TARGET_KEYS.has(targetKey)
    || DERIVED_TARGET_PREFIXES.some((prefix) => targetKey.startsWith(prefix))
  );
}

/**
 * Изменения производных ключей, сгруппированные по ключу и упорядоченные по
 * приоритету внутри каждого ключа.
 */
export type DerivedChangeMap = ReadonlyMap<string, readonly EffectChange[]>;

/**
 * Type-guard: строка — вид атаки/урона (`melee` / `ranged` / `spell`).
 * Нужен при разборе ключей эффектов вида `attack.melee`: хвост ключа приходит
 * из записи мира, и чужое слово не должно попасть в бонусы.
 *
 * @param value - хвост ключа эффекта
 * @returns `true`, если это известный вид атаки/урона
 */
function isBonusScope(value: string): value is BonusScope {
  return BONUS_SCOPE_SET.has(value);
}

/**
 * Извлекает максимум ХП из структуры hitPoints актора либо существа.
 * Порядок: `max` → `average` (у существ) → дефолт 10.
 *
 * @param hitPoints - структура хитов (форма различается у актора и существа)
 * @returns максимум хитов
 */
function resolveHitPointsMax(hitPoints: unknown): number {
  if (isRecord(hitPoints)) {
    if (typeof hitPoints.max === 'number') {
      return hitPoints.max;
    }

    if (typeof hitPoints.average === 'number') {
      return hitPoints.average;
    }
  }

  return 10;
}

/**
 * Нулевая заготовка значений по характеристикам.
 * Явный литерал, а не сборка по списку ключей: только он доказывает типу, что
 * запись заполнена целиком (у собранной из пар запись остаётся неполной).
 *
 * @returns запись «характеристика → 0»
 */
function createEmptyAbilityRecord(): Record<AbilityType, number> {
  return {
    strength: 0,
    dexterity: 0,
    constitution: 0,
    intelligence: 0,
    wisdom: 0,
    charisma: 0,
  };
}

/**
 * Нулевая заготовка значений по навыкам.
 *
 * @returns запись «навык → 0»
 */
function createEmptySkillRecord(): Record<SkillType, number> {
  return {
    acrobatics: 0,
    animalHandling: 0,
    arcana: 0,
    athletics: 0,
    deception: 0,
    history: 0,
    insight: 0,
    intimidation: 0,
    investigation: 0,
    medicine: 0,
    nature: 0,
    perception: 0,
    performance: 0,
    persuasion: 0,
    religion: 0,
    sleightOfHand: 0,
    stealth: 0,
    survival: 0,
  };
}

/**
 * Нулевая заготовка скоростей по типам движения.
 *
 * @returns запись «тип движения → 0»
 */
function createEmptyMovementRecord(): Record<MovementType, number> {
  return { walk: 0, swim: 0, fly: 0, climb: 0, burrow: 0 };
}

/**
 * Чувства до эффектов. Тёмное зрение — настройка фишки (его дали вид, класс или
 * черта): от него считается `sense.darkvision` режимом «Добавить» — «если тёмное
 * зрение уже есть, его дальность растёт на 60 футов, иначе появляется тёмное
 * зрение 60 футов». Остальные — своё значение и черты (`baseSenses.ts`).
 *
 * @param actor - персонаж или существо
 * @returns дальности чувств в футах
 */
function createBaseSenseRecord(
  actor: DnDActor | DnDCreature,
): Record<SenseType, number> {
  return {
    darkvision: resolveTokenDarkvision(actor.token),
    ...resolveBaseSenses(actor),
  };
}

// ── Фаза 1: prepareBaseData ───────────────────────────────────

/**
 * Извлекает «сырые» базовые значения из actor.system.
 *
 * Это первая фаза пайплайна — заполняет ResolvedActorStats
 * данными напрямую из актора, БЕЗ учёта эффектов.
 *
 * @param actor - объект DnDActor | Creature
 * @returns начальные базовые статы
 */
export function prepareBaseData(
  actor: DnDActor | DnDCreature,
): ResolvedActorStats {
  const system = actor.system;

  const abilities = createEmptyAbilityRecord();
  const abilityMods = createEmptyAbilityRecord();
  const saves = createEmptyAbilityRecord();
  const skills = createEmptySkillRecord();
  const movement = createEmptyMovementRecord();
  const senses = createBaseSenseRecord(actor);

  // Характеристики
  for (const abilityKey of ABILITY_KEYS) {
    abilities[abilityKey] = system.abilities[abilityKey] ?? 10;
    abilityMods[abilityKey] = 0; // вычислится в prepareDerivedData
    saves[abilityKey] = 0;
  }

  // Навыки — заполняем нулями, вычислятся в prepareDerivedData
  for (const skillKey of SKILL_KEYS) {
    skills[skillKey] = 0;
  }

  // Движение
  for (const movementKey of MOVEMENT_KEYS) {
    if ('movement' in system && system.movement) {
      movement[movementKey] = system.movement[movementKey] ?? 0;
    } else {
      movement[movementKey] = 0;
    }
  }

  return {
    abilities,
    abilityMods,
    saves,
    skills,
    // Заполняются в prepareDerivedData: база у них — ноль
    abilityCheckBonus: 0,
    concentrationSaveBonus: 0,
    deathSaveBonus: 0,
    armorClass: system.armorClass?.value ?? BASE_UNARMORED_AC,
    initiative: 0,
    proficiencyBonus: 0,
    movement,
    // Считается в prepareDerivedData от итоговой Силы
    jump: { long: 0, high: 0 },
    senses,
    hitPointsMax: resolveHitPointsMax(system.hitPoints),
    critThreshold: DEFAULT_CRIT_THRESHOLD,
    unarmedFreeStrikes: 0,
    attackBonuses: { melee: 0, ranged: 0, spell: 0 },
    damageBonuses: { melee: 0, ranged: 0, spell: 0 },
    abilityDamageBonuses: { melee: {}, ranged: {} },
    weaponOverrides: [],
    effectBonusSources: [],
    weaponConditionalBonuses: [],
    spellSaveDC: 0,
    activeFlags: new Set<EffectFlagKey>(),
    damageDefenses: {
      immunities: new Set<DefensibleDamageType>(),
      resistances: new Set<DefensibleDamageType>(),
      vulnerabilities: new Set<DefensibleDamageType>(),
    },
    overriddenKeys: new Set<string>(),
    // Заполняется в prepareDerivedData: здесь модификаторов ещё нет
    abilityBonusContext: {
      abilityMods: createEmptyAbilityRecord(),
      proficiencyBonus: 0,
    },
  };
}

// ── Сбор эффектов ─────────────────────────────────────────────

/**
 * Работают ли свойства предмета прямо сейчас.
 *
 * Предмет должен быть надет и не закончиться (см. {@link isItemWorn}) — либо,
 * если его магия работает «при себе» (`activeWhenCarried`), просто лежать в
 * инвентаре и не закончиться, — а
 * предмет с обязательной настройкой — ещё и настроен: по правилам 2024 без настройки магия такого предмета не действует.
 * Необязательная настройка (`optional`) ничего не гейтит — предмет работает и
 * без неё, настройка лишь добавляет свойства, описанные текстом.
 *
 * Строка снаряжения на листе про это уже предупреждает значком «Нужна
 * настройка», см. `EQUIPMENT_BADGE_HINTS.attunementRequired`.
 *
 * @param item - предмет инвентаря
 */
export function itemEffectsActive(item: DnDGameItem): boolean {
  const present = item.activeWhenCarried
    ? !isItemDepleted(item)
    : isItemWorn(item);

  if (!present) {
    return false;
  }

  return !isAwaitingAttunement(item);
}

/** Вид записи, от которой эффект достался носителю */
export type CarriedEffectSourceKind = 'item' | 'trait';

/** Эффект вложенной записи, действующий на носителя, и его источник */
export interface CarriedEffectEntry {
  /** Эффект записи */
  effect: ActiveEffect;
  /** Название записи-источника */
  sourceName: string;
  /** Вид записи-источника */
  sourceKind: CarriedEffectSourceKind;
}

/**
 * Эффекты вложенных записей, которые действуют на носителя: работающих
 * предметов (см. {@link itemEffectsActive}) и черт существа. Черта часть
 * эффектов адресует чужому — их отсекает {@link affectsCarrier}. Без этого
 * мимик хватал сам себя: флаг `speed.zero` обнулял ему скорость, и ядро
 * отказывалось двигать токен, хотя на листе стоит 20 фт.
 *
 * Эффекты действий существа сюда не входят: они ложатся на цель при
 * использовании действия, а не на само существо.
 *
 * @param entity - носитель
 * @returns эффекты с источниками: сначала предметы, затем черты
 */
export function listCarriedEffectEntries(
  entity: DnDSceneEntity,
): CarriedEffectEntry[] {
  const items = (entity.equipment ?? [])
    .filter(itemEffectsActive)
    .flatMap((item) =>
      (item.activeEffects ?? [])
        .filter(affectsCarrier)
        .map((effect): CarriedEffectEntry => ({
          // Предмет помнится в самом эффекте: по нему «только этим предметом»
          // достаётся нужному оружию, а не всем атакам носителя
          effect: item.id ? { ...effect, carriedItemId: item.id } : effect,
          sourceName: item.name,
          sourceKind: 'item',
        })),
    );

  if (!isCreatureEntity(entity)) {
    return items;
  }

  const traits = (entity.system.traits ?? []).flatMap((trait) =>
    (trait.activeEffects ?? [])
      .filter(affectsCarrier)
      .map((effect): CarriedEffectEntry => ({
        effect,
        sourceName: trait.name,
        sourceKind: 'trait',
      })),
  );

  return [...items, ...traits];
}

/**
 * Эффекты вложенных записей одного вида, действующие на носителя.
 *
 * @param entity - носитель
 * @param sourceKind - вид записи
 * @returns эффекты
 */
function listCarriedEffectsOf(
  entity: DnDSceneEntity,
  sourceKind: CarriedEffectSourceKind,
): ActiveEffect[] {
  return listCarriedEffectEntries(entity)
    .filter((entry) => entry.sourceKind === sourceKind)
    .map((entry) => entry.effect);
}

/**
 * Эффекты работающих предметов носителя, которые действуют на него самого.
 *
 * @param entity - носитель
 * @returns эффекты предметов
 */
export function listEquippedItemEffects(
  entity: DnDSceneEntity,
): ActiveEffect[] {
  return listCarriedEffectsOf(entity, 'item');
}

/**
 * Эффекты черт существа, действующие на само существо: их урон, лечение и
 * наложения срабатывают на его ходу («Регенерация» чертой статблока).
 *
 * @param entity - носитель
 * @returns эффекты черт
 */
export function listTraitEffects(entity: DnDSceneEntity): ActiveEffect[] {
  return listCarriedEffectsOf(entity, 'trait');
}

/**
 * Действует ли эффект вложенной записи — предмета или черты — на её носителя.
 *
 * Такая запись описывает не только своего хозяина. Эффект с
 * `effectTarget: 'target'` адресован тому, по кому запись применили: «Липкий»
 * мимика и «Похищение» багбира говорят про Схваченного — того, кто прилип или
 * кого тащат. Аура без `applyToSelf` излучается наружу и хозяина не задевает.
 * Носителю достаётся лишь то, что не отсеяно этими правилами и не выключено
 * тумблером «Отключен».
 *
 * Собственные эффекты актора через эту проверку НЕ проходят — см. комментарий
 * в {@link collectActiveEffects}.
 *
 * @param effect - эффект предмета или черты
 * @returns `true`, если эффект применяется к носителю записи
 */
function affectsCarrier(effect: ActiveEffect): boolean {
  if (isEffectDormant(effect)) {
    return false;
  }

  // «На цели» адресован тому, по кому попали, «в зону» — стоящим в зоне
  // заклинания: носителю ни тот, ни другой не достаётся
  if (!isCarrierEffect(effect)) {
    return false;
  }

  if (effect.aura && !effect.aura.applyToSelf) {
    return false;
  }

  return true;
}

/**
 * Собирает все активные эффекты актора.
 *
 * Включает:
 * 1. Эффекты напрямую на акторе (actor.activeEffects)
 * 2. Эффекты с работающих предметов (см. {@link itemEffectsActive})
 * 3. Пассивные эффекты черт существа (creature.system.traits)
 *
 * Исключает отключённые (disabled === true), а у вложенных записей — ещё и
 * чужие (см. {@link affectsCarrier}).
 *
 * @param actor - объект DnDActor | Creature
 * @returns массив активных эффектов (immutable)
 */
export function collectActiveEffects(
  actor: DnDActor | DnDCreature,
): readonly ActiveEffect[] {
  const collectedEffects: ActiveEffect[] = [];

  // Эффекты на самом акторе. `affectsCarrier` здесь НЕ применяется: пометка
  // `effectTarget: 'target'` у наложенного состояния сохраняется и после
  // наложения (см. `buildEffectForTarget`), то есть на цели она говорит о
  // происхождении, а не о чужом адресате. Отсев по ней снял бы с цели всё, что
  // на неё навесили, — отравление, паралич, испуг.
  const actorEffects = actor.activeEffects ?? [];

  for (const effect of actorEffects) {
    if (!isEffectDormant(effect)) {
      if (effect.aura && !effect.aura.applyToSelf) {
        continue; // Эффект-аура генерируется, но на самого себя не действует
      }

      // Потраченное при включении (`@paid.*`) — в формулы включённого
      // переключателя; у эффекта без оплаты это тот же объект
      collectedEffects.push(bindLivePaid(effect));
    }
  }

  // Эффекты работающих предметов (свойство transfer больше не требуется) и
  // пассивные эффекты черт существа
  collectedEffects.push(
    ...listCarriedEffectEntries(actor).map((entry) => entry.effect),
  );

  // Уровень своего класса и выборы листа — в формулы и условия. Здесь, в единственной
  // точке сбора: дальше эффекты расходятся по статам листа, бонус-частям урона
  // и подписям, и подставлять число у каждого потребителя пришлось бы заново
  return bindOwnerTokens(
    dropImmuneConditions(dropSuppressedConditions(collectedEffects), actor),
    actor,
  );
}

/**
 * Состояния, подавленные эффектами носителя: «Свобода перемещения» не снимает
 * Опутанного, а гасит его, и после снятия свободы состояние снова действует.
 *
 * @param effects - действующие эффекты носителя
 * @returns ключи подавленных состояний
 */
export function listSuppressedConditions(
  effects: readonly ActiveEffect[],
): Set<string> {
  const suppressed = new Set<string>();

  for (const effect of effects) {
    for (const key of effect.suppressConditions ?? []) {
      suppressed.add(key);
    }
  }

  return suppressed;
}

/**
 * Убирает из списка эффекты подавленных состояний. Сам эффект остаётся на
 * носителе — он просто не действует, поэтому подавление обратимо.
 *
 * @param effects - собранные эффекты
 * @returns эффекты без подавленных состояний
 */
function dropSuppressedConditions(
  effects: readonly ActiveEffect[],
): ActiveEffect[] {
  const suppressed = listSuppressedConditions(effects);

  if (suppressed.size === 0) {
    return [...effects];
  }

  return effects.filter(
    (effect) =>
      effect.conditionKey === undefined || !suppressed.has(effect.conditionKey),
  );
}

// ── Фаза 2: applyActiveEffects ────────────────────────────────

/**
 * Применяет числовые changes базовых ключей и собирает булевые flags из эффектов.
 *
 * Шаги:
 * 1. Собирает changes базовых ключей из всех эффектов
 * 2. Сортирует по priority (меньше = раньше)
 * 3. Применяет каждый change к соответствующему полю baseStats
 * 4. Собирает все flags в Set
 *
 * Изменения производных ключей (см. {@link isDerivedTargetKey}) здесь
 * пропускаются: их применяет Фаза 3 поверх посчитанного по правилам числа.
 *
 * Результат — IMMUTABLE: возвращает новый объект, не мутирует baseStats.
 *
 * @param baseStats - базовые статы из prepareBaseData
 * @param effects - массив активных эффектов
 * @param formulaContext - контекст для вычисления формул
 * @param carrier - свойства носителя для условий семейства `self.*`
 * @returns модифицированные статы
 */
export function applyActiveEffects(
  baseStats: ResolvedActorStats,
  effects: readonly ActiveEffect[],
  formulaContext: FormulaContext,
  carrier?: CarrierContext,
): ResolvedActorStats {
  // Клонируем baseStats (immutable transforms)
  const modifiedStats = cloneResolvedStats(baseStats);

  // Собираем все changes и сортируем по priority
  const allChanges: Array<{ change: EffectChange; effect: ActiveEffect }> = [];

  for (const effect of effects) {
    for (const change of effect.changes) {
      allChanges.push({ change, effect });
    }

    // Собираем flags
    for (const flag of effect.flags) {
      modifiedStats.activeFlags.add(flag);
    }
  }

  // Сортировка по priority: меньше = раньше
  allChanges.sort(
    (itemA, itemB) => itemA.change.priority - itemB.change.priority,
  );

  // Два прохода. Изменения самих характеристик (`ability.*`) считаются от
  // сырых чисел — здесь круг размыкается: «Сила += мод. Мудрости» и «Мудрость
  // += мод. Силы» не зависят друг от друга. Всё остальное — от характеристик
  // уже с этими изменениями: «+мод. Харизмы» у поднятой чертой Харизмы
  // читает то число, что показывает лист
  const isAbilityChange = (key: string): boolean =>
    key.startsWith(ABILITY_CHANGE_PREFIX)
    && isAbilityType(key.slice(ABILITY_CHANGE_PREFIX.length));

  applyChangesPass(
    modifiedStats,
    allChanges.filter(({ change }) => isAbilityChange(change.key)),
    formulaContext,
    carrier,
  );

  refreshAbilityModifiers(modifiedStats);

  applyChangesPass(
    modifiedStats,
    allChanges.filter(({ change }) => !isAbilityChange(change.key)),
    // Бонус мастерства здесь ещё листа (его итог — в Фазе 3)
    withResolvedSheetNumbers(formulaContext, {
      abilities: modifiedStats.abilities,
      abilityMods: modifiedStats.abilityMods,
      proficiencyBonus: formulaContext.prof,
    }),
    carrier,
  );

  return modifiedStats;
}

/**
 * Один проход строк эффектов по статам листа.
 *
 * @param modifiedStats - статы (меняются на месте: это клон этого расчёта)
 * @param changes - строки прохода в порядке приоритета
 * @param formulaContext - числа, от которых считаются формулы прохода
 * @param carrier - свойства носителя для условий семейства `self.*`
 */
function applyChangesPass(
  modifiedStats: ResolvedActorStats,
  changes: ReadonlyArray<{ change: EffectChange; effect: ActiveEffect }>,
  formulaContext: FormulaContext,
  carrier: CarrierContext | undefined,
): void {
  // Применяем каждый change. Условия броска (преимущество, хиты цели, вид
  // входящей атаки) на листе не считаются — их оценивают в момент броска;
  // условие по типу носителя, наоборот, считается здесь: тип от броска не зависит
  for (const { change, effect } of changes) {
    // Замена свойства оружия — не число: каждое оружие выберет свою сам
    if (isWeaponOverrideKey(change.key)) {
      const entry = buildWeaponOverrideEntry(
        change.key,
        change,
        effect,
        formulaContext,
        carrier,
      );

      if (entry) {
        modifiedStats.weaponOverrides.push(entry);
      }

      continue;
    }

    // Бонус урона «при атаке Силой» — число листа, но своё у каждого оружия:
    // копится по характеристике, оружие берёт его в разборе своего урона
    const abilityScope = readAbilityDamageScope(change);

    if (abilityScope) {
      addAbilityDamageBonus(
        modifiedStats,
        abilityScope,
        change,
        formulaContext,
        effect.name,
      );

      continue;
    }

    // Бонус оружия с условием об оружии и листе известен без броска: каждое
    // оружие возьмёт его в своём разборе, а бросок — из разбора
    const weaponSheet = readWeaponSheetCondition(effect, change);

    if (weaponSheet) {
      if (
        weaponSheet.carrierParts.every((part) =>
          carrierConditionPartMatches(part, carrier),
        )
      ) {
        recordWeaponConditionalBonus(
          modifiedStats,
          change,
          effect.name,
          weaponSheet.weaponParts,
          formulaContext,
        );
      }

      continue;
    }

    if (skipChangeOnSheet(change, carrier)) {
      continue;
    }

    // Строки события (временные хиты, досягаемость, тип урона заклинаний)
    // считаются не на листе
    if (isOffSheetChangeKey(change.key)) {
      continue;
    }

    // Производные ключи считаются по правилам только в Фазе 3 — она их и применит
    if (isDerivedTargetKey(change.key)) {
      continue;
    }

    // Кубиковые бонусы считаются только при броске, а не при чтении листа.
    if (isRollTimeDiceChange(change)) {
      continue;
    }

    // Бонус атаки и урона оружия записывается и вкладом своего эффекта:
    // разбор оружия покажет его строкой с названием
    if (isWeaponBonusKey(change.key)) {
      const before = getStatValue(modifiedStats, change.key);

      applyChange(modifiedStats, change, formulaContext);

      recordEffectBonusSource(
        modifiedStats,
        change.key,
        effect.name,
        getStatValue(modifiedStats, change.key) - before,
      );

      continue;
    }

    applyChange(modifiedStats, change, formulaContext);
  }
}

/** Ключ «весь наносимый урон»: подходит любому виду урона */
export const ALL_DAMAGE_KEY = 'damage.all';

/** Ключи спасбросков шести характеристик — то, на что расходится {@link ALL_SAVES_KEY} */
const ABILITY_SAVE_KEYS: readonly EffectTargetKey[] = ABILITY_KEYS.map(
  (ability): EffectTargetKey => `save.${ability}`,
);

/**
 * Относится ли строка эффекта к броску с этим ключом: тот же ключ либо «Все
 * спасброски» у спасброска характеристики. Спасбросок концентрации своим
 * ключом общую строку не берёт: она уже пришла через спасбросок Телосложения,
 * с которым концентрация катится.
 *
 * @param changeKey - ключ строки изменения
 * @param targetKey - ключ броска
 * @returns `true`, если строка относится к броску
 */
function matchesRollKey(
  changeKey: string,
  targetKey: EffectTargetKey,
): boolean {
  return (
    changeKey === targetKey
    || (changeKey === ALL_SAVES_KEY && ABILITY_SAVE_KEYS.includes(targetKey))
  );
}

/** Ключи плоских бонусов оружия, которые разбор показывает по источникам */
type WeaponBonusKey =
  'attack.melee' | 'attack.ranged' | 'damage.melee' | 'damage.ranged';

/** Множество {@link WeaponBonusKey} для быстрой проверки ключа строки */
const WEAPON_BONUS_KEYS: ReadonlySet<string> = new Set<WeaponBonusKey>([
  'attack.melee',
  'attack.ranged',
  'damage.melee',
  'damage.ranged',
]);

/**
 * Бонус ли это атаки или урона оружия.
 *
 * @param key - ключ строки
 * @returns `true` для рукопашных и дальнобойных бонусов атаки и урона
 */
function isWeaponBonusKey(key: string): key is WeaponBonusKey {
  return WEAPON_BONUS_KEYS.has(key);
}

/** Условие бонуса оружия, известное без броска: части об оружии и о листе */
interface WeaponSheetCondition {
  /** Части об оружии: каждое оружие листа сверяет их само */
  weaponParts: string[];
  /** Части о носителе: проверяются по листу */
  carrierParts: string[];
}

/**
 * Условие бонуса оружия, которое известно без броска: каждая часть — об
 * оружии или о носителе, и хоть одна — об оружии (условие только о носителе
 * уже считается в суммах листа). «Или» по листу не считается — такое условие
 * остаётся броску, как и любая часть о цели, броске или ходе.
 *
 * Условие строки складывается с условием эффекта, если эффект «только в
 * бросках»: «+1 к атаке» на эффекте с условием «безоружная атака» — то же,
 * что строка с этим условием.
 *
 * Один ответ на лист и бросок: конвейер по нему кладёт бонус в разбор
 * оружия, а бросок ({@link evaluateConditionalBonuses}) по нему же его
 * пропускает — бонус не считается дважды и не теряется.
 *
 * @param effect - эффект строки
 * @param change - строка
 * @returns части условия либо `undefined`, если строка не такая
 */
function readWeaponSheetCondition(
  effect: Pick<ActiveEffect, 'rollCondition'>,
  change: EffectChange,
): WeaponSheetCondition | undefined {
  if (
    (!isWeaponBonusKey(change.key) && change.key !== ALL_DAMAGE_KEY)
    || isDiceFormulaValue(change.value)
    || readAbilityDamageScope(change) !== undefined
  ) {
    return undefined;
  }

  const conditions = [
    isRollOnlyEffect(effect) ? effect.rollCondition : undefined,
    change.condition,
  ].filter(
    (condition): condition is string =>
      condition !== undefined && condition.trim().length > 0,
  );

  if (
    conditions.length === 0
    || conditions.some((condition) => hasConditionAlternatives(condition))
  ) {
    return undefined;
  }

  const parts = conditions.flatMap(splitConditionParts);
  const weaponParts = parts.filter(isWeaponConditionPart);
  const carrierParts = parts.filter(isCarrierConditionPart);

  return weaponParts.length > 0
    && weaponParts.length + carrierParts.length === parts.length
    ? { weaponParts, carrierParts }
    : undefined;
}

/**
 * Считается ли строка в разборе оружия на листе, а не в броске: бонус атаки
 * или урона оружия с условием только об оружии и листе.
 *
 * @param effect - эффект строки
 * @param change - строка
 * @returns `true`, если строка уже сидит в разборе оружия
 */
export function isWeaponSheetChange(
  effect: Pick<ActiveEffect, 'rollCondition'>,
  change: EffectChange,
): boolean {
  return readWeaponSheetCondition(effect, change) !== undefined;
}

/** Обе ветки оружия по дальности */
const WEAPON_RANGES: ReadonlyArray<'melee' | 'ranged'> = ['melee', 'ranged'];

/**
 * Записывает бонус оружия с условием об оружии в статы листа.
 *
 * @param stats - статы (клон этого расчёта)
 * @param change - строка
 * @param sourceName - название эффекта
 * @param weaponConditions - части условия об оружии
 * @param formulaContext - числа листа для формулы
 */
function recordWeaponConditionalBonus(
  stats: ResolvedActorStats,
  change: EffectChange,
  sourceName: string,
  weaponConditions: string[],
  formulaContext: FormulaContext,
): void {
  const value = resolveChangeValue(change.value, formulaContext) ?? 0;

  if (value === 0 || !Number.isFinite(value)) {
    return;
  }

  // «Весь наносимый урон» идёт урону оружия любой дальности
  const [kind, range] = change.key.split('.');

  stats.weaponConditionalBonuses = [
    ...(stats.weaponConditionalBonuses ?? []),
    {
      kind: kind === 'attack' ? 'attack' : 'damage',
      ranges: range === 'melee' || range === 'ranged' ? [range] : WEAPON_RANGES,
      value,
      sourceName,
      weaponConditions,
    },
  ];
}

/**
 * Эффект «только в бросках», чьё условие — только об оружии и листе, в
 * части бонусов оружия известен без броска. Копия для листа несёт лишь эти
 * строки с условием эффекта, перенесённым в строку, — конвейер положит их в
 * разбор оружия (часть о листе он проверит там же, как у любой такой
 * строки). Флаги и прочие строки такого эффекта остаются броску.
 *
 * @param effect - эффект носителя
 * @returns копия для листа либо `undefined`, если класть нечего
 */
function liftWeaponSheetEffect(effect: ActiveEffect): ActiveEffect | undefined {
  if (!isRollOnlyEffect(effect) || effect.rollCondition === undefined) {
    return undefined;
  }

  const changes = effect.changes.flatMap((change) => {
    const condition = readWeaponSheetCondition(effect, change);

    return condition
      ? [
          {
            ...change,
            condition: [
              ...condition.weaponParts,
              ...condition.carrierParts,
            ].join(` ${CONDITION_AND_SEPARATOR} `),
          },
        ]
      : [];
  });

  return changes.length > 0
    ? { ...effect, rollCondition: undefined, flags: [], changes }
    : undefined;
}

/**
 * Записывает вклад эффекта в бонус оружия. Ноль не пишется.
 *
 * @param stats - статы (клон этого расчёта)
 * @param key - куда идёт вклад
 * @param sourceName - название эффекта
 * @param value - вклад
 */
function recordEffectBonusSource(
  stats: ResolvedActorStats,
  key: string,
  sourceName: string,
  value: number,
): void {
  if (value === 0 || !Number.isFinite(value)) {
    return;
  }

  stats.effectBonusSources = [
    ...(stats.effectBonusSources ?? []),
    { key, sourceName, value },
  ];
}

/**
 * Запись замены свойства оружия из строки `weapon.*`.
 *
 * Условие у такой строки допустимо по виду оружия и о самом носителе. Вид
 * оружие листа сверяет само; условие носителя (доспех, щит, тип, вид,
 * инструмент) считается здесь — по листу, как у любой строки листа: не
 * выполнено — записи нет. Условия броска и цели замене не подходят — строка
 * с ними не применяется, как и любое непонятое условие. Несколько частей `&&`
 * оставляют виды, названные во всех, и требуют всех условий носителя.
 *
 * Кость считается числами носителя здесь же: `@level` в ней — уровень того,
 * кто бьёт. Эффект заклинания приходит уже с числами заклинателя (их
 * подставляют при сотворении), и тогда подставлять нечего.
 *
 * @param key - ключ замены
 * @param change - строка эффекта
 * @param effect - эффект строки
 * @param formulaContext - числа носителя
 * @param carrier - свойства носителя для условий `self.*`
 * @returns запись либо `undefined`, если строка неприменима
 */
function buildWeaponOverrideEntry(
  key: WeaponOverrideKey,
  change: EffectChange,
  effect: ActiveEffect,
  formulaContext: FormulaContext,
  carrier: CarrierContext | undefined,
): WeaponOverrideEntry | undefined {
  const rawValue = change.value.trim();

  const value =
    key === WEAPON_DAMAGE_DICE_KEY
      ? resolveDiceCountExpressions(bindSourceFormula(rawValue, formulaContext))
      : rawValue;

  if (!value) {
    return undefined;
  }

  // «Или» замене кости не подходит: оружие листа сверяется с видами одним
  // списком, а не перебором веток
  if (change.condition && hasConditionAlternatives(change.condition)) {
    return undefined;
  }

  let baseTypes: string[] | undefined;

  const weaponTraits: WeaponTraitCondition[] = [];

  for (const part of splitConditionParts(change.condition ?? '')) {
    // Категория, свойство и дальность оружия: каждое оружие листа сверяется
    // с ними само («оружие монаха» — простое рукопашное)
    const trait = parseWeaponTraitCondition(part);

    if (trait) {
      weaponTraits.push(trait);

      continue;
    }

    const partTypes = parseWeaponBaseTypeCondition(part);

    if (!partTypes) {
      // Условие о носителе от броска не зависит: доспех и щит видны по листу
      if (
        isCarrierConditionPart(part)
        && carrierConditionPartMatches(part, carrier)
      ) {
        continue;
      }

      return undefined;
    }

    baseTypes = baseTypes
      ? baseTypes.filter((baseType) => partTypes.includes(baseType))
      : partTypes;
  }

  return {
    key,
    value,
    mode: change.mode,
    baseTypes,
    ...(weaponTraits.length > 0 ? { weaponTraits } : {}),
    itemId: effect.carriedItemId,
    priority: change.priority,
    sourceName: effect.name,
  };
}

/**
 * Собирает безусловные изменения производных ключей, сгруппировав их по ключу
 * и упорядочив по приоритету.
 *
 * Фаза 3 берёт из этой карты изменения ровно того числа, которое только что
 * посчитала по правилам, и применяет их поверх — так режимы «заменить»,
 * «повысить до», «понизить до» и «умножить» сравниваются с настоящим значением
 * листа, а не с нулевым накопителем Фазы 2.
 *
 * @param effects - массив активных эффектов
 * @param carrier - свойства носителя для условий семейства `self.*`
 * @returns изменения производных ключей по ключу
 */
export function collectDerivedChanges(
  effects: readonly ActiveEffect[],
  carrier?: CarrierContext,
): DerivedChangeMap {
  const grouped = new Map<string, EffectChange[]>();

  for (const effect of effects) {
    for (const change of effect.changes) {
      // Условия броска оцениваются в момент броска, а не на листе; условие по
      // типу носителя считается здесь — тем же правилом, что и в фазе 2
      if (skipChangeOnSheet(change, carrier)) {
        continue;
      }

      if (!isDerivedTargetKey(change.key) || isRollTimeDiceChange(change)) {
        continue;
      }

      // «Все спасброски» расходятся по шести: лист считает каждый отдельно,
      // и общая строка должна встать в очередь приоритетов каждого
      const targetKeys =
        change.key === ALL_SAVES_KEY ? ABILITY_SAVE_KEYS : [change.key];

      for (const targetKey of targetKeys) {
        const keyChanges = grouped.get(targetKey);

        if (keyChanges) {
          keyChanges.push(change);
        } else {
          grouped.set(targetKey, [change]);
        }
      }
    }
  }

  for (const keyChanges of grouped.values()) {
    keyChanges.sort((left, right) => left.priority - right.priority);
  }

  return grouped;
}

// ── Условные бонусы (roll-time evaluation) ─────────────

/** Союзник рядом с целью: какие состояния на нём сейчас */
export interface AdjacentAllyState {
  /** Ключи состояний союзника, недееспособность — тоже */
  conditions: readonly string[];
}

/**
 * Контекст броска для оценки условных эффектов.
 * Передаётся при выполнении атаки для проверки условий вида
 * `roll.hasAdvantage === true`.
 */
export interface RollContext {
  /** Бросок с преимуществом */
  hasAdvantage: boolean;
  /** Бросок с помехой */
  hasDisadvantage: boolean;
  /**
   * Предмет, которым бьют: по нему работают ключи «только этим предметом».
   * Не задан — броска предметом нет, и такие строки не считаются.
   */
  itemId?: string;
  /**
   * Свойства оружия броска — для условий `weapon.property` («Сражение
   * метательным оружием»). Не задано — бросок не оружием, условие не выполняется.
   */
  weaponProperties?: readonly string[];
  /**
   * Дальность САМОГО оружия броска — для условия `weapon.rangeType`
   * («Скрытая атака» дальнобойным оружием). Не вид атаки: у брошенного
   * кинжала атака дальнобойная, а оружие рукопашное. Не задано — бросок не
   * оружием, условие не выполняется.
   */
  weaponRangeType?: 'melee' | 'ranged';
  /**
   * Категория оружия броска — для условия `weapon.category` («простое
   * оружие»). Не задано — бросок не оружием или категории нет
   */
  weaponCategory?: string;
  /**
   * Вид оружия броска — для условия `weapon.baseType` («дубинка или боевой
   * посох»). Не задано — бросок не оружием, условие не выполняется
   */
  weaponBaseType?: string;
  /**
   * Модификаторы броска взяты из разбора оружия на листе
   * (`describeWeaponAttack` / `describeWeaponDamage`). В разборе уже сидят
   * условные бонусы, чьё условие — только об оружии и листе
   * ({@link isWeaponSheetChange}); бросок их второй раз не прибавляет
   */
  weaponBreakdown?: boolean;
  /**
   * Бросок — безоружный удар: для условий `attack.unarmed === true / false`.
   * Не задано — бросок не кулаком
   */
  unarmedAttack?: boolean;
  /**
   * Удар из запаса бесплатных ударов («Шквал ударов»): для условия
   * `attack.flurry === true`. Не задано — удар обычный
   */
  flurryStrike?: boolean;
  /**
   * В этой атаке идёт Скрытая атака — для зависимых строк (условие
   * `attack.sneakAttack === true`). Ставит тот, кто её решил
   * (`resolveSneakAttack`): условия выполнены, переключатель включён, лимит
   * хода свободен.
   */
  sneakAttack?: boolean;
  /**
   * Раунд идущего боя — для условий `combat.round` («Ликвидация» в первом
   * раунде). Не задан — боя нет, условия не выполняются.
   */
  combatRound?: number;
  /**
   * Состояние HP цели — для условий `target.hp.*` (напр. «Убийца»/«Окровавлен»),
   * и её тип — для условий `target.creatureType`. Отсутствует вне
   * таргет-контекста; такие условия тогда не срабатывают.
   */
  target?: {
    currentHp: number;
    maxHp: number;
    creatureType?: CreatureCategory;
    /** Дополнительные типы цели — наравне с основным */
    extraCreatureTypes?: readonly CreatureCategory[];
    /** Кто пометил цель (`mark.bySource`) — для условия `target.markedBySelf` */
    markedBy?: readonly string[];
    /**
     * Кто держит цель в захвате (источники её состояния «Схвачен») — для
     * условия `target.grappledBySelf`
     */
    grappledBy?: readonly string[];
    /** Сущность цели — защитные эффекты цели в броске атаки */
    entityId?: string;
    /**
     * Ходила ли цель в этом бою — для `target.hasActed`. Не задано — боя
     * нет, условие не выполняется
     */
    hasActed?: boolean;
    /**
     * Союзники бросающего в 5 фт от цели и их состояния — для условий
     * «союзник рядом с целью». Считает клиент по фишкам сцены
     */
    adjacentAllies?: readonly AdjacentAllyState[];
  };
  /**
   * Свойства НОСИТЕЛЯ эффекта — для условий семейства `self.*`.
   *
   * Плоские бонусы с такими условиями считаются уже на листе (фазы 2 и 3), и
   * при броске их повторно НЕ суммируют; здесь свойства нужны кость-формулам
   * бонус-урона, которые в статы не попадают никогда.
   */
  self?: CarrierContext;
  /**
   * Тот, кто вызвал бросок, — у спасброска: заклинатель, существо, наложивший
   * эффект. Для условий `source.creatureType`; нет — такие условия не
   * выполняются.
   */
  source?: {
    creatureType?: CreatureCategory;
    /** Школа заклинания, вызвавшего спасбросок (`source.spellSchool`) */
    spellSchool?: string;
    /** Типы урона того, что вызвало спасбросок (`source.damageType`) */
    damageTypes?: readonly string[];
  };
  /**
   * Кто наложил эффект, чьё условие сейчас оценивается, — для
   * `target.isSource`. Ставит сам перебор эффектов ({@link scopeRollContext}):
   * у каждого эффекта наложивший свой.
   */
  effectSourceId?: string;
}

/**
 * Контекст броска для условий одного эффекта: с его наложившим.
 *
 * @param rollContext - контекст броска
 * @param effect - эффект, чьи условия оцениваются
 * @returns тот же контекст либо копия с наложившим этого эффекта
 */
function scopeRollContext(
  rollContext: RollContext,
  effect: Pick<ActiveEffect, 'sourceActorId'>,
): RollContext {
  return rollContext.effectSourceId === effect.sourceActorId
    ? rollContext
    : { ...rollContext, effectSourceId: effect.sourceActorId };
}

/**
 * Поля контекста броска об оружии: предмет («только этим предметом»),
 * свойства («метательным оружием»), дальность самого оружия, вид, признак
 * безоружного удара и отметка «модификаторы — из разбора оружия». Один
 * сборщик на все пути удара оружием.
 *
 * @param weapon - оружие броска
 * @returns поля контекста броска
 */
export function buildWeaponRollContext(
  weapon: ConditionWeapon,
): Pick<
  RollContext,
  | 'itemId'
  | 'weaponProperties'
  | 'weaponRangeType'
  | 'weaponCategory'
  | 'weaponBaseType'
  | 'unarmedAttack'
  | 'weaponBreakdown'
> {
  return {
    itemId: weapon.id,
    ...buildWeaponConditionFacts(weapon),
    weaponBreakdown: true,
  };
}

/**
 * Свойства носителя, по которым считаются условия семейства `self.*`.
 *
 * Все они известны по самому листу и от броска не зависят, поэтому и живут
 * одним объектом: следующее такое условие добавляется полем сюда, а не ещё
 * одним параметром в сигнатуры фаз пайплайна.
 */
export interface CarrierContext {
  /** Сама сущность-носитель — для условия `target.markedBySelf` */
  entityId?: string;
  /** Тип существа — для `self.creatureType === "..."` */
  creatureType?: CreatureCategory;
  /** Дополнительные типы существа — наравне с основным */
  extraCreatureTypes?: readonly CreatureCategory[];
  /** Вид персонажа или подтип статблока — для `self.species === "..."` */
  speciesNames?: readonly string[];
  /** Надетый доспех и щит — для `self.armor === "..."` */
  armor?: CarrierArmorState;
  /**
   * Инструменты в снаряжении (виды `baseToolType`) — для `self.tool === "…"`:
   * «Отравить» Хитрого удара требует набор отравителя при себе
   */
  toolKeys?: readonly string[];
  /**
   * В руках есть оружие (надетое) — для `self.weapon === "none"` («Безоружный
   * бой»: к8, когда руки свободны от оружия и щита)
   */
  holdsWeapon?: boolean;
}

/**
 * Собирает свойства носителя для условий эффектов на листе и во время броска.
 * @param carrier - персонаж или существо, несущее эффект
 * @returns тип существа, вид и состояние надетого доспеха
 */
export function buildCarrierContext(carrier: DnDSceneEntity): CarrierContext {
  return {
    entityId: carrier.id,
    creatureType: resolveEntityCreatureType(carrier),
    extraCreatureTypes: resolveEntityExtraCreatureTypes(carrier),
    speciesNames: listEntitySpeciesNames(carrier),
    armor: getCarrierArmorState(carrier),
    toolKeys: (carrier.equipment ?? []).flatMap((equipmentItem) =>
      equipmentItem.baseToolType ? [equipmentItem.baseToolType] : [],
    ),
    // Надетое оружие — в руках: то же правило, что у «Уронить из рук»
    holdsWeapon: (carrier.equipment ?? []).some(
      (equipmentItem) =>
        equipmentItem.type === 'weapon' && equipmentItem.equipped === true,
    ),
  };
}

// Тип `IncomingAttackContext` вынесен в нейтральный контракт
// (`../contracts/combat`) и реэкспортится выше.

/**
 * Входящая атака в D&D-форме: ядро передаёт контекст системе как есть, и
 * клиент системы кладёт в него тип атакующего.
 */
export interface DndIncomingAttackContext extends IncomingAttackContext {
  /** Тип атакующего — для `incoming.attackerCreatureType === "…"` */
  attackerCreatureType?: CreatureCategory;
  /** Дополнительные типы атакующего — наравне с основным */
  attackerExtraCreatureTypes?: readonly CreatureCategory[];
  /** Кто атакует — для `incoming.attackerIsSource` */
  attackerId?: string;
}

/** Бросок без преимущества и помехи — для условий, где броска ещё нет */
const NEUTRAL_ROLL_CONTEXT: RollContext = {
  hasAdvantage: false,
  hasDisadvantage: false,
};

/** Условие строки «цель помечена мной» (Метка охотника, Сглаз) */
export const MARKED_BY_SELF_CONDITION = 'target.markedBySelf';

/** Флаг метки на эффекте цели */
const MARK_FLAG = 'mark.bySource';

/**
 * Кто пометил сущность: источники её активных эффектов с флагом метки.
 *
 * @param entity - цель
 * @returns идентификаторы пометивших
 */
export function listEntityMarkSources(entity: DnDSceneEntity): string[] {
  return (entity.activeEffects ?? []).flatMap((effect) =>
    !isEffectDormant(effect)
    && effect.sourceActorId
    && effect.flags.includes(MARK_FLAG)
      ? [effect.sourceActorId]
      : [],
  );
}

/**
 * Кто держит сущность в захвате: источники её действующих эффектов с
 * состоянием «Схвачен». Захват, повешенный рукой, источника не знает — его
 * здесь нет.
 *
 * @param entity - цель
 * @returns идентификаторы держащих
 */
export function listEntityGrapplers(entity: DnDSceneEntity): string[] {
  return (entity.activeEffects ?? []).flatMap((effect) =>
    !isEffectDormant(effect)
    && effect.sourceActorId
    && effect.conditionKey === GRAPPLED_CONDITION_KEY
      ? [effect.sourceActorId]
      : [],
  );
}

/**
 * Маппинг условий `target.hp.*` на гейты состояния HP цели.
 * Используется и для прямой оценки ({@link evaluateCondition}), и для
 * отложенной per-target оценки, когда единой цели на касте нет
 * ({@link collectBonusDamageFormulas}).
 */
const TARGET_HP_CONDITION_GATES: Record<string, TargetHpGate> = {
  'target.hp.value === target.hp.max': 'full',
  'target.hp.value < target.hp.max': 'notFull',
  'target.hp.value <= (target.hp.max / 2)': 'halfOrLess',
};

/**
 * Возвращает гейт состояния HP цели для условия change (если это условие
 * `target.hp.*`).
 *
 * @param condition - строка условия
 * @returns гейт или undefined (условие не про HP цели)
 */
export function targetHpGateForCondition(
  condition: string,
): TargetHpGate | undefined {
  return TARGET_HP_CONDITION_GATES[condition.trim()];
}

/**
 * Проверяет состояние HP против гейта (единая семантика гейтов
 * `full`/`notFull`/`halfOrLess` для условий и per-target фильтра оркестратора).
 *
 * @param gate - гейт состояния HP
 * @param currentHp - текущее HP
 * @param maxHp - максимальное HP
 * @returns true если состояние HP проходит гейт
 */
export function targetHpGateMatches(
  gate: TargetHpGate,
  currentHp: number,
  maxHp: number,
): boolean {
  if (gate === 'full') {
    return currentHp >= maxHp;
  }

  if (gate === 'halfOrLess') {
    return currentHp <= maxHp / 2;
  }

  return currentHp < maxHp;
}

// ── Условия по типу существа ──────────────────────────────────

/**
 * Вид доспеха, названный условием `self.armor === "heavy"`.
 *
 * @param condition - строка условия
 * @returns вид доспеха либо undefined (другое семейство/неизвестный вид)
 */
function parseArmorCondition(
  condition: string,
): ArmorConditionKind | undefined {
  const trimmed = condition.trim();

  if (!trimmed.startsWith(CARRIER_ARMOR_CONDITION_PREFIX)) {
    return undefined;
  }

  const quoted = trimmed.slice(CARRIER_ARMOR_CONDITION_PREFIX.length).trim();
  const value = quoted.replace(/^["']|["']$/g, '');

  return isArmorConditionKind(value) ? value : undefined;
}

/**
 * Условие ли это о НОСИТЕЛЕ эффекта — про одну часть составного условия.
 *
 * @param part - часть условия
 * @returns `true`, если часть о носителе
 */
function isCarrierConditionPart(part: string): boolean {
  return (
    parseCreatureTypeCondition(part, 'self.creatureType') !== undefined
    || part.startsWith(CARRIER_ARMOR_CONDITION_PREFIX)
    || parseCarrierSpeciesCondition(part) !== undefined
    || parseQuotedCondition(part, CARRIER_TOOL_CONDITION_PREFIX) !== undefined
    || parseQuotedCondition(part, CARRIER_WEAPON_CONDITION_PREFIX) !== undefined
  );
}

/**
 * Условие ли это о НОСИТЕЛЕ эффекта.
 *
 * Такие условия статические: свойства носителя известны по листу, поэтому они
 * считаются в фазах 2 и 3 пайплайна, а не в момент броска. Отличать их
 * необходимо: плоский бонус с таким условием уже сидит в статах, и при броске
 * его нельзя прибавлять второй раз.
 *
 * Составное условие считается «о носителе», только если о носителе КАЖДАЯ его
 * часть. Смешанное («в доспехе И цель ранена») проверить по листу нечем, и оно
 * целиком уходит в оценку при броске.
 *
 * @param condition - строка условия
 * @returns `true`, если условие о носителе
 */
function isCarrierCondition(condition: string): boolean {
  // «Или» по листу не считается: ветки пришлось бы класть в постоянные числа
  // по отдельности. Такое условие целиком уходит в бросок
  if (hasConditionAlternatives(condition)) {
    return false;
  }

  const parts = splitConditionParts(condition);

  return parts.length > 0 && parts.every(isCarrierConditionPart);
}

/**
 * Выполняется ли одна часть условия носителя при данных его свойствах.
 *
 * @param part - часть условия
 * @param carrier - свойства носителя (undefined — считать нечем)
 * @returns `true`, если часть выполняется
 */
function carrierConditionPartMatches(
  part: string,
  carrier: CarrierContext | undefined,
): boolean {
  const wantedTool = parseQuotedCondition(part, CARRIER_TOOL_CONDITION_PREFIX);

  const wantedWeapon = parseQuotedCondition(
    part,
    CARRIER_WEAPON_CONDITION_PREFIX,
  );

  // Оружие в руках известно только с носителем: без него и с незнакомым
  // значением часть не выполняется
  if (wantedWeapon !== undefined) {
    const wantsWeapon = wantedWeapon === 'any';

    return (
      (wantsWeapon || wantedWeapon === 'none')
      && carrier?.holdsWeapon === wantsWeapon
    );
  }

  if (wantedTool !== undefined) {
    return carrier?.toolKeys?.includes(wantedTool) ?? false;
  }

  const wantedArmor = parseArmorCondition(part);

  if (wantedArmor !== undefined) {
    return armorConditionMatches(wantedArmor, carrier?.armor);
  }

  const speciesCondition = parseCarrierSpeciesCondition(part);

  if (speciesCondition !== undefined) {
    // Вид известен только с носителем: без него считать нечем
    return (
      carrier?.speciesNames !== undefined
      && speciesConditionHolds(speciesCondition, carrier.speciesNames)
    );
  }

  const typeCondition = parseCreatureTypeCondition(part, 'self.creatureType');

  return (
    typeCondition !== undefined
    && creatureTypeConditionHolds(
      typeCondition,
      carrier?.creatureType,
      carrier?.extraCreatureTypes,
    )
  );
}

/**
 * Выполняется ли условие носителя целиком: части соединены «и».
 *
 * @param condition - строка условия
 * @param carrier - свойства носителя (undefined — считать нечем)
 * @returns `true`, если выполняются все части
 */
function carrierConditionMatches(
  condition: string,
  carrier: CarrierContext | undefined,
): boolean {
  return conditionHolds(condition, (part) =>
    carrierConditionPartMatches(part, carrier),
  );
}

/**
 * Пропускает ли фаза листа это условное изменение.
 *
 * Условия броска (преимущество, хиты цели, вид входящей атаки) на листе не
 * считаются — их оценивают в момент броска. Условие носителя, наоборот, тут и
 * считается: тип носителя от броска не зависит.
 *
 * @param change - изменение эффекта
 * @param carrier - свойства носителя
 * @returns `true`, если изменение на листе применять не нужно
 */
function skipChangeOnSheet(
  change: EffectChange,
  carrier: CarrierContext | undefined,
): boolean {
  if (!change.condition) {
    return false;
  }

  return (
    !isCarrierCondition(change.condition)
    || !carrierConditionMatches(change.condition, carrier)
  );
}

/**
 * Оценивает условие EffectChange против контекста броска.
 *
 * Поддерживаемые паттерны:
 * - `roll.hasAdvantage === true`
 * - `roll.hasDisadvantage === true`
 * - `target.hp.value === target.hp.max` — у цели полное HP («Убийца»)
 * - `target.hp.value <= (target.hp.max / 2)` — у цели ≤ половины HP («Окровавлен»)
 * - `target.hp.value < target.hp.max` — цель ранена (не полное HP)
 *
 * Условия `target.hp.*` срабатывают только если в контексте есть HP цели;
 * иначе возвращают false (нет цели — нет состояния). Для кость-формул
 * бонус-урона без единой цели такие условия не гасятся, а откладываются в
 * per-target гейт ({@link collectBonusDamageFormulas}); отложить умеет только
 * одиночное условие, составное с частью о цели там просто не сработает.
 *
 * Части, соединённые `&&`, обязаны выполниться все; группы, соединённые
 * `||`, — хоть одна.
 *
 * @param condition - строка условия
 * @param rollContext - контекст текущего броска
 * @returns true если условие выполняется
 */
export function evaluateCondition(
  condition: string,
  rollContext: RollContext,
): boolean {
  return conditionHolds(condition, (part) =>
    evaluateConditionPart(part, rollContext),
  );
}

/**
 * Значение в кавычках после приставки условия: `prefix"value"`.
 *
 * @param condition - часть условия
 * @param prefix - приставка семейства
 * @returns значение либо `undefined`, если часть не из семейства
 */
function parseQuotedCondition(
  condition: string,
  prefix: string,
): string | undefined {
  if (!condition.startsWith(prefix)) {
    return undefined;
  }

  const value = condition
    .slice(prefix.length)
    .trim()
    .replace(/^["']|["']$/g, '');

  return value || undefined;
}

/** Целое число условия раунда */
const COMBAT_ROUND_NUMBER_PATTERN = /^\d+$/;

/**
 * Проверка раунда боя по условию `combat.round === N` / `combat.round >= N`.
 *
 * @param part - часть условия
 * @returns проверка номера раунда либо `undefined`, если часть не о раунде
 */
function matchCombatRoundCondition(
  part: string,
): ((round: number) => boolean) | undefined {
  for (const [prefix, holds] of [
    [
      COMBAT_ROUND_CONDITION_PREFIX,
      (round: number, wanted: number) => round === wanted,
    ],
    [
      COMBAT_ROUND_AT_LEAST_CONDITION_PREFIX,
      (round: number, wanted: number) => round >= wanted,
    ],
  ] as const) {
    if (!part.startsWith(prefix)) {
      continue;
    }

    const value = part.slice(prefix.length).trim();

    if (!COMBAT_ROUND_NUMBER_PATTERN.test(value)) {
      return undefined;
    }

    return (round) => holds(round, Number(value));
  }

  return undefined;
}

/**
 * Проверка союзника рядом с целью по условию семейства «союзник рядом».
 *
 * @param part - часть условия
 * @returns проверка союзника либо `undefined`, если часть не из семейства
 */
function matchAdjacentAlly(
  part: string,
): ((ally: AdjacentAllyState) => boolean) | undefined {
  if (part === TARGET_ALLY_ADJACENT_CONDITION) {
    return (ally) => !ally.conditions.includes(INCAPACITATED_CONDITION_KEY);
  }

  if (part === TARGET_ANY_ALLY_ADJACENT_CONDITION) {
    return () => true;
  }

  const withCondition = parseQuotedCondition(
    part,
    TARGET_ALLY_WITH_CONDITION_PREFIX,
  );

  if (withCondition) {
    return (ally) => ally.conditions.includes(withCondition);
  }

  const withoutCondition = parseQuotedCondition(
    part,
    TARGET_ALLY_WITHOUT_CONDITION_PREFIX,
  );

  if (withoutCondition) {
    return (ally) => !ally.conditions.includes(withoutCondition);
  }

  return undefined;
}

/**
 * Оценивает одну часть условия против контекста броска. Общая для модификаторов
 * и срабатываний (`triggerConditions.ts`): словарь один.
 *
 * @param trimmed - часть условия, уже обрезанная по краям
 * @param rollContext - контекст текущего броска
 * @returns true если часть выполняется
 */
export function evaluateConditionPart(
  trimmed: string,
  rollContext: RollContext,
): boolean {
  if (trimmed === ROLL_ADVANTAGE_CONDITION) {
    return rollContext.hasAdvantage;
  }

  if (trimmed === ROLL_DISADVANTAGE_CONDITION) {
    return rollContext.hasDisadvantage;
  }

  if (trimmed === ROLL_NO_DISADVANTAGE_CONDITION) {
    return !rollContext.hasDisadvantage;
  }

  if (trimmed === SNEAK_ATTACK_APPLIED_CONDITION) {
    return rollContext.sneakAttack === true;
  }

  // Вид удара, вид, категория, свойства и дальность оружия — тем же правилом,
  // что в разборе оружия на листе
  const weaponPart = weaponConditionPartHolds(trimmed, rollContext);

  if (weaponPart !== undefined) {
    return weaponPart;
  }

  if (trimmed === FLURRY_STRIKE_CONDITION) {
    return rollContext.flurryStrike === true;
  }

  if (trimmed === TARGET_NOT_ACTED_CONDITION) {
    return rollContext.target?.hasActed === false;
  }

  const combatRound = matchCombatRoundCondition(trimmed);

  if (combatRound) {
    return (
      rollContext.combatRound !== undefined
      && combatRound(rollContext.combatRound)
    );
  }

  // Условия по состоянию HP цели
  const { target } = rollContext;

  // Рядом с целью союзник бросающего — нужного состояния
  const allyMatches = matchAdjacentAlly(trimmed);

  if (allyMatches) {
    return (target?.adjacentAllies ?? []).some(allyMatches);
  }

  // Метка: цель помечена тем, кто сейчас бросает
  if (trimmed === MARKED_BY_SELF_CONDITION) {
    const selfId = rollContext.self?.entityId;

    return Boolean(selfId && target?.markedBy?.includes(selfId));
  }

  // Захват: цель схвачена тем, кто сейчас бросает
  if (trimmed === GRAPPLED_BY_SELF_CONDITION) {
    const selfId = rollContext.self?.entityId;

    return Boolean(selfId && target?.grappledBy?.includes(selfId));
  }

  // Цель броска — тот, кто наложил этот эффект, либо не он. Без цели или
  // без наложившего данных нет: часть не выполняется
  if (
    trimmed === TARGET_IS_SOURCE_CONDITION
    || trimmed === TARGET_NOT_SOURCE_CONDITION
  ) {
    const targetId = target?.entityId;
    const sourceId = rollContext.effectSourceId;

    return (
      targetId !== undefined
      && sourceId !== undefined
      && (targetId === sourceId) === (trimmed === TARGET_IS_SOURCE_CONDITION)
    );
  }

  const hpGate = TARGET_HP_CONDITION_GATES[trimmed];

  if (hpGate) {
    return target
      ? targetHpGateMatches(hpGate, target.currentHp, target.maxHp)
      : false;
  }

  // Свойства носителя: известны вне броска, поэтому и здесь берутся из
  // контекста, а не из цели
  if (isCarrierConditionPart(trimmed)) {
    return carrierConditionPartMatches(trimmed, rollContext.self);
  }

  // Тип цели
  const targetType = parseCreatureTypeCondition(trimmed, 'target.creatureType');

  if (targetType !== undefined) {
    return creatureTypeConditionHolds(
      targetType,
      target?.creatureType,
      target?.extraCreatureTypes,
    );
  }

  const sourceType = parseCreatureTypeCondition(trimmed, 'source.creatureType');

  if (sourceType !== undefined) {
    return creatureTypeConditionHolds(
      sourceType,
      rollContext.source?.creatureType,
    );
  }

  // Школа и типы урона того, что вызвало спасбросок
  const sourceHolds = saveSourceConditionHolds(trimmed, rollContext.source);

  if (sourceHolds !== undefined) {
    return sourceHolds;
  }

  // Неизвестное условие — не применяем
  return false;
}

/**
 * Типы цели, названные условием `target.creatureType === "…"` (если это оно).
 *
 * Нужны для отложенной per-target оценки, когда единой цели на броске нет, —
 * так же, как {@link targetHpGateForCondition} для условий по хитам. Цель
 * одного типа проходит ровно одну ветку списка, поэтому список раскладывается
 * по веткам без задвоения. «Не из списка» веткой не выразить: такое условие
 * без единой цели не выполняется.
 *
 * @param condition - строка условия
 * @returns типы либо `undefined` (условие не про тип цели или с отрицанием)
 */
function targetTypeGatesForCondition(
  condition: string,
): CreatureCategory[] | undefined {
  const typeCondition = parseCreatureTypeCondition(
    condition,
    'target.creatureType',
  );

  return typeCondition && !typeCondition.negate
    ? typeCondition.types
    : undefined;
}

/**
 * Оценивает условие защитного эффекта против контекста входящей атаки.
 *
 * Поддерживаемые паттерны:
 * - `incoming.attackType === "ranged"` — от дальнобойных атак
 * - `incoming.attackType === "melee"` — от рукопашных атак
 * - `incoming.attackType === "spell"` — от атак заклинаниями
 *
 * @param condition - строка условия
 * @param attackContext - контекст входящей атаки
 * @param effectSourceId - кто наложил эффект с этим условием
 * @returns true если условие выполняется
 */
function evaluateDefensiveCondition(
  condition: string,
  attackContext: DndIncomingAttackContext,
  effectSourceId?: string,
): boolean {
  return conditionHolds(condition, (part) =>
    evaluateDefensiveConditionPart(part, attackContext, effectSourceId),
  );
}

/**
 * Одна часть защитного условия: вид входящей атаки, тип атакующего или «атакует
 * (не) наложивший эффект».
 *
 * @param trimmed - часть условия
 * @param attackContext - контекст входящей атаки
 * @param effectSourceId - кто наложил эффект с этим условием
 * @returns true если часть выполняется
 */
function evaluateDefensiveConditionPart(
  trimmed: string,
  attackContext: DndIncomingAttackContext,
  effectSourceId?: string,
): boolean {
  // Атакует тот, кто наложил этот эффект, либо не он. Без атакующего или без
  // наложившего данных нет: часть не выполняется
  if (
    trimmed === INCOMING_ATTACKER_IS_SOURCE_CONDITION
    || trimmed === INCOMING_ATTACKER_NOT_SOURCE_CONDITION
  ) {
    const { attackerId } = attackContext;

    return (
      attackerId !== undefined
      && effectSourceId !== undefined
      && (attackerId === effectSourceId)
        === (trimmed === INCOMING_ATTACKER_IS_SOURCE_CONDITION)
    );
  }

  if (trimmed === 'incoming.attackType === "ranged"') {
    return attackContext.attackType === 'ranged';
  }

  if (trimmed === 'incoming.attackType === "melee"') {
    return attackContext.attackType === 'melee';
  }

  if (trimmed === 'incoming.attackType === "spell"') {
    return attackContext.attackType === 'spell';
  }

  const attackerType = parseCreatureTypeCondition(
    trimmed,
    'incoming.attackerCreatureType',
  );

  return (
    attackerType !== undefined
    && creatureTypeConditionHolds(
      attackerType,
      attackContext.attackerCreatureType,
      attackContext.attackerExtraCreatureTypes,
    )
  );
}

/**
 * Действует ли эффект только в бросках: у него условие броска не о носителе.
 *
 * @param effect - эффект
 * @returns `true`, если эффекта нет в числах листа
 */
export function isRollOnlyEffect(
  effect: Pick<ActiveEffect, 'rollCondition'>,
): boolean {
  return (
    effect.rollCondition !== undefined
    && !isCarrierCondition(effect.rollCondition)
  );
}

/**
 * Входит ли эффект в числа листа: без условия броска либо с условием о
 * носителе, которое выполнено.
 *
 * @param effect - эффект
 * @param carrier - свойства носителя
 * @returns `true`, если эффект считается на листе
 */
function effectAppliesOnSheet(
  effect: ActiveEffect,
  carrier: CarrierContext | undefined,
): boolean {
  return (
    effect.rollCondition === undefined
    || (!isRollOnlyEffect(effect)
      && carrierConditionMatches(effect.rollCondition, carrier))
  );
}

/**
 * Выполнено ли условие броска эффекта в этом броске. Эффект без условия —
 * всегда.
 *
 * @param effect - эффект
 * @param rollContext - контекст броска
 * @returns `true`, если эффект действует в броске
 */
function rollConditionHolds(
  effect: ActiveEffect,
  rollContext: RollContext,
): boolean {
  return (
    effect.rollCondition === undefined
    || evaluateCondition(
      effect.rollCondition,
      scopeRollContext(rollContext, effect),
    )
  );
}

/**
 * Защитные эффекты, действующие против этой атаки: без условия броска либо с
 * выполненным условием входящей атаки.
 *
 * @param effects - эффекты защитника
 * @param attackContext - входящая атака
 * @returns действующие эффекты
 */
function listIncomingAttackEffects(
  effects: readonly ActiveEffect[],
  attackContext: DndIncomingAttackContext,
): ActiveEffect[] {
  return effects.filter(
    (effect) =>
      !isEffectDormant(effect)
      && (effect.rollCondition === undefined
        || evaluateDefensiveCondition(
          effect.rollCondition,
          attackContext,
          effect.sourceActorId,
        )),
  );
}

/**
 * Флаги эффектов «только в бросках», чьё условие выполнено в этом броске:
 * «Тактика стаи» даёт преимущество, пока рядом с целью союзник.
 *
 * @param effects - эффекты бросающего
 * @param rollContext - контекст броска
 * @returns флаги
 */
export function collectRollConditionFlags(
  effects: readonly ActiveEffect[],
  rollContext: RollContext,
): string[] {
  return effects.flatMap((effect) =>
    !isEffectDormant(effect)
    && isRollOnlyEffect(effect)
    && rollConditionHolds(effect, rollContext)
      ? effect.flags
      : [],
  );
}

/** Ключ строки изменения с порогом крита */
const CRIT_THRESHOLD_KEY: EffectTargetKey = 'critThreshold';

/**
 * Порог крита в этом броске. Порог листа уже учёл строки без условия и с
 * условием о носителе; здесь добавляются строки, чьё условие — о броске:
 * «крит на 19–20 по существам из вашего Гримуара» (`target.creatureType`).
 * Порог только понижается: из нескольких действует самый низкий.
 *
 * @param effects - эффекты бросающего (с аурами карты)
 * @param sheetThreshold - порог листа
 * @param rollContext - контекст броска с целью
 * @param formulaContext - контекст формул бросающего
 * @returns порог крита для броска
 */
export function resolveRollCritThreshold(
  effects: readonly ActiveEffect[],
  sheetThreshold: number,
  rollContext: RollContext,
  formulaContext?: FormulaContext,
): number {
  let threshold = sheetThreshold;

  for (const effect of effects) {
    if (isEffectDormant(effect) || !rollConditionHolds(effect, rollContext)) {
      continue;
    }

    const rollOnly = isRollOnlyEffect(effect);

    for (const change of effect.changes) {
      if (change.key !== CRIT_THRESHOLD_KEY) {
        continue;
      }

      // Строка без условия и с условием о носителе уже сидит в пороге листа
      if (
        !rollOnly
        && (!change.condition || isCarrierCondition(change.condition))
      ) {
        continue;
      }

      if (
        change.condition
        && !evaluateCondition(
          change.condition,
          scopeRollContext(rollContext, effect),
        )
      ) {
        continue;
      }

      const value = resolveConditionalValue(change.value, formulaContext);

      if (value > 0) {
        threshold = Math.min(threshold, value);
      }
    }
  }

  return threshold;
}

/**
 * Флаги защитника, которые включает входящая атака: «Защита от добра и зла»
 * даёт помеху атакам исчадий.
 *
 * @param effects - эффекты защитника
 * @param attackContext - входящая атака
 * @returns флаги
 */
export function collectIncomingAttackFlags(
  effects: readonly ActiveEffect[],
  attackContext: DndIncomingAttackContext,
): string[] {
  return listIncomingAttackEffects(effects, attackContext).flatMap((effect) =>
    isRollOnlyEffect(effect) ? effect.flags : [],
  );
}

/**
 * Прибавки атакующему от защитника («Атаки по носителю»): формулы для
 * добавления к d20 атакующего.
 *
 * @param effects - эффекты защитника
 * @param attackContext - входящая атака
 * @param formulaContext - переменные защитника
 * @returns формулы
 */
export function collectIncomingAttackRollFormulas(
  effects: readonly ActiveEffect[],
  attackContext: DndIncomingAttackContext,
  formulaContext?: FormulaContext,
): string[] {
  const applicable = listIncomingAttackEffects(effects, attackContext).map(
    (effect) => ({
      ...effect,
      rollCondition: undefined,
      changes: effect.changes.flatMap((change) =>
        change.key === ATTACKS_AGAINST_KEY
        && (!change.condition
          || evaluateDefensiveCondition(
            change.condition,
            attackContext,
            effect.sourceActorId,
          ))
          ? [{ ...change, condition: undefined }]
          : [],
      ),
    }),
  );

  return collectBonusRollFormulas(
    applicable,
    ATTACKS_AGAINST_KEY,
    NEUTRAL_ROLL_CONTEXT,
    formulaContext,
  );
}

/**
 * Вычисляет дополнительный бонус к AC защитника от условных эффектов.
 *
 * Проходит по всем активным эффектам актора, ищет changes с ключом `armorClass`
 * и условием типа `incoming.attackType === "ranged"`, и суммирует подходящие бонусы.
 *
 * @param effects - массив активных эффектов защитника
 * @param attackContext - контекст входящей атаки (тип: melee/ranged/spell)
 * @param formulaContext - контекст @-переменных; без него формулы не считаются
 * @returns суммарный условный бонус к AC
 */
export function evaluateDefensiveACBonus(
  effects: readonly ActiveEffect[],
  attackContext: DndIncomingAttackContext,
  formulaContext?: FormulaContext,
): number {
  let bonus = 0;

  for (const effect of listIncomingAttackEffects(effects, attackContext)) {
    // Эффект «только в бросках» в КД листа не вошёл: его безусловные строки
    // считаются здесь, против этой атаки
    const rollOnly = isRollOnlyEffect(effect);

    for (const change of effect.changes) {
      if (change.key !== 'armorClass' || (!change.condition && !rollOnly)) {
        continue;
      }

      if (
        !change.condition
        || evaluateDefensiveCondition(
          change.condition,
          attackContext,
          effect.sourceActorId,
        )
      ) {
        bonus += resolveConditionalValue(change.value, formulaContext);
      }
    }
  }

  return bonus;
}

/**
 * Вычисляет значение условного изменения.
 *
 * Условные бонусы считаются в момент броска, а не на листе, поэтому контекст
 * формул сюда доходит не всегда. Когда он есть — значение разбирается так же,
 * как у безусловных изменений (`@prof`, `@mod.dex` и прочие переменные);
 * когда нет — берётся только плоское число, а формула даёт 0 вместо `NaN`.
 *
 * @param value - строка значения изменения
 * @param formulaContext - контекст @-переменных, если он известен
 * @returns числовой вклад изменения
 */
function resolveConditionalValue(
  value: string,
  formulaContext: FormulaContext | undefined,
): number {
  if (formulaContext) {
    // Условный бонус только складывается: нечитаемое значение вклада не даёт
    return resolveChangeValue(value, formulaContext) ?? 0;
  }

  const plainValue = Number(value);

  return Number.isNaN(plainValue) ? 0 : plainValue;
}

/** Ключ урона «только этим предметом»: считается лишь у эффекта на предмете */
export const WEAPON_DAMAGE_KEY = 'damage.weapon';

/** Ключ атаки «только этим предметом» */
export const WEAPON_ATTACK_KEY = 'attack.weapon';

/** Ключ атаки заклинанием: его собирают броски каста персонажа и существа */
export const SPELL_ATTACK_KEY = 'attack.spell';

/** Ключи, привязанные к предмету: без предмета броска они ничего не дают */
const ITEM_SCOPED_KEYS: ReadonlySet<string> = new Set([
  WEAPON_DAMAGE_KEY,
  WEAPON_ATTACK_KEY,
]);

/**
 * Привязана ли строка к предмету. Такая строка не считается на листе — на ней
 * написано «только этим предметом», а каким именно, известно лишь в броске.
 *
 * @param changeKey - ключ строки
 * @returns `true`, если строка про конкретный предмет
 */
export function isItemScopedKey(changeKey: string): boolean {
  return ITEM_SCOPED_KEYS.has(changeKey);
}

/**
 * Достаётся ли строка этому предмету броска.
 *
 * Строка, привязанная к предмету, работает только у эффекта, который ЛЕЖИТ на
 * предмете (`carriedItemId` ставит сбор эффектов) и только когда бьют именно
 * им. Обычные строки предмет не разбирают вовсе.
 *
 * @param changeKey - ключ строки
 * @param effect - эффект, которому строка принадлежит
 * @param itemId - предмет текущего броска; нет — броска предметом нет
 * @returns `true`, если строку можно считать
 */
export function changeReachesItem(
  changeKey: string,
  effect: Pick<ActiveEffect, 'carriedItemId'>,
  itemId: string | undefined,
): boolean {
  if (!ITEM_SCOPED_KEYS.has(changeKey)) {
    return true;
  }

  return (
    itemId !== undefined
    && effect.carriedItemId !== undefined
    && effect.carriedItemId === itemId
  );
}

/**
 * Подходит ли строка изменения ключу урона.
 *
 * `damage.all` («Метка охотника» на все атаки) работает с любым видом урона:
 * рукопашным, дальнобойным и заклинанием — одна строка вместо трёх. Так же
 * `save.all` подходит спасброску любой характеристики.
 *
 * @param changeKey - ключ строки изменения
 * @param targetKey - ключ, для которого ищут бонусы
 * @returns `true`, если строка относится к этому ключу
 */
export function matchesDamageKey(
  changeKey: string,
  targetKey: EffectTargetKey,
): boolean {
  if (matchesRollKey(changeKey, targetKey)) {
    return true;
  }

  if (changeKey === ALL_DAMAGE_KEY) {
    return targetKey.startsWith('damage.');
  }

  // «Только этим предметом» — про удар оружием: заклинание предметом не бьют
  if (changeKey === WEAPON_DAMAGE_KEY) {
    return targetKey === 'damage.melee' || targetKey === 'damage.ranged';
  }

  if (changeKey === WEAPON_ATTACK_KEY) {
    return targetKey === 'attack.melee' || targetKey === 'attack.ranged';
  }

  return false;
}

/**
 * Вычисляет дополнительные бонусы от условных Active Effects
 * для указанного ключа (например `attack.melee`).
 *
 * Вызывается в момент броска, когда известен контекст (преимущество/помеха).
 * Возвращает суммарный бонус от всех подходящих условных changes.
 *
 * @param effects - массив активных эффектов (включая ауры)
 * @param targetKey - ключ, для которого ищем бонусы (например `attack.melee`)
 * @param rollContext - контекст текущего броска
 * @param formulaContext - контекст @-переменных; без него формулы не считаются
 * @returns суммарный бонус от условных эффектов
 */
export function evaluateConditionalBonuses(
  effects: readonly ActiveEffect[],
  targetKey: EffectTargetKey,
  rollContext: RollContext,
  formulaContext?: FormulaContext,
): number {
  let bonus = 0;

  for (const effect of effects) {
    if (isEffectDormant(effect) || !rollConditionHolds(effect, rollContext)) {
      continue;
    }

    // Эффекта «только в бросках» нет в статах: его строки считаются здесь все
    const rollOnly = isRollOnlyEffect(effect);

    for (const change of effect.changes) {
      if (
        !changeReachesItem(change.key, effect, rollContext.itemId)
        || (!change.condition && !rollOnly && !isItemScopedKey(change.key))
        || !matchesDamageKey(change.key, targetKey)
        || isDiceFormulaValue(change.value)
        // Бонус «при атаке Силой» уже сидит в разборе урона оружия — в броске
        // его второй раз не считаем
        || readAbilityDamageScope(change) !== undefined
        // Бонус с условием об оружии и листе тоже уже в разборе оружия, из
        // которого бросок оружием берёт модификатор
        || (rollContext.weaponBreakdown === true
          && isWeaponSheetChange(effect, change))
      ) {
        continue;
      }

      if (!change.condition) {
        bonus += resolveConditionalValue(change.value, formulaContext);

        continue;
      }

      // Условие носителя уже посчитано на листе (фазы 2 и 3), и его вклад сидит
      // в итоговых статах. Прибавить его здесь значило бы учесть бонус дважды
      if (isCarrierCondition(change.condition) && !rollOnly) {
        continue;
      }

      if (
        evaluateCondition(
          change.condition,
          scopeRollContext(rollContext, effect),
        )
      ) {
        bonus += resolveConditionalValue(change.value, formulaContext);
      }
    }
  }

  return bonus;
}

/**
 * Ключ прибавки к броску к20: атаке, спасброску, проверке, проверке навыка
 * или спасброску от смерти.
 *
 * Навык здесь наравне с проверками: «Наставление» даёт 1к4 к проверкам одного
 * навыка, и кость катается в броске, а не входит в число навыка на листе.
 *
 * @param key - ключ изменения
 * @returns `true` для ключа броска
 */
function isRollBonusKey(key: string): boolean {
  return (
    key.startsWith('attack.')
    || key.startsWith('save.')
    || key.startsWith('skill.')
    || key === ABILITY_CHECK_KEY
    || key === DEATH_SAVE_KEY
  );
}

/**
 * Бросается ли кость в строке с этим ключом: урон, атака, спасбросок, проверка
 * или навык. У прочих ключей («Класс доспеха», скорость) кость не бросает
 * никто — такая строка не значит ничего, и форма эффекта говорит об этом
 * автору.
 *
 * @param key - ключ изменения
 * @returns `true`, если кость в значении строки катается при броске
 */
export function isRollTimeDiceKey(key: string): boolean {
  return (
    key === ATTACKS_AGAINST_KEY
    || key === SNEAK_ATTACK_DAMAGE_KEY
    || key.startsWith('damage.')
    || isRollBonusKey(key)
  );
}

/**
 * Не действует ли строка нигде из-за «или» в условии. По листу условие с «или»
 * не считается ({@link isCarrierCondition}), а в броске читаются только ключи
 * бросков: урон, атака, спасбросок, проверка, порог крита, Скрытая атака и КД
 * против входящей атаки. «КД +1 в лёгком ИЛИ среднем доспехе» не сработала бы
 * ни на листе, ни в броске — форма эффекта предупреждает автора.
 *
 * @param change - строка эффекта
 * @returns `true`, если строка с «или» у ключа листа ничего не меняет
 */
export function isIgnoredAlternativesCondition(
  change: Pick<EffectChange, 'key' | 'condition'>,
): boolean {
  if (!change.condition || !hasConditionAlternatives(change.condition)) {
    return false;
  }

  if (
    isRollTimeDiceKey(change.key)
    || isSneakAttackKey(change.key)
    || change.key === CRIT_THRESHOLD_KEY
  ) {
    return false;
  }

  // КД с условием входящей атаки считает защита — там «или» работает
  return !(
    change.key === 'armorClass'
    && splitConditionGroups(change.condition)
      .flat()
      .some((part) => part.startsWith(INCOMING_CONDITION_PREFIX))
  );
}

/** К какому урону оружия относится бонус «при атаке характеристикой» */
export interface AbilityDamageScope {
  /** Урон рукопашного или дальнобойного оружия */
  range: 'melee' | 'ranged';
  /** Характеристика атаки, при которой бонус действует */
  ability: AbilityType;
}

/**
 * Бонус урона «при атаке характеристикой»: прибавка к урону рукопашного или
 * дальнобойного оружия с единственным условием `attack.ability === "…"`.
 * Составное условие сюда не попадает — оно остаётся условием броска.
 *
 * @param change - строка эффекта
 * @returns урон и характеристика либо `undefined`, если строка не такая
 */
export function readAbilityDamageScope(
  change: EffectChange,
): AbilityDamageScope | undefined {
  if (!change.condition || change.mode !== 'add') {
    return undefined;
  }

  let range: AbilityDamageScope['range'];

  if (change.key === 'damage.melee') {
    range = 'melee';
  } else if (change.key === 'damage.ranged') {
    range = 'ranged';
  } else {
    return undefined;
  }

  // Только одиночное условие: и «и», и «или» оставляют строку условием броска
  const parts = splitConditionParts(change.condition);

  if (parts.length !== 1 || hasConditionAlternatives(change.condition)) {
    return undefined;
  }

  const ability = parseQuotedCondition(
    parts[0],
    ATTACK_ABILITY_CONDITION_PREFIX,
  );

  return ability && isAbilityType(ability) ? { range, ability } : undefined;
}

/**
 * Копит бонус урона «при атаке характеристикой» в статах листа. Кость
 * («1к6») числом листа не бывает — такая строка катается только в броске.
 *
 * @param stats - статы актора (мутабельный клон)
 * @param scope - урон и характеристика бонуса
 * @param change - строка эффекта
 * @param formulaContext - контекст формул
 * @param sourceName - название эффекта — вкладом в разбор урона
 */
function addAbilityDamageBonus(
  stats: ResolvedActorStats,
  scope: AbilityDamageScope,
  change: EffectChange,
  formulaContext: FormulaContext,
  sourceName: string,
): void {
  if (isDiceFormulaValue(change.value)) {
    return;
  }

  const value = resolveChangeValue(change.value, formulaContext);

  if (value === undefined) {
    return;
  }

  const bonuses = stats.abilityDamageBonuses[scope.range];

  bonuses[scope.ability] = (bonuses[scope.ability] ?? 0) + value;

  recordEffectBonusSource(
    stats,
    buildAbilityDamageSourceKey(scope.range, scope.ability),
    sourceName,
    value,
  );
}

/** Определяет бонусы, которые нельзя вычислять как постоянное число листа. */
function isRollTimeDiceChange(change: EffectChange): boolean {
  // Прибавка атакующему — не число листа носителя вовсе
  if (change.key === ATTACKS_AGAINST_KEY) {
    return true;
  }

  // «Только этим предметом»: каким именно, известно лишь в момент броска —
  // на листе такая строка стала бы прибавкой ко всем атакам носителя
  if (isItemScopedKey(change.key)) {
    return true;
  }

  return (
    isDiceFormulaValue(change.value)
    && (change.key.startsWith('damage.') || isRollBonusKey(change.key))
  );
}

/** Линейные кубиковые бонусы одинаково исполняются клиентом и сервером. */
const ROLL_BONUS_FORMULA_REGEX =
  /^[+-]?(?:[1-9]\d*d[1-9]\d*|\d+)(?:[+-](?:[1-9]\d*d[1-9]\d*|\d+))*$/i;

/** Слагаемые уже проверенной линейной формулы: количество/грани либо целое число. */
const ROLL_BONUS_TERM_REGEX = /[+-]?(\d+)(?:d(\d+))?/gi;

/**
 * Проверяет числовые границы формулы до передачи клиентскому или серверному роллеру.
 * Отрицательная кость тоже расходует бюджет: знак меняет сумму, но не число бросков.
 * @param formula - нормализованная линейная кубиковая формула
 * @returns число костей либо undefined при выходе за безопасные ограничения
 */
function getBonusFormulaDiceCount(formula: string): number | undefined {
  let diceCount = 0;

  for (const term of formula.matchAll(ROLL_BONUS_TERM_REGEX)) {
    const value = Number(term[1]);

    if (!Number.isSafeInteger(value)) {
      return undefined;
    }

    if (term[2] === undefined) {
      continue;
    }

    const sides = Number(term[2]);

    if (!Number.isSafeInteger(sides) || sides > MAX_ROLL_BONUS_DIE_SIDES) {
      return undefined;
    }

    diceCount += value;

    if (diceCount > MAX_ROLL_BONUS_DICE) {
      return undefined;
    }
  }

  return diceCount;
}

/**
 * Собирает добавляемые кубиковые бонусы атаки или спасброска в момент броска.
 * Учитывает условия и переменные носителя; плоские изменения уже входят в статы.
 * Поддерживает суммы и разности костей и целых чисел, включая отрицательный бонус.
 * @param effects - действующие эффекты, включая ауры
 * @param targetKey - ключ атаки или спасброска
 * @param rollContext - фактический режим броска, носитель и цель
 * @param formulaContext - значения переменных носителя
 * @returns отдельные формулы для добавления к d20
 */
export function collectBonusRollFormulas(
  effects: readonly ActiveEffect[],
  targetKey: EffectTargetKey,
  rollContext: RollContext,
  formulaContext?: FormulaContext,
): string[] {
  const acceptsFlat = targetKey === ATTACKS_AGAINST_KEY;

  if (!isRollBonusKey(targetKey) && !acceptsFlat) {
    return [];
  }

  const formulas: string[] = [];

  let totalDiceCount = 0;

  for (const effect of effects) {
    if (isEffectDormant(effect) || !rollConditionHolds(effect, rollContext)) {
      continue;
    }

    // Плоские числа эффекта «только в бросках» в статы не вошли — они едут
    // формулой, как кости
    const flatAllowed = acceptsFlat || isRollOnlyEffect(effect);

    for (const change of effect.changes) {
      if (
        !matchesRollKey(change.key, targetKey)
        || change.mode !== 'add'
        || (!flatAllowed && !isDiceFormulaValue(change.value))
        || (change.condition
          && !evaluateCondition(
            change.condition,
            scopeRollContext(rollContext, effect),
          ))
      ) {
        continue;
      }

      try {
        const substituted = formulaContext
          ? substituteFormulaVariables(change.value, formulaContext)
          : change.value;

        // Подстановка отрицательных @-переменных оборачивает число в скобки.
        const formula = substituted
          .replace(/\s+/g, '')
          .replace(/[кд]/gi, 'd')
          .replace(/^\(-(\d+)\)/, '-$1')
          .replace(/(^|[+-])d/gi, '$11d')
          .replace(/\+\(-(\d+)\)/g, '-$1')
          .replace(/-\(-(\d+)\)/g, '+$1');

        if (!ROLL_BONUS_FORMULA_REGEX.test(formula)) {
          console.warn(
            '[ActiveEffects] Невалидный кубиковый бонус:',
            change.value,
          );

          continue;
        }

        const diceCount = getBonusFormulaDiceCount(formula);

        if (
          diceCount === undefined
          || totalDiceCount + diceCount > MAX_ROLL_BONUS_DICE
        ) {
          console.warn(
            '[ActiveEffects] Кубиковый бонус превышает безопасные ограничения:',
            change.value,
          );

          continue;
        }

        totalDiceCount += diceCount;
        formulas.push(formula);
      } catch (error: unknown) {
        console.warn(
          '[ActiveEffects] Невалидный кубиковый бонус:',
          change.value,
          error,
        );
      }
    }
  }

  return formulas;
}

// ── Бонус-части урона (кость-формулы в damage.*) ──────────────

/** Регэксп кубиковой нотации в значении change (напр. "2к6", "1d4", "к8"). */
const DICE_VALUE_REGEX = /\d*\s*[кдd]\s*\d+/i;

/**
 * Определяет, является ли значение change формулой костей (а не плоским числом).
 *
 * Значения в `damage.*`, `attack.*`, `save.*`, `skill.*` и проверках не входят
 * в постоянные статы. Их собирают при броске: collectBonusDamageFormulas для
 * урона, collectBonusRollFormulas для атаки, спасброска или проверки.
 *
 * @param value - строка значения change
 * @returns true если в значении есть кубиковая нотация
 */
export function isDiceFormulaValue(value: string): boolean {
  return DICE_VALUE_REGEX.test(value);
}

/**
 * Ничего ли не меняет модификатор: прибавка 0 или множитель 1. Такая строка —
 * почти всегда ошибка автора: преимущество он искал в модификаторах, а оно —
 * особое правило.
 *
 * @param change - модификатор
 * @returns `true`, если строка ни на что не влияет
 */
export function isNoOpEffectChange(
  change: Pick<EffectChange, 'key' | 'mode' | 'value'>,
): boolean {
  const value = change.value.trim();

  if (change.key === '' || value === '' || !Number.isFinite(Number(value))) {
    return false;
  }

  return (
    (change.mode === 'add' && Number(value) === 0)
    || (change.mode === 'multiply' && Number(value) === 1)
  );
}

/**
 * Проверяет, есть ли среди активных эффектов кость-формулы бонус-урона
 * для указанного ключа (`damage.melee` / `damage.ranged` / `damage.spell`).
 *
 * Условия change НЕ оцениваются — функция отвечает на вопрос «нужно ли вообще
 * идти многочастным путём урона», а сработают ли условные бонусы, решается
 * в момент броска ({@link collectBonusDamageFormulas}).
 *
 * @param effects - массив активных эффектов (включая ауры)
 * @param targetKey - ключ урона (например `damage.melee`)
 * @returns true если есть хотя бы одна кость-формула бонус-урона
 */
export function hasBonusDamageFormulas(
  effects: readonly ActiveEffect[],
  targetKey: EffectTargetKey,
  itemId?: string,
): boolean {
  for (const effect of effects) {
    if (isEffectDormant(effect)) {
      continue;
    }

    for (const change of effect.changes) {
      if (
        changeReachesItem(change.key, effect, itemId)
        && matchesDamageKey(change.key, targetKey)
        && isDiceFormulaValue(change.value)
      ) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Собирает кость-формулы бонус-урона из активных эффектов для указанного ключа.
 *
 * Дополнение к {@link evaluateConditionalBonuses}: та суммирует ПЛОСКИЕ числовые
 * бонусы, а эта возвращает формулы костей (напр. «2к6@dmg.fire@target.full») —
 * они катаются отдельными частями урона в многочастном пути. Условие change
 * оценивается против контекста броска; change без условия применяется всегда.
 * Особый случай — условие `target.hp.*` БЕЗ HP цели в контексте (AoE / снаряды:
 * единой цели нет): формула не гасится, а возвращается с отложенным гейтом
 * `conditionGate` — оркестратор оценит HP каждой цели в момент применения.
 * Откладывается только одиночное условие: с «или» ({@link evaluateCondition})
 * ветку цели в гейт не разложить, и без единой цели такая строка оценивается
 * сразу — её часть о хитах цели не выполняется.
 * Токены `@dmg.<type>`/`@target.*` остаются в формуле — их разбирает
 * `resolveBonusDamageParts` (spellUtils).
 *
 * @param effects - массив активных эффектов (включая ауры)
 * @param targetKey - ключ урона (например `damage.melee`)
 * @param rollContext - контекст текущего броска (преимущество/помеха, HP цели)
 * @returns массив формул бонус-урона, прошедших условия (или с отложенным гейтом)
 */
export function collectBonusDamageFormulas(
  effects: readonly ActiveEffect[],
  targetKey: EffectTargetKey,
  rollContext: RollContext,
): BonusDamageFormula[] {
  const formulas: BonusDamageFormula[] = [];

  for (const effect of effects) {
    if (isEffectDormant(effect) || !rollConditionHolds(effect, rollContext)) {
      continue;
    }

    for (const change of effect.changes) {
      if (
        !changeReachesItem(change.key, effect, rollContext.itemId)
        || !matchesDamageKey(change.key, targetKey)
        || !isDiceFormulaValue(change.value)
      ) {
        continue;
      }

      if (change.condition) {
        const conditionGate = targetHpGateForCondition(change.condition);

        if (conditionGate && rollContext.target === undefined) {
          // HP-условие без единой цели: откладываем в per-target гейт
          formulas.push({ formula: change.value, conditionGate });

          continue;
        }

        const conditionTypeGates = targetTypeGatesForCondition(
          change.condition,
        );

        if (conditionTypeGates && rollContext.target === undefined) {
          // Условие по типу цели без единой цели: тем же приёмом откладываем,
          // по ветке на тип списка — цель одного типа пройдёт ровно одну
          for (const conditionTypeGate of conditionTypeGates) {
            formulas.push({ formula: change.value, conditionTypeGate });
          }

          continue;
        }

        // Условие носителя здесь, наоборот, ОЦЕНИВАЕТСЯ: кость-формулы в
        // плоские статы не попадают никогда, и задвоения быть не может
        if (
          !evaluateCondition(
            change.condition,
            scopeRollContext(rollContext, effect),
          )
        ) {
          continue;
        }
      }

      formulas.push({ formula: change.value });
    }
  }

  return formulas;
}

/** Строка эффекта, выполненная в этом броске, вместе со своим эффектом */
export interface RollChangeMatch {
  /** Строка */
  change: EffectChange;
  /** Эффект строки — его имя и наложивший */
  effect: ActiveEffect;
}

/**
 * Строки с этим ключом, которые действуют в броске: эффект не спит, его
 * условие броска выполнено, условие строки — тоже (без условия — всегда).
 * Для ключей, которые читает сам бросок, а не лист (`sneakAttack.*`).
 *
 * Кнопки «Применить» спят, но приёмы Хитрого удара — строки как раз на
 * них: такие ключи читаются с `withUseButtons`, и кнопка тогда считается,
 * даже если выключена (у кнопок компендиума `disabled` смысла не имеет —
 * они спят и так).
 *
 * @param effects - эффекты бросающего (с аурами)
 * @param key - ключ строки
 * @param rollContext - контекст броска
 * @param withUseButtons - читать и эффекты-кнопки «Применить»
 * @returns подходящие строки по порядку эффектов
 */
export function collectRollTimeChanges(
  effects: readonly ActiveEffect[],
  key: EffectTargetKey,
  rollContext: RollContext,
  withUseButtons = false,
): RollChangeMatch[] {
  return effects.flatMap((effect) => {
    const asleep = withUseButtons
      ? !isUseActivatedEffect(effect) && isEffectDormant(effect)
      : isEffectDormant(effect);

    if (asleep || !rollConditionHolds(effect, rollContext)) {
      return [];
    }

    const scoped = scopeRollContext(rollContext, effect);

    return effect.changes.flatMap((change) =>
      change.key === key
      && (!change.condition || evaluateCondition(change.condition, scoped))
        ? [{ change, effect }]
        : [],
    );
  });
}

/**
 * Применяет один EffectChange к соответствующему полю ResolvedActorStats.
 *
 * @param stats - мутабельные статы (клон)
 * @param change - применяемое изменение
 * @param formulaContext - контекст для формул
 */
function applyChange(
  stats: ResolvedActorStats,
  change: EffectChange,
  formulaContext: FormulaContext,
): void {
  // Ключ ещё не выбран: строка заведена готовым пунктом меню ради условия, а что
  // менять, автор пока не назвал — менять нечего
  if (change.key === '') {
    return;
  }

  try {
    const resolvedValue = resolveChangeValue(change.value, formulaContext);

    // Значение не разобралось: строка эффекта не применяется вовсе. Иначе
    // «заменить» с пустым значением обнулило бы поле, и лист замер бы молча
    if (resolvedValue === undefined) {
      return;
    }

    const currentValue = getStatValue(stats, change.key);
    const newValue = applyMode(currentValue, resolvedValue, change.mode);

    setStatValue(stats, change.key, newValue);

    // Помечаем ключ как перезаписанный, чтобы Фаза 3 не добавляла базовые значения
    if (
      change.mode === 'override'
      || change.mode === 'upgrade'
      || change.mode === 'downgrade'
    ) {
      stats.overriddenKeys.add(change.key);
    }
  } catch (error) {
    console.warn(
      `[EffectPipeline] Ошибка применения эффекта (key: ${change.key}):`,
      error,
    );
  }
}

/**
 * Вычисляет числовое значение из строки (число или формула).
 *
 * Нечитаемое значение — это НЕ ноль: у режимов «заменить», «умножить» и
 * «понизить» ноль означал бы «обнулить поле», и пустая строка эффекта молча
 * гасила бы скорость, КД или хиты носителя. Такое изменение пропускается
 * целиком, поэтому неудача возвращается отдельным `undefined`, а не числом.
 *
 * @param value - строка со значением или формулой
 * @param formulaContext - контекст @-переменных
 * @returns числовое значение либо `undefined`, если значение не разбирается
 */
export function resolveChangeValue(
  value: string,
  formulaContext: FormulaContext,
): number | undefined {
  try {
    return evaluateFormula(value, formulaContext);
  } catch {
    console.warn(`[ActiveEffects] Невалидная формула: "${value}"`);

    return undefined;
  }
}

/**
 * Применяет режим изменения к текущему и новому значению.
 *
 * @param currentValue - текущее значение поля
 * @param resolvedValue - вычисленное значение из change
 * @param mode - режим применения
 * @returns результирующее значение
 */
function applyMode(
  currentValue: number,
  resolvedValue: number,
  mode: EffectChangeMode,
): number {
  switch (mode) {
    case 'add':
      return currentValue + resolvedValue;
    case 'multiply':
      return currentValue * resolvedValue;
    case 'override':
      return resolvedValue;
    case 'upgrade':
      return Math.max(currentValue, resolvedValue);
    case 'downgrade':
      return Math.min(currentValue, resolvedValue);
    case 'custom':
      // Custom mode = add (для расширяемости в будущем)
      return currentValue + resolvedValue;
    default:
      return currentValue;
  }
}

/**
 * Применяет изменения эффектов к числу, уже посчитанному по правилам листа.
 *
 * Используется Фазой 3 для производных ключей (спасброски, навыки, инициатива,
 * КД, бонус мастерства, Сл заклинаний): «повысить до» сравнивается с итоговым
 * значением листа, «заменить» его действительно заменяет, а не прибавляется.
 * Ключ помечается в `overriddenKeys` — лист рисует по этой пометке значок
 * «значение задано эффектом» — только когда режим замены ДЕЙСТВИТЕЛЬНО сдвинул
 * число: «повысить до +3» при своём +5 ничего не меняет, и значок над честным
 * значением листа обещал бы вмешательство, которого не было.
 *
 * @param stats - статы листа; правится только набор `overriddenKeys`
 * @param targetKey - ключ производного значения
 * @param ruleValue - число, посчитанное по правилам
 * @param derivedChanges - изменения производных ключей по ключу
 * @param formulaContext - контекст для вычисления формул
 * @returns итоговое значение с учётом эффектов
 */
function applyDerivedChanges(
  stats: ResolvedActorStats,
  targetKey: EffectTargetKey,
  ruleValue: number,
  derivedChanges: DerivedChangeMap,
  formulaContext: FormulaContext,
): number {
  const changes = derivedChanges.get(targetKey);

  if (!changes) {
    return ruleValue;
  }

  let value = ruleValue;

  for (const change of changes) {
    const previousValue = value;
    const resolvedValue = resolveChangeValue(change.value, formulaContext);

    // Нечитаемое значение производного ключа пропускается по той же причине,
    // что и у базовых: ноль тут значил бы «обнулить», а не «нет значения»
    if (resolvedValue === undefined) {
      continue;
    }

    value = applyMode(value, resolvedValue, change.mode);

    if (
      value !== previousValue
      && (change.mode === 'override'
        || change.mode === 'upgrade'
        || change.mode === 'downgrade')
    ) {
      stats.overriddenKeys.add(targetKey);
    }
  }

  return value;
}

/**
 * Своя цена прыжка в футах хода ({@link JUMP_COST_KEY}).
 *
 * По правилам цены у прыжка нет — фут за фут, поэтому без строк поля нет
 * вовсе. Отсчёт идёт от бесконечности: «заменить на 10» и «понизить до 10»
 * дают 10, а одно «повысить до» цену не задаёт — бесконечность остаётся, и
 * поле не появляется.
 *
 * @param stats - статы листа; правится только набор `overriddenKeys`
 * @param derivedChanges - изменения производных ключей по ключу
 * @param formulaContext - контекст для вычисления формул
 * @returns `{ cost }` либо пустой объект, если своей цены нет
 */
function resolveJumpCost(
  stats: ResolvedActorStats,
  derivedChanges: DerivedChangeMap,
  formulaContext: FormulaContext,
): { cost?: number } {
  if (!derivedChanges.has(JUMP_COST_KEY)) {
    return {};
  }

  const cost = applyDerivedChanges(
    stats,
    JUMP_COST_KEY,
    Number.POSITIVE_INFINITY,
    derivedChanges,
    formulaContext,
  );

  return Number.isFinite(cost) ? { cost: Math.max(0, cost) } : {};
}

/**
 * Извлекает текущее значение поля из ResolvedActorStats по EffectTargetKey.
 *
 * @param stats - статы актора
 * @param targetKey - ключ поля
 * @returns текущее числовое значение
 */
function getStatValue(
  stats: ResolvedActorStats,
  targetKey: EffectTargetKey,
): number {
  // Характеристики
  if (targetKey.startsWith('ability.')) {
    const abilityName = targetKey.slice(8);

    return isAbilityType(abilityName) ? stats.abilities[abilityName] : 0;
  }

  // Спасброски
  if (targetKey.startsWith('save.')) {
    const abilityName = targetKey.slice(5);

    return isAbilityType(abilityName) ? stats.saves[abilityName] : 0;
  }

  // Навыки
  if (targetKey.startsWith('skill.')) {
    const skillName = targetKey.slice(6);

    return isSkillType(skillName) ? stats.skills[skillName] : 0;
  }

  // Движение
  if (targetKey.startsWith('movement.')) {
    const movementName = targetKey.slice(9);

    return isMovementType(movementName) ? stats.movement[movementName] : 0;
  }

  // Чувства
  if (targetKey.startsWith('sense.')) {
    const senseName = targetKey.slice(6);

    return isSenseType(senseName) ? stats.senses[senseName] : 0;
  }

  // Атака
  if (targetKey.startsWith('attack.')) {
    const attackType = targetKey.slice(7);

    return isBonusScope(attackType) ? stats.attackBonuses[attackType] : 0;
  }

  // Урон
  if (targetKey.startsWith('damage.')) {
    const damageType = targetKey.slice(7);

    return isBonusScope(damageType) ? stats.damageBonuses[damageType] : 0;
  }

  // Простые поля
  switch (targetKey) {
    case 'armorClass':
      return stats.armorClass;
    case 'hitPoints.max':
      return stats.hitPointsMax;
    case 'critThreshold':
      return stats.critThreshold;
    case UNARMED_FREE_STRIKES_KEY:
      return stats.unarmedFreeStrikes;
    case 'initiative':
      return stats.initiative;
    case 'proficiencyBonus':
      return stats.proficiencyBonus;
    case 'spellSaveDC':
      return stats.spellSaveDC;
    default:
      return 0;
  }
}

/**
 * Устанавливает значение поля в ResolvedActorStats по EffectTargetKey.
 *
 * @param stats - статы актора (мутабельный клон)
 * @param targetKey - ключ поля
 * @param statValue - новое значение
 */
function setStatValue(
  stats: ResolvedActorStats,
  targetKey: EffectTargetKey,
  statValue: number,
): void {
  // Характеристики
  if (targetKey.startsWith('ability.')) {
    const abilityName = targetKey.slice(8);

    if (isAbilityType(abilityName)) {
      stats.abilities[abilityName] = statValue;
    }

    return;
  }

  // Спасброски
  if (targetKey.startsWith('save.')) {
    const abilityName = targetKey.slice(5);

    if (isAbilityType(abilityName)) {
      stats.saves[abilityName] = statValue;
    }

    return;
  }

  // Навыки
  if (targetKey.startsWith('skill.')) {
    const skillName = targetKey.slice(6);

    if (isSkillType(skillName)) {
      stats.skills[skillName] = statValue;
    }

    return;
  }

  // Движение
  if (targetKey.startsWith('movement.')) {
    const movementName = targetKey.slice(9);

    if (isMovementType(movementName)) {
      stats.movement[movementName] = statValue;
    }

    return;
  }

  // Чувства
  if (targetKey.startsWith('sense.')) {
    const senseName = targetKey.slice(6);

    if (isSenseType(senseName)) {
      stats.senses[senseName] = statValue;
    }

    return;
  }

  // Атака
  if (targetKey.startsWith('attack.')) {
    const attackType = targetKey.slice(7);

    if (isBonusScope(attackType)) {
      stats.attackBonuses[attackType] = statValue;
    }

    return;
  }

  // Урон
  if (targetKey.startsWith('damage.')) {
    const damageType = targetKey.slice(7);

    if (isBonusScope(damageType)) {
      stats.damageBonuses[damageType] = statValue;
    }

    return;
  }

  // Простые поля
  switch (targetKey) {
    case 'armorClass':
      stats.armorClass = statValue;

      break;
    case 'hitPoints.max':
      stats.hitPointsMax = statValue;

      break;
    case 'critThreshold':
      stats.critThreshold = statValue;

      break;
    case UNARMED_FREE_STRIKES_KEY:
      stats.unarmedFreeStrikes = statValue;

      break;
    case 'initiative':
      stats.initiative = statValue;

      break;
    case 'proficiencyBonus':
      stats.proficiencyBonus = statValue;

      break;
    case 'spellSaveDC':
      stats.spellSaveDC = statValue;

      break;
  }
}

// ── Фаза 3: prepareDerivedData ────────────────────────────────

/**
 * Собирает итоговые защиты сущности от урона по типам.
 *
 * Универсально объединяет два источника:
 * 1. Статическое поле `system.defenses` (существа и любые будущие сущности).
 * 2. Флаги активных эффектов (`resistance.*` / `immunity.*` / `vulnerability.*`)
 *    — так защиты получают акторы (через предметы, виды, состояния).
 *
 * @param actor - актор или существо
 * @param activeFlags - финальный набор флагов после применения эффектов
 * @returns наборы иммунитетов, сопротивлений и уязвимостей
 */
function resolveDamageDefenses(
  actor: DnDActor | DnDCreature,
  activeFlags: ReadonlySet<EffectFlagKey>,
): ResolvedActorStats['damageDefenses'] {
  const { immunities, resistances, vulnerabilities } =
    collectStaticDamageDefenses(actor.system);

  for (const damageType of DEFENSIBLE_DAMAGE_TYPES) {
    if (activeFlags.has(`resistance.${damageType}`)) {
      resistances.add(damageType);
    }

    if (activeFlags.has(`immunity.${damageType}`)) {
      immunities.add(damageType);
    }

    if (activeFlags.has(`vulnerability.${damageType}`)) {
      vulnerabilities.add(damageType);
    }
  }

  return { immunities, resistances, vulnerabilities };
}

/**
 * Прибавка к максимуму хитов от активных эффектов (ключ `hitPoints.max`).
 *
 * Отдаётся именно разницей: запас хитов читает `hitPoints.ts` по правилам
 * листа, а пайплайн знает лишь вклад эффектов. Так «Ложная жизнь» поднимает
 * потолок и у актёра, и у существа с хитами из статблока, не подменяя сам
 * запас.
 *
 * У персонажа сюда же входит Телосложение сверх листа. Запас листа считается
 * по числу из листа (`calculateMaxHP`), а прибавки предыстории и повышения
 * характеристик лежат эффектами — без этой добавки персонаж с Телосложением
 * 14 из предыстории получал за уровень одну кость хитов. По правилам 2024
 * модификатор Телосложения входит в хиты каждого уровня, и его рост поднимает
 * максимум задним числом — поэтому разница модификаторов умножается на
 * суммарный уровень, а не пишется в лист на повышении.
 *
 * @param entity - актор или существо
 * @param stats - уже посчитанные статы сущности; нет — считаются здесь
 * @returns насколько эффекты меняют максимум хитов (может быть отрицательной)
 */
export function resolveMaxHitPointsDelta(
  entity: DnDActor | DnDCreature,
  stats: ResolvedActorStats = resolveActorStats(entity),
): number {
  const baseMax = resolveHitPointsMax(entity.system.hitPoints);
  const effectsDelta = stats.hitPointsMax - baseMax;

  // Хиты существа заданы статблоком целиком, уровней у него нет
  if (isCreatureEntity(entity)) {
    return effectsDelta;
  }

  return effectsDelta + resolveConstitutionHitPointsDelta(entity, stats);
}

/**
 * Хиты персонажа от Телосложения сверх листа: разница модификаторов (итог с
 * эффектами против числа листа) за каждый уровень.
 *
 * @param actor - персонаж
 * @param stats - его разрешённые статы
 * @returns прибавка к максимуму хитов (может быть отрицательной)
 */
function resolveConstitutionHitPointsDelta(
  actor: DnDActor,
  stats: ResolvedActorStats,
): number {
  const sheetConstitutionMod = calculateAbilityModifier(
    actor.system.abilities?.constitution ?? 10,
  );

  return (
    (stats.abilityMods.constitution - sheetConstitutionMod)
    * getTotalLevel(actor.system.classes)
  );
}

/** Виды источников прибавки к максимуму хитов */
export const MAX_HIT_POINTS_SOURCE_KIND = {
  /** Эффект: черта, предмет, заклинание */
  effect: 'effect',
  /** Телосложение, поднятое эффектами сверх числа листа */
  constitution: 'constitution',
} as const;

/** Откуда взялась одна часть прибавки к максимуму хитов */
export type MaxHitPointsSource =
  | {
      kind: typeof MAX_HIT_POINTS_SOURCE_KIND.effect;
      /** Название эффекта */
      name: string;
      /** Насколько источник сдвинул максимум хитов */
      delta: number;
    }
  | {
      kind: typeof MAX_HIT_POINTS_SOURCE_KIND.constitution;
      /** Насколько источник сдвинул максимум хитов */
      delta: number;
    };

/**
 * Вклад эффектов в максимум хитов построчно. Считается тем же порядком и теми
 * же числами, что и Фаза 2 пайплайна: строки, которые лист не применяет
 * (условие броска, условие носителя), сюда не попадают.
 *
 * @param entity - актор или существо
 * @returns эффекты с ненулевым вкладом в порядке применения
 */
function resolveEffectHitPointsSources(
  entity: DnDActor | DnDCreature,
): MaxHitPointsSource[] {
  const baseStats = prepareBaseData(entity);
  const formulaContext = buildFormulaContext(entity);
  const carrier = buildCarrierContext(entity);

  const sheetEffects = collectActiveEffects(entity).filter((effect) =>
    effectAppliesOnSheet(effect, carrier),
  );

  // Формулы хитов читают характеристики уже с эффектами — как второй проход
  // Фазы 2
  const modifiedStats = applyActiveEffects(
    baseStats,
    sheetEffects,
    formulaContext,
    carrier,
  );

  const passContext = withResolvedSheetNumbers(formulaContext, {
    abilities: modifiedStats.abilities,
    abilityMods: modifiedStats.abilityMods,
    proficiencyBonus: formulaContext.prof,
  });

  const hitPointChanges = sheetEffects
    .flatMap((effect) => effect.changes.map((change) => ({ change, effect })))
    .filter(
      ({ change }) =>
        change.key === 'hitPoints.max'
        && !skipChangeOnSheet(change, carrier)
        && !isRollTimeDiceChange(change),
    )
    .sort((left, right) => left.change.priority - right.change.priority);

  const sources: MaxHitPointsSource[] = [];

  let currentMax = baseStats.hitPointsMax;

  for (const { change, effect } of hitPointChanges) {
    const resolvedValue = resolveChangeValue(change.value, passContext);

    if (resolvedValue === undefined) {
      continue;
    }

    const nextMax = applyMode(currentMax, resolvedValue, change.mode);

    if (nextMax !== currentMax) {
      sources.push({
        kind: MAX_HIT_POINTS_SOURCE_KIND.effect,
        name: effect.name,
        delta: nextMax - currentMax,
      });
    }

    currentMax = nextMax;
  }

  return sources;
}

/**
 * Разбор прибавки к максимуму хитов по источникам — то же число, что отдаёт
 * {@link resolveMaxHitPointsDelta}, но поимённо.
 *
 * Игрок видит в плитке хитов число больше набранного в окне и не знает, откуда
 * оно: «Дварфская стойкость» и Телосложение из предыстории лежат эффектами.
 * Вклад формулы («+1 за уровень») приходит готовым числом.
 *
 * @param entity - актор или существо
 * @returns источники с ненулевым вкладом в порядке применения
 */
export function resolveMaxHitPointsBreakdown(
  entity: DnDActor | DnDCreature,
): MaxHitPointsSource[] {
  const effectSources = resolveEffectHitPointsSources(entity);

  // Хиты существа заданы статблоком целиком, уровней у него нет
  if (isCreatureEntity(entity)) {
    return effectSources;
  }

  const constitutionDelta = resolveConstitutionHitPointsDelta(
    entity,
    resolveActorStats(entity),
  );

  return constitutionDelta === 0
    ? effectSources
    : [
        ...effectSources,
        {
          kind: MAX_HIT_POINTS_SOURCE_KIND.constitution,
          delta: constitutionDelta,
        },
      ];
}

/**
 * Собирает иммунитеты сущности к состояниям из двух источников:
 * 1. Статический список существа (`system.defenses.conditionImmunities`).
 * 2. Поля `conditionImmunities` действующих эффектов — тех же, что собирает
 *    лист (`collectActiveEffects`): свои эффекты, экипированные предметы,
 *    черты существа. Раньше читались только свои эффекты сущности, и кольцо
 *    «иммунитет к очарованию» или черта монстра не защищали ни от чего, хотя
 *    окно эффекта это обещало.
 *
 * Единый помощник для всех мест наложения состояний (DRY): и проверка цели
 * атаки/заклинания, и тоггл на листе используют один источник правды.
 *
 * @param entity - актор или существо
 * @param ambientEffects - ауры чужих токенов, накрывающие сущность («Аура
 *   отваги» даёт иммунитет к Испугу всем союзникам в ней)
 * @param sourceCreatureType - тип того, кто накладывает состояние: по нему
 *   включаются иммунитеты «только от существ этих типов» («Защита от зла и
 *   добра»). Нет — такие иммунитеты не действуют
 * @returns ключи состояний, к которым сущность иммунна (может быть пустым)
 */
export function getEntityConditionImmunities(
  entity: DnDSceneEntity,
  ambientEffects: readonly ActiveEffect[] = [],
  sourceCreatureType?: CreatureCategory,
): readonly string[] {
  // Отключённые эффекты, предметы вне экипировки и эффекты «в цель» отсеяны
  // сбором — второй проверки здесь не нужно
  return listConditionImmunities(
    entity,
    [...collectActiveEffects(entity), ...ambientEffects],
    sourceCreatureType,
  );
}

/**
 * Иммунитеты к состояниям по готовому списку эффектов: статический список
 * существа и поля `conditionImmunities` эффектов. Отдельно от
 * `getEntityConditionImmunities`, потому что сбор эффектов сам отсеивает
 * иммунные состояния и звать сбор отсюда ему нельзя.
 *
 * @param entity - актор или существо
 * @param effects - действующие эффекты сущности
 * @param sourceCreatureType - тип того, кто накладывает состояние
 * @returns ключи состояний, к которым сущность иммунна
 */
function listConditionImmunities(
  entity: DnDSceneEntity,
  effects: readonly ActiveEffect[],
  sourceCreatureType: CreatureCategory | undefined,
): string[] {
  const fromEffects = effects.flatMap((effect) =>
    effect.conditionImmunities?.length
    && sourceImmunityHolds(effect, sourceCreatureType)
      ? effect.conditionImmunities
      : [],
  );

  if (isCreatureEntity(entity)) {
    return [...entity.system.defenses.conditionImmunities, ...fromEffects];
  }

  return fromEffects;
}

/**
 * Убирает состояния, к которым у носителя иммунитет, и эффекты, которые на них
 * держатся. Проверка при наложении
 * (`applyEffectsToEntity`) ловит не всё: состояние зоны или ауры кладёт на
 * накрытого ядро, мимо системы, — и «Ослеплён» из зоны гасил зрение даже тем,
 * кто к нему иммунен. Иммунитет «только от существ этих типов» считается по
 * тому, кто наложил это состояние.
 *
 * @param effects - действующие эффекты носителя
 * @param entity - носитель
 * @returns эффекты, которым иммунитет не мешает
 */
function dropImmuneConditions(
  effects: readonly ActiveEffect[],
  entity: DnDSceneEntity,
): ActiveEffect[] {
  const commonImmunities = listConditionImmunities(entity, effects, undefined);

  return effects.filter((effect) => {
    const { sourceCreatureType } = effect;

    const immunities = sourceCreatureType
      ? listConditionImmunities(entity, effects, sourceCreatureType)
      : commonImmunities;

    return !isEffectBlockedByImmunity(effect, immunities);
  });
}

/**
 * Действует ли иммунитет эффекта против того, кто накладывает состояние.
 *
 * Иммунитет эффекта с условием об источнике (`source.creatureType === "…"`) —
 * «не может получить состояния очарованный или испуганный от таких существ»:
 * он действует, только когда накладывает существо нужного типа. У остальных
 * эффектов иммунитет действует всегда, как и раньше.
 *
 * @param effect - эффект с иммунитетами
 * @param sourceCreatureType - тип накладывающего; нет — источник неизвестен
 * @returns `true`, если иммунитет действует
 */
function sourceImmunityHolds(
  effect: ActiveEffect,
  sourceCreatureType: CreatureCategory | undefined,
): boolean {
  const { rollCondition } = effect;

  if (
    rollCondition === undefined
    || !splitConditionGroups(rollCondition)
      .flat()
      .some(
        (part) =>
          parseCreatureTypeCondition(part, 'source.creatureType') !== undefined,
      )
  ) {
    return true;
  }

  return (
    sourceCreatureType !== undefined
    && evaluateCondition(rollCondition, {
      ...NEUTRAL_ROLL_CONTEXT,
      source: { creatureType: sourceCreatureType },
    })
  );
}

/**
 * Пересчитывает модификаторы характеристик по их текущим значениям.
 *
 * Отдельной функцией, потому что считается дважды: до своих бонусов к
 * характеристикам (от этих чисел бонусы и считаются) и после них.
 *
 * @param stats - разрешённые статы листа; правятся на месте
 */
function refreshAbilityModifiers(stats: ResolvedActorStats): void {
  for (const abilityKey of ABILITY_KEYS) {
    stats.abilityMods[abilityKey] = Math.floor(
      (stats.abilities[abilityKey] - 10) / 2,
    );
  }
}

/**
 * Вычисляет производные значения на основе модифицированных базовых данных.
 *
 * Эта фаза выполняется ПОСЛЕ применения Active Effects.
 * Модификаторы, AC, навыки, спасброски — всё вычисляется здесь.
 *
 * Изменения эффектов на производные ключи применяются здесь же, поверх числа,
 * посчитанного по правилам (см. {@link collectDerivedChanges}).
 *
 * @param modifiedStats - статы после applyActiveEffects
 * @param actor - исходный актор (для proficiencies и настроек)
 * @param derivedChanges - изменения производных ключей по ключу
 * @param formulaContext - контекст для вычисления формул
 * @returns финальные resolved статы
 */
export function prepareDerivedData(
  modifiedStats: ResolvedActorStats,
  actor: DnDActor | DnDCreature,
  derivedChanges: DerivedChangeMap,
  formulaContext: FormulaContext,
): ResolvedActorStats {
  const system = actor.system;
  const derivedStats = cloneResolvedStats(modifiedStats);

  // 1. Модификаторы характеристик. Считаются первыми: от них зависят и свои
  // бонусы к мастерству, и всё, что идёт ниже
  refreshAbilityModifiers(derivedStats);

  // 2. Бонус мастерства — по правилам
  let ruleProficiencyBonus = DEFAULT_PROFICIENCY_BONUS;

  if ('classes' in system && Array.isArray(system.classes)) {
    // DnDActor
    const level = getTotalLevel(system.classes);

    ruleProficiencyBonus = calculateProficiencyBonus(level);
  } else if ('details' in system) {
    // Legacy / Fallback
    const details = system.details;

    ruleProficiencyBonus =
      isRecord(details) && typeof details.proficiencyBonus === 'number'
        ? details.proficiencyBonus
        : DEFAULT_PROFICIENCY_BONUS;
  } else if ('proficiencyBonus' in system) {
    // Creature
    const creatureProficiencyBonus = system.proficiencyBonus;

    ruleProficiencyBonus =
      typeof creatureProficiencyBonus === 'number'
        ? creatureProficiencyBonus
        : DEFAULT_PROFICIENCY_BONUS;
  }

  // Настройка листа заменяет основу расчёта и добавляет свои бонусы: у актёра
  // она правит бонус по уровню, у существа — бонус по опасности.
  // Модификаторы передаются ссылкой на живой объект статов: ниже они
  // пересчитываются на месте, и повторный разбор берёт уже новые числа
  const proficiencyParams: DnDProficiencyBonusParams = {
    ruleValue: ruleProficiencyBonus,
    settings: parseProficiencySettings(
      isRecord(system) ? system.proficiencySettings : undefined,
    ),
    abilityMods: derivedStats.abilityMods,
  };

  derivedStats.proficiencyBonus = applyDerivedChanges(
    derivedStats,
    'proficiencyBonus',
    getProficiencyBonusBreakdown(proficiencyParams).value,
    derivedChanges,
    formulaContext,
  );

  // 3. Свои бонусы к самим характеристикам (пояс силы, дар вида, домашнее
  // правило). Прибавка идёт в значение характеристики, а не в модификатор:
  // так же работают предметы и эффекты, и всё производное ниже считается уже
  // с ней.
  //
  // Источники бонусов берутся из чисел листа ДО этих прибавок — иначе бонус
  // «+мод. Мудрости к Силе» зависел бы от значения, которое сам же и меняет.
  // Круг размыкается здесь один раз: сперва прибавки по старым числам, затем
  // модификаторы и бонус мастерства пересчитываются набело.
  derivedStats.abilityBonusContext = {
    abilityMods: { ...derivedStats.abilityMods },
    proficiencyBonus: derivedStats.proficiencyBonus,
    ...getCustomBonusLevels(actor),
  };

  const abilityBonuses = parseAbilityBonuses(
    isRecord(system) ? system.abilityBonuses : undefined,
  );

  let hasAbilityBonuses = false;

  for (const abilityKey of ABILITY_KEYS) {
    const bonuses = abilityBonuses[abilityKey];

    // Значение, заданное эффектом целиком, прибавок не принимает: оно и есть
    // итог, пока эффект держится
    if (!bonuses || derivedStats.overriddenKeys.has(`ability.${abilityKey}`)) {
      continue;
    }

    const bonusValue = getCustomBonusesValue(
      withCustomBonusScope(derivedStats.abilityBonusContext, 'abilityScore'),
      bonuses,
    );

    if (bonusValue !== 0) {
      derivedStats.abilities[abilityKey] += bonusValue;
      hasAbilityBonuses = true;
    }
  }

  if (hasAbilityBonuses) {
    refreshAbilityModifiers(derivedStats);

    derivedStats.proficiencyBonus = applyDerivedChanges(
      derivedStats,
      'proficiencyBonus',
      getProficiencyBonusBreakdown(proficiencyParams).value,
      derivedChanges,
      formulaContext,
    );
  }

  // Всё ниже — спасброски, навыки, КД формулой, Сл — считается от итоговых
  // чисел листа: характеристики уже с эффектами и своими бонусами. Бонус
  // мастерства выше считался от чисел до прибавок — он и есть размыкание
  const derivedFormulaContext = withResolvedSheetNumbers(
    formulaContext,
    derivedStats,
  );

  // Числа, от которых считаются свои бонусы листа. Собираются один раз и
  // передаются во все расчёты ниже: бонус берёт отсюда либо модификатор своей
  // характеристики, либо бонус мастерства, либо уровни персонажа. Итогов
  // навыков и максимума хитов здесь нет и быть не может: они считаются после
  // (таблица `CUSTOM_BONUS_SCOPE_SOURCES` их этим числам и не предлагает)
  const bonusContext: DnDCustomBonusContext = {
    abilityMods: derivedStats.abilityMods,
    proficiencyBonus: derivedStats.proficiencyBonus,
    ...getCustomBonusLevels(actor),
  };

  const saveBonusContext = withCustomBonusScope(bonusContext, 'savingThrow');

  // 4. Спасброски
  const savingThrowSettings = parseSavingThrowSettings(
    isRecord(system) ? system.savingThrowSettings : undefined,
  );

  // Бонусы ко всем шести считаются один раз: они у листа общие
  const commonSaveBonus = getCustomBonusesValue(
    saveBonusContext,
    savingThrowSettings?.common ?? [],
  );

  for (const abilityKey of ABILITY_KEYS) {
    const savingThrowSetting = getSavingThrowSetting(
      savingThrowSettings,
      abilityKey,
    );

    let hasProficiency = false;

    const proficiencies = system.proficiencies;
    const rootSavingThrows = system.savingThrows;

    if (Array.isArray(proficiencies)) {
      hasProficiency = proficiencies.includes(abilityKey);
    } else if (isRecord(proficiencies)) {
      const proficiencySaves = proficiencies.savingThrows;

      hasProficiency =
        Array.isArray(proficiencySaves)
        && proficiencySaves.includes(abilityKey);
    } else if (Array.isArray(rootSavingThrows)) {
      // Creature: спасброски хранятся на корне system
      hasProficiency = rootSavingThrows.includes(abilityKey);
    }

    const profBonus = hasProficiency ? derivedStats.proficiencyBonus : 0;

    // Характеристика расчёта берётся из настройки: умения и предметы дают
    // катить спасбросок от другой, чем та, чьё имя он носит
    const saveAbility = savingThrowSetting.ability ?? abilityKey;

    const ruleSave =
      derivedStats.abilityMods[saveAbility]
      + profBonus
      + getCustomBonusesValue(saveBonusContext, savingThrowSetting.bonuses)
      + commonSaveBonus;

    derivedStats.saves[abilityKey] = applyDerivedChanges(
      derivedStats,
      `save.${abilityKey}`,
      ruleSave,
      derivedChanges,
      derivedFormulaContext,
    );
  }

  // Концентрация — отдельная прибавка поверх спасброска Телосложения
  derivedStats.concentrationSaveBonus = applyDerivedChanges(
    derivedStats,
    CONCENTRATION_SAVE_KEY,
    0,
    derivedChanges,
    derivedFormulaContext,
  );

  // Спасбросок от смерти характеристики не имеет — только прибавки
  derivedStats.deathSaveBonus = applyDerivedChanges(
    derivedStats,
    DEATH_SAVE_KEY,
    0,
    derivedChanges,
    derivedFormulaContext,
  );

  // 5. Навыки. Прибавка ко всем проверкам характеристик входит и в навык:
  // проверка навыка — та же проверка характеристики
  derivedStats.abilityCheckBonus = applyDerivedChanges(
    derivedStats,
    ABILITY_CHECK_KEY,
    0,
    derivedChanges,
    derivedFormulaContext,
  );

  const skillSettings = parseSkillSettings(
    isRecord(system) ? system.skillSettings : undefined,
  );

  for (const skillKey of SKILL_KEYS) {
    const skillSetting = getSkillSetting(skillSettings, skillKey);

    // Характеристика расчёта берётся из настройки: умения и предметы дают
    // катить проверку от другой, чем та, что у навыка по правилам
    const baseAbility = getSkillSettingAbility(skillSetting, skillKey);

    let profContribution = 0;

    const proficiencies = system.proficiencies;
    const rootSkills = system.skills;

    let rawLevel: unknown;

    if (isRecord(proficiencies) && isRecord(proficiencies.skills)) {
      rawLevel = proficiencies.skills[skillKey];
    } else if (isRecord(rootSkills)) {
      // Creature: владения навыками хранятся на корне system
      rawLevel = rootSkills[skillKey];
    }

    if (rawLevel !== undefined) {
      const profLevel = isProficiencyLevel(rawLevel) ? rawLevel : 'none';

      profContribution = getProficiencyContribution(
        derivedStats.proficiencyBonus,
        profLevel,
      );
    }

    const ruleSkill =
      derivedStats.abilityMods[baseAbility]
      + profContribution
      + getCustomBonusesValue(
        withCustomBonusScope(bonusContext, 'skill'),
        skillSetting.bonuses,
      )
      + derivedStats.abilityCheckBonus;

    derivedStats.skills[skillKey] = applyDerivedChanges(
      derivedStats,
      getSkillEffectKey(skillKey),
      ruleSkill,
      derivedChanges,
      derivedFormulaContext,
    );
  }

  // 6. Инициатива
  const initAbility = system.initiativeAbility ?? 'dexterity';

  const ruleInitiative =
    derivedStats.abilityMods[initAbility]
    + (system.initiativeBonus ?? 0)
    + getCustomBonusesValue(
      withCustomBonusScope(bonusContext, 'initiative'),
      parseCustomBonuses(
        isRecord(system) ? system.initiativeBonuses : undefined,
      ),
    );

  derivedStats.initiative = applyDerivedChanges(
    derivedStats,
    'initiative',
    ruleInitiative,
    derivedChanges,
    derivedFormulaContext,
  );

  // Прыжок с разбегом (D&D 2024, «Прыжок в длину» / «Прыжок в высоту»):
  // в длину — значение Силы, в высоту — 3 + модификатор Силы
  derivedStats.jump = {
    long: Math.max(
      0,
      applyDerivedChanges(
        derivedStats,
        JUMP_LONG_KEY,
        derivedStats.abilities.strength,
        derivedChanges,
        derivedFormulaContext,
      ),
    ),
    high: Math.max(
      0,
      applyDerivedChanges(
        derivedStats,
        JUMP_HIGH_KEY,
        HIGH_JUMP_BASE_FEET + derivedStats.abilityMods.strength,
        derivedChanges,
        derivedFormulaContext,
      ),
    ),
    ...resolveJumpCost(derivedStats, derivedChanges, derivedFormulaContext),
  };

  // 7. Класс доспеха (AC)
  const dexMod = derivedStats.abilityMods.dexterity;

  let calculatedAC: number;
  let shieldBonus = 0;

  // Инвентарь теперь есть у обоих листов, поэтому ветку выбирает ТИП сущности,
  // а не наличие поля: у существа класс доспеха задан статблоком, и надетая
  // броня его не трогает. Иначе весь бестиарий поехал бы от одного факта
  // появления инвентаря — вместе с помехой за «чужую» броню на каждой атаке.
  //
  // Единственный вход в общий расчёт для существа — осознанный выбор мастера:
  // способ «По умолчанию» и означает «считать от снаряжения». Способ, которого
  // у записи нет, читается как «фиксированный»: так ведёт себя статблок.
  const isActorSheet = actor.entityType === 'actor';

  const calculation =
    system.armorClass?.calculation ?? (isActorSheet ? 'default' : 'flat');

  // Список ключей базовых типов брони/щитов, которыми владеет актёр. У существа
  // владений нет вовсе: монстр умеет то, чем вооружён, и помеха за незнакомую
  // броню ему не грозит — поэтому здесь `undefined`, а не пустой список.
  const armorProficiencies =
    actor.entityType === 'actor'
      ? (actor.system.proficiencies?.armor ?? [])
      : undefined;

  if (isActorSheet || calculation === 'default') {
    // Поиск экипированной брони и щита.
    const equipment = actor.equipment ?? [];

    let equippedArmor: (typeof equipment)[number] | undefined;
    // Носит броню или щит, которым не владеет → помеха по правилам D&D 5e
    let lacksArmorProficiency = false;
    // Надетая броня даёт помеху на Скрытность (свойство брони)
    let hasStealthDisadvantage = false;

    for (const item of equipment) {
      if (!isItemWorn(item) || !item.baseArmorAC) {
        continue;
      }

      if (item.type !== 'equipment') {
        continue;
      }

      // Владение: сам доспех, его категория или все доспехи категории
      // (см. isArmorProficient). Списка нет (существо) — не проверяется.
      if (armorProficiencies && !isArmorProficient(item, armorProficiencies)) {
        lacksArmorProficiency = true;
      }

      // Магия брони/щита работает по тем же правилам, что и её эффекты:
      // предмету с обязательной настройкой без настройки магия не считается
      const magicBonus = itemEffectsActive(item) ? (item.magicBonus ?? 0) : 0;

      if (item.equipmentCategory === 'shield') {
        shieldBonus += item.baseArmorAC + magicBonus;
      } else if (item.baseArmorAC > 0) {
        if (item.stealthDisadvantage) {
          hasStealthDisadvantage = true;
        }

        // Берём лучшую экипированную броню (по baseArmorAC)
        if (
          !equippedArmor
          || item.baseArmorAC > (equippedArmor.baseArmorAC ?? 0)
        ) {
          equippedArmor = item;
        }
      }
    }

    // Помеха за ношение брони/щита без владения: на проверки и спасброски
    // Силы и Ловкости и на броски атаки (по правилам — атаки оружием).
    if (lacksArmorProficiency) {
      derivedStats.activeFlags.add('abilityCheck.disadvantage.strength');
      derivedStats.activeFlags.add('abilityCheck.disadvantage.dexterity');
      derivedStats.activeFlags.add('save.disadvantage.strength');
      derivedStats.activeFlags.add('save.disadvantage.dexterity');
      derivedStats.activeFlags.add('attack.disadvantage');
    }

    if (hasStealthDisadvantage) {
      derivedStats.activeFlags.add('skill.stealth.disadvantage');
    }

    switch (calculation) {
      case 'flat': {
        calculatedAC = system.armorClass?.value ?? BASE_UNARMORED_AC;

        break;
      }
      case 'natural':
        // Природная броня: базовое значение + DEX mod
        calculatedAC = (system.armorClass?.value ?? BASE_UNARMORED_AC) + dexMod;

        break;
      case 'default':
      default:
        if (equippedArmor) {
          // Есть экипированная броня
          const armorBase = equippedArmor.baseArmorAC ?? BASE_UNARMORED_AC;

          const armorMagicBonus = itemEffectsActive(equippedArmor)
            ? (equippedArmor.magicBonus ?? 0)
            : 0;

          const effectiveDex = armorDexterityBonus(dexMod, equippedArmor);

          calculatedAC = armorBase + effectiveDex + armorMagicBonus;
        } else {
          // Без брони: 10 + DEX mod
          calculatedAC = BASE_UNARMORED_AC + dexMod;
        }

        break;
    }
  } else {
    // Существо без расчёта от снаряжения: КД задан статблоком как есть.
    // Ни надетая броня, ни щит сюда не приходят — только свои бонусы листа и
    // активные эффекты ниже, как это было до появления инвентаря.
    calculatedAC = system.armorClass?.value ?? BASE_UNARMORED_AC;
  }

  // КД по правилам: расчётный + щит + свои бонусы листа. Эффекты применяются
  // поверх — тогда «заменить КД на 13» действительно даёт 13, а не прибавку
  const ruleArmorClass =
    calculatedAC
    + shieldBonus
    + getCustomBonusesValue(
      withCustomBonusScope(bonusContext, 'armorClass'),
      parseCustomBonuses(
        isRecord(system) ? system.armorClassBonuses : undefined,
      ),
    );

  derivedStats.armorClass = applyDerivedChanges(
    derivedStats,
    'armorClass',
    ruleArmorClass,
    derivedChanges,
    derivedFormulaContext,
  );

  // 8. Spell Save DC (8 + бонус мастерства + мод. характеристики заклинателя)
  const spellcastingAbility = findSpellcastingAbility(actor);

  // Настройка листа: своё число вместо расчёта по правилам и свои бонусы
  // сверху. Активные эффекты ложатся уже поверх неё
  const spellSaveDC = getSpellSaveDCBreakdown({
    ability: spellcastingAbility,
    settings: parseSpellcastingSettings(
      isRecord(system) ? system.spellcastingSettings : undefined,
    )?.saveDC,
    context: bonusContext,
  });

  if (spellSaveDC) {
    derivedStats.spellSaveDC = applyDerivedChanges(
      derivedStats,
      'spellSaveDC',
      spellSaveDC.value,
      derivedChanges,
      derivedFormulaContext,
    );
  }

  // 9. Свои бонусы к передвижению
  const movementBonuses = parseMovementBonuses(
    isRecord(system) ? system.movementBonuses : undefined,
  );

  for (const movementKey of MOVEMENT_KEYS) {
    const bonuses = movementBonuses[movementKey];

    // Ноль значит, что такого передвижения у листа нет: прибавка не должна
    // заводить его сама — этим занимаются активные эффекты
    if (!bonuses || derivedStats.movement[movementKey] === 0) {
      continue;
    }

    derivedStats.movement[movementKey] += getCustomBonusesValue(
      withCustomBonusScope(bonusContext, 'movement'),
      bonuses,
    );
  }

  // 10. Скорость не бывает отрицательной: флаг `speed.zero` обнуляет её целиком,
  // а штрафы (Истощение даёт −5 фт за степень) зажимаются нулём снизу
  const hasZeroSpeed = derivedStats.activeFlags.has('speed.zero');

  for (const movementKey of MOVEMENT_KEYS) {
    derivedStats.movement[movementKey] = hasZeroSpeed
      ? 0
      : Math.max(0, derivedStats.movement[movementKey]);
  }

  // 11. Защиты от урона (статические + от флагов активных эффектов)
  derivedStats.damageDefenses = resolveDamageDefenses(
    actor,
    derivedStats.activeFlags,
  );

  return derivedStats;
}

// ── Полный пайплайн ───────────────────────────────────────────

/**
 * Объединяет нативные эффекты актора с внешними (ambient, от аур на карте).
 *
 * По правилу PHB 2024 «Combining Game Effects» одноимённые эффекты не
 * складываются, поэтому отсеиваются два вида дублей:
 * 1. Аура повторяет эффект, который уже висит на самом акторе.
 * 2. Одну и ту же ауру излучают сразу несколько источников (два паладина рядом)
 *    — засчитывается только первая.
 *
 * Ambient-эффект имеет id `${effect.id}_aura_${source.id}`; сравнение идёт по
 * оригинальному id эффекта и по имени.
 *
 * @param nativeEffects - собственные эффекты актора (см. collectActiveEffects)
 * @param ambientEffects - внешние эффекты от аур
 * @returns объединённый список эффектов без дублей
 */
export function combineEffectsWithAmbient(
  nativeEffects: readonly ActiveEffect[],
  ambientEffects: readonly ActiveEffect[],
): ActiveEffect[] {
  const takenIds = new Set(nativeEffects.map((effect) => effect.id));

  const takenNames = new Set(
    nativeEffects.map((effect) => effect.name.trim().toLowerCase()),
  );

  const filteredAmbient: ActiveEffect[] = [];

  for (const ambientEffect of ambientEffects) {
    const ambientBaseId = ambientEffect.id.split('_aura_')[0];
    const ambientName = ambientEffect.name.trim().toLowerCase();

    if (takenIds.has(ambientBaseId) || takenNames.has(ambientName)) {
      continue;
    }

    takenIds.add(ambientBaseId);
    takenNames.add(ambientName);
    filteredAmbient.push(ambientEffect);
  }

  return nativeEffects.concat(filteredAmbient);
}

/** Эффекты сущности, разобранные для листа */
interface SheetEffects {
  /** Действующие эффекты вместе с аурами */
  activeEffects: readonly ActiveEffect[];
  /** Те из них, что входят в числа листа */
  sheetEffects: readonly ActiveEffect[];
  /** Свойства носителя для условий семейства `self.*` */
  carrier: CarrierContext;
}

/**
 * Собирает эффекты, от которых зависят числа листа.
 *
 * @param actor - персонаж или существо
 * @param ambientEffects - эффекты от аур на карте
 * @returns эффекты и свойства носителя
 */
function collectSheetEffects(
  actor: DnDSceneEntity,
  ambientEffects: readonly ActiveEffect[],
): SheetEffects {
  // Сбор нативных эффектов + внешние (ambient) от аур без дублей. Иммунные
  // состояния отсеиваются ещё раз по общему списку: аура может и принести
  // состояние, и дать иммунитет («Аура отваги» против Испуга)
  const activeEffects = dropImmuneConditions(
    combineEffectsWithAmbient(collectActiveEffects(actor), ambientEffects),
    actor,
  );

  // Свойства носителя — для условий семейства `self.*`: они известны по листу,
  // и такие условия считаются здесь, а не при броске
  const carrier = buildCarrierContext(actor);

  return {
    activeEffects,
    // Эффекты «только в бросках» в числа листа не входят
    sheetEffects: activeEffects.filter((effect) =>
      effectAppliesOnSheet(effect, carrier),
    ),
    carrier,
  };
}

/** Строка эффекта, которая меняет число листа */
export interface SheetChange {
  /** Название эффекта */
  effectName: string;
  change: EffectChange;
}

/**
 * Какие строки эффектов меняют число листа сейчас — чтобы показать, откуда оно
 * взялось. Отбор тот же, что у самого расчёта, поэтому объяснение и число не
 * расходятся.
 *
 * @param actor - персонаж или существо
 * @param key - ключ числа (`sense.blindsight`)
 * @param ambientEffects - эффекты от аур на карте
 * @returns строки в порядке применения
 */
export function listSheetChanges(
  actor: DnDSceneEntity,
  key: string,
  ambientEffects: readonly ActiveEffect[] = [],
): SheetChange[] {
  const { sheetEffects, carrier } = collectSheetEffects(actor, ambientEffects);

  return sheetEffects
    .flatMap((effect) =>
      effect.changes
        .filter(
          (change) => change.key === key && !skipChangeOnSheet(change, carrier),
        )
        .map((change) => ({ effectName: effect.name, change })),
    )
    .sort((left, right) => left.change.priority - right.change.priority);
}

/**
 * Полный пайплайн расчёта статов актора.
 *
 * Объединяет все три фазы:
 * 1. prepareBaseData — сырые данные из actor.system
 * 2. applyActiveEffects — применение всех эффектов
 * 3. prepareDerivedData — вычисление производных
 *
 * @param actor - объект DnDActor
 * @param ambientEffects - временные внешние эффекты (например, от аур на карте)
 * @returns полностью вычисленные ResolvedActorStats
 */
export function resolveActorStats(
  actor: DnDActor | DnDCreature,
  ambientEffects: readonly ActiveEffect[] = [],
): ResolvedActorStats {
  // Фаза 1: базовые данные
  const baseStats = prepareBaseData(actor);

  const { activeEffects, sheetEffects, carrier } = collectSheetEffects(
    actor,
    ambientEffects,
  );

  // Контекст формул (из базовых данных — ДО модификации)
  const formulaContext = buildFormulaContext(actor);

  // Бонусы оружия у эффектов «только в бросках», чьё условие — об оружии и
  // листе: известны без броска и идут в разбор оружия
  const weaponSheetEffects = activeEffects.flatMap((effect) => {
    const lifted = liftWeaponSheetEffect(effect);

    return lifted ? [lifted] : [];
  });

  // Фаза 2: применение эффектов к базовым значениям
  const modifiedStats = applyActiveEffects(
    baseStats,
    [...sheetEffects, ...weaponSheetEffects],
    formulaContext,
    carrier,
  );

  // Фаза 3: производные данные — считаются по правилам, поверх ложатся
  // изменения производных ключей (спасброски, навыки, КД, Сл заклинаний…)
  const stats = prepareDerivedData(
    modifiedStats,
    actor,
    collectDerivedChanges(sheetEffects, carrier),
    formulaContext,
  );

  const entityHitPoints = resolveStatsHitPoints(actor, stats);

  return entityHitPoints ? { ...stats, entityHitPoints } : stats;
}

/**
 * Хиты сущности для готовых статов: текущие и временные по записи, максимум —
 * с эффектами и Телосложением сверх листа, ровно как `resolveEntityMaxHp`.
 * Считаются здесь, а не у разбора оружия: статы уже под рукой, и второй
 * прогон пайплайна ради максимума не нужен.
 *
 * @param actor - персонаж или существо
 * @param stats - его итоговые статы
 * @returns хиты; у записи без хитов — `undefined`
 */
function resolveStatsHitPoints(
  actor: DnDActor | DnDCreature,
  stats: ResolvedActorStats,
): ResolvedActorStats['entityHitPoints'] {
  if (!isRecord(actor.system.hitPoints)) {
    return undefined;
  }

  return {
    value: resolveEntityCurrentHp(actor),
    max: Math.max(
      0,
      resolveBaseMaxHp(actor) + resolveMaxHitPointsDelta(actor, stats),
    ),
    temp: resolveEntityTempHp(actor),
  };
}

/**
 * Суммарная скорость сущности всеми способами передвижения. Ноль значит, что
 * сущность не может двигаться вовсе: опутана, окаменела или скорость отняли
 * иначе.
 *
 * @param stats - разрешённые статы сущности
 * @returns сумма скоростей ходьбы, полёта, плавания, лазания и копания
 */
export function resolveTotalMovementSpeed(stats: ResolvedActorStats): number {
  return Object.values(stats.movement).reduce(
    (totalSpeed, speed) => totalSpeed + (speed || 0),
    0,
  );
}

// ── Вспомогательные функции ───────────────────────────────────

/**
 * Создаёт глубокую копию ResolvedActorStats.
 *
 * Нужна, чтобы расчёт не менял чужие статы на месте: вызывающий получает
 * новый объект.
 *
 * @param stats - исходные статы
 * @returns независимая копия
 */
function cloneResolvedStats(stats: ResolvedActorStats): ResolvedActorStats {
  return {
    abilities: { ...stats.abilities },
    abilityMods: { ...stats.abilityMods },
    saves: { ...stats.saves },
    skills: { ...stats.skills },
    abilityCheckBonus: stats.abilityCheckBonus,
    concentrationSaveBonus: stats.concentrationSaveBonus,
    deathSaveBonus: stats.deathSaveBonus,
    armorClass: stats.armorClass,
    initiative: stats.initiative,
    proficiencyBonus: stats.proficiencyBonus,
    movement: { ...stats.movement },
    jump: { ...stats.jump },
    senses: { ...stats.senses },
    hitPointsMax: stats.hitPointsMax,
    critThreshold: stats.critThreshold,
    unarmedFreeStrikes: stats.unarmedFreeStrikes,
    attackBonuses: { ...stats.attackBonuses },
    damageBonuses: { ...stats.damageBonuses },
    abilityDamageBonuses: {
      melee: { ...stats.abilityDamageBonuses.melee },
      ranged: { ...stats.abilityDamageBonuses.ranged },
    },
    weaponOverrides: [...stats.weaponOverrides],
    effectBonusSources: [...(stats.effectBonusSources ?? [])],
    weaponConditionalBonuses: [...(stats.weaponConditionalBonuses ?? [])],
    spellSaveDC: stats.spellSaveDC,
    activeFlags: new Set(stats.activeFlags),
    damageDefenses: {
      immunities: new Set(stats.damageDefenses.immunities),
      resistances: new Set(stats.damageDefenses.resistances),
      vulnerabilities: new Set(stats.damageDefenses.vulnerabilities),
    },
    overriddenKeys: new Set(stats.overriddenKeys),
    abilityBonusContext: {
      ...stats.abilityBonusContext,
      abilityMods: { ...stats.abilityBonusContext.abilityMods },
    },
    ...(stats.entityHitPoints
      ? { entityHitPoints: { ...stats.entityHitPoints } }
      : {}),
  };
}

/**
 * Недееспособна ли сущность: флаг недееспособности среди её действующих
 * флагов (его ставят «Парализованный», «Ошеломлённый» и другие состояния).
 *
 * @param entity - сущность
 * @returns `true`, если сущность недееспособна
 */
export function isEntityIncapacitated(entity: DnDActor | DnDCreature): boolean {
  return resolveActorStats(entity).activeFlags.has(INCAPACITATED_CONDITION_KEY);
}
