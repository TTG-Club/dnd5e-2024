/**
 * Отложенные срабатывания эффектов: спасбросок спросили у игрока, и применить
 * эффект можно только по его ответу.
 *
 * Зона, аура и повторный спасбросок хода срабатывают на сервере. Если сущность
 * не бросает сама (`shouldRequestEffectSave`), вместо броска уходит запрос
 * владельцу, а правила эффекта ждут ответа. Ядро применяет возвращённую функцию
 * к ЖИВОЙ сущности и само сохраняет и рассылает результат (контракт
 * `SystemDeferredTrigger`).
 */

import type { RollRequestOutcome, ServerRollRequester } from '@vtt/shared';

import type { ActiveEffect, EffectSaveTiming } from './activeEffectTypes.js';
import type { DnDSceneEntity } from './dndEntities.js';
import type { PayOption, PayPlan, TriggerSourcePreparer } from './effectPay.js';
import type {
  DeferredTurnTrigger,
  EffectTriggerSource,
  SelfTriggerAnswer,
  SelfTriggerAnswers,
} from './effectTriggerRunner.js';
import type {
  EffectTrigger,
  EffectTriggerChoice,
  EffectTriggerVariant,
} from './effectTriggerTypes.js';
import type { TriggerEventData } from './triggerConditions.js';
import type {
  EffectPromptAsker,
  EffectPromptOption,
  EffectPromptReply,
  EffectPromptRequestPayload,
} from './triggerPrompt.js';
import type {
  EffectSaveSpec,
  EntryEffectOptions,
  EntryEffectResult,
  TurnDamageOutcome,
  TurnEffectsOptions,
  TurnHealingOutcome,
  TurnSaveOutcome,
} from './turnEffects.js';

import {
  buildTriggerPayContext,
  defaultPayPicks,
  describePayPlan,
  payTriggerPrice,
  planEffectPay,
} from './effectPay.js';
import { describeEffectPay, EFFECT_PRICE_LABELS } from './effectPayTypes.js';
import {
  resolveActorStats,
  resolveTotalMovementSpeed,
} from './effectPipeline.js';
import {
  buildEffectSaveRollRequest,
  formatEffectRequesterLabel,
  settleEffectSaveOutcome,
} from './effectSaveAcquisition.js';
import { bindTriggerSourceSaveDcs } from './effectSaveDcOwner.js';
import {
  describeTriggerActions,
  describeTriggerOutcome,
} from './effectTriggerDescribe.js';
import {
  admitTrigger,
  applyEntryEffect,
  applyTriggerEffectActions,
  buildTriggerSaveSpec,
  formatTriggerVariantNote,
  isTriggerVariantAvailable,
  removeEffectsById,
  rollTriggerDamage,
  rollTriggerSave,
  runHeldTurnTriggers,
  selfTriggerKey,
  settlePresenceTrigger,
  settleTriggerOutcome,
  takeTriggerAdmission,
  toTriggerSaveOutcome,
  withTriggerVariant,
} from './effectTriggerRunner.js';
import {
  listEffectListTriggers,
  turnTriggerEventOf,
} from './effectTriggers.js';
import {
  SELF_EFFECT_ACTIONS,
  triggerAsksPermission,
  triggerChanceHolds,
  triggerHasVariants,
  withoutTriggerChance,
} from './effectTriggerTypes.js';
import { bindOwnEffectFormulas } from './ownEffectFormulas.js';
import { withSaveCover } from './sceneCover.js';
import {
  formatTargetChoiceRequestTitle,
  readChoiceAnswer,
  resolveChoiceCount,
  resolveChooserId,
  TARGET_CHOICE_REQUEST_KIND,
  toChoiceCandidatePayload,
} from './triggerChoice.js';
import {
  EFFECT_PROMPT_CONFIRM,
  EFFECT_PROMPT_CONFIRM_OPTIONS,
  EFFECT_PROMPT_REQUEST_KIND,
  formatEffectPromptTitle,
  MAX_PROMPT_OPTIONS,
  readPromptReply,
  toEffectPromptReply,
  TRIGGER_ASK_CHAT_NOTES,
} from './triggerPrompt.js';
import {
  appendEffectsSummaryNotes,
  buildApplySaveSpec,
  formatEffectsSummary,
  landDamageOutcome,
} from './turnEffects.js';

/** Исход отложенного срабатывания после ответа игрока */
export interface DeferredEffectOutcome {
  /** Сущность изменена — ядро сохранит и разошлёт её */
  changed: boolean;
  /** Урон срабатывания — для сводки в чате */
  damageOutcomes: TurnDamageOutcome[];
  /** Лечение срабатывания — для сводки в чате */
  healingOutcomes: TurnHealingOutcome[];
  /** Спасброски — для сводки в чате */
  saveOutcomes: TurnSaveOutcome[];
  /** Готовые строки сводки: отмена срабатывания, автоматический бросок */
  notes: string[];
  /** Новые ожидания ответа, появившиеся от применения («0 хитов» у остальных) */
  deferred?: EngineDeferredTrigger[];
}

/** Применение исхода к живой сущности */
export type DeferredEffectApply = (
  entity: DnDSceneEntity,
) => DeferredEffectOutcome;

/** Срабатывание эффекта, ждущее ответа игрока */
export interface EngineDeferredTrigger {
  /** Чью сущность менять по ответу */
  entityId: string;
  /** Провал отнимет скорость — фишку надо остановить до ответа */
  blocksMovement: boolean;
  /** Ответ пришёл: применение либо `null`, если применять нечего */
  resolution: Promise<DeferredEffectApply | null>;
}

/**
 * Строки сводки о спасброске эффекта: «Ядовитое облако: <заметка>».
 *
 * @param spec - спасбросок эффекта
 * @param note - заметка; без неё строк нет
 * @returns строки сводки
 */
export function formatEffectNotes(
  spec: EffectSaveSpec,
  note: string | null,
): string[] {
  return note ? [`${spec.effectName}: ${note}`] : [];
}

/**
 * Исход, который ничего не изменил, — с заметками или без.
 *
 * @param notes - строки сводки
 * @returns исход без изменений
 */
export function unchangedOutcome(notes: string[]): DeferredEffectOutcome {
  return {
    changed: false,
    damageOutcomes: [],
    healingOutcomes: [],
    saveOutcomes: [],
    notes,
  };
}

/** Часть итога, которая уходит в сводку чата: её дописывают к исходу ответа */
export type OutcomeSummaryPart = Pick<
  DeferredEffectOutcome,
  'changed' | 'damageOutcomes' | 'healingOutcomes' | 'saveOutcomes' | 'notes'
>;

/**
 * Дописывает к исходу ответа игрока то, что сделал прогон после него
 * (продолжение событий урона, удержанные пороги хода): сводка в чате одна на
 * весь ответ, иначе урон порога потерялся бы для неё.
 *
 * @param outcome - исход самого ответа
 * @param extra - итог прогона после ответа
 * @returns общий исход; остальные поля — из исхода ответа
 */
export function appendOutcomeSummary(
  outcome: DeferredEffectOutcome,
  extra: OutcomeSummaryPart,
): DeferredEffectOutcome {
  return {
    ...outcome,
    changed: outcome.changed || extra.changed,
    damageOutcomes: [...outcome.damageOutcomes, ...extra.damageOutcomes],
    healingOutcomes: [...outcome.healingOutcomes, ...extra.healingOutcomes],
    saveOutcomes: [...outcome.saveOutcomes, ...extra.saveOutcomes],
    notes: [...outcome.notes, ...extra.notes],
  };
}

