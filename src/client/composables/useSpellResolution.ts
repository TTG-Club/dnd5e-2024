/**
 * Композабл для обработки результатов заклинания (фасад).
 *
 * Отвечает за:
 * - Определение целей (AoE шаблон или одиночная цель из targetStore)
 * - Спасброски целей: свои — автоматически или окном, чужие — запросом владельцу
 * - Применение урона с учётом результата спасброска (full / half / none)
 * - Отправку результатов в чат
 */
import type {
  ChatBlock,
  ChatBlockRow,
  ChatSendOptions,
  DiceGroupResult,
  DiceRollData,
  MeasurementTemplate,
  Scene,
  SceneEntity,
} from '@vtt/shared';
import type {
  ActiveEffect,
  AttackResult,
  AttackRollMode,
  DamageDefenseOutcome,
  DamageHit,
  DnDSceneEntity,
  GrantedCover,
  HpChangeDetail,
  ProjectileOutcome,
  SavingThrowResult,
  Spell,
} from '@vtt/shared/system/dnd.js';

import type { CoverChoice } from '../ui/actor/diceRollTypes';
import type { AttackRollSnapshot } from './attackRollSnapshot';
import type { ServerRollCarrier } from './serverRolls';
import type {
  AoeContext,
  RolledSpellDamagePart,
  SpellDamagePartInput,
  SpellResolutionContext,
  SpellTargetResult,
} from './spellResolutionShared';
import type {
  EffectSaveResults,
  TargetEffectsResult,
} from './useTargetEffectResolution';

import { useChatStore } from '@/stores/chatStore';
import { useDiceRollerStore } from '@/stores/diceRollerStore';
import { useProjectileStore } from '@/stores/projectileStore';
import { generateId, resolveGridCellSize } from '@vtt/shared';
import {
  applyDamageDefenses,
  applyHpChange,
  buildActionChatHeader,
  buildAttackChatBlock,
  buildAttackFormula,
  buildAttackLabel,
  buildChatTargetFields,
  buildDamageChatRowLabel,
  collectActiveEffects,
  damagePartIsHealing,
  describeSpellSaveSource,
  detectFormulaDamageType,
  evaluateDefensiveACBonus,
  formatDamageDefenseNote,
  formatDamageDefenseSuffix,
  formatHpChangeValue,
  formatProjectileOutcomeLine,
  getCoverBonus,
  getNaturalD20Roll,
  getShortDamageTypeLabel,
  getSpellDamageParts,
  getSpellPrimaryDamageType,
  getSpellSaveCondition,
  isDndSceneEntity,
  isEntityHpShownToPlayers,
  isSpellRoll,
  limitEntityHealing,
  listPartDamageTypeChoices,
  mergeAppliedEffects,
  pickLandedEffects,
  pickRowTarget,
  recordDamageHit,
  resolveActorStats,
  resolveAttackRoll,
  resolveAutoSaves,
  resolveCriticalDamageFormula,
  resolveEntityCurrentHp,
  resolveEntityMaxHp,
  resolveEntityTempHp,
  resolvePublicEntityName,
  resolveTargetDamageDefenses,
  scaleSaveDamage,
  settleDamageTypeChoices,
  SPELL_CHAT_ICON,
  spellHealsTempHp,
  spellIsHealing,
  toRollerFormula,
  withHpChangeDetail,
  withInitializedDuration,
  writeEntityHitPoints,
} from '@vtt/shared/system/dnd.js';

import {
  SPELL_NO_TARGETS_LABELS,
  SPELL_SUMMARY_LABELS,
} from '../ui/actor/constants';
import { refuseBrowserRoll } from './applyTimeRolls';
import { resolveAreaTargets } from './areaTargetChoice';
import { withAttackHeldEffects } from './attackRollSnapshot';
import { resolvePublicTargetName, toChatTarget } from './chatTargetNames';
import {
  buildCombatChatOptions,
  buildSpeakerChatOptions,
} from './damageChatMessage';
import { rollPaidDamageTypeChoices } from './damageTypeChoice';
import { changeEntityCombatState } from './entityCombatWrite';
import {
  buildTextVisibilityOptions,
  withContextVisibility,
  withRollVisibility,
} from './rollVisibility';
import { resolveAttackCover, resolveClientSceneCover } from './sceneCover';
import {
  pickServerRollIds,
  reportRollFailure,
  retryRefusedRoll,
  rollOnServer,
  runRollAction,
  sendExtraRollCards,
} from './serverRolls';
import {
  buildSaveDamageDefense,
  createSpellSaveCover,
  formatRolledPartLine,
  getPartKindLabel,
  getTargetSpellEffects,
  isSaveAbility,
  partPassesTargetGate,
  resolveAttackerIgnoredResistances,
  resolveContextTarget,
  withSpellActionId,
} from './spellResolutionShared';
import { settleCoverChoice } from './useAttackCover';
import { useSpellDamageWithParts } from './useSpellDamageWithParts';
import { useSpellSavingThrows } from './useSpellSavingThrows';
import {
  listEffectsWithOwnSave,
  targetEffectsCanLand,
  useTargetEffectResolution,
} from './useTargetEffectResolution';

// Реэкспорт публичных типов системы разрешения заклинаний
export type {
  RolledSpellDamagePart,
  SpellDamagePartInput,
  SpellTargetResult,
} from './spellResolutionShared';

/**
 * Контекст серии атак снарядов (атакующие снарядные заклинания: Мистический
 * заряд, Палящий луч). Каждый снаряд кидает СВОЙ бросок попадания против AC
 * своей цели; урон катается только за попавшие снаряды, крит удваивает кости
 * только своего снаряда. Режим броска (преимущество/помеха) — общий на серию,
 * выбирается один раз в DiceRollModal.
 */
export interface ProjectileAttackContext {
  /** Итоговый модификатор атаки заклинанием (включая доп. бонус из модалки) */
  attackModifier: number;
  /** Режим бросков атаки — общий для всех снарядов серии */
  rollMode: AttackRollMode;
  /** Бонусы по назначенным токенам, зафиксированные до расхода эффектов; каждый луч бросает их заново. */
  bonusDiceFormulasByTarget: ReadonlyMap<string, readonly string[]>;
  /** Укрытие из окна броска: у каждой цели по карте либо выбранное на всех */
  coverChoice?: CoverChoice;
  /** Тип атаки для условных бонусов к AC цели (напр. +2 КД от дальнобойных) */
  attackType: 'melee' | 'ranged';
  /**
   * Снимок броска атаки серии: стороны считаются с эффектами, которые
   * бросок израсходовал
   */
  attack?: AttackRollSnapshot;
}

/**
 * Решает ли спасбросок самого заклинания хоть что-то для этой цели.
 *
 * Нет — когда урона у каста нет, эффекты «на цель» есть, но ни один из них на
 * эту цель не ляжет (условие наложения, иммунитет к состоянию): «Ужасающий
 * облик» не заставляет бросать того, кто к нему уже невосприимчив. Заклинание
 * без эффектов спасбросок бросает как раньше: исход нужен ведущему.
 *
 * @param entity - цель
 * @param context - контекст заклинания
 * @returns `true`, если спасбросок цели нужен
 */
function targetNeedsSpellSave(
  entity: DnDSceneEntity,
  context: SpellResolutionContext,
): boolean {
  const { spell, damageTotal, spellSaveDC, casterId } = context;

  return (
    damageTotal > 0
    || getTargetSpellEffects(spell).length === 0
    || targetEffectsCanLand({ spell, entity, spellSaveDC, casterId })
  );
}

/**
 * Считает суммарный бонус-урон от эффектов для конкретной цели
 * (снарядный путь): per-target гейты по HP цели, спасбросок и защиты
 * по типу каждой части.
 *
 * @param entity - сущность-цель
 * @param bonusParts - брошенные бонус-части (значения общие на каст)
 * @param saveResult - результат спасброска цели (если был)
 * @param spell - заклинание: что даёт успех и его характеристика
 * @param context - контекст каста: заклинатель (какие сопротивления
 *   игнорирует его урон) и снимок броска атаки
 * @returns суммарный бонус-урон с учётом гейтов, спасброска и защит
 */
