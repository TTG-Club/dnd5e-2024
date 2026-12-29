/**
 * Формулы расчёта системы D&D 5e
 *
 * Все математические формулы, специфичные для D&D 5e.
 * При переключении на другую систему — замени этот файл.
 */

import type { BaseActor, BaseCreature, DistanceUnit } from '@vtt/shared';

import type {
  EffectFlagKey,
  ResolvedActorStats,
  WeaponConditionalBonus,
} from './activeEffectTypes.js';
import type { DnDCustomBonusContext } from './customBonuses.js';
import type {
  DnDActor,
  DnDCreature,
  DnDGameItem,
  DnDSceneEntity,
  Spell,
  WeaponRangeType,
} from './dndEntities.js';
import type { ActorSpeciesEntry } from './speciesTypes.js';
import type {
  AbilityType,
  ActorArmorClass,
  ActorMovement,
  ArmorCalculation,
  DamagePart,
  DnDActorSystem,
  DnDCurrency,
  DnDCustomBonus,
  DnDHitPoints,
  DnDProficiencies,
  MovementType,
  ProficiencyLevel,
  SkillType,
} from './types.js';

import { isCreatureEntity, isRecord } from '@vtt/shared';

import {
  CREATURE_RECHARGE_KEYS,
  normalizeCooldownTurns,
} from './actionLimit.js';
import { buildAbilityDamageSourceKey } from './activeEffectTypes.js';
import { getCustomBonusLevels, getTotalLevel } from './classTypes.js';
import {
  ABILITY_KEYS,
  ABILITY_LABELS,
  CHARACTER_ACTOR_TYPE,
  CREATURE_SIZE_TO_TOKEN_SCALE,
  CURRENCY_AMOUNT_MAX,
  CURRENCY_AMOUNT_MIN,
  DEFAULT_ABILITY_SCORE,
  DEFAULT_ACTOR_TOKEN_DISPOSITION,
  DEFAULT_CREATURE_SIZE,
  EXPERIENCE_TABLE,
  isAbilityType,
  isCreatureCategory,
  isSkillType,
  MAX_LEVEL,
  MOVEMENT_LABELS,
  MOVEMENT_PRIORITY,
  normalizeCreatureSize,
  normalizeSpellUsesRecovery,
  SKILL_ABILITY_MAP,
  TWO_HANDED_WEAPON_PROPERTY,
  VERSATILE_WEAPON_PROPERTY,
} from './consts.js';
import { stampCounterIds } from './counterIds.js';
import { stampCreatureActionIds } from './creatureActionIds.js';
import { isExtraExperienceValue } from './creatureExtraExperience.js';
import { normalizeCreatureInitiative } from './creatureInitiative.js';
import { normalizeCreatureSizeOptions } from './creatureSizeChoice.js';
import {
  ensureCreatureSpellsInBlocks,
  normalizeCreatureSpellcastingBlocks,
  syncCreatureSpellcastingUses,
} from './creatureSpellcasting.js';
import { normalizeCreatureActionRangeType } from './creatureUtils.js';
import {
  getCustomBonusDisplayLabel,
  getCustomBonusValue,
  isCustomBonusActive,
  parseCustomBonuses,
  withCustomBonusScope,
} from './customBonuses.js';
import { formatDiceLetters } from './diceFormula.js';
import {
  detectFormulaDamageType,
  stripDamageTypeTokens,
  stripHealTokens,
} from './formulaTokens.js';
import { assignContainerStorageIds } from './itemContainer.js';
import { isAwaitingAttunement } from './itemUses.js';
import {
  DEFAULT_PROFICIENCY_BONUS,
  getProficiencyBonusBreakdown,
  parseProficiencySettings,
} from './proficiencyBonus.js';
import { UNARMED_STRIKE_BASE_TYPE } from './unarmedStrike.js';
import { weaponMatchesConditionParts } from './weaponConditions.js';
import {
  applyWeaponOverrideToDamageParts,
  resolveWeaponOverride,
} from './weaponOverrides.js';

/**
 * Вычисляет модификатор характеристики
 *
 * Формула: floor((score - 10) / 2)
 *
 * @param abilityScore - Значение характеристики (1-30)
 * @returns Модификатор характеристики
 */
export function calculateAbilityModifier(abilityScore: number): number {
  return Math.floor((abilityScore - 10) / 2);
}

/**
 * Вычисляет бонус мастерства на основе уровня персонажа
 *
 * Формула: floor((level - 1) / 4) + 2
 *
 * @param level - Уровень персонажа (1-20)
 * @returns Бонус мастерства
 */
export function calculateProficiencyBonus(level: number): number {
  return Math.floor((level - 1) / 4) + 2;
}

/**
 * Модификаторы всех шести характеристик по записи листа — без учёта активных
 * эффектов.
 *
 * Нужны там, где итоговых статов пайплайна под рукой нет: свои бонусы считаются
 * от модификаторов, а не от значений характеристик. Лист персонажа и лист
 * существа считают их одинаково.
 *
 * Пустая запись даёт нулевые модификаторы: лист рисуется и до того, как в него
 * подгрузилась сущность, и разбирать эту пустоту на каждой стороне незачем.
 *
 * @param actor - актёр или существо листа
 * @returns модификаторы характеристик
 */
export function getActorAbilityModifiers(
  actor: DnDActor | DnDCreature | null | undefined,
): Record<AbilityType, number> {
  const abilities = actor?.system?.abilities;

  return {
    strength: calculateAbilityModifier(abilities?.strength ?? 10),
    dexterity: calculateAbilityModifier(abilities?.dexterity ?? 10),
    constitution: calculateAbilityModifier(abilities?.constitution ?? 10),
    intelligence: calculateAbilityModifier(abilities?.intelligence ?? 10),
    wisdom: calculateAbilityModifier(abilities?.wisdom ?? 10),
    charisma: calculateAbilityModifier(abilities?.charisma ?? 10),
  };
}

/**
 * Бонус мастерства актёра. С итоговыми статами берётся их число — в нём уже
 * учтены и настройка листа, и активные эффекты; без них считается расчёт по
 * суммарному уровню с поправками настройки.
 *
 * Одна точка расчёта на всю систему: бонус идёт в спасброски, навыки, атаку
 * оружием и заклинательство, и считать его порознь нельзя — настройка листа
 * терялась бы в половине мест.
 *
 * @param actor - актёр листа
 * @param resolvedStats - итоговые статы пайплайна, если они есть
 * @returns бонус мастерства
 */
export function getActorProficiencyBonus(
  actor: DnDActor,
  resolvedStats?: ResolvedActorStats,
): number {
  if (resolvedStats) {
    return resolvedStats.proficiencyBonus;
  }

  return getProficiencyBonusBreakdown({
    ruleValue: calculateProficiencyBonus(getTotalLevel(actor.system?.classes)),
    settings: parseProficiencySettings(actor.system?.proficiencySettings),
    abilityMods: getActorAbilityModifiers(actor),
  }).value;
}

/**
 * Бонус мастерства существа. По правилам он берётся из показателя опасности
 * (`system.proficiencyBonus`), а настройка листа заменяет эту основу своим
 * числом и добавляет свои бонусы.
 *
 * Отдельно от {@link getActorProficiencyBonus}: у существа нет классовых
 * уровней, и основа расчёта у него своя.
 *
 * @param creature - существо листа
 * @param resolvedStats - итоговые статы пайплайна, если они есть
 * @returns бонус мастерства
 */
export function getCreatureProficiencyBonus(
  creature: DnDCreature,
  resolvedStats?: ResolvedActorStats,
): number {
  if (resolvedStats) {
    return resolvedStats.proficiencyBonus;
  }

  return getProficiencyBonusBreakdown({
    ruleValue: creature.system?.proficiencyBonus ?? DEFAULT_PROFICIENCY_BONUS,
    settings: parseProficiencySettings(creature.system?.proficiencySettings),
    abilityMods: getActorAbilityModifiers(creature),
  }).value;
}

/**
 * Бонус мастерства листа — любого. Основа расчёта у листов разная (у актёра
 * суммарный уровень, у существа показатель опасности), и оружейный разбор не
 * должен знать, чей лист перед ним: он спрашивает число здесь.
 *
 * @param entity - актёр или существо листа
 * @param resolvedStats - итоговые статы пайплайна, если они есть
 * @returns бонус мастерства
 */
export function getEntityProficiencyBonus(
  entity: DnDSceneEntity,
  resolvedStats?: ResolvedActorStats,
): number {
  if (resolvedStats) {
    return resolvedStats.proficiencyBonus;
  }

  // Сущность различает нейтральный гвард ядра, а не метка типа напрямую:
  // `entityType` у актёра объявлен широким union'ом и на отрицательное сужение
  // не годится, а у существа это литерал — предикат фильтрует союз в обе
  // стороны. Полный гвард D&D (`isDndCreature`) здесь не подходит: он вдобавок
  // требует шесть характеристик числами, и существо с испорченной записью ушло
  // бы считаться по классовым уровням, которых у него нет, — молча получая
  // бонус 2 вместо бонуса по опасности
  return isCreatureEntity(entity)
    ? getCreatureProficiencyBonus(entity)
    : getActorProficiencyBonus(entity);
}

/**
 * Возвращает требуемый опыт для следующего уровня
 *
 * @param currentLevel - Текущий уровень персонажа (1-20)
 * @returns Требуемый опыт для следующего уровня
 */
export function calculateExperienceForNextLevel(currentLevel: number): number {
  if (currentLevel >= MAX_LEVEL) {
    return EXPERIENCE_TABLE[MAX_LEVEL - 1];
  }

  return EXPERIENCE_TABLE[currentLevel] || EXPERIENCE_TABLE[MAX_LEVEL - 1];
}

/**
 * Ввод количества со знаком: цепочка целых чисел через `+`/`-` — «300»,
 * «+150», «+100+50-20». Типографский минус (`−`) и пробелы приводятся заранее,
 * в самом шаблоне их нет.
 */
const SIGNED_AMOUNT_INPUT_PATTERN = /^[+-]?\d+(?:[+-]\d+)*$/;

/** Отдельные слагаемые ввода вместе со знаком */
const SIGNED_AMOUNT_TERM_PATTERN = /[+-]?\d+/g;