/**
 * Исход одного срабатывания после ответа игрока.
 *
 * @param result - что сделало срабатывание
 * @param notes - строки сводки
 * @returns исход для ядра
 */
export function toDeferredEffectOutcome(
  result: EntryEffectResult,
  notes: string[],
): DeferredEffectOutcome {
  return {
    changed: result.damageOutcome !== null || result.statusApplied,
    damageOutcomes: result.damageOutcome ? [result.damageOutcome] : [],
    healingOutcomes: result.healingOutcome ? [result.healingOutcome] : [],
    saveOutcomes: result.saveOutcome ? [result.saveOutcome] : [],
    notes,
  };
}

/**
 * Отказ запроса броска. Ядро обещает не отклонять промис; если это всё же
 * случилось, применять нечего — срабатывание просто не состоится.
 *
 * @returns применения нет
 */
export function ignoreRejectedRollRequest(): null {
  return null;
}

/**
 * Копия срабатывания с источником на момент срабатывания: зона и эффект
 * принадлежат ядру и могут измениться, пока игрок думает, а применить нужно
 * то, что сработало.
 *
 * @param source - срабатывание с источником
 * @returns копия
 */
export function snapshotTriggerSource(
  source: EffectTriggerSource,
): EffectTriggerSource {
  return {
    ...source,
    effect: structuredClone(source.effect),
    trigger: structuredClone(source.trigger),
  };
}

/**
 * Проваленный спасбросок — для сухого прогона «что будет при провале».
 *
 * @param spec - спасбросок эффекта
 * @returns исход провала
 */
function buildFailedSave(spec: EffectSaveSpec): TurnSaveOutcome {
  return {
    effectName: spec.effectName,
    ability: spec.ability,
    dc: spec.dc,
    roll: 1,
    total: 1,
    passed: false,
  };
}

/**
 * Применение исхода спасброска к сущности: к живой по ответу игрока или к
 * копии для прогона «что будет при провале».
 */
type PresenceSaveSettler = (
  entity: DnDSceneEntity,
  save: TurnSaveOutcome,
  options: EntryEffectOptions,
) => EntryEffectResult;

/**
 * Разовый спасбросок зоны или ауры, который бросает игрок: применение ждёт
 * ответа, а фишку останавливают сразу, если провал отнимет у неё скорость.
 *
 * Провал прогоняется на копии сущности, и скорость считается уже с ним. Так
 * учитываются и состояния («Опутан»), и флаги, и урон, опускающий хиты до нуля,
 * — без отдельного списка «что останавливает».
 *
 * @param entity - сущность, которую накрыл эффект
 * @param spec - спасбросок
 * @param requestRoll - запрос броска от ядра
 * @param requesterLabel - кто просит («Зона «Болото»»)
 * @param options - откуда пришёл эффект
 * @param settle - применение исхода
 * @returns отложенное срабатывание
 */
function requestPresenceSave(
  entity: DnDSceneEntity,
  spec: EffectSaveSpec,
  requestRoll: ServerRollRequester,
  requesterLabel: string,
  options: EntryEffectOptions,
  settle: PresenceSaveSettler,
): EngineDeferredTrigger {
  const resolution = requestRoll(
    buildEffectSaveRollRequest(entity, spec, requesterLabel),
  ).then(
    (outcome): DeferredEffectApply =>
      (liveEntity) => {
        const acquisition = settleEffectSaveOutcome(liveEntity, spec, outcome);
        const notes = formatEffectNotes(spec, acquisition.note);

        return acquisition.status === 'cancelled'
          ? unchangedOutcome(notes)
          : toDeferredEffectOutcome(
              settle(liveEntity, acquisition.save, options),
              notes,
            );
      },
    ignoreRejectedRollRequest,
  );

  // Копия каст не заканчивает: конец каста ушёл бы в ядро по-настоящему
  const probe = structuredClone(entity);

  settle(probe, buildFailedSave(spec), { ...options, endCast: undefined });

  return {
    entityId: entity.id,
    blocksMovement: resolveTotalMovementSpeed(resolveActorStats(probe)) <= 0,
    resolution,
  };
}

/**
 * Разовый эффект зоны или ауры со спасброском, который бросает игрок.
 *
 * @param entity - сущность, которую накрыл эффект
 * @param effect - эффект зоны или ауры с `applySave`
 * @param requestRoll - запрос броска от ядра
 * @param requesterLabel - кто просит («Зона «Болото»»)
 * @param options - откуда пришёл эффект
 * @returns отложенное срабатывание; `null`, если у эффекта нет спасброска
 */
export function requestEntryEffect(
  entity: DnDSceneEntity,
  effect: ActiveEffect,
  requestRoll: ServerRollRequester,
  requesterLabel: string,
  options: EntryEffectOptions = {},
): EngineDeferredTrigger | null {
  if (!effect.applySave) {
    return null;
  }

  // Зона принадлежит ядру и может измениться, пока игрок думает
  const snapshot = structuredClone(effect);

  return requestPresenceSave(
    entity,
    buildApplySaveSpec(
      snapshot,
      effect.applySave,
      entity,
      options.eventData?.saveCover,
    ),
    requestRoll,
    requesterLabel,
    options,
    (target, save, effectOptions) =>
      applyEntryEffect(target, snapshot, save, effectOptions),
  );
}

/** Срабатывание, которое ищется на живой сущности заново, когда пришёл ответ */
interface TurnTriggerRef {
  effectId: string;
  triggerId: string;
  ambient: boolean;
  instance: boolean;
  scope: string;
  /**
   * Снимок эффекта черты или ауры чужого токена: самого эффекта на сущности нет
   */
  snapshot?: ActiveEffect;
}

/** Что искать на живой сущности, когда пришёл ответ на спасбросок хода */
interface TurnTriggerAnswerTarget extends TurnTriggerRef {
  timing: EffectSaveTiming;
  stage: DeferredTurnTrigger['stage'];
  spec: EffectSaveSpec;
  /**
   * Опции наложения той же границы хода: ауры, чей ход и конец каста. Без них
   * «Закончить каст» по ответу игрока снимал бы только сам эффект.
   */
  effectOptions: EntryEffectOptions;
  /** Пороги того же события, ждавшие отметок этого ответа */
  held: TurnTriggerRef[];
  /** Опции той же границы хода: по ним прогоняются удержанные пороги */
  turnOptions: TurnEffectsOptions;
}

/**
 * Ссылка на срабатывание для поиска на живой сущности: эффект черты и ауры
 * на сущности не лежит — берётся его снимок.
 *
 * @param source - срабатывание с источником
 * @returns ссылка
 */
function toTurnTriggerRef(source: EffectTriggerSource): TurnTriggerRef {
  return {
    effectId: source.effect.id,
    triggerId: source.trigger.id,
    ambient: source.ambient,
    instance: source.instance,
    scope: source.scope,
    ...(source.instance ? {} : { snapshot: structuredClone(source.effect) }),
  };
}

/**
 * Находит срабатывание по ссылке на живой сущности. Пока игрок думал, эффект
 * могли снять, выключить или поменять — тогда срабатывания нет.
 *
 * @param entity - живая сущность
 * @param ref - ссылка на срабатывание
 * @param timing - граница хода
 * @returns срабатывание с источником либо `null`
 */
