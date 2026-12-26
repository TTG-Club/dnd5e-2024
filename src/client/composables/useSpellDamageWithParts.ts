import type { ChatBlock, ChatBlockRow, Scene, SceneEntity } from '@vtt/shared';
import type {
  ActiveEffect,
  AttackDamageRecord,
  AttackDamageTarget,
  AttackHitConsequences,
  DamageDefenseOutcome,
  DamageHit,
  DnDSceneEntity,
  HpChangeDetail,
  SavingThrowResult,
  Spell,
} from '@vtt/shared/system/dnd.js';

import type {
  RolledSpellDamagePart,
  SpellResolutionContext,
  SpellTargetResult,
} from './spellResolutionShared';
import type {
  EffectDamageLine,
  EffectSaveResults,
  TargetEffectsInput,
  TargetEffectsResult,
} from './useTargetEffectResolution';

import { useModalManager } from '@/shared_ui/composables/useModalManager';
import { useChatStore } from '@/stores/chatStore';
import { generateId, resolveGridCellSize } from '@vtt/shared';
import {
  applyHpChange,
  applyMultiTypeDamageDefenses,
  attachHpChangeDetails,
  buildActionChatHeader,
  buildChatTargetFields,
  buildDamageChatRowLabel,
  buildUnappliedDamageValue,
  captureHitConsequences,
  describeDamagePartRoll,
  describeSpellSaveSource,
  formatDamageDefenseNote,
  formatDamageDefenseSuffix,
  formatDiceFormula,
  formatHpChangeValue,
  getSpellSaveCondition,
  headChatBlocks,
  isDndSceneEntity,
  isEntityHpShownToPlayers,
  isSpellRoll,
  joinChatDetail,
  limitEntityHealing,
  mergeAppliedEffects,
  pickLandedEffects,
  pickRowTarget,
  recordDamageHit,
  resolveEntityCurrentHp,
  resolveEntityMaxHp,
  resolveEntityTempHp,
  resolveTargetDamageDefenses,
  scaleSaveDamage,
  withInitializedDuration,
  writeEntityHitPoints,
} from '@vtt/shared/system/dnd.js';

import {
  DAMAGE_DEDUCTION_LABELS,
  SPELL_NO_TARGETS_LABELS,
  SPELL_SUMMARY_LABELS,
} from '../ui/actor/constants';
import { refuseBrowserRoll } from './applyTimeRolls';
import { chooseAreaTargets } from './areaTargetChoice';
import { resolvePublicTargetName, toChatTarget } from './chatTargetNames';
import {
  buildAttackDamageChatOptions,
  buildCombatChatOptions,
  buildSpeakerChatOptions,
} from './damageChatMessage';
import { changeEntityCombatState } from './entityCombatWrite';
import {
  buildTextVisibilityOptions,
  withContextVisibility,
} from './rollVisibility';
import { pickServerRollIds, sendExtraRollCards } from './serverRolls';
import {
  buildSaveDamageDefense,
  createSpellSaveCover,
  formatTargetGateSuffix,
  getPartKindLabel,
  isSaveAbility,
  partPassesTargetGate,
  resolveAttackerIgnoredResistances,
  resolveContextTarget,
  withPartTargetPayload,
  withSpellActionId,
} from './spellResolutionShared';
import { useSpellSavingThrows } from './useSpellSavingThrows';
import {
  targetEffectsCanLand,
  useTargetEffectResolution,
} from './useTargetEffectResolution';

/**
 * Композабл для многочастного разрешения урона/лечения заклинания.
 */
