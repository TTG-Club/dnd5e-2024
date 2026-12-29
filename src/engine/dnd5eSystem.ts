import type {
  BaseActiveEffect,
  BaseActor,
  BaseCreature,
  BaseGameItem,
  CompendiumValueFormatter,
  ConditionDefinition,
  CustomArea,
  DiagonalRule,
  DiceRollData,
  DistanceUnit,
  EffectAura,
  EntityResource,
  EntitySightContext,
  EntityVitality,
  GridSettings,
  HealthCondition,
  ItemStorageFitInput,
  ItemStorageVerdict,
  MeasurementTemplate,
  MovementDiagonalRuleContext,
  MovementModes,
  SceneEntity,
  ScenePoint3d,
  ServerRollRequester,
  SightLineRuleContext,
  SystemClientEventContext,
  SystemCombatStateResult,
  SystemDeferredTrigger,
  SystemDistanceSubject,
  SystemEntityHeight,
  SystemGridDefaults,
  SystemLanguage,
  SystemRollResult,
  SystemSettingDefinition,
  SystemSightLineRule,
  SystemTokenMovement,
  SystemTriggerContext,
  SystemUnsupportedContext,
  SystemUnsupportedDecision,
  Token,
  TurnOrderMode,
  UnansweredRollRequest,
  UnansweredRollRequestAnswer,
  VttSystem,
} from '@vtt/shared';

import type { ActiveEffect, EffectSaveTiming } from './activeEffectTypes.js';
import type { AreaShiftOffset } from './areaShift.js';
import type { AreaShifts } from './areaShiftEntrants.js';
import type { BackgroundDefinition } from './backgroundTypes.js';
import type { CoveredAttackContext } from './cover.js';
import type { CoinAmounts, CoinDenomination } from './currencyTransfer.js';
import type { DndCombatState } from './damageApplication.js';
import type { DamageHit } from './damageHits.js';
import type { DamageApplyResult } from './damageUtils.js';
import type { DeathSaveDamage } from './deathSaves.js';
import type {
  DeferredEffectOutcome,
  EngineDeferredTrigger,
} from './deferredEffectSaves.js';
import type {
  DnDGameItem,
  DnDSceneEntity,
  Feature,
  Spell,
} from './dndEntities.js';
import type {
  DamageEventsResult,
  TriggerEventOptions,
} from './effectDamageEvents.js';
import type { TriggerSourcePreparer } from './effectPay.js';
import type {
  DeferredTurnTrigger,
  EffectTriggerSourceKind,
  SelfTriggerAnswers,
  SelfTriggerOptions,
  SelfTriggerReport,
} from './effectTriggerRunner.js';
import type { EffectTriggerArea } from './effectTriggerTypes.js';
import type { DndEntityLight } from './entityLight.js';
import type { DndEntityVision } from './entityVision.js';
import type { InventoryItemChange } from './itemTransfer.js';
import type {
  AreaEffectsSyncResult,
  AuraTriggerScene,
} from './positionalEffects.js';
import type { WorldRules } from './sceneCover.js';
import type { SceneSight } from './sceneSight.js';
import type { SystemClientEvent } from './systemClientEvents.js';
import type {
  DndRelatedTriggerResult,
  DndTriggerResult,
  TriggerChatMarks,
} from './triggerChat.js';
import type {
  EntryEffectOptions,
  SceneMoveOptions,
  TurnBoundaryPending,
  TurnDamageOutcome,
  TurnEffectsOptions,
  TurnHealingOutcome,
} from './turnEffects.js';

import {
  HEALTH_CONDITIONS,
  isActorEntity,
  isCreatureEntity,
  isRecord,
} from '@vtt/shared';

import { settleActionLimitsOnTurnStart } from './actionLimitTurn.js';
import {
  clearTurnSpends,
  isTurnMovementSpent,
  listBlockedConcentrationCasts,
  recordActionSpend,
} from './actionRestrictions.js';
import {
  ActiveEffectsArraySchema,
  isActiveEffect,
  isDnDEffect,
  isEffectOrigin,
} from './activeEffectTypes.js';
import {
  assertHitPointNumbers,
  normalizeActorData as normalizeDndActorData,
  validateActorData as validateDndActorData,
} from './actorValidation.js';
import { listAreaPaths } from './areaPath.js';
import { listAreaShiftEntrants } from './areaShiftEntrants.js';
import {
  D20_DICE_BY_MODE,
  resolveInitiativeRollMode,
  rollD20DataWithMode,
  RULES_DISTANCE_UNIT,
  RULES_FEET_PER_CELL,
} from './attackUtils.js';
import { shapeAuraCondition } from './auraCondition.js';
import {
  collectAllAuraEffects,
  calculateAmbientAuras as computeAmbientAuras,
  findEntitiesInArea,
} from './auraMath.js';
import { syncAutoAppliedConditions } from './autoConditions.js';
import { normalizeActor, normalizeCreature } from './calculations.js';
import { resolvePublicEntityName } from './chatTargets.js';
import { resolveClassLabel } from './classLabels.js';
import { CLASS_KEY_OPTIONS } from './classTypes.js';
import { recordCombatBaseline } from './combatEffectChanges.js';
import {
  listConcentrationEffects,
  withoutCastEffects,
} from './concentration.js';
import { DEATH_CONDITION_KEY } from './conditionKeys.js';
import {
  buildConditionActiveEffect,
  dropConditionEffects,
  getConditionEntry,
  isOwnConditionEffect,
  listConditions,
} from './conditionTemplates.js';
import {
  BASE_UNARMORED_AC,
  CREATURE_CATEGORIES,
  CREATURE_SIZE_LABELS,
  DEFAULT_ACTOR,
  DND_SECONDS_PER_ROUND,
  RARITY_LABELS,
} from './consts.js';
import { isGrantedCover } from './cover.js';
import {
  getEntityCoins,
  giveCoinsToEntity,
  listCoinDenominations,
  takeCoinsFromEntity,
} from './currencyTransfer.js';
import {
  applyCombatState as applyCombatStateImpl,
  applyEffectsToEntity as applyEffectsToEntityImpl,
  applyTargetDamage as applyTargetDamageImpl,
  getEntityActiveFlags as getEntityActiveFlagsImpl,
  getEntityArmorClass as getEntityArmorClassImpl,
  pickCombatState as pickCombatStateImpl,
  resolveSnapshotHitPoints,
  writeCombatState,
} from './damageApplication.js';
import { clampDamageHits, toDamageHits } from './damageHits.js';
import { getSpellDamageParts } from './damageParts.js';
import {
  clearDeathStateAboveZeroHp,
  formatDeathSaveSummary,
  isActorDead,
  isEntityAtZeroHp,
  settleDeathSaveDamage,
  syncDeathSavesWithHp,
  syncFallNumber,
} from './deathSaves.js';
import {
  isCreatureDeadByHitPoints,
  syncCreatureDeathCondition,
} from './deathState.js';
import {
  formatDeferredEffectsSummary,
  requestTriggerAsk,
  requestTriggerChoice,
  requestTurnTriggerSave,
} from './deferredEffectSaves.js';
import {
  rollDamageFormula as rollDamageFormulaImpl,
  toRollableFormula,
} from './diceFormula.js';
import {
  claimEffectActivation,
  REST_TRIGGER_SUMMARY_LABEL,
  SELF_TRIGGER_SUMMARY_LABEL,
  settleEffectActivation,
  settleEffectSelfActions,
  settleItemEffectActivation,
} from './effectActivation.js';
import { effectIdentityKey } from './effectAutomation.js';
import { findEffectChangeValueError } from './effectChangeValue.js';
import {
  settleAllyHurtEvents,
  settleAppliedEvents,
  settleAttackRollTriggers,
  settleConditionLostEvents,
  settleDamageDealtEvents,
  settleDamageEvents,
  settleDownedOtherEvents,
  settleEffectActionEvents,
  settleHealingEvents,
  settleMovementEvents,
} from './effectDamageEvents.js';
import {
  collectActiveEffects,
  resolveActorStats,
  resolveTotalMovementSpeed,
} from './effectPipeline.js';
import {
  formatEffectRequesterLabel,
  shouldRequestEffectSave,
} from './effectSaveAcquisition.js';
import {
  buildTriggerSources,
  EFFECT_TRIGGER_SOURCE_KINDS,
  hasSourceTurnTriggers,
  processTurnEffects,
  runSpellCastTriggers,
} from './effectTriggerRunner.js';
import { isLegacyTrigger, listEffectEventTriggers } from './effectTriggers.js';
import { isDndActor, isDndSceneEntity } from './entityGuards.js';
import { resolveEntityLight as resolveEntityLightImpl } from './entityLight.js';
import { resolveEntityVision as resolveEntityVisionImpl } from './entityVision.js';
import { applyFallToEntity, resolveDndUnsupported } from './falling.js';
import { buildFeatGrantsSummary } from './featGrantsSummary.js';
import {
  clampCurrentHpToLoweredMax,
  HIT_POINTS_RESOURCE_KEY,
  HIT_POINTS_RESOURCE_LABEL,
  removeEffectsWithinMaxHp,
  resolveEntityCurrentHp,
  resolveEntityMaxHp,
  resolveEntityTempHp,
} from './hitPoints.js';
import {
  canStoreItem as canStoreItemImpl,
  isContainerItem as isContainerItemImpl,
} from './itemContainer.js';
import { getSceneItemIcon } from './itemIcon.js';
import { withEntityItemImage, withItemImage } from './itemImage.js';
import { validateGameItem } from './itemSchemas.js';
import {
  giveItemToEntity as giveItemToEntityImpl,
  listEntityItems as listEntityItemsImpl,
  takeItemFromEntity as takeItemFromEntityImpl,
  transferItem,
} from './itemTransfer.js';
import { listEntityLanguages, listReferenceLanguages } from './languages.js';
import {
  buildMovementModes,
  resolveJumpDistances,
  resolveMovementModesState,
  resolveTurnSpeed,
} from './movementModes.js';
import {
  reconcileClimbingMode,
  reconcileMovementMode,
} from './movementModeSync.js';
import {
  applyAuraTriggerEffects as computeAuraTriggerEffects,
  runPresenceTriggerSources,
  syncActorAreaEffects,
} from './positionalEffects.js';
import { settleRestTriggersInPlace } from './restEngine.js';
import { createContextSceneCover, isAutoCoverEnabled } from './sceneCover.js';
import { getVerticalRangeGap, resolveDndEntityHeight } from './sceneLevels.js';
import {
  reconcileScenePresence,
  releaseOffSceneEffects,
} from './scenePresence.js';
import { createContextSightSource, createSceneSight } from './sceneSight.js';
import { answerSavingThrowOnServer } from './serverSaveAnswer.js';
import { SPELL_SCHOOL_LABELS } from './spellTypes.js';
import { damagePartIsHealing } from './spellUtils.js';
import {
  isSystemClientEventAllowedOnPause,
  parseSystemClientEvent,
} from './systemClientEvents.js';
import { SYSTEM_ID } from './systemId.js';
import {
  pickMovementDiagonalRule,
  pickSightLineRule,
  SYSTEM_SETTING_DEFINITIONS,
} from './systemSettings.js';
import {
  isPointInTemplate as isPointInTemplateGeometry,
  isPointInTemplateVolume,
} from './templateGeometry.js';
import {
  entityIgnoresTerrainCost as entityIgnoresTerrainCostImpl,
  resolveAreaTerrainCost,
} from './terrainCost.js';
import { resolveTokenSight } from './tokenSight.js';
import {
  DAMAGE_CHAT_TONE,
  joinChatSummary,
  mapDeferredResults,
  toGuardedResult,
} from './triggerChat.js';
import { listChoiceCandidates } from './triggerChoice.js';
import {
  appendEffectsSummaryNotes,
  buildEffectDiceRolls,
  decrementActorEffectDurations,
  expireTurnEffects as expireEntityTurnEffects,
  expireOutsiderTurnEffects,
  formatEffectsSummary,
  formatEntrySaveStatus,
  formatRecurringSaveStatus,
  formatTurnEffectsMessage,
  hasEffectsToSettleByWorldTime,
  resolveReachableSourceId,
  resolveTurnSummaryLabel,
  settleEffectsByWorldTime,
} from './turnEffects.js';

/** Возможности ядра вместе с правилами мира, от имени которого оно зовёт */
type WorldTriggerContext = SystemTriggerContext & WorldRules;

/** То же — для события правил от клиента */
type WorldClientEventContext = SystemClientEventContext & WorldRules;

/**
 * Контекст, из которого не дотянуться до других: соседей и чужих сущностей
 * нет, фишки и области на карте стоят. С ним сервер выполняет события, которые
 * идут на паузе, — что бы ни прислал клиент, чужим оно ничего не сделает.
 *
 * @param context - возможности ядра
 * @param subjectId - носитель: только он и виден
 * @returns урезанный контекст
 */
function limitContextToSubject<Context extends SystemTriggerContext>(
  context: Context,
  subjectId: string,
): Context {
  return {
    ...context,
    getEntity: (entityId: string) =>
      entityId === subjectId ? context.getEntity?.(entityId) : undefined,
    getSceneSurroundings: undefined,
    moveToken: undefined,
    takeTokenOffScene: undefined,
    returnTokenToScene: undefined,
    moveArea: undefined,
    setTokenMovementMode: undefined,
  };
}

/** Подпись момента в сводке сработавших зон */
const AREA_SUMMARY_LABEL = 'область';

/** Подпись момента в сводке сработавших аур */
const AURA_SUMMARY_LABEL = 'аура';

/** Подпись момента в сводке срабатываний пути носителя */
const MOVEMENT_SUMMARY_LABEL = 'путь';

/**
 * Метка ожидания спасброска против урона каждый ход: у эффекта с уроном и
 * повторным спасброском на одной границе хода висят два разных запроса.
 */
const TURN_DAMAGE_SAVE_KEY = 'damage';

/**
 * Хвост метки ожидания по этапу срабатывания хода. Прежний ключ этапа
 * наложений пуст: старые ожидания не должны сдвинуться.
 */
const TURN_STAGE_KEYS = {
  damage: `:${TURN_DAMAGE_SAVE_KEY}`,
  effects: '',
  choice: ':choice',
  ask: ':ask',
} as const;

/**
 * Метка ожидания спасброска на ходу наложившего: один эффект срабатывает и на
 * своём ходу, и на ходу наложившего — ответы ждутся порознь.
 */
const SOURCE_TURN_SAVE_KEY = 'source';

/** Подпись момента в сводке событий урона */
const DAMAGE_EVENTS_SUMMARY_LABEL = 'от урона';

/** Подпись момента в сводке срабатываний «при наложении» */
const APPLIED_EVENTS_SUMMARY_LABEL = 'при наложении';

/** Подпись момента в сводке срабатываний «когда носителя вылечили» */
const HEALING_EVENTS_SUMMARY_LABEL = 'от лечения';

/** Подпись момента в сводке срабатываний «состояние снялось» */
const CONDITION_LOST_SUMMARY_LABEL = 'при снятии состояния';

/** Сводка в чат: у сущности закончился один эффект по сроку */
const EFFECT_EXPIRED_SUMMARY_ONE = 'закончился эффект';

/** Сводка в чат: у сущности закончилось несколько эффектов по сроку */
const EFFECT_EXPIRED_SUMMARY_MANY = 'закончились эффекты';

/**
 * Строка в чат об эффектах, закончившихся по сроку: одна на сущность за
 * границу хода, раунда или часов, сколько бы эффектов ни кончилось. Имя —
 * публичное: скрытое имя цели в чат не попадает.
 *
 * @param entity - носитель
 * @param expired - эффекты, снятые по сроку
 * @returns строка для чата; `null` — снятых эффектов с названием нет
 */
export function formatExpiredEffectsSummary(
  entity: SceneEntity,
  expired: readonly ActiveEffect[],
): string | null {
  const names = [
    ...new Set(
      expired
        .map((effect) => effect.name.trim())
        .filter((name) => name.length > 0),
    ),
  ];

  if (names.length === 0) {
    return null;
  }

  const label =
    names.length === 1
      ? EFFECT_EXPIRED_SUMMARY_ONE
      : EFFECT_EXPIRED_SUMMARY_MANY;

  return `${resolvePublicEntityName(entity)}: ${label} ${names.map((name) => `«${name}»`).join(', ')}`;
}

/** Подпись момента в сводке срабатываний «носитель свалил цель» */
const DOWNED_OTHER_SUMMARY_LABEL = 'когда цель свалена';

/** Подпись сводки события «на глазах носителя ранили союзника» */
const ALLY_HURT_SUMMARY_LABEL = 'когда ранили союзника на глазах';

/** Подпись сводки события «носитель нанёс урон» */
const DAMAGE_DEALT_SUMMARY_LABEL = 'когда нанёс урон';

/**
 * Состояния, снятые снимком: те, чьих эффектов в новом списке не стало.
 *
 * Повторное наложение снятием не считается: `mergeAppliedEffects` заменяет
 * прежний эффект новым с другим id, но носитель состояния не терял. Иначе
 * второй выстрел дроу по отравленной цели тут же снимал бы с неё сон,
 * который держится, «пока цель отравлена».
 *
 * @param before - эффекты до снимка
 * @param after - эффекты после
 * @returns ключи снятых состояний без повторов
 */
function listLostConditions(
  before: readonly ActiveEffect[],
  after: readonly ActiveEffect[],
): string[] {
  const kept = new Set(after.map((effect) => effect.id));

  const activeKeys = new Set(
    after.filter((effect) => !effect.disabled).map(effectIdentityKey),
  );

  return [
    ...new Set(
      before.flatMap((effect) =>
        !kept.has(effect.id)
        && !activeKeys.has(effectIdentityKey(effect))
        && effect.conditionKey
          ? [effect.conditionKey]
          : [],
      ),
    ),
  ];
}

/**
 * Кубики эффектов сущности полем исхода для ядра (без бросков поля нет) и
 * пометка урона: по ней серверная часть окрашивает сообщение.
 *
 * @param entityName - имя сущности
 * @param damageOutcomes - исходы урона
 * @param healingOutcomes - исходы лечения
 * @returns поля бросков и окраски для исхода
 */
function effectRollsField(
  entityName: string,
  damageOutcomes: readonly TurnDamageOutcome[],
  healingOutcomes: readonly TurnHealingOutcome[],
): Pick<DndTriggerResult, 'chatRolls' | 'chatTone'> {
  const chatRolls = buildEffectDiceRolls(
    entityName,
    damageOutcomes,
    healingOutcomes,
  );

  return {
    ...(chatRolls.length > 0 ? { chatRolls } : {}),
    ...(damageOutcomes.length > 0 ? { chatTone: DAMAGE_CHAT_TONE } : {}),
  };
}

/** Отказ в записи боевого снимка: ядро ничего не фиксирует */
const REJECTED_COMBAT_STATE: SystemCombatStateResult = {
  accepted: false,
  changed: false,
  chatSummary: null,
};