/**
 * Считает количество по вводу в поле, как поле хитов у фишки: число без знака —
 * точное значение, со знаком — сдвиг от текущего. Слагаемых может быть
 * несколько («+100+50» — два боя за сессию), знак первого решает, от чего
 * считать. Границы не накладываются — это дело вызывающего.
 *
 * @param input - строка из поля
 * @param currentAmount - значение сейчас, основа для сдвига
 * @returns итог или `undefined`, если ввод не разобрать
 */
export function resolveSignedAmountInput(
  input: string,
  currentAmount: number,
): number | undefined {
  const normalized = input.replaceAll('−', '-').replaceAll(/\s/g, '');

  if (!SIGNED_AMOUNT_INPUT_PATTERN.test(normalized)) {
    return undefined;
  }

  const isRelative = normalized.startsWith('+') || normalized.startsWith('-');

  return (normalized.match(SIGNED_AMOUNT_TERM_PATTERN) ?? []).reduce(
    (total, term) => total + Number.parseInt(term, 10),
    isRelative ? currentAmount : 0,
  );
}

/**
 * Считает опыт по вводу в поле (см. `resolveSignedAmountInput`). Опыт не
 * уходит ниже нуля.
 *
 * @param input - строка из поля опыта
 * @param currentExperience - опыт персонажа сейчас, основа для сдвига
 * @returns итоговый опыт или `undefined`, если ввод не разобрать
 */
export function resolveExperienceInput(
  input: string,
  currentExperience: number,
): number | undefined {
  const sum = resolveSignedAmountInput(input, currentExperience);

  return sum === undefined ? undefined : Math.max(0, sum);
}

/**
 * Считает количество монет одного вида по вводу в поле кошелька
 * (см. `resolveSignedAmountInput`): «+15» — получили, «-3» — потратили.
 * Итог прижимается к границам кошелька: потратить больше, чем есть, значит
 * остаться с нулём, а не с долгом.
 *
 * @param input - строка из поля монет
 * @param currentAmount - монет этого вида сейчас, основа для сдвига
 * @returns итоговое количество или `undefined`, если ввод не разобрать
 */
export function resolveCurrencyAmountInput(
  input: string,
  currentAmount: number,
): number | undefined {
  const sum = resolveSignedAmountInput(input, currentAmount);

  return sum === undefined
    ? undefined
    : Math.min(CURRENCY_AMOUNT_MAX, Math.max(CURRENCY_AMOUNT_MIN, sum));
}

/**
 * Возвращает базовую характеристику для навыка
 *
 * @param skill - Тип навыка
 * @returns Тип базовой характеристики
 */
export function getSkillAbility(skill: SkillType): AbilityType {
  return SKILL_ABILITY_MAP[skill];
}

/**
 * Type-guard: значение — корректный уровень владения навыком.
 *
 * Нужен для безопасного чтения уровня из данных типа `unknown`
 * (легаси/кросс-поля систем) без приведения через `as`.
 *
 * @param value - проверяемое значение
 * @returns true, если value — один из ProficiencyLevel
 */
export function isProficiencyLevel(value: unknown): value is ProficiencyLevel {
  return (
    value === 'none'
    || value === 'half'
    || value === 'proficient'
    || value === 'expertise'
  );
}

/**
 * Вклад бонуса мастерства в навык с учётом уровня владения.
 *
 * Единый источник правды для множителя владения:
 *  - none       → 0
 *  - half       → floor(бонус / 2)  (Мастер на все руки)
 *  - proficient → бонус
 *  - expertise  → бонус × 2          (Компетентность/Экспертиза)
 *
 * @param proficiencyBonus - Бонус мастерства существа/персонажа
 * @param proficiencyLevel - Уровень владения навыком
 * @returns Числовой вклад мастерства (без модификатора характеристики)
 */
export function getProficiencyContribution(
  proficiencyBonus: number,
  proficiencyLevel: ProficiencyLevel,
): number {
  if (proficiencyLevel === 'expertise') {
    return proficiencyBonus * 2;
  }

  if (proficiencyLevel === 'proficient') {
    return proficiencyBonus;
  }

  if (proficiencyLevel === 'half') {
    return Math.floor(proficiencyBonus / 2);
  }

  return 0;
}

/**
 * Вычисляет итоговый модификатор навыка с учётом уровня владения.
 *
 * Формула: модификатор_характеристики + бонус_мастерства × множитель_владения
 *
 * @param abilityScore - Значение характеристики, от которой зависит навык
 * @param proficiencyBonus - Бонус мастерства существа/персонажа
 * @param proficiencyLevel - Уровень владения навыком
 * @returns Итоговый числовой модификатор навыка
 */
export function calculateSkillModifier(
  abilityScore: number,
  proficiencyBonus: number,
  proficiencyLevel: ProficiencyLevel,
): number {
  return (
    calculateAbilityModifier(abilityScore)
    + getProficiencyContribution(proficiencyBonus, proficiencyLevel)
  );
}

/**
 * Определяет, имеет ли актёр владение данным оружием
 * на основе `proficiencyMode` и списка владений актёра.
 *
 * Проверяет по:
 * 1. Ключу базового типа (baseType, например "longsword")
 * 2. Категории оружия ("simple" / "martial")
 *
 * @param owner - актёр или существо, владеющее оружием
 * @param weapon - оружие
 * @returns true если бонус мастерства должен применяться
 */
export function resolveWeaponProficiency(
  owner: DnDSceneEntity,
  weapon: DnDGameItem,
): boolean {
  const mode = weapon.proficiencyMode ?? 'auto';

  if (mode === 'always') {
    return true;
  }

  if (mode === 'never') {
    return false;
  }

  // У существа владений нет и не заводится: по статблокам 2024-й монстр умеет
  // то, чем вооружён, и бонус мастерства по опасности идёт в атаку всегда.
  // Снять его точечно можно на самом предмете — режимом `never`, который
  // проверен выше: отдельного списка владений для этого не требуется.
  if (owner.entityType === 'creature') {
    return true;
  }

  // auto: сверяем baseType оружия со списком владений актёра
  const actorWeapons = owner.system?.proficiencies?.weapons ?? [];

  if (!weapon.baseType) {
    return false;
  }

  // Проверка по ключу baseType (например, "longsword")
  if (actorWeapons.includes(weapon.baseType)) {
    return true;
  }

  // Проверка по категории оружия ("simple" / "martial")
  if (weapon.weaponCategory && actorWeapons.includes(weapon.weaponCategory)) {
    return true;
  }

  return false;
}

/**
 * Возвращает характеристику оружия по умолчанию — когда на самом оружии
 * `attackAbility` не задана.
 *
 * По правилам D&D 5e дальнобойное оружие (луки, арбалеты) бьёт от Ловкости,
 * рукопашное — от Силы. Метательное рукопашное (`thrown`) остаётся на Силе:
 * у него `rangeType` — `melee`, а Ловкость подключается только свойством
 * «Фехтовальное», которое обрабатывается отдельно. Брошенное, оно атакует
 * дальнобойной атакой, но Силу сохраняет (`withWeaponAttackKind`).
 *
 * @param rangeType - тип оружия по дальности
 * @returns ключ характеристики для атаки и урона
 */
export function getDefaultWeaponAbility(
  rangeType?: WeaponRangeType,
): AbilityType {
  return rangeType === 'ranged' ? 'dexterity' : 'strength';
}

/**
 * Возвращает характеристику броска атаки оружием.
 *
 * «Фехтовальное» (finesse) по правилам даёт выбор между Силой и Ловкостью —
 * берётся та, что даёт больше: иначе выбор пришлось бы хранить на каждом
 * оружии и переспрашивать при каждой смене характеристик. Без finesse — своя
 * `attackAbility` оружия, а если её нет — характеристика по типу дальности.
 *
 * Характеристики берутся из итоговых статов листа, когда они переданы: пояс
 * силы, дар вида и свои бонусы листа меняют именно их, и без этого атака
 * считалась бы от «сырого» числа, а плитка характеристики на листе показывала
 * бы другое. Без статов — откат на запись листа.
 *
 * @param actor - владелец оружия: актёр или существо
 * @param weapon - оружие
 * @param resolvedStats - итоговые статы из пайплайна (если посчитаны)
 * @returns ключ характеристики атаки
 */
export function resolveWeaponAttackAbility(
  actor: DnDSceneEntity,
  weapon: DnDGameItem,
  resolvedStats?: ResolvedActorStats,
): AbilityType {
  // Замена от эффекта («Дубинка», «Боевые искусства») сильнее и
  // «Фехтовального», и своей характеристики оружия: правило прямо её называет
  return (
    resolveOverriddenWeaponAbility(actor, weapon, resolvedStats)
    ?? resolveOwnWeaponAbility(actor, weapon, resolvedStats)
  );
}

/**
 * Характеристика оружия без замен эффектов: «Фехтовальное» — лучшая из Силы
 * и Ловкости, иначе своя характеристика оружия, а без неё — по дальности.
 *
 * @param actor - владелец оружия: актёр или существо
 * @param weapon - оружие
 * @param resolvedStats - итоговые статы из пайплайна (если посчитаны)
 * @returns ключ характеристики атаки
 */
function resolveOwnWeaponAbility(
  actor: DnDSceneEntity,
  weapon: DnDGameItem,
  resolvedStats?: ResolvedActorStats,
): AbilityType {
  if (weapon.weaponProperties?.includes('finesse')) {
    const abilities = resolvedStats?.abilities ?? actor.system?.abilities;

    return (abilities?.dexterity ?? 10) > (abilities?.strength ?? 10)
      ? 'dexterity'
      : 'strength';
  }

  // Ключ приходит из записи мира — чужой отбрасывается: иначе он утёк бы
  // подписью `undefined` в разбор и нулевым модификатором в бросок
  if (isAbilityType(weapon.attackAbility)) {
    return weapon.attackAbility;
  }

  return getDefaultWeaponAbility(weapon.rangeType);
}

/**
 * Характеристика, которую оружию назначили эффекты: прямая замена
 * («Дубинка») либо «лучшая из» («Боевые искусства»: Сила или Ловкость). Во
 * «лучшей из» участвует и своя характеристика оружия — при равных
 * модификаторах она и остаётся, замены тогда нет.
 *
 * Модификаторы берутся по итоговым статам листа: пояс силы и свои бонусы
 * меняют именно их.
 *
 * @param actor - владелец оружия: актёр или существо
 * @param weapon - оружие
 * @param resolvedStats - итоговые статы из пайплайна (нет — замен нет)
 * @returns характеристика замены либо `undefined`, если оружие при своей
 */