function computeBonusDamageForEntity(
  entity: DnDSceneEntity,
  bonusParts: RolledSpellDamagePart[],
  saveResult: SavingThrowResult | undefined,
  spell: Spell,
  context: Pick<SpellResolutionContext, 'casterId' | 'attack'>,
): number {
  let total = 0;

  const defense = buildSaveDamageDefense(entity, spell);

  const damageDefenses = resolveTargetDamageDefenses(
    entity,
    resolveAttackerIgnoredResistances(context.casterId, context.attack),
  );

  for (const part of bonusParts) {
    if (part.amount <= 0 || !partPassesTargetGate(part, entity)) {
      continue;
    }

    let partDamage = scaleSaveDamage(
      part.amount,
      spell.saveEffect,
      saveResult?.passed,
      defense,
    );

    if (part.type) {
      partDamage = applyDamageDefenses(
        partDamage,
        part.type,
        damageDefenses,
      ).finalDamage;
    }

    total += partDamage;
  }

  return total;
}

/**
 * Параметры отправки сводки заклинания: сводку урона лента чата отмечает
 * как сообщение боя, лечение и эффекты без урона идут обычным сообщением.
 * Подписывается сводка заклинателем, а не тем, чей токен выделен.
 *
 * @param spell - заклинание
 * @param casterId - заклинатель
 * @param blocks - оформление сводки блоками; нет — текст
 * @returns параметры сообщения
 */
function spellSummaryChatOptions(
  spell: Spell,
  casterId: string | undefined,
  blocks?: ChatBlock[],
): ChatSendOptions {
  const dealsDamage =
    !spellIsHealing(spell)
    && getSpellDamageParts(spell).some(
      (part) => !damagePartIsHealing(part) && Boolean(part.formula),
    );

  return dealsDamage
    ? buildCombatChatOptions(casterId, blocks)
    : {
        ...buildSpeakerChatOptions(casterId),
        ...(blocks && blocks.length > 0 ? { blocks } : {}),
      };
}

/** Лог-префикс разбора целей */
const RESOLUTION_LOG_PREFIX = '[SpellResolution] Ошибка обработки цели:';

/** Контекст разбора с запомненной видимостью каста */
type ResolutionContext = ReturnType<
  typeof withContextVisibility<SpellResolutionContext>
>;

/** Цель, чьи кубики уже брошены: осталось только применить */
interface PreparedTarget {
  entity: DnDSceneEntity;
  context: ResolutionContext;
  /** Урон или лечение после спасброска цели */
  amount: number;
  saveResult?: SavingThrowResult;
  /** Эффекты «на цель» и их урон */
  targetEffects: TargetEffectsResult;
  /** Бонус-части урона от эффектов заклинателя (снарядный путь) */
  bonusParts: RolledSpellDamagePart[];
  /** По цели попали критом (снарядный путь) */
  critical: boolean;
}

/** Что показать в сводке, кроме итогов целей */
interface SummaryDetails {
  /** Строки разбивки бонус-частей урона от эффектов */
  bonusPartLines?: string[];
  /** Чем объяснить пустой результат */
  emptyReason?: string;
  /** Броски каста, которых нет в итогах целей: урон снарядов */
  rolls?: readonly (DiceRollData | undefined)[];
}

/** Ничего на цель не легло */
const NO_TARGET_EFFECTS: TargetEffectsResult = {
  effects: [],
  bonusDamage: 0,
  defenseOutcome: 'normal',
  damageLines: [],
};

/** Луч серии атак до броска: чем и против чего */
interface SeriesBeam {
  attackFormula: string;
  targetAc: number;
  targetFlags: ReadonlySet<string>;
  /** Укрытие цели, уже учтённое в её КД */
  cover: GrantedCover | undefined;
}

/** Луч серии атак после броска попадания */
interface SeriesHit {
  attackRoll: DiceRollData;
  attackResult: AttackResult;
  /** Урон луча; нет — промах или у заклинания нет урона */
  damageFormula: string | undefined;
  /** Урон бонус-частей эффектов, в порядке частей */
  bonusFormulas: string[];
}

/**
 * Бросает бонус-части урона от эффектов. Тип на выбор здесь не спросить (окно
 * уже закрыто) — он выпадает, но часть не остаётся без типа.
 *
 * @param parts - бонус-части
 * @param label - чем действуют
 * @returns части с решённым типом и кости типов
 */
async function settleBonusPartTypes(
  parts: readonly SpellDamagePartInput[],
  label: string,
): Promise<{ parts: SpellDamagePartInput[]; rolls: DiceRollData[] }> {
  const types = await rollPaidDamageTypeChoices(
    listPartDamageTypeChoices(parts),
    label,
  );

  return {
    parts: settleDamageTypeChoices(parts, types.picks),
    rolls: types.rolls,
  };
}

/**
 * Брошенная бонус-часть урона для применения к цели.
 *
 * @param part - бонус-часть с решённым типом
 * @param formula - брошенная формула
 * @param rollData - бросок
 * @returns брошенная часть
 */
function buildRolledBonusPart(
  part: SpellDamagePartInput,
  formula: string,
  rollData: DiceRollData,
): RolledSpellDamagePart {
  return {
    amount: rollData.total,
    formula,
    values: rollData.dice.flatMap((group) => group.values),
    type: part.type,
    isHealing: false,
    target: 'selected',
    requiresDamage: false,
    targetGate: part.targetGate,
    targetTypeGate: part.targetTypeGate,
    targetStatusGate: part.targetStatusGate,
  };
}

/**
 * Бросок каста после расхода ячейки: отказ сервера его не теряет.
 *
 * @param formula - формула
 * @param label - чем действуют
 * @returns бросок
 */
function rollPaidFormula(
  formula: string,
  label: string,
): Promise<DiceRollData> {
  return retryRefusedRoll(() => rollOnServer(formula, label));
}

/**
 * Показывает кубики урона всех снарядов одной общей 3D-анимацией.
 *
 * @param label - чем действуют
 * @param formula - формула одного снаряда
 * @param rolls - броски урона снарядов и бонус-частей
 */
function animateProjectileDamage(
  label: string,
  formula: string,
  rolls: readonly DiceRollData[],
): void {
  const dice: DiceGroupResult[] = rolls.flatMap((roll) => roll.dice);

  if (dice.length > 0) {
    useDiceRollerStore().animateRoll({
      formula,
      total: rolls.reduce((sum, roll) => sum + roll.total, 0),
      dice,
      details: '',
      label,
    });
  }
}

/**
 * Композабл для обработки результатов заклинания.
 *
 * Использование:
 * ```ts
 * const { resolveSpellTargets } = useSpellResolution();
 * // После броска урона в DiceRollModal:
 * resolveSpellTargets({ spell, damageTotal, spellSaveDC, actors, socket }, aoeContext?);
 * ```
 */