/**
 * Сводка отложенного исхода зоны, ауры или события для чата.
 *
 * @param label - подпись момента («область», «аура»)
 * @returns функция: сущность и исход → сводка
 */
function formatEntryDeferredSummary(
  label: string,
): (entity: DnDSceneEntity, outcome: DeferredEffectOutcome) => string | null {
  return (entity, outcome) =>
    formatDeferredEffectsSummary(
      resolvePublicEntityName(entity),
      label,
      outcome,
      formatEntrySaveStatus,
    );
}

/**
 * Поиск сущности ядра в форме D&D: сущность без данных системы — как не
 * найденная, применять к ней правила D&D нечего.
 *
 * @param getEntity - поиск сущности ядра; поле контекста необязательное и
 *   может не прийти (например, прогон на клиенте)
 * @returns функция: id → сущность D&D
 */
function toDndEntityResolver(
  getEntity: ((entityId: string) => SceneEntity | undefined) | undefined,
): (entityId: string) => DnDSceneEntity | undefined {
  return (entityId) => {
    const found = getEntity?.(entityId);

    return found && isDndSceneEntity(found) ? found : undefined;
  };
}

/**
 * Переводит срабатывания движка, ждущие ответа игрока, в контракт ядра:
 * функция применения получает нейтральную сущность и отдаёт флаг изменения,
 * готовую сводку для чата и новые ожидания.
 *
 * Урон, нанесённый по ответу (урон на ходу, вход в зону), будит события урона,
 * если передан контекст. Ответы самих событий урона его не передают: их урон
 * новых событий не порождает.
 *
 * @param triggers - срабатывания движка
 * @param formatSummary - сводка исхода для чата
 * @param damageEventsContext - контекст событий урона от урона по ответу
 * @returns срабатывания для ядра либо `undefined`, если ждать нечего
 */
function toSystemDeferredTriggers(
  triggers: readonly EngineDeferredTrigger[],
  formatSummary: (
    entity: DnDSceneEntity,
    outcome: DeferredEffectOutcome,
  ) => string | null,
  damageEventsContext?: WorldTriggerContext,
): SystemDeferredTrigger[] | undefined {
  if (triggers.length === 0) {
    return undefined;
  }

  return triggers.map((trigger) => ({
    entityId: trigger.entityId,
    blocksMovement: trigger.blocksMovement,
    resolution: trigger.resolution.then((apply) =>
      apply
        ? (entity: SceneEntity): DndTriggerResult => {
            // Ядро отдаёт живую сущность нейтральной формы: без данных системы
            // применять правила D&D не к чему
            if (!isDndSceneEntity(entity)) {
              return { changed: false, chatSummary: null };
            }

            const hpBefore = resolveEntityCurrentHp(entity);
            const outcome = apply(entity);

            const applied: DndTriggerResult = {
              changed: outcome.changed,
              chatSummary: formatSummary(entity, outcome),
              ...effectRollsField(
                resolvePublicEntityName(entity),
                outcome.damageOutcomes,
                outcome.healingOutcomes,
              ),
              deferred: toSystemDeferredTriggers(
                outcome.deferred ?? [],
                formatSummary,
              ),
            };

            return damageEventsContext
              ? withDamageEvents(
                  entity,
                  hpBefore,
                  toDamageHits(outcome.damageOutcomes),
                  damageEventsContext,
                  applied,
                )
              : withDeathSaves(
                  entity,
                  toDamageHits(outcome.damageOutcomes),
                  applied,
                );
          }
        : null,
    ),
  }));
}

/**
 * Складывает два исхода одной сущности: изменения, сводки, ожидания и другие
 * сущности. Строка «только ведущему» идёт своим полем и с общей сводкой не
 * смешивается.
 *
 * @param base - основной исход
 * @param extra - добавочный исход
 * @returns общий исход
 */
function mergeTriggerResults(
  base: DndTriggerResult,
  extra: DndTriggerResult,
): DndTriggerResult {
  const chatSummary = joinChatSummary([base.chatSummary, extra.chatSummary]);
  const chatTone = base.chatTone ?? extra.chatTone;

  const guardedSummary = joinChatSummary([
    base.guardedSummary,
    extra.guardedSummary,
  ]);

  const deferred = [...(base.deferred ?? []), ...(extra.deferred ?? [])];
  const related = [...(base.related ?? []), ...(extra.related ?? [])];
  const chatRolls = [...(base.chatRolls ?? []), ...(extra.chatRolls ?? [])];

  return {
    changed: base.changed || extra.changed,
    chatSummary,
    ...(chatTone ? { chatTone } : {}),
    ...(guardedSummary ? { guardedSummary } : {}),
    // Закрытую строку нельзя открыть, приписав к ней обычную
    ...(base.isSummarySecret || extra.isSummarySecret
      ? { isSummarySecret: true }
      : {}),
    ...(chatRolls.length > 0 ? { chatRolls } : {}),
    ...(deferred.length > 0 ? { deferred } : {}),
    ...(related.length > 0 ? { related } : {}),
  };
}

/**
 * Сверяет фишку сущности с её эффектами после срабатывания правил: эффект с
 * флагом «убран со сцены» наложили — фишка уходит, сняли — возвращается.
 *
 * Стоит на выходе хуков, которые накладывают и снимают эффекты: боевой
 * снимок, ход, срок, конец каста, событие клиента. В хуках зон, аур и пути её
 * нет намеренно: уход фишки сам выводит её из зоны, и зона, которая убирает
 * стоящих в ней, гоняла бы фишку туда-обратно.
 *
 * @param entity - сущность, чьи эффекты могли измениться
 * @param context - возможности ядра
 * @param result - исход срабатывания
 * @returns тот же исход; со строкой в чат, если фишка вернулась поверх другой
 */
function withScenePresence<Result extends DndTriggerResult>(
  entity: SceneEntity,
  context: WorldTriggerContext | undefined,
  result: Result,
): Result {
  if (!isDndSceneEntity(entity)) {
    return result;
  }

  // Вид перемещения фишки — по тем же эффектам: левитация поднимает,
  // кончившийся «Полёт» выключает вид, и ядро роняет летуна
  reconcileMovementMode(entity, context);

  const note = reconcileScenePresence(entity, context);

  if (!note) {
    return result;
  }

  return {
    ...result,
    chatSummary: joinChatSummary([result.chatSummary, note]),
  };
}

/**
 * Сверка фишки с эффектами — только если хук что-то изменил. Для хуков, которые
 * ядро зовёт у каждой сущности мира (границы хода и раунда): у неизменившейся
 * сверять нечего, а сама сверка спрашивает ядро о фишке на сцене.
 *
 * @param entity - сущность, чьи эффекты могли измениться
 * @param context - возможности ядра
 * @param result - исход срабатывания
 * @returns тот же исход; после сверки — со строкой в чат, если фишка вернулась
 */
function withChangedScenePresence<Result extends DndTriggerResult>(
  entity: SceneEntity,
  context: WorldTriggerContext | undefined,
  result: Result,
): Result {
  return result.changed ? withScenePresence(entity, context, result) : result;
}

/**
 * Погиб ли персонаж: хиты на нуле и на нём метка «Мёртв» (три проваленных
 * спасброска от смерти, урон не меньше максимума, срабатывание «Убить»).
 * Метка при хитах выше нуля не в счёт: нормализация снимает её при подъёме, а
 * до записи персонаж всё равно стоит на ногах. Общее правило и для выбывания
 * из боя, и для слова над фишкой — чтобы они не расходились.
 *
 * @param entity - сущность в форме D&D
 * @returns `true`, если это погибший персонаж
 */
function isDeadCharacter(entity: SceneEntity): boolean {
  return isDndActor(entity) && isEntityAtZeroHp(entity) && isActorDead(entity);
}

/**
 * Есть ли у сущности работа на ходу наложившего `turnActorId`
 * ({@link hasSourceTurnTriggers}). Ауры того, чей ход, берутся с его живой
 * записи; ядро, которое записи не отдаёт, проверку не проходит — тогда
 * прогоняется всё, как раньше.
 *
 * @param entity - сущность мира
 * @param turnActorId - чей ход
 * @param timing - начало или конец хода
 * @param context - возможности ядра
 * @returns `false`, если прогонять заведомо нечего
 */
function hasSourceTurnWork(
  entity: SceneEntity,
  turnActorId: string,
  timing: EffectSaveTiming,
  context: SystemTriggerContext | undefined,
): boolean {
  if (!isDndSceneEntity(entity)) {
    return false;
  }

  if (!context?.getEntity) {
    return true;
  }

  const turnActor = context.getEntity(turnActorId);

  const turnActorAuras =
    turnActor && isDndSceneEntity(turnActor)
      ? collectAllAuraEffects(turnActor)
      : [];

  return hasSourceTurnTriggers(entity, timing, turnActorId, turnActorAuras);
}

/**
 * Урон по персонажу на нуле хитов — провалы спасбросков от смерти, а урон не
 * меньше максимума — смерть. Итог добавляется к исходу того, что урон нанесло.
 * МУТИРУЕТ персонажа.
 *
 * @param entity - сущность с записанным уроном
 * @param hits - урон, как он лёг на хиты
 * @param base - исход того, что нанесло урон
 * @param hpBefore - хиты до урона — для ударов, которые их не называют
 * @returns общий исход
 */
function withDeathSaves(
  entity: DnDSceneEntity,
  hits: readonly DeathSaveDamage[],
  base: DndTriggerResult,
  hpBefore = 0,
): DndTriggerResult {
  const deathSave = settleDeathSaveDamage(entity, hpBefore, hits);

  return deathSave
    ? mergeTriggerResults(base, {
        changed: true,
        chatSummary: formatDeathSaveSummary(
          resolvePublicEntityName(entity),
          deathSave,
          'damage',
        ),
      })
    : base;
}

/**
 * Другие стороны событий: кому достались действия и что с ними стало. МУТИРУЕТ
 * их: урон по лежащему на нуле двигает спасброски от смерти.
 *
 * @param events - итог событий
 * @param label - подпись момента в сводке
 * @returns исходы других сторон для ядра
 */
function toRelatedTriggerResults(
  events: DamageEventsResult,
  label: string,
): DndRelatedTriggerResult[] {
  return events.related.map((outcome) => ({
    entity: outcome.entity,
    ...withDeathSaves(outcome.entity, toDamageHits(outcome.damageOutcomes), {
      changed: outcome.changed,
      chatSummary: appendEffectsSummaryNotes(
        formatEffectsSummary(
          resolvePublicEntityName(outcome.entity),
          label,
          outcome.damageOutcomes,
          outcome.saveOutcomes,
          formatEntrySaveStatus,
          outcome.healingOutcomes,
        ),
        resolvePublicEntityName(outcome.entity),
        label,
        outcome.notes,
      ),
      ...effectRollsField(
        resolvePublicEntityName(outcome.entity),
        outcome.damageOutcomes,
        outcome.healingOutcomes,
      ),
    }),
  }));
}

/**
 * Итог событий урона или наложения в контракте ядра: сводка и кубики
 * субъекта, ожидания ответа и другие стороны, которым достались действия.
 * МУТИРУЕТ стороны: урон по лежащему на нуле двигает спасброски от смерти.
 *
 * @param entity - субъект
 * @param events - итог событий
 * @param label - подпись момента в сводке
 * @returns исход для ядра
 */
function toDamageEventsTriggerResult(
  entity: DnDSceneEntity,
  events: DamageEventsResult,
  label: string = DAMAGE_EVENTS_SUMMARY_LABEL,
): DndTriggerResult {
  const related = toRelatedTriggerResults(events, label);

  return withDeathSaves(entity, toDamageHits(events.damageOutcomes), {
    changed: events.changed,
    chatSummary: appendEffectsSummaryNotes(
      formatEffectsSummary(
        resolvePublicEntityName(entity),
        label,
        events.damageOutcomes,
        events.saveOutcomes,
        formatEntrySaveStatus,
        events.healingOutcomes,
      ),
      resolvePublicEntityName(entity),
      label,
      events.notes,
    ),
    ...effectRollsField(
      resolvePublicEntityName(entity),
      events.damageOutcomes,
      events.healingOutcomes,
    ),
    deferred: toSystemDeferredTriggers(
      events.deferred,
      formatEntryDeferredSummary(label),
    ),
    ...(related.length > 0 ? { related } : {}),
  });
}

/**
 * Прогоняет события урона у сущности, в которую уже записан урон, и добавляет
 * их исход к исходу того, что урон нанесло.
 *
 * @param entity - субъект с записанным уроном
 * @param hpBefore - хиты до урона
 * @param hits - удары
 * @param context - возможности ядра
 * @param base - исход того, что нанесло урон
 * @param newEffectIds - эффекты, наложенные вместе с уроном: его они не слышат
 * @param deathSaveHits - удары для спасбросков от смерти — до среза по потере
 *   хитов: у лежащего на нуле потеря всегда ноль
 * @returns общий исход
 */
function withDamageEvents(
  entity: DnDSceneEntity,
  hpBefore: number,
  hits: readonly DamageHit[],
  context: WorldTriggerContext | undefined,
  base: DndTriggerResult,
  newEffectIds?: ReadonlySet<string>,
  deathSaveHits: readonly DamageHit[] = hits,
): DndTriggerResult {
  // Урон по лежащему на нуле — провалы спасбросков от смерти
  const withDeathSave = withDeathSaves(entity, deathSaveHits, base, hpBefore);

  if (hits.length === 0) {
    return withDeathSave;
  }

  const events = settleDamageEvents(entity, hits, {
    ...buildTriggerEventOptions(entity, context),
    hpBefore,
    newEffectIds,
  });

  return mergeTriggerResults(
    withDeathSave,
    toDamageEventsTriggerResult(entity, events),
  );
}

/**
 * Сцена и перемещения ядра для срабатываний сущности: по ним считаются толчок
 * фишки, сдвиг зоны и укрытие от чужого источника.
 *
 * @param entity - субъект
 * @param context - возможности ядра
 * @returns сцена вокруг субъекта, перемещения и укрытие
 */
function toSceneMoveOptions(
  entity: DnDSceneEntity,
  context: WorldTriggerContext | undefined,
): SceneMoveOptions {
  return {
    surroundings: context?.getSceneSurroundings?.(entity) ?? null,
    moveToken: context?.moveToken,
    moveArea: context?.moveArea,
    cover: createContextSceneCover(entity, context),
  };
}

/**
 * С чем прогоняются события урона и наложения у сущности.
 *
 * @param entity - субъект
 * @param context - возможности ядра
 * @returns опции событий
 */
function buildTriggerEventOptions(
  entity: DnDSceneEntity,
  context: WorldTriggerContext | undefined,
): TriggerEventOptions {
  return {
    requestRoll: context?.requestRoll,
    ambientEffects: toAmbientResolver(context)(entity),
    inCombat: context?.isInCombat?.(entity) ?? false,
    activeTurnActorId: context?.getActiveTurnActorId?.() ?? null,
    combatRound: toCombatRound(context),
    sight: toSceneSight(context),
    getEntity: toDndEntityResolver(context?.getEntity),
    endCast: toCastEnder(context, entity.id),
    listEntitiesInArea: toAreaLister(context),
    ...toSceneMoveOptions(entity, context),
  };
}

/**
 * Поиск соседей по сцене: им пользуются и «всем в радиусе», и отбор кандидатов
 * выбора. Соседей даёт ядро; не передало их — в радиусе никого.
 *
 * @param context - возможности ядра
 * @returns поиск существ в радиусе от субъекта
 */
function toAreaLister(
  context: WorldTriggerContext | undefined,
): (subject: DnDSceneEntity, area: EffectTriggerArea) => DnDSceneEntity[] {
  return (subject, area) =>
    findEntitiesInArea(context?.getSceneSurroundings?.(subject), area, subject);
}

/**
 * Запрос выбора цели у срабатывания границы хода: кандидаты берутся со сцены,
 * вопрос уходит выбирающему.
 *
 * @param entity - субъект срабатывания
 * @param turnTrigger - отложенное срабатывание границы хода
 * @param requestRoll - запрос от ядра
 * @param listEntitiesInArea - поиск соседей по сцене
 * @param answerOptions - опции наложения этой границы хода
 * @param prepare - подготовка срабатывания по ответу (оплата цены)
 * @returns отложенное срабатывание; `null`, если выбирать не из кого
 */
function requestTurnTriggerChoice(
  entity: DnDSceneEntity,
  turnTrigger: DeferredTurnTrigger,
  requestRoll: ServerRollRequester,
  listEntitiesInArea: (
    subject: DnDSceneEntity,
    area: EffectTriggerArea,
  ) => DnDSceneEntity[],
  answerOptions: EntryEffectOptions,
  prepare?: TriggerSourcePreparer,
): EngineDeferredTrigger | null {
  const { choice } = turnTrigger.trigger;

  if (!choice) {
    return null;
  }

  return requestTriggerChoice(
    entity,
    turnTrigger,
    listChoiceCandidates(entity, choice, { listEntitiesInArea }),
    choice,
    requestRoll,
    formatEffectRequesterLabel(turnTrigger.effect.name),
    answerOptions,
    prepare,
  );
}

/**
 * Проверка «наложивший эффект в пределах N футов»: ищет его среди соседей по
 * сцене. Старое ядро соседей не отдаёт — тогда расстояние неизвестно и часть
 * условия о нём не выполняется.
 *
 * @param subject - субъект срабатывания
 * @param context - возможности ядра
 * @returns проверка расстояния либо `undefined`, если сцены нет
 */
function toSourceProximityResolver(
  subject: DnDSceneEntity,
  context: WorldTriggerContext | undefined,
): ((sourceId: string, feet: number) => boolean) | undefined {
  if (!context?.getSceneSurroundings) {
    return undefined;
  }

  return (sourceId, feet) =>
    findEntitiesInArea(context.getSceneSurroundings?.(subject), {
      radius: feet,
    }).some((entity) => entity.id === sourceId);
}

/**
 * Видимость и свет сцены из контекста ядра: правило D&D поверх его фактов
 * (`sceneSight.ts`). Факты ядро даёт не на всяком пути (`getSightBetween` —
 * необязательный член контекста); без них условия «вижу / не вижу» и «на
 * свету / в темноте» молчат.
 *
 * @param context - контекст срабатывания от ядра
 * @returns видимость и свет либо `undefined`
 */
function toSceneSight(
  context: WorldTriggerContext | undefined,
): SceneSight | undefined {
  return createSceneSight(createContextSightSource(context));
}

/**
 * Номер идущего раунда из контекста ядра. Старое ядро номера не отдаёт, вне
 * боя его нет — тогда расписание «на раунде N» молчит.
 *
 * @param context - контекст срабатывания от ядра
 * @returns номер раунда либо `undefined`
 */
function toCombatRound(
  context: WorldTriggerContext | undefined,
): number | undefined {
  return context?.getCombatRound?.() ?? undefined;
}