function findLiveTurnTrigger(
  entity: DnDSceneEntity,
  ref: TurnTriggerRef,
  timing: EffectSaveTiming,
): EffectTriggerSource | null {
  const found = entity.activeEffects?.find(
    (entry) => entry.id === ref.effectId,
  );

  // Живой эффект найден заново — числа владельца подставляются заново тоже;
  // снимок черты и ауры их уже несёт
  const effect =
    ref.snapshot ?? (found && bindOwnEffectFormulas([found], entity)[0]);

  const event = turnTriggerEventOf(timing);

  const trigger = effect
    ? listEffectListTriggers(effect).find(
        (entry) => entry.id === ref.triggerId && entry.event === event,
      )
    : undefined;

  if (!effect || effect.disabled || !trigger) {
    return null;
  }

  return {
    effect,
    trigger,
    ambient: ref.ambient,
    instance: ref.instance,
    scope: ref.scope,
  };
}

/**
 * Прогоняет пороги, ждавшие отметок ответа, и дописывает их исходы к исходу
 * самого ответа: «третий провал» бьёт и заканчивает каст в тот же ход.
 *
 * @param entity - живая сущность
 * @param target - что бросали: удержанные пороги и опции границы хода
 * @param outcome - исход самого ответа
 * @returns исход вместе с порогами
 */
function withHeldTurnTriggers(
  entity: DnDSceneEntity,
  target: TurnTriggerAnswerTarget,
  outcome: DeferredEffectOutcome,
): DeferredEffectOutcome {
  const sources = target.held.flatMap((ref) => {
    const source = findLiveTurnTrigger(entity, ref, target.timing);

    return source ? [source] : [];
  });

  if (sources.length === 0) {
    return outcome;
  }

  return appendOutcomeSummary(
    outcome,
    runHeldTurnTriggers(entity, sources, target.turnOptions),
  );
}

/**
 * Применяет ответ на спасбросок срабатывания хода к живой сущности: урон по
 * исходу, снятие или наложение, отмена — ничего.
 *
 * Эффект и срабатывание ищутся заново: пока игрок думал, эффект могли снять,
 * выключить или поменять — тогда спасбросок ни к чему не относится.
 *
 * @param entity - живая сущность
 * @param target - что бросали и где искать
 * @param outcome - исход запроса
 * @returns исход для сводки
 */
function applyTurnTriggerAnswer(
  entity: DnDSceneEntity,
  target: TurnTriggerAnswerTarget,
  outcome: RollRequestOutcome,
): DeferredEffectOutcome {
  const source = findLiveTurnTrigger(entity, target, target.timing);

  if (!source?.trigger.save) {
    return unchangedOutcome([]);
  }

  const { effect, trigger } = source;

  const acquisition = settleEffectSaveOutcome(entity, target.spec, outcome);

  if (acquisition.status === 'cancelled') {
    return unchangedOutcome(formatEffectNotes(target.spec, acquisition.note));
  }

  const save = toTriggerSaveOutcome(trigger, acquisition.save);

  const skippedNotes: string[] = [];

  const rolledDamage =
    target.stage === 'damage'
      ? rollTriggerDamage(
          entity,
          effect,
          trigger,
          save.passed,
          resolveActorStats(entity),
          { collectNote: (note) => skippedNotes.push(note) },
        )
      : null;

  const damage = rolledDamage && landDamageOutcome(entity, rolledDamage);

  // Снятие и наложение идут по тому же ответу — и на этапе урона, если
  // срабатывание и бьёт, и накладывает
  const { removes, applied } = applyTriggerEffectActions(
    entity,
    source,
    save.passed,
    target.effectOptions,
  );

  if (removes) {
    removeEffectsById(entity, new Set([target.effectId]));
  }

  // Отметки ответа уже лежат — пороги того же события видят новое число
  return withHeldTurnTriggers(entity, target, {
    changed: damage !== null || removes || applied,
    damageOutcomes: damage ? [damage] : [],
    healingOutcomes: [],
    saveOutcomes: [save],
    notes: [
      ...formatEffectNotes(target.spec, acquisition.note),
      ...skippedNotes,
    ],
  });
}

/**
 * Опции прогона границы хода из опций наложения: когда ядро не передало
 * своих, удержанные пороги видят хотя бы ауры, конец каста и сцену.
 *
 * @param effectOptions - опции наложения этой границы хода
 * @returns опции прогона
 */
function toTurnOptions(effectOptions: EntryEffectOptions): TurnEffectsOptions {
  return {
    ambientEffects: effectOptions.ambientEffects,
    endCast: effectOptions.endCast,
    surroundings: effectOptions.surroundings,
    moveToken: effectOptions.moveToken,
    moveArea: effectOptions.moveArea,
    cover: effectOptions.cover,
  };
}

/**
 * Спасбросок срабатывания хода, который бросает игрок: урон, снятие или
 * наложение ждут ответа.
 *
 * @param entity - субъект срабатывания
 * @param deferred - отложенное срабатывание хода
 * @param timing - граница хода
 * @param requestRoll - запрос броска от ядра
 * @param effectOptions - опции наложения этой границы хода
 * @param turnOptions - опции прогона этой границы хода: по ним ответ
 *   прогоняет удержанные пороги; без них — ауры, конец каста и сцена из
 *   опций наложения
 * @returns отложенное срабатывание; `null`, если спасброска нет
 */
export function requestTurnTriggerSave(
  entity: DnDSceneEntity,
  deferred: DeferredTurnTrigger,
  timing: EffectSaveTiming,
  requestRoll: ServerRollRequester,
  effectOptions: EntryEffectOptions = {},
  turnOptions: TurnEffectsOptions = toTurnOptions(effectOptions),
): EngineDeferredTrigger | null {
  const { effect, trigger, stage, eventData } = deferred;

  // Режим «если…» и Сл формулой — по тем же данным хода, что у броска сервера
  const spec = buildTriggerSaveSpec(effect, trigger, { entity, eventData });

  if (!spec) {
    return null;
  }

  const target: TurnTriggerAnswerTarget = {
    ...toTurnTriggerRef(deferred),
    timing,
    stage,
    spec,
    effectOptions,
    held: (deferred.heldTriggers ?? []).map(toTurnTriggerRef),
    turnOptions,
  };

  const resolution = requestRoll(
    buildEffectSaveRollRequest(
      entity,
      spec,
      formatEffectRequesterLabel(effect.name),
    ),
  ).then(
    (outcome): DeferredEffectApply =>
      (liveEntity) =>
        applyTurnTriggerAnswer(liveEntity, target, outcome),
    ignoreRejectedRollRequest,
  );

  // Спасбросок на границе хода — фишка в этот момент не идёт
  return { entityId: entity.id, blocksMovement: false, resolution };
}

/**
 * Срабатывание входа или выхода из зоны со спасброском, который бросает игрок.
 *
 * Эффект и срабатывание копируются в момент срабатывания: зона принадлежит
 * ядру и может измениться, пока игрок думает.
 *
 * @param entity - субъект срабатывания
 * @param source - срабатывание с источником
 * @param requestRoll - запрос броска от ядра
 * @param requesterLabel - кто просит («Зона «Лунный луч»»)
 * @param eventData - данные события: режим «если…» считается по ним так же,
 *   как у броска сервера
 * @param options - откуда пришли наложения
 * @returns отложенное срабатывание; `null`, если спасброска нет
 */