export function resolveOverriddenWeaponAbility(
  actor: DnDSceneEntity,
  weapon: DnDGameItem,
  resolvedStats?: ResolvedActorStats,
): AbilityType | undefined {
  const override = resolveWeaponOverride(weapon, resolvedStats);
  const choices = override.attackAbilityChoices ?? [];

  if (choices.length === 0) {
    return override.attackAbility;
  }

  const base =
    override.attackAbility
    ?? resolveOwnWeaponAbility(actor, weapon, resolvedStats);

  const abilities = resolvedStats?.abilities ?? actor.system?.abilities;

  const modifierOf = (ability: AbilityType): number =>
    calculateAbilityModifier(abilities?.[ability] ?? DEFAULT_ABILITY_SCORE);

  // Строго больше: при равных остаётся своя — замена не выдумывается
  const best = choices.reduce(
    (current, candidate) =>
      modifierOf(candidate) > modifierOf(current) ? candidate : current,
    base,
  );

  return best === base ? override.attackAbility : best;
}

/**
 * Возвращает характеристику, чей модификатор идёт в урон оружия.
 *
 * По правилам это та же характеристика, что и у атаки. Оружие может задать
 * свою (`damageAbility`) либо отказаться от прибавки вовсе (`none`) — так
 * описываются предметы вроде метательной сети и домашние правила.
 *
 * @param actor - владелец оружия: актёр или существо
 * @param weapon - оружие
 * @param resolvedStats - итоговые статы из пайплайна (если посчитаны)
 * @returns ключ характеристики урона; `null` — урон без характеристики
 */
export function resolveWeaponDamageAbility(
  actor: DnDSceneEntity,
  weapon: DnDGameItem,
  resolvedStats?: ResolvedActorStats,
): AbilityType | null {
  if (weapon.damageAbility === 'none') {
    return null;
  }

  // Замена от эффекта идёт и в урон: «Дубинка» называет характеристику для
  // атаки и урона разом, «лучшая из» «Боевых искусств» — тоже
  const overriddenAbility = resolveOverriddenWeaponAbility(
    actor,
    weapon,
    resolvedStats,
  );

  if (overriddenAbility) {
    return overriddenAbility;
  }

  // Ключ из записи мира сверяется так же, как у атаки
  if (isAbilityType(weapon.damageAbility)) {
    return weapon.damageAbility;
  }

  return resolveWeaponAttackAbility(actor, weapon, resolvedStats);
}

/**
 * Слагаемое итогового числа атаки или урона оружия.
 *
 * Разбор — единственный источник и числа, и его расшифровки: итог получается
 * сложением этих строк, поэтому подсказка на листе не может разойтись с
 * бейджем.
 */
export interface WeaponModifierPart {
  /**
   * Ключ слагаемого: `ability`, `proficiency`, `weapon`, `magic`, `ammunition`,
   * `effects`, `custom-<id>`
   */
  key: string;

  /** Подпись слагаемого («Ловкость», «Мастерство», «Эффекты») */
  label: string;

  /** Вклад слагаемого в итог */
  value: number;

  /** Пояснение, почему вклада нет (у слагаемого с нулём) */
  note?: string;
}

/** Подписи слагаемых атаки и урона оружия */
export const WEAPON_MODIFIER_PART_LABELS = {
  /**
   * Бонус мастерства листа. Не «Мастерство» одним словом: в 2024-й редакции так
   * называется приём оружия (weapon mastery), и в строке оружия эти два
   * мастерства спутались бы.
   */
  proficiency: 'Бонус мастерства',
  /** Свой бонус самого оружия (поле «Бонус атаки» / «Бонус урона») */
  weaponBonus: 'Бонус оружия',
  /** Магический бонус предмета */
  magic: 'Магия',
  /** Магический бонус боеприпаса, которым оружие стреляет */
  ammunition: 'Боеприпас',
  /** Плоские бонусы активных эффектов (ауры, экипировка) */
  effects: 'Эффекты',
  /** Своя строка бонуса без пометки источника */
  customUnnamed: 'Свой бонус',
} as const;

/**
 * Пометка своего бонуса, который здесь не действует: формула с ошибкой или с
 * числом, которого в этом окне нет
 */
export const WEAPON_INACTIVE_CUSTOM_BONUS_NOTE = 'не действует';

/** Пометка строки мастерства, когда владения этим оружием нет */
export const WEAPON_NO_PROFICIENCY_NOTE = 'нет владения';

/**
 * Флаг эффекта, возвращающий модификатор характеристики в урон оружия во
 * второй руке: боевой стиль «Сражение двумя оружиями».
 */
export const OFF_HAND_ABILITY_DAMAGE_FLAG: EffectFlagKey =
  'offHand.abilityDamage';

/** Пометка строки характеристики в уроне оружия во второй руке */
export const WEAPON_OFF_HAND_NOTE = 'вторая рука';

/**
 * Числа листа, от которых считаются свои бонусы атаки и урона оружия и
 * безоружного удара. Бросок идёт после листа, поэтому здесь известно всё:
 * уровни, хиты (максимум с эффектами) и итоги навыков — из итоговых статов.
 * Окно настройки, разбор на листе, подсказка кнопки полки и бросок берут
 * контекст отсюда — числа у них одни.
 *
 * Без итоговых статов хитов и навыков нет: источники недоступны, а не
 * считаются нулём молча. Модификаторы — из снимка пайплайна, как и раньше у
 * старых видов бонусов.
 *
 * @param actor - владелец оружия: актёр или существо
 * @param resolvedStats - итоговые статы из пайплайна (если посчитаны)
 * @returns контекст своих бонусов окна оружия
 */
export function buildWeaponCustomBonusContext(
  actor: DnDSceneEntity,
  resolvedStats?: ResolvedActorStats | null,
): DnDCustomBonusContext {
  const base = resolvedStats?.abilityBonusContext ?? {
    abilityMods: getActorAbilityModifiers(actor),
    proficiencyBonus: getEntityProficiencyBonus(actor),
  };

  return withCustomBonusScope(
    {
      ...base,
      ...getCustomBonusLevels(actor),
      ...(resolvedStats?.entityHitPoints
        ? { hitPoints: { ...resolvedStats.entityHitPoints } }
        : {}),
      ...(resolvedStats ? { skills: { ...resolvedStats.skills } } : {}),
    },
    'weapon',
  );
}

/**
 * Слагаемое характеристики: её подпись и модификатор. Характеристики берутся из
 * итоговых статов листа, когда они есть (пояс силы и прочие эффекты меняют
 * именно их), иначе — из записи листа.
 *
 * @param abilityKey - ключ характеристики
 * @param actor - владелец оружия: актёр или существо
 * @param resolvedStats - итоговые статы из пайплайна (если посчитаны)
 * @param weapon - оружие — чтобы назвать эффект, заменивший характеристику
 * @returns слагаемое характеристики
 */
function getWeaponAbilityPart(
  abilityKey: AbilityType,
  actor: DnDSceneEntity,
  resolvedStats?: ResolvedActorStats,
  weapon?: DnDGameItem,
): WeaponModifierPart {
  const abilities = resolvedStats?.abilities ?? actor.system?.abilities;

  // Характеристику назначил эффект — в подписи видно, какой: иначе друид с
  // посохом не поймёт, откуда в атаке взялась Мудрость
  const overrideSource =
    weapon
    && resolveOverriddenWeaponAbility(actor, weapon, resolvedStats)
      === abilityKey
      ? resolveWeaponOverride(weapon, resolvedStats).sourceNames.join(', ')
      : '';

  return {
    key: 'ability',
    label: overrideSource
      ? `${ABILITY_LABELS[abilityKey]} (${overrideSource})`
      : ABILITY_LABELS[abilityKey],
    value: calculateAbilityModifier(abilities?.[abilityKey] ?? 10),
  };
}

/**
 * Строка разбора из числа бонуса. Число приходит из записи мира: не конечное —
 * строки нет, иначе `NaN` расползся бы по всему разбору и итог показал бы
 * пустоту; ноль строки тоже не даёт.
 *
 * @param key - ключ слагаемого
 * @param label - подпись слагаемого
 * @param value - бонус
 * @returns слагаемое (пустой список — бонуса нет)
 */
function getBonusParts(
  key: string,
  label: string,
  value: number,
): WeaponModifierPart[] {
  return Number.isFinite(value) && value !== 0 ? [{ key, label, value }] : [];
}

/**
 * Слагаемое своего бонуса оружия («Доп. бонус» атаки или урона).
 *
 * @param bonus - плоский бонус оружия
 * @returns слагаемое бонуса оружия (пустой список — бонуса нет)
 */
function getWeaponFlatBonusParts(
  bonus: number | undefined,
): WeaponModifierPart[] {
  return typeof bonus === 'number'
    ? getBonusParts('weapon', WEAPON_MODIFIER_PART_LABELS.weaponBonus, bonus)
    : [];
}

/**
 * Слагаемое магического бонуса предмета — одинаковое у атаки и урона: `+1`
 * магического оружия идёт и туда, и туда. Оружие с обязательной настройкой без
 * неё бонуса не даёт — как и эффектов (см. `itemEffectsActive`).
 *
 * @param weapon - оружие
 * @returns слагаемое магии (пустой список — бонуса нет)
 */
function getWeaponMagicParts(weapon: DnDGameItem): WeaponModifierPart[] {
  return weapon.isMagical && !isAwaitingAttunement(weapon)
    ? getBonusParts(
        'magic',
        WEAPON_MODIFIER_PART_LABELS.magic,
        Number(weapon.magicBonus),
      )
    : [];
}

/**
 * Слагаемое бонуса боеприпаса — у оружия выстрела, как и магия, идёт и к атаке,
 * и к урону: стрела +1 из лука +1 даёт +2.
 *
 * @param weapon - оружие выстрела (`withAmmunition`)
 * @returns слагаемое боеприпаса (пустой список — бонуса нет)
 */
function getWeaponAmmunitionParts(weapon: DnDGameItem): WeaponModifierPart[] {
  return getBonusParts(
    'ammunition',
    WEAPON_MODIFIER_PART_LABELS.ammunition,
    Number(weapon.ammunitionBonus),
  );
}