/**
 * Ауры чужих токенов из контекста ядра в форме D&D. Старое ядро аур не отдаёт —
 * тогда их нет.
 *
 * @param context - контекст срабатывания от ядра
 * @returns функция: сущность → её ауры
 */
function toAmbientResolver(
  context: WorldTriggerContext | undefined,
): (entity: SceneEntity) => ActiveEffect[] {
  return (entity) =>
    (context?.resolveAmbientEffects?.(entity) ?? []).filter(isDnDEffect);
}

/**
 * Конец каста эффекта через ядро: каст закончит заклинатель, наложивший
 * эффект. Старое ядро касты не заканчивает — тогда снимается только сам эффект.
 *
 * @param context - контекст срабатывания от ядра
 * @param carrierId - носитель эффекта: заклинатель, если наложивший неизвестен
 * @returns функция: эффект → закончить его каст
 */
function toCastEnder(
  context: WorldTriggerContext | undefined,
  carrierId: string,
): ((effect: ActiveEffect) => void) | undefined {
  const endCasts = context?.endCasts;

  if (!endCasts) {
    return undefined;
  }

  return (effect) => {
    if (effect.castId) {
      endCasts(effect.sourceActorId ?? carrierId, [effect.castId]);
    }
  };
}

/**
 * В бою ли сущность с таким id — по живой записи мира.
 *
 * @param context - контекст срабатывания от ядра
 * @param entityId - id сущности
 * @returns `true`, если она участник идущего боя
 */
function isCombatantId(
  context: WorldTriggerContext | undefined,
  entityId: string,
): boolean {
  const other = context?.getEntity?.(entityId);

  return other !== undefined && context?.isInCombat?.(other) === true;
}

/**
 * Какие эффекты «до хода» сущности ждут границы хода в идущем бою: носитель
 * или наложивший-якорь — участник. Остальным срок ведут часы. Ядро без ответа
 * «в бою ли» часы в бою не двигает — тогда боя для них нет.
 *
 * @param entity - носитель эффектов
 * @param context - контекст срабатывания от ядра
 * @returns проверка эффекта
 */
function toTurnBoundaryPending(
  entity: DnDSceneEntity,
  context: WorldTriggerContext | undefined,
): TurnBoundaryPending {
  return (effect) =>
    context?.isInCombat?.(entity) === true
    || resolveReachableSourceId(effect, (entityId) =>
      isCombatantId(context, entityId),
    ) !== undefined;
}

/**
 * Эффекты кастов, ушедшие с сущности: по сроку заклинание для носителя
 * кончилось так же, как с концом каста.
 *
 * @param effectsBefore - эффекты до снятия
 * @param effectsAfter - эффекты после снятия
 * @returns снятые эффекты с кастом
 */
function listRemovedCastEffects(
  effectsBefore: readonly ActiveEffect[],
  effectsAfter: readonly ActiveEffect[],
): ActiveEffect[] {
  const keptIds = new Set(effectsAfter.map((effect) => effect.id));

  return effectsBefore.filter(
    (effect) => effect.castId !== undefined && !keptIds.has(effect.id),
  );
}

/**
 * Снимает истёкшие эффекты и заканчивает касты меток концентрации, которые
 * истекли вместе с ними. Состояние, кончившееся по сроку, запускает
 * срабатывания «когда с носителя снимается состояние» — их исход уходит ядру
 * целиком. Упавший максимум хитов («Подмога» кончилась) опускает текущие.
 *
 * Эффект каста, истёкший по сроку, запускает «когда заклинание
 * заканчивается»: метка концентрации и эффект «Ускорения» истекают одним
 * проходом, и конец каста снять его уже не успевает — без этого вялость
 * зависела бы от порядка снятия.
 *
 * @param entity - сущность
 * @param context - контекст срабатывания от ядра
 * @param expire - снятие истёкших эффектов
 * @returns исход для ядра: изменилась ли сущность и что сделали срабатывания
 */
function expireWithConcentration(
  entity: DnDSceneEntity,
  context: WorldTriggerContext | undefined,
  expire: (entity: DnDSceneEntity) => boolean,
): DndTriggerResult {
  const before = listConcentrationEffects(entity.activeEffects);
  const effectsBefore = entity.activeEffects ?? [];
  const changed = removeEffectsWithinMaxHp(entity, expire);

  const remaining = new Set(
    listConcentrationEffects(entity.activeEffects).map((effect) => effect.id),
  );

  const endCast = toCastEnder(context, entity.id);

  for (const effect of before) {
    if (!remaining.has(effect.id)) {
      endCast?.(effect);
    }
  }

  if (!changed) {
    return { changed: false, chatSummary: null };
  }

  // Что именно кончилось — одной строкой в чат: эффект со сроком исчезал с
  // листа молча, и игроки не знали, что «Благословение» уже не действует
  const effectsAfterIds = new Set(
    (entity.activeEffects ?? []).map((effect) => effect.id),
  );

  const expiredSummary = formatExpiredEffectsSummary(
    entity,
    effectsBefore.filter((effect) => !effectsAfterIds.has(effect.id)),
  );

  // «Состояние снялось» — и когда оно кончилось по сроку: «после окончания
  // испуга невосприимчив к Ужасающему облику на 24 часа». Граница срока отдаёт
  // ядру полный исход, как остальные срабатывания: строка в чат, спасбросок по
  // запросу владельцу и действия другим сторонам («урон тому, кто наложил»)
  const events = settleConditionLostEvents(
    entity,
    listLostConditions(effectsBefore, entity.activeEffects ?? []),
    buildTriggerEventOptions(entity, context),
  );

  const conditionsResult = mergeTriggerResults(
    { changed: true, chatSummary: expiredSummary },
    toDamageEventsTriggerResult(entity, events, CONDITION_LOST_SUMMARY_LABEL),
  );

  return mergeTriggerResults(
    conditionsResult,
    runCastEndTriggers(
      entity,
      listRemovedCastEffects(effectsBefore, entity.activeEffects ?? []),
      resolveEntityCurrentHp(entity),
      context,
    ),
  );
}

/**
 * Исход срабатываний одной сущности в контракте ядра: сводка, ожидания ответа и
 * события урона от нанесённого урона.
 *
 * @param entity - сущность
 * @param outcome - что изменили срабатывания
 * @param hpBefore - хиты до срабатываний
 * @param label - подпись момента («область», «аура»)
 * @param context - возможности ядра
 * @returns исход для ядра
 */
function toEntityTriggerResult(
  entity: DnDSceneEntity,
  outcome: AreaEffectsSyncResult,
  hpBefore: number,
  label: string,
  context: WorldTriggerContext | undefined,
): DndTriggerResult {
  return withDamageEvents(
    entity,
    hpBefore,
    toDamageHits(outcome.damageOutcomes),
    context,
    {
      changed: outcome.changed,
      chatSummary: appendEffectsSummaryNotes(
        formatEffectsSummary(
          resolvePublicEntityName(entity),
          label,
          outcome.damageOutcomes,
          outcome.saveOutcomes,
          formatEntrySaveStatus,
          outcome.healingOutcomes,
        ),
        resolvePublicEntityName(entity),
        label,
        outcome.notes,
      ),
      ...effectRollsField(
        resolvePublicEntityName(entity),
        outcome.damageOutcomes,
        outcome.healingOutcomes,
      ),
      deferred: toSystemDeferredTriggers(
        outcome.deferred,
        formatEntryDeferredSummary(label),
        context,
      ),
    },
  );
}

/** Подпись момента в сводке срабатываний конца каста */
const CAST_END_SUMMARY_LABEL = 'конец заклинания';

/** Кто просит спасбросок срабатывания конца каста */
const CAST_END_REQUESTER_LABEL = 'Конец заклинания';

/**
 * Эффект снят вместе с кастом — снимать его срабатывание уже нечего, а счётчик
 * лимита общий с эффектом на сущности.
 */
const REMOVED_CAST_EFFECT_SOURCE_KIND: EffectTriggerSourceKind = {
  ...EFFECT_TRIGGER_SOURCE_KINDS.instance,
  instance: false,
};

/**
 * Срабатывания «когда заклинание заканчивается» у снятых эффектов каста:
 * наложенное ими переживает каст («Ускорение» — вялость после конца).
 *
 * @param entity - сущность, с которой сняты эффекты
 * @param removed - снятые эффекты каста
 * @param hpBefore - хиты до срабатываний
 * @param context - возможности ядра
 * @returns исход для ядра
 */
function runCastEndTriggers(
  entity: DnDSceneEntity,
  removed: readonly ActiveEffect[],
  hpBefore: number,
  context: WorldTriggerContext | undefined,
): DndTriggerResult {
  const sources = buildTriggerSources(
    removed,
    REMOVED_CAST_EFFECT_SOURCE_KIND,
    (effect) => listEffectEventTriggers(effect, 'castEnd'),
  );

  if (sources.length === 0) {
    return { changed: false, chatSummary: null };
  }

  const outcome = runPresenceTriggerSources(entity, sources, {
    requestRoll: context?.requestRoll,
    inCombat: context?.isInCombat?.(entity) ?? false,
    combatRound: toCombatRound(context),
    requesterLabel: CAST_END_REQUESTER_LABEL,
    effectOptions: {
      ambientEffects: toAmbientResolver(context)(entity),
      activeTurnActorId: context?.getActiveTurnActorId?.() ?? null,
      detachFromCast: true,
    },
  });

  return toEntityTriggerResult(
    entity,
    outcome,
    hpBefore,
    CAST_END_SUMMARY_LABEL,
    context,
  );
}

/** Подпись момента в сводке срабатываний броска атаки */
const ATTACK_ROLL_SUMMARY_LABEL = 'атака';

/** Что изменили срабатывания броска атаки у одной сущности */
interface AttackRollEntityOutcome extends AreaEffectsSyncResult {
  entity: DnDSceneEntity;
}

/**
 * Бросок атаки от клиента: срабатывания атакующего и целей, которые не
 * выполнил клиент, — со спасброском, уроном, концом каста и действиями другой
 * стороне. Событие шлёт тот, кто управляет атакующим; урон самой атаки к этому
 * времени уже записан — сокет сохраняет порядок сообщений.
 *
 * @param event - событие броска атаки
 * @param context - возможности ядра и права отправителя
 * @returns исход по каждой изменённой сущности
 */
function settleAttackRollEvent(
  event: Extract<SystemClientEvent, { type: 'attackRoll' }>,
  context: WorldClientEventContext,
): DndRelatedTriggerResult[] {
  const resolve = toDndEntityResolver(context.getEntity);
  const attacker = resolve(event.attackerId);

  if (!attacker || !context.canControl(attacker)) {
    return [];
  }

  const targets = event.targetIds.flatMap((targetId) => {
    const target = resolve(targetId);

    return target ? [target] : [];
  });

  const hpBefore = new Map(
    [attacker, ...targets].map((entity) => [
      entity.id,
      resolveEntityCurrentHp(entity),
    ]),
  );

  const outcomes = new Map<string, AttackRollEntityOutcome>();

  const outcomeOf = (entity: DnDSceneEntity): AttackRollEntityOutcome => {
    const existing = outcomes.get(entity.id);

    if (existing) {
      return existing;
    }

    const created: AttackRollEntityOutcome = {
      entity,
      changed: false,
      damageOutcomes: [],
      healingOutcomes: [],
      saveOutcomes: [],
      deferred: [],
      notes: [],
    };

    outcomes.set(entity.id, created);

    return created;
  };

  // Другая сторона атакующего однозначна только при одной цели
  const sides = [
    {
      subject: attacker,
      role: 'attacker' as const,
      other: targets.length === 1 ? targets[0] : undefined,
    },
    ...targets.map((target) => ({
      subject: target,
      role: 'target' as const,
      other: attacker,
    })),
  ];

  for (const side of sides) {
    // Те же возможности ядра, что у остальных событий: сцена нужна толчку и
    // сдвигу зоны, соседи — получателю «всем в радиусе»
    const events = settleAttackRollTriggers(side.subject, side.role, {
      ...buildTriggerEventOptions(side.subject, context),
      other: side.other,
      roll: {
        hasAdvantage: event.rollMode === 'advantage',
        hasDisadvantage: event.rollMode === 'disadvantage',
      },
      ...(event.landed === undefined ? {} : { landed: event.landed }),
      ...(event.critical === true ? { critical: true } : {}),
      ...(event.sneakAttack === true ? { sneakAttack: true } : {}),
      // Вид атаки, её характеристика и удар из запаса — от клиента: без них
      // «при попадании безоружным ударом» на сервере не выполнялось бы никогда
      ...(event.kinds ? { kinds: event.kinds } : {}),
      ...(event.ability ? { ability: event.ability } : {}),
      ...(event.flurry === true ? { flurry: true } : {}),
    });

    const subject = outcomeOf(side.subject);

    subject.changed ||= events.changed;
    subject.damageOutcomes.push(...events.damageOutcomes);
    subject.healingOutcomes.push(...events.healingOutcomes);
    subject.saveOutcomes.push(...events.saveOutcomes);
    subject.deferred.push(...events.deferred);
    subject.notes.push(...events.notes);

    for (const related of events.related) {
      const other = outcomeOf(related.entity);

      other.changed ||= related.changed;
      other.damageOutcomes.push(...related.damageOutcomes);
      other.healingOutcomes.push(...related.healingOutcomes);
      other.saveOutcomes.push(...related.saveOutcomes);
      other.notes.push(...related.notes);
    }
  }

  return [...outcomes.values()]
    .filter(
      (outcome) =>
        outcome.changed
        || outcome.deferred.length > 0
        || outcome.saveOutcomes.length > 0
        || outcome.notes.length > 0,
    )
    .map((outcome) => ({
      entity: outcome.entity,
      ...toEntityTriggerResult(
        outcome.entity,
        outcome,
        hpBefore.get(outcome.entity.id) ?? 0,
        ATTACK_ROLL_SUMMARY_LABEL,
        context,
      ),
    }));
}

/**
 * Вход и выход из зон у одной сущности: эффекты «пока внутри», разовые
 * срабатывания и сводка в чат (метка «область»).
 *
 * @param entity - сущность (мутируется)
 * @param previousAreaIds - зоны, в которых она стояла
 * @param currentAreaIds - зоны, в которых она стоит
 * @param areas - зоны сцены
 * @param options - возможности ядра и что проигрывать
 * @param options.triggerOneShots - проигрывать ли разовые вход и выход
 * @param options.alreadyEnteredAreaIds - зоны, чей вход уже сработал
 * @returns исход для ядра
 */
function settleAreaPresence(
  entity: DnDSceneEntity,
  previousAreaIds: ReadonlySet<string>,
  currentAreaIds: ReadonlySet<string>,
  areas: CustomArea[],
  options:
    | (WorldTriggerContext & {
        triggerOneShots?: boolean;
        alreadyEnteredAreaIds?: ReadonlySet<string>;
      })
    | undefined,
): DndTriggerResult {
  const hpBefore = resolveEntityCurrentHp(entity);

  const result = syncActorAreaEffects(
    entity,
    previousAreaIds,
    currentAreaIds,
    areas,
    {
      ...options,
      resolveAmbientEffects: toAmbientResolver(options),
      listEntitiesInArea: toAreaLister(options),
      sight: toSceneSight(options),
      ...toSceneMoveOptions(entity, options),
    },
  );

  return toEntityTriggerResult(
    entity,
    result,
    hpBefore,
    AREA_SUMMARY_LABEL,
    options,
  );
}

/** Перенос зон одного события: ядру — сдвиги, накрытым — вход */
interface AreaShiftRun {
  /** Сдвиг зоны для действий события; без поля ядро зон не двигает */
  moveArea: SystemTriggerContext['moveArea'];
  /** Вход тех, кого накрыли сдвинутые к этому моменту зоны */
  settleEntrants: () => DndRelatedTriggerResult[];
}

/**
 * Прячет от игроков итог о накрытом, чью фишку им не видно. Сводку события
 * клиента ядро пишет всем, а у обычного входа — только тем, кому видна фишка;
 * круга видящих система не знает и судит по тому, что знает сама:
 *
 * - фишку скрыл ведущий — итог только ведущему;
 * - фишка вне линии взгляда заклинателя (луч перевели в закрытую комнату) —
 *   итог о существе ведущего только ведущему, о персонаже игрока — всем.
 *
 * @param result - исход входа
 * @param coveredTokens - фишки, на которые наехала зона
 * @param casterToken - фишка заклинателя
 * @param context - возможности ядра
 * @returns исход, в котором открыто только то, что можно
 */
function concealUnseenEntrant(
  result: DndTriggerResult,
  coveredTokens: readonly Token[],
  casterToken: Token,
  context: WorldClientEventContext,
): DndTriggerResult {
  if (coveredTokens.every((token) => token.hidden === true)) {
    return toGuardedResult(result, { isSecret: true });
  }

  const isOutOfSight = coveredTokens.every(
    (token) =>
      token.id !== casterToken.id
      && context.getSightBetween?.(casterToken.id, token.id)?.lineOfSight
        === false,
  );

  return isOutOfSight ? toGuardedResult(result, { isSecret: false }) : result;
}

/**
 * Вход тех, кого накрыли сдвинутые зоны: тем же правилом, что при движении
 * фишки, — со спасброском у владельца и лимитом «раз в ход». Сверка ядра идёт
 * позже и видит уже наложенное: второй копии «пока внутри» не будет.
 *
 * Заклинатель берётся из мира заново: пока он отвечал на вопрос срабатывания,
 * ядро могло заменить его объект новым, и урон в прежний объект затёр бы
 * правки листа.
 *
 * @param casterId - заклинатель: от него берётся сцена
 * @param shifts - сдвиги зон
 * @param context - возможности ядра
 * @returns исходы накрытых
 */
function settleShiftEntrants(
  casterId: string,
  shifts: AreaShifts,
  context: WorldClientEventContext,
): DndRelatedTriggerResult[] {
  const caster = toDndEntityResolver(context.getEntity)(casterId);

  const surroundings =
    caster
    && context.getSceneSurroundings?.(caster, { includeOtherFloors: true });

  if (!caster || !surroundings) {
    return [];
  }

  const { areas, entrants } = listAreaShiftEntrants(
    surroundings,
    caster,
    shifts,
  );

  return entrants.map(
    ({ entity, previousAreaIds, currentAreaIds, coveredTokens }) => ({
      entity,
      ...concealUnseenEntrant(
        settleAreaPresence(
          entity,
          previousAreaIds,
          currentAreaIds,
          areas,
          context,
        ),
        coveredTokens,
        surroundings.token,
        context,
      ),
    }),
  );
}

