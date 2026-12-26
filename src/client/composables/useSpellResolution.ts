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
import type {
  AoeContext,
  RolledSpellDamagePart,
  SpellDamagePartInput,
  SpellResolutionContext,
  SpellTargetResult,
} from './spellResolutionShared';
import type { EffectSaveResults } from './useTargetEffectResolution';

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
import { resolveAreaTargets } from './areaTargetChoice';
import {
  resolveSelectedAttackTarget,
  withAttackHeldEffects,
} from './attackRollSnapshot';
import { resolvePublicTargetName, toChatTarget } from './chatTargetNames';
import {
  buildCombatChatOptions,
  buildSpeakerChatOptions,
} from './damageChatMessage';
import { changeEntityCombatState } from './entityCombatWrite';
import { resolveAttackCover, resolveClientSceneCover } from './sceneCover';
import { pickServerRollIds, rollOnServer, runRollAction } from './serverRolls';
import {
  buildSaveDamageDefense,
  createSpellSaveCover,
  formatRolledPartLine,
  getPartKindLabel,
  getTargetSpellEffects,
  isSaveAbility,
  partPassesTargetGate,
  resolveAttackerIgnoredResistances,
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

  const { isRemoteRollTarget, resolveSavingThrowsForTargets, rollSavingThrow } =
    useSpellSavingThrows();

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
          withInitializedDuration({
            ...effect,
            id: generateId('effect'),
            origin: 'spell',
          }),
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
   * Обрабатывает одну цель: спасбросок + применение урона, без окон.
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
   * @returns результат обработки цели
   */
  async function processTarget(
    entity: DnDSceneEntity,
    context: SpellResolutionContext,
    options: {
      bonusParts?: RolledSpellDamagePart[];
      saveResult?: SavingThrowResult;
      effectSaves?: EffectSaveResults;
      critical?: boolean;
    } = {},
  ): Promise<SpellTargetResult> {
    const { spell, damageTotal, spellSaveDC } = context;
    const bonusParts = options.bonusParts ?? [];

    let finalDamage = damageTotal;
    let saveResult = options.saveResult;

    // Спасбросок (проверка `!== 'none'` сужает saveType до AbilityType). Цель,
    // которой каст ничего не несёт, его не бросает
    if (spell.saveType !== 'none' && targetNeedsSpellSave(entity, context)) {
      saveResult ??= await rollSavingThrow({
        entity,
        ability: spell.saveType,
        dc: spellSaveDC,
        againstCondition: getSpellSaveCondition(spell),
        againstSpell: isSpellRoll(spell),
        sourceEntityId: context.casterId,
        sourceName: spell.name,
        ...describeSpellSaveSource(spell),
        cover: createSpellSaveCover(context)(entity.id, spell.saveType),
      });

      finalDamage = scaleSaveDamage(
        damageTotal,
        spell.saveEffect,
        saveResult.passed,
        buildSaveDamageDefense(entity, spell),
      );
    }

    // Применяем урон (overrideDamageType для заклинаний с выбором стихии)
    const resolvedDamageType =
      context.overrideDamageType ?? getSpellPrimaryDamageType(spell);

    // Эффекты на цель — тем же разбором, что и многочастный путь: свой
    // спасбросок эффекта, его урон, иммунитет и Сл источника
    const effectInput = {
      spell,
      entity,
      spellSaveDC,
      casterId: context.casterId,
      areaTemplate: context.areaTemplate,
      // Гейт `requiresDamage` у частей эффекта: добивающая часть катается
      // только по цели, которой урон действительно достался
      damageDealt: finalDamage > 0,
    };

    const targetEffects = await collectTargetEffects(
      effectInput,
      saveResult,
      options.effectSaves ?? (await rollEffectSaves(effectInput)),
    );

    const effectsToApply =
      targetEffects.effects.length > 0 ? targetEffects.effects : undefined;

    const isHealingSpell = spellIsHealing(spell);

    // @heal.temp в базовой части: лечение временными ХП (правило «большее»)
    const healsTempHp = spellHealsTempHp(spell);

    // Бонус-урон от эффектов: гейты по HP цели оцениваются ДО записи HP,
    // к лечащим заклинаниям бонус-урон не применяется
    const bonusDamage = isHealingSpell
      ? 0
      : computeBonusDamageForEntity(
          entity,
          bonusParts,
          saveResult,
          spell,
          context,
        ) + targetEffects.bonusDamage;

    const damageResult = applyResultsToEntity(
      entity,
      finalDamage,
      resolvedDamageType,
      isHealingSpell,
      effectsToApply,
      {
        extraDamageAfterDefenses: bonusDamage,
        healTemp: healsTempHp,
        hit: {
          critical: options.critical ?? false,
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
      ...pickServerRollIds(targetEffects.damageLines),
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
   * Отправляет сводку результатов AoE заклинания в чат.
   *
   * @param spellName - название заклинания
   * @param results - массив результатов по каждой цели
   * @param isHealing - является ли лечением
   * @param bonusPartLines - строки разбивки бонус-частей урона от эффектов
   *   (снарядный путь), показываются перед итогами по целям
   */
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
   * Отправляет сводку по целям (AoE-путь или несколько снарядов).
   *
   * Пустой результат называет причину: у площади это промах шаблоном мимо всех,
   * у снарядов — нераспределённые цели, и одинаковое «нет целей» на оба случая
   * читалось бы как поломка заклинания.
   *
   * @param spell - заклинание
   * @param results - массив результатов по каждой цели
   * @param bonusPartLines - строки разбивки бонус-частей урона от эффектов
   * @param emptyReason - чем объяснить пустой результат
   * @param casterId - заклинатель: им подписывается сводка
   * @param rolls - броски каста, которых нет в итогах целей: урон снарядов
   */
  function sendAoeSummary(
    spell: Spell,
    results: SpellTargetResult[],
    bonusPartLines: string[] = [],
    emptyReason: string = SPELL_NO_TARGETS_LABELS.emptyArea,
    casterId?: string,
    rolls: readonly DiceRollData[] = [],
  ): void {
    if (results.length === 0) {
      // Урон «в пустоту» — тоже исход заклинания с уроном: окраска та же
      chatStore.sendMessage(
        `${spell.name} — ${emptyReason}`,
        'text',
        undefined,
        undefined,
        // Причина — всё, что есть в этой карточке: её не убрать, как шум
        spellSummaryChatOptions(spell, casterId, [
          { icon: SPELL_CHAT_ICON, title: spell.name, note: emptyReason },
        ]),
      );

      return;
    }

    const message = buildSpellSummaryMessage(spell, results, bonusPartLines);

    chatStore.sendMessage(message, 'text', undefined, undefined, {
      ...spellSummaryChatOptions(
        spell,
        casterId,
        buildSpellSummaryBlocks(spell, results, bonusPartLines),
      ),
      ...pickServerRollIds([...rolls, ...results]),
    });
  }

  /**
   * Отправляет итог для single-target заклинания.
   *
   * @param spell - заклинание
   * @param result - результат цели
   * @param casterId - заклинатель: им подписывается сводка
   */
  function sendSingleTargetSummary(
    spell: Spell,
    result: SpellTargetResult,
    casterId?: string,
  ): void {
    const message = buildSpellSummaryMessage(spell, [result]);

    chatStore.sendMessage(message, 'text', undefined, undefined, {
      ...spellSummaryChatOptions(
        spell,
        casterId,
        buildSpellSummaryBlocks(spell, [result]),
      ),
      ...pickServerRollIds([result]),
    });
  }

  /**
   * Обрабатывает цели разом: их броски уходят на сервер одной просьбой. Сбой
   * одной цели не срывает остальные.
   *
   * @param targets - цели
   * @param settle - обработка одной цели
   * @returns итоги удавшихся целей в порядке целей
   */
  async function processTargetsTogether(
    targets: readonly DnDSceneEntity[],
    settle: (entity: DnDSceneEntity) => Promise<SpellTargetResult>,
  ): Promise<SpellTargetResult[]> {
    const settled = await Promise.allSettled(targets.map(settle));

    return settled.flatMap((outcome, index) => {
      if (outcome.status === 'fulfilled') {
        return [outcome.value];
      }

      console.error(
        `[SpellResolution] Ошибка обработки цели "${targets[index].name}":`,
        outcome.reason,
      );

      return [];
    });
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
    context: SpellResolutionContext,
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
        processTarget(entity, context, {
          saveResult: resolvedSaves.get(entity.id),
          effectSaves: resolvedEffectSaves.get(entity.id),
        }),
    );

    // Единственная цель (single-target) — одиночная сводка вместо общей
    if (targets.length === 1 && results.length === 1) {
      sendSingleTargetSummary(spell, results[0], context.casterId);
    } else if (sendSummaryAfter && results.length > 0) {
      sendAoeSummary(spell, results, [], undefined, context.casterId);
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
    const context: SpellResolutionContext = aoeContext
      ? { ...rawContext, areaTemplate: aoeContext.template }
      : rawContext;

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

      const result = await processTarget(targetEntity, context);

      sendSingleTargetSummary(spell, result, context.casterId);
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
          (entity) => processTarget(entity, context),
        );

        // Пусто — сервер не бросил ни одной цели: причину человек уже видел
        if (results.length > 0) {
          sendAoeSummary(spell, results, [], undefined, context.casterId);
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
      // Single-target: выбранная цель — из сущностей разбора
      const targetEntity = resolveSelectedAttackTarget(actors);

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
    context: SpellResolutionContext,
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

    const diceStore = useDiceRollerStore();
    const results: SpellTargetResult[] = [];

    // Кубики урона всех снарядов — одной общей 3D-анимацией
    // (броски атаки анимируются своими roll-сообщениями в чате)
    const damageDiceGroups: DiceGroupResult[] = [];

    let damageGrandTotal = 0;

    const bonusPartInputs = options.bonusDamageParts ?? [];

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

    const attackRolls = await Promise.all(
      beams.map((beam) => rollOnServer(beam.attackFormula, spell.name)),
    );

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
    const damageRolls = await Promise.all(
      hits.map((hit) =>
        hit.damageFormula
          ? rollOnServer(hit.damageFormula, spell.name)
          : undefined,
      ),
    );

    const bonusRolls = await Promise.all(
      hits.map((hit) =>
        Promise.all(
          hit.bonusFormulas.map((formula) =>
            rollOnServer(toRollerFormula(formula), spell.name),
          ),
        ),
      ),
    );

    let projectileNumber = 0;

    for (const { targetEntity, beams: targetBeams } of seriesTargets) {
      const projectiles: ProjectileOutcome[] = [];
      const rolledBonusParts: RolledSpellDamagePart[] = [];

      let targetDamage = 0;
      let hasHit = false;
      let criticalHit = false;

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
        chatStore.sendMessage(
          attackFormula,
          'roll',
          attackRoll,
          undefined,
          buildCombatChatOptions(context.casterId),
        );

        if (!attackResult.isHit) {
          projectiles.push({ number: projectileNumber, damage: null });

          continue;
        }

        hasHit = true;
        criticalHit ||= attackResult.isCriticalHit;

        if (damageRoll) {
          targetDamage += damageRoll.total;
          damageGrandTotal += damageRoll.total;
          damageDiceGroups.push(...damageRoll.dice);
        }

        for (const [bonusIndex, bonusRoll] of beamBonusRolls.entries()) {
          const bonusPart = bonusPartInputs[bonusIndex];

          damageGrandTotal += bonusRoll.total;
          damageDiceGroups.push(...bonusRoll.dice);

          rolledBonusParts.push({
            amount: bonusRoll.total,
            formula: bonusFormulas[bonusIndex],
            values: bonusRoll.dice.flatMap((group) => group.values),
            type: bonusPart.type,
            isHealing: false,
            target: 'selected',
            requiresDamage: false,
            targetGate: bonusPart.targetGate,
            targetTypeGate: bonusPart.targetTypeGate,
            targetStatusGate: bonusPart.targetStatusGate,
          });
        }

        projectiles.push({
          number: projectileNumber,
          damage: damageRoll?.total ?? 0,
          formula: damageFormula,
          critical: attackResult.isCriticalHit,
        });
      }

      if (!hasHit) {
        // Все снаряды по цели промахнулись — строка в сводке без записи HP
        const hpCurrent = resolveEntityCurrentHp(targetEntity);

        results.push({
          actorName: targetEntity.name,
          actorId: targetEntity.id,
          damageApplied: 0,
          hpBefore: hpCurrent,
          hpAfter: hpCurrent,
          projectiles,
        });

        continue;
      }

      const result = await processTarget(
        targetEntity,
        { ...context, damageTotal: targetDamage },
        { bonusParts: rolledBonusParts, critical: criticalHit },
      );

      // Промахи тоже идут строками: иначе номера снарядов под целью шли бы
      // с дырами и не сверялись с бросками атаки выше в чате
      results.push({ ...result, projectiles });
    }

    if (damageDiceGroups.length > 0) {
      diceStore.animateRoll({
        formula: resolvedDamageFormula,
        total: damageGrandTotal,
        dice: damageDiceGroups,
        details: '',
        label: spell.name,
      });
    }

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

    sendAoeSummary(
      spell,
      results,
      bonusPartLines,
      SPELL_NO_TARGETS_LABELS.noTarget,
      context.casterId,
      [
        ...damageRolls.filter((roll) => roll !== undefined),
        ...bonusRolls.flat(),
      ],
    );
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
    const context = withSpellActionId(rawContext);
    const { spell } = context;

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
      const projectileStore = useProjectileStore();

      if (!projectileStore.isActive) {
        return;
      }

      // Распределение читается до ожидания сервера и сразу закрывается:
      // завершение позже оборвало бы уже следующий каст
      const assigned = new Map(projectileStore.assignedTargets);

      projectileStore.stopTargeting();

      if (assigned.size > 0 && scene) {
        const diceStore = useDiceRollerStore();
        const results: SpellTargetResult[] = [];

        // Собираем все dice groups для объединённой 3D-анимации
        const allDiceGroups: DiceGroupResult[] = [];

        // Броски урона снарядов — для отметок в сводке
        const damageRolls: DiceRollData[] = [];

        let grandTotal = 0;

        // Номер снаряда сквозной по всем целям: «Снаряд 4» у второй цели
        let projectileNumber = 0;

        // Бонус-части урона от эффектов: катаются ОДИН раз на каст (как в
        // AoE — все цели получают одно выпавшее значение), применяются
        // каждой задетой цели один раз, независимо от числа снарядов в ней.
        // К лечащим заклинаниям бонус-урон не применяется.
        const rolledBonusParts: RolledSpellDamagePart[] = [];

        // Тип на выбор бонус-урона здесь не спросить (окно уже закрыто) —
        // он выпадает случайно, но не остаётся без типа
        const bonusPartInputs = spellIsHealing(spell)
          ? []
          : settleDamageTypeChoices(options.bonusDamageParts ?? []);

        const bonusRolls = await Promise.all(
          bonusPartInputs.map((bonusPart) =>
            rollOnServer(toRollerFormula(bonusPart.formula), spell.name),
          ),
        );

        for (const [bonusIndex, bonusPart] of bonusPartInputs.entries()) {
          const bonusRoll = bonusRolls[bonusIndex];

          allDiceGroups.push(...bonusRoll.dice);

          rolledBonusParts.push({
            amount: bonusRoll.total,
            formula: bonusPart.formula,
            values: bonusRoll.dice.flatMap((group) => group.values),
            type: bonusPart.type,
            isHealing: false,
            target: 'selected',
            requiresDamage: false,
            targetGate: bonusPart.targetGate,
            targetTypeGate: bonusPart.targetTypeGate,
            targetStatusGate: bonusPart.targetStatusGate,
          });

          grandTotal += bonusRoll.total;
        }

        for (const [tokenId, count] of assigned.entries()) {
          const sceneToken = scene.tokens.find((token) => token.id === tokenId);

          if (!sceneToken) {
            continue;
          }

          const targetActor = context.actors.find(
            (actorEntry) => actorEntry.id === sceneToken.actorId,
          );

          // Цель без данных системы пропускается: считать по ней нечего
          if (!targetActor || !isDndSceneEntity(targetActor)) {
            continue;
          }

          const projectiles: ProjectileOutcome[] = [];

          let totalProjectileDamage = 0;

          const targetRolls = resolvedDamageFormula
            ? await Promise.all(
                Array.from({ length: count }, () =>
                  rollOnServer(resolvedDamageFormula, spell.name),
                ),
              )
            : [];

          for (const targetRoll of targetRolls) {
            projectileNumber += 1;

            projectiles.push({
              number: projectileNumber,
              damage: targetRoll.total,
              formula: resolvedDamageFormula,
            });

            totalProjectileDamage += targetRoll.total;
            allDiceGroups.push(...targetRoll.dice);
          }

          damageRolls.push(...targetRolls);

          grandTotal += totalProjectileDamage;

          const result = await processTarget(
            targetActor,
            {
              ...context,
              damageTotal: totalProjectileDamage,
            },
            { bonusParts: rolledBonusParts },
          );

          // Урон снарядов — строками под целью: одна сумма на цель не
          // говорила, сколько нанёс каждый
          results.push({ ...result, projectiles });
        }

        // 3D-анимация всех снарядных кубиков одновременно
        if (allDiceGroups.length > 0) {
          diceStore.animateRoll({
            formula: resolvedDamageFormula,
            total: grandTotal,
            dice: allDiceGroups,
            details: '',
            label: spell.name,
          });
        }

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

        sendAoeSummary(
          spell,
          results,
          bonusPartLines,
          SPELL_NO_TARGETS_LABELS.noTarget,
          context.casterId,
          [...damageRolls, ...bonusRolls],
        );
      }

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
      // Цели, выбранные окном, а без них — цель из targetStore
      await resolveSpellTargets(context, undefined, options.targetEntities);
    }
  }

  return {
    resolveSpellTargets,
    resolveSpellDamage,
    resolveSpellDamageWithParts,
    processTarget,
    sendAoeSummary,
  };
}