/** Ключ слагаемого эффектов; у слагаемого одного эффекта — с его названием */
export const WEAPON_EFFECTS_PART_KEY = 'effects';

/** Разделитель ключа слагаемого эффектов и названия эффекта */
const EFFECTS_PART_KEY_SEPARATOR = ':';

/**
 * Слагаемые плоских бонусов активных эффектов (ауры, экипировка) — по одному
 * на эффект, с его названием. У оружия берётся ветка по типу дальности.
 *
 * Вклады берутся из `effectBonusSources` статов; что вкладами не объяснено
 * (статы собраны не конвейером), идёт одной строкой «Эффекты» — сумма
 * слагаемых всегда равна числу статов.
 *
 * @param bonusesByRange - бонусы эффектов по типу атаки (`attackBonuses` / `damageBonuses`)
 * @param rangeType - тип оружия по дальности
 * @param sourceKeys - ключи вкладов этого числа (`attack.melee`, `damage.melee:strength`)
 * @param resolvedStats - итоговые статы — вклады по источникам
 * @param abilityBonus - бонус «при атаке характеристикой», которой бьёт оружие
 * @param conditionalSources - бонусы с условием об этом оружии и листе
 *   ({@link listWeaponConditionalSources}): в суммы статов они не входят
 * @returns слагаемые эффектов (пустой список — бонуса нет)
 */
function getWeaponEffectsParts(
  bonusesByRange: { melee: number; ranged: number } | undefined,
  rangeType: WeaponRangeType | undefined,
  sourceKeys: readonly string[],
  resolvedStats: ResolvedActorStats | undefined,
  abilityBonus = 0,
  conditionalSources: readonly WeaponConditionalBonus[] = [],
): WeaponModifierPart[] {
  if (!bonusesByRange) {
    return [];
  }

  const conditionalTotal = conditionalSources.reduce(
    (sum, source) => sum + source.value,
    0,
  );

  const total =
    (rangeType === 'ranged' ? bonusesByRange.ranged : bonusesByRange.melee)
    + abilityBonus
    + conditionalTotal;

  if (total === 0) {
    return [];
  }

  const bySource = new Map<string, number>();

  for (const source of [
    ...(resolvedStats?.effectBonusSources ?? []).filter((entry) =>
      sourceKeys.includes(entry.key),
    ),
    ...conditionalSources,
  ]) {
    bySource.set(
      source.sourceName,
      (bySource.get(source.sourceName) ?? 0) + source.value,
    );
  }

  const sourceParts: WeaponModifierPart[] = [...bySource]
    .filter(([, value]) => value !== 0)
    .map(([sourceName, value]) => ({
      key: `${WEAPON_EFFECTS_PART_KEY}${EFFECTS_PART_KEY_SEPARATOR}${sourceName}`,
      label: sourceName,
      value,
    }));

  const remainder = total - sumWeaponModifierParts(sourceParts);

  return remainder === 0
    ? sourceParts
    : [
        ...sourceParts,
        {
          key: WEAPON_EFFECTS_PART_KEY,
          label: WEAPON_MODIFIER_PART_LABELS.effects,
          value: remainder,
        },
      ];
}

/**
 * Ветка бонусов оружия по дальности.
 *
 * @param weapon - оружие
 * @returns `melee` или `ranged`
 */
function weaponBonusRange(weapon: DnDGameItem): 'melee' | 'ranged' {
  return weapon.rangeType === 'ranged' ? 'ranged' : 'melee';
}

/**
 * Бонусы эффектов с условием об оружии и листе, которые достаются этому
 * оружию: «+1 к атаке безоружным ударом», «+2 к урону не безоружной
 * атакой». Часть условия о листе проверил конвейер, части об оружии
 * сверяются здесь — тем же правилом, что в броске.
 *
 * @param resolvedStats - итоговые статы
 * @param weapon - оружие
 * @param kind - атака или урон
 * @returns бонусы этого оружия
 */
function listWeaponConditionalSources(
  resolvedStats: ResolvedActorStats | undefined,
  weapon: DnDGameItem,
  kind: WeaponConditionalBonus['kind'],
): WeaponConditionalBonus[] {
  const range = weaponBonusRange(weapon);

  return (resolvedStats?.weaponConditionalBonuses ?? []).filter(
    (bonus) =>
      bonus.kind === kind
      && bonus.ranges.includes(range)
      && weaponMatchesConditionParts(bonus.weaponConditions, weapon),
  );
}

/**
 * Строки разбора для своих бонусов оружия. Записи приходят из мира, поэтому
 * список сверяется `parseCustomBonuses`: испорченная строка выпадает, а
 * остальные остаются в счёте.
 *
 * @param bonuses - свои бонусы оружия
 * @param actor - владелец оружия: актёр или существо
 * @param resolvedStats - итоговые статы из пайплайна (если посчитаны)
 * @returns слагаемые своих бонусов (пустой список — бонусов нет)
 */
function getWeaponCustomBonusParts(
  bonuses: DnDCustomBonus[] | undefined,
  actor: DnDSceneEntity,
  resolvedStats?: ResolvedActorStats,
): WeaponModifierPart[] {
  const parsed = parseCustomBonuses(bonuses);

  if (parsed.length === 0) {
    return [];
  }

  const context = buildWeaponCustomBonusContext(actor, resolvedStats);

  return parsed.map((bonus) => ({
    key: `custom-${bonus.id}`,
    label: getCustomBonusDisplayLabel(
      bonus,
      WEAPON_MODIFIER_PART_LABELS.customUnnamed,
      context,
    ),
    value: getCustomBonusValue(context, bonus),
    ...(isCustomBonusActive(context, bonus)
      ? {}
      : { note: WEAPON_INACTIVE_CUSTOM_BONUS_NOTE }),
  }));
}

/**
 * Разбирает бонус атаки оружием на слагаемые.
 *
 * Строка мастерства стоит в разборе и без владения — с нулём и пометкой:
 * именно она объясняет, почему в атаке не хватает бонуса мастерства.
 *
 * @param actor - владелец оружия: актёр или существо
 * @param weapon - оружие
 * @param resolvedStats - итоговые статы из пайплайна (для бонусов от эффектов)
 * @returns слагаемые бонуса атаки в порядке показа
 */
export function describeWeaponAttack(
  actor: DnDSceneEntity,
  weapon: DnDGameItem,
  resolvedStats?: ResolvedActorStats,
): WeaponModifierPart[] {
  const isProficient = resolveWeaponProficiency(actor, weapon);

  const parts: WeaponModifierPart[] = [
    getWeaponAbilityPart(
      resolveWeaponAttackAbility(actor, weapon, resolvedStats),
      actor,
      resolvedStats,
      weapon,
    ),
    {
      key: 'proficiency',
      label: WEAPON_MODIFIER_PART_LABELS.proficiency,
      value: isProficient ? getEntityProficiencyBonus(actor, resolvedStats) : 0,
      note: isProficient ? undefined : WEAPON_NO_PROFICIENCY_NOTE,
    },
  ];

  parts.push(
    ...getWeaponFlatBonusParts(weapon.attackBonus),
    ...getWeaponMagicParts(weapon),
    ...getWeaponAmmunitionParts(weapon),
    ...getWeaponEffectsParts(
      resolvedStats?.attackBonuses,
      weapon.rangeType,
      [`attack.${weaponBonusRange(weapon)}`],
      resolvedStats,
      0,
      listWeaponConditionalSources(resolvedStats, weapon, 'attack'),
    ),
    ...getWeaponCustomBonusParts(
      weapon.attackCustomBonuses,
      actor,
      resolvedStats,
    ),
  );

  return parts;
}

/**
 * Бонус урона эффектов «при атаке характеристикой» для этого оружия: берётся
 * по характеристике атаки — «Ярость» идёт секире Силой, но не рапире, которой
 * бьют через Ловкость. Метательное оружие ударом идёт веткой рукопашного
 * урона, а брошенное — дальнобойного (вид выбран до броска,
 * `withWeaponAttackKind`): бонус, записанный только на рукопашный урон, броску
 * не идёт.
 *
 * @param actor - владелец оружия
 * @param weapon - оружие
 * @param resolvedStats - итоговые статы из пайплайна
 * @returns бонус (0 — такого бонуса нет)
 */
function resolveAbilityDamageBonus(
  actor: DnDSceneEntity,
  weapon: DnDGameItem,
  resolvedStats: ResolvedActorStats | undefined,
): number {
  if (!resolvedStats) {
    return 0;
  }

  const range = weapon.rangeType === 'ranged' ? 'ranged' : 'melee';
  const ability = resolveWeaponAttackAbility(actor, weapon, resolvedStats);

  return resolvedStats.abilityDamageBonuses[range][ability] ?? 0;
}

/**
 * Разбирает статическую прибавку к урону оружия на слагаемые.
 *
 * @param actor - владелец оружия: актёр или существо
 * @param weapon - оружие
 * @param resolvedStats - итоговые статы из пайплайна (для бонусов от эффектов)
 * @returns слагаемые прибавки к урону в порядке показа
 */
export function describeWeaponDamage(
  actor: DnDSceneEntity,
  weapon: DnDGameItem,
  resolvedStats?: ResolvedActorStats,
): WeaponModifierPart[] {
  const parts: WeaponModifierPart[] = [];

  const abilityKey = resolveWeaponDamageAbility(actor, weapon, resolvedStats);

  if (abilityKey) {
    const abilityPart = getWeaponAbilityPart(
      abilityKey,
      actor,
      resolvedStats,
      weapon,
    );

    // Атака второй рукой: плюс характеристики в урон не идёт, минус остаётся.
    // Строка стоит в разборе с нулём и пометкой — иначе пропавший бонус
    // выглядел бы ошибкой листа
    parts.push(
      abilityPart.value > 0
        && isOffHandWeapon(weapon)
        && !resolvedStats?.activeFlags.has(OFF_HAND_ABILITY_DAMAGE_FLAG)
        ? { ...abilityPart, value: 0, note: WEAPON_OFF_HAND_NOTE }
        : abilityPart,
    );
  }

  parts.push(
    ...getWeaponFlatBonusParts(weapon.damageBonus),
    ...getWeaponMagicParts(weapon),
    ...getWeaponAmmunitionParts(weapon),
    ...getWeaponEffectsParts(
      resolvedStats?.damageBonuses,
      weapon.rangeType,
      [
        `damage.${weaponBonusRange(weapon)}`,
        buildAbilityDamageSourceKey(
          weaponBonusRange(weapon),
          resolveWeaponAttackAbility(actor, weapon, resolvedStats),
        ),
      ],
      resolvedStats,
      resolveAbilityDamageBonus(actor, weapon, resolvedStats),
      listWeaponConditionalSources(resolvedStats, weapon, 'damage'),
    ),
    ...getWeaponCustomBonusParts(
      weapon.damageCustomBonuses,
      actor,
      resolvedStats,
    ),
  );

  return parts;
}