/**
 * Готовит перенос зоны в выбранную точку. Сдвигает зону ядро, но наезд на
 * стоящего входом оно не считает — сверяет только эффекты «пока внутри».
 * Поэтому сдвиги запоминаются, и вход накрытых проигрывает система
 * ({@link settleShiftEntrants}).
 *
 * Зона за событие сдвигается один раз, сколько бы получателей ни было у
 * срабатывания: сцена правил показывает её ещё на старом месте.
 *
 * @param casterId - носитель эффекта: от него берётся сцена
 * @param context - возможности ядра
 * @returns сдвиг для действий события и вход накрытых
 */
function createAreaShiftRun(
  casterId: string,
  context: WorldClientEventContext,
): AreaShiftRun {
  const hostMoveArea = context.moveArea;
  const movedAreaIds = new Set<string>();
  const pendingShifts = new Map<string, AreaShiftOffset>();

  return {
    moveArea:
      hostMoveArea
      && ((areaId, offset) => {
        if (movedAreaIds.has(areaId)) {
          return;
        }

        movedAreaIds.add(areaId);
        pendingShifts.set(areaId, offset);
        hostMoveArea(areaId, offset);
      }),
    settleEntrants: () => {
      if (pendingShifts.size === 0) {
        return [];
      }

      const shifts = new Map(pendingShifts);

      pendingShifts.clear();

      return settleShiftEntrants(casterId, shifts, context);
    },
  };
}

/**
 * Добавляет к исходу события вход тех, кого накрыла перенесённая зона, — и
 * сразу, и после ответа владельца, если срабатывание ждало согласия.
 *
 * @param result - исход события
 * @param areaShift - перенос зон события
 * @returns исход со входом накрытых среди других сторон
 */
function withAreaEntrants(
  result: DndTriggerResult,
  areaShift: AreaShiftRun,
): DndTriggerResult {
  const entrants = areaShift.settleEntrants();

  return {
    ...result,
    ...(entrants.length > 0
      ? { related: [...(result.related ?? []), ...entrants] }
      : {}),
    ...(result.deferred
      ? {
          deferred: mapDeferredResults(result.deferred, (answered) =>
            withAreaEntrants(answered, areaShift),
          ),
        }
      : {}),
  };
}

/**
 * Кнопка «При действии», которой нужна сцена: действия другим и перенос зоны в
 * выбранную точку. Нажать её вправе только тот, кто управляет носителем.
 * Получатели — те, кого накрыл шаблон нажавшего (список прислал клиент), либо
 * соседи по радиусу, которых сцена знает сама; отбор «союзники / враги» в обоих
 * случаях делает сервер. Точку тоже присылает клиент, а предел расстояния от
 * зоны до неё считает сервер.
 *
 * @param event - событие кнопки
 * @param context - возможности ядра и права отправителя
 * @returns исход по носителю и по каждому задетому
 */
function settleEffectActionEvent(
  event: Extract<SystemClientEvent, { type: 'effectAction' }>,
  context: WorldClientEventContext,
): DndRelatedTriggerResult[] {
  const subject = toDndEntityResolver(context.getEntity)(event.entityId);

  if (!subject || !context.canControl(subject)) {
    return [];
  }

  const areaShift = event.areaPoint
    ? createAreaShiftRun(subject.id, context)
    : undefined;

  const options: TriggerEventOptions = {
    ...buildTriggerEventOptions(subject, context),
    ...(areaShift
      ? { moveArea: areaShift.moveArea, areaPoint: event.areaPoint }
      : {}),
  };

  const covered = event.targetIds ? new Set(event.targetIds) : undefined;
  const hpBefore = resolveEntityCurrentHp(subject);

  const events = settleEffectActionEvents(subject, event.effectId, {
    ...options,
    listEntitiesInArea: (entity, area) => {
      // Без шаблона — обычный радиус от фишки носителя
      if (!area.template || !covered) {
        return options.listEntitiesInArea?.(entity, area) ?? [];
      }

      // Под шаблоном: отношение считается по всей сцене, а круг получателей
      // — тот, что прислал нажавший
      return findEntitiesInArea(
        context.getSceneSurroundings?.(entity),
        { ...area, radius: Number.POSITIVE_INFINITY },
        entity,
      ).filter((found) => covered.has(found.id));
    },
  });

  const own = toEntityTriggerResult(
    subject,
    events,
    hpBefore,
    SELF_TRIGGER_SUMMARY_LABEL,
    context,
  );

  return [
    {
      entity: subject,
      ...(areaShift ? withAreaEntrants(own, areaShift) : own),
    },
    ...toRelatedTriggerResults(events, SELF_TRIGGER_SUMMARY_LABEL),
  ];
}

/**
 * Выполняет на сервере срабатывания самой сущности: «При действии», «при
 * включении», «после отдыха». Просить их вправе только тот, кто сущностью
 * управляет; сводка — та же, что у срабатываний без костей на клиенте.
 *
 * @param entityId - чьи срабатывания
 * @param context - возможности ядра и права отправителя
 * @param label - подпись момента в сводке
 * @param settle - сами срабатывания: меняют сущность и пополняют сводку
 * @returns исход по сущности; права нет — пусто
 */
function settleSelfTriggerEvent(
  entityId: string,
  context: WorldClientEventContext,
  label: string,
  settle: (subject: DnDSceneEntity, options: SelfTriggerOptions) => void,
): DndRelatedTriggerResult[] {
  const subject = toDndEntityResolver(context.getEntity)(entityId);

  if (!subject || !context.canControl(subject)) {
    return [];
  }

  const hpBefore = resolveEntityCurrentHp(subject);
  const stateBefore = JSON.stringify(subject);
  const report: SelfTriggerReport = { notes: [], results: [] };

  settle(subject, {
    report,
    combatRound: toCombatRound(context),
    sight: toSceneSight(context),
    inCombat: context.isInCombat?.(subject),
    // Трату хода клиент записал до события, запрет — проверил до неё
    costRecorded: true,
  });

  const outcome: AreaEffectsSyncResult = {
    changed: JSON.stringify(subject) !== stateBefore,
    damageOutcomes: report.results.flatMap((result) =>
      result.damageOutcome ? [result.damageOutcome] : [],
    ),
    healingOutcomes: report.results.flatMap((result) =>
      result.healingOutcome ? [result.healingOutcome] : [],
    ),
    saveOutcomes: report.results.flatMap((result) =>
      result.saveOutcome ? [result.saveOutcome] : [],
    ),
    deferred: [],
    notes: report.notes,
  };

  return [
    {
      entity: subject,
      ...toEntityTriggerResult(subject, outcome, hpBefore, label, context),
    },
  ];
}

/**
 * Эффект включили на клиенте, а кости его срабатываний «при включении»
 * бросает сервер — один раз на включение ({@link claimEffectActivation}).
 *
 * @param event - событие включения
 * @param context - возможности ядра и права отправителя
 * @returns исход по носителю
 */
function settleEffectActivatedEvent(
  event: Extract<SystemClientEvent, { type: 'effectActivated' }>,
  context: WorldClientEventContext,
): DndRelatedTriggerResult[] {
  const { entityId, effectId, itemId } = event;

  return settleSelfTriggerEvent(
    entityId,
    context,
    SELF_TRIGGER_SUMMARY_LABEL,
    (subject, options) => {
      if (itemId !== undefined) {
        const item = subject.equipment?.find((entry) => entry.id === itemId);

        const itemEffect = (item?.activeEffects ?? [])
          .filter(isDnDEffect)
          .find((effect) => effect.id === effectId);

        if (claimEffectActivation(itemEffect)) {
          settleItemEffectActivation(subject, itemId, effectId, options);
        }

        return;
      }

      const ownEffect = subject.activeEffects?.find(
        (effect) => effect.id === effectId,
      );

      if (claimEffectActivation(ownEffect)) {
        settleEffectActivation(subject, effectId, options);
      }
    },
  );
}

/**
 * Отдых записан — сервер бросает кости срабатываний «после отдыха».
 *
 * @param event - событие отдыха с ответами владельца
 * @param context - возможности ядра и права отправителя
 * @returns исход по отдохнувшему
 */
function settleRestEvent(
  event: Extract<SystemClientEvent, { type: 'rest' }>,
  context: WorldClientEventContext,
): DndRelatedTriggerResult[] {
  const triggerAnswers: SelfTriggerAnswers = new Map(
    event.answers.map(({ key, pickIds, variantId, missed }) => [
      key,
      {
        pickIds: new Set(pickIds),
        ...(variantId === undefined ? {} : { variantId }),
        ...(missed ? { missed } : {}),
      },
    ]),
  );

  return settleSelfTriggerEvent(
    event.entityId,
    context,
    REST_TRIGGER_SUMMARY_LABEL,
    (subject, { report, sight, inCombat }) => {
      settleRestTriggersInPlace(subject, event.restType, {
        triggerAnswers,
        triggerReport: report,
        sight,
        inCombat,
      });
    },
  );
}

/**
 * Носитель наложил заклинание: сервер выполняет его срабатывания каста с
 * шансом и костями. Остальные клиент выполнил сразу.
 *
 * @param event - событие каста
 * @param context - возможности ядра и права отправителя
 * @returns исход по заклинателю
 */
function settleSpellCastEvent(
  event: Extract<SystemClientEvent, { type: 'spellCast' }>,
  context: WorldClientEventContext,
): DndRelatedTriggerResult[] {
  const caster = toDndEntityResolver(context.getEntity)(event.casterId);

  if (!caster || !context.canControl(caster)) {
    return [];
  }

  const { changed } = runSpellCastTriggers(
    caster,
    {
      spell: { verbal: event.verbal },
      inCombat: context.isInCombat?.(caster) ?? false,
      activeTurnActorId: context.getActiveTurnActorId?.() ?? null,
      combatRound: toCombatRound(context),
    },
    'server',
  );

  return [{ entity: caster, changed, chatSummary: null }];
}

/**
 * Событие срабатываний носителя: чем его исполняет сервер.
 *
 * @param event - событие кнопки, включения, отдыха или каста
 * @param context - возможности ядра и права отправителя
 * @returns исход по каждой задетой сущности
 */
function settleOwnTriggersEvent(
  event: Exclude<SystemClientEvent, { type: 'attackRoll' | 'endCasts' }>,
  context: WorldClientEventContext,
): DndRelatedTriggerResult[] {
  switch (event.type) {
    case 'effectActivated':
      return settleEffectActivatedEvent(event, context);
    case 'rest':
      return settleRestEvent(event, context);
    case 'spellCast':
      return settleSpellCastEvent(event, context);
    default:
      return event.own
        ? settleSelfTriggerEvent(
            event.entityId,
            context,
            SELF_TRIGGER_SUMMARY_LABEL,
            (subject, options) => {
              settleEffectSelfActions(subject, event.effectId, {
                ...options,
                ...(event.payPickIds
                  ? { payPickIds: new Set(event.payPickIds) }
                  : {}),
              });
            },
          )
        : settleEffectActionEvent(event, context);
  }
}

/** Подпись снятых эффектов закончившегося каста в чате */
const CAST_ENDED_SUMMARY_PREFIX = 'Каст закончился — сняты: ';

/**
 * Участие наложившего в бою из контекста ядра. Старое ядро не знает ни
 * сущностей, ни боя — тогда наложивший «не в бою», и срабатывание «ход
 * наложившего» идёт на ходу носителя.
 *
 * @param context - контекст срабатывания от ядра
 * @returns функция: id наложившего → участвует ли он в бою
 */
function toSourceInCombatResolver(
  context: WorldTriggerContext | undefined,
): (sourceId: string) => boolean {
  return (sourceId) => {
    const source = context?.getEntity?.(sourceId);

    return source !== undefined && context?.isInCombat?.(source) === true;
  };
}

/**
 * Прогоняет срабатывания хода сущности и спрашивает у игрока отложенные
 * спасброски. Общее тело хода носителя и хода наложившего: разные у них только
 * отбор срабатываний, подпись в чате и ключ ожидания ответа.
 *
 * @param entity - сущность, чьи эффекты проверяются
 * @param timing - начало или конец хода
 * @param context - возможности ядра
 * @param pendingKeys - спасброски, уже ждущие ответа игрока
 * @param sourceTurnActorId - чей ход, если это ход наложившего
 * @returns изменения, сводка и отложенные срабатывания
 */
function settleTurnEffects(
  entity: SceneEntity,
  timing: EffectSaveTiming,
  context: WorldTriggerContext | undefined,
  pendingKeys: Set<string>,
  sourceTurnActorId?: string,
): DndTriggerResult {
  if (!isDndSceneEntity(entity)) {
    return { changed: false, chatSummary: null };
  }

  const requestRoll = context?.requestRoll;
  const askOwner = shouldRequestEffectSave(entity, requestRoll);
  const turnOf = sourceTurnActorId === undefined ? 'subject' : 'source';
  const hpBefore = resolveEntityCurrentHp(entity);
  const ambientEffects = toAmbientResolver(context)(entity);
  const endCast = toCastEnder(context, entity.id);

  // Те же опции прогоняют и пороги, ждавшие ответа игрока на спасбросок
  const turnOptions: TurnEffectsOptions = {
    deferRecurringSave: () => askOwner,
    deferRecurringDamageSave: () => askOwner,
    ambientEffects,
    sourceTurnActorId,
    isSourceInCombat: toSourceInCombatResolver(context),
    isSourceWithin: toSourceProximityResolver(entity, context),
    combatRound: toCombatRound(context),
    sight: toSceneSight(context),
    endCast,
    ...toSceneMoveOptions(entity, context),
  };

  const result = processTurnEffects(entity, timing, turnOptions);

  // Ответ игрока накладывает и заканчивает каст так же, как бросок сервера
  const answerOptions: EntryEffectOptions = {
    ambientEffects,
    activeTurnActorId: sourceTurnActorId ?? entity.id,
    endCast,
    ...toSceneMoveOptions(entity, context),
  };

  const chatSummary = formatTurnEffectsMessage(
    resolvePublicEntityName(entity),
    timing,
    result,
    turnOf,
  );

  const hits = toDamageHits(result.damageOutcomes);

  const rolls = effectRollsField(
    resolvePublicEntityName(entity),
    result.damageOutcomes,
    result.healingOutcomes,
  );

  const choiceTriggers = result.deferredTriggers.filter(
    (turnTrigger) => turnTrigger.stage === 'choice',
  );

  const askTriggers = result.deferredTriggers.filter(
    (turnTrigger) => turnTrigger.stage === 'ask',
  );

  // «Авто-спасброски» про броски, а не про согласие и выбор: пускать ли
  // срабатывание в ход и кого задеть, всё равно решает человек. Без запроса от
  // ядра спросить некого — срабатывание молчит
  if (
    requestRoll === undefined
    || (!askOwner && choiceTriggers.length === 0 && askTriggers.length === 0)
  ) {
    return withDamageEvents(entity, hpBefore, hits, context, {
      changed: result.changed,
      chatSummary,
      ...rolls,
    });
  }

  const listEntitiesInArea = toAreaLister(context);

  // Один эффект срабатывает и на своём ходу, и на ходу наложившего — ответы
  // этих границ ждутся порознь
  const turnKey =
    sourceTurnActorId === undefined
      ? timing
      : `${timing}:${SOURCE_TURN_SAVE_KEY}:${sourceTurnActorId}`;

  const deferred: EngineDeferredTrigger[] = [];

  // Урон каждый ход идёт раньше повторного спасброска — в том же порядке, что
  // и при броске на сервере. Ключ ожидания старых полей прежний; явным
  // срабатываниям нужен и id срабатывания — их у эффекта может быть несколько
  const requests = [
    ...result.deferredTriggers.filter(
      (turnTrigger) => turnTrigger.stage === 'damage' && !turnTrigger.ambient,
    ),
    ...result.deferredTriggers.filter(
      (turnTrigger) => turnTrigger.stage === 'damage' && turnTrigger.ambient,
    ),
    ...result.deferredTriggers.filter(
      (turnTrigger) => turnTrigger.stage === 'effects',
    ),
    ...choiceTriggers,
    ...askTriggers,
  ].map((turnTrigger) => {
    const stageSuffix = TURN_STAGE_KEYS[turnTrigger.stage];

    const stageKey = `${entity.id}:${turnTrigger.effect.id}:${turnKey}${stageSuffix}`;

    return {
      pendingKey: isLegacyTrigger(turnTrigger.trigger)
        ? stageKey
        : `${stageKey}:${turnTrigger.trigger.id}`,
      request: () => {
        if (turnTrigger.stage === 'ask') {
          return requestTriggerAsk(
            entity,
            turnTrigger,
            requestRoll,
            formatEffectRequesterLabel(turnTrigger.effect.name),
            {
              effectOptions: answerOptions,
              eventData: turnTrigger.eventData,
              buildChoiceRequest: (prepare) =>
                requestTurnTriggerChoice(
                  entity,
                  turnTrigger,
                  requestRoll,
                  listEntitiesInArea,
                  answerOptions,
                  prepare,
                ),
            },
          );
        }

        return turnTrigger.stage === 'choice'
          ? requestTurnTriggerChoice(
              entity,
              turnTrigger,
              requestRoll,
              listEntitiesInArea,
              answerOptions,
            )
          : requestTurnTriggerSave(
              entity,
              turnTrigger,
              timing,
              requestRoll,
              answerOptions,
              turnOptions,
            );
      },
    };
  });

  for (const { pendingKey, request } of requests) {
    if (pendingKeys.has(pendingKey)) {
      continue;
    }

    const trigger = request();

    if (!trigger) {
      continue;
    }

    pendingKeys.add(pendingKey);

    // Ответ пришёл (или запрос завершился иначе) — следующий спасбросок этого
    // эффекта снова можно спрашивать
    void trigger.resolution.finally(() => {
      pendingKeys.delete(pendingKey);
    });

    deferred.push(trigger);
  }

  return withDamageEvents(entity, hpBefore, hits, context, {
    changed: result.changed,
    chatSummary,
    ...rolls,
    deferred: toSystemDeferredTriggers(
      deferred,
      (outcomeEntity, outcome) =>
        formatDeferredEffectsSummary(
          resolvePublicEntityName(outcomeEntity),
          resolveTurnSummaryLabel(timing, turnOf),
          outcome,
          formatRecurringSaveStatus,
        ),
      context,
    ),
  });
}

/** Подписи типов существ по ключу (для форматтера компендиума) */
const CREATURE_TYPE_LABELS: Record<string, string> = CREATURE_CATEGORIES;

/**
 * Парсит показатель опасности (ПО) в число для сортировки.
 * Пусто/«—» → -1 (идут первыми); поддерживает дроби «1/8», «1/4», «1/2».
 *
 * @param cr - строковое значение challengeRating
 */
function parseChallengeRating(cr: string): number {
  if (!cr || cr === '—') {
    return -1;
  }

  if (cr.includes('/')) {
    const [numerator, denominator] = cr.split('/');
    const denominatorValue = Number(denominator);

    if (denominatorValue) {
      return Number(numerator) / denominatorValue;
    }
  }

  const parsed = Number(cr);

  return Number.isNaN(parsed) ? -1 : parsed;
}