export function requestPresenceTriggerSave(
  entity: DnDSceneEntity,
  source: EffectTriggerSource,
  requestRoll: ServerRollRequester,
  requesterLabel: string,
  eventData: TriggerEventData,
  options: EntryEffectOptions = {},
): EngineDeferredTrigger | null {
  const spec = buildTriggerSaveSpec(source.effect, source.trigger, {
    entity,
    eventData,
  });

  if (!spec) {
    return null;
  }

  const snapshot = snapshotTriggerSource(source);

  return requestPresenceSave(
    entity,
    spec,
    requestRoll,
    requesterLabel,
    options,
    (target, save, effectOptions) =>
      settlePresenceTrigger(
        target,
        snapshot,
        toTriggerSaveOutcome(snapshot.trigger, save),
        effectOptions,
      ),
  );
}

/**
 * Строка чата о срабатывании, которое к моменту ответа уже не выполнить:
 * платить стало нечем либо лимит исчерпан.
 *
 * @param effectName - название эффекта
 * @param trigger - срабатывание
 * @returns строка для сводки
 */
function formatAdmissionGoneNote(
  effectName: string,
  trigger: Pick<EffectTrigger, 'pay'>,
): string {
  return `${effectName}: ${trigger.pay ? TRIGGER_ASK_CHAT_NOTES.payGone : TRIGGER_ASK_CHAT_NOTES.limitGone}`;
}

/** Вопросы срабатывания: обычный, о расходе реакции и о цене ресурсом */
export const TRIGGER_ASK_QUESTIONS = {
  plain: 'Пустить срабатывание в ход?',
  reaction: 'Потратить реакцию?',
  pay: 'Заплатить цену?',
  /** Цена и реакция сразу: «вспышка оружия — реакцией, 1 заряд» */
  reactionPay: 'Потратить реакцию и заплатить цену?',
  payChoice: 'Чем заплатить?',
} as const;

/** Реакция в перечне цены: вопрос «чем заплатить» её сам не называет */
const PAY_SUMMARY_REACTION = 'реакция';

/** Подпись отказа платить в вопросе с выбором платежа */
const PAY_DECLINE_LABEL = 'Не платить';

/** Приставка цены в кратком описании вопроса */
const PAY_SUMMARY_PREFIX = 'Цена: ';

/**
 * Строит вопрос «да / нет» перед срабатыванием: подпись, варианты и краткое
 * описание того, что случится по согласию.
 *
 * Цена называется по листу платящего: счётчик — как на листе, количество —
 * числом (`describePayPlan`). Реакция в цене названа всегда — и рядом с ценой
 * ресурсом.
 *
 * @param source - срабатывание с источником
 * @param payer - кто платит; с разбором цены даёт подписи по его листу
 * @param plan - разбор цены платящего; `null` — цены нет
 * @returns нагрузка вопроса
 */
function buildTriggerAskPayload(
  source: EffectTriggerSource,
  payer: DnDSceneEntity,
  plan: PayPlan | null,
): EffectPromptRequestPayload {
  const actions = describeTriggerActions(source.trigger);
  const { pay, cost } = source.trigger;
  const spendsReaction = cost === 'reaction';

  const priceText = pay
    ? [
        spendsReaction ? PAY_SUMMARY_REACTION : '',
        plan ? describePayPlan(payer, plan) : describeEffectPay(pay),
      ]
        .filter((part) => part.length > 0)
        .join(EFFECT_PRICE_LABELS.payJoiner)
    : '';

  const summary = [
    priceText ? `${PAY_SUMMARY_PREFIX}${priceText}` : '',
    actions,
  ]
    .filter((part) => part.length > 0)
    .join('. ');

  let question: string = TRIGGER_ASK_QUESTIONS.plain;

  if (pay) {
    question = spendsReaction
      ? TRIGGER_ASK_QUESTIONS.reactionPay
      : TRIGGER_ASK_QUESTIONS.pay;
  } else if (spendsReaction) {
    question = TRIGGER_ASK_QUESTIONS.reaction;
  }

  return {
    kind: EFFECT_PROMPT_REQUEST_KIND,
    question,
    options: [...EFFECT_PROMPT_CONFIRM_OPTIONS],
    sourceName: source.effect.name,
    ...(summary ? { effectSummary: summary } : {}),
  };
}

/** Чем кончился вопрос о срабатывании */
type TriggerAskAnswer =
  | {
      status: 'confirmed';
      pickIds?: ReadonlySet<string>;
      /** Выбранный вариант срабатывания «на выбор» */
      variantId?: string;
    }
  | { status: 'declined' | 'timeout' };

/**
 * Варианты вопроса «чем заплатить»: варианты платежа и отказ. Лишние сверх
 * предела вопроса отсекаются — отказ остаётся всегда.
 *
 * @param options - варианты платежа
 * @returns варианты ответа
 */
function buildPayPromptOptions(
  options: readonly PayOption[],
): EffectPromptOption[] {
  return [
    ...options
      .slice(0, MAX_PROMPT_OPTIONS - 1)
      .map((option) => ({ id: option.id, label: option.label })),
    { id: EFFECT_PROMPT_CONFIRM.no, label: PAY_DECLINE_LABEL },
  ];
}

/**
 * Статус несостоявшегося ответа.
 *
 * @param reply - ответ человека
 * @returns молчание или отказ
 */
function refusalOf(reply: EffectPromptReply): TriggerAskAnswer {
  return { status: reply.timedOut ? 'timeout' : 'declined' };
}

/**
 * Платежи цены с выбором: по вопросу на каждый платёж с несколькими
 * вариантами; платежи без выбора идут как есть. Цена без выбора — варианты по
 * умолчанию без вопросов.
 *
 * @param base - вопрос срабатывания: подпись и краткое описание
 * @param plan - разбор цены; `null` — цены нет
 * @param ask - отправка одного вопроса
 * @returns выбранные варианты либо отказ
 */
async function askPayPicks(
  base: EffectPromptRequestPayload,
  plan: PayPlan | null,
  ask: EffectPromptAsker,
): Promise<TriggerAskAnswer> {
  const choices = (plan?.prices ?? []).filter(
    (entry) => entry.options.length > 1,
  );

  if (choices.length === 0) {
    const picks = plan ? defaultPayPicks(plan) : null;

    return {
      status: 'confirmed',
      ...(picks ? { pickIds: new Set(picks.map((pick) => pick.id)) } : {}),
    };
  }

  // Платежи без выбора идут как есть — спрашивать о них нечего
  const pickIds = new Set(
    (plan?.prices ?? [])
      .filter((entry) => entry.options.length === 1)
      .flatMap((entry) => entry.options.map((option) => option.id)),
  );

  for (const entry of choices) {
    const options = buildPayPromptOptions(entry.options);

    const reply = await ask({
      ...base,
      question: TRIGGER_ASK_QUESTIONS.payChoice,
      options,
    });

    const answer = readPromptReply(reply, options);

    if (answer === null || answer === EFFECT_PROMPT_CONFIRM.no) {
      return refusalOf(reply);
    }

    pickIds.add(answer);
  }

  return { status: 'confirmed', pickIds };
}