/**
 * Складывает слагаемые разбора в итоговое число.
 *
 * @param parts - слагаемые атаки или урона
 * @returns итоговый модификатор
 */
export function sumWeaponModifierParts(parts: WeaponModifierPart[]): number {
  return parts.reduce((total, part) => total + part.value, 0);
}

/**
 * Рассчитывает модификатор атаки для оружия — сумма разбора
 * {@link describeWeaponAttack}: модификатор характеристики, бонус мастерства,
 * бонусы самого оружия, бонусы от Active Effects и свои бонусы оружия.
 *
 * @param actor - владелец оружия: актёр или существо
 * @param weapon - оружие
 * @param resolvedStats - итоговые статы из пайплайна (для бонусов от эффектов)
 * @returns модификатор атаки
 */
export function calculateWeaponAttackModifier(
  actor: DnDSceneEntity,
  weapon: DnDGameItem,
  resolvedStats?: ResolvedActorStats,
): number {
  return sumWeaponModifierParts(
    describeWeaponAttack(actor, weapon, resolvedStats),
  );
}

/**
 * Рассчитывает статическую прибавку к урону оружия — сумма разбора
 * {@link describeWeaponDamage}. Магический бонус входит в неё, поэтому
 * отдельно его прибавлять не нужно.
 *
 * @param actor - владелец оружия: актёр или существо
 * @param weapon - оружие
 * @param resolvedStats - итоговые статы из пайплайна (для бонусов от эффектов)
 * @returns статический бонус к урону
 */
export function calculateWeaponDamageModifier(
  actor: DnDSceneEntity,
  weapon: DnDGameItem,
  resolvedStats?: ResolvedActorStats,
): number {
  return sumWeaponModifierParts(
    describeWeaponDamage(actor, weapon, resolvedStats),
  );
}

/**
 * Универсальное ли это оружие: его можно держать одной рукой или двумя.
 *
 * @param item - предмет инвентаря
 * @returns `true` у оружия со свойством «Универсальное»
 */
export function isVersatileWeapon(item: DnDGameItem): boolean {
  return (
    item.type === 'weapon'
    && Boolean(item.weaponProperties?.includes(VERSATILE_WEAPON_PROPERTY))
  );
}

/**
 * Проверяет, удерживается ли универсальное (versatile) оружие двумя руками.
 * Хват двумя руками задаётся флагом `twoHandedGrip` и имеет смысл только для
 * оружия со свойством `versatile`.
 *
 * @param weapon - оружие
 * @returns true, если versatile-оружие в текущий момент удерживается двумя руками
 */
export function isVersatileTwoHandedGrip(weapon: DnDGameItem): boolean {
  return (
    Boolean(weapon.twoHandedGrip)
    && Boolean(weapon.weaponProperties?.includes(VERSATILE_WEAPON_PROPERTY))
  );
}

/** Хват универсального оружия в момент атаки */
export type WeaponGrip = 'oneHanded' | 'twoHanded';

/** Оба хвата в порядке выбора: сначала одной рукой */
export const WEAPON_GRIPS: readonly WeaponGrip[] = ['oneHanded', 'twoHanded'];

/**
 * Какими хватами можно атаковать оружием — для переключателя в окне броска.
 *
 * Выбор есть только у универсального оружия с заданной формулой двуручного
 * хвата. Брошенное универсальное оружие (копьё, трезубец) летит из одной
 * руки: у него остаётся один хват, и сохранённый двуручный на бросок не
 * действует. У прочего оружия хват не спрашивается.
 *
 * @param weapon - оружие (вид атаки уже выбран)
 * @returns оба хвата, один (бросок) либо пустой список — хват не при чём
 */
export function listWeaponGrips(weapon: DnDGameItem): readonly WeaponGrip[] {
  const hasGripFormula =
    Boolean(weapon.weaponProperties?.includes(VERSATILE_WEAPON_PROPERTY))
    && Boolean(weapon.damageParts?.some((part) => part.versatileFormula));

  if (!hasGripFormula) {
    return [];
  }

  return weapon.rangeType === 'ranged' ? ['oneHanded'] : WEAPON_GRIPS;
}

/**
 * Хват, которым оружие держат сейчас: с него начинается выбор в окне броска.
 *
 * @param weapon - оружие
 * @returns сохранённый хват
 */
export function getWeaponGrip(weapon: DnDGameItem): WeaponGrip {
  return isVersatileTwoHandedGrip(weapon) ? 'twoHanded' : 'oneHanded';
}

/**
 * Оружие, атакующее выбранным хватом: копия с флагом хвата, по которому
 * {@link getWeaponDamageParts} берёт кость урона.
 *
 * @param weapon - оружие
 * @param grip - выбранный хват
 * @returns копия оружия с этим хватом
 */
export function withWeaponGrip(
  weapon: DnDGameItem,
  grip: WeaponGrip,
): DnDGameItem {
  // Двумя руками держат одно оружие: отметка второй руки с таким хватом
  // несовместима
  return grip === 'twoHanded' && weapon.offHand
    ? { ...weapon, twoHandedGrip: true, offHand: false }
    : { ...weapon, twoHandedGrip: grip === 'twoHanded' };
}

/**
 * Можно ли держать предмет во второй руке: это оружие без свойства
 * «Двуручное». Свойство «Лёгкое» не требуется — черта «Мастер двух оружий»
 * разрешает и другое оружие, а выбор остаётся за игроком.
 *
 * @param item - предмет инвентаря
 * @returns `true`, если предмету можно поставить отметку второй руки
 */
export function canHoldInOffHand(item: DnDGameItem): boolean {
  return (
    item.type === 'weapon'
    && item.baseType !== UNARMED_STRIKE_BASE_TYPE
    && !item.weaponProperties?.includes(TWO_HANDED_WEAPON_PROPERTY)
  );
}

/**
 * Держат ли оружие во второй руке: отметка стоит, оружию она доступна и оно
 * надето. Снятое оружие в руке не держат: переданное другому или убранное в
 * мешок оружие снимается без листа, и отметка на нём не должна резать урон.
 *
 * @param weapon - оружие
 * @returns `true` у оружия во второй руке
 */
export function isOffHandWeapon(weapon: DnDGameItem): boolean {
  return (
    Boolean(weapon.offHand)
    && Boolean(weapon.equipped)
    && canHoldInOffHand(weapon)
  );
}

/**
 * Инвентарь, в котором оружие запомнило хват последней атаки: следующая
 * атака начнётся с него, и метка «Двуручный хват» в списке не врёт.
 *
 * @param equipment - инвентарь владельца
 * @param weaponId - оружие
 * @param grip - выбранный хват
 * @returns новый инвентарь; тот же список, если хват уже такой
 */
export function setWeaponGrip(
  equipment: readonly DnDGameItem[],
  weaponId: string,
  grip: WeaponGrip,
): DnDGameItem[] {
  return equipment.map((entry) =>
    entry.id === weaponId && getWeaponGrip(entry) !== grip
      ? withWeaponGrip(entry, grip)
      : entry,
  );
}

/**
 * Возвращает части урона оружия с учётом хвата (versatile).
 *
 * Источник истины боевого урона оружия — `damageParts` (единый со
 * заклинаниями движок). При хвате двумя руками для каждой части, у которой
 * задана `versatileFormula`, формула заменяется на неё (правило versatile
 * касается только базовых костей оружия).
 *
 * Замены от эффектов («Дубинка»: кость к8, силовой урон) ложатся поверх хвата,
 * когда переданы статы владельца.
 *
 * @param weapon - оружие
 * @param resolvedStats - итоговые статы владельца (для замен от эффектов)
 * @returns части урона (с применённым versatile-хватом); `[]` если урон не задан
 */
export function getWeaponDamageParts(
  weapon: DnDGameItem,
  resolvedStats?: ResolvedActorStats,
): DamagePart[] {
  const parts = weapon.damageParts ?? [];

  const gripParts = isVersatileTwoHandedGrip(weapon)
    ? parts.map((part) =>
        part.versatileFormula
          ? { ...part, formula: part.versatileFormula }
          : part,
      )
    : parts;

  return applyWeaponOverrideToDamageParts(
    gripParts,
    resolveWeaponOverride(weapon, resolvedStats),
  );
}

/**
 * Возвращает основной тип урона оружия — для подписей в списках/карточках и
 * дефолтного типа сегментов. Источник истины — первый инлайн-токен `@dmg.<type>`
 * в формуле первой части (если есть), иначе поле `type` первой части.
 *
 * @param weapon - оружие
 * @param resolvedStats - итоговые статы владельца (для замен от эффектов)
 * @returns тип урона первой части или undefined, если урон не задан
 */
export function getWeaponPrimaryDamageType(
  weapon: DnDGameItem,
  resolvedStats?: ResolvedActorStats,
): string | undefined {
  const part = getWeaponDamageParts(weapon, resolvedStats)[0];

  if (!part) {
    return undefined;
  }

  return detectFormulaDamageType(part.formula) ?? part.type;
}

/**
 * Форматирует формулы урона оружия для отображения: формулы всех частей,
 * соединённые « + », без инлайн-токенов (`@dmg.*`/`@heal`) и с заменой латинской
 * `d` на кириллическую `к` (`1d8` → `1к8`). Хват двумя руками и замены от
 * эффектов учитываются — через {@link getWeaponDamageParts}.
 *
 * @param weapon - оружие
 * @param resolvedStats - итоговые статы владельца (для замен от эффектов)
 * @returns строка вида «1к8 + 1к6» или пустая строка, если урон не задан
 */
export function formatWeaponDamageFormula(
  weapon: DnDGameItem,
  resolvedStats?: ResolvedActorStats,
): string {
  return getWeaponDamageParts(weapon, resolvedStats)
    .map((part) => {
      const withoutTokens = stripHealTokens(stripDamageTypeTokens(part.formula))
        .replace(/\s{2,}/g, ' ')
        .trim();

      return formatDiceLetters(withoutTokens);
    })
    .filter((formula) => formula.length > 0)
    .join(' + ');
}