/**
 * Сужает эффекты аур к D&D-форме: контракт отдаёт их нейтральной базой, а
 * считать по ним скорость может только движок своей системы.
 *
 * @param ambientEffects - эффекты аур в нейтральной форме ядра
 * @returns эффекты, которые движок узнаёт
 */
function collectDndAmbientEffects(
  ambientEffects: readonly BaseActiveEffect[],
): ActiveEffect[] {
  return ambientEffects.filter(isDnDEffect);
}

/**
 * Сущности, о которых уже пожаловались: предупреждение нужно один раз на
 * сущность, а гейт движения спрашивают на каждом захвате токена мышью.
 */
const unreadableEntityIds = new Set<string>();

/**
 * Жалуется на сущность, которую движок не узнаёт.
 *
 * Для реквизита и декораций это норма и молчание правильно, но лист с
 * характеристиками не числами выглядит целым, а токен его не двигается вовсе —
 * и понять это без подсказки неоткуда.
 *
 * @param entity - сущность сцены
 */
function warnUnreadableEntity(entity: SceneEntity): void {
  if (entity.entityType !== 'actor' && entity.entityType !== 'creature') {
    return;
  }

  if (unreadableEntityIds.has(entity.id)) {
    return;
  }

  unreadableEntityIds.add(entity.id);

  console.warn(
    `[dnd5e] Лист «${entity.name}» (${entity.id}) не читается как D&D: `
      + 'шесть характеристик должны быть числами. Токен такого листа ядро не '
      + 'двигает — скорость посчитать не по чему',
  );
}

/**
 * Форматтер значений, у которых есть словарь подписей. Порядок вариантов —
 * порядок словаря: размеры идут от крошечного к громадному, редкость — от
 * обычной к артефакту, а не по алфавиту подписей.
 *
 * @param labels - подписи значений в порядке показа
 * @returns форматтер для фильтров и разделителей списка
 */
function buildLabelFormatter(
  labels: Readonly<Record<string, string>>,
): CompendiumValueFormatter {
  const order = Object.keys(labels);

  return {
    label: (value) => labels[String(value)] ?? String(value),
    sortKey: (value) => {
      const index = order.indexOf(String(value));

      return index === -1 ? order.length : index;
    },
  };
}

/**
 * Форматтеры значений компендиума D&D по имени формата. Управляют подписью
 * и сортировкой опций фильтров и заголовков разделов в обобщённом движке
 * отображения (`useCompendiumView`).
 */
const COMPENDIUM_VALUE_FORMATTERS: Record<string, CompendiumValueFormatter> = {
  spellLevel: {
    label: (value) =>
      Number(value) === 0 ? 'Заговоры' : `${Number(value)} круг`,
    shortLabel: (value) => String(Number(value)),
    sortKey: (value) => Number(value),
  },
  challengeRating: {
    label: (value) => {
      const cr = String(value ?? '');

      return !cr || cr === '—' ? 'ПО — (без уровня опасности)' : `ПО ${cr}`;
    },
    shortLabel: (value) => {
      const cr = String(value ?? '');

      return cr && cr !== '—' ? cr : '—';
    },
    sortKey: (value) => parseChallengeRating(String(value ?? '')),
  },
  creatureType: {
    label: (value) => CREATURE_TYPE_LABELS[String(value)] ?? String(value),
    sortKey: (value) => CREATURE_TYPE_LABELS[String(value)] ?? String(value),
  },
  spellClass: {
    label: (value) => resolveClassLabel(String(value)),
    sortKey: (value) => resolveClassLabel(String(value)),
  },
  spellSchool: buildLabelFormatter(SPELL_SCHOOL_LABELS),
  creatureSize: buildLabelFormatter(CREATURE_SIZE_LABELS),
  itemRarity: buildLabelFormatter(RARITY_LABELS),
};

/**
 * Проверяет, что значение — запись, по которой строится сводка механических
 * даров (черта, предмет-черта или предыстория). Все три формы адресуются по
 * названию, а остальные поля `buildFeatGrantsSummary` читает защитно.
 *
 * @param value - запись из контракта ядра
 * @returns `true`, если по записи можно строить сводку
 */
function isFeatSummarySource(
  value: unknown,
): value is Feature | DnDGameItem | BackgroundDefinition {
  return isRecord(value) && typeof value.name === 'string';
}

/**
 * Разбирает контекст входящей атаки, приходящий от ядра непрозрачным
 * значением: КД цели зависит от вида атаки (условные бонусы «+2 против
 * дальнобойных»), а чужой вид атаки такой бонус молча включил бы.
 *
 * @param value - контекст атаки из контракта ядра
 * @returns контекст атаки с укрытием цели либо `undefined`, если вида атаки в
 *   нём нет
 */
function parseAttackContext(value: unknown): CoveredAttackContext | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  const { attackType, cover } = value;

  if (
    attackType === 'melee'
    || attackType === 'ranged'
    || attackType === 'spell'
  ) {
    return {
      attackType,
      ...(isGrantedCover(cover) ? { cover } : {}),
    };
  }

  return undefined;
}

/**
 * Type-guard: запись компендиума — заклинание (для предиката лечения).
 *
 * @param entry - проверяемая запись
 */
function isSpellEntry(entry: unknown): entry is Spell {
  return isRecord(entry) && entry.type === 'spell';
}

/**
 * Производные булевы предикаты компендиума по ключу — для фильтров, которые
 * нельзя выразить одним полем (лечение определяется по частям урона).
 */
const COMPENDIUM_PREDICATES: Record<string, (entry: unknown) => boolean> = {
  spellHealing: (entry) =>
    isSpellEntry(entry)
    && getSpellDamageParts(entry).some((part) => damagePartIsHealing(part)),
};

/** Что снимок изменил у сущности — вход серии событий после его записи */
interface SnapshotEventsInput {
  /** Хиты до записи снимка */
  hpBefore: number;
  /** Удары снимка */
  hits: readonly DamageHit[];
  /** Эффекты, наложенные этим снимком */
  newEffectIds: ReadonlySet<string>;
  /** Эффекты до записи снимка: по ним видно снятые состояния */
  effectsBefore: readonly ActiveEffect[];
  /** С чем прогоняются события */
  options: TriggerEventOptions;
}

/**
 * События, которые видит боевой снимок после записи: наложение, лечение,
 * снятие состояния и «носитель свалил цель».
 *
 * Вынесены из `settleCombatState` отдельной ступенью: сам метод отвечает за
 * приём снимка, а эта — за то, что из него следует по правилам.
 *
 * @param entity - сущность с записанным снимком (мутируется)
 * @param damageResult - итог событий урона: к нему добавляются остальные
 * @param input - что снимок изменил
 * @returns общий итог для ядра
 */
function settleSnapshotEvents(
  entity: DnDSceneEntity,
  damageResult: DndTriggerResult,
  input: SnapshotEventsInput,
): DndTriggerResult {
  const { hpBefore, hits, newEffectIds, effectsBefore, options } = input;
  const hpAfter = resolveEntityCurrentHp(entity);

  // «Носитель свалил цель» идёт на эффектах свалившего, а не поверженного
  const downed =
    hpAfter === 0 && hpBefore > 0
      ? settleDownedOtherEvents(entity, hits, options)
      : null;

  // Свалившего в списке нет, если никого не свалили: объявленный тип даёт паре
  // контекст, без него выводится широкий массив
  const downedExtra: Array<[DamageEventsResult, string]> = downed
    ? [[downed, DOWNED_OTHER_SUMMARY_LABEL]]
    : [];

  const extras: Array<[DamageEventsResult, string]> = [
    [
      settleAppliedEvents(entity, newEffectIds, hits, options),
      APPLIED_EVENTS_SUMMARY_LABEL,
    ],
    [
      // Временные хиты лечением не считаются: правила их отделяют
      settleHealingEvents(entity, Math.max(0, hpAfter - hpBefore), options),
      HEALING_EVENTS_SUMMARY_LABEL,
    ],
    [
      settleConditionLostEvents(
        entity,
        listLostConditions(effectsBefore, entity.activeEffects ?? []),
        options,
      ),
      CONDITION_LOST_SUMMARY_LABEL,
    ],
    // Идёт на эффектах свидетелей: раненый для них — другая сторона
    [settleAllyHurtEvents(entity, hits, options), ALLY_HURT_SUMMARY_LABEL],
    // Идёт на эффектах нанёсших: раненый для них — другая сторона
    [
      settleDamageDealtEvents(entity, hits, options),
      DAMAGE_DEALT_SUMMARY_LABEL,
    ],
    ...downedExtra,
  ];

  return extras.reduce(
    (merged, [events, label]) =>
      mergeTriggerResults(
        merged,
        toDamageEventsTriggerResult(entity, events, label),
      ),
    damageResult,
  );
}

/**
 * Игровая система D&D 5e (Ядро правил).
 * Предоставляет Ядру (Core VTT) абстрагированные методы для работы
 * с Инициативой, Боевкой и т.д.
 */
export class Dnd5eVttSystem implements VttSystem {
  readonly id = SYSTEM_ID;

  readonly name = 'Dungeons & Dragons 5th Edition';

  readonly version = '1.2.41';

  /** Раунд D&D 5e — 6 игровых секунд: столько двигает часы мира новый раунд */
  readonly secondsPerRound = DND_SECONDS_PER_ROUND;

  /**
   * Стена, закрытая дверь и область «закрывает обзор» режут область шаблона:
   * цели за ними шаблон не задевает (`listAreaCandidates` — 3D-луч от точки
   * начала), и ядро так же обрезает подсветку клеток шаблона на карте. Ядро
   * старше VTTG 0.9.956 поле не читает и подсвечивает фигуру целиком.
   */
  readonly templatesBlockedBySight = true;

  /**
   * Касты, которые сейчас кончаются тихо: на паузе их конец снимает эффекты, но
   * срабатываний «когда заклинание заканчивается» у чужих не будит.
   */
  private readonly quietlyEndedCastIds = new Set<string>();

  /**
   * Выполняет валидацию данных актера по правилам системы D&D 5e.
   *
   * Строение списка эффектов разбирает схема, и её отказ отвергает сохранение
   * целиком. Нечитаемое значение строки — не повод для отказа: такие строки
   * встречаются в старых записях, и запрет их сохранять запер бы весь лист.
   * Движок такую строку просто не применяет, а здесь она попадает в лог мира —
   * иначе о ней не узнать ниоткуда.
   *
   * Хиты не числом запись отклоняют: прежние остаются. Старые листы с такими
   * хитами чинит нормализация при загрузке мира.
   *
   * @param actor Объект актера для валидации
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  validateActor(actor: BaseActor): void {
    assertHitPointNumbers(actor);

    if (!Array.isArray(actor.activeEffects)) {
      return;
    }

    // Схема и разбирает список, и типизирует его: дальше `changes` читаются
    // из её результата, а не из непрозрачной нейтральной базы
    const effects = ActiveEffectsArraySchema.parse(actor.activeEffects);

    for (const effect of effects) {
      for (const change of effect.changes) {
        // Значение проверяется по ключу тем же правилом, что в окне эффекта:
        // кость, слово из списка или формула — как его читает движок
        const error = findEffectChangeValueError(change);

        if (error) {
          console.warn(
            `[dnd5e] Лист «${actor.name}» (${actor.id}), эффект «${effect.name}», `
              + `модификатор «${change.key}»: значение "${change.value}" не читается `
              + `(${error}) — строка не применяется`,
          );
        }
      }
    }
  }

  /**
   * Возвращает шаблон нового актёра D&D 5e по умолчанию (без `id`).
   *
   * Копия глубокая: при мелкой вложенные `system`/`token`/массивы остались бы
   * общими с константой-шаблоном, и правки одного созданного актёра меняли бы
   * и шаблон, и всех созданных по нему следом.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  createDefaultActor(): Partial<BaseActor> {
    // Тип актёра у системы один — персонаж (`DEFAULT_ACTOR.actorType`), поэтому
    // запрошенный ядром тип здесь не читается: шаблон и лист всё равно одни
    return structuredClone(DEFAULT_ACTOR);
  }

  /**
   * Валидирует данные актёра D&D 5e для формы создания/редактирования.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  validateActorData(actor: Partial<BaseActor>): void {
    validateDndActorData(actor);
  }

  /**
   * Нормализует частичные данные актёра D&D 5e (зажимает значения в границы).
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  normalizeActorData(actor: Partial<BaseActor>): Partial<BaseActor> {
    return normalizeDndActorData(actor);
  }

  /**
   * Структурно валидирует данные предмета D&D 5e через Zod-схему (обобщённый
   * конверт + лениво по типу). Бросает `Error` при нарушении.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  validateItemData(item: unknown): void {
    validateGameItem(item);
  }

  /**
   * Строит Markdown-сводку механических даров черты/предмета/предыстории D&D 5e.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  getFeatGrantsSummary(feat: unknown): string {
    return isFeatSummarySource(feat) ? buildFeatGrantsSummary(feat) : '';
  }

  /**
   * Сетка новой сцены D&D 5e (VTTG 0.9.923+): расстояния в футах, клетка — 5
   * футов. Единицы на выбор остаются встроенные (футы, метры, мили,
   * километры), поэтому свой список система не объявляет.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  getDefaultGridSettings(): SystemGridDefaults {
    return { units: RULES_DISTANCE_UNIT, scale: RULES_FEET_PER_CELL };
  }

  /**
   * Единица расстояний правил D&D (VTTG 0.9.942+): футы. В них хук зрения
   * отдаёт дальности, хук света — радиусы, а эффекты записывают радиус ауры;
   * сцену хуки не видят, и ядро само переводит эти величины в единицу сцены
   * (на сцене в метрах тёмное зрение 60 фт — 18,3 м, а не 60 м).
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  getRulesDistanceUnit(): DistanceUnit {
    return RULES_DISTANCE_UNIT;
  }

  /**
   * Клетка правил D&D (VTTG 0.9.943+): 5 футов. По ней ядро сопоставляет
   * клетки сцены с клетками правил, если клетка сцены — та же клетка в другой
   * единице (1,5 м): ход 30 фт — ровно 6 клеток, разбег 10 фт — 2 клетки,
   * тёмное зрение 60 фт — 12 клеток, а не 6,1 / 2,03 / 12,2. Тем же правилом
   * система переводит свои пороги (`toSceneRangeLimit`), поэтому ядро и
   * правила совпадают клетка в клетку.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  getRulesCellSize(): number {
    return RULES_FEET_PER_CELL;
  }

  /**
   * Варианты правил, которые мастер включает для мира: ядро рисует их в окне
   * настроек и хранит значения. Каждый раз отдаётся новый список — объявления
   * системы ядро вправе дополнять и править у себя.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  getSystemSettings(): SystemSettingDefinition[] {
    return SYSTEM_SETTING_DEFINITIONS.map((definition) => ({ ...definition }));
  }

  /**
   * Правило диагоналей для хода фишки и линейки (VTTG 1.0.95+): вариант правил
   * «5-10-5-10 футов» по настройке мира. Дальности атак, шаблоны и ауры ядро
   * по-прежнему считает по правилу сцены.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  getMovementDiagonalRule(
    context: MovementDiagonalRuleContext,
  ): DiagonalRule | undefined {
    return pickMovementDiagonalRule(context);
  }

  /**
   * Как ведётся линия взгляда в ответах «кто кого видит»: по правилам D&D 2024
   * — из угла места смотрящего к любой части места цели. Настройка мира
   * выключена — система правило не назначает, и ядро считает по-своему.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  getSightLineRule(
    context: SightLineRuleContext,
  ): SystemSightLineRule | undefined {
    return pickSightLineRule(context);
  }

  /**
   * Порядок ходов боя D&D 5e (VTTG 0.9.922+): по значению инициативы, от
   * большего к меньшему. Ядро по этому ответу просит у участников бросок,
   * показывает значения и даёт мастеру шаг назад по очереди.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  getTurnOrder(): { mode: TurnOrderMode } {
    return { mode: 'numeric' };
  }

  /**
   * Вычисляет модификатор инициативы для D&D 5e с учетом баффов и дебаффов (Active Effects).
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  getInitiativeModifier(actor: BaseActor): number {
    // Актёр без данных системы в инициативу не вступает: считать её не по чему
    if (!isDndSceneEntity(actor)) {
      return 0;
    }

    // Вызываем полный пайплайн активных эффектов, чтобы получить итоговое значение инициативы
    const resolvedStats = resolveActorStats(actor);

    return resolvedStats.initiative;
  }

  /**
   * Совершает бросок инициативы (1к20 + модификатор) — с преимуществом или
   * помехой по флагам сущности: «Невидимый» и «В засаде» бросают с
   * преимуществом, «Застигнутый врасплох» и «Недееспособный» — с помехой.
   */
  rollInitiative(
    actor: BaseActor,
    rollFn?: (formula: string) => DiceRollData,
  ): SystemRollResult {
    const modifier = this.getInitiativeModifier(actor);

    const rollMode = isDndSceneEntity(actor)
      ? resolveInitiativeRollMode(resolveActorStats(actor).activeFlags)
      : 'normal';

    if (rollFn) {
      // Клиент: Делаем бросок через стор (DiceRoller); формула без
      // модификатора — итог броска и есть значение кости
      const rollData = rollFn(D20_DICE_BY_MODE[rollMode]);

      return {
        roll: rollData.total, // Это чистое значение кубика от 1 до 20
        modifier,
        total: rollData.total + modifier,
        rollData,
      };
    }

    // Сервер (или если rollFn не передан): бросок без роллера — тоже с
    // костями для чата, чтобы данные броска были всегда
    const { value: roll, rollData } = rollD20DataWithMode(rollMode);

    return {
      roll,
      modifier,
      total: roll + modifier,
      rollData,
    };
  }

  /**
   * Инициализация системы (серверный lifecycle).
   * Пустая реализация по умолчанию — переопределяется серверным подклассом.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  init(_api: unknown): void {
    // Пустая реализация — override в серверном подклассе
  }

  /**
   * Повторные спасброски хода, ждущие ответа игрока: сущность, эффект и момент
   * хода. Пока ответа нет, тот же спасбросок на следующей такой же границе
   * хода не спрашивается второй раз.
   */
  private readonly pendingTurnSaveKeys = new Set<string>();

  /**
   * Разносит ли ядро границы ходов и сущностям вне боя. Пока нет — все их
   * turn-эффекты истекают по границе раунда (`decrementEffectDurations`); когда
   * да — только те, чей ход не наступит (свой или наложившего вне боя)
   */
  private outsidersGetTurnBoundaries = false;

  /**
   * Уничтожение системы (серверный lifecycle): ожидания ответов остановленного
   * мира забываются.
   */
  destroy(): void {
    this.pendingTurnSaveKeys.clear();
  }