export function useSpellResolution() {
  const chatStore = useChatStore();

  const {
    isRemoteRollTarget,
    resolveSavingThrowsForTargets,
    rollSavingThrowOrMiss,
  } = useSpellSavingThrows();

  const { resolveSpellDamageWithParts } = useSpellDamageWithParts();

  const { collectTargetEffects, resolveEffectSaves, rollEffectSaves } =
    useTargetEffectResolution();

  /**
   * Применяет урон и эффекты к одной сущности.
   *
   * @param entity - сущность-цель
   * @param damage - количество урона
   * @param damageType - тип урона (для сопротивлений)
   * @param isHealing - является ли лечением
   * @param effectsToApply - эффекты для наложения (если есть)
   * @param options - дополнительные параметры применения
   * @param options.extraDamageAfterDefenses - доп. урон, уже учитывающий защиты
   *   цели (бонус-части снарядного пути — у них свои типы/защиты); добавляется
   *   после применения защит к основному урону, в тот же HP-апдейт
   * @param options.healTemp - лечение временными ХП (`@heal.temp`): вместо
   *   прибавления к текущим хитам применяется правило «берётся большее»
   * @param options.hit - крит и кто бил — для событий урона цели
   * @param options.attack - снимок броска атаки: защиты цели считаются с
   *   эффектами, которые бросок израсходовал
   * @returns результат применения
   */
  function applyResultsToEntity(
    entity: DnDSceneEntity,
    damage: number,
    damageType: string | undefined,
    isHealing: boolean,
    effectsToApply: ActiveEffect[] | undefined,
    options: {
      extraDamageAfterDefenses?: number;
      healTemp?: boolean;
      hit?: Omit<DamageHit, 'amount' | 'types'>;
      attack?: AttackRollSnapshot;
    } = {},
  ): {
    hpBefore: number;
    hpAfter: number;
    hpChange: HpChangeDetail;
    finalDamage: number;
    tempHpGained: number;
    defenseOutcome: DamageDefenseOutcome;
    appliedEffects: string[];
  } {
    const extraDamageAfterDefenses = options.extraDamageAfterDefenses ?? 0;
    const healTemp = options.healTemp ?? false;

    /**
     * Исход по цели: хиты, защиты и наложенные эффекты. Считается от той
     * сущности, которую получает: при записи — от свежей, из мира.
     *
     * @param target - цель
     * @returns новая копия цели и итог для сводки
     */
    function settleTarget(target: DnDSceneEntity) {
      const hpBefore = resolveEntityCurrentHp(target);
      const maxHp = resolveEntityMaxHp(target);

      let finalDamage = damage;
      let defenseOutcome: DamageDefenseOutcome = 'normal';

      // Учитываем защиты цели: иммунитет (урон 0), сопротивление (½), уязвимость (×2)
      if (!isHealing && damageType) {
        const defenseResult = applyDamageDefenses(
          damage,
          damageType,
          // Хиты — свежей цели, защиты — её же с эффектами, которые
          // израсходовал бросок этой атаки
          resolveTargetDamageDefenses(
            withAttackHeldEffects(target, options.attack),
            resolveAttackerIgnoredResistances(
              options.hit?.sourceId,
              options.attack,
            ),
          ),
        );

        finalDamage = defenseResult.finalDamage;
        defenseOutcome = defenseResult.outcome;
      }

      if (!isHealing) {
        finalDamage += extraDamageAfterDefenses;
      }

      const tempBefore = resolveEntityTempHp(target);

      // Запрет лечения: «не может восстанавливать хиты» / «временные хиты»
      const healing = limitEntityHealing(target, {
        hitPoints: isHealing && !healTemp ? finalDamage : 0,
        temporary: isHealing && healTemp ? finalDamage : 0,
      });

      // Урон сначала снимает временные ХП (правило 5e), лечение их не трогает;
      // @heal.temp не лечит текущие хиты — даёт временные (ниже)
      const hpChange = applyHpChange({
        hpBefore,
        maxHp,
        tempBefore,
        damage: isHealing ? 0 : finalDamage,
        heal: healing.hitPoints,
      });

      // @heal.temp: временные ХП не суммируются с имеющимися — берётся большее
      const tempAfter = Math.max(hpChange.tempAfter, healing.temporary);

      const hpAfter = hpChange.hpAfter;

      // Deep clone сущности для отправки через сокет.
      // Shallow spread теряет вложенные свойства Vue reactive proxy.
      const updatedEntity: DnDSceneEntity = JSON.parse(JSON.stringify(target));

      writeEntityHitPoints(updatedEntity, {
        current: hpAfter,
        temp: tempAfter,
      });

      if (!isHealing) {
        recordDamageHit(updatedEntity, {
          critical: false,
          ...options.hit,
          amount: hpBefore + tempBefore - hpAfter - tempAfter,
          taken: Math.max(0, finalDamage),
          types: damageType ? [damageType] : [],
        });
      }

      const appliedEffects: string[] = [];

      if (effectsToApply && effectsToApply.length > 0) {
        // Один и тот же статус не стакается (5e 2024): действует самый сильный
        // по кругу каста, при равной силе — самый недавний; разные складываются.
        const instantiated = effectsToApply.map((effect): ActiveEffect =>
          withInitializedDuration(
            { ...effect, id: generateId('effect'), origin: 'spell' },
            refuseBrowserRoll,
          ),
        );

        updatedEntity.activeEffects = mergeAppliedEffects(
          updatedEntity.activeEffects ?? [],
          instantiated,
        );

        // Отброшенный более сильным одноимённым в карточку не попадает
        for (const effect of pickLandedEffects(
          updatedEntity.activeEffects,
          instantiated,
        )) {
          appliedEffects.push(effect.name);
        }
      }

      return {
        updatedEntity,
        outcome: {
          hpBefore,
          hpAfter,
          hpChange: {
            hpBefore,
            hpAfter,
            tempBefore,
            tempAfter,
            isPublic: isEntityHpShownToPlayers(target),
          },
          finalDamage,
          tempHpGained: Math.max(0, tempAfter - hpChange.tempAfter),
          defenseOutcome,
          appliedEffects,
        },
      };
    }

    let settled: ReturnType<typeof settleTarget> | undefined;

    // Боевым каналом, а НЕ полной заменой сущности: цель почти всегда чужая, а
    // замену целиком сервер принимает только от владельца и ГМа. Цель
    // перечитывается в момент записи: между подтверждением броска и записью
    // бывает ожидание спасброска, и копия из списка устарела бы
    changeEntityCombatState(entity.id, (current) => {
      settled = settleTarget(current);

      return settled.updatedEntity;
    });

    // Записи не было (соединение, цель исчезла) — сводка всё равно нужна
    return (settled ?? settleTarget(entity)).outcome;
  }

  /**
   * Бросает всё, что нужно одной цели: спасбросок заклинания и эффектов, урон
   * эффектов и то, что они считают при наложении. Цель не меняется — применяет
   * {@link applyPreparedTarget}, когда брошены кубики всех целей.
   *
   * @param entity - сущность-цель
   * @param context - контекст заклинания
   * @param options - необязательные части обработки
   * @param options.bonusParts - бонус-части урона от эффектов (снарядный путь);
   *   применяются той же записью HP с собственными гейтами/защитами
   * @param options.saveResult - уже разрешённый спасбросок цели (окном или
   *   запросом её владельцу). Без него спасбросок катается здесь же
   * @param options.effectSaves - уже разрешённые спасброски эффектов со своим
   *   `applySave`. Без них они катаются здесь же, автоматически
   * @param options.critical - по цели попали критом (снарядный путь)
   * @returns цель, готовая к применению; `null` — спасбросок бросить не вышло,
   *   и цель выпадает
   */
  async function prepareTarget(
    entity: DnDSceneEntity,
    context: ResolutionContext,
    options: {
      bonusParts?: RolledSpellDamagePart[];
      saveResult?: SavingThrowResult;
      effectSaves?: EffectSaveResults;
      critical?: boolean;
    } = {},
  ): Promise<PreparedTarget | null> {
    const { spell, damageTotal, spellSaveDC } = context;

    let amount = damageTotal;
    let saveResult = options.saveResult ?? null;

    // Спасбросок (проверка `!== 'none'` сужает saveType до AbilityType). Цель,
    // которой каст ничего не несёт, его не бросает
    if (spell.saveType !== 'none' && targetNeedsSpellSave(entity, context)) {
      saveResult ??= await rollSavingThrowOrMiss({
        entity,
        ability: spell.saveType,
        dc: spellSaveDC,
        againstCondition: getSpellSaveCondition(spell),
        againstSpell: isSpellRoll(spell),
        sourceEntityId: context.casterId,
        sourceName: spell.name,
        ...describeSpellSaveSource(spell),
        cover: createSpellSaveCover(context)(entity.id, spell.saveType),
        visibility: context.visibility,
      });

      if (!saveResult) {
        return null;
      }

      amount = scaleSaveDamage(
        damageTotal,
        spell.saveEffect,
        saveResult.passed,
        buildSaveDamageDefense(entity, spell),
      );
    }

    // Эффекты на цель — тем же разбором, что и многочастный путь: свой
    // спасбросок эффекта, его урон, иммунитет и Сл источника
    const effectInput = {
      spell,
      entity,
      spellSaveDC,
      casterId: context.casterId,
      areaTemplate: context.areaTemplate,
      visibility: context.visibility,
      // Гейт `requiresDamage` у частей эффекта: добивающая часть катается
      // только по цели, которой урон действительно достался
      damageDealt: amount > 0,
    };

    const effectSaves =
      options.effectSaves ?? (await rollEffectSaves(effectInput));

    return {
      entity,
      context,
      amount,
      ...(saveResult ? { saveResult } : {}),
      // Спасброски эффектов не брошены — эффекты не ложатся, а урон остаётся
      targetEffects: effectSaves
        ? await collectTargetEffects(
            effectInput,
            saveResult ?? undefined,
            effectSaves,
          )
        : NO_TARGET_EFFECTS,
      bonusParts: options.bonusParts ?? [],
      critical: options.critical ?? false,
    };
  }

  /**
   * Применяет урон, лечение и эффекты к цели. Синхронно: все кубики каста уже
   * брошены.
   *
   * @param prepared - цель с выпавшим
   * @returns результат обработки цели
   */
  function applyPreparedTarget(prepared: PreparedTarget): SpellTargetResult {
    const { entity, context, saveResult, targetEffects } = prepared;
    const { spell } = context;
    const isHealingSpell = spellIsHealing(spell);

    // @heal.temp в базовой части: лечение временными ХП (правило «большее»)
    const healsTempHp = spellHealsTempHp(spell);

    // Бонус-урон от эффектов: гейты по HP цели оцениваются ДО записи HP,
    // к лечащим заклинаниям бонус-урон не применяется
    const bonusDamage = isHealingSpell
      ? 0
      : computeBonusDamageForEntity(
          entity,
          prepared.bonusParts,
          saveResult,
          spell,
          context,
        ) + targetEffects.bonusDamage;

    const damageResult = applyResultsToEntity(
      entity,
      prepared.amount,
      // `overrideDamageType` — у заклинаний с выбором стихии
      context.overrideDamageType ?? getSpellPrimaryDamageType(spell),
      isHealingSpell,
      targetEffects.effects.length > 0 ? targetEffects.effects : undefined,
      {
        extraDamageAfterDefenses: bonusDamage,
        healTemp: healsTempHp,
        hit: {
          critical: prepared.critical,
          sourceId: context.casterId,
          ...(context.actionId ? { actionId: context.actionId } : {}),
        },
        attack: context.attack,
      },
    );

    return {
      actorName: entity.name,
      actorId: entity.id,
      saveRoll: saveResult?.roll,
      saveModifier: saveResult?.modifier,
      savePassed: saveResult?.passed,
      damageApplied: damageResult.finalDamage,
      hpBefore: damageResult.hpBefore,
      hpAfter: damageResult.hpAfter,
      hpChange: damageResult.hpChange,
      tempHpGained: healsTempHp ? damageResult.tempHpGained : undefined,
      defenseOutcome: damageResult.defenseOutcome,
      appliedEffects: damageResult.appliedEffects,
      ...pickServerRollIds([...targetEffects.damageLines, targetEffects]),
    };
  }

  /**
   * Форматирует изменение HP цели для сводки: урон, лечение или временные ХП
   * (`@heal.temp` — у результата заполнен `tempHpGained`).
   *
   * @param isHealing - является ли каст лечением
   * @param result - результат обработки цели
   * @returns строка вида «-5 HP», «+7 HP» или «+10 врем. HP»
   */
  function formatTargetHpChange(
    isHealing: boolean,
    result: SpellTargetResult,
  ): string {
    if (!isHealing) {
      return `-${result.damageApplied} HP`;
    }

    if (result.tempHpGained !== undefined) {
      return `+${result.tempHpGained} врем. HP`;
    }

    return `+${result.hpAfter - result.hpBefore} HP`;
  }

  /**
   * Изменение хитов цели для строки блока сводки: значение и его цвет.
   *
   * @param isHealing - является ли каст лечением
   * @param result - результат обработки цели
   * @returns значение («−5 HP», «+7 HP», «+10 врем. HP») и цвет
   */
  function formatSpellTargetHpValue(
    isHealing: boolean,
    result: SpellTargetResult,
  ): Pick<ChatBlockRow, 'value' | 'accent'> {
    if (!isHealing) {
      return formatHpChangeValue(result.damageApplied);
    }

    return result.tempHpGained === undefined
      ? formatHpChangeValue(result.hpAfter - result.hpBefore, {
          isHealing: true,
        })
      : formatHpChangeValue(result.tempHpGained, {
          isHealing: true,
          healTemp: true,
        });
  }

  /**
   * Строит структурированное сообщение для сводки заклинания в чате.
   *
   * @param spell - заклинание
   * @param results - массив результатов по целям
   * @param bonusPartLines - строки разбивки бонус-частей урона
   */
  function buildSpellSummaryMessage(
    spell: Spell,
    results: SpellTargetResult[],
    bonusPartLines: string[] = [],
  ): string {
    const lines: string[] = [spell.name];

    // Собираем все типы урона и лечения из частей заклинания
    const parts = getSpellDamageParts(spell);

    const hasHealing =
      parts.some((part) => damagePartIsHealing(part)) || spellIsHealing(spell);

    const damageTypes = [
      ...new Set(
        parts
          .filter((part) => !damagePartIsHealing(part) && part.formula)
          .map((part) => part.type ?? detectFormulaDamageType(part.formula))
          .filter((damageType): damageType is string => !!damageType),
      ),
    ];

    const kinds: string[] = [];

    if (damageTypes.length > 0) {
      const labels = damageTypes
        .map((damageType) => getShortDamageTypeLabel(damageType))
        .filter(Boolean);

      const typeSuffix = labels.length > 0 ? ` (${labels.join(', ')})` : '';

      kinds.push(`Урон${typeSuffix}`);
    }

    if (hasHealing) {
      kinds.push('Лечение');
    }

    if (kinds.length > 0) {
      lines.push(kinds.join(' + '));
    }

    // Бонус-части
    for (const partLine of bonusPartLines) {
      lines.push(`Бонус-урон: ${partLine}`);
    }

    // Результаты по целям
    for (const result of results) {
      const hpChange = formatTargetHpChange(spellIsHealing(spell), result);

      // Запасной текст получают все — скрытое имя цели в него не идёт
      let line = `→ ${resolvePublicTargetName(result.actorId, result.actorName)}: ${hpChange}`;

      line += formatDamageDefenseSuffix(result.defenseOutcome);

      if (result.appliedEffects && result.appliedEffects.length > 0) {
        line += ` [${result.appliedEffects.join(', ')}]`;
      }

      lines.push(line);

      for (const projectile of result.projectiles ?? []) {
        lines.push(formatProjectileOutcomeLine(projectile));
      }
    }

    return lines.join('\n');
  }

  /**
   * Оформление сводки заклинания блоком карточки чата — тем же, что у урона
   * атаки: над блоком название заклинания, в шапке вид урона или лечения, под
   * ней цели — имя и изменение хитов. Наложенные эффекты видны сразу, защита
   * цели и снаряды — в подробностях строки. Заклинание без урона и лечения
   * называет в шапке само себя.
   *
   * @param spell - заклинание
   * @param results - результаты по целям
   * @param bonusPartLines - строки разбивки бонус-частей урона
   * @returns блоки для сообщения чата
   */
  function buildSpellSummaryBlocks(
    spell: Spell,
    results: SpellTargetResult[],
    bonusPartLines: string[] = [],
  ): ChatBlock[] {
    const isHealing = spellIsHealing(spell);

    const note = bonusPartLines
      .map((partLine) => `${SPELL_SUMMARY_LABELS.bonusDamagePrefix}${partLine}`)
      .join('\n');

    const damageTypes = [
      ...new Set(
        getSpellDamageParts(spell)
          .filter((part) => !damagePartIsHealing(part) && part.formula)
          .flatMap(
            (part) => part.type ?? detectFormulaDamageType(part.formula) ?? [],
          ),
      ),
    ];

    const hasResultKind = isHealing || damageTypes.length > 0;

    const rows = results.flatMap((result): ChatBlockRow[] => {
      const effects = result.appliedEffects?.join(', ');

      const rowTarget = pickRowTarget(
        toChatTarget(result.actorId, result.actorName),
        results.length,
      );

      // Заклинание без урона и лечения: итог цели — только наложенное на неё
      if (!hasResultKind) {
        return effects
          ? [
              {
                icon: SPELL_SUMMARY_LABELS.effectsIcon,
                name: SPELL_SUMMARY_LABELS.effects,
                ...buildChatTargetFields(rowTarget),
                note: effects,
              },
            ]
          : [];
      }

      const defenseNote = formatDamageDefenseNote(result.defenseOutcome);

      const detail = [
        ...(defenseNote ? [defenseNote] : []),
        ...(result.projectiles ?? []).map((projectile) =>
          formatProjectileOutcomeLine(projectile).trim(),
        ),
      ].join('\n');

      return [
        withHpChangeDetail(
          {
            ...buildDamageChatRowLabel(
              { isHealing, types: damageTypes },
              rowTarget,
            ),
            ...formatSpellTargetHpValue(isHealing, result),
            // Наложенное заклинанием — тоже итог: видно сразу
            ...(effects ? { note: effects } : {}),
            ...(detail ? { detail } : {}),
          },
          result.hpChange,
        ),
      ];
    });

    return [
      {
        ...buildActionChatHeader({
          name: spell.name,
          targets: results.map((result) =>
            toChatTarget(result.actorId, result.actorName),
          ),
          icon: SPELL_CHAT_ICON,
        }),
        ...(note ? { note } : {}),
        ...(rows.length > 0 ? { rows } : {}),
      },
    ];
  }

  /**
   * Пишет строку итога каста — тем, кому виден сам каст. Отметки, не вошедшие
   * в одну карточку (залп по толпе), досылаются следом.
   *
   * @param context - контекст каста
   * @param message - текст
   * @param blocks - оформление блоками
   * @param carriers - броски, вошедшие в итог
   */
  function sendSpellCard(
    context: ResolutionContext,
    message: string,
    blocks: ChatBlock[],
    carriers: readonly (ServerRollCarrier | undefined)[],
  ): void {
    const { spell, casterId } = context;
    const visibility = buildTextVisibilityOptions(context.visibility);

    chatStore.sendMessage(message, 'text', undefined, undefined, {
      ...spellSummaryChatOptions(spell, casterId, blocks),
      ...visibility,
      ...pickServerRollIds(carriers),
    });

    sendExtraRollCards(spell.name, carriers, (content, marks) => {
      chatStore.sendMessage(content, 'text', undefined, undefined, {
        ...buildSpeakerChatOptions(casterId),
        ...visibility,
        ...marks,
      });
    });
  }

  /**
   * Отправляет сводку по целям (AoE-путь или несколько снарядов).
   *
   * Пустой результат называет причину: у площади это промах шаблоном мимо всех,
   * у снарядов — нераспределённые цели, и одинаковое «нет целей» на оба случая
   * читалось бы как поломка заклинания.
   *
   * @param context - контекст каста
   * @param results - массив результатов по каждой цели
   * @param details - бонус-части, причина пустого итога и броски снарядов
   */
  function sendAoeSummary(
    context: ResolutionContext,
    results: SpellTargetResult[],
    details: SummaryDetails = {},
  ): void {
    const { spell } = context;

    if (results.length === 0) {
      const emptyReason =
        details.emptyReason ?? SPELL_NO_TARGETS_LABELS.emptyArea;

      // Причина — всё, что есть в этой карточке: её не убрать, как шум
      sendSpellCard(
        context,
        `${spell.name} — ${emptyReason}`,
        [{ icon: SPELL_CHAT_ICON, title: spell.name, note: emptyReason }],
        details.rolls ?? [],
      );

      return;
    }

    sendSpellCard(
      context,
      buildSpellSummaryMessage(spell, results, details.bonusPartLines),
      buildSpellSummaryBlocks(spell, results, details.bonusPartLines),
      [...(details.rolls ?? []), ...results],
    );
  }

  /**
   * Отправляет итог для single-target заклинания.
   *
   * @param context - контекст каста
   * @param result - результат цели
   */
  function sendSingleTargetSummary(
    context: ResolutionContext,
    result: SpellTargetResult,
  ): void {
    sendSpellCard(
      context,
      buildSpellSummaryMessage(context.spell, [result]),
      buildSpellSummaryBlocks(context.spell, [result]),
      [result],
    );
  }

  /**
   * Бросает кубики всех целей разом — одной просьбой, — и только потом
   * применяет: ответ сервера об одной цели не вклинивается между остальными.
   * Сбой одной цели не срывает остальные.
   *
   * @param targets - цели
   * @param prepare - кубики одной цели
   * @returns цели, готовые к применению, по местам; `null` — цель выпала
   */
  async function prepareTargetsTogether<Target>(
    targets: readonly Target[],
    prepare: (target: Target) => Promise<PreparedTarget | null>,
  ): Promise<(PreparedTarget | null)[]> {
    const settled = await Promise.allSettled(targets.map(prepare));

    return settled.map((outcome) => {
      if (outcome.status === 'fulfilled') {
        return outcome.value;
      }

      reportRollFailure(outcome.reason, RESOLUTION_LOG_PREFIX);

      return null;
    });
  }

  /**
   * Применяет брошенное к цели; сбой записи — исход одной цели, а не всех.
   *
   * @param prepared - цель с выпавшим; `null` — цель выпала
   * @returns итог цели либо `null`
   */
  function settlePreparedTarget(
    prepared: PreparedTarget | null,
  ): SpellTargetResult | null {
    if (!prepared) {
      return null;
    }

    try {
      return applyPreparedTarget(prepared);
    } catch (error) {
      reportRollFailure(error, RESOLUTION_LOG_PREFIX);

      return null;
    }
  }

  /**
   * Бросает кубики целей и применяет выпавшее одним шагом.
   *
   * @param targets - цели
   * @param prepare - кубики одной цели
   * @returns итоги удавшихся целей в порядке целей
   */
  async function processTargetsTogether(
    targets: readonly DnDSceneEntity[],
    prepare: (entity: DnDSceneEntity) => Promise<PreparedTarget | null>,
  ): Promise<SpellTargetResult[]> {
    const prepared = await prepareTargetsTogether(targets, prepare);

    return prepared.flatMap((target) => settlePreparedTarget(target) ?? []);
  }

  /**
   * Разрешает спасброски целей ПАЧКОЙ и применяет к ним результат.
   *
   * Цель под чужим владением бросает у себя — по запросу владельцу; своя
   * бросает окном или автоматически. Запросы уходят параллельно, поэтому
   * пятеро задетых площадью игроков бросают разом, а не в очередь.
   *
   * Туда же — спасброски эффектов со своим `applySave`: у заклинания без
   * собственного спасброска их всё равно бросает цель.
   *
   * Отмена (закрытое окно, отказ, истёкший срок) сворачивает эту пачку
   * целиком: ни одна её цель не тронута — спасброски все берутся ДО первого
   * применения. Авто-цели, разобранные фазой раньше, при этом остаются
   * применёнными: их HP записано до начала пачки.
   *
   * @param targets - цели, чей спасбросок разрешается снаружи
   * @param context - контекст заклинания
   * @param sendSummaryAfter - отправлять ли сводку после применения
   * @returns промис с результатами применённых целей
   */
  async function processTargetsWithResolvedSaves(
    targets: DnDSceneEntity[],
    context: ResolutionContext,
    sendSummaryAfter: boolean,
  ): Promise<SpellTargetResult[]> {
    const { spell, spellSaveDC } = context;

    // Спасбросок самого заклинания — пачкой; у заклинания без спасброска его
    // нет, и в пачку цели попали ради спасбросков эффектов
    const saveAbility = isSaveAbility(spell.saveType) ? spell.saveType : null;

    // Спрашивают только тех, кому спасбросок что-то решает
    const saveTargets = targets.filter((entity) =>
      targetNeedsSpellSave(entity, context),
    );

    const askedIds = new Set(saveTargets.map((entity) => entity.id));
    const saveCover = createSpellSaveCover(context);

    const saves = saveAbility
      ? await resolveSavingThrowsForTargets(
          saveTargets.map((entity) => ({
            entity,
            ability: saveAbility,
            dc: spellSaveDC,
            againstCondition: getSpellSaveCondition(spell),
            againstSpell: isSpellRoll(spell),
            sourceEntityId: context.casterId,
            sourceName: spell.name,
            ...describeSpellSaveSource(spell),
            cover: saveCover(entity.id, saveAbility),
            visibility: context.visibility,
          })),
        )
      : null;

    const resolvedSaves = new Map<string, SavingThrowResult>();
    const resolvedEffectSaves = new Map<string, EffectSaveResults>();

    /**
     * Цели без результата спасброска: отказ адресата или своего окна, снятый
     * запрос, истёкший срок, незнакомый ответ, «некому ответить». Цепочка по
     * ним прерывается — ни урона, ни эффектов. Остальные цели получают свои
     * исходы: исход на цель, а не «всё или ничего». Строку о причине в чат
     * уже написал разбор спасброска (`resolveSavingThrowsForTargets`)
     */
    const declinedIds = new Set<string>();

    for (const entity of targets) {
      const saveResult = saves?.get(entity.id);

      if (saves && askedIds.has(entity.id) && !saveResult) {
        declinedIds.add(entity.id);

        continue;
      }

      const effectSaves = await resolveEffectSaves({
        spell,
        entity,
        spellSaveDC,
        casterId: context.casterId,
        areaTemplate: context.areaTemplate,
        visibility: context.visibility,
      });

      if (!effectSaves) {
        declinedIds.add(entity.id);

        continue;
      }

      if (saveResult) {
        resolvedSaves.set(entity.id, saveResult);
      }

      resolvedEffectSaves.set(entity.id, effectSaves);
    }

    const results = await processTargetsTogether(
      targets.filter((entity) => !declinedIds.has(entity.id)),
      (entity) =>
        prepareTarget(entity, context, {
          saveResult: resolvedSaves.get(entity.id),
          effectSaves: resolvedEffectSaves.get(entity.id),
        }),
    );

    // Единственная цель (single-target) — одиночная сводка вместо общей
    if (targets.length === 1 && results.length === 1) {
      sendSingleTargetSummary(context, results[0]);
    } else if (sendSummaryAfter && results.length > 0) {
      sendAoeSummary(context, results);
    }

    return results;
  }

  /**
   * Главная функция: обрабатывает все цели заклинания.
   *
   * Для AoE: находит токены в шаблоне, кидает спасы, применяет урон.
   * Для single-target: берёт цель из targetStore, кидает спас, применяет урон.
   *
   * Спасбросок цели под чужим владением кидает её владелец (запрос ядра), у
   * своей цели с `autoSaves: false` открывается окно, у остальных бросок идёт
   * автоматически. Первые два случая асинхронны и разбираются пачкой.
   *
   * @param rawContext - контекст заклинания (spell, damageTotal, spellSaveDC, actors, socket)
   * @param aoeContext - контекст AoE (template, tokens, gridSize) — если есть шаблон
   * @param chosenTargets - цели, выбранные окном до каста; главнее выбранной цели
   * @returns промис: своим авто-целям урон уже нанесён; окна и запросы
   *   владельцам он не ждёт
   */
  async function resolveSpellTargets(
    rawContext: SpellResolutionContext,
    aoeContext?: AoeContext,
    chosenTargets?: readonly SceneEntity[],
  ): Promise<void> {
    const context = withContextVisibility(
      aoeContext
        ? { ...rawContext, areaTemplate: aoeContext.template }
        : rawContext,
      chatStore,
    );

    const { spell, actors } = context;

    /** У заклинания есть спасбросок — свой или у эффекта на цель */
    const hasSavingThrow =
      spell.saveType !== 'none' || listEffectsWithOwnSave(spell).length > 0;

    /**
     * Разрешать спасбросок снаружи надо, если он вообще есть И либо за цель
     * бросает другой (её владелец, а за существо мастера при касте игрока —
     * мастер), либо у неё выключены автоспасброски (нужно окно).
     *
     * @param entity - цель
     * @returns `true`, если цель уходит в асинхронную пачку
     */
    const needsResolvedSave = (entity: DnDSceneEntity): boolean =>
      hasSavingThrow
      && (isRemoteRollTarget(entity) || !resolveAutoSaves(entity));

    /**
     * Одна цель: своя авто-цель — сразу с одиночной сводкой, иначе
     * спасбросок окном или запросом владельцу.
     *
     * @param targetEntity - цель
     */
    const settleSingleTarget = async (
      targetEntity: DnDSceneEntity,
    ): Promise<void> => {
      if (needsResolvedSave(targetEntity)) {
        runRollAction(
          processTargetsWithResolvedSaves([targetEntity], context, true),
        );

        return;
      }

      const [result] = await processTargetsTogether([targetEntity], (entity) =>
        prepareTarget(entity, context),
      );

      if (result) {
        sendSingleTargetSummary(context, result);
      }
    };

    /**
     * Несколько целей: свои авто-цели — сразу, спасброски окнами и
     * запросами владельцам — одной пачкой.
     *
     * @param groupTargets - цели каста
     */
    const settleTargetGroup = async (
      groupTargets: DnDSceneEntity[],
    ): Promise<void> => {
      /** Свои цели с авто-спасброском: бросок и применение идут тут же */
      const localAutoTargets: DnDSceneEntity[] = [];

      /** Цели, чей спасбросок разрешается снаружи: окном или запросом владельцу */
      const resolvedSaveTargets: DnDSceneEntity[] = [];

      for (const entity of groupTargets) {
        if (needsResolvedSave(entity)) {
          resolvedSaveTargets.push(entity);
        } else {
          localAutoTargets.push(entity);
        }
      }

      // Фаза 1: спасброски окнами и запросами владельцам — одной пачкой:
      // адресаты бросают, пока сервер считает свои авто-цели
      if (resolvedSaveTargets.length > 0) {
        runRollAction(
          processTargetsWithResolvedSaves(
            resolvedSaveTargets,
            context,
            // сводку шлём там, только если своих авто-целей не было
            localAutoTargets.length === 0,
          ),
        );
      }

      // Фаза 2: свои авто-цели и сводка по ним. По остальным её отправит
      // пачка — после того, как все бросят
      if (localAutoTargets.length > 0) {
        const results = await processTargetsTogether(
          localAutoTargets,
          (entity) => prepareTarget(entity, context),
        );

        // Пусто — сервер не бросил ни одной цели: причину человек уже видел
        if (results.length > 0) {
          sendAoeSummary(context, results);
        }
      }
    };

    if (aoeContext) {
      // AoE: кого накрыл шаблон и кого из них задеть — общим правилом
      // области: без мёртвых, с выбором применившего, если он настроен.
      // Без выбора продолжение идёт сразу, с выбором — после ответа
      resolveAreaTargets(
        {
          source: spell,
          casterId: context.casterId,
          template: aoeContext.template,
          tokens: aoeContext.tokens,
          gridSize: aoeContext.gridSize,
          scene: aoeContext.scene,
          entities: actors,
        },
        (areaTargets) => runRollAction(settleTargetGroup(areaTargets)),
      );
    } else if (chosenTargets) {
      // Цели выбраны окном до каста («Удержание личности» ячейкой выше):
      // спасбросок и применение — каждой
      const validTargets = chosenTargets.filter(isDndSceneEntity);

      if (validTargets.length === 1) {
        await settleSingleTarget(validTargets[0]);
      } else if (validTargets.length > 1) {
        await settleTargetGroup(validTargets);
      }
    } else {
      // Single-target: цель каста — из сущностей разбора
      const targetEntity = resolveContextTarget(context);

      if (targetEntity) {
        // Пропускаем сущности без корректных данных системы
        if (!isDndSceneEntity(targetEntity)) {
          console.warn(
            `[SpellResolution] Сущность "${targetEntity.name}" (${targetEntity.id}) не имеет system.abilities — пропущена`,
          );

          return;
        }

        await settleSingleTarget(targetEntity);
      }
    }
  }

  /**
   * Серия атак снарядов: каждый снаряд кидает отдельный бросок попадания
   * против AC своей цели (с условными защитными бонусами и иммунитетом к
   * критам), урон катается только за попавшие снаряды, крит удваивает кости
   * только своего снаряда. Бонус-части урона от эффектов (напр. Hex) катаются
   * НА КАЖДОЕ попадание — со своими типами и защитами цели; крит удваивает и
   * их кости. Плоские добавки вида «+мод. ХАР» (Agonizing Blast) живут прямо
   * в формуле части урона снаряда и входят в каждый бросок автоматически.
   *
   * Броски атаки уходят в чат отдельными roll-сообщениями (как у оружия),
   * урон — одной общей 3D-анимацией и сводкой по целям (как у Волшебной
   * стрелы).
   *
   * @param context - контекст разрешения заклинания
   * @param options - параметры серии
   * @param options.attack - модификатор, режим и тип атаки
   * @param options.resolvedDamageFormula - формула урона ОДНОГО снаряда (с разрешёнными @-переменными)
   * @param options.scene - текущая сцена (для токенов распределения)
   * @param options.bonusDamageParts - бонус-части урона от эффектов (за каждое попадание)
   */
  async function resolveProjectileAttackSeries(
    context: ResolutionContext,
    options: {
      attack: ProjectileAttackContext;
      resolvedDamageFormula: string;
      scene: Scene | null;
      bonusDamageParts?: SpellDamagePartInput[];
    },
  ): Promise<void> {
    const projectileStore = useProjectileStore();

    if (!projectileStore.isActive) {
      return;
    }

    const assigned = projectileStore.assignedTargets;
    const { spell } = context;
    const { attack, resolvedDamageFormula, scene } = options;

    if (assigned.size === 0 || !scene) {
      projectileStore.stopTargeting();

      return;
    }

    // Стены и фишки готовятся один раз на всю серию
    const sceneCover = resolveClientSceneCover();
    const totalProjectiles = projectileStore.assignedProjectilesCount;

    /** Лучи серии по порядку: сквозной номер — место в списке */
    const beams: SeriesBeam[] = [];

    /** Цели серии: лучи каждой идут подряд */
    const seriesTargets: Array<{
      targetEntity: DnDSceneEntity;
      beams: SeriesBeam[];
    }> = [];

    for (const [tokenId, count] of assigned.entries()) {
      const sceneToken = scene.tokens.find((token) => token.id === tokenId);

      if (!sceneToken) {
        continue;
      }

      const targetEntity = context.actors.find(
        (actorEntry) => actorEntry.id === sceneToken.actorId,
      );

      // Цель без данных системы пропускается: считать по ней нечего
      if (!targetEntity || !isDndSceneEntity(targetEntity)) {
        continue;
      }

      // AC цели с условными защитными бонусами (напр. +2 КД от дальнобойных)
      // и флаги (иммунитет к критам) — per-target, как в targetStore
      const targetStats = resolveActorStats(targetEntity);

      const targetCover = resolveAttackCover(
        {
          attackerId: context.casterId,
          attackType: 'spell',
          target: { entityId: targetEntity.id, tokenId },
          ignoresCover: spell.ignoresCover,
        },
        sceneCover,
      );

      const cover = sceneCover
        ? settleCoverChoice(
            attack.coverChoice ?? 'auto',
            targetCover.degree,
            targetCover.ignored,
          )
        : undefined;

      const targetAc =
        targetStats.armorClass
        + evaluateDefensiveACBonus(collectActiveEffects(targetEntity), {
          attackType: attack.attackType,
        })
        + getCoverBonus(cover);

      const attackFormula = buildAttackFormula(
        attack.attackModifier,
        attack.rollMode,
        attack.bonusDiceFormulasByTarget.get(tokenId) ?? [],
      );

      const targetBeams = Array.from({ length: count }, (): SeriesBeam => ({
        attackFormula,
        targetAc,
        targetFlags: targetStats.activeFlags,
        cover,
      }));

      seriesTargets.push({ targetEntity, beams: targetBeams });
      beams.push(...targetBeams);
    }

    // Цели прочитаны — распределение снарядов больше не нужно. Дальше идёт
    // ожидание сервера, и завершение позже оборвало бы уже следующий каст
    projectileStore.stopTargeting();

    const [bonusTypes, attackRolls] = await Promise.all([
      settleBonusPartTypes(options.bonusDamageParts ?? [], spell.name),
      Promise.all(
        beams.map((beam) => rollPaidFormula(beam.attackFormula, spell.name)),
      ),
    ]);

    const bonusPartInputs = bonusTypes.parts;

    const hits = beams.map((beam, index): SeriesHit => {
      const attackRoll = attackRolls[index];

      const attackResult = resolveAttackRoll({
        total: attackRoll.total,
        attackModifier: attack.attackModifier,
        naturalRoll: getNaturalD20Roll(attackRoll),
        targetAc: beam.targetAc,
        targetFlags: beam.targetFlags,
      });

      const { isHit, isCriticalHit } = attackResult;

      return {
        attackRoll,
        attackResult,
        // Крит удваивает кости только этого снаряда
        damageFormula:
          isHit && resolvedDamageFormula
            ? resolveCriticalDamageFormula(resolvedDamageFormula, isCriticalHit)
            : undefined,
        // Бонус-части эффектов — отдельный бросок на каждое попадание. Вычет
        // из урона крит не удваивает: это не кости урона
        bonusFormulas: isHit
          ? bonusPartInputs.map((bonusPart) =>
              resolveCriticalDamageFormula(bonusPart.formula, isCriticalHit),
            )
          : [],
      };
    });

    // Урон всех попаданий — одной просьбой
    const [damageRolls, bonusRolls] = await Promise.all([
      Promise.all(
        hits.map((hit) =>
          hit.damageFormula
            ? rollPaidFormula(hit.damageFormula, spell.name)
            : undefined,
        ),
      ),
      Promise.all(
        hits.map((hit) =>
          Promise.all(
            hit.bonusFormulas.map((formula) =>
              rollPaidFormula(toRollerFormula(formula), spell.name),
            ),
          ),
        ),
      ),
    ]);

    let projectileNumber = 0;

    const seriesHits = seriesTargets.map(
      ({ targetEntity, beams: targetBeams }) => {
        const projectiles: ProjectileOutcome[] = [];
        const bonusParts: RolledSpellDamagePart[] = [];

        let damage = 0;
        let critical = false;

        for (const { attackFormula, cover } of targetBeams) {
          const { attackRoll, attackResult, damageFormula, bonusFormulas } =
            hits[projectileNumber];

          const damageRoll = damageRolls[projectileNumber];
          const beamBonusRolls = bonusRolls[projectileNumber];

          projectileNumber += 1;

          attackRoll.label = buildAttackLabel({
            weaponName:
              totalProjectiles > 1
                ? `${spell.name} (снаряд ${projectileNumber}/${totalProjectiles})`
                : spell.name,
            // Подпись получают все — скрытое имя цели в неё не идёт
            targetName: resolvePublicEntityName(targetEntity),
            result: attackResult,
          });

          attackRoll.block = buildAttackChatBlock({
            name: spell.name,
            targetName: targetEntity.name,
            targetEntityId: targetEntity.id,
            result: attackResult,
            attackKind: 'spell',
            cover,
            ...(totalProjectiles > 1
              ? {
                  note: `${SPELL_SUMMARY_LABELS.projectile} ${projectileNumber}/${totalProjectiles}`,
                }
              : {}),
          });

          // Бросок атаки выделяется всегда — и промах, и попадание без урона;
          // подписывается он заклинателем
          withRollVisibility(chatStore, context.visibility, () =>
            chatStore.sendMessage(
              attackFormula,
              'roll',
              attackRoll,
              undefined,
              buildCombatChatOptions(context.casterId),
            ),
          );

          if (!attackResult.isHit) {
            projectiles.push({ number: projectileNumber, damage: null });

            continue;
          }

          critical ||= attackResult.isCriticalHit;
          damage += damageRoll?.total ?? 0;

          bonusParts.push(
            ...beamBonusRolls.map((bonusRoll, bonusIndex) =>
              buildRolledBonusPart(
                bonusPartInputs[bonusIndex],
                bonusFormulas[bonusIndex],
                bonusRoll,
              ),
            ),
          );

          projectiles.push({
            number: projectileNumber,
            damage: damageRoll?.total ?? 0,
            formula: damageFormula,
            critical: attackResult.isCriticalHit,
          });
        }

        return { targetEntity, projectiles, bonusParts, damage, critical };
      },
    );

    // Спасброски и урон эффектов — по всем целям до первой записи
    const prepared = await prepareTargetsTogether(seriesHits, (hit) =>
      hit.projectiles.some((projectile) => projectile.damage !== null)
        ? prepareTarget(
            hit.targetEntity,
            { ...context, damageTotal: hit.damage },
            { bonusParts: hit.bonusParts, critical: hit.critical },
          )
        : Promise.resolve(null),
    );

    const results = seriesHits.flatMap(
      ({ targetEntity, projectiles }, index): SpellTargetResult[] => {
        const result = settlePreparedTarget(prepared[index]);

        // Промахи тоже идут строками: иначе номера снарядов под целью шли бы
        // с дырами и не сверялись с бросками атаки выше в чате
        if (result) {
          return [{ ...result, projectiles }];
        }

        // Цель выпала: её спасбросок не состоялся, и чат уже сказал об этом
        if (projectiles.some((projectile) => projectile.damage !== null)) {
          return [];
        }

        // Все снаряды по цели промахнулись — строка в сводке без записи HP
        const hpCurrent = resolveEntityCurrentHp(targetEntity);

        return [
          {
            actorName: targetEntity.name,
            actorId: targetEntity.id,
            damageApplied: 0,
            hpBefore: hpCurrent,
            hpAfter: hpCurrent,
            projectiles,
          },
        ];
      },
    );

    const summaryRolls = [
      ...damageRolls.filter((roll) => roll !== undefined),
      ...bonusRolls.flat(),
    ];

    animateProjectileDamage(spell.name, resolvedDamageFormula, summaryRolls);

    // Бонус-части показываем формулами «за каждое попадание»: значения у
    // каждого попадания свои и уже вошли в итог по целям
    const bonusPartLines = hits.some((hit) => hit.attackResult.isHit)
      ? bonusPartInputs.map(
          (bonusPart) =>
            `${bonusPart.formula} ${getPartKindLabel({
              isHealing: false,
              type: bonusPart.type,
            })} за каждое попадание`,
        )
      : [];

    sendAoeSummary(context, results, {
      bonusPartLines,
      emptyReason: SPELL_NO_TARGETS_LABELS.noTarget,
      rolls: [...summaryRolls, ...bonusTypes.rolls],
    });
  }

  /**
   * Автопопадающие снаряды (Волшебная стрела): урон каждого — своим броском.
   * Бонус-части эффектов катаются ОДИН раз на каст, как в области, и достаются
   * каждой задетой цели один раз, сколько бы снарядов в неё ни летело.
   *
   * @param context - контекст разрешения заклинания
   * @param options - параметры залпа
   * @param options.resolvedDamageFormula - формула урона ОДНОГО снаряда
   * @param options.scene - текущая сцена (для токенов распределения)
   * @param options.bonusDamageParts - бонус-части урона от эффектов
   */
  async function resolveAutoHitProjectiles(
    context: ResolutionContext,
    options: {
      resolvedDamageFormula: string;
      scene: Scene | null;
      bonusDamageParts?: SpellDamagePartInput[];
    },
  ): Promise<void> {
    const projectileStore = useProjectileStore();
    const { spell } = context;
    const { resolvedDamageFormula, scene } = options;

    if (!projectileStore.isActive) {
      return;
    }

    // Распределение читается до ожидания сервера и сразу закрывается:
    // завершение позже оборвало бы уже следующий каст
    const assigned = new Map(projectileStore.assignedTargets);

    projectileStore.stopTargeting();

    if (assigned.size === 0 || !scene) {
      return;
    }

    const volleys = [...assigned].flatMap(([tokenId, count]) => {
      const sceneToken = scene.tokens.find((token) => token.id === tokenId);

      const targetActor = context.actors.find(
        (actorEntry) => actorEntry.id === sceneToken?.actorId,
      );

      // Цель без данных системы пропускается: считать по ней нечего
      return targetActor && isDndSceneEntity(targetActor)
        ? [{ targetActor, count }]
        : [];
    });

    // Все кубики залпа — одной просьбой, до первой записи: иначе ответ сервера
    // о первой цели вклинился бы между уроном остальных. К лечащим заклинаниям
    // бонус-урон не применяется
    const bonusInputs = spellIsHealing(spell)
      ? []
      : (options.bonusDamageParts ?? []);

    const [bonusTypes, bonusRolls, volleyRolls] = await Promise.all([
      settleBonusPartTypes(bonusInputs, spell.name),
      Promise.all(
        bonusInputs.map((bonusPart) =>
          rollPaidFormula(toRollerFormula(bonusPart.formula), spell.name),
        ),
      ),
      Promise.all(
        volleys.map(({ count }) =>
          Promise.all(
            Array.from({ length: resolvedDamageFormula ? count : 0 }, () =>
              rollPaidFormula(resolvedDamageFormula, spell.name),
            ),
          ),
        ),
      ),
    ]);

    const rolledBonusParts = bonusTypes.parts.map((bonusPart, index) =>
      buildRolledBonusPart(bonusPart, bonusPart.formula, bonusRolls[index]),
    );

    const prepared = await prepareTargetsTogether(
      volleys.map(({ targetActor }, index) => ({
        targetActor,
        damage: volleyRolls[index].reduce((sum, roll) => sum + roll.total, 0),
      })),
      ({ targetActor, damage }) =>
        prepareTarget(
          targetActor,
          { ...context, damageTotal: damage },
          { bonusParts: rolledBonusParts },
        ),
    );

    // Номер снаряда сквозной по всем целям: «Снаряд 4» у второй цели
    let projectileNumber = 0;

    const results = prepared.flatMap((target, index): SpellTargetResult[] => {
      // Урон снарядов — строками под целью: одна сумма на цель не говорила,
      // сколько нанёс каждый
      const projectiles = volleyRolls[index].map((roll): ProjectileOutcome => {
        projectileNumber += 1;

        return {
          number: projectileNumber,
          damage: roll.total,
          formula: resolvedDamageFormula,
        };
      });

      const result = settlePreparedTarget(target);

      return result ? [{ ...result, projectiles }] : [];
    });

    const summaryRolls = [...volleyRolls.flat(), ...bonusRolls];

    animateProjectileDamage(spell.name, resolvedDamageFormula, summaryRolls);

    // Разбивка бонус-частей в сводке (нулевые и не прошедшие гейты
    // ни у одной цели — не показываем, чтобы не засорять чат)
    const bonusPartLines = rolledBonusParts
      .filter(
        (rolledPart) =>
          rolledPart.amount > 0
          && results.some((result) => {
            const entity = context.actors.find(
              (actorEntry) => actorEntry.id === result.actorId,
            );

            return entity && partPassesTargetGate(rolledPart, entity);
          }),
      )
      .map((rolledPart) => formatRolledPartLine(rolledPart));

    sendAoeSummary(context, results, {
      bonusPartLines,
      emptyReason: SPELL_NO_TARGETS_LABELS.noTarget,
      rolls: [...summaryRolls, ...bonusTypes.rolls],
    });
  }

  /**
   * Единая точка разрешения урона заклинания после броска кастера.
   *
   * Инкапсулирует общую логику обоих путей каста (хотбар-макрос и лист
   * персонажа): снаряды (каждый — отдельный бросок), AoE-шаблон или одиночная
   * цель. Вызывающий код отвечает за гейт (план каста движка,
   * `spellNeedsTargetResolution`), построение `context` и жизненный цикл
   * шаблона.
   *
   * @param rawContext - контекст разрешения (заклинание, урон, цели, сокет);
   *   без ключа применения разбор заводит свой
   * @param options - параметры каста (снаряды, формула, сцена, кэш шаблона)
   * @param options.hasProjectiles - многоснарядное заклинание (напр. Волшебная стрела)
   * @param options.resolvedDamageFormula - формула урона с подставленными @-переменными
   * @param options.scene - текущая сцена
   * @param options.cachedTemplate - кэшированный шаблон AoE (если заклинание с областью)
   * @param options.bonusDamageParts - бонус-части урона от Active Effects для
   *   снарядного пути: катаются один раз на каст и применяются каждой задетой
   *   цели (per-target гейты по HP, свои защиты по типу)
   * @param options.projectileAttack - серия атак снарядов: бросок попадания
   *   на каждый снаряд, урон только за попавшие (Мистический заряд)
   * @param options.targetEntities - цели, выбранные окном до каста; разбираются
   *   вместо выбранной цели
   */
  async function resolveSpellDamage(
    rawContext: SpellResolutionContext,
    options: {
      /** Многоснарядное заклинание (напр. Волшебная стрела) */
      hasProjectiles: boolean;
      /** Формула урона с подставленными @-переменными (для снарядов) */
      resolvedDamageFormula: string;
      /** Текущая сцена (для токенов и размера клетки) */
      scene: Scene | null;
      /** Кэшированный шаблон AoE (если заклинание с областью) */
      cachedTemplate?: MeasurementTemplate | null;
      /** Бонус-части урона от эффектов (снарядный путь, формулы разрешены) */
      bonusDamageParts?: SpellDamagePartInput[];
      /**
       * Серия атак снарядов (атакующие снарядные заклинания: Мистический
       * заряд, Палящий луч): бросок попадания на каждый снаряд, урон только
       * за попавшие. Без этого поля снаряды применяются авто-попаданием
       * (Волшебная стрела).
       */
      projectileAttack?: ProjectileAttackContext;
      /**
       * Цели, выбранные окном до каста («Удержание личности» ячейкой выше):
       * разбираются вместо выбранной цели
       */
      targetEntities?: readonly SceneEntity[];
    },
  ): Promise<void> {
    // Один ключ на все цели этого каста: «нанёс урон» срабатывает один раз
    const context = withContextVisibility(
      withSpellActionId(rawContext),
      chatStore,
    );

    const { hasProjectiles, resolvedDamageFormula, scene, cachedTemplate } =
      options;

    // Атакующие снаряды: серия бросков попадания, урон только за попавшие
    if (hasProjectiles && options.projectileAttack) {
      await resolveProjectileAttackSeries(context, {
        attack: options.projectileAttack,
        resolvedDamageFormula,
        scene,
        bonusDamageParts: options.bonusDamageParts,
      });

      return;
    }

    // Снаряды: каждый снаряд — отдельный бросок урона (D&D 5e правила)
    if (hasProjectiles) {
      await resolveAutoHitProjectiles(context, {
        resolvedDamageFormula,
        scene,
        bonusDamageParts: options.bonusDamageParts,
      });

      return;
    }

    // AoE: поиск целей в кэшированном шаблоне
    if (cachedTemplate && scene) {
      const gridSize = resolveGridCellSize(scene.gridSettings);
      const tokens = scene.tokens ?? [];

      await resolveSpellTargets(context, {
        template: cachedTemplate,
        tokens,
        gridSize,
        scene,
      });
    } else {
      // Цели, выбранные окном, а без них — цель каста
      await resolveSpellTargets(context, undefined, options.targetEntities);
    }
  }

  return {
    resolveSpellTargets,
    resolveSpellDamage,
    resolveSpellDamageWithParts,
  };
}