/**
 * Возвращает приоритетный тип движения и его значение для отображения в стат-блоке.
 *
 * @param movement - Объект движения персонажа
 * @returns Тип и значение приоритетного движения
 */
export function getDisplayMovement(movement: ActorMovement): {
  type: MovementType;
  value: number;
  label: string;
} {
  let bestType: MovementType = 'walk';
  let bestValue = movement.walk;

  for (const type of MOVEMENT_PRIORITY) {
    const value = movement[type];

    if (typeof value !== 'number' || value <= 0) {
      continue;
    }

    if (
      value > bestValue
      || (value === bestValue
        && MOVEMENT_PRIORITY.indexOf(type)
          < MOVEMENT_PRIORITY.indexOf(bestType))
    ) {
      bestType = type;
      bestValue = value;
    }
  }

  return { type: bestType, value: bestValue, label: MOVEMENT_LABELS[bestType] };
}

/**
 * Возвращает список ненулевых типов движения для tooltip
 *
 * @param movement - Объект движения персонажа
 * @returns Массив типов с ненулевыми значениями, отсортированных по приоритету
 */
export function getMovementList(
  movement: ActorMovement,
): Array<{ type: MovementType; value: number; label: string }> {
  return MOVEMENT_PRIORITY.filter((type) => {
    const value = movement[type];

    return typeof value === 'number' && value > 0;
  }).map((type) => ({
    type,
    value: movement[type],
    label: MOVEMENT_LABELS[type],
  }));
}

// ── Граница SQL↔TS: разбор legacy-полей актёра ────────────────
//
// В старом формате поля актёра лежали на его корне, а не в `system`, и
// приходят из БД / по сокету в неизвестной форме. Поэтому каждое читается как
// `unknown` и разбирается поштучно: испорченное поле заменяется значением по
// правилам, а не роняет лист и не утаскивает за собой соседние.

/**
 * Разбирает число с границы БД: старые записи хранят числа строками.
 *
 * @param value - сырое значение поля
 * @param fallback - значение по умолчанию
 * @returns число поля либо значение по умолчанию
 */
function parseLegacyNumber(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);

    return Number.isFinite(parsed) ? parsed : fallback;
  }

  return fallback;
}

/**
 * Разбирает булево поле с границы БД.
 *
 * @param value - сырое значение поля
 * @param fallback - значение по умолчанию
 * @returns значение поля либо значение по умолчанию
 */
function parseLegacyBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

/**
 * Разбирает список строк: нестроковые элементы отбрасываются поштучно.
 *
 * @param value - сырое значение поля
 * @returns список строк (пустой, если разбирать нечего)
 */
function parseStringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : [];
}

/**
 * Type-guard: значение — единица измерения расстояния.
 *
 * @param value - сырое значение поля
 * @returns `true`, если это известная единица измерения
 */
function isDistanceUnit(value: unknown): value is DistanceUnit {
  return value === 'ft' || value === 'm' || value === 'mi' || value === 'km';
}

/**
 * Type-guard: значение — способ расчёта КД.
 *
 * @param value - сырое значение поля
 * @returns `true`, если это известный способ расчёта
 */
function isArmorCalculation(value: unknown): value is ArmorCalculation {
  return (
    value === 'default'
    || value === 'natural'
    || value === 'flat'
    || value === 'custom'
  );
}

/**
 * Type-guard: запись списка заклинаний существа пригодна для раскладки по
 * блокам. Хватает строкового `id`: блоки ссылаются на заклинания именно по
 * нему, и запись без `id` не попала бы ни в одну группу и не получила бы
 * зарядов — в списке существа ей делать нечего.
 *
 * @param value - запись из списка заклинаний (мир или выгрузка сайта)
 * @returns `true`, если запись — заклинание со ссылочным `id`
 */
function isCreatureSpell(value: unknown): value is Spell {
  return isRecord(value) && typeof value.id === 'string';
}

/**
 * Разбирает передвижение актёра. Значения берутся по одному, поэтому неполная
 * legacy-запись (только `walk`) не теряет то, что в ней было.
 *
 * @param value - сырое значение поля `movement`
 * @returns передвижение актёра
 */
function parseLegacyMovement(value: unknown): ActorMovement {
  const source = isRecord(value) ? value : {};

  return {
    walk: parseLegacyNumber(source.walk, 30),
    swim: parseLegacyNumber(source.swim, 0),
    fly: parseLegacyNumber(source.fly, 0),
    climb: parseLegacyNumber(source.climb, 0),
    burrow: parseLegacyNumber(source.burrow, 0),
    hover: parseLegacyBoolean(source.hover, false),
    units: isDistanceUnit(source.units) ? source.units : 'ft',
  };
}

/**
 * Разбирает класс доспеха актёра.
 *
 * @param value - сырое значение поля `armorClass`
 * @returns класс доспеха
 */
function parseLegacyArmorClass(value: unknown): ActorArmorClass {
  const source = isRecord(value) ? value : {};

  return {
    value: parseLegacyNumber(source.value, 10),
    calculation: isArmorCalculation(source.calculation)
      ? source.calculation
      : 'default',
    formula: typeof source.formula === 'string' ? source.formula : '',
    flat: typeof source.flat === 'number' ? source.flat : null,
  };
}

/**
 * Разбирает владения навыками: чужой ключ навыка или неизвестная степень
 * владения отбрасываются поштучно.
 *
 * @param value - сырое значение поля `proficiencies.skills`
 * @returns владения навыками
 */
function parseSkillProficiencies(
  value: unknown,
): Partial<Record<SkillType, ProficiencyLevel>> {
  const skills: Partial<Record<SkillType, ProficiencyLevel>> = {};

  if (!isRecord(value)) {
    return skills;
  }

  for (const [skillKey, level] of Object.entries(value)) {
    if (isSkillType(skillKey) && isProficiencyLevel(level)) {
      skills[skillKey] = level;
    }
  }

  return skills;
}

/**
 * Языки персонажа из сырого поля `proficiencies`. Общий язык — стартовый по
 * правилам: у персонажа без списка языков он есть, а вот пустой список в
 * записи — уже осознанный выбор, и его не трогаем.
 *
 * @param proficiencies - сырое значение поля `proficiencies`
 * @returns названия языков как в записи (нестроковые элементы отброшены)
 */
export function parseActorLanguages(proficiencies: unknown): string[] {
  const source = isRecord(proficiencies) ? proficiencies : {};

  return 'languages' in source ? parseStringList(source.languages) : ['Общий'];
}

/**
 * Языки существа из сырого поля `system`: без списка — языков нет.
 *
 * @param creatureSystem - сырое значение поля `system` существа
 * @returns названия языков как в записи (нестроковые элементы отброшены)
 */
export function parseCreatureLanguages(creatureSystem: unknown): string[] {
  return isRecord(creatureSystem)
    ? parseStringList(creatureSystem.languages)
    : [];
}

/**
 * Разбирает владения актёра.
 *
 * @param value - сырое значение поля `proficiencies`
 * @returns владения актёра
 */
function parseLegacyProficiencies(value: unknown): DnDProficiencies {
  const source = isRecord(value) ? value : {};

  return {
    armor: parseStringList(source.armor),
    weapons: parseStringList(source.weapons),
    weaponMasteries: parseStringList(source.weaponMasteries),
    masteryProperties: parseStringList(source.masteryProperties),
    tools: parseStringList(source.tools),
    languages: parseActorLanguages(source),
    savingThrows: Array.isArray(source.savingThrows)
      ? source.savingThrows.filter(isAbilityType)
      : [],
    skills: parseSkillProficiencies(source.skills),
  };
}

/**
 * Разбирает хиты актёра. Запас хитов у актёра — три обязательных числа, но у
 * записи старого мира их может не быть вовсе.
 *
 * @param value - сырое значение поля `hitPoints`
 * @returns хиты актёра
 */
function parseLegacyHitPoints(value: unknown): DnDHitPoints {
  const source = isRecord(value) ? value : {};

  return {
    current: parseLegacyNumber(source.current, 10),
    max: parseLegacyNumber(source.max, 10),
    temp: parseLegacyNumber(source.temp, 0),
  };
}

/**
 * Разбирает кошелёк актёра.
 *
 * @param value - сырое значение поля `currency`
 * @returns монеты актёра
 */
function parseLegacyCurrency(value: unknown): DnDCurrency {
  const source = isRecord(value) ? value : {};

  return {
    cp: parseLegacyNumber(source.cp, 0),
    sp: parseLegacyNumber(source.sp, 0),
    ep: parseLegacyNumber(source.ep, 0),
    gp: parseLegacyNumber(source.gp, 0),
    pp: parseLegacyNumber(source.pp, 0),
  };
}

/**
 * Разбирает запись выборов вида «ключ → строка».
 *
 * @param value - сырое значение поля
 * @returns запись выборов (пустая, если разбирать нечего)
 */
function parseChoiceRecord(value: unknown): Record<string, string> {
  const choices: Record<string, string> = {};

  if (!isRecord(value)) {
    return choices;
  }

  for (const [choiceKey, choice] of Object.entries(value)) {
    if (typeof choice === 'string') {
      choices[choiceKey] = choice;
    }
  }

  return choices;
}

/**
 * Разбирает выборы даров вида по уровням: ключ уровня — целое число.
 *
 * @param value - сырое значение поля `grantChoices`
 * @returns выборы даров по уровням
 */
function parseGrantChoices(value: unknown): Record<number, string[]> {
  const grantChoices: Record<number, string[]> = {};

  if (!isRecord(value)) {
    return grantChoices;
  }

  for (const [levelKey, choices] of Object.entries(value)) {
    const level = Number(levelKey);

    if (Number.isInteger(level)) {
      grantChoices[level] = parseStringList(choices);
    }
  }

  return grantChoices;
}

/**
 * Разбирает запись о виде актёра. Без ключа вида запись бесполезна — такая
 * отбрасывается целиком, остальные поля дополняются значениями по правилам.
 *
 * @param value - сырое значение поля `species`
 * @returns запись о виде либо `null`
 */