/**
 * Спрашивает человека о срабатывании: согласие и, у цены с выбором, чем
 * платить — по вопросу на каждый платёж с несколькими вариантами. Первый же
 * вопрос служит и согласием: отдельного «да / нет» перед выбором нет.
 *
 * @param source - снимок срабатывания с источником
 * @param payer - кто платит: по его листу называется цена
 * @param plan - разбор цены; `null` — цены нет
 * @param ask - отправка одного вопроса
 * @returns чем кончился вопрос
 */
async function askAboutTrigger(
  source: EffectTriggerSource,
  payer: DnDSceneEntity,
  plan: PayPlan | null,
  ask: EffectPromptAsker,
): Promise<TriggerAskAnswer> {
  const base = buildTriggerAskPayload(source, payer, plan);

  const hasChoice = (plan?.prices ?? []).some(
    (entry) => entry.options.length > 1,
  );

  if (!hasChoice) {
    const reply = await ask(base);

    if (
      readPromptReply(reply, EFFECT_PROMPT_CONFIRM_OPTIONS)
      !== EFFECT_PROMPT_CONFIRM.yes
    ) {
      return refusalOf(reply);
    }
  }

  return askPayPicks(base, plan, ask);
}

/** Вопрос срабатывания «на выбор» */
export const TRIGGER_VARIANT_QUESTION = {
  question: 'Какой вариант применить?',
  decline: 'Не применять',
  /**
   * Приставка ключа варианта в вопросе: отказ (`no`) не спутать с вариантом,
   * чей id случайно совпал
   */
  optionPrefix: 'variant:',
} as const;

/** Длиннее подсказку варианта вопрос не несёт */
const MAX_VARIANT_HINT_LENGTH = 300;

/** Вариант, который можно предложить владельцу, и разбор его цены */
export interface TriggerVariantOffer {
  variant: EffectTriggerVariant;
  /** Срабатывание этого варианта */
  source: EffectTriggerSource;
  /** Разбор цены варианта; `null` — цены нет */
  plan: PayPlan | null;
}

/**
 * Варианты срабатывания, которые можно предложить владельцу: условие
 * варианта выполняется, Сл есть из чего посчитать, цена по карману. Пусто —
 * спрашивать не о чем, срабатывание молчит.
 *
 * @param payer - субъект: на нём эффект, он и платит
 * @param source - срабатывание с вариантами и источником
 * @param eventData - данные события: по ним условие варианта
 * @returns варианты в порядке записи
 */
export function listTriggerVariantOffers(
  payer: DnDSceneEntity,
  source: EffectTriggerSource,
  eventData: TriggerEventData = {},
): TriggerVariantOffer[] {
  return (source.trigger.variants ?? []).flatMap(
    (variant): TriggerVariantOffer[] => {
      if (!isTriggerVariantAvailable(payer, source, variant, eventData)) {
        return [];
      }

      const resolved = withTriggerVariant(source, variant);
      const { pay } = resolved.trigger;

      const plan = pay
        ? planEffectPay(payer, pay, buildTriggerPayContext(resolved))
        : null;

      return plan && plan.shortfall !== null
        ? []
        : [{ variant, source: resolved, plan }];
    },
  );
}

/**
 * Ключ варианта в вопросе «какой вариант?».
 *
 * @param variant - вариант
 * @returns ключ ответа
 */
function toVariantOptionId(variant: EffectTriggerVariant): string {
  return `${TRIGGER_VARIANT_QUESTION.optionPrefix}${variant.id}`;
}

/**
 * Вариант ответа «какой вариант?»: подпись варианта и подсказка — что
 * случится и чего стоит.
 *
 * @param offer - вариант с разбором цены
 * @param payer - кто платит: цена называется по его листу
 * @returns вариант ответа
 */
function toVariantPromptOption(
  offer: TriggerVariantOffer,
  payer: DnDSceneEntity,
): EffectPromptOption {
  const hint = [
    offer.plan
      ? `${PAY_SUMMARY_PREFIX}${describePayPlan(payer, offer.plan)}`
      : '',
    describeTriggerOutcome({ ...offer.source.trigger, pay: undefined }),
  ]
    .filter((part) => part.length > 0)
    .join('. ')
    .slice(0, MAX_VARIANT_HINT_LENGTH);

  return {
    id: toVariantOptionId(offer.variant),
    label: offer.variant.label,
    ...(hint ? { hint } : {}),
  };
}

/**
 * Спрашивает человека, какой вариант срабатывания выполнить: ОДИН вопрос со
 * списком вариантов и отказом. Ответ служит и согласием; у цены выбранного
 * варианта с выбором следом идёт «чем заплатить». Отказ, молчание и закрытое
 * окно — срабатывание не состоялось.
 *
 * @param source - снимок срабатывания с вариантами
 * @param payer - кто платит
 * @param offers - варианты, которые можно предложить (не пусто)
 * @param ask - отправка одного вопроса
 * @returns чем кончился вопрос
 */
async function askTriggerVariant(
  source: EffectTriggerSource,
  payer: DnDSceneEntity,
  offers: readonly TriggerVariantOffer[],
  ask: EffectPromptAsker,
): Promise<TriggerAskAnswer> {
  const options: EffectPromptOption[] = [
    ...offers
      .slice(0, MAX_PROMPT_OPTIONS - 1)
      .map((offer) => toVariantPromptOption(offer, payer)),
    { id: EFFECT_PROMPT_CONFIRM.no, label: TRIGGER_VARIANT_QUESTION.decline },
  ];

  const reply = await ask({
    kind: EFFECT_PROMPT_REQUEST_KIND,
    question: TRIGGER_VARIANT_QUESTION.question,
    options,
    sourceName: source.effect.name,
  });

  const answer = readPromptReply(reply, options);

  const chosen = offers.find(
    (offer) => toVariantOptionId(offer.variant) === answer,
  );

  if (!chosen) {
    return refusalOf(reply);
  }

  const paid = await askPayPicks(
    buildTriggerAskPayload(chosen.source, payer, chosen.plan),
    chosen.plan,
    ask,
  );

  return paid.status === 'confirmed'
    ? { ...paid, variantId: chosen.variant.id }
    : paid;
}

/**
 * Спрашивает о срабатывании тем вопросом, какой ему положен: «какой
 * вариант?» у срабатывания с вариантами, иначе согласие и выбор платежа.
 *
 * @param source - снимок срабатывания
 * @param payer - кто платит
 * @param plan - разбор цены самого срабатывания; `null` — цены нет
 * @param offers - варианты срабатывания «на выбор»; `null` — вариантов нет
 * @param ask - отправка одного вопроса
 * @returns чем кончился вопрос
 */
function askTrigger(
  source: EffectTriggerSource,
  payer: DnDSceneEntity,
  plan: PayPlan | null,
  offers: readonly TriggerVariantOffer[] | null,
  ask: EffectPromptAsker,
): Promise<TriggerAskAnswer> {
  return offers
    ? askTriggerVariant(source, payer, offers, ask)
    : askAboutTrigger(source, payer, plan, ask);
}

/**
 * Бросок на шанс срабатывания, о котором спросят владельца.
 *
 * @param source - срабатывание с источником
 * @returns `true`, если срабатывание состоится
 */
export type TriggerChanceRoller = (
  source: EffectTriggerSource,
) => Promise<boolean>;

/**
 * Бросок на шанс самим движком — там, где вызывающий кости не бросает.
 *
 * @param source - срабатывание с источником
 * @returns `true`, если срабатывание состоится
 */