export function useSpellDamageWithParts() {
  const chatStore = useChatStore();
  const { openModal } = useModalManager();

  const { resolveSavingThrowsForTargets } = useSpellSavingThrows();

  const { collectTargetEffects, resolveEffectSaves } =
    useTargetEffectResolution();

  /**
   * Записывает чистое изменение HP сущности ОДНИМ апдейтом.
   *
   * Используется многочастным путём: части уже сведены (урон с учётом защит,
   * лечение) в суммарные `totalDamage`/`totalHeal`/`totalTempHeal`, поэтому HP
   * пишется один раз — это исключает двойной emit и потерю урона при нескольких
   * частях на одну цель.
   *
   * Урон сначала снимает имеющиеся временные ХП, остаток — текущие (правило
   * 5e). Временные ХП (`totalTempHeal`) не прибавляются к текущим хитам и не
   * суммируются с оставшимися временными — берётся большее (правило 5e).
   *
   * @param entity - сущность
   * @param totalDamage - суммарный урон (после защит/спасброска)
   * @param totalHeal - суммарное лечение
   * @param totalTempHeal - суммарные временные ХП (`@heal.temp`)
   * @param effectsToApply - эффекты для наложения (или undefined)
   * @param hit - удар для событий урона цели: типы, крит, кто бил
   * @returns HP до/после, полученные временные ХП и имена наложенных эффектов
   */
  function writeEntityHpDelta(
    entity: SceneEntity,
    totalDamage: number,
    totalHeal: number,
    totalTempHeal: number,
    effectsToApply: ActiveEffect[] | undefined,
    hit: Omit<DamageHit, 'amount'>,
  ): {
    hpBefore: number;
    hpAfter: number;
    /** Хиты до и после с временными — для подробностей строки сводки */
    hpChange?: HpChangeDetail;
    tempHpGained: number;
    /** Сколько временных хитов снято: по нему урон отменяется из чата */
    tempHpLost: number;
    appliedEffects: string[];
    /** Что удар изменил у цели помимо хитов: отмена снимет ровно это */
    consequences: AttackHitConsequences;
  } {
    // Ядро видит entity как Base*; D&D-форму подтверждает гвард. Без данных
    // системы писать в хиты нечего — запись пропускается, а не считается от
    // мусора.
    if (!isDndSceneEntity(entity)) {
      return {
        hpBefore: 0,
        hpAfter: 0,
        tempHpGained: 0,
        tempHpLost: 0,
        appliedEffects: [],
        consequences: {},
      };
    }

    /**
     * Хиты и эффекты цели после частей. Считается от той сущности, которую
     * получает: при записи — от свежей, из мира.
     *
     * @param target - цель
     * @returns новая копия цели и итог для сводки
     */
    function settleTarget(target: DnDSceneEntity) {
      const hpBefore = resolveEntityCurrentHp(target);
      const maxHp = resolveEntityMaxHp(target);
      const tempBefore = resolveEntityTempHp(target);

      // Запрет лечения: «не может восстанавливать хиты» / «временные хиты»
      const healing = limitEntityHealing(target, {
        hitPoints: totalHeal,
        temporary: totalTempHeal,
      });

      // Урон сначала снимает временные ХП (правило 5e), остаток — текущие
      const hpChange = applyHpChange({
        hpBefore,
        maxHp,
        tempBefore,
        damage: totalDamage,
        heal: healing.hitPoints,
      });

      const hpAfter = hpChange.hpAfter;

      // Новые временные ХП не суммируются с оставшимися — берётся большее
      const tempAfter = Math.max(hpChange.tempAfter, healing.temporary);

      const updatedEntity: DnDSceneEntity = JSON.parse(JSON.stringify(target));

      writeEntityHitPoints(updatedEntity, {
        current: hpAfter,
        temp: tempAfter,
      });

      recordDamageHit(updatedEntity, {
        ...hit,
        amount: hpBefore + tempBefore - hpAfter - tempAfter,
        taken: Math.max(0, totalDamage),
      });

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
          tempHpGained: tempAfter - hpChange.tempAfter,
          tempHpLost: tempBefore - tempAfter,
          appliedEffects,
          consequences: captureHitConsequences(target, updatedEntity),
        },
      };
    }

    let settled: ReturnType<typeof settleTarget> | undefined;

    // Боевым каналом: цель чужая, полную замену сущности сервер не примет.
    // Цель перечитывается в момент записи — части катались до окон
    // спасбросков, и копия из списка устарела бы
    changeEntityCombatState(entity.id, (current) => {
      settled = settleTarget(current);

      return settled.updatedEntity;
    });

    // Записи не было (соединение, цель исчезла) — сводка всё равно нужна
    return (settled ?? settleTarget(entity)).outcome;
  }

  /**
   * Спрашивает игрока, к какой сущности применить choose-части.
   *
   * Открывает модалку со списком целей на сцене (токены с корректными данными
   * системы) и резолвится выбранной сущностью либо `null` при отмене.
   *
   * @param spell - заклинание (для заголовка)
   * @param chooseParts - брошенные choose-части (для описания «что применяется»)
   * @param scene - текущая сцена (источник списка токенов)
   * @param actors - все сущности мира (акторы + существа)
   * @returns промис с выбранной сущностью или null
   */
  function pickChooseTarget(
    spell: Spell,
    chooseParts: RolledSpellDamagePart[],
    scene: Scene | null,
    actors: SceneEntity[],
  ): Promise<SceneEntity | null> {
    return new Promise((resolve) => {
      // Уникальные сущности, у которых есть токен на сцене
      const seen = new Set<string>();
      const targetOptions: { id: string; name: string }[] = [];

      for (const token of scene?.tokens ?? []) {
        const entity = actors.find((item) => item.id === token.actorId);

        if (entity?.system?.abilities && !seen.has(entity.id)) {
          seen.add(entity.id);
          targetOptions.push({ id: entity.id, name: entity.name });
        }
      }

      const description = chooseParts
        .map(
          (part) =>
            `${getPartKindLabel(part)} ${part.formula}${formatTargetGateSuffix(part.targetGate, part.targetTypeGate, part.targetStatusGate)}`,
        )
        .join(', ');

      openModal('SpellChooseTargetModal', {
        allowMultiple: true,
        title: `${spell.name} — выбор цели`,
        description: `Выберите цель для: ${description}`,
        options: targetOptions,
        onConfirm: (entityId: string | null) => {
          resolve(
            entityId
              ? (actors.find((item) => item.id === entityId) ?? null)
              : null,
          );
        },
      });
    });
  }

  /**
   * Многочастное разрешение урона/лечения заклинания.
   *
   * Бросок уже выполнен в модалке (значения в `parts`). Логика:
   * «вычислить все части → применить по сущности ОДНИМ апдейтом».
   * - целевые части (`selected`/`choose`) → целям (AoE-токены или выбранная цель);
   * - `self`-части → заклинателю;
   * - гейт-ветки `@target.full`/`@target.notFull` (`targetGate`) — фильтруются
   *   по фактическому HP каждой цели в момент применения (per-target);
   * - спасбросок — один на цель, берётся ПАЧКОЙ до всякого применения:
   *   цель под чужим владением бросает у себя (запрос владельцу), своя —
   *   окном или автоматически по `autoSaves`; результат влияет на урон-части
   *   цели, а отказ сворачивает всё действие;
   * - защиты по типу — на каждую урон-часть;
   * - `requiresDamage` — лечащая/гейтнутая часть применяется только если по
   *   заклинанию суммарно нанесён урон (>0).
   *
   * Ограничения (отложено): снаряды — для них используется одночастный путь.
   *
   * @param rawContext - контекст (заклинание, DC, сущности, сокет, casterId);
   *   без ключа применения разбор заводит свой
   * @param parts - брошенные части
   * @param options - сцена и кэш шаблона AoE
   * @param options.scene - текущая сцена
   * @param options.cachedTemplate - кэшированный шаблон AoE (если заклинание с областью)
   * @param options.targetEntities - цели, выбранные для этого каста заранее
   *   (выбор целей заклинания-эффекта); важнее шаблона и текущей цели
   */
  async function resolveSpellDamageWithParts(
    rawContext: SpellResolutionContext,
    parts: RolledSpellDamagePart[],
    options: {
      scene: Scene | null;
      cachedTemplate?: import('@vtt/shared').MeasurementTemplate | null;
      targetEntities?: readonly SceneEntity[];
    },
  ): Promise<void> {
    // Один ключ на все цели этого каста: «нанёс урон» срабатывает один раз.
    // Приёмы Хитрого удара едут в части Скрытой атаки — к цели они идут с
    // эффектами источника
    const { scene, cachedTemplate } = options;

    const context = withContextVisibility(
      {
        ...withSpellActionId(withPartTargetPayload(rawContext, parts)),
        // Спасброски области укрываются от её точки начала
        areaTemplate: cachedTemplate ?? rawContext.areaTemplate,
      },
      chatStore,
    );

    const { spell, spellSaveDC, actors } = context;

    // 1. Целевые сущности: заранее выбранные цели, AoE-шаблон или одиночная
    // цель (`resolveContextTarget`)
    const targetEntities: SceneEntity[] = [];

    if (options.targetEntities) {
      targetEntities.push(
        ...options.targetEntities.filter((entity) => entity.system?.abilities),
      );
    } else if (cachedTemplate && scene) {
      // Кого накрыл шаблон и кого из них задеть — общим правилом области:
      // без мёртвых, с выбором применившего, если он настроен
      targetEntities.push(
        ...(await chooseAreaTargets({
          source: spell,
          casterId: context.casterId,
          template: cachedTemplate,
          tokens: scene.tokens ?? [],
          gridSize: resolveGridCellSize(scene.gridSettings),
          scene,
          entities: actors,
        })),
      );
    } else {
      const targetEntity = resolveContextTarget(context);

      if (targetEntity?.system?.abilities) {
        targetEntities.push(targetEntity);
      }
    }

    // 2. Заклинатель (для self-частей)
    const caster = context.casterId
      ? (actors.find((item) => item.id === context.casterId) ?? null)
      : null;

    // Сопротивления целей, которые игнорирует урон заклинателя
    const ignoredResistances = resolveAttackerIgnoredResistances(
      context.casterId,
      context.attack,
    );

    // Разделяем части по адресату:
    // - self    → заклинателю;
    // - choose  → отдельно выбираемой цели (спрашиваем после броска);
    // - selected→ текущей цели (targetStore) или токенам в AoE-шаблоне.
    const selfParts = parts.filter((part) => part.target === 'self');
    const chooseParts = parts.filter((part) => part.target === 'choose');

    const selectedParts = parts.filter(
      (part) => part.target !== 'self' && part.target !== 'choose',
    );

    // 2a. Цель для choose-частей: спрашиваем игрока (после броска урона).
    // Это покрывает сценарий «нанести урон выбранной цели, затем указать
    // кого лечить». При отмене choose-части просто не применяются.
    let chooseEntity: SceneEntity | null = null;

    if (chooseParts.length > 0) {
      chooseEntity = await pickChooseTarget(spell, chooseParts, scene, actors);
    }

    // Эффекты на цель ложатся и без урона, поэтому спасбросок они требуют
    // наравне с частями — знать об этом надо уже при сборе целей.
    const hasTargetEffects = (spell.activeEffects ?? []).some(
      (effect) => !effect.disabled && effect.effectTarget === 'target',
    );

    /**
     * Цели, которым нужен спасбросок «на приземление»: те, кому реально что-то
     * прилетает — часть урона/лечения или эффект. Считается ЧИСТЫМИ проверками,
     * без бросков: пачку надо знать целиком до первого из них.
     *
     * @returns целевые сущности без повторов
     */
    function collectLandingSaveTargets(): SceneEntity[] {
      const collected = new Map<string, SceneEntity>();

      if (selectedParts.length > 0) {
        for (const entity of targetEntities) {
          if (
            selectedParts.some((part) => partPassesTargetGate(part, entity))
          ) {
            collected.set(entity.id, entity);
          }
        }
      }

      // Цель, на которую ни один эффект не ляжет (условие наложения,
      // иммунитет к состоянию), спасбросок ради эффектов не бросает
      if (hasTargetEffects) {
        for (const entity of targetEntities) {
          if (
            targetEffectsCanLand({
              spell,
              entity,
              spellSaveDC,
              casterId: context.casterId,
            })
          ) {
            collected.set(entity.id, entity);
          }
        }
      }

      const chosen = chooseEntity;

      if (chosen && chooseParts.length > 0) {
        const applicable = chooseParts.filter((part) =>
          partPassesTargetGate(part, chosen),
        );

        // Лечению спасбросок не нужен — спрашиваем только под урон
        if (applicable.some((part) => !part.isHealing)) {
          collected.set(chosen.id, chosen);
        }
      }

      return [...collected.values()];
    }

    // 2b. Спасброски целей берём ОДНОЙ пачкой и ДО всякого применения:
    // запросы чужим владельцам уходят параллельно (пятеро задетых площадью
    // бросают разом, а не в очередь), а отмена любого сворачивает действие,
    // пока ничего ещё не применено.
    const landingSaves = new Map<string, SavingThrowResult>();

    /**
     * Цели без результата спасброска (отказ, срок, незнакомый ответ, некому
     * ответить) — исход на цель, не на всех
     */
    const declinedIds = new Set<string>();

    if (isSaveAbility(spell.saveType)) {
      const saveAbility = spell.saveType;
      const againstCondition = getSpellSaveCondition(spell);
      const saveCover = createSpellSaveCover(context);

      const resolved = await resolveSavingThrowsForTargets(
        collectLandingSaveTargets().map((entity) => ({
          entity,
          ability: saveAbility,
          dc: spellSaveDC,
          againstCondition,
          againstSpell: isSpellRoll(spell),
          sourceEntityId: context.casterId,
          sourceName: spell.name,
          ...describeSpellSaveSource(spell),
          cover: saveCover(entity.id, saveAbility),
          visibility: context.visibility,
        })),
      );

      for (const [entityId, save] of resolved) {
        // Результата по этой цели нет: цепочка по ней прерывается, строку о
        // причине в чат уже написал разбор спасброска; остальные — своим
        // чередом
        if (save === null) {
          declinedIds.add(entityId);

          continue;
        }

        landingSaves.set(entityId, save);
      }
    }

    // Отказавшиеся цели выбывают из разбора целиком: ни частей урона, ни
    // эффектов, ни выбора «choose»
    for (let index = targetEntities.length - 1; index >= 0; index--) {
      if (declinedIds.has(targetEntities[index].id)) {
        targetEntities.splice(index, 1);
      }
    }

    if (chooseEntity && declinedIds.has(chooseEntity.id)) {
      chooseEntity = null;
    }

    interface EntityAccumulator {
      entity: SceneEntity;
      save?: SavingThrowResult;
      damageBase: number;
      damageGated: number;
      healBase: number;
      healGated: number;
      tempHealBase: number;
      tempHealGated: number;
      defenseOutcome: DamageDefenseOutcome;
      isTarget: boolean;
    }

    const accumulators = new Map<string, EntityAccumulator>();

    /** Вклад одной части в одну цель — для группировки чата по типу урона. */
    interface PartContribution {
      entityId: string;
      entityName: string;
      /** Итог части для цели: урон (после спас./защит) или лечение/врем. ХП */
      applied: number;
      /** Сработавшая защита (для суффикса уязв./сопр./иммун.) */
      outcome: DamageDefenseOutcome;
      /** Лечащая/врем. часть с `requiresDamage` — скрыта, пока урон не нанесён */
      requiresGate: boolean;
      /**
       * Доля броска до защит цели (спасбросок): с ней урон перебрасывается
       * кнопкой из чата. Нет — часть не урон
       */
      scale?: number;
    }

    // Вклады по частям (ключ — брошенная часть), для разбивки чата по типам
    const partContributions = new Map<
      RolledSpellDamagePart,
      PartContribution[]
    >();

    /** Регистрирует вклад части в цель (для группировки чата по типу урона). */
    function recordContribution(
      part: RolledSpellDamagePart,
      entity: SceneEntity,
      applied: number,
      outcome: DamageDefenseOutcome,
      requiresGate: boolean,
      scale?: number,
    ): void {
      let list = partContributions.get(part);

      if (!list) {
        list = [];
        partContributions.set(part, list);
      }

      list.push({
        entityId: entity.id,
        entityName: entity.name,
        applied,
        outcome,
        requiresGate,
        ...(scale === undefined ? {} : { scale }),
      });
    }

    /**
     * Типы урона, дошедшего до цели: для условий «урон огнём» у её событий.
     *
     * @param entityId - цель
     * @returns типы без повторов
     */
    function listEntityDamageTypes(entityId: string): string[] {
      const types = [...partContributions].flatMap(([part, contributions]) =>
        !part.isHealing
        && contributions.some(
          (contribution) =>
            contribution.entityId === entityId && contribution.applied > 0,
        )
          ? (part.types ?? (part.type ? [part.type] : []))
          : [],
      );

      return [...new Set(types)];
    }

    function getAccumulator(
      entity: SceneEntity,
      isTarget: boolean,
    ): EntityAccumulator {
      let accumulator = accumulators.get(entity.id);

      if (!accumulator) {
        accumulator = {
          entity,
          damageBase: 0,
          damageGated: 0,
          healBase: 0,
          healGated: 0,
          tempHealBase: 0,
          tempHealGated: 0,
          defenseOutcome: 'normal',
          isTarget,
        };

        accumulators.set(entity.id, accumulator);
      }

      accumulator.isTarget = accumulator.isTarget || isTarget;

      return accumulator;
    }

    /** Считает итоговый урон части с учётом спасброска и защит (без записи). */
    function computeDamageFinal(
      entity: SceneEntity,
      amount: number,
      types: string[] | undefined,
      save: SavingThrowResult | undefined,
    ): { final: number; outcome: DamageDefenseOutcome; scale: number } {
      // Вычет из урона («минус кость к урону атак носителя») — не урон:
      // защиты цели и спасбросок его не меняют, он просто уменьшает итог
      if (amount < 0) {
        return { final: amount, outcome: 'normal', scale: 1 };
      }

      let scaledDamage = scaleSaveDamage(
        amount,
        spell.saveEffect,
        save?.passed,
        buildSaveDamageDefense(entity, spell),
      );

      let outcome: DamageDefenseOutcome = 'normal';

      // Доля спасброска — до защит: её помнит запись урона в карточке чата
      const scale = amount > 0 ? scaledDamage / amount : 1;

      // Без данных системы защиты цели неизвестны — урон идёт как есть
      if (types && types.length > 0 && isDndSceneEntity(entity)) {
        // Несколько типов на одной кости — защиты по наиболее выгодному цели
        const defenseResult = applyMultiTypeDamageDefenses(
          scaledDamage,
          types,
          resolveTargetDamageDefenses(entity, ignoredResistances),
        );

        scaledDamage = defenseResult.finalDamage;
        outcome = defenseResult.outcome;
      }

      return { final: scaledDamage, outcome, scale };
    }

    /** Накапливает часть в аккумулятор сущности. */
    function accumulatePart(
      accumulator: EntityAccumulator,
      part: RolledSpellDamagePart,
      save: SavingThrowResult | undefined,
    ): void {
      const primaryDamageType = part.type ?? context.overrideDamageType;

      // Типы для расчёта защит: несколько (рубящий+огонь) или один
      let damageTypes: string[] | undefined;

      if (part.types && part.types.length > 0) {
        damageTypes = part.types;
      } else if (primaryDamageType) {
        damageTypes = [primaryDamageType];
      }

      if (part.isHealing) {
        // Лечение: `requiresDamage` гейтит его до момента, пока по заклинанию
        // не нанесён урон. Урон-части — НЕ гейтятся (иначе урон-часть с
        // requiresDamage сама себя обнулила бы). Временные ХП (`@heal.temp`)
        // копятся отдельно — они не прибавляются к текущим хитам.
        if (part.healTemp) {
          if (part.requiresDamage) {
            accumulator.tempHealGated += part.amount;
          } else {
            accumulator.tempHealBase += part.amount;
          }
        } else if (part.requiresDamage) {
          accumulator.healGated += part.amount;
        } else {
          accumulator.healBase += part.amount;
        }

        recordContribution(
          part,
          accumulator.entity,
          part.amount,
          'normal',
          part.requiresDamage,
        );

        return;
      }

      const { final, outcome, scale } = computeDamageFinal(
        accumulator.entity,
        part.amount,
        damageTypes,
        save,
      );

      if (outcome !== 'normal') {
        accumulator.defenseOutcome = outcome;
      }

      // Урон применяется всегда (requiresDamage на уроне игнорируется)
      accumulator.damageBase += final;

      recordContribution(
        part,
        accumulator.entity,
        final,
        outcome,
        false,
        scale,
      );
    }

    // 3. selected-части → каждой цели (спасбросок один на цель, уже взят
    // пачкой на шаге 2b). Гейт-ветки @target.full/@target.notFull фильтруются
    // по фактическому HP КАЖДОЙ цели (per-target): цель получает только ветку
    // своего состояния.
    if (selectedParts.length > 0) {
      for (const entity of targetEntities) {
        const applicableParts = selectedParts.filter((part) =>
          partPassesTargetGate(part, entity),
        );

        if (applicableParts.length === 0) {
          continue;
        }

        const accumulator = getAccumulator(entity, true);

        accumulator.save ??= landingSaves.get(entity.id);

        for (const part of applicableParts) {
          accumulatePart(accumulator, part, accumulator.save);
        }
      }
    }

    // 3a. choose-части → отдельно выбранной цели.
    // Спасбросок кидаем только если на эту цель идёт урон (лечение спас не требует).
    if (chooseEntity && chooseParts.length > 0) {
      const applicableChooseParts = chooseParts.filter((part) =>
        partPassesTargetGate(part, chooseEntity),
      );

      if (applicableChooseParts.length > 0) {
        const hasDamagePart = applicableChooseParts.some(
          (part) => !part.isHealing,
        );

        const accumulator = getAccumulator(chooseEntity, hasDamagePart);

        if (hasDamagePart) {
          accumulator.save ??= landingSaves.get(chooseEntity.id);
        }

        for (const part of applicableChooseParts) {
          accumulatePart(accumulator, part, accumulator.save);
        }
      }
    }

    // 4. self-части → заклинателю (без спасброска)
    if (caster && selfParts.length > 0) {
      const applicableSelfParts = selfParts.filter((part) =>
        partPassesTargetGate(part, caster),
      );

      if (applicableSelfParts.length > 0) {
        const accumulator = getAccumulator(caster, false);

        for (const part of applicableSelfParts) {
          accumulatePart(accumulator, part, undefined);
        }
      }
    }

    // 4a. Гарантируем аккумулятор цели даже без частей урона (чистый статус):
    // эффекты с effectTarget 'target' должны примениться и без урона. Для
    // save-landing катаем landing-спас, чтобы эффекты без applySave гейтились им.
    if (hasTargetEffects) {
      for (const entity of targetEntities) {
        const accumulator = getAccumulator(entity, true);

        accumulator.save ??= landingSaves.get(entity.id);
      }
    }

    // 5. Гейт requiresDamage: открыт, если суммарно нанесён негейтнутый урон
    let totalDamageNonGated = 0;

    for (const accumulator of accumulators.values()) {
      totalDamageNonGated += accumulator.damageBase;
    }

    const gateOpen = totalDamageNonGated > 0;

    // 5a. Эффекты целей разбираем ДО первой записи HP: у эффекта бывает свой
    // спасбросок с окном, и его отмена обязана свернуть действие целиком —
    // а уже применённый другим целям урон обратно не отыграть.
    const effectTargets: {
      input: TargetEffectsInput;
      save?: SavingThrowResult;
      effectSaves: EffectSaveResults;
    }[] = [];

    for (const accumulator of [...accumulators.values()]) {
      if (!accumulator.isTarget) {
        continue;
      }

      const input: TargetEffectsInput = {
        spell,
        entity: accumulator.entity,
        spellSaveDC,
        casterId: context.casterId,
        areaTemplate: context.areaTemplate,
        visibility: context.visibility,
        // Тот же гейт `requiresDamage`, что и у частей самого заклинания
        damageDealt: gateOpen,
      };

      // По очереди: окна спасбросков не открываются пачкой одно поверх другого
      const effectSaves = await resolveEffectSaves(input);

      // Отказ от спасброска эффекта этой цели — цель выбывает целиком
      if (effectSaves === null) {
        accumulators.delete(accumulator.entity.id);

        continue;
      }

      effectTargets.push({ input, save: accumulator.save, effectSaves });
    }

    // Урон эффектов всех целей — одной просьбой
    const targetEffectResults = new Map(
      await Promise.all(
        effectTargets.map(
          async ({
            input,
            save,
            effectSaves,
          }): Promise<[string, TargetEffectsResult]> => [
            input.entity.id,
            await collectTargetEffects(input, save, effectSaves),
          ],
        ),
      ),
    );

    // 6. Применяем по сущности ОДНИМ апдейтом
    const results: SpellTargetResult[] = [];

    // Доп.урон наложенных эффектов по цели — для отдельной группы в чате
    const effectDamageByEntity = new Map<string, EffectDamageLine[]>();

    // Кому и сколько снято уроном: по этому кнопка в карточке чата отменит
    // урон и нанесёт его заново
    const damagedTargets: Omit<AttackDamageTarget, 'contributions'>[] = [];

    for (const accumulator of accumulators.values()) {
      // «Минус кость к урону атак носителя» (строка урона со знаком минус)
      // может перебить урон целиком — ниже нуля он не опускается
      let totalDamage = Math.max(
        0,
        accumulator.damageBase + (gateOpen ? accumulator.damageGated : 0),
      );

      const totalHeal =
        accumulator.healBase + (gateOpen ? accumulator.healGated : 0);

      const totalTempHeal =
        accumulator.tempHealBase + (gateOpen ? accumulator.tempHealGated : 0);

      let effectsToApply: ActiveEffect[] | undefined;

      const targetResult = targetEffectResults.get(accumulator.entity.id);

      if (targetResult) {
        effectsToApply =
          targetResult.effects.length > 0 ? targetResult.effects : undefined;

        totalDamage += targetResult.bonusDamage;

        if (targetResult.damageLines.length > 0) {
          effectDamageByEntity.set(
            accumulator.entity.id,
            targetResult.damageLines,
          );
        }

        if (targetResult.defenseOutcome !== 'normal') {
          accumulator.defenseOutcome = targetResult.defenseOutcome;
        }
      }

      const {
        hpBefore,
        hpAfter,
        hpChange,
        tempHpGained,
        tempHpLost,
        appliedEffects,
        consequences,
      } = writeEntityHpDelta(
        accumulator.entity,
        totalDamage,
        totalHeal,
        totalTempHeal,
        effectsToApply,
        {
          types: listEntityDamageTypes(accumulator.entity.id),
          critical: parts.some((part) => part.critical === true),
          sourceId: context.casterId,
          ...(context.actionId ? { actionId: context.actionId } : {}),
        },
      );

      results.push({
        actorName: accumulator.entity.name,
        actorId: accumulator.entity.id,
        saveRoll: accumulator.save?.roll,
        saveModifier: accumulator.save?.modifier,
        savePassed: accumulator.save?.passed,
        damageApplied: totalDamage,
        healApplied: totalHeal,
        hpBefore,
        hpAfter,
        hpChange,
        tempHpGained,
        defenseOutcome: accumulator.defenseOutcome,
        appliedEffects,
      });

      if (totalDamage > 0) {
        damagedTargets.push({
          entityId: accumulator.entity.id,
          name: accumulator.entity.name,
          hpLost: hpBefore - hpAfter,
          tempLost: tempHpLost,
          // Полный урон цели, как он посчитан сейчас: от него «Половина» и
          // «Крит» под уроном считают разницу
          totals: parts.some((part) => part.critical === true)
            ? { critical: totalDamage }
            : { normal: totalDamage },
          ...consequences,
        });
      }
    }

    // 7. Сводка в чат, СГРУППИРОВАННАЯ ПО ТИПУ УРОНА:
    //    строка 1 — чем нанёс (название); далее на каждую часть — заголовок
    //    «тип урона/лечение», под ним строки целей «формула [кубики] = итог».
    //    Тип урона не дублируется у каждой цели; если частей несколько —
    //    сначала первый тип со всеми целями, затем второй и т.д.

    // Наложенные эффекты по цели — показываем один раз (у первой строки цели)
    const effectsByEntity = new Map<string, string[]>();

    for (const result of results) {
      if (result.appliedEffects && result.appliedEffects.length > 0) {
        effectsByEntity.set(result.actorId, result.appliedEffects);
      }
    }

    const messageLines = [spell.name];
    const usedEffectEntities = new Set<string>();

    /**
     * Та же сводка блоками карточки чата: блок без шапки на часть, в нём
     * строка на цель — вид урона или лечения и итог. Текст сводки остаётся
     * запасным видом — для всплывающих сообщений и ядра без блоков
     */
    const summaryBlocks: ChatBlock[] = [];

    /**
     * Последняя строка каждой цели в сводке: в её подробности встанут хиты
     * цели до и после — урон разложен по частям, а хиты у цели одни
     */
    const hpRowByEntity = new Map<
      string,
      { blockIndex: number; rowIndex: number }
    >();

    /**
     * Запоминает строку цели в блоке, который сейчас будет добавлен в сводку.
     *
     * @param entityId - цель строки
     * @param rowIndex - номер строки в добавляемом блоке
     */
    function markHpRow(entityId: string, rowIndex: number): void {
      hpRowByEntity.set(entityId, {
        blockIndex: summaryBlocks.length,
        rowIndex,
      });
    }

    /**
     * Цель для строки сводки: строки называют цель, только когда целей
     * несколько, — единственную называет шапка карточки. Имя уходит вместе с
     * id цели: скрытое от игроков имя существа прячет ядро.
     *
     * @param entityId - id цели строки
     * @param targetName - имя цели строки
     * @returns поля цели строки или пусто
     */
    function rowTarget(
      entityId: string,
      targetName: string,
    ): Pick<ChatBlockRow, 'target' | 'targetEntityId'> {
      return buildChatTargetFields(
        pickRowTarget(toChatTarget(entityId, targetName), results.length),
      );
    }

    /**
     * Запись об уроне для кнопок в карточке атаки: части урона и то, что они
     * сняли с каждой цели. Лечение в запись не входит — кнопки про урон.
     *
     * @returns запись или `null`, если урон никому не достался
     */
    function buildDamageRecord(): AttackDamageRecord | null {
      const damageParts = parts.filter(
        (part) => !part.isHealing && part.amount !== 0,
      );

      const targets = damagedTargets.map((target) => ({
        ...target,
        contributions: damageParts.flatMap((part, partIndex) =>
          (partContributions.get(part) ?? [])
            .filter((contribution) => contribution.entityId === target.entityId)
            .map((contribution) => ({
              part: partIndex,
              scale: contribution.scale ?? 1,
            })),
        ),
      }));

      if (damageParts.length === 0 || targets.length === 0) {
        return null;
      }

      return {
        label: spell.name,
        critical: parts.some((part) => part.critical === true),
        ...(context.casterId ? { sourceId: context.casterId } : {}),
        ...(context.actionId ? { actionId: context.actionId } : {}),
        ...(ignoredResistances.length > 0
          ? { ignoredResistances: [...ignoredResistances] }
          : {}),
        ...(context.attack?.sneakAttackTurn && context.casterId
          ? { sneakAttackTurn: context.attack.sneakAttackTurn }
          : {}),
        ...(context.attack?.sneakAttackOptionIds && context.casterId
          ? { sneakAttackOptionIds: context.attack.sneakAttackOptionIds }
          : {}),
        parts: damageParts.map((part) => ({
          ...(part.label ? { label: part.label } : {}),
          ...(part.sneakAttack ? { sneakAttack: true as const } : {}),
          ...(part.minDie ? { minDie: part.minDie } : {}),
          formula: part.formula,
          types: part.types ?? (part.type ? [part.type] : []),
          roll: describeDamagePartRoll({
            formula: part.formula,
            total: part.amount,
            values: part.values,
            critical: part.critical === true,
          }),
        })),
        targets,
      };
    }

    /**
     * Сводка называет брошенный урон — лента выделит её фоном урона. Достался
     * ли он кому-то, не важно: урон «в пустоту» (цель не выбрана, в области
     * никого) — тоже бросок урона
     */
    let dealsDamage = false;

    // Перебираем части В ПОРЯДКЕ заклинания/оружия (пропускаем нулевые —
    // например, не сработавшие условные ветки @target.full/@target.notFull).
    for (const part of parts) {
      if (part.amount === 0) {
        continue;
      }

      const contributions = partContributions.get(part);

      // Вычет из урона («−1к8 к урону атак носителя») — своей строкой: без
      // неё в чате стоял бы полный урон, а хитов снялось бы меньше
      if (part.amount < 0) {
        if (!part.isHealing && contributions && contributions.length > 0) {
          const rolledValues =
            part.values.length > 0 ? `[${part.values.join(', ')}] = ` : '';

          messageLines.push(DAMAGE_DEDUCTION_LABELS.header);

          for (const contribution of contributions) {
            messageLines.push(
              `→ ${resolvePublicTargetName(contribution.entityId, contribution.entityName)}: ${formatDiceFormula(part.formula)} ${rolledValues}${contribution.applied}`,
            );
          }

          contributions.forEach((contribution, rowIndex) => {
            markHpRow(contribution.entityId, rowIndex);
          });

          summaryBlocks.push({
            rows: contributions.map((contribution) => ({
              icon: DAMAGE_DEDUCTION_LABELS.icon,
              name: DAMAGE_DEDUCTION_LABELS.header,
              ...rowTarget(contribution.entityId, contribution.entityName),
              value: `${contribution.applied}`,
              detail: `${formatDiceFormula(part.formula)} ${rolledValues}${part.amount}`,
            })),
          });
        }

        continue;
      }

      const header = `${getPartKindLabel(part)}${formatTargetGateSuffix(part.targetGate, part.targetTypeGate, part.targetStatusGate)}`;

      const diceBreakdown =
        part.values.length > 0 ? `[${part.values.join(', ')}] = ` : '';

      /** Вид части: от него значок строки; название — с оговоркой о цели */
      const rowKind = {
        isHealing: part.isHealing,
        healTemp: part.healTemp,
        types: part.types ?? (part.type ? [part.type] : []),
      };

      /** Бросок части для подробностей строки: «1к8 + 3 [3] = 6» */
      const rollDetail = `${formatDiceFormula(part.formula)} ${diceBreakdown}${part.amount}${part.diceNote ?? ''}`;

      // Целей нет — но кубики брошены: показываем часть «в пустоту»
      if (!contributions || contributions.length === 0) {
        if (results.length === 0) {
          messageLines.push(header);

          messageLines.push(
            `→ ${formatDiceFormula(part.formula)} ${diceBreakdown}${part.amount}${part.diceNote ?? ''}`,
          );

          summaryBlocks.push({
            rows: [
              {
                ...buildDamageChatRowLabel(rowKind),
                name: header,
                ...buildUnappliedDamageValue(part.amount, rollDetail),
              },
            ],
          });

          if (!part.isHealing) {
            dealsDamage = true;
          }
        }

        continue;
      }

      // Гейт requiresDamage: лечащие/врем. части скрыты, пока урон не нанесён
      const visibleContributions = contributions.filter(
        (contribution) => !(contribution.requiresGate && !gateOpen),
      );

      if (visibleContributions.length === 0) {
        continue;
      }

      messageLines.push(header);

      const sign = part.isHealing ? '+' : '-';
      const hpSuffix = part.healTemp ? ' врем. HP' : ' HP';

      if (!part.isHealing) {
        dealsDamage = true;
      }

      const blockRows: NonNullable<ChatBlock['rows']> = [];

      for (const contribution of visibleContributions) {
        const defenseSuffix = formatDamageDefenseSuffix(contribution.outcome);

        let line = `→ ${resolvePublicTargetName(contribution.entityId, contribution.entityName)}: ${formatDiceFormula(part.formula)} ${diceBreakdown}${sign}${contribution.applied}${hpSuffix}${defenseSuffix}${part.diceNote ?? ''}`;

        const effects = effectsByEntity.get(contribution.entityId);

        const showsEffects =
          effects !== undefined
          && !usedEffectEntities.has(contribution.entityId);

        if (effects && showsEffects) {
          usedEffectEntities.add(contribution.entityId);
          line += ` [${effects.join(', ')}]`;
        }

        messageLines.push(line);
        markHpRow(contribution.entityId, blockRows.length);

        blockRows.push({
          ...buildDamageChatRowLabel(rowKind),
          name: header,
          ...rowTarget(contribution.entityId, contribution.entityName),
          ...formatHpChangeValue(contribution.applied, part),
          // Наложенное ударом — тоже итог: видно сразу, а не в подробностях
          ...(effects && showsEffects && effects.length > 0
            ? { note: effects.join(', ') }
            : {}),
          detail: joinChatDetail([
            rollDetail,
            formatDamageDefenseNote(contribution.outcome),
          ]),
        });
      }

      summaryBlocks.push({ rows: blockRows });
    }

    // Эффекты целей, которых не назвала ни одна часть (у заклинания-эффекта
    // частей нет вовсе): без этой строки наложенное в чате не видно.
    const effectRows: NonNullable<ChatBlock['rows']> = [];

    for (const result of results) {
      const effects = effectsByEntity.get(result.actorId);

      if (effects && !usedEffectEntities.has(result.actorId)) {
        usedEffectEntities.add(result.actorId);

        messageLines.push(
          `→ ${resolvePublicTargetName(result.actorId, result.actorName)}: [${effects.join(', ')}]`,
        );

        effectRows.push({
          icon: SPELL_SUMMARY_LABELS.effectsIcon,
          name: SPELL_SUMMARY_LABELS.effects,
          ...rowTarget(result.actorId, result.actorName),
          ...(effects.length > 0 ? { note: effects.join(', ') } : {}),
        });
      }
    }

    if (effectRows.length > 0) {
      summaryBlocks.push({ rows: effectRows });
    }

    // Доп.урон от наложенных эффектов — отдельной группой (в HP уже учтён выше).
    for (const result of results) {
      const damageLines = effectDamageByEntity.get(result.actorId);

      if (!damageLines || damageLines.length === 0) {
        continue;
      }

      for (const damageLine of damageLines) {
        const breakdown =
          damageLine.values.length > 0
            ? `[${damageLine.values.join(', ')}] = `
            : '';

        messageLines.push(
          `${damageLine.typeLabel}${SPELL_SUMMARY_LABELS.effectDamageSuffix}`,
        );

        dealsDamage = true;

        messageLines.push(
          `→ ${resolvePublicTargetName(result.actorId, result.actorName)}: ${formatDiceFormula(damageLine.formula)} ${breakdown}-${damageLine.applied} HP${formatDamageDefenseSuffix(damageLine.outcome)}`,
        );

        markHpRow(result.actorId, 0);

        summaryBlocks.push({
          rows: [
            {
              icon: SPELL_SUMMARY_LABELS.effectsIcon,
              name: `${damageLine.typeLabel}${SPELL_SUMMARY_LABELS.effectDamageSuffix}`,
              ...rowTarget(result.actorId, result.actorName),
              ...formatHpChangeValue(damageLine.applied),
              detail: joinChatDetail([
                `${formatDiceFormula(damageLine.formula)} ${breakdown}${damageLine.applied}`,
                formatDamageDefenseNote(damageLine.outcome),
              ]),
            },
          ],
        });
      }
    }

    // Никого не задело и показать нечего — ни одной брошенной части. Только
    // тогда причина названа явно: пустая карточка читалась бы как поломка.
    // Брошенный «в пустоту» урон говорит сам за себя — строка «цель не
    // выбрана» под ним была бы шумом
    const emptyReason = cachedTemplate
      ? SPELL_NO_TARGETS_LABELS.emptyArea
      : SPELL_NO_TARGETS_LABELS.noTarget;

    const noTargetsReason =
      results.length === 0 && summaryBlocks.length === 0
        ? emptyReason
        : undefined;

    if (noTargetsReason) {
      messageLines.push(`→ ${noTargetsReason}`);
    }

    const summary = messageLines.join('\n');
    const attackMessageId = context.attack?.chatMessageId;

    // Хиты целей до и после — в подробности последней строки каждой цели:
    // видны всем, только если хиты цели открыты игрокам, иначе — мастеру
    const detailedBlocks = attachHpChangeDetails(
      summaryBlocks,
      results.flatMap((result) => {
        const placement = hpRowByEntity.get(result.actorId);

        return placement && result.hpChange
          ? [{ ...placement, change: result.hpChange }]
          : [];
      }),
    );

    // Отдельной карточке нужна шапка — чем действовали и по кому (если цель
    // одна); в карточке атаки её роль играет шапка броска. Сами строки урона
    // в обеих одни и те же
    const standaloneBlocks: ChatBlock[] = noTargetsReason
      ? [
          {
            ...buildActionChatHeader({
              name: spell.name,
              icon: context.chatIcon,
            }),
            note: noTargetsReason,
          },
        ]
      : headChatBlocks(
          buildActionChatHeader({
            name: spell.name,
            targets: results.map((result) =>
              toChatTarget(result.actorId, result.actorName),
            ),
            icon: context.chatIcon,
          }),
          detailedBlocks,
        );

    // Кости частей, урона эффектов и того, что эффекты считают при наложении:
    // по ним сервер узнаёт в карточке свои
    const rollCarriers = [
      ...parts,
      ...[...effectDamageByEntity.values()].flat(),
      ...targetEffectResults.values(),
    ];

    const serverRollIds = pickServerRollIds(rollCarriers);
    const visibility = buildTextVisibilityOptions(context.visibility);

    sendExtraRollCards(spell.name, rollCarriers, (content, marks) => {
      chatStore.sendMessage(content, 'text', undefined, undefined, {
        ...buildSpeakerChatOptions(context.casterId),
        ...visibility,
        ...marks,
      });
    });

    const chatOptions = dealsDamage
      ? buildCombatChatOptions(context.casterId, standaloneBlocks)
      : {
          ...buildSpeakerChatOptions(context.casterId),
          blocks: standaloneBlocks,
        };

    // Итог атаки дописывается в карточку её броска; без неё — отдельно
    if (
      attackMessageId
      && chatStore.appendToMessage(
        attackMessageId,
        summary,
        'text',
        undefined,
        {
          ...(dealsDamage
            ? buildAttackDamageChatOptions(buildDamageRecord(), detailedBlocks)
            : { blocks: detailedBlocks }),
          ...serverRollIds,
        },
      )
    ) {
      return;
    }

    chatStore.sendMessage(summary, 'text', undefined, undefined, {
      ...chatOptions,
      ...visibility,
      ...serverRollIds,
    });
  }

  return {
    resolveSpellDamageWithParts,
    writeEntityHpDelta,
    pickChooseTarget,
  };
}