function parseLegacySpecies(value: unknown): ActorSpeciesEntry | null {
  if (!isRecord(value) || typeof value.speciesKey !== 'string') {
    return null;
  }

  return {
    speciesKey: value.speciesKey,
    speciesName:
      typeof value.speciesName === 'string'
        ? value.speciesName
        : value.speciesKey,
    creatureType: isCreatureCategory(value.creatureType)
      ? value.creatureType
      : 'humanoid',
    size: normalizeCreatureSize(value.size),
    featureChoices: parseChoiceRecord(value.featureChoices),
    grantChoices: parseGrantChoices(value.grantChoices),
  };
}

/**
 * Характеристика листа без значения — та же десятка, что подставляет расчёт
 * статов: модификатор от неё нулевой.
 */
const FALLBACK_ABILITY_SCORE = 10;

/**
 * Чинит характеристики, записанные не числом.
 *
 * Шесть характеристик числами — признак, по которому ядро вообще опознаёт лист
 * как D&D-шный. Строка вместо числа («16») лист не портит на вид: он считается
 * и рисуется, — но опознание проваливается, и ядро получает нулевую скорость,
 * то есть токен молча перестаёт двигаться. Чинится это здесь, на входе:
 * числовая строка становится числом, а совсем нечитаемое значение — десяткой,
 * как у листа без характеристик.
 *
 * @param abilities - запись характеристик листа или существа
 */
function repairAbilityNumbers(abilities: Record<string, unknown>): void {
  for (const abilityKey of ABILITY_KEYS) {
    const value = abilities[abilityKey];

    if (typeof value === 'number' && Number.isFinite(value)) {
      continue;
    }

    abilities[abilityKey] = parseLegacyNumber(value, FALLBACK_ABILITY_SCORE);
  }
}

/**
 * Чинит хиты персонажа, записанные не числом: числовая строка становится
 * числом, нечитаемое значение — запасным. Запись с нечисловыми хитами система
 * отклоняет, и без починки при загрузке такой лист нельзя было бы сохранить.
 * МУТИРУЕТ запись.
 *
 * @param system - `system` персонажа
 */
export function repairHitPointNumbers(system: Record<string, unknown>): void {
  if (system.hitPoints === undefined) {
    return;
  }

  if (!isRecord(system.hitPoints)) {
    system.hitPoints = parseLegacyHitPoints(undefined);

    return;
  }

  const { hitPoints } = system;
  const defaults = parseLegacyHitPoints(hitPoints);
  const fallbackMax = parseLegacyNumber(hitPoints.max, defaults.current);

  if (hitPoints.max !== undefined) {
    hitPoints.max = fallbackMax;
  }

  if (hitPoints.current !== undefined) {
    hitPoints.current = parseLegacyNumber(hitPoints.current, fallbackMax);
  }

  if (hitPoints.temp !== undefined) {
    hitPoints.temp = defaults.temp;
  }
}

/**
 * Нормализует объект актёра: если данные хранятся на корне (legacy-формат),
 * переносит их в `system` (новый формат DnDActorSystem), и доводит запись до
 * формы, которую объявляет `DnDActor`.
 *
 * Принимает актёра в НЕЙТРАЛЬНОЙ форме ядра — иначе и быть не может: до этой
 * функции у записи старого мира нет ни `system.abilities`, ни корневых
 * коллекций, то есть D&D-формы у неё ещё нет. После вызова она есть, и её
 * подтверждает `isDndActor`.
 *
 * Вызывать при загрузке актёра из БД или получении по WebSocket.
 * Мутирует объект на месте — этого ждёт и ядро (контракт `VttSystem`).
 *
 * @param actor - объект актёра (может быть legacy или новый формат)
 */
export function normalizeActor(actor: BaseActor): void {
  // Legacy-поля лежат на корне актёра, а нейтральный тип их не знает: читаем
  // корень как свободную запись и разбираем каждое поле по отдельности.
  const raw: Record<string, unknown> = isRecord(actor) ? actor : {};

  // Дискриминатор типа сущности
  actor.entityType = 'actor';

  // Актёр, созданный до появления типов, — персонаж: другого листа у системы
  // не было. Тип пишем явно, чтобы ядро не подставляло его по умолчанию
  if (!actor.actorType) {
    actor.actorType = CHARACTER_ACTOR_TYPE;
  }

  if (!Array.isArray(actor.activeEffects)) {
    actor.activeEffects = [];
  }

  // Отношение фишки персонажа без настройки — «дружественный»: персонажи
  // друг другу союзники. Ядро фишку без отношения считает враждебной, и аура
  // «союзникам» накрывала бы чудовищ, а не отряд. Заданное отношение не
  // трогается
  if (!actor.token?.disposition) {
    actor.token = {
      ...actor.token,
      disposition: DEFAULT_ACTOR_TOKEN_DISPOSITION,
    };
  }

  const existingSystem = isRecord(actor.system) ? actor.system : undefined;

  if (existingSystem && isRecord(existingSystem.abilities)) {
    // Новый формат: `system` уже собран — правим только то, чего в нём может
    // не быть, и ничего больше не трогаем
    if (!existingSystem.currency) {
      existingSystem.currency = { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 };
    }

    existingSystem.size = normalizeCreatureSize(existingSystem.size);

    repairAbilityNumbers(existingSystem.abilities);
    repairHitPointNumbers(existingSystem);

    // Счётчикам — `id`: без него частичная запись шлёт их список целиком
    stampCounterIds(existingSystem);
  } else {
    const system: DnDActorSystem = {
      species: parseLegacySpecies(raw.species),
      background: null,
      classes: [],
      experience: parseLegacyNumber(raw.experience, 0),
      inspiration: parseLegacyBoolean(raw.inspiration, false),
      size: normalizeCreatureSize(raw.size),

      abilities: {
        strength: parseLegacyNumber(raw.strength, 10),
        dexterity: parseLegacyNumber(raw.dexterity, 10),
        constitution: parseLegacyNumber(raw.constitution, 10),
        intelligence: parseLegacyNumber(raw.intelligence, 10),
        wisdom: parseLegacyNumber(raw.wisdom, 10),
        charisma: parseLegacyNumber(raw.charisma, 10),
      },

      movement: parseLegacyMovement(raw.movement),

      armorClass: parseLegacyArmorClass(raw.armorClass),

      hitPoints: parseLegacyHitPoints(existingSystem?.hitPoints),

      initiativeBonus: parseLegacyNumber(raw.initiativeBonus, 0),
      initiativeAbility: isAbilityType(raw.initiativeAbility)
        ? raw.initiativeAbility
        : 'dexterity',

      proficiencies: parseLegacyProficiencies(raw.proficiencies),

      currency: parseLegacyCurrency(raw.currency),

      classCounters: [],
    };

    actor.system = system;
  }

  // Корневые коллекции D&D объявлены обязательными, но у записи старого мира
  // их нет. Заполняем пустыми — те же значения, что весь лист подставлял через
  // `?? []`, только теперь запись и по форме соответствует своему типу.
  if (!Array.isArray(raw.spells)) {
    raw.spells = [];
  }

  if (!Array.isArray(raw.equipment)) {
    raw.equipment = [];
  }

  assignContainerStorageIds(raw.equipment);

  if (!Array.isArray(raw.features)) {
    raw.features = [];
  }

  if (typeof raw.notes !== 'string') {
    raw.notes = '';
  }
}

/**
 * Приводит блок мифических действий к канону. Есть он у единиц существ, поэтому
 * пустым не заводится; негодный снимается, а у годного список действий есть
 * всегда — его читают без проверки.
 *
 * @param system - `system` существа (мутабельная запись)
 */
function normalizeCreatureMythic(system: Record<string, unknown>): void {
  const { mythic } = system;

  if (!isRecord(mythic)) {
    delete system.mythic;

    return;
  }

  if (!Array.isArray(mythic.actions)) {
    mythic.actions = [];
  }

  if (typeof mythic.description !== 'string') {
    delete mythic.description;
  }

  if (!isExtraExperienceValue(mythic.experience)) {
    delete mythic.experience;
  }
}

/**
 * Приводит записи боевого блока существа к канону.
 *
 * - Тип дальности: компендиум TTG Club может прислать «рукопашную или
 *   дальнобойную» и в написании перечисления сайта (`MELEE_OR_RANGE`).
 *   Незнакомое значение не трогается — см. `normalizeCreatureActionRangeType`.
 * - Перезарядка и «раз в N ходов»: по ним теперь закрывается кнопка, и
 *   заглавное `D5` или «раз в 0 ходов» молча сломали бы действие. Негодное
 *   значение убирается; заданы оба — остаётся перезарядка.
 *
 * @param system - `system` существа (мутабельная запись)
 */
function normalizeCreatureActionFields(system: Record<string, unknown>): void {
  const legendary = isRecord(system.legendary) ? system.legendary : {};
  const mythic = isRecord(system.mythic) ? system.mythic : {};
  const lair = isRecord(system.lair) ? system.lair : {};

  const lists = [
    system.traits,
    system.actions,
    system.bonusActions,
    system.reactions,
    legendary.actions,
    mythic.actions,
    lair.effects,
  ];

  for (const list of lists) {
    if (!Array.isArray(list)) {
      continue;
    }

    for (const action of list) {
      if (!isRecord(action)) {
        continue;
      }

      if (action.rangeType !== undefined) {
        action.rangeType = normalizeCreatureActionRangeType(action.rangeType);
      }

      normalizeCreatureActionLimitFields(action);
    }
  }
}

/**
 * Перезарядка и «раз в N ходов» записи статблока — к канону.
 *
 * @param action - запись статблока (мутабельная)
 */
function normalizeCreatureActionLimitFields(
  action: Record<string, unknown>,
): void {
  if (action.recharge !== undefined) {
    const recharge =
      typeof action.recharge === 'string'
        ? action.recharge.toLowerCase()
        : undefined;

    action.recharge = CREATURE_RECHARGE_KEYS.find((key) => key === recharge);
  }

  if (action.cooldownTurns !== undefined) {
    action.cooldownTurns = action.recharge
      ? undefined
      : normalizeCooldownTurns(action.cooldownTurns);
  }
}