const rollChanceInEngine: TriggerChanceRoller = (source) =>
  Promise.resolve(triggerChanceHolds(source.trigger));

/**
 * Спрашивает владельца о срабатываниях, которые выполняются на самой сущности
 * без сервера («после отдыха»): согласие и, у цены с выбором, чем платить.
 * Порядок тот же, что у срабатываний сервера: условие и лимит → разбор цены →
 * при нехватке вопроса нет → вопрос. Списание и действия идут следом, уже по
 * ответам (`settleSelfTriggerSources`).
 *
 * Шанс срабатывания бросают один раз — здесь, до вопроса: неудача ложится в
 * ответы (`missed`), и применение кость не перебрасывает.
 *
 * Срабатывание без вопроса сюда не попадает. Срабатывание, чья цена не по
 * карману, тоже: спрашивать не о чем, а строку об отмене оно напишет само.
 *
 * @param entity - сущность в том состоянии, в котором срабатывания выполнятся
 * @param sources - срабатывания с источниками
 * @param ask - кто задаёт вопрос человеку
 * @param rollChance - бросок на шанс срабатывания; нет — бросает движок
 * @returns ответы: по ключу срабатывания — выбранные варианты цены
 */
export async function askSelfTriggers(
  entity: DnDSceneEntity,
  sources: readonly EffectTriggerSource[],
  ask: EffectPromptAsker,
  rollChance: TriggerChanceRoller = rollChanceInEngine,
): Promise<SelfTriggerAnswers> {
  const answers = new Map<string, SelfTriggerAnswer>();

  for (const source of sources) {
    const settled = {
      ...source,
      trigger: withoutTriggerChance(source.trigger),
    };

    if (
      !triggerAsksPermission(source.trigger)
      || !admitTrigger(entity, settled, {}, undefined, true)
    ) {
      continue;
    }

    if (
      source.trigger.chancePercent !== undefined
      && !(await rollChance(source))
    ) {
      answers.set(selfTriggerKey(source), { pickIds: new Set(), missed: true });

      continue;
    }

    const { pay } = source.trigger;

    const plan = pay
      ? planEffectPay(entity, pay, buildTriggerPayContext(source))
      : null;

    const offers = triggerHasVariants(source.trigger)
      ? listTriggerVariantOffers(entity, source)
      : null;

    // Платить нечем или предложить нечего — и спрашивать не о чем
    if ((plan && plan.shortfall !== null) || offers?.length === 0) {
      continue;
    }

    const answer = await askTrigger(source, entity, plan, offers, ask);

    if (answer.status === 'confirmed') {
      answers.set(selfTriggerKey(source), {
        pickIds: answer.pickIds ?? new Set(),
        ...(answer.variantId ? { variantId: answer.variantId } : {}),
      });
    }
  }

  return answers;
}

/** Чем дополняется вопрос срабатывания */
export interface TriggerAskOptions {
  /** Опции наложения */
  effectOptions?: EntryEffectOptions;
  /**
   * Чем спросить «кого задеть» после согласия. Подготовку срабатывания (оплату)
   * вопрос о цели выполняет сам — уже по ответу на него.
   */
  buildChoiceRequest?: (
    prepare: TriggerSourcePreparer,
  ) => EngineDeferredTrigger | null;
  /**
   * Получатели действий, известные заранее: другая сторона события, все в
   * радиусе. Нет — действия достаются самому субъекту.
   */
  recipients?: readonly DnDSceneEntity[];
  /** Идёт ли у субъекта бой: лимит хода и раунда считается только в бою */
  inCombat?: boolean;
  /**
   * Данные события: по ним условие варианта срабатывания «на выбор». Нет —
   * данные события из опций наложения
   */
  eventData?: TriggerEventData;
  /** Что сделать после ответа, каким бы он ни был («0 хитов» у остальных) */
  finish?: (
    liveSubject: DnDSceneEntity,
    outcome: DeferredEffectOutcome,
  ) => DeferredEffectOutcome;
}

/**
 * Выполняет срабатывание, на которое согласились: спасбросок бросает сервер,
 * дальше — обычные урон, лечение и наложения.
 *
 * @param entity - живая сущность
 * @param source - снимок срабатывания с источником
 * @param options - опции наложения
 * @returns исход для сводки
 */
function applyAskedTrigger(
  entity: DnDSceneEntity,
  source: EffectTriggerSource,
  options: EntryEffectOptions,
): DeferredEffectOutcome {
  const notes: string[] = [];

  const result = settlePresenceTrigger(
    entity,
    source,
    rollTriggerSave(
      entity,
      source,
      options.ambientEffects ?? [],
      options.eventData,
    ),
    { ...options, collectNote: (note) => notes.push(note) },
  );

  return toDeferredEffectOutcome(result, notes);
}

/**
 * Укрытие от источника ауры для срабатывания с вопросом: остальные данные
 * события согласие не читает.
 *
 * @param eventData - данные события вопроса
 * @returns данные только с укрытием либо `undefined`
 */
function pickSaveCoverData(
  eventData: TriggerEventData | undefined,
): TriggerEventData | undefined {
  return eventData?.saveCover ? { saveCover: eventData.saveCover } : undefined;
}

/**
 * Срабатывание, которое спрашивает разрешения: пока человек не согласился,
 * ничего не происходит.
 *
 * Спрашивают у владельца носителя или наложившего (поле `asker`). Отказ,
 * молчание и «спрашивать некого» — одно и то же: срабатывание отменяется с
 * заметкой в чат, как у выбора цели.
 *
 * У срабатывания с ценой ресурсом вопрос несёт цену, а если платить можно
 * по-разному (круг ячейки, число костей хитов) — варианты платежа. Цена
 * списывается с живого субъекта уже по ответу, перед действиями; не хватает
 * ресурса — вопроса нет вовсе, срабатывание молчит.
 *
 * Согласие пускает срабатывание дальше по его обычному пути: у срабатывания с
 * получателем «по выбору» следом идёт вопрос «кого задеть»
 * (`buildChoiceRequest`), у остальных — урон и наложения сразу.
 *
 * @param subject - субъект: на нём эффект
 * @param source - срабатывание с источником
 * @param requestRoll - запрос от ядра
 * @param requesterLabel - кто просит («Эффект «Опутывание»»)
 * @param options - опции наложения, вопрос о цели, получатели и продолжение
 * @returns отложенное срабатывание; `null`, если цена не по карману
 */