  /**
   * Считает ли этот мир укрытие сам. Клиент открыт в одном мире и берёт
   * настройку из стора; серверная часть отвечает за свой мир
   * (`src/server/dnd5eSystem.ts`).
   *
   * @returns `true`, если настройка включена
   */
  // eslint-disable-next-line class-methods-use-this -- переопределяется серверной частью, где ответ зависит от экземпляра
  protected isWorldAutoCoverEnabled(): boolean {
    return isAutoCoverEnabled();
  }

  /**
   * Дополняет возможности ядра правилами этого мира. Код системы на сервере
   * один на все миры, а экземпляр у каждого свой — поэтому настройку несёт
   * контекст, а не общая переменная.
   *
   * @param context - возможности ядра
   * @returns они же с правилами мира
   */
  private withWorldRules<Context extends SystemTriggerContext>(
    context: Context,
  ): Context & WorldRules {
    return {
      ...context,
      isAutoCoverEnabled: () => this.isWorldAutoCoverEnabled(),
    };
  }

  /**
   * Прогоняет периодические эффекты сущности на границе хода (DoT-урон +
   * повторные спасброски D&D 5e) и возвращает флаг изменения и сводку для чата.
   *
   * Повторный спасбросок сущности без авто-спасбросков спрашивается у игрока:
   * ход не ждёт, исход приходит отложенным срабатыванием. В начале хода
   * существа здесь же отсчитывается «раз в N ходов» и просится бросок
   * перезарядки потраченных действий (`actionLimitTurn.ts`).
   */
  runTurnEffects(
    entity: SceneEntity,
    timing: 'startOfTurn' | 'endOfTurn',
    hostContext?: SystemTriggerContext,
  ): DndTriggerResult {
    const context = hostContext && this.withWorldRules(hostContext);

    const effects = settleTurnEffects(
      entity,
      timing,
      context,
      this.pendingTurnSaveKeys,
    );

    // Перезарядка и «раз в N ходов» — после эффектов хода: те могли выключить
    // существо, но отсчёт хода от этого не зависит
    const result =
      timing === 'startOfTurn'
        ? mergeTriggerResults(
            effects,
            settleActionLimitsOnTurnStart(
              entity,
              context,
              this.pendingTurnSaveKeys,
            ),
          )
        : effects;

    return withScenePresence(entity, context, result);
  }

  /**
   * Прогоняет срабатывания «ход наложившего» у эффектов сущности, наложенных
   * участником `turnActorId`: «повторный спасбросок в конце хода заклинателя».
   * Спасбросок бросает носитель — у игрока его спрашивают так же, как на его
   * собственном ходу.
   */
  runSourceTurnEffects(
    entity: SceneEntity,
    turnActorId: string,
    timing: 'startOfTurn' | 'endOfTurn',
    hostContext?: SystemTriggerContext,
  ): DndTriggerResult {
    // Ядро зовёт хук у каждой сущности мира дважды за смену хода: без этой
    // проверки каждая спрашивала бы ядро об аурах и окружении фишки, и смена
    // хода в большом мире на слабом сервере шла секундами
    if (!hasSourceTurnWork(entity, turnActorId, timing, hostContext)) {
      return { changed: false, chatSummary: null };
    }

    const context = hostContext && this.withWorldRules(hostContext);

    return withScenePresence(
      entity,
      context,
      settleTurnEffects(
        entity,
        timing,
        context,
        this.pendingTurnSaveKeys,
        turnActorId,
      ),
    );
  }

  /**
   * Снимает точные `turn`-эффекты на границе хода участника `turnActorId`.
   *
   * Состав боя нужен, чтобы отличить достижимый якорь-источник от недостижимого:
   * эффект «до конца хода кастера», которого нет в трекере инициативы, ждал бы
   * хода, который не наступит, — такой якорь деградирует к носителю.
   */
  expireTurnEffects(
    entity: SceneEntity,
    turnActorId: string,
    timing: 'start' | 'end',
    participantIds: ReadonlySet<string>,
    hostContext?: SystemTriggerContext,
  ): DndTriggerResult {
    const context = hostContext && this.withWorldRules(hostContext);

    if (!isDndSceneEntity(entity)) {
      return { changed: false, chatSummary: null };
    }

    // Ядро принесло границу хода сущности вне боя — значит, разносит их всем:
    // эффект, который ждёт хода участника, истекает точно, и раунд его больше
    // не трогает (иначе срок шёл бы дважды)
    if (!participantIds.has(entity.id)) {
      this.outsidersGetTurnBoundaries = true;
    }

    return withChangedScenePresence(
      entity,
      context,
      expireWithConcentration(entity, context, (carrier) => {
        // Свой ход начинается с чистых трат: бой, удалённый посреди хода,
        // оставил бы их, и первый ход нового боя начинался бы потраченным.
        // Хука «бой закончен» у ядра нет — граница своего хода и есть место
        const spendsCleared =
          timing === 'start'
          && turnActorId === carrier.id
          && clearTurnSpends(carrier);

        return (
          expireEntityTurnEffects(carrier, turnActorId, timing, participantIds)
          || spendsCleared
        );
      }),
    );
  }

  /**
   * Уменьшает длительность (в раундах) всех эффектов на сущности, снимая
   * истёкшие. Истёкшая метка концентрации заканчивает свой каст.
   *
   * У сущности вне боя новый раунд служит и границей хода: своего хода у неё
   * нет, и эффект «до конца следующего хода» на ней иначе не истёк бы никогда.
   * Эффект, который ждёт хода наложившего-участника, раунд не трогает, если
   * ядро приносит границы ходов и сущностям вне боя: он истекает точно.
   */
  decrementEffectDurations(
    entity: SceneEntity,
    hostContext?: SystemTriggerContext,
  ): DndTriggerResult {
    const context = hostContext && this.withWorldRules(hostContext);

    if (!isDndSceneEntity(entity)) {
      return { changed: false, chatSummary: null };
    }

    // Без ответа ядра «в бою ли сущность» границу раунда за ход не считаем:
    // участнику боя его ходы придут сами
    const isOutsider =
      context?.isInCombat !== undefined && !context.isInCombat(entity);

    const isCombatant = (entityId: string): boolean =>
      isCombatantId(context, entityId);

    return withChangedScenePresence(
      entity,
      context,
      expireWithConcentration(entity, context, (carrier) => {
        const roundsChanged = decrementActorEffectDurations(carrier);

        const turnsChanged = isOutsider
          ? expireOutsiderTurnEffects(
              carrier,
              this.outsidersGetTurnBoundaries ? isCombatant : undefined,
            )
          : false;

        return roundsChanged || turnsChanged;
      }),
    );
  }

  /**
   * Сроки эффектов по игровым часам мира: эффекту с временным сроком ставит
   * момент окончания, наступивший — снимает. Истёкшая метка концентрации
   * заканчивает свой каст, кончившееся состояние запускает «когда снимается».
   *
   * Ядро зовёт метод раз в секунду у каждой сущности, пока часы идут, —
   * без работы он выходит сразу, не трогая ни концентрацию, ни сцену.
   */
  expireTimedEffects(
    entity: SceneEntity,
    worldTime: number,
    hostContext?: SystemTriggerContext,
  ): DndTriggerResult {
    const context = hostContext && this.withWorldRules(hostContext);

    if (!isDndSceneEntity(entity)) {
      return { changed: false, chatSummary: null };
    }

    const isTurnPending = toTurnBoundaryPending(entity, context);

    if (!hasEffectsToSettleByWorldTime(entity, worldTime, isTurnPending)) {
      return { changed: false, chatSummary: null };
    }

    const expired = expireWithConcentration(entity, context, (carrier) =>
      settleEffectsByWorldTime(carrier, worldTime, isTurnPending),
    );

    // Конец заклинания мог наложить эффект этим же проходом (вялость
    // «Ускорения»): срок по часам ставится сразу — часы могут и стоять
    settleEffectsByWorldTime(entity, worldTime, isTurnPending);

    return withScenePresence(entity, context, expired);
  }

  /**
   * Снимает с сущности эффекты закончившихся кастов заклинателя: наложенные им
   * и с `castId` из списка. Эффекты других заклинателей не трогаются. Каст,
   * который кончился на паузе, срабатывания конца будит только у самого
   * заклинателя, и дальше него они не идут.
   */
  removeCastEffects(
    entity: SceneEntity,
    casterId: string,
    castIds: ReadonlySet<string>,
    hostContext?: SystemTriggerContext,
  ): DndTriggerResult {
    const worldContext = hostContext && this.withWorldRules(hostContext);

    const endsQuietly = [...castIds].some((castId) =>
      this.quietlyEndedCastIds.has(castId),
    );

    const context =
      endsQuietly && worldContext
        ? limitContextToSubject(worldContext, entity.id)
        : worldContext;

    if (!isDndSceneEntity(entity)) {
      return { changed: false, chatSummary: null };
    }

    const effects = entity.activeEffects ?? [];
    const kept = withoutCastEffects(effects, casterId, castIds);

    if (kept.length === effects.length) {
      return { changed: false, chatSummary: null };
    }

    const removed = effects.filter((effect) => !kept.includes(effect));

    const maxHpBefore = resolveEntityMaxHp(entity);

    entity.activeEffects = kept;
    clampCurrentHpToLoweredMax(entity, maxHpBefore);

    // Хиты — после опускания до максимума: срабатывания конца каста считают
    // свой урон от них
    const hpBefore = resolveEntityCurrentHp(entity);

    const removal: DndTriggerResult = {
      changed: true,
      chatSummary: `${resolvePublicEntityName(entity)}: ${CAST_ENDED_SUMMARY_PREFIX}${removed.map((effect) => effect.name).join(', ')}`,
    };

    if (endsQuietly && entity.id !== casterId) {
      return withScenePresence(entity, context, removal);
    }

    return withScenePresence(
      entity,
      context,
      mergeTriggerResults(
        removal,
        runCastEndTriggers(entity, removed, hpBefore, context),
      ),
    );
  }

  /**
   * Сущность записана — и правкой листа тоже: эффект «убран со сцены» вписали
   * руками или стёрли. Других хуков с возможностями ядра правка листа не будит,
   * а фишка должна уйти или вернуться сразу. Сама сущность здесь не меняется.
   */
  settleEntityChange(
    entity: SceneEntity,
    hostContext?: SystemTriggerContext,
  ): DndTriggerResult {
    const context = hostContext && this.withWorldRules(hostContext);

    return withScenePresence(entity, context, {
      changed: false,
      chatSummary: null,
    });
  }

  /**
   * Мастер возвращает убранную фишку меткой на сцене: снимает с существа
   * эффекты «убран со сцены». Иначе они остались бы, и фишка ушла бы снова.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  releaseOffSceneToken(entity: SceneEntity): DndTriggerResult {
    const note = isDndSceneEntity(entity)
      ? releaseOffSceneEffects(entity)
      : null;

    return { changed: note !== null, chatSummary: note };
  }

  /**
   * Событие правил от клиента: «прервать концентрацию» — закончить каст может
   * только тот, кто управляет заклинателем; бросок атаки, каст, кнопка «При
   * действии», включение эффекта и отдых — срабатывания, которые выполняет
   * сервер.
   */
  handleClientEvent(
    payload: unknown,
    hostContext: SystemClientEventContext,
  ): DndRelatedTriggerResult[] {
    const context = this.withWorldRules(hostContext);

    const event = parseSystemClientEvent(payload);

    if (!event) {
      return [];
    }

    if (event.type === 'attackRoll') {
      return settleAttackRollEvent(event, context).map((outcome) =>
        withScenePresence(outcome.entity, context, outcome),
      );
    }

    if (event.type === 'endCasts') {
      const caster = context.getEntity(event.casterId);

      if (caster && context.canControl(caster)) {
        if (event.onRest) {
          this.endCastsQuietly(context, event.casterId, event.castIds);
        } else {
          context.endCasts?.(event.casterId, event.castIds);
        }
      }

      return [];
    }

    // Событие для паузы исполняется так, что до других ему не дотянуться
    const ownContext =
      'selfOnly' in event && event.selfOnly
        ? {
            ...limitContextToSubject(context, event.entityId),
            endCasts: (casterId: string, castIds: readonly string[]) => {
              this.endCastsQuietly(context, casterId, castIds);
            },
          }
        : context;

    return settleOwnTriggersEvent(event, ownContext).map((outcome) =>
      withScenePresence(outcome.entity, ownContext, outcome),
    );
  }

  /**
   * Принять ли событие правил от игрока, пока игра на паузе: отдых и включение
   * эффекта, которые остаются на самом носителе. Зовётся и на сервере, и на
   * клиенте (`canSendSystemEvent`).
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  isClientEventAllowedOnPause(payload: unknown): boolean {
    return isSystemClientEventAllowedOnPause(payload);
  }

  /**
   * Заканчивает касты, не давая их концу ранить других
   * ({@link removeCastEffects}). Ядро снимает касты следующей микрозадачей —
   * отметка живёт ровно до неё.
   *
   * @param context - возможности ядра
   * @param casterId - заклинатель
   * @param castIds - касты
   */
  private endCastsQuietly(
    context: SystemTriggerContext,
    casterId: string,
    castIds: readonly string[],
  ): void {
    castIds.forEach((castId) => this.quietlyEndedCastIds.add(castId));
    context.endCasts?.(casterId, castIds);

    queueMicrotask(() => {
      castIds.forEach((castId) => this.quietlyEndedCastIds.delete(castId));
    });
  }

  /**
   * Разбирает эффекты зоны, которую прислал игрок (зона заклинания на месте
   * шаблона). Негодный список целиком отвергается: зона с «потерянными»
   * эффектами молча делала бы не то, что заклинание.
   *
   * @param raw - эффекты из черновика области
   * @returns проверенные эффекты или `null`
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  parseAreaEffects(raw: unknown): ActiveEffect[] | null {
    const parsed = ActiveEffectsArraySchema.safeParse(raw);

    return parsed.success ? parsed.data : null;
  }

  /**
   * Синхронизирует эффекты зон при перемещении токена и форматирует сводку
   * сработавших триггеров для чата (метка «область»).
   */
  syncAreaEffects(
    entity: SceneEntity,
    previousAreaIds: ReadonlySet<string>,
    currentAreaIds: ReadonlySet<string>,
    areas: CustomArea[],
    hostOptions?: SystemTriggerContext & {
      triggerOneShots?: boolean;
      alreadyEnteredAreaIds?: ReadonlySet<string>;
    },
  ): DndTriggerResult {
    return isDndSceneEntity(entity)
      ? settleAreaPresence(
          entity,
          previousAreaIds,
          currentAreaIds,
          areas,
          hostOptions && this.withWorldRules(hostOptions),
        )
      : { changed: false, chatSummary: null };
  }

  /**
   * Обрабатывает разовые триггер-ауры при перемещении токена и форматирует по
   * каждой затронутой сущности сводку для чата (метка «аура»).
   */
  applyAuraTriggerEffects(
    scene: AuraTriggerScene,
    movedToken: Token,
    movedEntity: SceneEntity,
    previousToken: Token | undefined,
    getEntity: (actorId: string) => SceneEntity | undefined,
    hostContext?: SystemTriggerContext & {
      alreadyEnteredAuraKeys?: Set<string>;
    },
  ): Array<DndTriggerResult & { entity: SceneEntity }> {
    const context = hostContext && this.withWorldRules(hostContext);

    if (!isDndSceneEntity(movedEntity)) {
      return [];
    }

    const resolveEntity = toDndEntityResolver(getEntity);

    // Хиты до срабатываний у всех, кого аура может задеть: «хиты упали до 0»
    // знает только сравнение с ними
    const hpBefore = new Map(
      [
        movedEntity,
        ...(scene.tokens ?? []).map((token) => resolveEntity(token.actorId)),
      ]
        .filter((entity): entity is DnDSceneEntity => entity !== undefined)
        .map((entity) => [entity.id, resolveEntityCurrentHp(entity)]),
    );

    const outcomes = computeAuraTriggerEffects(
      scene,
      movedToken,
      movedEntity,
      previousToken,
      resolveEntity,
      {
        requestRoll: context?.requestRoll,
        resolveAmbientEffects: toAmbientResolver(context),
        isInCombat: context?.isInCombat,
        getActiveTurnActorId: context?.getActiveTurnActorId,
        getCombatRound: context?.getCombatRound,
        sight: toSceneSight(context),
        alreadyEnteredAuraKeys: context?.alreadyEnteredAuraKeys,
        listEntitiesInArea: toAreaLister(context),
        isAutoCoverEnabled: context?.isAutoCoverEnabled,
      },
    );

    return outcomes.map((outcome) => ({
      entity: outcome.entity,
      ...toEntityTriggerResult(
        outcome.entity,
        outcome,
        hpBefore.get(outcome.entity.id) ?? 0,
        AURA_SUMMARY_LABEL,
        context,
      ),
    }));
  }

  /**
   * Срабатывания «прошёл N футов» за одно перемещение фишки: длину пути уже
   * измерило ядро. Урон, который носитель получил на ходу, будит его события
   * урона так же, как урон зоны.
   *
   * Этажи (VTTG 0.9.780): подъём и спуск своим ходом (полёт, лазание) — тоже
   * футы пути; падение — нет, оно бьёт 1к6 за 10 футов и кладёт ничком
   * (`falling.ts`). Повисшая на стене фишка дальше идёт Скоростью лазания
   * (`reconcileClimbingMode`).
   */
  applyMovementEffects(
    entity: SceneEntity,
    movement: SystemTokenMovement,
    hostContext?: SystemTriggerContext,
  ): DndTriggerResult {
    const context = hostContext && this.withWorldRules(hostContext);

    if (!isDndSceneEntity(entity)) {
      return { changed: false, chatSummary: null };
    }

    reconcileClimbingMode(entity, movement, context);

    const hpBefore = resolveEntityCurrentHp(entity);
    const options = buildTriggerEventOptions(entity, context);
    const vertical = movement.verticalDistance ?? 0;

    // Путь и высота — в единицах сцены, правила «за 10 футов» — в футах:
    // сетка сцены (единица и масштаб) переводит одно в другое. Сетку берём у
    // самого перемещения (VTTG 0.9.943): у сущности бывают фишки на
    // нескольких сценах, и «сцена вокруг» могла оказаться другой
    const scene =
      movement.gridSettings
      ?? context?.getSceneSurroundings?.(entity)?.gridSettings;

    const fall =
      movement.fell && vertical > 0
        ? applyFallToEntity(entity, vertical, rollDamageFormulaImpl, scene)
        : undefined;

    // Свой путь — по плану и по высоте; падение своим ходом не считается
    const path = movement.distance + (movement.fell ? 0 : vertical);

    // «За ход одно из трёх»: своё перемещение в свой ход — трата хода, после
    // него действие и бонусное действие недоступны. Толчок и телепорт
    // правилами — не оно
    const moveSpend =
      !movement.forced
      && path > 0
      && options.inCombat
      && options.activeTurnActorId === entity.id
        ? recordActionSpend(entity, 'move', {
            ambientEffects: options.ambientEffects,
          })
        : undefined;

    if (moveSpend) {
      entity.system.effectUsage = moveSpend;
    }

    const events = settleMovementEvents(
      entity,
      {
        distance: path,
        scene,
        forced: movement.forced,
        offset: {
          dx: movement.to.x - movement.from.x,
          dy: movement.to.y - movement.from.y,
        },
        // Эффекты зон считают путь внутри зоны, а не всё перемещение
        areaPaths: options.surroundings
          ? listAreaPaths(entity, options.surroundings, movement)
          : [],
      },
      options,
    );

    const settled = toEntityTriggerResult(
      entity,
      events,
      hpBefore,
      MOVEMENT_SUMMARY_LABEL,
      context,
    );

    const moved = moveSpend ? { ...settled, changed: true } : settled;

    const own = fall
      ? mergeTriggerResults(
          withDeathSaves(
            entity,
            fall.landed
              ? [{ ...fall.landed, amount: fall.damage, critical: false }]
              : [],
            { changed: true, chatSummary: fall.summary },
          ),
          moved,
        )
      : moved;

    // Действия, отданные другим («урон тому, кто рядом»), уходят в мир
    // другими сторонами — снимок пишет только перемещённая сущность
    const related = toRelatedTriggerResults(events, MOVEMENT_SUMMARY_LABEL);

    return related.length > 0
      ? { ...own, related: [...(own.related ?? []), ...related] }
      : own;
  }

