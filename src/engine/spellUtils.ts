/**
 * Утилиты боевой механики заклинаний D&D 5.5e.
 *
 * Содержит чистые функции для расчёта атаки заклинанием,
 * формул урона с учётом усиления и масштабирования заговоров.
 */

import type { ActiveEffect, ResolvedActorStats } from './activeEffectTypes.js';
import type { ConditionRef } from './conditionKeys.js';
import type { CreatureSpellcastingBlock } from './creatureSpellcasting.js';
import type {
  CreatureCategory,
  CreatureSpellcasting,
} from './creatureTypes.js';
import type { DnDCustomBonusContext } from './customBonuses.js';
import type {
  DnDActor,
  DnDCreature,
  DnDGameItem,
  DnDSceneEntity,
  Spell,
  SpellProjectiles,
  SpellRollSource,
} from './dndEntities.js';
import type { DamageTypeChoice, HealKind } from './formulaTokens.js';
import type { SpellSaveType } from './spellTypes.js';
import type {
  AbilityType,
  DamagePart,
  DamagePartTarget,
  DamageType,
  DnDAbilityScores,
} from './types.js';

import { isActorEntity, isCreatureEntity, isRecord } from '@vtt/shared';

import { isCarrierEffect } from './activeEffectTypes.js';
import {
  calculateAbilityModifier,
  getActorAbilityModifiers,
  getActorProficiencyBonus,
  getCreatureProficiencyBonus,
  getWeaponDamageParts,
} from './calculations.js';
import { getCustomBonusLevels } from './classTypes.js';
import { getConditionEntry } from './conditionTemplates.js';
import {
  CREATURE_TYPE_LABELS,
  isAbilityType,
  SPELL_SAVE_DC_BASE,
} from './consts.js';
import {
  parseTargetTypeToken,
  TARGET_TYPE_STRIP_REGEX,
} from './creatureTypeGate.js';
import { CHOICE_DAMAGE_TYPE, isDamageType } from './damageConstants.js';
import { getSpellDamageParts } from './damageParts.js';
import { entityHasDamageStatus } from './damageTargetGate.js';
import { formatDiceLetters } from './diceFormula.js';
import { substituteFormulaVariables } from './formulaParser.js';
import {
  applyStatusConditionals,
  DAMAGE_TYPE_TOKEN_GLOBAL_REGEX,
  damageTypeChoiceKey,
  detectFormulaDamageType,
  detectFormulaHealKind,
  hasDamageTypeToken,
  hasHealToken,
  hasStatusToken,
  readDamageTypeChoiceToken,
  readStatusToken,
  splitByTargetStatus,
  splitFormulaTerms,
  spreadKindTokens,
  stripDamageTypeTokens,
  stripHealTokens,
  stripStatusTokens,
  uniqueDamageTypeChoices,
} from './formulaTokens.js';
import { buildResolvedFormulaContext } from './resolvedFormulaContext.js';
import {
  getSpellAttackBreakdown,
  getSpellSaveDCBreakdown,
  parseSpellcastingSettings,
} from './spellcastingSettings.js';

// ── Разбор внешних данных ────────────────────────────────────

/**
 * Проверяет, что значение — заклинание.
 *
 * Проверка структурная и намеренно ленивая, как у схем предметов: сверяется
 * «конверт» заклинания (то, без чего оно не заклинание и без чего сломается
 * лист), а прочие поля идут как есть. Строже нельзя — заклинания приезжают из
 * компендиумов и миров разных лет, и полная сверка отвергала бы рабочие записи.
 *
 * Нужна там, где заклинание приходит извне: перетаскивание между окнами,
 * буфер обмена, полезная нагрузка сокета.
 *
 * @param value - произвольное значение (разобранный JSON, данные события)
 * @returns `true`, если значение — заклинание
 */
export function isSpell(value: unknown): value is Spell {
  if (!isRecord(value)) {
    return false;
  }

  return (
    typeof value.id === 'string'
    && typeof value.name === 'string'
    && typeof value.level === 'number'
  );
}

// ── Расчёт атаки ─────────────────────────────────────────────

/**
 * Разыгрывается ли настоящее заклинание, а не удар оружием, действие существа
 * или предмет псевдо-заклинанием. Спасбросок от него — «против заклинания».
 *
 * @param spell - заклинание или псевдо-заклинание броска
 * @returns `true` для настоящего заклинания
 */
export function isSpellRoll(spell: Spell): boolean {
  return spell.rollSource === undefined;
}

/**
 * Источники бросков, которые сами по себе не магия: удар оружием (приём,
 * спасбросок оружия) и действие существа (дыхание, укус). «Магическое
 * сопротивление» против них не помогает (PHB 2024: «заклинания и другие
 * магические эффекты»).
 */
const MUNDANE_ROLL_SOURCES: ReadonlySet<SpellRollSource> = new Set([
  'weapon',
  'creatureAction',
]);

/**
 * Навязан ли спасбросок броска магией: заклинание, магический предмет,
 * применённое умение.
 *
 * @param spell - заклинание или псевдо-заклинание броска
 * @returns `true` для магического броска
 */
export function isMagicRoll(spell: Spell): boolean {
  return (
    spell.rollSource === undefined
    || !MUNDANE_ROLL_SOURCES.has(spell.rollSource)
  );
}

/**
 * Тип спасброска — характеристика, а не `none`. Сужает значение до
 * `AbilityType` без приведения типов.
 *
 * @param saveType - тип спасброска заклинания, оружия или действия
 * @returns `true`, если спасбросок есть
 */
export function isSaveAbility(
  saveType: SpellSaveType | undefined,
): saveType is AbilityType {
  return saveType !== undefined && saveType !== 'none';
}

/** Поля псевдо-заклинания, которые задаёт источник броска */
export type PseudoSpellFields = Pick<Spell, 'id' | 'name'>
  & Required<Pick<Spell, 'rollSource'>>
  & Partial<Spell>;

/**
 * Псевдо-заклинание броска не-заклинания: удар оружием, действие существа,
 * применение предмета или эффекта идут тем же путём, что и заклинание.
 * Общие поля — здесь, источник задаёт своё.
 *
 * @param fields - поля источника
 * @returns псевдо-заклинание
 */
export function buildPseudoSpell(fields: PseudoSpellFields): Spell {
  return {
    level: 0,
    school: 'evocation',
    castingTimeValue: 1,
    castingTimeUnit: 'action',
    components: { verbal: false, somatic: false, material: false },
    range: 0,
    rangeUnit: 'ft',
    durationValue: 0,
    durationUnit: 'instantaneous',
    concentration: false,
    ritual: false,
    targetType: 'creature',
    deliveryType: 'touch',
    saveType: 'none',
    description: '',
    ...fields,
  };
}

/**
 * Определяет характеристику заклинания для актора.
 *
 * Приоритет:
 * 1. `spell.attackAbility` (переопределение на самом заклинании)
 * 2. `spell.spellcastingAbility` (характеристика записи справочника)
 * 3. `actor.system.spellcastingAbility` (глобальное переопределение)
 * 4. `ActorClassEntry.spellcastingAbility` (из класса)
 * 5. Fallback: 'intelligence'
 *
 * Запись справочника идёт после переопределения на листе и перед классом:
 * заклинание, считающееся не от класса, называет свою характеристику само
 * (так приезжают заклинания черт и хоумбрю из компендиума), но передумать за
 * игрока, если он задал характеристику руками, оно не должно.
 *
 * @param actor - лист-владелец: актёр или существо
 * @param spell - заклинание
 * @returns характеристика заклинания
 */
export function resolveSpellcastingAbility(
  actor: DnDSceneEntity,
  spell: Spell,
): AbilityType {
  if (spell.attackAbility) {
    return spell.attackAbility;
  }

  if (spell.spellcastingAbility) {
    return spell.spellcastingAbility;
  }

  return resolveActorSpellcastingAbility(actor);
}

/**
 * Заклинательная характеристика листа: ручная настройка, иначе первый класс, у
 * которого она заполнена.
 *
 * Отдельной функцией, потому что её спрашивают с разными ожиданиями: расчёт Сл в
 * конвейере эффектов пропускает лист без заклинательства ({@code null}), а
 * заклинанию нужна характеристика всегда — см. {@link resolveActorSpellcastingAbility}.
 *
 * @param actor - актор или существо
 * @returns характеристика заклинаний листа либо {@code null}, если её нет
 */
export function findSpellcastingAbility(
  actor: DnDActor | DnDCreature,
): AbilityType | null {
  const manualSpellcastingAbility = actor.system?.spellcastingAbility;

  if (isAbilityType(manualSpellcastingAbility)) {
    return manualSpellcastingAbility;
  }

  if (isActorEntity(actor)) {
    const casterClass = actor.system.classes?.find(
      (entry) => entry.spellcastingAbility != null,
    );

    if (casterClass?.spellcastingAbility) {
      return casterClass.spellcastingAbility;
    }
  }

  return null;
}

/**
 * Заклинательная характеристика САМОГО ЛИСТА — без учёта переопределения на
 * заклинании.
 *
 * Нужна, чтобы заклинание со своей характеристикой могло сравнить себя с листом:
 * разница модификаторов и есть поправка к его Сл. Лист без заклинательства
 * считается по Интеллекту — так же, как это делает расчёт атаки.
 *
 * @param actor - лист-владелец: актёр или существо
 * @returns характеристика заклинаний листа
 */
export function resolveActorSpellcastingAbility(
  actor: DnDSceneEntity,
): AbilityType {
  return findSpellcastingAbility(actor) ?? 'intelligence';
}

/**
 * Включённые эффекты записи для окна броска. Пусто и «нет вовсе» здесь значат
 * разное: по наличию списка решают, звать ли оркестратор на попадании без
 * частей урона, поэтому выключенные не просто отсеиваются — список из них
 * целиком превращается в `undefined`.
 *
 * @param effects - эффекты записи (заклинания, действия, предмета)
 * @returns включённые эффекты либо `undefined`, если их нет
 */
export function listEnabledEffects(
  effects: readonly ActiveEffect[] | undefined,
): ActiveEffect[] | undefined {
  const enabled = (effects ?? []).filter((effect) => !effect.disabled);

  return enabled.length > 0 ? enabled : undefined;
}

/**
 * Эффекты заклинания, которые ложатся на самого заклинателя: включённые, без
 * адресата или с `effectTarget: 'self'`. Эффекты «на цели» и «в зону» сюда не
 * попадают — у них свои пути наложения.
 *
 * @param spell - заклинание
 * @returns эффекты на заклинателя (может быть пусто)
 */
export function getCasterSpellEffects(
  spell: Pick<Spell, 'activeEffects'>,
): ActiveEffect[] {
  return (spell.activeEffects ?? []).filter(
    (effect) => !effect.disabled && isCarrierEffect(effect),
  );
}

/**
 * Эффекты заклинания, предназначенные ЦЕЛИ (`effectTarget: 'target'`). Когда
 * их накладывать (попадание, провал спасброска), решает вызывающий.
 *
 * @param spell - заклинание
 * @returns эффекты на цель (может быть пусто)
 */
export function getTargetSpellEffects(
  spell: Pick<Spell, 'activeEffects'>,
): ActiveEffect[] {
  return (spell.activeEffects ?? []).filter(
    (effect) => !effect.disabled && effect.effectTarget === 'target',
  );
}

/**
 * Эффекты заклинания, которые уходят в зону на месте шаблона
 * (`effectTarget: 'zone'`).
 *
 * @param spell - заклинание
 * @returns эффекты зоны (может быть пусто)
 */
export function getZoneSpellEffects(
  spell: Pick<Spell, 'activeEffects'>,
): ActiveEffect[] {
  return (spell.activeEffects ?? []).filter(
    (effect) => !effect.disabled && effect.effectTarget === 'zone',
  );
}

/** Поля заклинания, от которых зависит его Сл */
export type SpellSaveDCSource = Pick<
  Spell,
  'saveDC' | 'attackAbility' | 'spellcastingAbility'
>;

/**
 * Своя Сл заклинания, не зависящая от заклинателя (жезл, свиток, предмет).
 *
 * @param spell - заклинание
 * @returns Сл либо `undefined`, если её нет и Сл считается от заклинателя
 */
export function readSpellOwnSaveDC(
  spell: Pick<Spell, 'saveDC'>,
): number | undefined {
  const { saveDC } = spell;

  return typeof saveDC === 'number' && Number.isFinite(saveDC) && saveDC >= 1
    ? Math.round(saveDC)
    : undefined;
}