export function requestTriggerAsk(
  subject: DnDSceneEntity,
  source: EffectTriggerSource,
  requestRoll: ServerRollRequester,
  requesterLabel: string,
  options: TriggerAskOptions = {},
): EngineDeferredTrigger | null {
  const {
    effectOptions = {},
    buildChoiceRequest,
    recipients,
    inCombat,
    finish,
  } = options;

  const snapshot = snapshotTriggerSource(source);
  const { pay } = snapshot.trigger;

  const plan = pay
    ? planEffectPay(subject, pay, buildTriggerPayContext(snapshot))
    : null;

  // Варианты, у которых не выполняется своё условие или не хватает ресурса на
  // цену, в вопрос не попадают
  const offers = triggerHasVariants(snapshot.trigger)
    ? listTriggerVariantOffers(
        subject,
        snapshot,
        options.eventData ?? effectOptions.eventData,
      )
    : null;

  // Платить нечем или предложить нечего — и спрашивать не о чем
  if ((plan && plan.shortfall !== null) || offers?.length === 0) {
    return null;
  }

  const askerId = resolveChooserId(
    subject,
    snapshot.effect,
    snapshot.trigger.asker,
  );

  /**
   * Исход с продолжением серии.
   *
   * @param liveSubject - живой субъект
   * @param outcome - исход срабатывания
   * @returns общий исход
   */
  const finished = (
    liveSubject: DnDSceneEntity,
    outcome: DeferredEffectOutcome,
  ): DeferredEffectOutcome => (finish ? finish(liveSubject, outcome) : outcome);

  const resolution = askTrigger(snapshot, subject, plan, offers, (payload) =>
    requestRoll({
      entityId: askerId,
      requesterLabel,
      title: formatEffectPromptTitle(snapshot.effect.name),
      payload,
    }).then((outcome) => toEffectPromptReply(outcome, payload.options)),
  ).then(
    (answer): DeferredEffectApply | Promise<DeferredEffectApply | null> => {
      if (answer.status !== 'confirmed') {
        const note = TRIGGER_ASK_CHAT_NOTES[answer.status];

        return (liveSubject) =>
          finished(
            liveSubject,
            unchangedOutcome([`${snapshot.effect.name}: ${note}`]),
          );
      }

      const chosen = offers?.find(
        (offer) => offer.variant.id === answer.variantId,
      )?.variant;

      /**
       * Оплата по выбранным вариантам — на живом субъекте.
       *
       * @param liveSubject - живой субъект
       * @param prepared - срабатывание, как его знает путь действий
       * @returns срабатывание с числами либо `null`
       */
      const prepare: TriggerSourcePreparer = (liveSubject, prepared) => {
        // Лимит и заряд вопрос только проверил — тратит их согласие. Пока
        // человек отвечал, их могло потратить другое срабатывание. Лимит у
        // срабатывания с вариантами один на все варианты
        if (!takeTriggerAdmission(liveSubject, prepared, inCombat)) {
          return null;
        }

        // Выбранный вариант становится обычным срабатыванием: спасбросок,
        // действия и цена — его
        const paid = payTriggerPrice(
          liveSubject,
          chosen ? withTriggerVariant(prepared, chosen) : prepared,
          answer.pickIds,
        );

        return paid && chosen
          ? {
              ...paid,
              notes: [
                formatTriggerVariantNote(snapshot.effect.name, chosen),
                ...paid.notes,
              ],
            }
          : paid;
      };

      const choiceRequest = buildChoiceRequest?.(prepare);

      if (choiceRequest) {
        return choiceRequest.resolution;
      }

      return (liveSubject) => {
        const prepared = prepare(liveSubject, snapshot);

        if (!prepared) {
          return finished(
            liveSubject,
            unchangedOutcome([
              formatAdmissionGoneNote(snapshot.effect.name, snapshot.trigger),
            ]),
          );
        }

        const outcome = recipients
          ? settleTriggerRecipients(
              liveSubject,
              prepared.source,
              recipients,
              effectOptions,
            )
          : applyAskedTrigger(liveSubject, prepared.source, {
              ...effectOptions,
              eventData:
                effectOptions.eventData ?? pickSaveCoverData(options.eventData),
            });

        return finished(liveSubject, {
          ...outcome,
          // Списанные цену, лимит и заряд надо сохранить, даже если действия
          // ничего не дали
          changed: true,
          notes: [...prepared.notes, ...outcome.notes],
        });
      };
    },
    ignoreRejectedRollRequest,
  );

  // Вопрос не про движение фишки: ход не ждёт ответа
  return { entityId: subject.id, blocksMovement: false, resolution };
}

/** Заметки в сводку чата о том, чем кончился выбор цели */
export const TARGET_CHOICE_CHAT_NOTES = {
  declined: 'цель не выбрана — срабатывание отменено',
  optionalDeclined: 'от выбора отказались',
  timeout: 'нет ответа на выбор цели — срабатывание отменено',
  noCandidates: 'выбирать не из кого',
} as const;

/**
 * Срабатывание только с теми действиями, что достаются выбранным, — или
 * только с теми, что остаются субъекту.
 *
 * @param source - срабатывание с источником
 * @param subjectOnly - оставить действия субъекта, а не выбранных
 * @returns срабатывание с урезанным списком действий
 */
function narrowChoiceSource(
  source: EffectTriggerSource,
  subjectOnly: boolean,
): EffectTriggerSource {
  return {
    ...source,
    trigger: {
      ...source.trigger,
      actions: source.trigger.actions.filter(
        (action) => SELF_EFFECT_ACTIONS.has(action.type) === subjectOnly,
      ),
    },
  };
}

/** Что известно о выборе к моменту ответа */
interface ChoiceAnswerTarget {
  /** Срабатывание на момент запроса: пока выбирали, эффект мог измениться */
  source: EffectTriggerSource;
  /** Кандидаты, которых отправляли в запросе */
  candidates: DnDSceneEntity[];
  choice: EffectTriggerChoice;
  effectOptions: EntryEffectOptions;
  /** Подготовка срабатывания на живом субъекте: оплата цены */
  prepare?: TriggerSourcePreparer;
}

/**
 * Применяет действия срабатывания к одному получателю.
 *
 * Спасбросок получателя бросается на сервере: спрашивать бросок вдогонку к
 * уже заданному вопросу значило бы два окна подряд на одно срабатывание.
 *
 * @param subject - субъект срабатывания (на нём эффект)
 * @param recipient - получатель
 * @param recipientSource - срабатывание с действиями получателя
 * @param effectOptions - опции наложения
 * @returns исход для сводки
 */
function settleTriggerRecipient(
  subject: DnDSceneEntity,
  recipient: DnDSceneEntity,
  recipientSource: EffectTriggerSource,
  effectOptions: EntryEffectOptions,
): DeferredEffectOutcome {
  // Сл формулой — по субъекту, на котором эффект, а не по получателю
  const source = bindTriggerSourceSaveDcs(recipientSource, subject);

  if (source.trigger.actions.length === 0) {
    return unchangedOutcome([]);
  }

  const notes: string[] = [];

  return toDeferredEffectOutcome(
    settleTriggerOutcome(
      subject,
      recipient,
      source,
      // Данные события — те же, что у броска без вопроса: Сл от урона события,
      // укрытие получателя от субъекта
      rollTriggerSave(
        recipient,
        source,
        [],
        withSaveCover(
          effectOptions.eventData ?? {},
          effectOptions.cover,
          recipient.id === subject.id
            ? undefined
            : { kind: 'entity', entityId: subject.id },
        ),
      ),
      { ...effectOptions, collectNote: (note) => notes.push(note) },
    ),
    notes,
  );
}

/**
 * Раздаёт действия срабатывания получателям, известным по ответу человека:
 * действия достаются получателям, «Снять эффект» и «Закончить каст» — эффекту
 * субъекта, как и всегда.
 *
 * Получатели, кроме самого субъекта, — чужие записи: их правки уходят ядру
 * вложенными отложенными срабатываниями, каждое со своей живой сущностью.
 *
 * @param subject - живой субъект (меняется)
 * @param source - срабатывание с источником
 * @param recipients - получатели
 * @param effectOptions - опции наложения
 * @returns исход для сводки
 */