  /**
   * Фишка без опоры (VTTG 0.9.780): по правилам D&D она падает. Летуна и
   * левитирующего держит включённый вид (`aloft`), лазающего — область ядра
   * «Подъём»; их ядро не спрашивает; сбитый с ног или без Скорости летун вида
   * не держит и падает.
   * Урон и «ничком» — в {@link applyMovementEffects} по `fell`.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  resolveUnsupported(
    entity: SceneEntity,
    context: SystemUnsupportedContext,
  ): SystemUnsupportedDecision {
    return isDndSceneEntity(entity)
      ? resolveDndUnsupported(entity, context)
      : 'fall';
  }

  /**
   * Проверяет попадание точки в область шаблона измерения по геометрии D&D 5e
   * (круг/конус/куб/линия).
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  isPointInTemplate(
    pointX: number,
    pointY: number,
    gridSize: number,
    template: MeasurementTemplate,
  ): boolean {
    return isPointInTemplateGeometry(pointX, pointY, gridSize, template);
  }

  /**
   * Ответ за мастера на сервере (VTTG 0.9.957): игрок просил мастера бросить
   * спасбросок существа (`recipient: 'gm'`, `serverFallback`), а мастера нет в
   * сети или он не ответил за срок. Бросает сервер по своей сущности —
   * клиент игрока за существо мастера не бросает. С VTTG 0.9.958 ядро даёт
   * окружение — ауры чужих фишек учитываются в броске.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  answerRollRequestOnServer(
    entity: SceneEntity,
    request: UnansweredRollRequest,
    context?: Pick<SystemTriggerContext, 'resolveAmbientEffects'>,
  ): UnansweredRollRequestAnswer | undefined {
    return answerSavingThrowOnServer(entity, request, context);
  }

  /**
   * Минимальный бросок кубиковой формулы урона D&D (сумма + выпавшие значения).
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  rollDamageFormula(formula: string): { total: number; values: number[] } {
    return rollDamageFormulaImpl(formula);
  }

  /**
   * Последнее слово системы о форме условия ауры (VTTG 0.9.601+): ядро кладёт
   * накрытому эффект ауры целиком, а действовать у него должны только числа,
   * флаги и их условия — остальное система берёт из списка аур, и по обоим
   * спискам оно сработало бы дважды.
   *
   * @param condition - условие, собранное ядром из эффекта ауры
   * @returns условие для `activeEffects` накрытого
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  shapeAuraCondition(condition: BaseActiveEffect): BaseActiveEffect {
    return isDnDEffect(condition) ? shapeAuraCondition(condition) : condition;
  }

  /**
   * Собирает все аура-эффекты сущности (на самой сущности + с экипировки).
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  collectAuraEffects(entity: SceneEntity): BaseActiveEffect[] {
    return isDndSceneEntity(entity) ? collectAllAuraEffects(entity) : [];
  }

  /**
   * Вычисляет внешние (ambient) аура-эффекты, накрывающие целевой токен.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  calculateAmbientAuras(
    targetToken: Token,
    sources: Array<{ token: Token; effects: BaseActiveEffect[] }>,
    gridSettings: GridSettings,
  ): BaseActiveEffect[] {
    // Границы системы D&D: нейтральные эффекты контракта — это D&D-эффекты
    // (`isDnDEffect` — доверенный шов системы к своим же данным).
    const dndSources = sources.map((source) => ({
      token: source.token,
      effects: source.effects.filter(isDnDEffect),
    }));

    return computeAmbientAuras(targetToken, dndSources, gridSettings);
  }

  /**
   * Суммарная скорость сущности по всем режимам движения с учётом эффектов —
   * ядро использует её как гейт «может ли токен двигаться» (0 — нельзя).
   *
   * Ауры с карты приходят отдельным списком: своими они сущности не являются, и
   * без них гейт считает не то же, что показывает лист, — аура, дающая скорость
   * неходячему, на листе видна, а токен ею не двинется.
   *
   * Хост передаёт их и на клиенте (из своего стора аур), и на сервере.
   * Аргумент в контракте необязательный: не пришёл — гейт считает по одной
   * сущности.
   *
   * @param entity - сущность токена
   * @param ambientEffects - эффекты аур, накрывающих токен
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  getTotalMovementSpeed(
    entity: SceneEntity,
    ambientEffects: readonly BaseActiveEffect[] = [],
  ): number {
    // Сущность без данных системы правилами D&D не двигается: считать её
    // скорость не по чему, и ядро получит 0 вместо ошибки в обработчике хода.
    // У реквизита и декораций это норма, а вот лист с характеристиками не
    // числами так замирает молча — поэтому он и назван в предупреждении
    if (!isDndSceneEntity(entity)) {
      warnUnreadableEntity(entity);

      return 0;
    }

    const stats = resolveActorStats(
      entity,
      collectDndAmbientEffects(ambientEffects),
    );

    // «За ход одно из трёх»: после действия или бонусного действия
    // перемещаться в этот ход уже нельзя
    return isTurnMovementSpent(entity, stats.activeFlags)
      ? 0
      : resolveTotalMovementSpeed(stats);
  }

  /**
   * Виды перемещения сущности (VTTG 0.9.751+): ходьба с «Рывком» по маршруту
   * и прыжок по прямой. Скорость на ход — `resolveTurnSpeed`; «Рывок» даёт
   * прибавку, равную Скорости. Ауры с карты приходят отдельным списком по той
   * же причине, что и у {@link getTotalMovementSpeed}.
   *
   * @param entity - сущность токена
   * @param ambientEffects - эффекты аур, накрывающих токен
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  getMovementModes(
    entity: SceneEntity,
    ambientEffects: readonly BaseActiveEffect[] = [],
  ): MovementModes | null {
    // Сущность без данных системы считать не по чему
    if (!isDndSceneEntity(entity)) {
      return null;
    }

    const stats = resolveActorStats(
      entity,
      collectDndAmbientEffects(ambientEffects),
    );

    const speed = resolveTurnSpeed(entity, stats);

    return buildMovementModes(
      speed,
      resolveJumpDistances(stats, speed),
      resolveMovementModesState(entity, stats),
    );
  }

  /**
   * Множитель цены клетки внутри зоны — труднопроходимая местность.
   *
   * Правило мастер задаёт строкой модификатора `terrain.movementCost` в
   * эффектах зоны, поэтому читается оно отсюда, а не из полей самой зоны.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  getAreaMovementCost(area: CustomArea): number {
    return resolveAreaTerrainCost(area);
  }

  /**
   * Не смотрит ли сущность на труднопроходимость вовсе (флаг
   * `terrain.ignoreDifficult` — сапоги, черта, форма движения).
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  entityIgnoresTerrainCost(entity: SceneEntity): boolean {
    // Сущность без данных системы правилами D&D не описана: считать её
    // игнорирующей нельзя, иначе болото перестало бы работать на всех подряд
    if (!isDndSceneEntity(entity)) {
      return false;
    }

    return entityIgnoresTerrainCostImpl(entity);
  }

  /**
   * Зрение сущности по правилам D&D — хук сцены приложения: тёмное зрение от
   * эффектов, предметов и умений поверх настроек токена. Ядро, которое хука
   * ещё не знает, его просто не зовёт — сцена тогда видит только токен.
   * Дальности — в футах правил (`getRulesDistanceUnit`): ядро переведёт их в
   * единицу сцены.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  resolveEntityVision(entity: SceneEntity): DndEntityVision | undefined {
    return isDndSceneEntity(entity)
      ? resolveEntityVisionImpl(entity)
      : undefined;
  }

  /**
   * Видна ли смотрящему чужая фишка на карте (VTTG 1.0.221): слепое и истинное
   * зрение, «Видение невидимого», невидимость и засада не от союзников. Обычное
   * и тёмное зрение, свет и стены ядро считает само — там система молчит. Ядро
   * старше хук не зовёт и показывает фишки по-своему.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  canEntitySee(
    viewer: SceneEntity,
    target: SceneEntity,
    context: EntitySightContext,
  ): boolean | undefined {
    return isDndSceneEntity(viewer) && isDndSceneEntity(target)
      ? resolveTokenSight(viewer, target, context)
      : undefined;
  }

  /**
   * Свет сущности по правилам D&D — самый сильный свет действующих эффектов
   * поверх света фишки. Хук для сцены приложения по образцу
   * `resolveEntityVision`: ядро зовёт его при расчёте света фишки. Хук в
   * контракте необязательный: без него сцена видит только свет фишки.
   * Радиусы — в футах правил (`getRulesDistanceUnit`): ядро переведёт их в
   * единицу сцены.
   */
  // eslint-disable-next-line class-methods-use-this -- хук для ядра: вызывается на экземпляре системы
  resolveEntityLight(entity: SceneEntity): DndEntityLight | undefined {
    return isDndSceneEntity(entity)
      ? resolveEntityLightImpl(entity)
      : undefined;
  }

  /**
   * Рост фишки по правилам D&D (VTTG 0.9.780): сторона пространства по
   * размеру, лёжа — вдвое ниже. По нему ядро считает 3D-расстояние, глаз и
   * упор в потолок; на клиенте и сервере ответ один — те же данные сущности.
   * Сетки сцены хук не видит, поэтому рост — в футах правил, и ответ называет
   * единицу: ядро само переводит его в единицу сцены (на сцене в метрах
   * 5 футов — 1,52 м, а не 5 м).
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  resolveEntityHeight(entity: SceneEntity): SystemEntityHeight | undefined {
    return isDndSceneEntity(entity)
      ? { value: resolveDndEntityHeight(entity), units: RULES_DISTANCE_UNIT }
      : undefined;
  }

  /**
   * Объём шаблона по правилам D&D (VTTG 0.9.780): круг — сфера, цилиндр — своей
   * высоты, куб — вверх на сторону, конус — объёмный, линия — брус. Масштаб
   * клетки передаёт хост; аргумент в контракте необязательный, и без него
   * клетка считается 5 футов, как в D&D.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  isPointInTemplate3d(
    point: ScenePoint3d,
    gridSize: number,
    template: MeasurementTemplate,
    origin: ScenePoint3d,
    unitsPerCell?: number,
  ): boolean {
    return isPointInTemplateVolume(
      point,
      origin,
      template,
      gridSize,
      unitsPerCell ?? RULES_FEET_PER_CELL,
    );
  }

  /**
   * Достаёт ли аура по вертикали (VTTG 0.9.780): аура тянется на радиус во все
   * стороны от существа, и зазор между отрезками фишек по высоте не больше
   * радиуса. План и перекрытия ядро проверило до вызова. Отрезки — в единицах
   * сцены; радиус, записанный в футах правил, ядро VTTG 0.9.942+ по
   * `getRulesDistanceUnit` уже перевело в единицы сцены — сравнение прямое.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  auraReachesVertically(
    aura: EffectAura,
    source: SystemDistanceSubject,
    target: SystemDistanceSubject,
  ): boolean {
    return (
      getVerticalRangeGap(source.verticalRange, target.verticalRange)
      <= aura.radius
    );
  }

  /**
   * Снимает боевое состояние сущности D&D 5e (ХП и активные эффекты) для
   * отправки на сервер узким каналом `entity:apply-combat-state`.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  pickCombatState(entity: SceneEntity): DndCombatState | undefined {
    // Снимок сущности без данных системы не собрать, а выдумывать его нельзя —
    // он уходит на сервер и записывается в мир. `undefined` — штатный ответ
    // контракта: ядро откатится на полную замену сущности.
    return isDndSceneEntity(entity) ? pickCombatStateImpl(entity) : undefined;
  }

  /**
   * Записывает боевое состояние в сущность D&D 5e на сервере, проверив
   * пришедший от клиента снимок.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  applyCombatState(entity: SceneEntity, state: unknown): boolean {
    return isDndSceneEntity(entity)
      ? applyCombatStateImpl(entity, state)
      : false;
  }

  /**
   * Записывает боевой снимок и прогоняет события урона по его ударам. Удары
   * урезаются до того, что сущность действительно потеряла: снимок пришёл от
   * клиента.
   */
  settleCombatState(
    entity: SceneEntity,
    state: unknown,
    hostContext?: SystemTriggerContext,
  ): SystemCombatStateResult & TriggerChatMarks {
    const context = hostContext && this.withWorldRules(hostContext);

    if (!isDndSceneEntity(entity)) {
      return REJECTED_COMBAT_STATE;
    }

    const hpBefore = resolveEntityCurrentHp(entity);
    const totalBefore = hpBefore + resolveEntityTempHp(entity);
    const maxHpBefore = resolveEntityMaxHp(entity);

    const effectsBefore = [...(entity.activeEffects ?? [])];

    const effectIdsBefore = new Set(effectsBefore.map((effect) => effect.id));

    // Удары — как они лягут на хиты сервера: после записи прежних хитов нет
    const rawHits = resolveSnapshotHitPoints(entity, state)?.hits ?? [];

    const written = writeCombatState(entity, state);

    // Причину отказа называем ядру (VTTG 0.9.643): «менять нечего» оно
    // пропускает молча, о негодном снимке предупреждает
    if (written !== 'applied') {
      return { ...REJECTED_COMBAT_STATE, rejection: written };
    }

    // Подъём хитов закрывает серию спасбросков от смерти, падение — начинает
    syncDeathSavesWithHp(entity, hpBefore);

    // Запрет концентрации начал действовать («Ярость» включилась) — текущая
    // концентрация прерывается сразу, а не на следующем уроне
    const blockedCasts = listBlockedConcentrationCasts(entity);

    if (blockedCasts.length > 0) {
      context?.endCasts?.(entity.id, blockedCasts);
    }

    const newEffectIds = new Set(
      (entity.activeEffects ?? [])
        .map((effect) => effect.id)
        .filter((effectId) => !effectIdsBefore.has(effectId)),
    );

    const loss =
      totalBefore
      - resolveEntityCurrentHp(entity)
      - resolveEntityTempHp(entity);

    const hits = clampDamageHits(
      rawHits,
      loss,
      resolveEntityCurrentHp(entity) === 0,
    );

    // Снимок выключил или снял «Подмогу» — хиты не выше нового максимума.
    // После подсчёта потери: опускание до максимума — не урон
    clampCurrentHpToLoweredMax(entity, maxHpBefore);

    const damageResult = withDamageEvents(
      entity,
      hpBefore,
      hits,
      context,
      { changed: true, chatSummary: null },
      newEffectIds,
      rawHits,
    );

    const settled = settleSnapshotEvents(entity, damageResult, {
      hpBefore,
      hits,
      newEffectIds,
      effectsBefore,
      options: buildTriggerEventOptions(entity, context),
    });

    return withScenePresence(entity, context, { accepted: true, ...settled });
  }