/**
 * Нормализует объект существа: если данные отсутствуют или неполные,
 * заполняет значениями по умолчанию.
 *
 * Принимает существо в НЕЙТРАЛЬНОЙ форме ядра — как и {@link normalizeActor}:
 * до этой функции у записи старого мира `system` может не быть вовсе, то есть
 * D&D-формы у неё ещё нет. После вызова она есть, и её подтверждает
 * `isDndCreature`.
 *
 * Вызывать при загрузке существа из БД.
 * Мутирует объект на месте — этого ждёт и ядро (контракт `VttSystem`).
 *
 * @param creature - объект существа (может быть legacy или новый формат)
 */
export function normalizeCreature(creature: BaseCreature): void {
  // Корневые поля D&D нейтральный тип не знает: читаем корень свободной записью
  const raw: Record<string, unknown> = isRecord(creature) ? creature : {};

  // Дискриминатор типа сущности
  creature.entityType = 'creature';

  // Если system отсутствует — создаём дефолтный.
  // Граница SQL↔TS: по типу поле обязательное, но у legacy-существа его нет.
  if (!isRecord(creature.system)) {
    creature.system = {
      size: DEFAULT_CREATURE_SIZE,
      type: 'humanoid',
      subtype: '',
      alignment: 'unaligned',
      armorClass: { value: 10, calculation: 'flat', formula: '', flat: 10 },
      hitPoints: { average: 10, formula: '' },
      movement: {
        walk: 30,
        swim: 0,
        fly: 0,
        climb: 0,
        burrow: 0,
        hover: false,
        units: 'ft',
      },
      abilities: {
        strength: 10,
        dexterity: 10,
        constitution: 10,
        intelligence: 10,
        wisdom: 10,
        charisma: 10,
      },
      challengeRating: '0',
      proficiencyBonus: DEFAULT_PROFICIENCY_BONUS,
      savingThrows: [],
      skills: {},
      defenses: {
        vulnerabilities: [],
        resistances: [],
        immunities: [],
        conditionImmunities: [],
      },
      senses: '',
      languages: [],
      environments: [],
      customEnvironments: '',
      traits: [],
      actions: [],
      bonusActions: [],
      reactions: [],
      legendary: { count: 0, actions: [] },
    };
  }

  const system: Record<string, unknown> = isRecord(creature.system)
    ? creature.system
    : {};

  // Размер приходит из компендиумов и легаси-миров в произвольном виде
  // (`'Medium'`, пусто, не строка) — приводим к канону здесь, чтобы дальше
  // по системе он был валиден: на нём завязан масштаб токена на сцене.
  system.size = normalizeCreatureSize(system.size);

  // Из строки чувств берутся свои дальности существа (`baseSenses.ts`): у записи
  // старого мира её может не быть вовсе, и лист споткнулся бы о пустое место
  system.senses = typeof system.senses === 'string' ? system.senses : '';

  // Размеры на выбор («Средний или Маленький»): негодный список снимается,
  // иначе существо спрашивало бы о размере, из которого выбрать нельзя
  const sizeOptions = normalizeCreatureSizeOptions(system.sizeOptions);

  if (sizeOptions) {
    system.sizeOptions = sizeOptions;
  } else {
    delete system.sizeOptions;
  }

  // Заполняем отсутствующие поля
  if (!isRecord(system.defenses)) {
    system.defenses = {
      vulnerabilities: [],
      resistances: [],
      immunities: [],
      conditionImmunities: [],
    };
  }

  // Коэрсия legacy-формата (текстовые поля старых миров → пустые структуры)
  const defenses: Record<string, unknown> = isRecord(system.defenses)
    ? system.defenses
    : {};

  if (!Array.isArray(defenses.vulnerabilities)) {
    defenses.vulnerabilities = [];
  }

  if (!Array.isArray(defenses.resistances)) {
    defenses.resistances = [];
  }

  if (!Array.isArray(defenses.immunities)) {
    defenses.immunities = [];
  }

  if (!Array.isArray(defenses.conditionImmunities)) {
    defenses.conditionImmunities = [];
  }

  // Бонус мастерства обязателен по типу записи, но у существ старых миров и
  // части паков его нет: без подстановки от него считались бы NaN
  if (typeof system.proficiencyBonus !== 'number') {
    system.proficiencyBonus = DEFAULT_PROFICIENCY_BONUS;
  }

  // Характеристики строками приходят из паков и старых миров: существо с ними
  // считается и рисуется, но ядро не опознаёт его как D&D-шное и запрещает
  // токену двигаться
  if (isRecord(system.abilities)) {
    repairAbilityNumbers(system.abilities);
  }

  // Добавка к инициативе — сверх Ловкости; у части существ компендиума в ней
  // записан итог статблока, и Ловкость считалась дважды. Сверяется ОДИН раз
  // (флаг `initiativeBonusChecked`), после характеристик: по ним считается
  // модификатор. Итог статблока затем следует за характеристикой и добавкой
  normalizeCreatureInitiative(system);

  if (!Array.isArray(system.savingThrows)) {
    system.savingThrows = [];
  }

  if (!isRecord(system.skills)) {
    system.skills = {};
  }

  if (!Array.isArray(system.languages)) {
    system.languages = [];
  }

  if (!isRecord(system.legendary)) {
    system.legendary = { count: 0, actions: [] };
  }

  if (!Array.isArray(system.traits)) {
    system.traits = [];
  }

  if (!Array.isArray(system.actions)) {
    system.actions = [];
  }

  if (!Array.isArray(system.bonusActions)) {
    system.bonusActions = [];
  }

  if (!Array.isArray(system.reactions)) {
    system.reactions = [];
  }

  if (!Array.isArray(system.environments)) {
    system.environments = [];
  }

  if (typeof system.customEnvironments !== 'string') {
    system.customEnvironments = '';
  }

  normalizeCreatureMythic(system);
  normalizeCreatureActionFields(system);

  // Записям боевого блока — `id`: без него частичная запись шлёт их списки
  // целиком
  stampCreatureActionIds(system);

  // Нормализация movement: если отсутствует (legacy-существа) — дефолт 30 фт.
  if (!isRecord(system.movement)) {
    system.movement = {
      walk: 30,
      swim: 0,
      fly: 0,
      climb: 0,
      burrow: 0,
      hover: false,
      units: 'ft',
    };
  }

  // Удаляем legacy-поле speed (текстовый дубликат movement)
  delete system.speed;

  // Нормализация заклинаний существа: коэрсим в массив и приводим recovery
  // зарядов к каноническому union (алиас 'day' → 'longRest')
  if (!Array.isArray(raw.spells)) {
    raw.spells = [];
  }

  // Инвентарь существа: у записей старых миров и у существ компендиума поля
  // нет вовсе, а панель снаряжения и расчёты читают его как массив
  if (!Array.isArray(raw.equipment)) {
    raw.equipment = [];
  }

  assignContainerStorageIds(raw.equipment);

  // Разовая коэрсия способа расчёта КД. До появления инвентаря расчёт существа
  // это поле игнорировал и всегда брал число статблока, а окно КД записывало в
  // него «по умолчанию» просто открытием. Теперь «по умолчанию» означает
  // «считать от снаряжения», и такая запись увела бы монстра с его КД на
  // «10 + мод. Ловкости». Пустой мешок доказывает, что выбор был не осознанным:
  // при нём возвращаем «фиксированный». Существо с непустым инвентарём не
  // трогаем — там расчёт от снаряжения мог быть выбран намеренно.
  const armorClass = system.armorClass;

  if (
    isRecord(armorClass)
    && armorClass.calculation === 'default'
    && Array.isArray(raw.equipment)
    && raw.equipment.length === 0
  ) {
    armorClass.calculation = 'flat';
  }

  const spells: unknown[] = Array.isArray(raw.spells) ? raw.spells : [];

  for (const spell of spells) {
    if (isRecord(spell) && isRecord(spell.uses)) {
      spell.uses.recovery = normalizeSpellUsesRecovery(spell.uses.recovery);
    }
  }

  // Блоки заклинаний приезжают и из мира, и из выгрузки сайта, где написания
  // перечислений свои. Заклинания, ни в одну группу не попавшие, раскладываются
  // по ним здесь же: вне блока заклинание существа не живёт — блок задаёт, чем
  // оно колдует. Заряды после разбора задаёт режим группы, иначе запись с
  // группой «2 в день» открылась бы заклинаниями без зарядов
  if (spells.length > 0 || system.spellcastingBlocks !== undefined) {
    // Запись без `id` в раскладку не идёт: сослаться на неё блок не может, а
    // молчаливая подстановка такой записи заводила бы в группу ссылку в никуда
    const blockSpells = spells.filter(isCreatureSpell);

    const parsedBlocks = normalizeCreatureSpellcastingBlocks(
      system.spellcastingBlocks,
      blockSpells,
    );

    const synced = syncCreatureSpellcastingUses(
      blockSpells,
      ensureCreatureSpellsInBlocks(blockSpells, parsedBlocks),
    );

    system.spellcastingBlocks = synced.blocks;
    raw.spells = synced.spells;
  }

  // Нормализация token: дефолты для существ — имя скрыто. Вид ХП не
  // записывается: без своего выбора существо показывает ХП так, как задано
  // для мира (настройка ядра «Состояния здоровья»)
  if (!creature.token) {
    creature.token = {
      frameUrl: 'assets/token-frames/0.png',
      showName: false,
      disposition: 'hostile',
    };
  } else {
    if (creature.token.showName === undefined) {
      creature.token.showName = false;
    }

    if (!creature.token.disposition) {
      creature.token.disposition = 'hostile';
    }
  }
}

/**
 * Масштаб токена сущности с учётом её размера по правилам D&D.
 *
 * У существ из компендиума и персонажей, созданных до синхронизации размера,
 * масштаб не задан — выводим его из размера, иначе сохранение настроек токена
 * сбросило бы «Огромный» обратно в «Средний». Функция одна на все места
 * (начальные значения формы настроек и база сравнения «есть ли изменения»):
 * разойдись они — модалка открывалась бы уже «изменённой».
 *
 * Не путать с нейтральной `resolveTokenScale` хоста (`@/core/entityUtils`):
 * та разрешает масштаб размещённого на сцене токена и о размерах существ не
 * знает — её откат по умолчанию всегда `1`.
 *
 * @param entity - персонаж или существо сцены
 * @returns масштаб токена в клетках
 */
export function resolveCreatureTokenScale(entity: DnDSceneEntity): number {
  return (
    entity.token?.scale
    ?? CREATURE_SIZE_TO_TOKEN_SCALE[normalizeCreatureSize(entity.system.size)]
  );
}