export function settleTriggerRecipients(
  subject: DnDSceneEntity,
  source: EffectTriggerSource,
  recipients: readonly DnDSceneEntity[],
  effectOptions: EntryEffectOptions,
): DeferredEffectOutcome {
  const subjectSource = narrowChoiceSource(source, true);
  const recipientSource = narrowChoiceSource(source, false);

  const removal =
    subjectSource.trigger.actions.length > 0
      ? applyTriggerEffectActions(subject, subjectSource, false, effectOptions)
      : { removes: false, applied: false };

  if (removal.removes) {
    removeEffectsById(subject, new Set([source.effect.id]));
  }

  // Сам субъект среди получателей — живая сущность, а не её снимок из запроса
  const own = recipients
    .filter((recipient) => recipient.id === subject.id)
    .map(() =>
      settleTriggerRecipient(subject, subject, recipientSource, effectOptions),
    );

  // Чужие записи ядро берёт на себя: вложенному срабатыванию ждать уже нечего,
  // ответ известен. Эффект субъекта живая запись получателя не снимет
  const foreignSource = { ...recipientSource, instance: false };

  // Ауры, накрывающие субъекта, — его защиты, а не получателя: без вопроса
  // они другой стороне тоже не достаются
  const foreignOptions: EntryEffectOptions = {
    ...effectOptions,
    ambientEffects: [],
  };

  const deferred = recipients
    .filter((recipient) => recipient.id !== subject.id)
    .map((recipient) => ({
      entityId: recipient.id,
      blocksMovement: false,
      resolution: Promise.resolve<DeferredEffectApply>((liveRecipient) =>
        settleTriggerRecipient(
          liveRecipient,
          liveRecipient,
          foreignSource,
          foreignOptions,
        ),
      ),
    }));

  return {
    changed:
      removal.removes
      || removal.applied
      || own.some((outcomePart) => outcomePart.changed),
    damageOutcomes: own.flatMap((outcomePart) => outcomePart.damageOutcomes),
    healingOutcomes: own.flatMap((outcomePart) => outcomePart.healingOutcomes),
    saveOutcomes: own.flatMap((outcomePart) => outcomePart.saveOutcomes),
    notes: own.flatMap((outcomePart) => outcomePart.notes),
    ...(deferred.length > 0 ? { deferred } : {}),
  };
}

/**
 * Применяет ответ на выбор цели: действия достаются выбранным
 * ({@link settleTriggerRecipients}).
 *
 * @param subject - живой субъект
 * @param target - что выбирали
 * @param outcome - исход запроса
 * @returns исход для сводки
 */
function applyChoiceAnswer(
  subject: DnDSceneEntity,
  target: ChoiceAnswerTarget,
  outcome: RollRequestOutcome,
): DeferredEffectOutcome {
  const chosen = readChoiceAnswer(outcome, target.candidates, target.choice);
  const effectName = target.source.effect.name;

  if (!chosen || chosen.length === 0) {
    return unchangedOutcome([
      `${effectName}: ${resolveChoiceNote(outcome, target.choice)}`,
    ]);
  }

  // Цена списывается здесь: выбор сделан, срабатывание состоится
  const prepared = target.prepare
    ? target.prepare(subject, target.source)
    : { source: target.source, notes: [] };

  if (!prepared) {
    return unchangedOutcome([
      formatAdmissionGoneNote(effectName, target.source.trigger),
    ]);
  }

  const settled = settleTriggerRecipients(
    subject,
    prepared.source,
    chosen,
    target.effectOptions,
  );

  return {
    ...settled,
    changed: settled.changed || target.prepare !== undefined,
    notes: [...prepared.notes, ...settled.notes],
  };
}

/**
 * Заметка в чат о том, почему выбор не состоялся.
 *
 * @param outcome - исход запроса
 * @param choice - блок «по выбору»
 * @returns строка заметки
 */
function resolveChoiceNote(
  outcome: RollRequestOutcome,
  choice: EffectTriggerChoice,
): string {
  if (outcome.status === 'timeout') {
    return TARGET_CHOICE_CHAT_NOTES.timeout;
  }

  return choice.optional
    ? TARGET_CHOICE_CHAT_NOTES.optionalDeclined
    : TARGET_CHOICE_CHAT_NOTES.declined;
}

/**
 * Срабатывание с получателем «по выбору»: у человека спрашивают, кого задеть,
 * и действия ждут ответа.
 *
 * Спрашивают у владельца выбирающего — носителя эффекта или того, кто эффект
 * наложил (`resolveChooserId`). Ответ проверяется по списку кандидатов:
 * выбрать того, кого в запросе не было, нельзя.
 *
 * @param subject - субъект: на нём эффект
 * @param source - срабатывание с источником
 * @param candidates - кандидаты (`listChoiceCandidates`)
 * @param choice - блок «по выбору»
 * @param requestRoll - запрос от ядра
 * @param requesterLabel - кто просит («Эффект «Аура жизни»»)
 * @param effectOptions - опции наложения
 * @param prepare - подготовка срабатывания на живом субъекте (оплата цены)
 * @returns отложенное срабатывание; `null`, если выбирать не из кого
 */
export function requestTriggerChoice(
  subject: DnDSceneEntity,
  source: EffectTriggerSource,
  candidates: readonly DnDSceneEntity[],
  choice: EffectTriggerChoice,
  requestRoll: ServerRollRequester,
  requesterLabel: string,
  effectOptions: EntryEffectOptions = {},
  prepare?: TriggerSourcePreparer,
): EngineDeferredTrigger | null {
  if (candidates.length === 0) {
    return null;
  }

  const count = resolveChoiceCount(choice, candidates.length);

  const target: ChoiceAnswerTarget = {
    source: snapshotTriggerSource(source),
    candidates: candidates.map((candidate) => structuredClone(candidate)),
    choice,
    effectOptions,
    ...(prepare ? { prepare } : {}),
  };

  const resolution = requestRoll({
    entityId: resolveChooserId(subject, source.effect, choice.chooser),
    requesterLabel,
    title: formatTargetChoiceRequestTitle(count, source.effect.name),
    payload: {
      kind: TARGET_CHOICE_REQUEST_KIND,
      candidates: toChoiceCandidatePayload(candidates),
      count,
      ...(choice.optional ? { optional: true } : {}),
      sourceName: source.effect.name,
    },
  }).then(
    (answer): DeferredEffectApply =>
      (liveSubject) =>
        applyChoiceAnswer(liveSubject, target, answer),
    ignoreRejectedRollRequest,
  );

  // Выбор не про движение фишки: ход не ждёт ответа
  return { entityId: subject.id, blocksMovement: false, resolution };
}

/**
 * Сводка отложенного срабатывания для чата: урон, спасброски и заметки.
 *
 * @param entityName - имя сущности
 * @param whenLabel - подпись момента («область», «аура», «конец хода»)
 * @param outcome - исход срабатывания
 * @param formatSaveStatus - подпись итога спасброска
 * @returns строка для чата или `null`, если показывать нечего
 */
export function formatDeferredEffectsSummary(
  entityName: string,
  whenLabel: string,
  outcome: DeferredEffectOutcome,
  formatSaveStatus: (save: TurnSaveOutcome) => string,
): string | null {
  return appendEffectsSummaryNotes(
    formatEffectsSummary(
      entityName,
      whenLabel,
      outcome.damageOutcomes,
      outcome.saveOutcomes,
      formatSaveStatus,
      outcome.healingOutcomes,
    ),
    entityName,
    whenLabel,
    outcome.notes,
  );
}