  /**
   * Применяет урон/лечение к сущности D&D 5e (мутирует ХП с учётом защит и
   * временных ХП) и возвращает сводку изменения.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  applyDamageToEntity(
    entity: SceneEntity,
    amount: number,
    isHealing: boolean,
    damageType?: string,
    details?: unknown,
  ): DamageApplyResult {
    // Сущность без данных системы урона не получает: её запас хитов неизвестен,
    // и выдуманное «после» ушло бы в метку и в чат как настоящее
    if (!isDndSceneEntity(entity)) {
      return { actorName: entity.name, hpBefore: 0, hpAfter: 0 };
    }

    // Ядро правит здесь свою копию цели и шлёт её боевым снимком: основа
    // копии превращает снимок в разницу эффектов и журнала, и конец каста,
    // снявший эффекты после копии, не откатывается
    recordCombatBaseline(entity, entity);

    return applyTargetDamageImpl(
      entity,
      amount,
      isHealing,
      damageType,
      details,
    );
  }

  /**
   * Накладывает эффекты на сущность D&D 5e (иммунитеты, condition-сборка,
   * слияние) и возвращает обновлённый список `activeEffects`.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  applyEffectsToEntity(
    entity: SceneEntity,
    effects: BaseActiveEffect[],
    origin: string,
  ): BaseActiveEffect[] {
    if (!isDndSceneEntity(entity) || !isEffectOrigin(origin)) {
      return entity.activeEffects ?? [];
    }

    // Основа — до правки списка: ядро присвоит копии итог и пошлёт её снимком
    recordCombatBaseline(entity, entity);

    return applyEffectsToEntityImpl(
      entity,
      effects.filter(isDnDEffect),
      origin,
    );
  }

  /**
   * Возвращает итоговый КД сущности D&D 5e с учётом контекста входящей атаки
   * (защита сущности в контракте ядра).
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  getEntityDefense(entity: SceneEntity, attackContext?: unknown): number {
    if (!isDndSceneEntity(entity)) {
      return BASE_UNARMORED_AC;
    }

    return getEntityArmorClassImpl(entity, parseAttackContext(attackContext));
  }

  /**
   * Возвращает набор активных боевых флагов сущности D&D 5e.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  getEntityActiveFlags(entity: SceneEntity): ReadonlySet<string> {
    return isDndSceneEntity(entity)
      ? getEntityActiveFlagsImpl(entity)
      : new Set<string>();
  }

  /**
   * Переносит предмет из инвентаря отправителя в инвентарь получателя.
   *
   * Правило переноса живёт в движке ({@link transferItem}) и одно на все пути:
   * этот метод контракта зовёт ядро при перетаскивании токена на токен, а тот
   * же расчёт вызывает лист, на который предмет бросили мышью. Стороны — любые
   * сущности с инвентарём, а не только актёры.
   *
   * Права на перенос (владелец или ГМ) проверяет ядро — это правило VTT, а не
   * D&D, поэтому здесь их нет.
   *
   * @param source - сущность-отправитель
   * @param target - сущность-получатель
   * @param item - переносимый предмет
   * @returns обновлённые копии обеих сущностей либо `null`, если перенос невозможен
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  transferItemBetweenEntities(
    source: SceneEntity,
    target: SceneEntity,
    item: BaseGameItem,
  ): { source: SceneEntity; target: SceneEntity } | null {
    return transferItem(source, target, item);
  }

  /**
   * Предметы в инвентаре сущности (только чтение) — для окна хранилища и
   * переноса ядра.
   *
   * @param entity - сущность сцены
   * @returns снаряжение сущности; без инвентаря — пустой список
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  listEntityItems(entity: SceneEntity): readonly BaseGameItem[] {
    return listEntityItemsImpl(entity);
  }

  /**
   * Забирает предмет из инвентаря целиком или частью стопки — первая половина
   * атомарного переноса ядра «сущность → хранилище».
   *
   * @param entity - сущность, у которой берут
   * @param itemId - id предмета
   * @param quantity - часть стопки; нет — весь предмет
   * @returns сущность без предмета и сам предмет либо `null`
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  takeItemFromEntity(
    entity: SceneEntity,
    itemId: string,
    quantity?: number,
  ): InventoryItemChange | null {
    return takeItemFromEntityImpl(entity, itemId, quantity);
  }

  /**
   * Кладёт предмет в инвентарь — вторая половина атомарного переноса ядра
   * «хранилище → сущность». Предмет получает новый id и снимается со
   * снаряжения.
   *
   * @param entity - сущность, которой дают предмет
   * @param item - предмет
   * @returns сущность с предметом и предмет в том виде, в каком он лёг, либо `null`
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  giveItemToEntity(
    entity: SceneEntity,
    item: BaseGameItem,
  ): InventoryItemChange | null {
    return giveItemToEntityImpl(entity, item);
  }

  /**
   * Ставит картинку предмету или заклинанию в листе — модуль мира просит об
   * этом через `api.items.setImage`.
   *
   * @param entity - персонаж или существо
   * @param itemId - id предмета или заклинания
   * @param image - адрес; `undefined` — убрать картинку
   * @returns копия сущности либо `null`, если такой записи в листе нет
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  setEntityItemImage(
    entity: SceneEntity,
    itemId: string,
    image: string | undefined,
  ): SceneEntity | null {
    return withEntityItemImage(entity, itemId, image);
  }

  /**
   * Ставит картинку записи «Мастерской»: у заклинания она хранится и в самой
   * записи, и в заклинании внутри неё.
   *
   * @param item - запись
   * @param image - адрес; `undefined` — убрать картинку
   * @returns копия записи
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  setItemImage(item: BaseGameItem, image: string | undefined): BaseGameItem {
    return withItemImage(item, image);
  }

  /**
   * Номиналы монет для сундуков и мешков хоста: мм, см, эм, зм, пм.
   *
   * @returns номиналы от мелкой монеты к крупной
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  getCurrencyDenominations(): CoinDenomination[] {
    return listCoinDenominations();
  }

  /**
   * Сколько монет у сущности — подсказка окна хранилища.
   *
   * @param entity - сущность
   * @returns монеты по номиналам
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  getEntityCurrency(entity: SceneEntity): Record<string, number> {
    return getEntityCoins(entity);
  }

  /**
   * Забирает монеты у сущности — половина переноса монет в хранилище.
   *
   * @param entity - сущность
   * @param amounts - сколько каких монет
   * @returns копия сущности либо `null`, если монет не хватает
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  takeCurrencyFromEntity(
    entity: SceneEntity,
    amounts: CoinAmounts,
  ): SceneEntity | null {
    return takeCoinsFromEntity(entity, amounts);
  }

  /**
   * Отдаёт монеты сущности — половина переноса монет из хранилища.
   *
   * @param entity - сущность
   * @param amounts - сколько каких монет
   * @returns копия сущности либо `null`, если кошелька нет
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  giveCurrencyToEntity(
    entity: SceneEntity,
    amounts: CoinAmounts,
  ): SceneEntity | null {
    return giveCoinsToEntity(entity, amounts);
  }

  /**
   * Может ли предмет стать мешком: у него есть поле контейнера.
   *
   * @param item - предмет
   * @returns `true`, если предмет — контейнер
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  isContainerItem(item: BaseGameItem): boolean {
    return isContainerItemImpl(item);
  }

  /**
   * Значок предмета для его значка на карте — тот же, что в инвентаре листа.
   * Ядро берёт метод с экземпляра без привязки (`system.getItemIcon`), поэтому
   * `this` здесь не используется.
   *
   * @param item - предмет
   * @returns имя иконки `tabler:*` либо `undefined`
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  getItemIcon(item: BaseGameItem): string | undefined {
    return getSceneItemIcon(item);
  }

  /**
   * Влезет ли предмет в хранилище по весу (вместимость мешка).
   *
   * @param input - хранилище, предмет-мешок и кладущийся предмет
   * @returns `{ ok: true }` или отказ с причиной по-русски
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  canStoreItem(input: ItemStorageFitInput): ItemStorageVerdict {
    return canStoreItemImpl(input);
  }

  /**
   * Вычисляет итоговые характеристики актера с учетом активных эффектов.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  resolveActorStats(
    actor: BaseActor,
    effects?: readonly unknown[],
  ): Record<string, unknown> {
    if (!isDndSceneEntity(actor)) {
      return {};
    }

    const dndEffects = effects?.filter(isActiveEffect);

    // Копией, а не приведением: контракт ядра объявляет итог свободной записью,
    // а `ResolvedActorStats` — интерфейс без индексной сигнатуры, и структурно
    // он такой записи не соответствует. Тот же приём, что и в ядре для
    // `BaseGameItem`: туда, где ждут свободную форму, значение идёт копией.
    return { ...resolveActorStats(actor, dndEffects) };
  }

  /**
   * Собирает все активные эффекты, привязанные к актеру.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  collectActiveEffects(actor: BaseActor): readonly unknown[] {
    return isDndSceneEntity(actor) ? collectActiveEffects(actor) : [];
  }

  /**
   * Нормализует полного актёра D&D на месте при загрузке (миграция формата).
   *
   * Здесь же пересчитываются состояния с правилом «вешать автоматически»
   * (`autoConditions.ts`): Ядро прогоняет персонажа через этот метод на каждой
   * записи, и значки сверяются с сущностью, каким бы путём она ни поменялась.
   * По той же причине здесь у персонажа с хитами выше нуля закрывается серия
   * спасбросков от смерти и снимается метка «Мёртв»: окно хитов, отдых и
   * кнопки у фишки пишут мимо боевого снимка, а метка, пережившая подъём,
   * при следующем падении до нуля сразу выводила бы персонажа из боя.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  normalizeActor(actor: BaseActor): void {
    normalizeActor(actor);

    if (isDndSceneEntity(actor)) {
      syncAutoAppliedConditions(actor);
      clearDeathStateAboveZeroHp(actor);

      if (isDndActor(actor)) {
        syncFallNumber(actor);
      }
    }
  }

  /**
   * Выполняет нормализацию данных существа.
   *
   * Здесь же пересчитываются метка смерти и состояния с правилом «вешать
   * автоматически» (`autoConditions.ts`): Ядро
   * прогоняет существо через этот метод при каждом изменении (создание и
   * обновление на клиенте, загрузка мира на сервере), поэтому значки на токене
   * появляются и снимаются одинаково, какой бы путь ни поменял хиты.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  normalizeCreature(creature: BaseCreature): void {
    normalizeCreature(creature);
    syncCreatureDeathCondition(creature);

    if (isDndSceneEntity(creature)) {
      syncAutoAppliedConditions(creature);
    }
  }

  /**
   * Возвращает список доступных классов в системе для компендиума.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  getClassKeyOptions(): Array<{ value: string; label: string }> {
    return [...CLASS_KEY_OPTIONS];
  }

  /**
   * Возвращает форматтер значений компендиума по имени формата.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  getCompendiumValueFormatter(
    format: string,
  ): CompendiumValueFormatter | undefined {
    return COMPENDIUM_VALUE_FORMATTERS[format];
  }

  /**
   * Возвращает производный булев предикат компендиума по ключу.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  getCompendiumPredicate(
    key: string,
  ): ((entry: unknown) => boolean) | undefined {
    return COMPENDIUM_PREDICATES[key];
  }

  /**
   * Проверяет, активно ли конкретное состояние у актора.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  isConditionActive(
    activeEffects: readonly unknown[],
    conditionKey: string,
  ): boolean {
    return activeEffects
      .filter(isActiveEffect)
      .some((effect) => isOwnConditionEffect(effect, conditionKey));
  }

  /**
   * Переключает (добавляет/удаляет) состояние в списке эффектов актора.
   */

  toggleCondition(
    activeEffects: readonly unknown[],
    conditionKey: string,
    generateIdFn: (prefix: string) => string,
  ): unknown[] {
    const condition = getConditionEntry(conditionKey);

    if (!condition) {
      return [...activeEffects];
    }

    const effects = activeEffects.filter(isActiveEffect);

    if (this.isConditionActive(effects, conditionKey)) {
      // Шаблоны «Гнева природы» и ауры с тем же состоянием не снимаются:
      // иначе снятие «Опутанного» с паладина уносит кнопку его умения
      return dropConditionEffects(effects, condition.key);
    } else {
      // Единый источник правды: builder проставляет conditionKey,
      // conditionImmunities и динамические changes Истощения.
      // Ключ берётся у найденного состояния, а не у входной строки: он уже
      // типизирован справочником, и лишняя проверка не нужна
      const newEffect = buildConditionActiveEffect(condition.key);

      if (!newEffect) {
        return [...effects];
      }

      newEffect.id = generateIdFn('effect');

      return [...effects, newEffect];
    }
  }

  /**
   * Возвращает таблицу состояний здоровья D&D 5e по умолчанию (пороги %ХП).
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  getDefaultHealthConditions(): readonly HealthCondition[] {
    return HEALTH_CONDITIONS;
  }

  /**
   * Ресурсы сущности для полосок ядра (VTTG 0.9.920+): у D&D 5e это одна
   * полоса — хиты. Числа те же, что у плитки хитов листа: максимум с учётом
   * эффектов (`hitPoints.max`), временные хиты отдельно. Максимум считается
   * тем же `resolveEntityMaxHp`, что у лечения и ограничения текущих хитов
   * сверху, — иначе после «Помощи» над фишкой было бы «25/20». Текущие хиты —
   * `resolveEntityCurrentHp`: у существа без явного `current` это полный запас
   * листа; временные необязательны у обоих видов сущностей и читаются защитно.
   *
   * Хиты помечены здоровьем (`health`): только тогда ядро красит полосу и
   * пишет слово над фишкой по таблице состояний здоровья мира («Невредим…
   * Мёртв»). Без отметки полоса была бы цвета темы, а слова не было бы вовсе.
   *
   * Погибшему персонажу слово задаём сами (`stateLabel`) — название состояния
   * «Мёртв». Таблица мира судит по одним хитам и персонажа на нуле называет
   * «Без сознания», а трекер боя по `getEntityVitality` уже показывает его
   * выбывшим: без своего слова фишка и трекер расходились бы.
   *
   * Сущность не в форме D&D — `undefined`: ядро откатится на свой запасной путь.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  getEntityResources(entity: SceneEntity): EntityResource[] | undefined {
    if (!isDndSceneEntity(entity)) {
      return undefined;
    }

    const hitPoints: EntityResource = {
      key: HIT_POINTS_RESOURCE_KEY,
      label: HIT_POINTS_RESOURCE_LABEL,
      current: resolveEntityCurrentHp(entity),
      max: resolveEntityMaxHp(entity),
      temp: resolveEntityTempHp(entity),
      primary: true,
      health: true,
    };

    const deathLabel = isDeadCharacter(entity)
      ? getConditionEntry(DEATH_CONDITION_KEY)?.nameRu
      : undefined;

    return [deathLabel ? { ...hitPoints, stateLabel: deathLabel } : hitPoints];
  }

  /**
   * Лежит ли сущность и выбыла ли она из боя (VTTG 0.9.920+).
   *
   * Правило D&D 5e: на нуле хитов лежит любой. Из очереди боя выбывает
   * существо на нуле хитов и персонаж, который погиб — три проваленных
   * спасброска от смерти или урон не меньше максимума хитов (метка «Мёртв»,
   * `isActorDead`). Персонаж на нуле без сознания НЕ выбывает: в свой ход он
   * бросает спасброски от смерти. Сущность без максимума хитов (сундук,
   * декорация) не лежит никогда.
   *
   * «На нуле» у существа — `isCreatureDeadByHitPoints` (`<= 0`), у персонажа —
   * `isEntityAtZeroHp` (`=== 0`): хиты персонажа нормализация данных держит не
   * ниже нуля, так что для него обе проверки совпадают.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  getEntityVitality(entity: SceneEntity): EntityVitality | undefined {
    if (!isDndSceneEntity(entity)) {
      return undefined;
    }

    if (isCreatureEntity(entity)) {
      const down = isCreatureDeadByHitPoints(entity);

      return { down, defeated: down };
    }

    return {
      down: isEntityAtZeroHp(entity),
      defeated: isDeadCharacter(entity),
    };
  }

  /**
   * Записывает текущие хиты — кнопки «+» / «−» и поле ввода у фишки на сцене
   * (VTTG 0.9.920+). Пишется только текущее значение: записанный максимум и
   * временные хиты остаются как были.
   *
   * Возвращает КОПИЮ: сущность приходит из стора клиента, мутировать её нельзя.
   * Копируются только `system` и `hitPoints` — глубокий клон реактивной
   * сущности через `structuredClone` падает.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  setEntityResourceValue(
    entity: SceneEntity,
    resourceKey: string,
    current: number,
  ): SceneEntity | null {
    if (
      resourceKey !== HIT_POINTS_RESOURCE_KEY
      || !isDndSceneEntity(entity)
      || !Number.isFinite(current)
    ) {
      return null;
    }

    const nextCurrent = Math.max(
      0,
      Math.min(resolveEntityMaxHp(entity), Math.trunc(current)),
    );

    // Ветка по виду сущности обязательна: у персонажа и существа формы хитов
    // разные, без сужения копия `system` не сходится по типам
    if (isCreatureEntity(entity)) {
      return {
        ...entity,
        system: {
          ...entity.system,
          hitPoints: { ...entity.system.hitPoints, current: nextCurrent },
        },
      };
    }

    if (isActorEntity(entity)) {
      const changed = {
        ...entity,
        system: {
          ...entity.system,
          hitPoints: { ...entity.system.hitPoints, current: nextCurrent },
        },
      };

      // Подняли с нуля — серия и метка смерти снимаются тут же, в той же
      // копии: помощник лишь перезаписывает поля копии, исходную сущность не
      // трогает. Сервер затем ещё раз прогонит персонажа через `normalizeActor`
      clearDeathStateAboveZeroHp(changed);

      return changed;
    }

    return null;
  }

  /**
   * Формула случайного запаса хитов копии существа: кости бросает сервер.
   * Отдаётся в записи, которую читает роллер приложения.
   * `undefined` — бросать нечего: формулы нет, в ней одно число либо текст
   * («половина хитов призывателя»), и копия берёт запас источника.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  getCreatureInstanceResourceFormula(
    creature: BaseCreature,
  ): string | undefined {
    const hitPoints = creature.system.hitPoints;

    return isRecord(hitPoints) && typeof hitPoints.formula === 'string'
      ? (toRollableFormula(hitPoints.formula) ?? undefined)
      : undefined;
  }

  /**
   * То же для приложений (VTTG 0.9.920+), которые
   * {@link getCreatureInstanceResourceFormula} ещё не зовут: запас бросает
   * клиент мастера. `undefined` —
   * формулы нет либо бросок не дал положительного числа: копия берёт запас
   * источника.
   */
  rollCreatureInstanceResource(creature: BaseCreature): number | undefined {
    const hitPoints = creature.system.hitPoints;

    if (!isRecord(hitPoints) || typeof hitPoints.formula !== 'string') {
      return undefined;
    }

    const rolled = this.rollDamageFormula(hitPoints.formula).total;

    return rolled > 0 ? rolled : undefined;
  }

  /**
   * Задаёт копии существа запас хитов — текущим значением и максимумом
   * (VTTG 0.9.920+). Число пришло от клиента: округляем до целого запаса не
   * меньше единицы, нечисло отбрасываем.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  applyCreatureInstanceResource(
    creature: BaseCreature,
    value: number,
  ): BaseCreature {
    const hitPoints = creature.system.hitPoints;

    if (!isRecord(hitPoints) || !Number.isFinite(value)) {
      return creature;
    }

    const rolled = Math.max(1, Math.trunc(value));

    return {
      ...creature,
      system: {
        ...creature.system,
        hitPoints: { ...hitPoints, current: rolled, max: rolled },
      },
    };
  }

  /**
   * Возвращает бейдж «ПО X» (показатель опасности) для существа в списках ядра.
   * `undefined` — у существа нет показателя опасности.
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  getEntityListBadge(creature: BaseCreature): string | undefined {
    const challengeRating = creature.system.challengeRating;

    // ПО хранится строкой ('1/4'), но в старых мирах/импортах встречается и
    // числом (normalizeCreature его к строке не коэрсит) — бейдж обязан
    // показываться в обоих случаях, как в UI до расшивки ядра.
    if (typeof challengeRating === 'number') {
      return `ПО ${challengeRating}`;
    }

    return typeof challengeRating === 'string' && challengeRating.length > 0
      ? `ПО ${challengeRating}`
      : undefined;
  }

  /**
   * Возвращает список всех доступных состояний: канон PHB плюс состояния,
   * заведённые в мире («Мастерская» → «Состояния»).
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  getConditions(): ConditionDefinition[] {
    return listConditions().map((condition) => ({
      key: condition.key,
      label: condition.nameRu,
      icon: condition.icon,
      description: condition.description,
      systemId: SYSTEM_ID,
      customImage: condition.customImage,
      overlay: condition.overlay,
    }));
  }

  /**
   * Все языки справочника системы: стандартные, затем редкие.
   *
   * @returns языки справочника (`id` и `label` — название языка)
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  getLanguages(): SystemLanguage[] {
    return listReferenceLanguages();
  }

  /**
   * Языки, которые знает персонаж или существо. На любой непонятный вход —
   * пустой список, без исключений.
   *
   * @param entity - сущность (персонаж или существо)
   * @returns языки сущности без повторов
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  getEntityLanguages(entity: SceneEntity): SystemLanguage[] {
    return listEntityLanguages(entity);
  }
}

/** Экземпляр системы D&D 5e по умолчанию */
export const dnd5eSystemInstance = new Dnd5eVttSystem();