/** Сл заклинаний существа, у которого не задано заклинательство */
export const DEFAULT_CREATURE_SPELL_SAVE_DC = 10;

/**
 * Сл спасброска заклинания существа. Своя Сл заклинания (жезл, свиток) главнее
 * Сл блока заклинаний; у существа без заклинательства — Сл по умолчанию.
 *
 * @param spell - заклинание
 * @param blockSaveDC - Сл блока заклинаний существа
 * @returns сложность спасброска
 */
export function resolveCreatureSpellSaveDC(
  spell: Pick<Spell, 'saveDC'>,
  blockSaveDC: number | undefined,
): number {
  return (
    readSpellOwnSaveDC(spell) ?? blockSaveDC ?? DEFAULT_CREATURE_SPELL_SAVE_DC
  );
}

/**
 * Сл спасброска от КОНКРЕТНОГО заклинания.
 *
 * Своя Сл заклинания ({@link readSpellOwnSaveDC}) главнее всего: её задаёт
 * предмет, а не персонаж. Иначе Сл берётся у листа. Но у заклинания может
 * стоять своя характеристика («Посвящённый в магию» творит по той, что выбрал
 * игрок, а не по характеристике класса) — тогда Сл пересчитывается от неё тем же
 * расчётом, что у листа: `8 + бонус мастерства + модификатор` с настройкой
 * листа. Прибавки активных эффектов переносятся как есть.
 *
 * Своё число в настройке листа («Настроить заклинательство») — это число: от
 * характеристики заклинания оно не меняется. У листа без заклинательной
 * характеристики и без настройки Сл заклинания со своей характеристикой всё
 * равно считается — прежде она выходила разницей модификаторов (Сл 2).
 *
 * @param actor - актор-владелец
 * @param spell - заклинание
 * @param resolvedStats - итоговые статы листа
 * @returns Сл спасброска для этого заклинания
 */
export function resolveSpellSaveDC(
  actor: DnDActor,
  spell: SpellSaveDCSource,
  resolvedStats: ResolvedActorStats,
): number {
  const ownSaveDC = readSpellOwnSaveDC(spell);

  if (ownSaveDC !== undefined) {
    return ownSaveDC;
  }

  const spellAbility = spell.attackAbility ?? spell.spellcastingAbility;
  const sheetAbility = findSpellcastingAbility(actor);

  if (spellAbility === undefined || spellAbility === sheetAbility) {
    return resolvedStats.spellSaveDC;
  }

  const settings = parseSpellcastingSettings(
    actor.system.spellcastingSettings,
  )?.saveDC;

  const context = resolvedStats.abilityBonusContext;

  const sheetValue =
    getSpellSaveDCBreakdown({ ability: sheetAbility, settings, context })?.value
    ?? 0;

  // Всё, что эффекты прибавили к Сл листа, достаётся и заклинанию
  const effectsDelta = resolvedStats.spellSaveDC - sheetValue;

  const spellValue =
    getSpellSaveDCBreakdown({ ability: spellAbility, settings, context })?.value
    ?? 0;

  return spellValue + effectsDelta;
}

/**
 * Рассчитывает модификатор атаки заклинанием.
 *
 * Формула: мод. характеристики + бонус мастерства + настройка листа +
 * attack.spell + доп. бонус заклинания
 *
 * @param actor - актор-владелец
 * @param spell - заклинание
 * @param resolvedStats - итоговые статы из пайплайна
 * @returns модификатор атаки заклинанием
 */
export function calculateSpellAttackModifier(
  actor: DnDActor,
  spell: Spell,
  resolvedStats?: ResolvedActorStats,
): number {
  const ability = resolveSpellcastingAbility(actor, spell);

  // Мод характеристики и бонус мастерства берём из ИТОГОВЫХ статов (с учётом
  // Active Effects, в т.ч. бонусов к самому стату), иначе — из базовых значений.
  const context: DnDCustomBonusContext = resolvedStats
    ? {
        abilityMods: resolvedStats.abilityMods,
        proficiencyBonus: resolvedStats.proficiencyBonus,
        ...getCustomBonusLevels(actor),
      }
    : {
        abilityMods: getActorAbilityModifiers(actor),
        proficiencyBonus: getActorProficiencyBonus(actor),
        ...getCustomBonusLevels(actor),
      };

  // Характеристика здесь всегда есть (без своей берётся классовая), поэтому
  // разбор числом отдаётся всегда — подстраховка нужна только типу
  let modifier =
    getSpellAttackBreakdown({
      ability,
      settings: parseSpellcastingSettings(actor.system?.spellcastingSettings)
        ?.attack,
      context,
    })?.value ?? 0;

  // Доп. бонус на заклинании
  if (spell.attackBonus) {
    modifier += spell.attackBonus;
  }

  // Бонусы от Active Effects (attack.spell)
  if (resolvedStats) {
    modifier += resolvedStats.attackBonuses.spell;
  }

  return modifier;
}

/**
 * Тип броска атаки заклинанием, если каст сопровождается броском попадания.
 *
 * Единая точка решения «атака или нет» для всех путей каста (карточка актёра,
 * хотбар-макрос): рукопашная/дальнобойная доставка без авто-попадания.
 * Кто накладывает, здесь не учитывается — это {@link getCasterSpellAttackType}.
 * Лечащие заклинания (Молитва исцеления и др. с deliveryType ranged) броска
 * попадания не делают — без этой отсечки снарядный путь запускал бы серию
 * атак по союзникам (одиночный путь спасала проверка isHealing в модалке).
 * Наличие выбранной цели здесь не учитывается — это контекст броска,
 * его проверяет DiceRollModal в момент показа/броска.
 *
 * @param spell - заклинание
 * @returns 'melee'/'ranged' для заклинаний-атак, иначе undefined
 */
export function getSpellAttackType(
  spell: Spell,
): 'melee' | 'ranged' | undefined {
  if (spell.autoHit || spellIsHealing(spell)) {
    return undefined;
  }

  // Заклинание со спасброском и БЕЗ урона — не атака: бросок попадания не
  // делается, исход решает спасбросок цели (Удержание личности, Слепота и т.п.).
  // Атаку с уроном и спасброском-райдером (редкий случай) не трогаем — там
  // бросок попадания нужен, поэтому проверяем отсутствие урона.
  if (spell.saveType && spell.saveType !== 'none' && !spellHasDamage(spell)) {
    return undefined;
  }

  if (spell.deliveryType === 'melee' || spell.deliveryType === 'ranged') {
    return spell.deliveryType;
  }

  return undefined;
}

/**
 * Тип броска атаки заклинанием с учётом того, кто его накладывает: существо не
 * атакует заклинанием со спасброском или областью, даже если само заклинание
 * считается атакой.
 *
 * @param spell - заклинание
 * @param caster - кто накладывает; неизвестен — решает само заклинание
 * @returns 'melee'/'ranged' для атаки, иначе undefined
 */
export function getCasterSpellAttackType(
  spell: Spell,
  caster: DnDSceneEntity | undefined,
): 'melee' | 'ranged' | undefined {
  const usesSaveOrArea =
    (!!spell.saveType && spell.saveType !== 'none') || !!spell.areaOfEffect;

  return caster && isCreatureEntity(caster) && usesSaveOrArea
    ? undefined
    : getSpellAttackType(spell);
}

// ── Снаряды (projectiles) ────────────────────────────────────

/** Контекст расчёта числа снарядов на касте. */
export interface ProjectileCountContext {
  /** Круг ячейки, выбранный на касте (для уровневых заклинаний) */
  slotLevel?: number;
  /** Уровень персонажа-заклинателя (для заговоров) */
  casterLevel?: number;
}

/**
 * Возвращает снарядный режим заклинания.
 *
 * Источник истины — ТОЛЬКО явный блок `spell.projectiles`; `targetCount` —
 * число разных целей эффекта и снарядный режим не включает.
 *
 * @param spell - заклинание
 * @returns снарядный режим или undefined (обычное заклинание)
 */
export function getSpellProjectiles(
  spell: Spell,
): SpellProjectiles | undefined {
  return spell.projectiles;
}

/**
 * Считает число снарядов заклинания для контекста каста.
 *
 * Заговоры масштабируются порогами уровня персонажа (`countByCharacterLevel`:
 * берётся наибольший порог `level ≤` уровня; ниже первого порога — базовое
 * `count`). Уровневые заклинания — линейно: `+perSlotLevel` снарядов за
 * каждый круг ячейки выше базового.
 *
 * @param spell - заклинание
 * @param context - круг ячейки и/или уровень персонажа
 * @returns число снарядов (0 — заклинание не снарядное)
 */
export function getSpellProjectileCount(
  spell: Spell,
  context: ProjectileCountContext = {},
): number {
  const projectiles = getSpellProjectiles(spell);

  if (!projectiles) {
    return 0;
  }

  if (spell.level === 0) {
    const tiers = [...(projectiles.countByCharacterLevel ?? [])].sort(
      (tierA, tierB) => tierA.level - tierB.level,
    );

    let count = projectiles.count;

    for (const tier of tiers) {
      if ((context.casterLevel ?? 1) >= tier.level) {
        count = tier.count;
      }
    }

    return count;
  }

  let count = projectiles.count;

  if (
    projectiles.perSlotLevel
    && context.slotLevel !== undefined
    && context.slotLevel > spell.level
  ) {
    count += (context.slotLevel - spell.level) * projectiles.perSlotLevel;
  }

  return count;
}

/**
 * Уровень заклинателя-существа для числа снарядов заговора: уровня персонажа
 * у существа нет, и заговор идёт базовым числом снарядов.
 */
export const CREATURE_PROJECTILE_CASTER_LEVEL = 1;

/**
 * Сколько снарядов у каста — одно правило для персонажа и существа: каст идёт
 * снарядами, только когда их больше одного и у заклинания нет области. Один
 * снаряд — обычная атака или урон одной цели.
 *
 * @param spell - заклинание
 * @param context - круг ячейки и/или уровень заклинателя
 * @returns число снарядов; `0` — каст идёт без снарядов
 */
export function getCastProjectileCount(
  spell: Spell,
  context: ProjectileCountContext,
): number {
  if (spell.areaOfEffect) {
    return 0;
  }

  const count = getSpellProjectileCount(spell, context);

  return count > 1 ? count : 0;
}

/**
 * Число снарядов каста существа. Ячеек у существа нет: круг — из группы
 * статблока, а без него — круг самого заклинания; уровня персонажа тоже нет.
 *
 * @param spell - заклинание существа
 * @param castLevel - круг наложения из группы статблока
 * @returns число снарядов; `0` — каст идёт без снарядов
 */
export function getCreatureSpellProjectileCount(
  spell: Spell,
  castLevel: number | undefined,
): number {
  return getCastProjectileCount(spell, {
    slotLevel: castLevel ?? spell.level,
    casterLevel: CREATURE_PROJECTILE_CASTER_LEVEL,
  });
}

/**
 * Считает предел разных целей эффекта с учётом выбранной ячейки.
 *
 * @param spell - заклинание
 * @param slotLevel - круг ячейки каста
 * @returns наибольшее число разных целей эффекта
 */
export function getSpellEffectTargetCount(
  spell: Spell,
  slotLevel: number,
): number {
  return (
    (spell.targetCount ?? 1)
    + Math.max(0, slotLevel - spell.level)
      * (spell.scaling?.additionalTargets ?? 0)
  );
}

// ── Формулы урона ────────────────────────────────────────────

/** Регулярное выражение для поиска кубиков в формуле */
const DICE_FORMULA_REGEX = /^(\d+)(к|d)(\d+)/i;

// ── Условные слагаемые по состоянию цели (@target.full/@target.notFull) ──

/** Регэксп условного токена цели для удаления из слагаемого. */
const TARGET_CONDITION_STRIP_REGEX = /\s*@target\.(?:full|notFull)\b\s*/gi;

/** Регэксп определения ветки условного токена цели в слагаемом. */
const TARGET_CONDITION_DETECT_REGEX = /@target\.(full|notFull)\b/i;

/** Регэксп «в строке есть токен типа цели» (без захвата самого типа). */
const TARGET_TYPE_DETECT_ANY_REGEX = /@target\.type\.[a-z]+\b/i;

/**
 * Снимает условные токены цели `@target.full`/`@target.notFull` из формулы
 * (для отображения, когда состояние цели неизвестно). Кубиковая нотация не
 * затрагивается.
 *
 * Пример: `"1к8@target.full + 1к12@target.notFull"` → `"1к8 + 1к12"`.
 *
 * @param formula - формула с возможными токенами @target
 * @returns формула без токенов @target
 */
export function stripTargetTokens(formula: string): string {
  if (!formula || !/@(?:target|self)\./i.test(formula)) {
    return formula ?? '';
  }

  // Состояния (`@target.status.prone`, `@self.status.bloodied`) — такие же
  // условия на слагаемое: доживи они до подстановки, формула упала бы
  return stripStatusTokens(formula)
    .replace(TARGET_CONDITION_STRIP_REGEX, '')
    .replace(TARGET_TYPE_STRIP_REGEX, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

// ── Условные слагаемые по типу цели (@target.type.<тип>) ──

/**
 * Ветка формулы, применяемая только к целям одного типа существа.
 *
 * В отличие от веток по хитам, эти ветки НЕ взаимоисключающие: безусловное
 * слагаемое достаётся любой цели, а типовое ложится сверху только «своим». Из
 * этого следует правило слот-скейлинга — усиление круга получает ровно одна
 * ветка, иначе оно удвоится.
 */
export interface TargetTypeBranch {
  /** Тип цели, к которой применяется ветка; пусто — ко всем */
  typeGate?: CreatureCategory;
  /** Формула ветки с уже снятыми типовыми токенами */
  formula: string;
}

/**
 * Применяет токены типа цели к формуле как ГЕЙТ НА СЛАГАЕМОЕ — цель известна.
 *
 * Слагаемое с `@target.type.undead` остаётся только у цели-нежити, иначе
 * удаляется целиком (той же логикой, что и `@target.full`: зануление оставило бы
 * «осиротевший» типизированный урон). Слагаемое с неизвестным типом в токене
 * тоже удаляется: автор явно ограничил его целями, которых не бывает.
 *
 * @param formula - формула с возможными токенами `@target.type.*`
 * @param targetType - тип цели; `undefined` — тип неизвестен, типовые слагаемые
 *   не применяются
 * @returns формула с оставленными слагаемыми (токены сняты)
 */
export function applyTargetTypeConditionals(
  formula: string,
  targetType: CreatureCategory | undefined,
): string {
  if (!formula || !TARGET_TYPE_DETECT_ANY_REGEX.test(formula)) {
    return formula ?? '';
  }

  const kept: string[] = [];

  for (const rawTerm of splitFormulaTerms(formula)) {
    if (!TARGET_TYPE_DETECT_ANY_REGEX.test(rawTerm)) {
      const term = rawTerm.trim();

      if (term.length > 0) {
        kept.push(term);
      }

      continue;
    }

    const termType = parseTargetTypeToken(rawTerm);

    if (!termType || termType !== targetType) {
      continue;
    }

    const cleaned = rawTerm.replace(TARGET_TYPE_STRIP_REGEX, '').trim();

    if (cleaned.length > 0) {
      kept.push(cleaned);
    }
  }

  return kept.join(' + ').trim();
}

/**
 * Раскладывает формулу по веткам типа цели — цель НЕизвестна (AoE, цель не
 * выбрана).
 *
 * Веток ровно столько, сколько типов реально вписано в формулу, плюс одна
 * безусловная — перебирать все четырнадцать типов незачем. Порядок: безусловная
 * ветка первой (она и получает слот-скейлинг), дальше типовые.
 *
 * @param formula - формула с возможными токенами `@target.type.*`
 * @returns ветки с непустыми формулами
 */
export function splitByTargetTypeGate(formula: string): TargetTypeBranch[] {
  if (!formula || !TARGET_TYPE_DETECT_ANY_REGEX.test(formula)) {
    return [{ formula: formula ?? '' }];
  }

  const unconditional: string[] = [];
  const byType = new Map<CreatureCategory, string[]>();

  for (const rawTerm of splitFormulaTerms(formula)) {
    if (!TARGET_TYPE_DETECT_ANY_REGEX.test(rawTerm)) {
      const term = rawTerm.trim();

      if (term.length > 0) {
        unconditional.push(term);
      }

      continue;
    }

    const termType = parseTargetTypeToken(rawTerm);

    // Неизвестный тип в токене — слагаемое отбрасывается: цели такого типа не
    // существует, и без отбрасывания оно досталось бы всем
    if (!termType) {
      continue;
    }

    const cleaned = rawTerm.replace(TARGET_TYPE_STRIP_REGEX, '').trim();

    if (cleaned.length === 0) {
      continue;
    }

    const terms = byType.get(termType) ?? [];

    terms.push(cleaned);
    byType.set(termType, terms);
  }

  const branches: TargetTypeBranch[] = [];

  if (unconditional.length > 0) {
    branches.push({ formula: unconditional.join(' + ') });
  }

  for (const [typeGate, terms] of byType) {
    branches.push({ typeGate, formula: terms.join(' + ') });
  }

  return branches;
}

/**
 * Применяет условные токены цели к формуле как ГЕЙТ НА СЛАГАЕМОЕ.
 *
 * Слагаемое (между `+`), содержащее `@target.full`, остаётся только если у цели
 * полный запас хитов; `@target.notFull` — только если цель ранена. Неактивное
 * слагаемое удаляется ЦЕЛИКОМ (а не зануляется) — это важно: хвостовые слагаемые
 * без типа (напр. `@mod.spell`) затем прилипают к типу активной ветки в
 * {@link splitFormulaByDamageType}, а не плодят «осиротевший» типизированный урон.
 *
 * Звёздочка не используется: голый токен гасит своё слагаемое.
 *
 * Пример (isFull=true):
 * `"1к8@dmg.psychic@target.full + 1к12@dmg.lightning@target.notFull + @mod.spell"`
 * → `"1к8@dmg.psychic + @mod.spell"`.
 *
 * @param formula - формула с условными токенами @target
 * @param isFull - у цели полный запас хитов
 * @returns формула с оставленными активными слагаемыми (токены сняты)
 */
export function applyTargetConditionals(
  formula: string,
  isFull: boolean,
): string {
  if (!formula || !/@target\./i.test(formula)) {
    return formula ?? '';
  }

  const kept: string[] = [];

  for (const rawTerm of splitFormulaTerms(formula)) {
    const match = rawTerm.match(TARGET_CONDITION_DETECT_REGEX);

    if (!match) {
      const term = rawTerm.trim();

      if (term.length > 0) {
        kept.push(term);
      }

      continue;
    }

    const wantsFull = match[1].toLowerCase() === 'full';
    const include = wantsFull ? isFull : !isFull;

    if (!include) {
      continue;
    }

    const cleaned = rawTerm.replace(TARGET_CONDITION_STRIP_REGEX, '').trim();

    if (cleaned.length > 0) {
      kept.push(cleaned);
    }
  }

  return kept.join(' + ').trim();
}

/** Чья сторона в пометке слагаемого по состоянию */
const STATUS_SIDE_LABELS: Record<'self' | 'target', string> = {
  self: 'атакующий',
  target: 'цель',
};

/**
 * Название состояния для показа: из справочника (канон и состояния мира);
 * незнакомый ключ — как есть, чтобы опечатка была видна.
 *
 * @param status - ключ состояния
 * @returns название на русском
 */
export function readDamageStatusName(status: string): string {
  return getConditionEntry(status)?.nameRu ?? status;
}

/**
 * Формирует ОТОБРАЖЕНИЕ формулы с условными ветками `@target` в виде
 * «ветка_полного ИЛИ ветка_раненого + общие_слагаемые».
 *
 * Взаимоисключающие слагаемые (`@target.full` / `@target.notFull`) показываются
 * через «или», а безусловные слагаемые (напр. `@mod.spell`) выносятся один раз
 * после них. Если условных токенов нет — возвращает обычное отображение.
 *
 * Только для UI: строка содержит «или» и НЕ предназначена для роллера (каст
 * использует {@link applyTargetConditionals}). Резолв @-переменных и нотации
 * (@mod → число, d→к) выполняет переданный `resolveTerm` на стороне вызова.
 *
 * Пример (resolveTerm = strip):
 * `"1к8@dmg.psychic@target.full + 1к12@dmg.lightning@target.notFull + @mod.spell"`
 * → `"1к8 или 1к12 + @mod.spell"`.
 *
 * Условие на числе в конце блока относится ко всему блоку, как и при броске:
 * `1к6+1@dmg.cold@target.status.prone` → «1к6 + 1 (цель: Лежащий ничком)».
 *
 * @param formula - формула части (возможно с токенами @target)
 * @param resolveTerm - резолвер набора слагаемых в отображаемую строку
 * @param hasOwnType - у части свой тип (ведущие слагаемые берут его, см.
 *   `spreadKindTokens`)
 * @returns строка для отображения
 */
export function formatConditionalDamageDisplay(
  formula: string,
  resolveTerm: (subFormula: string) => string,
  hasOwnType = false,
): string {
  const { base, conditional } = splitConditionalDamageDisplay(
    formula,
    resolveTerm,
    hasOwnType,
  );

  return [base, ...conditional].filter((piece) => piece.length > 0).join(' + ');
}

/** Показ формулы, разложенный на постоянное и на добавки по условию */
export interface ConditionalDamageDisplay {
  /**
   * То, что бросается всегда: ветки `@target.full` через «или» и общие
   * слагаемые. Пусто — вся формула под условием
   */
  base: string;
  /**
   * Добавки по условию, каждая со своей пометкой: «1к8 (атакующий:
   * Окровавленный)», «2к6 (цель: Исчадие)»
   */
  conditional: string[];
}

/** Условие слагаемого для показа: ключ группы и пометка «чьё и какое» */
interface TermDisplayCondition {
  /** Слагаемые с одним ключом идут под одной пометкой */
  key: string;
  /** Пометка: «цель: Лежащий ничком», «цель: Исчадие» */
  label: string;
}

/**
 * Условие, под которым слагаемое достаётся не всем: состояние стороны
 * (`@target.status.*`, `@self.status.*`) либо тип цели (`@target.type.*`).
 * Ветки `@target.full`/`@target.notFull` сюда не входят: из них одна бросается
 * всегда, это не добавка, а «или».
 *
 * @param term - слагаемое формулы
 * @returns условие либо `null`, если слагаемое безусловное
 */
function readTermDisplayCondition(term: string): TermDisplayCondition | null {
  const status = readStatusToken(term);

  if (status) {
    return {
      key: `status:${status.side}:${status.status}`,
      label: `${STATUS_SIDE_LABELS[status.side]}: ${readDamageStatusName(status.status)}`,
    };
  }

  const targetType = parseTargetTypeToken(term);

  return targetType
    ? {
        key: `type:${targetType}`,
        label: `${STATUS_SIDE_LABELS.target}: ${CREATURE_TYPE_LABELS[targetType]}`,
      }
    : null;
}

/**
 * Раскладывает показ формулы на постоянную часть и добавки по условию —
 * состоянию стороны или типу цели. Плитке строки листа нужна только постоянная
 * часть: добавок может быть сколько угодно, и в плитку они не помещаются — их
 * место в подсказке. Склеенный показ даёт {@link formatConditionalDamageDisplay}.
 *
 * @param formula - формула части (возможно с токенами @target)
 * @param resolveTerm - резолвер набора слагаемых в отображаемую строку
 * @param hasOwnType - у части свой тип (ведущие слагаемые берут его, см.
 *   `spreadKindTokens`)
 * @returns постоянная часть и добавки по условию
 */
export function splitConditionalDamageDisplay(
  formula: string,
  resolveTerm: (subFormula: string) => string,
  hasOwnType = false,
): ConditionalDamageDisplay {
  if (!formula || !/@(?:target|self)\./i.test(formula)) {
    return {
      base: resolveTerm(stripTargetTokens(formula ?? '')),
      conditional: [],
    };
  }

  // Блоки раскладываются так же, как при броске, — иначе подпись условия
  // досталась бы одному числу в конце блока, а кость показалась безусловной
  const typedFormula = spreadKindTokens(formula, hasOwnType);

  const fullTerms: string[] = [];
  const notFullTerms: string[] = [];
  const commonTerms: string[] = [];

  // Слагаемые по условию — отдельно от остальных, с пометкой «чьё и какое»:
  // «2к6 (цель: Лежащий ничком)», «2к6 (цель: Исчадие)». Слагаемые одного
  // условия идут под одной пометкой — блок `1к6+1` показывается целиком
  const statusTerms = new Map<string, { label: string; terms: string[] }>();

  for (const rawTerm of splitFormulaTerms(typedFormula)) {
    const match = rawTerm.match(TARGET_CONDITION_DETECT_REGEX);
    const condition = readTermDisplayCondition(rawTerm);

    if (condition) {
      const conditionTerm = resolveTerm(stripTargetTokens(rawTerm)).trim();

      if (conditionTerm.length > 0) {
        const group = statusTerms.get(condition.key) ?? {
          label: condition.label,
          terms: [],
        };

        statusTerms.set(condition.key, {
          ...group,
          terms: [...group.terms, conditionTerm],
        });
      }

      continue;
    }

    // Сюда доходит только токен типа с незнакомым типом (опечатка): условием
    // он не стал, но и сырым его пользователю показывать нельзя.
    const cleaned = rawTerm
      .replace(TARGET_CONDITION_STRIP_REGEX, '')
      .replace(TARGET_TYPE_STRIP_REGEX, '')
      .trim();

    if (cleaned.length === 0) {
      continue;
    }

    if (!match) {
      commonTerms.push(cleaned);
    } else if (match[1].toLowerCase() === 'full') {
      fullTerms.push(cleaned);
    } else {
      notFullTerms.push(cleaned);
    }
  }

  const fullStr = resolveTerm(fullTerms.join(' + ')).trim();
  const notFullStr = resolveTerm(notFullTerms.join(' + ')).trim();

  let branch: string;

  if (fullStr && notFullStr) {
    branch = `${fullStr} или ${notFullStr}`;
  } else {
    branch = fullStr || notFullStr;
  }

  const commonStr =
    commonTerms.length > 0 ? resolveTerm(commonTerms.join(' + ')).trim() : '';

  // Блок из нескольких слагаемых — в скобках: без них «1к6 + 1 + 1к6 + 1
  // (цель: …)» не отличить от условия на одном числе
  const statusStrs = [...statusTerms.values()].map(({ label, terms }) =>
    terms.length > 1
      ? `(${terms.join(' + ')}) (${label})`
      : `${terms[0]} (${label})`,
  );

  return {
    base: [branch, commonStr].filter((piece) => piece.length > 0).join(' + '),
    conditional: statusStrs,
  };
}

/**
 * Разрешает @-переменные в формуле урона/лечения заклинания для конкретного актора.
 *
 * Подставляет числовые значения вместо `@mod.str`, `@mod.spell`, `@prof` и т.д.,
 * оставляя кубиковую нотацию (`1к4`) нетронутой — результат готов для роллера.
 * Токен `@mod.spell` разрешается в модификатор заклинательной характеристики
 * (с учётом характеристики самого заклинания — см. {@link resolveSpellcastingAbility}).
 *
 * Используется во всех точках броска урона заклинанием (хотбар, лист персонажа),
 * чтобы поведение `@`-переменных было единым.
 *
 * Если переданы `resolvedStats` (итог пайплайна Active Effects), модификаторы
 * характеристик берутся из них — с учётом всех внешних бонусов к стату. Без них
 * используется базовое значение характеристики (legacy-поведение).
 *
 * @param spell - заклинание
 * @param actor - лист-заклинатель: актёр или существо
 * @param baseFormula - формула для подстановки (по умолчанию — первая часть
 *   из `getSpellDamageParts`)
 * @param resolvedStats - итоговые статы из пайплайна (для бонусов от эффектов)
 * @returns формула с подставленными значениями @-переменных
 */
export function resolveSpellDamageFormula(
  spell: Spell,
  actor: DnDSceneEntity,
  baseFormula?: string,
  resolvedStats?: ResolvedActorStats,
  targetIsFull?: boolean,
  targetType?: CreatureCategory,
): string {
  // Инлайн-токены типа урона @dmg.<type> и лечения @heal/@heal.temp — это
  // метки, НЕ переменные роллера. Снимаем их до подстановки, иначе
  // resolveVariable падает «Неизвестная переменная». (Многочастный путь уже
  // разносит метки по сегментам через splitFormulaByDamageType; здесь strip
  // защищает legacy/одиночные пути.)
  let formula = stripHealTokens(
    stripDamageTypeTokens(
      baseFormula ?? getSpellDamageParts(spell)[0]?.formula ?? '',
    ),
  );

  // Условные слагаемые по цели (`@target.full`/`@target.notFull` и
  // `@target.type.<тип>`): при известной цели (каст) — гасим неактивные
  // слагаемые целиком; без контекста цели (отображение) — просто снимаем
  // токены, показывая базовые кости.
  //
  // После этого `@target` в формуле не остаётся НИ В ОДНОЙ ветке — это условие,
  // а не переменная: доживи токен до подстановки, он превратился бы в число
  // прямо посреди формулы («2к6@target.type.undead» → «2к61»).
  // Состояния бросающего известны всегда — это сам заклинатель
  formula = applyStatusConditionals(formula, 'self', (status) =>
    entityHasDamageStatus(actor, status),
  );

  if (formula.includes('@target')) {
    // Состояния цели одиночный путь не сверяет: формулу с ними ведёт
    // многочастный путь (`damagePartNeedsOwnResolution`), а сюда она доходит
    // лишь снарядами и показом — тогда слагаемое «при состоянии» не бросается
    formula =
      targetIsFull === undefined
        ? stripTargetTokens(formula)
        : applyTargetTypeConditionals(
            applyTargetConditionals(
              applyStatusConditionals(formula, 'target', () => false),
              targetIsFull,
            ),
            targetType,
          );
  }

  if (!formula || !formula.includes('@')) {
    return formula;
  }

  // Итоговые числа листа — переданные готовыми или посчитанные здесь: и
  // @mod.<характеристика>, и @<характеристика>, и @prof читают то, что
  // показывает лист. Без готовых чисел раньше брались сырые значения записи
  const context = buildResolvedFormulaContext(
    actor,
    resolvedStats ? { stats: resolvedStats } : {},
  );

  const spellAbility = resolveSpellcastingAbility(actor, spell);

  return substituteFormulaVariables(formula, {
    ...context,
    spellMod: context.abilities[spellAbility]?.mod ?? 0,
  });
}

/** Сегмент формулы урона с привязанным типом (после разбора @dmg.<type>). */
export interface TypedDamageSegment {
  /** Кубиковая формула сегмента (без токенов @dmg/@heal) */
  formula: string;
  /** Основной тип урона сегмента (первый из @dmg или базовый тип части) */
  type?: string;
  /**
   * Все типы урона сегмента, если их несколько (напр. «рубящий и огненный» от
   * `@dmg.slashing@dmg.fire`). Задан только при 2+ типах; иначе используется
   * одиночный `type`. Защиты по нескольким типам — наиболее выгодные цели.
   */
  types?: string[];
  /** Вид лечения сегмента (`@heal`/`@heal.temp`); undefined — сегмент урона */
  healing?: HealKind;
  /**
   * Тип урона на выбор (`@dmg.choice(…)`/`@dmg.random(…)`): тип сегмента —
   * служебный `choice`, настоящий решается перед броском
   * (`settleDamageTypeChoices`).
   */
  typeChoice?: DamageTypeChoice;
}

/**
 * Проверяет, лечит ли часть урона: токен `@heal`/`@heal.temp` в формуле.
 *
 * @param part - часть урона/лечения заклинания
 * @returns true если часть лечит (хиты или временные ХП)
 */
export function damagePartIsHealing(part: DamagePart): boolean {
  return hasHealToken(part.formula);
}

/**
 * Есть ли у заклинания части урона/лечения.
 *
 * Замена проверок устаревшего поля `spell.damageFormula` в гейтах
 * «открывать ли модалку броска» / «применять ли auto-hit».
 *
 * @param spell - заклинание
 * @returns true если есть хотя бы одна часть урона/лечения
 */
export function spellHasDamage(spell: Spell): boolean {
  return getSpellDamageParts(spell).length > 0;
}

/**
 * Лечит ли заклинание по своей первой (базовой) части.
 *
 * Замена устаревшего флага `spell.isHealing` для одноформульных путей
 * (списки, карточки, single-target резолюция).
 *
 * @param spell - заклинание
 * @returns true если базовая часть лечит (хиты или временные ХП)
 */
export function spellIsHealing(spell: Spell): boolean {
  const primaryPart = getSpellDamageParts(spell)[0];

  return primaryPart !== undefined && damagePartIsHealing(primaryPart);
}

/**
 * Лечит ли заклинание ВРЕМЕННЫМИ ХП по своей первой (базовой) части
 * (токен `@heal.temp` в формуле).
 *
 * Используется одноформульными путями (снаряды, одиночная цель), чтобы
 * применить правило temp-хитов «не суммируются — берётся большее» вместо
 * прибавления к текущим хитам.
 *
 * @param spell - заклинание
 * @returns true если базовая часть даёт временные ХП
 */
export function spellHealsTempHp(spell: Spell): boolean {
  const primaryPart = getSpellDamageParts(spell)[0];

  return (
    primaryPart !== undefined
    && detectFormulaHealKind(primaryPart.formula) === 'temp'
  );
}

/**
 * Тип урона первой (базовой) части заклинания.
 *
 * Замена устаревшего поля `spell.damageType` для одноформульных путей.
 * Для лечащей базовой части возвращает undefined (как и legacy-поле,
 * которое не заполнялось у лечащих заклинаний).
 *
 * @param spell - заклинание
 * @returns тип урона базовой части или undefined
 */
export function getSpellPrimaryDamageType(
  spell: Spell,
): DamageType | undefined {
  const primaryPart = getSpellDamageParts(spell)[0];

  if (!primaryPart || damagePartIsHealing(primaryPart)) {
    return undefined;
  }

  // Тип части и тип из формулы — обычные строки записи мира; неизвестный
  // системе тип к урону не применяется, и защиты по нему не ищутся
  const rawType =
    primaryPart.type ?? detectFormulaDamageType(primaryPart.formula);

  return rawType && isDamageType(rawType) ? rawType : undefined;
}

/**
 * Разбивает формулу урона на сегменты по инлайн-токенам вида:
 * `@dmg.<type>` (тип урона) и `@heal`/`@heal.temp` (лечение/временные ХП).
 *
 * Слагаемые верхнего уровня (разделённые `+`) группируются по виду с ПОТОКОМ
 * вида слева направо: токен `@dmg.cold` (или `@heal`) задаёт «текущий вид» для
 * своего слагаемого и всех последующих слагаемых без собственного токена.
 * Стартовое значение — `defaultType`; без него ведущие слагаемые до первого
 * токена берут вид этого токена (`3к6+3@dmg.force` → сила целиком). Токен на
 * числе закрывает свой блок: кость перед ним берёт его вид, даже если левее
 * был другой (`1к8+3@dmg.piercing + 2к6+1@dmg.poison` — 2к6 ядом, см.
 * `spreadKindTokens`). Токены вида взаимоисключающие: `@heal`
 * сбрасывает тип урона (сегмент лечения не типизирован), `@dmg` — лечение.
 * Токен вырезается из формулы (роллер его не видит), гейты `@target.*` и
 * вычитания остаются внутри слагаемого.
 *
 * Примеры (defaultType=fire):
 * - `"1к6 + 1к4@dmg.cold"` → `[{1к6, fire}, {1к4, cold}]`
 * - `"1к8@dmg.fire + @mod.spell"` → `[{"1к8 + @mod.spell", fire}]`
 * - `"2к4@heal + @mod.spell"` → `[{"2к4 + @mod.spell", heal:hp}]`
 * - `"1к8@dmg.fire + 2к4@heal.temp"` → `[{1к8, fire}, {2к4, heal:temp}]`
 *
 * Без defaultType: `"3к6+3@dmg.force"` → `[{"3к6 + 3", force}]`,
 * `"1к8+3@dmg.piercing + 2к6+1@dmg.poison"` → `[{"1к8 + 3", piercing}, {"2к6 + 1", poison}]`.
 *
 * Если токенов нет — возвращается один сегмент с исходной формулой
 * (нулевое изменение для обычных формул).
 *
 * @param formula - формула урона (возможно с @dmg.<type>/@heal)
 * @param defaultType - базовый тип части (стартовый «текущий тип»)
 * @returns массив сегментов с типом/видом лечения
 */
export function splitFormulaByDamageType(
  formula: string,
  defaultType?: string,
): TypedDamageSegment[] {
  if (!formula || (!hasDamageTypeToken(formula) && !hasHealToken(formula))) {
    return [{ formula: formula ?? '', type: defaultType }];
  }

  // Без типа части ведущие слагаемые берут вид первого токена формулы
  // (`3к6+3@dmg.force` — сила целиком), а не остаются безтиповыми
  const typedFormula = spreadKindTokens(formula, Boolean(defaultType));

  /** Ключ-маркер для слагаемых без явного вида (базовый тип/лечение части). */
  const DEFAULT_KEY = ' default';

  interface SegmentGroup {
    type?: string;
    types?: string[];
    healing?: HealKind;
    typeChoice?: DamageTypeChoice;
    terms: string[];
  }

  const groupOrder: SegmentGroup[] = [];
  const groupByKey = new Map<string, SegmentGroup>();

  // «Текущий вид» течёт слева направо: токен меняет его, безтокенные
  // слагаемые наследуют последний установленный вид (так @mod после базового
  // типа остаётся в той же группе урона/лечения, а не отделяется в безвидовую).
  // Слагаемое может нести НЕСКОЛЬКО токенов @dmg → несколько типов сразу.
  let currentTypes: string[] = defaultType ? [defaultType] : [];
  let currentHealing: HealKind | undefined;
  // Тип на выбор — отдельный вид слагаемого: один тип из списка, а не все
  // сразу. Рядом с ним простые `@dmg.<тип>` того же слагаемого не читаются
  let currentChoice: DamageTypeChoice | undefined;

  for (const term of splitFormulaTerms(typedFormula)) {
    const healKind = detectFormulaHealKind(term);
    const typeChoice = readDamageTypeChoiceToken(term);
    const typeMatches = [...term.matchAll(DAMAGE_TYPE_TOKEN_GLOBAL_REGEX)];

    if (healKind) {
      currentHealing = healKind;
      currentTypes = [];
      currentChoice = undefined;
    } else if (typeChoice) {
      currentChoice = typeChoice;
      currentTypes = [CHOICE_DAMAGE_TYPE];
      currentHealing = undefined;
    } else if (typeMatches.length > 0) {
      currentTypes = typeMatches.map((match) => match[1].toLowerCase());
      currentHealing = undefined;
      currentChoice = undefined;
    }

    // Слагаемое без токенов общие функции возвращают как есть (без trim),
    // поэтому обрезка нужна и здесь.
    const cleaned = stripDamageTypeTokens(stripHealTokens(term)).trim();

    if (cleaned.length === 0) {
      continue;
    }

    const choiceKey = currentChoice
      ? `choice:${damageTypeChoiceKey(currentChoice)}`
      : undefined;

    const key = currentHealing
      ? `heal:${currentHealing}`
      : (choiceKey ?? (currentTypes.join('+') || DEFAULT_KEY));

    let group = groupByKey.get(key);

    if (!group) {
      group = {
        type: currentTypes[0],
        types: currentTypes.length > 1 ? [...currentTypes] : undefined,
        healing: currentHealing,
        typeChoice: currentChoice,
        terms: [],
      };

      groupByKey.set(key, group);
      groupOrder.push(group);
    }

    group.terms.push(cleaned);
  }

  return groupOrder.map((group) => ({
    formula: group.terms.join(' + '),
    type: group.type,
    types: group.types,
    healing: group.healing,
    ...(group.typeChoice ? { typeChoice: group.typeChoice } : {}),
  }));
}

/** Сводка одной части урона/лечения для read-only отображения. */
export interface DamagePartInfo {
  /**
   * Формула для показа: без инлайн-токенов `@dmg`/`@heal`, условные ветки
   * `@target.*` через «или», кости в русском виде (`1d8` → `1к8`).
   * @-переменные НЕ подставляются (это «определение», не каст).
   */
  formula: string;
  /**
   * То же без добавок по состоянию стороны — то, что бросается всегда. Пусто,
   * если вся часть под условием
   */
  baseFormula: string;
  /**
   * Добавки по состоянию стороны с пометкой: «1к8 (атакующий: Окровавленный)».
   * В `formula` они тоже есть — здесь отдельно, для подсказки
   */
  conditionalFormulas: string[];
  /** Является ли часть лечением */
  isHealing: boolean;
  /** Лечение временными ХП (`@heal.temp`) */
  isTemp: boolean;
  /** Уникальные типы урона части (ключи; пусто для чистого лечения) */
  types: string[];
  /**
   * Типы урона на выбор (`@dmg.choice(…)`) — по одному на токен, без
   * повторов. В `types` их нет: это не «урон всеми типами», а один из них.
   */
  typeChoices: DamageTypeChoice[];
}

/**
 * Единое описание части урона/лечения для отображения (списки, карточки,
 * детали — и заклинаний, и оружия). Источник истины — формула: типы и вид
 * лечения берутся из инлайн-токенов `@dmg`/`@heal` (с fallback на `part.type`),
 * несколько типов на одной кости поддерживаются.
 *
 * @param part - часть урона/лечения
 * @returns формула без токенов, флаги лечения и список типов урона
 */
export function describeDamagePart(part: DamagePart): DamagePartInfo {
  const segments = splitFormulaByDamageType(part.formula, part.type);

  const typeList = segments.flatMap((segment) => {
    if (segment.typeChoice) {
      return [];
    }

    return segment.types ?? (segment.type ? [segment.type] : []);
  });

  const typeChoices = uniqueDamageTypeChoices(
    segments.flatMap((segment) =>
      segment.typeChoice ? [segment.typeChoice] : [],
    ),
  );

  const display = splitConditionalDamageDisplay(
    part.formula,
    (subFormula) => stripHealTokens(stripDamageTypeTokens(subFormula)),
    Boolean(part.type),
  );

  const baseFormula = formatDiceLetters(display.base);

  const conditionalFormulas = display.conditional.map((piece) =>
    formatDiceLetters(piece),
  );

  return {
    formula: [baseFormula, ...conditionalFormulas]
      .filter((piece) => piece.length > 0)
      .join(' + '),
    baseFormula,
    conditionalFormulas,
    isHealing: segments.some((segment) => segment.healing !== undefined),
    isTemp: segments.some((segment) => segment.healing === 'temp'),
    types: [...new Set(typeList)],
    typeChoices,
  };
}

/** Что наносит набор частей: типы урона, типы на выбор и лечение */
export interface DamagePartKinds {
  /** Ключи типов урона без повторов, в порядке частей */
  typeKeys: string[];
  /** Типы на выбор (`@dmg.choice(…)`) без повторов — один из списка, а не все */
  typeChoices: DamageTypeChoice[];
  /** Есть лечащая часть */
  hasHealing: boolean;
}

/**
 * Сводка видов урона набора частей — для подписи строки листа («Огонь +
 * Холод», «Лечение»). Одна на оружие и заклинания: подписи двух списков не
 * должны расходиться.
 *
 * @param parts - части урона/лечения
 * @returns типы, типы на выбор и признак лечения
 */
export function collectDamagePartKinds(
  parts: readonly DamagePart[],
): DamagePartKinds {
  const infos = parts.map((part) => describeDamagePart(part));

  return {
    typeKeys: [...new Set(infos.flatMap((info) => info.types))],
    typeChoices: uniqueDamageTypeChoices(
      infos.flatMap((info) => info.typeChoices),
    ),
    hasHealing: infos.some((info) => info.isHealing),
  };
}

/**
 * Все типы урона, которыми может ударить набор частей: и постоянные, и
 * варианты типа на выбор. Для отбора списка: «Цветной шарик» с выбором кислоты
 * или холода находится и по кислоте, и по холоду.
 *
 * @param parts - части урона/лечения
 * @returns ключи типов без повторов, в порядке частей
 */
export function listDamagePartTypeKeys(parts: readonly DamagePart[]): string[] {
  const kinds = collectDamagePartKinds(parts);

  return [
    ...new Set([
      ...kinds.typeKeys,
      ...kinds.typeChoices.flatMap((choice) => choice.options),
    ]),
  ];
}

/**
 * Все типы урона заклинания, включая варианты типа на выбор, — для отбора
 * книги по типу урона.
 *
 * @param spell - заклинание
 * @returns ключи типов без повторов
 */
export function listSpellDamageTypeKeys(spell: Spell): string[] {
  return listDamagePartTypeKeys(getSpellDamageParts(spell));
}

/** Показ набора урона: целиком и разложенный для плитки строки листа */
export interface DamageSetDisplay {
  /** Весь набор одной строкой, с добавками по условию; пусто — урона нет */
  formula: string;
  /**
   * То, что бросается всегда, — для плитки. У набора целиком под условием
   * постоянной части нет, и тут пусто: плитка ставит короткую заглушку, а
   * добавки — как всегда, в подсказке
   */
  baseFormula: string;
  /** Добавки по условию: «1к8 (атакующий: Окровавленный)» — для подсказки */
  conditionalFormulas: string[];
}

/** Показ одной части: постоянное и добавки по условию */
export type DamagePartDisplay = Pick<
  DamagePartInfo,
  'baseFormula' | 'conditionalFormulas'
>;

/**
 * Склеивает показ частей в показ набора. Плитка строки листа — оружия,
 * заклинания, действия существа — показывает только постоянный урон: добавок по
 * условию может быть сколько угодно, их место в подсказке. У набора целиком
 * под условием («2к10 по исчадиям + 2к10 по нежити» у оружия без своей основы)
 * постоянной части нет: полный текст добавок раздувал бы плитку и выдавливал
 * название из строки, поэтому она пуста — показ ставит заглушку.
 *
 * @param parts - показ частей по порядку
 * @returns показ набора
 */
export function combineDamagePartDisplays(
  parts: readonly DamagePartDisplay[],
): DamageSetDisplay {
  const formula = parts
    .flatMap((part) => [part.baseFormula, ...part.conditionalFormulas])
    .filter((piece) => piece.length > 0)
    .join(' + ');

  const baseFormula = parts
    .map((part) => part.baseFormula)
    .filter((piece) => piece.length > 0)
    .join(' + ');

  return {
    formula,
    baseFormula,
    conditionalFormulas: parts.flatMap((part) => part.conditionalFormulas),
  };
}

/**
 * Показ урона оружия для плитки строки листа: постоянный урон и добавки по
 * условию отдельно. Хват двумя руками и замены от эффектов учитываются — через
 * `getWeaponDamageParts`.
 *
 * @param weapon - оружие
 * @param resolvedStats - итоговые статы владельца (для замен от эффектов)
 * @returns показ урона оружия
 */
export function describeWeaponDamageDisplay(
  weapon: DnDGameItem,
  resolvedStats?: ResolvedActorStats,
): DamageSetDisplay {
  return combineDamagePartDisplays(
    getWeaponDamageParts(weapon, resolvedStats).map((part) =>
      describeDamagePart(part),
    ),
  );
}

/**
 * Основной тип урона набора частей (действия или заклинания существа):
 * первый тип первой части. По нему выбирается цвет шаблона области и
 * подпись броска.
 *
 * @param parts - части урона/лечения (могут отсутствовать)
 * @returns ключ типа урона или undefined, если частей нет или первая — чистое лечение
 */
export function getDamagePartsPrimaryType(
  parts: readonly DamagePart[] | undefined,
): string | undefined {
  const firstPart = parts?.[0];

  return firstPart ? describeDamagePart(firstPart).types[0] : undefined;
}

/**
 * Гейт части по состоянию HP цели. `full`/`notFull` — из токенов
 * `@target.full`/`@target.notFull`; `halfOrLess` («Окровавлен», HP ≤ половины) —
 * из отложенного условия `target.hp.*` change-а бонус-урона, когда единой цели
 * на касте нет (AoE / снаряды) и условие оценивается per-target при применении.
 */
export type TargetHpGate = 'full' | 'notFull' | 'halfOrLess';

/**
 * Формула бонус-урона из Active Effect, прошедшая сбор условий.
 * Выход `collectBonusDamageFormulas` (effectPipeline) и вход
 * {@link resolveBonusDamageParts}.
 */
export interface BonusDamageFormula {
  /** Формула костей из значения change (напр. «2к6@dmg.fire@target.full») */
  formula: string;
  /**
   * Отложенный гейт условия `target.hp.*`: на касте единой цели нет (AoE /
   * снаряды), поэтому условие change не оценено, а превращено в per-target
   * гейт — оркестратор проверит HP каждой цели в момент применения.
   */
  conditionGate?: TargetHpGate;
  /**
   * Отложенное условие `target.creatureType`: на касте единой цели нет,
   * поэтому условие change превращено в per-target гейт по типу — оркестратор
   * проверит тип каждой цели в момент применения. Симметрично
   * {@link conditionGate}.
   */
  conditionTypeGate?: CreatureCategory;
}

/**
 * Сводит отложенное условие по типу цели и типовую ветку токенов.
 *
 * Два разных типа означают, что часть не применится ни к одной цели — ветка
 * отбрасывается (`null`). Совпадающие или одиночный — берётся он.
 *
 * @param conditionTypeGate - тип из отложенного условия change
 * @param branchTypeGate - тип ветки токенов `@target.type.*`
 * @returns итоговый тип (возможно undefined) или null (отбросить ветку)
 */
function combineTargetTypeGates(
  conditionTypeGate: CreatureCategory | undefined,
  branchTypeGate: CreatureCategory | undefined,
): { typeGate: CreatureCategory | undefined } | null {
  if (!conditionTypeGate) {
    return { typeGate: branchTypeGate };
  }

  if (!branchTypeGate) {
    return { typeGate: conditionTypeGate };
  }

  return conditionTypeGate === branchTypeGate
    ? { typeGate: conditionTypeGate }
    : null;
}

/**
 * Сводит отложенный гейт условия change и гейт-ветку токенов `@target.*`
 * в один гейт части.
 *
 * Ветки токенов бывают только `full`/`notFull`. Несовместимая комбинация
 * (условие «полное HP» с веткой `notFull` и наоборот) означает, что часть
 * не применится ни к одной цели — возвращается `null` (ветка отбрасывается).
 * `halfOrLess` уточняет `notFull` (HP ≤ половины всегда «не полное»).
 *
 * @param conditionGate - гейт из условия change (если был отложен)
 * @param branchGate - гейт ветки токенов @target.* (если есть)
 * @returns итоговый гейт (возможно undefined — без гейта) или null (отбросить)
 */
function combineTargetGates(
  conditionGate: TargetHpGate | undefined,
  branchGate: TargetHpGate | undefined,
): { gate: TargetHpGate | undefined } | null {
  if (!conditionGate) {
    return { gate: branchGate };
  }

  if (!branchGate) {
    return { gate: conditionGate };
  }

  if (branchGate === 'full') {
    return conditionGate === 'full' ? { gate: 'full' } : null;
  }

  // branchGate === 'notFull': условие полного HP несовместимо,
  // notFull/halfOrLess — берём более узкий гейт условия.
  return conditionGate === 'full' ? null : { gate: conditionGate };
}

/** Разрешённая часть урона/лечения, готовая к броску в модалке. */
export interface ResolvedDamagePartInput {
  /** Формула с подставленными @-переменными (готова для роллера) */
  formula: string;
  /** Основной тип урона (для лечения не используется) */
  type?: string;
  /** Все типы урона части, если их несколько (напр. рубящий+огонь) */
  types?: string[];
  /**
   * Тип урона на выбор (`@dmg.choice(…)`): `type` — служебный `choice`, а
   * настоящий тип выбирается перед броском (`settleDamageTypeChoices`)
   */
  typeChoice?: DamageTypeChoice;
  /** Является ли часть лечением */
  isHealing: boolean;
  /**
   * Лечение временными ХП (`@heal.temp`): значение не прибавляется к текущим
   * хитам, а становится временными ХП цели (с текущими временными — большее).
   * Имеет смысл только при `isHealing: true`.
   */
  healTemp?: boolean;
  /** Цель части */
  target: DamagePartTarget;
  /** Применять только если по заклинанию был нанесён урон */
  requiresDamage: boolean;
  /**
   * Гейт по состоянию HP цели: часть применяется только к целям в этом
   * состоянии. Появляется, когда состояние цели на касте неизвестно
   * (AoE / цель не выбрана) и формула содержит `@target.*` — оркестратор
   * выбирает ветку отдельно для каждой цели (per-target).
   */
  targetGate?: TargetHpGate;
  /**
   * Гейт по типу существа цели: часть применяется только к целям этого типа.
   * Появляется, когда тип цели на касте неизвестен (AoE / цель не выбрана) и
   * формула содержит `@target.type.*` — оркестратор проверяет тип каждой цели.
   */
  targetTypeGate?: CreatureCategory;
  /**
   * Гейт по состоянию цели (`@target.status.<ключ>`): часть применяется только
   * к целям с этим состоянием. Сверяется при нанесении урона — и у единой
   * цели тоже: её состояние на момент удара надёжнее, чем при броске.
   */
  targetStatusGate?: string;
  /**
   * Состояние атакующего, при котором часть применяется. Ставит только итог
   * формулы в редакторе ({@link ExpandDamagePartsOptions.selfBranches}): бросок
   * состояния атакующего знает и лишние слагаемые гасит до броска.
   */
  selfStatusGate?: string;
  /**
   * Часть получает усиление высших кругов (слот-скейлинг) в модалке броска.
   * Помечается первый сегмент КАЖДОЙ гейт-ветки первой урон-части: к цели
   * применяется только одна из веток по хитам, поэтому двойного усиления нет.
   *
   * Типовые ветки внутри одной ветки по хитам НЕ взаимоисключающие (безусловное
   * слагаемое достаётся всем, типовое ложится сверху), поэтому усиление внутри
   * ветки по хитам получает только ПЕРВАЯ типовая ветка.
   */
  applySlotScaling: boolean;
}

/**
 * Разворачивает части урона заклинания в готовые к броску части с разрешёнными
 * формулами и разнесёнными по типам сегментами (@dmg.<type>).
 *
 * Для каждой части:
 * 1. условные слагаемые `@target.*` раскладываются по веткам состояния цели:
 *    при известном состоянии (одиночная цель) остаётся одна ветка без гейта;
 *    при неизвестном (AoE / цель не выбрана) — обе ветки с `targetGate`,
 *    оркестратор применит к каждой цели только ветку её состояния (per-target);
 * 2. формула ветки разбивается на типизированные сегменты
 *    (`splitFormulaByDamageType`);
 * 3. @-переменные (@mod.*) разрешаются (`resolveSpellDamageFormula`).
 *
 * Каждый сегмент становится отдельной частью со своим типом — переиспользует
 * существующий многочастный пайплайн (свои защиты/сопротивления на тип).
 *
 * @param spell - заклинание
 * @param actor - заклинатель
 * @param parts - части урона заклинания (из getSpellDamageParts)
 * @param resolvedStats - итоговые статы (для @mod.* с учётом эффектов)
 * @param targetIsFull - состояние HP цели для @target.* (одиночная цель);
 *   undefined — состояние неизвестно, ветки раскладываются per-target
 * @param targetType - тип существа цели для `@target.type.*` (одиночная цель)
 * @returns массив разрешённых частей (по сегментам)
 */
export function resolveDamagePartsForCast(
  spell: Spell,
  actor: DnDSceneEntity,
  parts: DamagePart[],
  resolvedStats?: ResolvedActorStats,
  targetIsFull?: boolean,
  targetType?: CreatureCategory,
): ResolvedDamagePartInput[] {
  return expandDamageParts(
    parts,
    targetIsFull,
    (formula) =>
      resolveSpellDamageFormula(
        spell,
        actor,
        formula,
        resolvedStats,
        targetIsFull,
        targetType,
      ),
    {
      assignScaling: true,
      targetType,
      selfHasStatus: (status) => entityHasDamageStatus(actor, status),
    },
  );
}

/**
 * Вливает плоский бонус урона в первую урон-часть.
 *
 * Плоские бонусы эффектов (`damage.spell`, `damage.melee`, `damage.ranged`)
 * прибавляются один раз ко всему броску, а не к каждой части: иначе «+2 к урону
 * заклинаниями» удваивался бы у заклинания с двумя типами урона. Лечащие части
 * бонус не получают — он про урон.
 *
 * @param parts - разрешённые части урона
 * @param flatBonus - плоский бонус урона (0 — вернуть части как есть)
 * @returns части с бонусом в первой урон-части
 */
export function withFlatDamageBonus<
  PartType extends { formula: string; isHealing?: boolean },
>(parts: PartType[], flatBonus: number): PartType[] {
  if (flatBonus === 0) {
    return parts;
  }

  const firstDamageIndex = parts.findIndex((part) => !part.isHealing);

  if (firstDamageIndex === -1) {
    return parts;
  }

  const sign = flatBonus > 0 ? '+' : '';

  return parts.map((part, index) =>
    index === firstDamageIndex
      ? { ...part, formula: `${part.formula}${sign}${flatBonus}` }
      : part,
  );
}

/**
 * Вливает плоский бонус урона в ОДИНОЧНУЮ формулу броска.
 *
 * Одноформульный путь каста обслуживает и обычное одночастное заклинание, и
 * СНАРЯДЫ (Волшебная стрела, Мистический заряд). Разница принципиальная: у
 * снарядов эта формула катается на КАЖДЫЙ снаряд, а по правилам PHB 2024
 * плоский бонус к урону применяется один раз к броску, а не к каждому снаряду.
 * Поэтому снарядам бонус сюда не передают — он едет отдельной бонус-частью,
 * которая катается один раз на каст (см. `buildFlatDamageBonusPart`).
 *
 * Лечение бонус не получает: `damage.*` — это про урон.
 *
 * @param formula - формула с уже разрешёнными @-переменными
 * @param flatBonus - плоский бонус урона (0 — вернуть формулу как есть)
 * @returns формула с бонусом либо исходная
 */
export function withFlatFormulaBonus(
  formula: string,
  flatBonus: number,
): string {
  if (flatBonus === 0 || !formula.trim()) {
    return formula;
  }

  const sign = flatBonus > 0 ? '+' : '';

  return `${formula}${sign}${flatBonus}`;
}

/**
 * Разворачивает части урона существа (`CreatureAction.damageParts`) в готовые к
 * броску части — тот же движок сегментации/гейтов/лечения, что и у заклинаний и
 * оружия, без `DnDActor`.
 *
 * Формулы существ плоские (модификатор уже вшит, напр. «1к8 + 3»), поэтому
 * @-переменные обычно отсутствуют. Если они всё же есть (homebrew с `@mod.str`),
 * подставляются из характеристик самого существа; невалидный токен (напр.
 * `@mod.spell` — у существа нет заклинательной характеристики) не валит бросок:
 * сегмент возвращается как есть. Слот-скейлинг существам не применяется.
 *
 * @param parts - части урона/лечения действия существа
 * @param targetIsFull - состояние HP цели для @target.* (undefined — per-target)
 * @param creature - существо-источник (для редких @-переменных в формуле)
 * @param targetType - тип существа цели для `@target.type.*` (одиночная цель)
 * @returns массив разрешённых частей (по сегментам)
 */
export function resolveCreatureDamageParts(
  parts: DamagePart[],
  targetIsFull?: boolean,
  creature?: import('./dndEntities.js').DnDCreature,
  targetType?: CreatureCategory,
): ResolvedDamagePartInput[] {
  return expandDamageParts(
    parts,
    targetIsFull,
    (formula) => {
      if (!formula.includes('@') || !creature) {
        return formula;
      }

      try {
        return substituteFormulaVariables(
          formula,
          buildResolvedFormulaContext(creature),
        );
      } catch {
        return formula;
      }
    },
    {
      targetType,
      selfHasStatus: (status) =>
        creature ? entityHasDamageStatus(creature, status) : false,
    },
  );
}

/**
 * Подпись кнопки броска при касте заклинания существа.
 *
 * @param usesAttack - есть ли бросок попадания (атакующее заклинание)
 * @param isHealing - лечащее ли заклинание
 * @returns текст кнопки («Атаковать» / «Бросить лечение» / «Бросить урон»)
 */
export function getCreatureSpellRollButtonText(
  usesAttack: boolean,
  isHealing: boolean,
): string {
  if (usesAttack) {
    return 'Атаковать';
  }

  return isHealing ? 'Бросить лечение' : 'Бросить урон';
}

/**
 * Модификатор заклинательной характеристики существа (для токена `@mod.spell`).
 * Если заклинательная характеристика не задана — 0.
 *
 * @param creature - существо
 * @param abilityOverride - характеристика блока заклинаний; у блока она своя
 *   («Магия шабаша» от Интеллекта при мудром существе), и без переопределения
 *   `@mod.spell` считался бы не от той характеристики
 * @returns модификатор `floor((значение - 10) / 2)` или 0
 */
export function getCreatureSpellMod(
  creature: import('./dndEntities.js').DnDCreature,
  abilityOverride?: AbilityType,
): number {
  const ability = abilityOverride ?? creature.system.spellcasting?.ability;

  if (!ability) {
    return 0;
  }

  const score = creature.system.abilities[ability] ?? 10;

  return Math.floor((score - 10) / 2);
}

/**
 * Числа заклинательства существа: сложность спасброска и бонус атаки.
 *
 * Правило у обоих одно. Своё число (`saveDC` / `attackBonus`) берётся как есть —
 * в стат-блоке уже стоит готовое значение, и характеристика с бонусом мастерства
 * в счёт не идут. Иначе, если выбрана заклинательная характеристика, число
 * выводится по правилам (`8 + бонус мастерства + модификатор` у сложности спаса,
 * то же без восьмёрки у атаки), и сверху ложится поправка (`saveDCBonus` /
 * `attackBonusExtra`) — плащ, посох и прочее. Без своего числа и без
 * характеристики — `undefined` (показывать нечего).
 *
 * Считается по параметрам, а не по записи существа: окно настройки показывает
 * теми же числами предпросмотр ещё не сохранённой правки.
 *
 * @param spellcasting - параметры заклинательства
 * @param abilities - значения характеристик существа
 * @param proficiencyBonus - бонус мастерства существа
 * @returns сложность спасброска и бонус атаки; поле `undefined` — считать не от чего
 */
export function calculateCreatureSpellcasting(
  spellcasting: CreatureSpellcasting | undefined,
  abilities: DnDAbilityScores,
  proficiencyBonus: number,
): { saveDC: number | undefined; attackBonus: number | undefined } {
  const ability = spellcasting?.ability;

  const autoBase =
    ability === undefined
      ? undefined
      : proficiencyBonus + calculateAbilityModifier(abilities[ability] ?? 10);

  /**
   * Итог одного числа: своё главнее расчёта по правилам.
   *
   * @param manual - своё число
   * @param bonus - поправка к расчёту по правилам
   * @param base - прибавка правил (8 у сложности спасброска)
   * @returns итог или undefined
   */
  function resolve(
    manual: number | undefined,
    bonus: number | undefined,
    base: number,
  ): number | undefined {
    if (manual !== undefined) {
      return manual;
    }

    if (autoBase === undefined) {
      return undefined;
    }

    return base + autoBase + (bonus ?? 0);
  }

  return {
    saveDC: resolve(
      spellcasting?.saveDC,
      spellcasting?.saveDCBonus,
      SPELL_SAVE_DC_BASE,
    ),
    attackBonus: resolve(
      spellcasting?.attackBonus,
      spellcasting?.attackBonusExtra,
      0,
    ),
  };
}

/**
 * Числа заклинательства блока: сложность спасброска и бонус атаки.
 *
 * У блока свои характеристика и числа — «Магия шабаша» карги считается от
 * Интеллекта со Сл 11, когда у самого существа заклинательство мудрое. Заданное
 * у блока главнее; чего у блока нет — берётся у существа, иначе блок без своих
 * чисел показывал бы прочерки там, где статблок даёт числа записи.
 *
 * @param creature - существо
 * @param block - блок заклинаний; без него берутся числа самого существа
 * @returns сложность спасброска и бонус атаки блока
 */
export function calculateCreatureSpellBlockNumbers(
  creature: import('./dndEntities.js').DnDCreature,
  block: CreatureSpellcastingBlock | undefined,
): { saveDC: number | undefined; attackBonus: number | undefined } {
  const creatureNumbers = calculateCreatureSpellcasting(
    creature.system.spellcasting,
    creature.system.abilities,
    getCreatureProficiencyBonus(creature),
  );

  if (!block) {
    return creatureNumbers;
  }

  const blockNumbers = calculateCreatureSpellcasting(
    {
      ability: block.ability,
      saveDC: block.saveDC,
      attackBonus: block.attackBonus,
    },
    creature.system.abilities,
    getCreatureProficiencyBonus(creature),
  );

  return {
    saveDC: blockNumbers.saveDC ?? creatureNumbers.saveDC,
    attackBonus: blockNumbers.attackBonus ?? creatureNumbers.attackBonus,
  };
}

/**
 * Заклинательная характеристика, от которой считается каст: своя у блока, иначе
 * общая у существа.
 *
 * @param creature - существо
 * @param block - блок заклинаний
 * @returns характеристика либо `undefined`, если её нет нигде
 */
export function getCreatureSpellBlockAbility(
  creature: import('./dndEntities.js').DnDCreature,
  block: CreatureSpellcastingBlock | undefined,
): AbilityType | undefined {
  return block?.ability ?? creature.system.spellcasting?.ability;
}

/**
 * Разворачивает части урона/лечения ЗАКЛИНАНИЯ существа в готовые к броску.
 *
 * В отличие от {@link resolveCreatureDamageParts}, токен `@mod.spell`
 * подставляется из модификатора заклинательной характеристики существа —
 * заклинания из компендиума несут `@mod.spell` в формулах (напр. лечение
 * «2к8 + @mod.spell»).
 *
 * Слот-скейлинг здесь НУЖЕН, в отличие от действий: группа блока называет круг
 * наложения (`castLevel`), и заклинание с него кастуется усиленным. Получателя
 * помечает общий {@link expandDamageParts}, а само усиление дописывает окно
 * броска — только когда круг наложения выше базового круга заклинания.
 *
 * @param parts - части урона/лечения заклинания
 * @param targetIsFull - состояние HP цели для @target.* (undefined — per-target)
 * @param creature - существо-заклинатель
 * @param spellMod - модификатор заклинательной характеристики (см. {@link getCreatureSpellMod})
 * @param targetType - тип существа цели для `@target.type.*` (одиночная цель)
 * @returns массив разрешённых частей (по сегментам)
 */
export function resolveCreatureSpellDamageParts(
  parts: DamagePart[],
  targetIsFull: boolean | undefined,
  creature: import('./dndEntities.js').DnDCreature,
  spellMod: number,
  targetType?: CreatureCategory,
): ResolvedDamagePartInput[] {
  const context = { ...buildResolvedFormulaContext(creature), spellMod };

  return expandDamageParts(
    parts,
    targetIsFull,
    (formula) => {
      if (!formula.includes('@')) {
        return formula;
      }

      try {
        return substituteFormulaVariables(formula, context);
      } catch {
        return formula;
      }
    },
    {
      assignScaling: true,
      targetType,
      selfHasStatus: (status) => entityHasDamageStatus(creature, status),
    },
  );
}

/**
 * Ветки формулы по хитам цели (`@target.full` / `@target.notFull`). Известное
 * состояние гасит лишние слагаемые сразу; неизвестное даёт обе ветки с гейтом.
 * Проверяются именно токены ХИТОВ, а не любой `@target`: формула с одним лишь
 * `@target.type.*` или `@target.status.*` в ветках по хитам не нуждается.
 *
 * @param formula - формула части
 * @param targetIsFull - полнота хитов единой цели; undefined — цели нет
 * @returns ветки по хитам
 */
function buildTargetHpBranches(
  formula: string,
  targetIsFull: boolean | undefined,
): { gate?: TargetHpGate; formula: string }[] {
  if (!TARGET_CONDITION_DETECT_REGEX.test(formula)) {
    return [{ formula }];
  }

  if (targetIsFull !== undefined) {
    return [{ formula: applyTargetConditionals(formula, targetIsFull) }];
  }

  return [
    { gate: 'full', formula: applyTargetConditionals(formula, true) },
    { gate: 'notFull', formula: applyTargetConditionals(formula, false) },
  ];
}

/** Опции развёртывания частей урона */
export interface ExpandDamagePartsOptions {
  /** Помечать ли получателя слот-скейлинга (заклинания) */
  assignScaling?: boolean;
  /**
   * Тип существа цели для `@target.type.*`; читается, только когда цель одна
   * (`targetIsFull !== undefined`)
   */
  targetType?: CreatureCategory;
  /**
   * Есть ли состояние у бросающего — для `@self.status.<ключ>`. Не задано —
   * состояний нет: у урона эффекта бросающего нет, и слагаемые «при моём
   * состоянии» не бросаются.
   */
  selfHasStatus?: (status: string) => boolean;
  /**
   * Показать слагаемые `@self.status.*` отдельными ветками с `selfStatusGate`
   * — только итог формулы в редакторе, где бросающего нет. Броску ставить
   * нельзя: он бросил бы их без проверки.
   */
  selfBranches?: boolean;
}

/**
 * Ветки формулы по состоянию бросающего. Бросок его состояния знает и
 * оставляет одну ветку; итог в редакторе (`selfBranches`) показывает основу и
 * по ветке на каждое состояние.
 *
 * @param formula - формула части
 * @param options - опции развёртывания
 * @returns ветки по состоянию бросающего
 */
function buildSelfStatusBranches(
  formula: string,
  options: ExpandDamagePartsOptions,
): { selfStatusGate?: string; formula: string }[] {
  if (!hasStatusToken(formula, 'self')) {
    return [{ formula }];
  }

  if (!options.selfBranches) {
    return [
      {
        formula: applyStatusConditionals(
          formula,
          'self',
          options.selfHasStatus ?? (() => false),
        ),
      },
    ];
  }

  const statuses = [
    ...new Set(
      splitFormulaTerms(formula)
        .map((term) => readStatusToken(term))
        .filter((token) => token?.side === 'self')
        .map((token) => token?.status ?? ''),
    ),
  ];

  return [
    { formula: applyStatusConditionals(formula, 'self', () => false) },
    ...statuses.map((status) => ({
      selfStatusGate: status,
      formula: applyStatusConditionals(
        formula,
        'self',
        (other) => other === status,
      ),
    })),
  ];
}

/**
 * Универсальное ядро развёртывания частей урона: состояния бросающего
 * `@self.status.*` → ветки `@target.*` (хиты, состояние, тип) → сегменты
 * `@dmg`/`@heal` → разрешение формулы переданным резолвером. Носитель
 * (заклинание/оружие/существо) задаёт только способ резолва @-переменных и нужен
 * ли слот-скейлинг — остальная механика общая (единый знаменатель).
 *
 * @param parts - части урона/лечения
 * @param targetIsFull - состояние HP цели для @target.* (undefined — per-target)
 * @param resolveFormula - резолвер сегмента (подстановка @-переменных)
 * @param options - опции развёртывания
 * @returns массив разрешённых частей (по сегментам)
 */
export function expandDamageParts(
  parts: DamagePart[],
  targetIsFull: boolean | undefined,
  resolveFormula: (formula: string) => string,
  options: ExpandDamagePartsOptions = {},
): ResolvedDamagePartInput[] {
  const result: ResolvedDamagePartInput[] = [];

  // Одна ли цель у броска — решает состояние HP: оба признака цели читаются с
  // одной и той же сущности, и второго сигнала заводить незачем
  const hasSingleTarget = targetIsFull !== undefined;

  // Метаданные сегментов для пост-назначения слот-скейлинга: лечение теперь
  // определяется на уровне СЕГМЕНТА (@heal в формуле), поэтому получатель
  // усиления выбирается после полного развёртывания.
  const segmentMeta: {
    partIndex: number;
    scalingGroup: number;
    isHealing: boolean;
  }[] = [];

  for (const [partIndex, part] of parts.entries()) {
    // Ветки по хитам взаимоисключающие, а по состоянию и типу внутри них — нет:
    // безусловное слагаемое достаётся любой цели, условное ложится сверху
    // только «своим». Поэтому группой слот-скейлинга остаётся ветка ПО ХИТАМ
    // (и по состоянию бросающего в итоге редактора): внутри неё усиление круга
    // получает ровно одна (первая) ветка.
    const branches: {
      gate?: TargetHpGate;
      typeGate?: CreatureCategory;
      statusGate?: string;
      selfStatusGate?: string;
      formula: string;
      scalingGroup: number;
    }[] = [];

    let scalingGroup = 0;

    // Вид блоков проставляется ДО ветвления: ветка по состоянию или хитам
    // вырезает слагаемые, и кость без токена потеряла бы тип
    // (`3к6+3@dmg.force + 2к6@dmg.force@target.status.prone`)
    const typedFormula = spreadKindTokens(part.formula, Boolean(part.type));

    for (const selfBranch of buildSelfStatusBranches(typedFormula, options)) {
      for (const hpBranch of buildTargetHpBranches(
        selfBranch.formula,
        targetIsFull,
      )) {
        // Состояние цели сверяется при нанесении урона — ветками с гейтом и у
        // единой цели: на момент удара оно надёжнее, чем при броске
        for (const statusBranch of splitByTargetStatus(hpBranch.formula)) {
          const typeBranches: TargetTypeBranch[] = hasSingleTarget
            ? [
                {
                  formula: applyTargetTypeConditionals(
                    statusBranch.formula,
                    options.targetType,
                  ),
                },
              ]
            : splitByTargetTypeGate(statusBranch.formula);

          for (const typeBranch of typeBranches) {
            branches.push({
              gate: hpBranch.gate,
              typeGate: typeBranch.typeGate,
              statusGate: statusBranch.status,
              selfStatusGate: selfBranch.selfStatusGate,
              formula: typeBranch.formula,
              scalingGroup,
            });
          }
        }

        scalingGroup += 1;
      }
    }

    for (const branch of branches) {
      if (branch.formula.trim().length === 0) {
        continue;
      }

      const segments = splitFormulaByDamageType(branch.formula, part.type);

      for (const segment of segments) {
        const resolved = resolveFormula(segment.formula);

        if (resolved.trim().length === 0) {
          continue;
        }

        result.push({
          formula: resolved,
          type: segment.healing ? undefined : segment.type,
          types: segment.healing ? undefined : segment.types,
          ...(segment.typeChoice ? { typeChoice: segment.typeChoice } : {}),
          isHealing: segment.healing !== undefined,
          healTemp: segment.healing === 'temp' || undefined,
          target: part.target ?? 'selected',
          requiresDamage: part.requiresDamage ?? false,
          targetGate: branch.gate,
          targetTypeGate: branch.typeGate,
          ...(branch.statusGate ? { targetStatusGate: branch.statusGate } : {}),
          ...(branch.selfStatusGate
            ? { selfStatusGate: branch.selfStatusGate }
            : {}),
          applySlotScaling: false,
        });

        segmentMeta.push({
          partIndex,
          scalingGroup: branch.scalingGroup,
          isHealing: segment.healing !== undefined,
        });
      }
    }
  }

  if (options.assignScaling) {
    assignSlotScaling(result, segmentMeta);
  }

  return result;
}

/**
 * Помечает части-получатели усиления высших кругов (слот-скейлинг).
 *
 * Получатель — первая часть, породившая урон-сегмент; в каждой её ветке ПО
 * ХИТАМ помечается первый урон-сегмент (к цели применяется только одна такая
 * ветка — двойного усиления нет). Типовые ветки внутри одной ветки по хитам
 * НЕ взаимоисключающие, поэтому усиление достаётся только первой из них.
 *
 * Если урон-сегментов нет вообще (чисто лечащее заклинание, напр. «Лечение
 * ран») — усиление достаётся первому лечащему сегменту каждой ветки первой
 * части, иначе апкаст лечения терялся бы.
 *
 * @param result - развёрнутые части (мутируются: applySlotScaling)
 * @param segmentMeta - метаданные сегментов (параллельны result)
 */
function assignSlotScaling(
  result: ResolvedDamagePartInput[],
  segmentMeta: {
    partIndex: number;
    scalingGroup: number;
    isHealing: boolean;
  }[],
): void {
  const hasDamageSegment = segmentMeta.some((meta) => !meta.isHealing);

  const recipientMeta = segmentMeta.find(
    (meta) => !hasDamageSegment || !meta.isHealing,
  );

  if (!recipientMeta) {
    return;
  }

  const markedBranches = new Set<number>();

  for (const [index, meta] of segmentMeta.entries()) {
    if (meta.partIndex !== recipientMeta.partIndex) {
      continue;
    }

    if (hasDamageSegment && meta.isHealing) {
      continue;
    }

    if (markedBranches.has(meta.scalingGroup)) {
      continue;
    }

    markedBranches.add(meta.scalingGroup);
    result[index].applySlotScaling = true;
  }
}

/**
 * Разворачивает формулы бонус-урона из Active Effects в готовые к броску части.
 *
 * Вход — формулы костей из `collectBonusDamageFormulas` (effectPipeline),
 * напр. «2к6@dmg.fire@target.full». Логика веток/сегментов повторяет
 * {@link resolveDamagePartsForCast}:
 * 1. `@target.*` — гейт на слагаемое: при известном состоянии цели остаётся
 *    одна ветка, при неизвестном — обе с `targetGate` (per-target фильтр
 *    в оркестраторе);
 * 2. `@dmg.<type>` разносит формулу на типизированные сегменты
 *    ({@link splitFormulaByDamageType}); сегменты без токена получают
 *    `defaultType` (для оружия — его тип урона);
 * 3. остальные @-переменные разрешает переданный `resolveFormula`.
 *
 * Бонус-части не лечат, идут текущей цели и не получают слот-скейлинг.
 * Отложенный гейт условия change (`conditionGate`, см. {@link BonusDamageFormula})
 * сводится с гейт-веткой токенов в один `targetGate` части
 * ({@link combineTargetGates}); несовместимые ветки отбрасываются.
 *
 * @param formulas - формулы бонус-урона из эффектов (с отложенными гейтами условий)
 * @param defaultType - тип урона для сегментов без токена @dmg
 * @param targetIsFull - состояние HP цели (undefined — неизвестно, ветки per-target)
 * @param resolveFormula - резолвер @-переменных сегмента (контекст вызова)
 * @param targetType - тип существа цели для `@target.type.*`; читается, только
 *   когда цель одна (`targetIsFull !== undefined`)
 * @param selfHasStatus - есть ли состояние у бросающего (`@self.status.*`);
 *   не задано — состояний нет
 * @returns массив разрешённых бонус-частей
 */
export function resolveBonusDamageParts(
  formulas: BonusDamageFormula[],
  defaultType: string | undefined,
  targetIsFull: boolean | undefined,
  resolveFormula: (subFormula: string) => string,
  targetType?: CreatureCategory,
  selfHasStatus: (status: string) => boolean = () => false,
): ResolvedDamagePartInput[] {
  const result: ResolvedDamagePartInput[] = [];

  const hasSingleTarget = targetIsFull !== undefined;

  for (const {
    formula: rawFormula,
    conditionGate,
    conditionTypeGate,
  } of formulas) {
    // Состояние бросающего бонус-урону известно так же, как основному броску
    // Вид блоков — до ветвления, как в `expandDamageParts`
    const typedFormula = spreadKindTokens(rawFormula, Boolean(defaultType));

    const hpBranches = buildTargetHpBranches(
      applyStatusConditionals(typedFormula, 'self', selfHasStatus),
      targetIsFull,
    );

    const branches: {
      gate?: TargetHpGate;
      typeGate?: CreatureCategory;
      statusGate?: string;
      formula: string;
    }[] = [];

    for (const hpBranch of hpBranches) {
      for (const statusBranch of splitByTargetStatus(hpBranch.formula)) {
        if (hasSingleTarget) {
          branches.push({
            gate: hpBranch.gate,
            statusGate: statusBranch.status,
            formula: applyTargetTypeConditionals(
              statusBranch.formula,
              targetType,
            ),
          });

          continue;
        }

        for (const typeBranch of splitByTargetTypeGate(statusBranch.formula)) {
          branches.push({
            gate: hpBranch.gate,
            typeGate: typeBranch.typeGate,
            statusGate: statusBranch.status,
            formula: typeBranch.formula,
          });
        }
      }
    }

    for (const branch of branches) {
      if (branch.formula.trim().length === 0) {
        continue;
      }

      const combined = combineTargetGates(conditionGate, branch.gate);

      if (combined === null) {
        continue;
      }

      const combinedType = combineTargetTypeGates(
        conditionTypeGate,
        branch.typeGate,
      );

      if (combinedType === null) {
        continue;
      }

      for (const segment of splitFormulaByDamageType(
        branch.formula,
        defaultType,
      )) {
        const resolved = resolveFormula(segment.formula);

        if (resolved.trim().length === 0) {
          continue;
        }

        result.push({
          formula: resolved,
          type: segment.healing ? undefined : segment.type,
          types: segment.healing ? undefined : segment.types,
          ...(segment.typeChoice ? { typeChoice: segment.typeChoice } : {}),
          isHealing: segment.healing !== undefined,
          healTemp: segment.healing === 'temp' || undefined,
          target: 'selected',
          requiresDamage: false,
          targetGate: combined.gate,
          targetTypeGate: combinedType.typeGate,
          ...(branch.statusGate ? { targetStatusGate: branch.statusGate } : {}),
          applySlotScaling: false,
        });
      }
    }
  }

  return result;
}

/**
 * Выбирает набор частей урона заговора по уровню заклинателя.
 *
 * Возвращает `parts` тира с наибольшим `level ≤ casterLevel`. Если тиров нет или
 * уровень заклинателя ниже первого тира — возвращает `null` (используются базовые
 * `spell.damageParts`). Авто-умножение кубиков по уровню отключено — масштабирование
 * заговора задаётся ТОЛЬКО явными тирами.
 *
 * @param spell - заклинание (заговор)
 * @param casterLevel - суммарный уровень заклинателя
 * @returns части активного тира или null (использовать базовые)
 */
export function pickCantripTierParts(
  spell: Spell,
  casterLevel: number,
): DamagePart[] | null {
  const tiers = spell.cantripScalingTiers;

  if (!tiers || tiers.length === 0) {
    return null;
  }

  const active = tiers
    .filter((tier) => tier.level <= casterLevel)
    .sort((first, second) => second.level - first.level)[0];

  return active ? active.parts : null;
}

/**
 * Части урона заклинания, которые реально бросаются у заклинателя данного
 * уровня: у заговора — части действующей ступени (они целиком заменяют
 * базовые), иначе — базовые `spell.damageParts`.
 *
 * Общая для каста и показа в листе: строка заговора должна показывать те же
 * кости, что катит бросок («2к8» с 5-го уровня, а не базовые «1к8»).
 *
 * @param spell - заклинание
 * @param casterLevel - суммарный уровень заклинателя
 * @returns части урона/лечения (может быть пустым)
 */
export function getEffectiveSpellDamageParts(
  spell: Spell,
  casterLevel: number,
): DamagePart[] {
  if (spell.level !== 0) {
    return getSpellDamageParts(spell);
  }

  return pickCantripTierParts(spell, casterLevel) ?? getSpellDamageParts(spell);
}

/**
 * Масштабирует формулу урона при усилении заклинания.
 *
 * Чистая функция, работающая с примитивами (без привязки к Spell).
 *
 * @param baseFormula - базовая формула урона
 * @param scalingDice - формула дополнительных кубиков за каждый круг (напр. "1к8")
 * @param spellLevel - базовый круг заклинания
 * @param castLevel - круг, из которого кастуется
 * @returns масштабированная формула урона
 */
export function scaleDamageFormula(
  baseFormula: string,
  scalingDice: string,
  spellLevel: number,
  castLevel: number,
): string {
  const levelDiff = castLevel - spellLevel;

  if (levelDiff <= 0) {
    return baseFormula;
  }

  const scalingMatch = scalingDice.match(DICE_FORMULA_REGEX);

  if (!scalingMatch) {
    const flatMatch = scalingDice.match(/^(\d+)/);

    if (flatMatch) {
      const flatValue = Number(flatMatch[1]) * levelDiff;

      return `${baseFormula} + ${flatValue}`;
    }

    return baseFormula;
  }

  const scalingCount = Number(scalingMatch[1]) * levelDiff;
  const scalingSeparator = scalingMatch[2];
  const scalingSides = scalingMatch[3];

  return `${baseFormula}+${scalingCount}${scalingSeparator}${scalingSides}`;
}

// ── Маппинг AoE ──────────────────────────────────────────────

// ── Лейблы для чата ──────────────────────────────────────────

/**
 * Состояние, которого спасбросок от заклинания позволяет избежать.
 *
 * Берётся у первого эффекта заклинания, который состояние накладывает:
 * спасбросок один, и «преимущество против отравления» с «преимуществом против
 * страха» на нём всё равно не сложить. Заклинание без состояния отдаёт
 * `undefined` — тогда бросок считается только по характеристике и магии.
 *
 * @param spell - заклинание
 * @returns ключ состояния либо `undefined`
 */
export function getSpellSaveCondition(spell: Spell): ConditionRef | undefined {
  const carrier = (spell.activeEffects ?? []).find(
    (effect) => effect.conditionKey,
  );

  return carrier?.conditionKey;
}

/**
 * Заклинания листа с одним потраченным зарядом заклинания: у заклинания с
 * откатом (врождённого, расового) заряд уменьшается, ниже нуля не уходит.
 * Список не меняется — возвращается новый. Один расчёт на лист персонажа,
 * горячую панель и заклинания существа.
 *
 * @param spells - заклинания листа
 * @param spellId - потраченное заклинание
 * @returns новый список заклинаний
 */
export function withSpentSpellUse(
  spells: readonly Spell[],
  spellId: string,
): Spell[] {
  return spells.map((entry) =>
    entry.id === spellId && entry.uses
      ? {
          ...entry,
          uses: { ...entry.uses, current: Math.max(0, entry.uses.current - 1) },
        }
      : entry,
  );
}
