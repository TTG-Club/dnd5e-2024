/**
 * Боевая обработка активных эффектов D&D 5e на границах хода: тик длительностей,
 * точные turn-эффекты, периодический урон (DoT) и повторные спасброски, а также
 * разовое срабатывание эффектов области/ауры.
 *
 * Логика системо-зависима (спасброски по характеристикам, типы урона, HP-модель
 * D&D), поэтому живёт в `system/dnd/`. Ядро вызывает её через контракт
 * `VttSystem` (`runTurnEffects`/`expireTurnEffects`/`decrementEffectDurations`),
 * не импортируя этот файл напрямую — см. `docs/MULTI_SYSTEM_ARCHITECTURE.md`, Фаза 0.
 */

import type {
  DiceRollData,
  SystemSceneSurroundings,
  SystemTriggerContext,
} from '@vtt/shared';

import type {
  ActiveEffect,
  EffectDuration,
  EffectDurationType,
  EffectSaveOutcome,
  EffectSaveTiming,
  ResolvedActorStats,
} from './activeEffectTypes.js';
import type { ApplyTimeRoller } from './applyTimeFormulas.js';
import type { ConditionRef } from './conditionKeys.js';
import type { GrantedCover } from './cover.js';
import type { CreatureCategory } from './creatureTypes.js';
import type { DamageDefenseOutcome } from './damageUtils.js';
import type { RolledDiceGroup, RolledFormula } from './diceFormula.js';
import type { DnDSceneEntity } from './dndEntities.js';
import type { CarrierContext } from './effectPipeline.js';
import type { DeferredTurnTrigger } from './effectTriggerRunner.js';
import type {
  EffectTriggerSaveMode,
  EffectTriggerTurnOwner,
} from './effectTriggerTypes.js';
import type { SceneOffset, ScenePosition } from './forcedMovement.js';
import type { FormulaContext } from './formulaParser.js';
import type { SaveSourceTraits } from './saveSourceTraits.js';
import type { ForcedSaveOutcome } from './savingThrowRequest.js';
import type { SaveCoverResolver, SceneCover } from './sceneCover.js';
import type { SceneSight } from './sceneSight.js';
import type { ResolvedDamagePartInput } from './spellUtils.js';
import type { TriggerEventData } from './triggerConditions.js';
import type { AbilityType, DamagePart } from './types.js';

import {
  SECONDS_PER_DAY,
  SECONDS_PER_HOUR,
  SECONDS_PER_MINUTE,
} from '@vtt/shared';

import {
  isToggleActivatedEffect,
  isUseActivatedEffect,
} from './activeEffectTypes.js';
import { stampApplyTimeFormulas } from './applyTimeFormulas.js';
import {
  doubleDiceInFormula,
  listSavingThrowBonusKeys,
  resolveSavingThrowModifier,
  resolveSavingThrowRollMode,
  rollD20WithMode,
} from './attackUtils.js';
import { ABILITY_GENITIVE_LABELS, DND_SECONDS_PER_ROUND } from './consts.js';
import { formatCoverNote, getCoverSaveBonus } from './cover.js';
import { resolveDamageTypeLabel } from './damageConstants.js';
import { damageReachesTarget } from './damageTargetGate.js';
import { settleDamageTypeChoices } from './damageTypeChoice.js';
import { applyHpChange, applyMultiTypeDamageDefenses } from './damageUtils.js';
import { resolveDiceCountExpressions } from './diceCountExpressions.js';
import { formatDiceFormula, rollDamageFormula } from './diceFormula.js';
import { advanceEffectChangeSteps } from './effectChangeSteps.js';
import {
  buildCarrierContext,
  collectActiveEffects,
  collectBonusRollFormulas,
  combineEffectsWithAmbient,
  resolveActorStats,
} from './effectPipeline.js';
import { resolveSaveDc } from './effectSaveDcOwner.js';
import { resetTriggerUsage } from './effectTriggerUsage.js';
import {
  buildFormulaContext,
  evaluateFormula,
  formatFormulaNumber,
} from './formulaParser.js';
import { limitEntityHealing } from './healingLimits.js';
import {
  resolveEntityCurrentHp,
  resolveEntityMaxHp,
  resolveEntityTempHp,
  writeEntityHitPoints,
} from './hitPoints.js';
import { buildResolvedFormulaContext } from './resolvedFormulaContext.js';
import { pickSaveAbility } from './saveAbilityChoice.js';
import {
  resolveSaveSourceAdjustments,
  withExtraFlags,
} from './saveSourceConditions.js';
import { FORCED_SAVE_SUMMARY_LABELS } from './savingThrowRequest.js';
import { expandDamageParts } from './spellUtils.js';

/** Период лимита, который заканчивается с концом хода */
const TURN_LIMIT_PERIODS = ['turn'] as const;

/** Период лимита, который заканчивается с новым раундом */
const ROUND_LIMIT_PERIODS = ['round'] as const;

/**
 * Сколько раундов боя в единице длительности, которая отсчитывается раундами:
 * минута — 10 раундов, час — 600. Дни в бою не тикают.
 */
const ROUNDS_PER_DURATION_UNIT: Partial<Record<EffectDurationType, number>> = {
  rounds: 1,
  minutes: SECONDS_PER_MINUTE / DND_SECONDS_PER_ROUND,
  hours: SECONDS_PER_HOUR / DND_SECONDS_PER_ROUND,
};

/**
 * Сколько игровых секунд в единице временного срока — для сроков по игровым
 * часам мира. Единицы времени берутся у ядра (`@vtt/shared`, VTTG 0.9.742+).
 */
const SECONDS_PER_DURATION_UNIT: Partial<Record<EffectDurationType, number>> = {
  rounds: DND_SECONDS_PER_ROUND,
  minutes: SECONDS_PER_MINUTE,
  hours: SECONDS_PER_HOUR,
  days: SECONDS_PER_DAY,
};

/**
 * Сколько игровых секунд осталось эффекту — для момента окончания по часам.
 * Остаток в раундах (`remaining`), если он уже идёт, точнее исходного срока:
 * эффект мог отсчитываться раундами до перехода на часы.
 *
 * @param duration - длительность эффекта
 * @returns секунды либо `undefined`, если срок не временной
 */
function remainingDurationSeconds(
  duration: EffectDuration,
): number | undefined {
  const secondsPerUnit = SECONDS_PER_DURATION_UNIT[duration.type];

  if (secondsPerUnit === undefined) {
    return undefined;
  }

  if (typeof duration.remaining === 'number' && duration.type !== 'days') {
    return duration.remaining * DND_SECONDS_PER_ROUND;
  }

  return typeof duration.value === 'number'
    ? duration.value * secondsPerUnit
    : undefined;
}

/**
 * Ждёт ли эффект «до хода» границы хода в идущем бою: якорь (носитель или
 * наложивший) — участник боя. Такой эффект снимает граница хода, а не часы.
 */
export type TurnBoundaryPending = (effect: ActiveEffect) => boolean;

/** Боя нет — ни один эффект хода границы не ждёт */
const NO_TURN_BOUNDARY_PENDING: TurnBoundaryPending = () => false;

/**
 * Длительность без момента окончания по часам: срок начнётся заново.
 *
 * @param duration - длительность эффекта
 * @returns та же длительность без `expiresAt`
 */
function withoutClockEnd(duration: EffectDuration): EffectDuration {
  const { expiresAt: _expiresAt, ...rest } = duration;

  return rest;
}

/**
 * Эффект, которому часы срок не ведут: момент окончания, поставленный раньше,
 * убирается. Без него возвращается тот же объект.
 *
 * @param effect - эффект сущности
 * @returns эффект без `expiresAt`
 */
function dropEffectClockEnd(effect: ActiveEffect): ActiveEffect {
  return typeof effect.duration.expiresAt === 'number'
    ? { ...effect, duration: withoutClockEnd(effect.duration) }
    : effect;
}

/**
 * Длительность копии, которую накладывает шаблон «при применении»: её срок
 * начинается с наложения. Момент окончания и остаток раундов, оставшиеся на
 * шаблоне, копии не достаются — иначе «1 минута» кончалась бы раньше.
 *
 * @param duration - длительность шаблона
 * @returns длительность, отсчёт которой ещё не начат
 */
export function toUnstartedDuration(duration: EffectDuration): EffectDuration {
  const { remaining, ...rest } = withoutClockEnd(duration);

  // Без исходного срока остаток — единственное, что о нём известно
  return typeof rest.value === 'number' || remaining === undefined
    ? rest
    : { ...rest, remaining };
}

/**
 * Идёт ли эффект «до хода» по часам вне боя. Переключатель («Ярость») часы не
 * трогают: истёкший по часам эффект снимается, а переключатель снимать с
 * листа нельзя — его выключает граница хода. Выключенному отсчитывать нечего.
 *
 * @param effect - эффект с длительностью `turn`
 * @returns `true`, если без боя срок эффекту ставят часы
 */
function runsTurnOnClock(effect: ActiveEffect): boolean {
  return (
    expiresOnTurnBoundary(effect)
    && !isToggleActivatedEffect(effect)
    && effect.disabled !== true
  );
}

/**
 * Ждёт ли эффект «до хода» границы хода в бою — тогда часы ему срок не ведут.
 *
 * @param effect - эффект сущности
 * @param isTurnPending - ждёт ли эффект хода в идущем бою
 * @returns `true` для эффекта хода, якорь которого в бою
 */
function waitsForCombatTurn(
  effect: ActiveEffect,
  isTurnPending: TurnBoundaryPending,
): boolean {
  return effect.duration.type === 'turn' && isTurnPending(effect);
}

/**
 * Сколько игровых секунд эффекту ставят часы. Эффект «до хода» вне боя
 * своего хода не дождётся — его срок раунд, а с пропуском хода наложения
 * два: «до конца следующего хода».
 *
 * @param effect - эффект сущности
 * @returns секунды либо `undefined`, если часы эффект не ведут
 */
function resolveClockSeconds(effect: ActiveEffect): number | undefined {
  const { duration } = effect;

  if (duration.type !== 'turn') {
    return remainingDurationSeconds(duration);
  }

  if (!runsTurnOnClock(effect)) {
    return undefined;
  }

  return duration.turnSkipFirst
    ? 2 * DND_SECONDS_PER_ROUND
    : DND_SECONDS_PER_ROUND;
}

/**
 * Нужно ли отметить, что эффект ждёт границы хода в бою: часы ведут его вне
 * боя, а отметки ещё нет.
 *
 * @param effect - эффект хода, якорь которого в бою
 * @returns `true`, если отметку надо поставить
 */
function needsCombatWaitMark(effect: ActiveEffect): boolean {
  return runsTurnOnClock(effect) && effect.turnWaitedInCombat !== true;
}

/**
 * Пережил ли эффект бой, в котором ждал границы хода: бой кончился или
 * удалён (якорь больше не участник), а граница так и не пришла. По правилам
 * «до конца хода» в бою, которого больше нет, уже наступило — эффект
 * кончается. Эффект, наложенный вне боя, отметки не несёт и идёт по часам.
 *
 * @param effect - эффект сущности, якорь которого в бою не участвует
 * @returns `true`, если эффект пора снять
 */
function outlivedItsCombat(effect: ActiveEffect): boolean {
  return effect.turnWaitedInCombat === true && runsTurnOnClock(effect);
}

/**
 * Нужна ли эффекту правка по игровым часам: срок ещё не начат или уже вышел.
 * Эффекту хода, который ждёт границы в бою, — только снять момент окончания,
 * поставленный до боя. Шаблону «при применении» — тоже только снять: срок на
 * нём принадлежит копии, которую он наложит, а сам он не истекает.
 *
 * @param effect - эффект сущности
 * @param worldTime - текущее игровое время, секунды
 * @param isTurnPending - ждёт ли эффект хода в идущем бою
 * @returns `true`, если эффекту нужно поставить момент окончания или снять его
 */
function needsWorldTimeUpdate(
  effect: ActiveEffect,
  worldTime: number,
  isTurnPending: TurnBoundaryPending,
): boolean {
  const { expiresAt } = effect.duration;

  if (isUseActivatedEffect(effect)) {
    return typeof expiresAt === 'number';
  }

  if (waitsForCombatTurn(effect, isTurnPending)) {
    return typeof expiresAt === 'number' || needsCombatWaitMark(effect);
  }

  if (outlivedItsCombat(effect)) {
    return true;
  }

  if (typeof expiresAt === 'number') {
    return worldTime >= expiresAt;
  }

  return resolveClockSeconds(effect) !== undefined;
}

/**
 * Есть ли у сущности эффект, которому игровые часы что-то меняют: срок ещё не
 * начат или уже вышел. Быстрая проверка до любой работы.
 *
 * @param entity - сущность
 * @param worldTime - текущее игровое время, секунды
 * @param isTurnPending - ждёт ли эффект хода в идущем бою; по умолчанию боя нет
 * @returns `true`, если сверка что-то изменит
 */
export function hasEffectsToSettleByWorldTime(
  entity: DnDSceneEntity,
  worldTime: number,
  isTurnPending: TurnBoundaryPending = NO_TURN_BOUNDARY_PENDING,
): boolean {
  return (
    entity.activeEffects?.some((effect) =>
      needsWorldTimeUpdate(effect, worldTime, isTurnPending),
    ) ?? false
  );
}

/**
 * Ведёт сроки эффектов по игровым часам мира: эффекту с временным сроком без
 * момента окончания ставит «сейчас + срок», эффект с наступившим моментом
 * снимает. Зовётся часто (раз в секунду, пока часы идут), поэтому без работы
 * выходит сразу и ничего не создаёт.
 *
 * Эффект «до хода» вне боя получает срок по часам (раунд), иначе висел бы
 * вечно: своего хода у носителя нет. В бою его снимает точная граница хода,
 * и момент окончания, поставленный до боя, снимается. Ждавший границы в бою
 * получает отметку `turnWaitedInCombat`: бой кончился или удалён раньше
 * границы — эффект снимается, а не живёт вне боя дальше. Хука «бой
 * закончен» у ядра нет, но сверку по часам оно зовёт и при конце боя (часы
 * снова идут), и при каждой записи сущности.
 *
 * Шаблон «при применении» часы не ведут: он несёт срок копии, которую
 * наложит. Снятый по часам шаблон уносил с листа само умение («Песнь клинка»
 * пропадала через минуту после повышения уровня). Момент окончания, который
 * шаблон успел получить раньше, убирается.
 *
 * Длительность пересоздаётся, а не правится на месте — по той же причине, что
 * в {@link decrementActorEffectDurations}: копии эффектов делят объект
 * `duration` с оригиналом.
 *
 * @param entity - сущность, чьи эффекты сверяются
 * @param worldTime - текущее игровое время, секунды
 * @param isTurnPending - ждёт ли эффект хода в идущем бою; по умолчанию боя нет
 * @returns `true`, если сущность изменилась
 */
export function settleEffectsByWorldTime(
  entity: DnDSceneEntity,
  worldTime: number,
  isTurnPending: TurnBoundaryPending = NO_TURN_BOUNDARY_PENDING,
): boolean {
  const effects = entity.activeEffects;

  if (
    !effects
    || !hasEffectsToSettleByWorldTime(entity, worldTime, isTurnPending)
  ) {
    return false;
  }

  entity.activeEffects = effects.reduce<
    NonNullable<DnDSceneEntity['activeEffects']>
  >((kept, effect) => {
    const { duration } = effect;

    if (isUseActivatedEffect(effect)) {
      kept.push(dropEffectClockEnd(effect));

      return kept;
    }

    if (waitsForCombatTurn(effect, isTurnPending)) {
      const marked: ActiveEffect = needsCombatWaitMark(effect)
        ? { ...effect, turnWaitedInCombat: true }
        : effect;

      kept.push(dropEffectClockEnd(marked));

      return kept;
    }

    // Бой, в котором эффект ждал границы хода, кончился раньше неё
    if (outlivedItsCombat(effect)) {
      return kept;
    }

    if (typeof duration.expiresAt === 'number') {
      if (worldTime < duration.expiresAt) {
        kept.push(effect);
      }

      return kept;
    }

    const seconds = resolveClockSeconds(effect);

    kept.push(
      seconds === undefined
        ? effect
        : {
            ...effect,
            duration: { ...duration, expiresAt: worldTime + seconds },
          },
    );

    return kept;
  }, []);

  return true;
}

/**
 * Отсчитывается ли длительность раундами боя: у неё есть и число, и перевод в
 * раунды.
 *
 * @param duration - длительность эффекта
 * @returns раундов в единице либо `undefined`
 */
function roundsPerUnit(duration: EffectDuration): number | undefined {
  return ROUNDS_PER_DURATION_UNIT[duration.type];
}

/**
 * Уменьшает длительность (в раундах) всех эффектов на сущности (актёре или существе).
 * Минуты и часы тикают так же: их остаток хранится в раундах. Удаляет эффекты,
 * чьё время вышло. Шаблон «при применении» не тикает: срок на нём — для копии.
 * @param entity - сущность, чьи эффекты нужно обновить
 * @returns true, если сущность была модифицирована
 */
export function decrementActorEffectDurations(entity: DnDSceneEntity): boolean {
  // Новый раунд заканчивает период лимита «раз в раунд»
  const usageReset = resetTriggerUsage(entity, ROUND_LIMIT_PERIODS);

  // Тем же раундом двигаются растущие изменения «каждый раунд»
  const stepped = advanceEffectChangeSteps(entity, 'round');

  if (!entity.activeEffects || entity.activeEffects.length === 0) {
    return usageReset || stepped;
  }

  let hasChanges = stepped;

  const initialLength = entity.activeEffects.length;

  // Длительность пересоздаётся, а не правится на месте: копии эффектов
  // (аура-нагрузка, эффект зоны) делаются мелким спредом и делят один объект
  // `duration` с оригиналом — правка на месте тикала бы общий счётчик по разу
  // за каждого носителя
  entity.activeEffects = entity.activeEffects.reduce<
    NonNullable<DnDSceneEntity['activeEffects']>
  >((kept, effect) => {
    const { duration } = effect;

    if (
      isUseActivatedEffect(effect)
      || roundsPerUnit(duration) === undefined
      || typeof duration.remaining !== 'number'
    ) {
      kept.push(effect);

      return kept;
    }

    const remaining = duration.remaining - 1;

    // Срок по игровым часам снимает `settleEffectsByWorldTime`: раунд лишь
    // уменьшает остаток для показа и не снимает эффект — иначе срок шёл бы
    // дважды. Остаток, упёршийся в 1, не меняется — и сущность не пишется
    if (typeof duration.expiresAt === 'number') {
      const shownRemaining = Math.max(remaining, 1);

      if (shownRemaining === duration.remaining) {
        kept.push(effect);

        return kept;
      }

      hasChanges = true;

      kept.push({
        ...effect,
        duration: { ...duration, remaining: shownRemaining },
      });

      return kept;
    }

    hasChanges = true;

    if (remaining > 0) {
      kept.push({ ...effect, duration: { ...duration, remaining } });
    }

    return kept;
  }, []);

  return (
    usageReset || hasChanges || entity.activeEffects.length !== initialLength
  );
}

/**
 * Готовит эффект к наложению на цель: при длительности в раундах, минутах или
 * часах инициализирует `remaining` (в раундах: минута — 10) из `value`, если он
 * ещё не задан. Без этого эффект не тикает в бою —
 * `decrementActorEffectDurations` уменьшает только заданный `remaining`, и
 * «Щит веры на 10 минут» висел бы до ручного снятия.
 *
 * @param original - накладываемый эффект
 * @param roll - чем бросать кости срока и сохранённого броска; нет — генератор
 *   движка
 * @returns эффект с инициализированным `remaining` (или исходный)
 */
export function withInitializedDuration(
  original: ActiveEffect,
  roll?: ApplyTimeRoller,
): ActiveEffect {
  // Кость сохранённого броска и срока бросается здесь: это единственная точка,
  // через которую проходят все пути наложения
  const effect = stampApplyTimeFormulas(original, roll);
  const duration = effect.duration;
  const perUnit = roundsPerUnit(duration);

  if (
    perUnit !== undefined
    && typeof duration.value === 'number'
    && typeof duration.remaining !== 'number'
  ) {
    return {
      ...effect,
      duration: { ...duration, remaining: duration.value * perUnit },
    };
  }

  return effect;
}

/** Контекст наложения эффекта для инициализации точной длительности `type: 'turn'` */
export interface TurnDurationContext {
  /** id носителя — сущности, на которую ложится эффект */
  carrierId: string;
  /** id источника (кастера/атакующего), если известен */
  sourceId?: string;
  /** id участника, чей сейчас ход в активном энкаунтере (null/undefined вне боя) */
  activeTurnActorId?: string | null;
}

/**
 * Инициализирует точную длительность `type: 'turn'` в момент наложения эффекта.
 *
 * Проставляет `sourceActorId` (для якоря `source` — «до хода кастера») и флаг
 * `turnSkipFirst`: если эффект наложен ВО ВРЕМЯ хода якоря и истекает в КОНЦЕ
 * хода, то конец текущего хода — это «этот», а не «следующий» ход, поэтому
 * первую границу пропускаем (семантика D&D «до конца твоего СЛЕДУЮЩЕГО хода»).
 * Для начала хода пропуск не нужен — начало текущего хода уже прошло.
 *
 * Для не-`turn` длительностей возвращает эффект без изменений.
 *
 * @param effect - накладываемый эффект
 * @param context - контекст наложения (носитель/источник/текущий ход)
 * @returns эффект с инициализированной turn-длительностью
 */
export function stampTurnDuration(
  effect: ActiveEffect,
  context: TurnDurationContext,
): ActiveEffect {
  const duration = effect.duration;

  if (duration.type !== 'turn') {
    return effect;
  }

  const anchor = duration.turnAnchor ?? 'carrier';
  const timing = duration.turnTiming ?? 'end';

  // Якорь источника без известного кастера деградирует к носителю — ровно так
  // же, как в `expireTurnEffects`: иначе штамп и снятие эффекта считали бы
  // границу по разным сущностям, и эффект спадал бы на ход раньше
  const anchorId =
    anchor === 'source'
      ? (context.sourceId ?? context.carrierId)
      : context.carrierId;

  // «До конца ТЕКУЩЕГО хода» (`turnCurrent`): первая граница — та самая
  const skipFirst =
    timing === 'end'
    && effect.turnCurrent !== true
    && context.activeTurnActorId != null
    && anchorId === context.activeTurnActorId;

  // Новое наложение ждёт своей границы: отметка прошлого боя не переносится
  const { turnWaitedInCombat: _turnWaitedInCombat, ...fresh } = effect;

  return {
    ...fresh,
    sourceActorId:
      anchor === 'source'
        ? (context.sourceId ?? effect.sourceActorId)
        : effect.sourceActorId,
    // Срок по часам начинается заново: продлённый вне боя эффект иначе
    // кончился бы по прежнему моменту
    duration: {
      ...withoutClockEnd(duration),
      turnTiming: timing,
      turnSkipFirst: skipFirst,
    },
  };
}

/**
 * Эффект в момент наложения на носителя: наложивший запоминается всегда, точная
 * длительность хода инициализируется. По наложившему работают «ход
 * наложившего» у срабатываний, якорь длительности `source` и условие «цель
 * помечена мной» — путь наложения без него терял все три.
 *
 * @param effect - накладываемый эффект
 * @param context - носитель, наложивший и текущий ход
 * @returns эффект с наложившим и инициализированной turn-длительностью
 */
export function stampAppliedEffect(
  effect: ActiveEffect,
  context: TurnDurationContext,
): ActiveEffect {
  return stampTurnDuration(
    { ...effect, sourceActorId: context.sourceId ?? effect.sourceActorId },
    context,
  );
}

/**
 * Эффект с отсчётом срока заново — действие срабатывания «Продлить срок»
 * («Ярость» продлевается атакой). Срок хода штампуется той же функцией, что
 * при наложении: атака на своём ходу снова даёт «до конца следующего хода».
 * Раунды, минуты и часы получают остаток, равный полному сроку.
 *
 * Выключенный переключатель не трогается: продление его не включает. Эффект
 * без идущего срока (постоянный, до отдыха) возвращается как был.
 *
 * @param effect - эффект на носителе
 * @param context - носитель и текущий ход
 * @returns эффект с новым сроком либо `undefined`, если продлевать нечего
 */
export function restartEffectDuration(
  effect: ActiveEffect,
  context: TurnDurationContext,
): ActiveEffect | undefined {
  if (effect.disabled) {
    return undefined;
  }

  const { duration } = effect;

  if (duration.type === 'turn') {
    // Наложивший остаётся прежним: продление — не новое наложение
    return stampTurnDuration(effect, {
      ...context,
      sourceId: effect.sourceActorId,
    });
  }

  const perUnit = roundsPerUnit(duration);

  if (perUnit === undefined || typeof duration.value !== 'number') {
    return undefined;
  }

  return {
    ...effect,
    duration: { ...duration, remaining: duration.value * perUnit },
  };
}

/**
 * Эффект после своей границы хода: первая граница «хода наложения» только
 * снимает пропуск, следующая — снимает эффект (переключаемый — выключает).
 *
 * @param effect - turn-эффект, чья граница наступила
 * @returns эффект после границы либо пусто, если он снят
 */
function passTurnBoundary(effect: ActiveEffect): ActiveEffect[] {
  const { duration } = effect;

  if (duration.turnSkipFirst) {
    // Пропускаем первую границу (ход наложения), снимаем флаг — эффект живёт.
    return [{ ...effect, duration: { ...duration, turnSkipFirst: false } }];
  }

  // Переключаемый эффект по истечении выключается, а не уходит с листа
  if (isToggleActivatedEffect(effect)) {
    return [
      {
        ...effect,
        disabled: true,
        duration: { ...duration, turnSkipFirst: undefined },
      },
    ];
  }

  return []; // граница «следующего» хода — снимаем эффект
}

/**
 * Истекает ли эффект на границе хода. Шаблон «при применении» на листе несёт
 * срок той копии, которую наложит, — сам он не действует и истекать не
 * должен: иначе первая же граница хода носителя снимала умение с листа
 * («Защищающая вспышка» пропадала в бою, ресурс оставался).
 *
 * @param effect - эффект сущности
 * @returns `true`, если эффект снимается на границе хода (или раунда вне боя)
 */
function expiresOnTurnBoundary(effect: ActiveEffect): boolean {
  return effect.duration.type === 'turn' && !isUseActivatedEffect(effect);
}

/**
 * Наложивший, чьего хода эффект ждёт, — если этот ход вообще наступит. Без
 * `sourceActorId` (эффект наложен по пути без контекста кастера) и когда
 * наложившего нет в бою (не добавляли либо удалили после смерти) ждать нечего:
 * эффект висел бы до конца сессии.
 *
 * @param effect - turn-эффект
 * @param isInCombat - участвует ли сущность с таким id в бою
 * @returns id наложившего либо `undefined`, если якорь не он или он не в бою
 */
export function resolveReachableSourceId(
  effect: ActiveEffect,
  isInCombat: (entityId: string) => boolean,
): string | undefined {
  const sourceId = effect.sourceActorId;

  return (effect.duration.turnAnchor ?? 'carrier') === 'source'
    && sourceId !== undefined
    && isInCombat(sourceId)
    ? sourceId
    : undefined;
}

/**
 * Снимает с сущности точные turn-эффекты, чья граница хода наступила. Должна
 * вызываться на старте/в конце хода участника `turnActorId` для КАЖДОГО
 * участника энкаунтера (источник-якорь живёт на чужой сущности).
 *
 * Уважает `turnSkipFirst`: первая подходящая граница только снимает флаг, эффект
 * остаётся; следующая граница — снимает эффект.
 *
 * @param entity - сущность, чьи эффекты проверяем
 * @param turnActorId - id участника, чей ход сейчас обрабатывается
 * @param timing - граница: начало или конец хода
 * @param participantIds - состав боя; без него якорь источника не проверяется
 * @returns true, если эффекты сущности изменились
 */
export function expireTurnEffects(
  entity: DnDSceneEntity,
  turnActorId: string,
  timing: 'start' | 'end',
  participantIds?: ReadonlySet<string>,
): boolean {
  // Конец любого хода боя заканчивает период лимита «раз в ход». Не начало:
  // эффекты начала хода срабатывают раньше, чем ядро зовёт эту границу
  const usageReset =
    timing === 'end' && resetTriggerUsage(entity, TURN_LIMIT_PERIODS);

  if (!entity.activeEffects || entity.activeEffects.length === 0) {
    return usageReset;
  }

  let changed = usageReset;

  // Новые объекты вместо правки на месте: эффект мог прийти общим с копией
  entity.activeEffects = entity.activeEffects.flatMap((effect) => {
    const duration = effect.duration;

    if (
      !expiresOnTurnBoundary(effect)
      || (duration.turnTiming ?? 'end') !== timing
    ) {
      return [effect];
    }

    // Якорь источника годится, только если ход источника вообще наступит:
    // иначе он деградирует к носителю
    const anchorId =
      resolveReachableSourceId(
        effect,
        (entityId) => participantIds?.has(entityId) ?? true,
      ) ?? entity.id;

    if (anchorId !== turnActorId) {
      return [effect]; // граница не нашего якоря
    }

    changed = true;

    return passTurnBoundary(effect);
  });

  return changed;
}

/**
 * Точные turn-эффекты сущности, которой в бою нет, — на границе раунда.
 *
 * Своего хода у сущности вне инициативы нет, и эффект «до конца её следующего
 * хода» (или хода наложившего, которого в бою тоже нет) висел бы на ней вечно.
 * Раунд же идёт у всех, поэтому для неё граница хода — новый раунд: первая
 * снимает пропуск «хода наложения», следующая — сам эффект. Расхождение с
 * точным сроком — меньше раунда.
 *
 * Эффект, который ждёт хода наложившего-участника, истекает точно — на границе
 * этого хода, если ядро приносит её и сущностям вне боя. Тогда передаётся
 * `isInCombat`, и раунд такой эффект не трогает (иначе срок шёл бы дважды).
 * Без `isInCombat` (ядро разносит границы только участникам) раунд служит
 * границей всем turn-эффектам сущности.
 *
 * @param entity - сущность вне боя (мутируется)
 * @param isInCombat - участвует ли сущность с таким id в бою; без него ни один
 *   якорь не считается достижимым
 * @returns `true`, если эффекты изменились
 */
export function expireOutsiderTurnEffects(
  entity: DnDSceneEntity,
  isInCombat?: (entityId: string) => boolean,
): boolean {
  const effects = entity.activeEffects ?? [];

  const waitsForRound = (effect: ActiveEffect): boolean =>
    expiresOnTurnBoundary(effect)
    && (isInCombat === undefined
      || resolveReachableSourceId(effect, isInCombat) === undefined);

  if (!effects.some(waitsForRound)) {
    return false;
  }

  entity.activeEffects = effects.flatMap((effect) =>
    waitsForRound(effect) ? passTurnBoundary(effect) : [effect],
  );

  return true;
}

/** Исход одного повторного спасброска эффекта (начало/конец хода) */
export interface TurnSaveOutcome {
  /** Название эффекта */
  effectName: string;
  /** Характеристика спасброска */
  ability: AbilityType;
  /** Сложность */
  dc: number;
  /** Выпавшее на кости значение (1–20) */
  roll: number;
  /** Итог с модификатором */
  total: number;
  /** Успешен ли спас (эффект снят) */
  passed: boolean;
  /** Исход засчитан без броска (успех или провал); числа тогда условные */
  forced?: ForcedSaveOutcome;
  /** Укрытие, прибавка которого вошла в итог, — для подписи в сводке */
  cover?: GrantedCover;
  /**
   * Спасбросок против урона каждый ход: что даёт успех. Не задан — это
   * повторный спасбросок, снимающий эффект.
   */
  damageOnSuccess?: EffectSaveOutcome;
}

/** Исход периодического урона (DoT) одного эффекта за тик */
export interface TurnDamageOutcome {
  /** Название эффекта */
  effectName: string;
  /** Итог урона после защит цели */
  total: number;
  /** Типы урона (для подписи в чате) */
  types: string[];
  /** Выпавшие значения кубиков (для отображения) */
  values: number[];
  /** Брошенные формулы с костями — кубики в чате */
  rolls: RolledFormula[];
  /**
   * Как урон лёг на хиты цели; нет — урон ещё не нанесён. По нему считаются
   * спасброски от смерти
   */
  landed?: LandedDamage;
}

/** Как урон лёг на хиты цели */
export interface LandedDamage {
  /** Хиты прямо перед уроном */
  hpBefore: number;
  /** Урон по хитам — без того, что приняли временные */
  dealt: number;
}

/** Исход лечения каждый ход («Регенерация», временные хиты «Героизма») */
export interface TurnHealingOutcome {
  /** Название эффекта */
  effectName: string;
  /** Восстановленные хиты */
  healed: number;
  /** Выданные временные хиты */
  tempHp: number;
  /** Выпавшие значения кубиков */
  values: number[];
  /** Брошенные формулы с костями — кубики в чате */
  rolls: RolledFormula[];
  /**
   * Сколько выпало на лечение, если восстановилось меньше: хиты не выше
   * максимума
   */
  rolled?: number;
}

/** Результат обработки периодических эффектов по сущности за один тик хода */
export interface TurnEffectsResult {
  /** Были ли изменения (снят эффект и/или нанесён урон) */
  changed: boolean;
  /** Суммарный нанесённый DoT-урон */
  damageTotal: number;
  /** Исходы повторных спасбросков */
  saveOutcomes: TurnSaveOutcome[];
  /** Исходы периодического урона */
  damageOutcomes: TurnDamageOutcome[];
  /** Исходы лечения и временных хитов каждый ход */
  healingOutcomes: TurnHealingOutcome[];
  /**
   * Урон аур «пока внутри», ждущий спасброска игрока. Эффекта ауры на самой
   * сущности нет — применять его придётся по снимку.
   */
  deferredAmbientDamageSaveEffects: ActiveEffect[];
  /**
   * Эффекты, чей повторный спасбросок НЕ брошен: его спросят у игрока. Эффект
   * остаётся на сущности, пока не придёт ответ.
   */
  deferredSaveEffects: ActiveEffect[];
  /**
   * Эффекты, чей урон каждый ход ждёт спасброска игрока: урон не нанесён, его
   * нанесут по ответу.
   */
  deferredDamageSaveEffects: ActiveEffect[];
  /**
   * Все отложенные срабатывания хода по порядку: урон своих эффектов, урон аур,
   * затем снятие. Прежние списки эффектов выше — их подмножества.
   */
  deferredTriggers: DeferredTurnTrigger[];
  /** Строки сводки от действий «сообщить» и перехода на следующую ступень */
  notes: string[];
}

/**
 * Сцена и перемещения ядра: по ним считаются толчок фишки и сдвиг зоны. Без
 * `moveToken` / `moveArea` такие действия молчат — двигать фишки и зоны сама
 * система не вправе.
 */
export interface SceneMoveOptions {
  /** Сцена вокруг субъекта: направление между фишками и масштаб сетки */
  surroundings?: SystemSceneSurroundings | null;
  /** Поставить фишку в точку сцены (ядро, VTTG 0.9.532+) */
  moveToken?: SystemTriggerContext['moveToken'];
  /** Сдвинуть область сцены на смещение (ядро, VTTG 0.9.533+) */
  moveArea?: SystemTriggerContext['moveArea'];
  /** Куда нажавший кнопку «При действии» переносит зону своего каста */
  areaPoint?: ScenePosition;
  /**
   * Укрытие на той же сцене: спасброски Ловкости от чужого источника. Нет —
   * расчёт выключен или стен ядро не передало
   */
  cover?: SceneCover;
}

/** Как прогонять периодические эффекты */
export interface TurnEffectsOptions extends SceneMoveOptions {
  /**
   * Не бросать повторный спасбросок этого эффекта, а отложить (его спросят у
   * игрока). Без опции все спасброски бросает сервер.
   */
  deferRecurringSave?: (effect: ActiveEffect) => boolean;
  /**
   * Не бросать спасбросок против урона каждый ход, а отложить вместе с уроном
   * (его спросят у игрока). Без опции бросает сервер.
   */
  deferRecurringDamageSave?: (effect: ActiveEffect) => boolean;
  /**
   * Далеко ли наложивший эффект: проверка «в пределах N футов» от субъекта.
   * Сцену знает ядро; без опции расстояние неизвестно, и часть условия о нём
   * НЕ выполняется.
   */
  isSourceWithin?: (sourceId: string, feet: number) => boolean;
  /**
   * Номер идущего раунда: расписание «на раунде N» (ядро, VTTG 0.9.533+). Без
   * опции номер неизвестен, и части расписания НЕ выполняются.
   */
  combatRound?: number;
  /**
   * Видимость и свет сцены: условия «вижу / не вижу», «на свету / в темноте».
   * Без опции фактов нет, и такие части условия НЕ выполняются.
   */
  sight?: SceneSight;
  /**
   * Ауры чужих токенов, накрывающие сущность: их урон «пока внутри» тикает на
   * её ходу, а бонусы учитываются в спасбросках. Эффекты ауры на сущности не
   * лежат, поэтому их повторный спасбросок ничего не снимает.
   */
  ambientEffects?: readonly ActiveEffect[];
  /**
   * Прогон хода НАЛОЖИВШЕГО: чей ход идёт. Тогда срабатывают только
   * срабатывания «ход наложившего» эффектов, наложенных этим участником; без
   * поля — ход самой сущности.
   */
  sourceTurnActorId?: string;
  /**
   * Участвует ли наложивший в бою. Срабатывание «ход наложившего», чей
   * наложивший не в бою (или неизвестен), идёт на ходу носителя — так же
   * деградирует якорь длительности `source`. Без поля — не в бою.
   */
  isSourceInCombat?: (sourceId: string) => boolean;
  /** Закончить каст эффекта: действие «Закончить каст» */
  endCast?: (effect: ActiveEffect) => void;
}

/** Эффекты и свойства носителя для бонусных кубиков серверного спасброска. */
export interface EffectSavingThrowContext {
  effects: readonly ActiveEffect[];
  formulaContext: FormulaContext;
  self: CarrierContext;
}

/**
 * Обстоятельства спасброска: от них зависят флаги преимущества вроде
 * «Мантии сопротивления заклинаниям» или «преимущество против Испуга».
 */
export interface SavingThrowCircumstances extends SaveSourceTraits {
  /** Спасбросок навязан магией */
  againstMagic: boolean;
  /** Спасбросок навязан именно заклинанием */
  againstSpell?: boolean;
  /** Состояние, которого спасбросок позволяет избежать */
  againstCondition?: ConditionRef;
  /** Спасбросок концентрации */
  againstConcentration?: boolean;
  /** Преимущество или помеха самого спасброска */
  mode?: EffectTriggerSaveMode;
  /**
   * Тип того, кто вызвал спасбросок, — для эффектов с условием
   * `source.creatureType` («Защита от зла и добра»)
   */
  sourceCreatureType?: CreatureCategory;
  /** Укрытие бросающего от источника: прибавка к спасброску Ловкости */
  cover?: GrantedCover;
}

/**
 * Спасбросок, которого требует эффект: что бросать и против чего.
 *
 * Одна форма на все пути эффекта — спасбросок при входе в зону или ауру и
 * повторный спасбросок хода, брошенный сервером или игроком по запросу.
 */
export interface EffectSaveSpec extends SavingThrowCircumstances {
  /** Название эффекта — в подпись запроса и в сводку чата */
  effectName: string;
  /** Характеристика спасброска */
  ability: AbilityType;
  /** Сложность */
  dc: number;
  /**
   * Согласная цель вправе не бросать: окно покажет «Не сопротивляюсь».
   * Решает владелец цели — накладывающий только разрешает.
   */
  allowWilling?: true;
}

/**
 * Навязан ли эффект магией. Спасбросок от эффекта заклинания (удержание,
 * повторный спасбросок «Паутины») получает преимущество от защиты против магии,
 * а ядовитое болото зоны — нет.
 *
 * @param effect - эффект, требующий спасброска
 * @returns `true` для эффекта заклинания
 */
export function isMagicalEffect(effect: ActiveEffect): boolean {
  // Копия эффекта зоны заклинания и статус от входа в неё уже не `spell`, но
  // навязаны той же магией
  return effect.origin === 'spell' || effect.magical === true;
}

/**
 * Против чего спасбросок эффекта: магии и заклинания. Магия эффектов в системе
 * приходит только от заклинаний — самого эффекта заклинания и копий из его
 * зоны, — поэтому оба признака пока совпадают.
 *
 * @param effect - эффект, требующий спасброска
 * @returns обстоятельства спасброска
 */
export function resolveEffectMagicCircumstances(
  effect: ActiveEffect,
): Pick<SavingThrowCircumstances, 'againstMagic' | 'againstSpell'> {
  const againstMagic = isMagicalEffect(effect);

  return { againstMagic, againstSpell: againstMagic };
}

/**
 * Спасбросок при наложении эффекта зоны или ауры.
 *
 * @param effect - эффект с `applySave`
 * @param applySave - его спасбросок (передаётся отдельно, чтобы не проверять
 *   наличие второй раз)
 * @param entity - кто бросает
 * @param saveCover - его укрытие от источника эффекта; нет — эффект не внешний
 * @returns спецификация спасброска
 */
export function buildApplySaveSpec(
  effect: ActiveEffect,
  applySave: NonNullable<ActiveEffect['applySave']>,
  entity?: DnDSceneEntity,
  saveCover?: SaveCoverResolver,
): EffectSaveSpec {
  // «Сила или Ловкость»: бросающий берёт лучшую из названных
  const ability = pickSaveAbility(entity, applySave);
  const cover = entity && saveCover?.(entity, ability, isMagicalEffect(effect));

  return {
    effectName: effect.name,
    ability,
    // Эффект зоны и ауры получил числа владельца при сборе — формула уже
    // число либо ждёт того, чего здесь нет
    dc: resolveSaveDc(applySave),
    ...resolveEffectMagicCircumstances(effect),
    againstCondition: effect.conditionKey,
    ...(applySave.allowWilling ? { allowWilling: true } : {}),
    ...(effect.sourceCreatureType
      ? { sourceCreatureType: effect.sourceCreatureType }
      : {}),
    ...(cover ? { cover } : {}),
  };
}

/**
 * Собирает контекст один раз для серии спасбросков текущей сущности.
 *
 * Ауры входят без дублей одноимённых — тем же правилом, что в числах листа:
 * аура с флагами лежит на сущности ещё и условием, и её кость к спасброску
 * («+1к4») иначе бросалась бы дважды.
 *
 * @param entity - сущность, которая бросает
 * @param ambientEffects - ауры чужих токенов
 * @returns эффекты и свойства носителя для бонусных кубиков
 */
export function buildEffectSavingThrowContext(
  entity: DnDSceneEntity,
  ambientEffects: readonly ActiveEffect[] = [],
): EffectSavingThrowContext {
  return {
    effects: combineEffectsWithAmbient(
      collectActiveEffects(entity),
      ambientEffects,
    ),
    // Числа листа — итоговые: «+мод. Мудрости» к спасброску читает то, что
    // показывает лист
    formulaContext: buildResolvedFormulaContext(entity, { ambientEffects }),
    self: buildCarrierContext(entity),
  };
}

/**
 * Катает спасбросок сущности против сложности с учётом флагов её состояний.
 *
 * Автопровал (`save.autoFail.<характеристика>` от Парализованного,
 * Окаменевшего, Ошеломлённого, Находящегося без сознания) проваливает бросок
 * без кости; преимущество и помеха (`save.advantage`/`save.disadvantage`, общие
 * и по характеристике) катают две кости и берут лучшую либо худшую, взаимно
 * гасясь по правилам 5e.
 *
 * Общий для всех спасбросков движка: и периодического «спас снимает эффект», и
 * спасброска при срабатывании области или ауры — иначе один и тот же флаг
 * обрабатывался бы в двух местах по-разному.
 *
 * @param ability - характеристика спасброска
 * @param dc - сложность
 * @param stats - разрешённые статы сущности (модификаторы и флаги)
 * @param context - актуальные эффекты и свойства носителя бонусных кубиков
 * @param circumstances - навязан ли магией и против какого состояния; без них
 *   флаги «против магии» и «против состояния» не срабатывают
 * @returns выпавшее значение кости, итог с модификатором и признак успеха
 */
export function rollEffectSavingThrow(
  ability: AbilityType,
  dc: number,
  stats: ResolvedActorStats,
  context: EffectSavingThrowContext,
  circumstances?: SavingThrowCircumstances,
): { roll: number; total: number; passed: boolean } {
  const { activeFlags } = stats;

  if (activeFlags.has(`save.autoFail.${ability}`)) {
    return { roll: 1, total: 1, passed: false };
  }

  // «Защита от зла и добра»: эффекты с условием об источнике спасброска
  const sourceAdjustments = resolveSaveSourceAdjustments(
    context.effects,
    ability,
    circumstances ?? {},
    context.formulaContext,
  );

  const modifier =
    resolveSavingThrowModifier(stats, ability, circumstances)
    + sourceAdjustments.bonus;

  // Те же обстоятельства, что и у спасброска на клиенте: иначе серверный и
  // клиентский бросок одного эффекта давали бы разное преимущество
  const rollMode = resolveSavingThrowRollMode({
    flags: withExtraFlags(activeFlags, sourceAdjustments.flags),
    ability,
    againstMagic: circumstances?.againstMagic,
    againstSpell: circumstances?.againstSpell,
    againstCondition: circumstances?.againstCondition,
    againstConcentration: circumstances?.againstConcentration,
    mode: circumstances?.mode,
  });

  const roll = rollD20WithMode(rollMode);

  const bonusDiceFormulas = listSavingThrowBonusKeys(
    ability,
    circumstances,
  ).flatMap((bonusKey) =>
    collectBonusRollFormulas(
      context.effects,
      bonusKey,
      {
        hasAdvantage: rollMode === 'advantage',
        hasDisadvantage: rollMode === 'disadvantage',
        self: context.self,
        ...(circumstances?.sourceCreatureType
          ? { source: { creatureType: circumstances.sourceCreatureType } }
          : {}),
      },
      context.formulaContext,
    ),
  );

  const bonusTotal = bonusDiceFormulas.reduce(
    (totalBonus, formula) => totalBonus + rollDamageFormula(formula).total,
    0,
  );

  const total = roll + modifier + bonusTotal;

  return { roll, total, passed: total >= dc };
}

/**
 * Бросает спасбросок эффекта на сервере — за сущность, которая бросает сама
 * (авто-спасброски) или которой некому ответить.
 *
 * @param entity - сущность, которая бросает
 * @param spec - что бросать
 * @returns исход спасброска для применения и подписи в чате
 */
export function rollEffectSaveOutcome(
  entity: DnDSceneEntity,
  spec: EffectSaveSpec,
  ambientEffects: readonly ActiveEffect[] = [],
): TurnSaveOutcome {
  return rollEffectSaveWithContext(
    spec,
    resolveActorStats(entity, [...ambientEffects]),
    buildEffectSavingThrowContext(entity, ambientEffects),
  );
}

/**
 * Бросает спасбросок эффекта по уже собранным статам и контексту: серия
 * спасбросков хода пересобирает контекст между бросками сама.
 *
 * @param spec - что бросать
 * @param stats - resolved-статы бросающего
 * @param context - контекст спасброска
 * @returns исход спасброска
 */
export function rollEffectSaveWithContext(
  spec: EffectSaveSpec,
  stats: ResolvedActorStats,
  context: EffectSavingThrowContext,
): TurnSaveOutcome {
  const { roll, total, passed } = rollEffectSavingThrow(
    spec.ability,
    spec.dc,
    stats,
    context,
    spec,
  );

  // Автопровал прибавок не считает — подписывать нечего
  const isAutoFail = stats.activeFlags.has(`save.autoFail.${spec.ability}`);

  return {
    effectName: spec.effectName,
    ability: spec.ability,
    dc: spec.dc,
    roll,
    total,
    passed,
    ...(isAutoFail ? {} : pickCountedSaveCover(spec)),
  };
}

/**
 * Укрытие, которое помогло спасброску, — для исхода: у характеристики, которой
 * оно не помогает, поля нет.
 *
 * @param spec - что бросали
 * @returns поле `cover` либо пусто
 */
export function pickCountedSaveCover(
  spec: Pick<EffectSaveSpec, 'ability' | 'cover'>,
): Pick<TurnSaveOutcome, 'cover'> {
  return getCoverSaveBonus(spec.ability, spec.cover) > 0
    ? { cover: spec.cover }
    : {};
}

/**
 * Применяет чистый урон к сущности ОДНИМ изменением HP (сначала временные
 * хиты, затем текущие — правило 5e). Мутирует `entity.system.hitPoints`.
 *
 * Используется и периодическим уроном (DoT при смене хода), и разовым уроном
 * эффектов области/ауры (при входе/выходе).
 *
 * @param entity - сущность
 * @param damage - суммарный урон
 * @returns как урон лёг на хиты
 */
export function applyDamageToEntity(
  entity: DnDSceneEntity,
  damage: number,
): LandedDamage {
  // Через общие резолверы: у существа без явных `current`/`max` запас хитов
  // берётся из `average` статблока, иначе периодический урон уходил бы в 0.
  const hpBefore = resolveEntityCurrentHp(entity);
  const maxHp = resolveEntityMaxHp(entity);
  const tempBefore = resolveEntityTempHp(entity);

  const hpChange = applyHpChange({
    hpBefore,
    maxHp,
    tempBefore,
    damage,
    heal: 0,
  });

  writeEntityHitPoints(entity, {
    current: hpChange.hpAfter,
    temp: hpChange.tempAfter,
  });

  return {
    hpBefore,
    dealt: Math.max(0, damage) - hpChange.tempAbsorbed,
  };
}

/**
 * Наносит урон срабатывания и запоминает, как он лёг на хиты.
 *
 * @param entity - сущность (меняется)
 * @param outcome - брошенный урон
 * @returns исход с отметкой о хитах
 */
export function landDamageOutcome(
  entity: DnDSceneEntity,
  outcome: TurnDamageOutcome,
): TurnDamageOutcome {
  return { ...outcome, landed: applyDamageToEntity(entity, outcome.total) };
}

/**
 * Брошенная формула урона: итог и выпавшие кости. Кости по граням и детали даёт
 * бросок движка — они уходят кубиками в чат. Клиент их не отдаёт: свои броски
 * он показывает отметками сервера.
 */
export interface RolledDamageFormula {
  total: number;
  values: number[];
  dice?: RolledDiceGroup[];
  details?: string;
}

/**
 * Брошенная формула для кубиков в чате; без костей показывать нечего.
 *
 * @param formula - формула
 * @param roll - бросок
 * @returns бросок либо пусто
 */
function listDiceRolls(
  formula: string,
  roll: RolledDamageFormula,
): RolledFormula[] {
  return roll.dice && roll.dice.length > 0
    ? [
        {
          formula,
          total: roll.total,
          dice: roll.dice,
          details: roll.details ?? '',
        },
      ]
    : [];
}

/** Как катать урон эффекта */
export interface EffectDamageRollOptions {
  /** Доля урона по исходу спасброска: 1 — полный, 0.5 — половина */
  scale?: number;
  /**
   * Нанесён ли уже урон источником, доставившим эффект: гейт `requiresDamage`
   * у части. Без урона такая часть не катается («боеприпас убийства» добивает
   * только попавший выстрел). По умолчанию гейт закрыт: источник, который
   * своего урона не знает, лишнего не наносит.
   */
  damageDealt?: boolean;
  /**
   * Урон идёт цели атаки, попавшей критически: кости удваиваются по тому же
   * правилу, что у урона самой атаки (`doubleDiceInFormula`), плоские прибавки
   * — нет
   */
  critical?: boolean;
  /** Куда сообщить о слагаемом, которое бросок пропустил */
  reportSkipped?: SkippedFormulaReporter;
}

/**
 * Получатель пропущенного слагаемого урона или лечения: в формуле остался
 * `@`-токен, который никто не подставил, и бросок её не считает. Молча терять
 * такое слагаемое нельзя — вызывающий пишет о нём в сводку чата.
 */
export type SkippedFormulaReporter = (formula: string) => void;

/** Начало строки сводки о пропущенном слагаемом: дальше — формула */
const SKIPPED_FORMULA_NOTE = 'не посчитано автоматически — ';

/**
 * Строка сводки о слагаемом урона или лечения, которое бросок пропустил.
 *
 * @param effectName - эффект, чьё срабатывание бросали
 * @param formula - пропущенное слагаемое
 * @returns строка для сводки чата
 */
export function formatSkippedFormulaNote(
  effectName: string,
  formula: string,
): string {
  return `${effectName}: ${SKIPPED_FORMULA_NOTE}${formula}`;
}

/** Одна часть урона эффекта после доли и защит — строка чата */
export interface EffectDamageRollLine {
  formula: string;
  type?: string;
  types?: string[];
  /** Выпавшие кости */
  values: number[];
  /** Урон части после доли спасброска и защит цели */
  applied: number;
  /** Сработавшая защита цели на этой части */
  outcome: DamageDefenseOutcome;
}

/** Урон эффекта по частям */
export interface EffectDamageRoll {
  /** Итог урона после доли и защит */
  total: number;
  /** Типы урона всех частей */
  types: string[];
  /** Все выпавшие кости */
  values: number[];
  /** Последняя сработавшая защита цели */
  outcome: DamageDefenseOutcome;
  lines: EffectDamageRollLine[];
  /** Брошенные формулы с костями — кубики в чате */
  rolls: RolledFormula[];
}

/**
 * Делит урон частей по доле спасброска. Половина берётся от суммы, а не от
 * каждой части: «3 + 3, половина» — 3, а не 1 + 1. Остаток округления уходит
 * частям с наибольшей дробью.
 *
 * @param totals - урон частей
 * @param scale - доля
 * @returns урон частей после доли
 */
function scaleDamageTotals(totals: readonly number[], scale: number): number[] {
  if (scale === 1) {
    return [...totals];
  }

  const exact = totals.map((total) => total * scale);
  const scaled = exact.map((value) => Math.floor(value));
  const target = Math.floor(exact.reduce((sum, value) => sum + value, 0));

  const byRemainder = exact
    .map((value, index) => ({ index, remainder: value - scaled[index] }))
    .sort((left, right) => right.remainder - left.remainder);

  let leftover = target - scaled.reduce((sum, value) => sum + value, 0);

  for (const { index } of byRemainder) {
    if (leftover <= 0) {
      break;
    }

    scaled[index] += 1;
    leftover -= 1;
  }

  return scaled;
}

/**
 * Токены получателя урона: число его отметок, временные хиты и непотраченные
 * кости хитов. В уроне срабатывания их считает сам получатель — «1к8 за
 * каждую Точку давления на цели», «получает урон, равный оставшимся временным
 * хитам».
 */
const RECIPIENT_TOKEN_PATTERN =
  /@(?:tag\.\w+|hp\.temp|hitDice\.left)(?![\w.])/g;

/** Тот же шаблон — для проверки наличия, без позиции поиска у глобального */
const RECIPIENT_TOKEN_PROBE = new RegExp(RECIPIENT_TOKEN_PATTERN.source, 'u');

/**
 * Часть урона с числами получателя вместо его токенов. Остальные токены не
 * трогаются: часть с ними бросок по-прежнему пропустит.
 *
 * @param part - часть урона
 * @param entity - получатель урона
 * @returns исходная часть, если токенов получателя нет, иначе копия
 */
function bindRecipientTokens(
  part: DamagePart,
  entity: DnDSceneEntity,
): DamagePart {
  if (!RECIPIENT_TOKEN_PROBE.test(part.formula)) {
    return part;
  }

  // Числа получателя — отметки, временные хиты, кости хитов: характеристик
  // среди них нет, и итоговые числа листа здесь считать незачем
  const context = buildFormulaContext(entity);

  return {
    ...part,
    formula: part.formula.replace(RECIPIENT_TOKEN_PATTERN, (token) => {
      try {
        return formatFormulaNumber(evaluateFormula(token, context));
      } catch {
        return token;
      }
    }),
  };
}

/** Что бросить из урона эффекта и чего бросок не понял */
type EffectDamagePlanOptions = Pick<
  EffectDamageRollOptions,
  'damageDealt' | 'critical' | 'reportSkipped'
>;

/**
 * Какие формулы бросить за урон эффекта: части, которым цель подходит, с
 * числами получателя и костями крита. Тип на выбор у части ещё не решён
 * (`typeChoice`): клиент бросает случайный тип на сервере вместе с уроном,
 * решает части ({@link settleDamageTypeChoices}) и отдаёт выпавшее в
 * {@link settleEffectDamage}.
 *
 * @param damageParts - части урона эффекта
 * @param entity - сущность-цель (нужна для гейтов условных веток)
 * @param options - нанесён ли урон источником, крит, куда сообщить о
 *   пропущенном
 * @returns части с готовыми формулами
 */
export function listEffectDamageSegments(
  damageParts: DamagePart[],
  entity: DnDSceneEntity,
  options: EffectDamagePlanOptions = {},
): ResolvedDamagePartInput[] {
  const { damageDealt, critical = false, reportSkipped } = options;

  const gated = damageParts.filter(
    (part) => damageDealt === true || part.requiresDamage !== true,
  );

  // Число костей выражением (`(2 + 1)к6`) бросок не понимает — считаем заранее
  const damaging = expandDamageParts(
    gated.map((part) => bindRecipientTokens(part, entity)),
    undefined,
    resolveDiceCountExpressions,
  ).filter((segment) => !segment.isHealing);

  if (reportSkipped) {
    for (const segment of damaging) {
      if (segment.formula.includes('@')) {
        reportSkipped(segment.formula);
      }
    }
  }

  return (
    damaging
      .filter(
        (segment) =>
          !segment.formula.includes('@')
          && damageReachesTarget(segment, entity),
      )
      // Крит удваивает кости уже посчитанного числа: `(1 + 2)к8` — это `6к8`
      .map((segment) =>
        critical
          ? { ...segment, formula: doubleDiceInFormula(segment.formula) }
          : segment,
      )
  );
}

/**
 * То же, что {@link listEffectDamageSegments}, но с решённым типом: тип на
 * выбор, не решённый наложившим (эффект без источника), здесь спросить
 * некого — он выпадает случайно.
 *
 * @param damageParts - части урона эффекта
 * @param entity - сущность-цель (нужна для гейтов условных веток)
 * @param options - нанесён ли урон источником, крит, куда сообщить о
 *   пропущенном
 * @returns части с готовыми формулами и типами
 */
function planEffectDamage(
  damageParts: DamagePart[],
  entity: DnDSceneEntity,
  options: EffectDamagePlanOptions,
): ResolvedDamagePartInput[] {
  return settleDamageTypeChoices(
    listEffectDamageSegments(damageParts, entity, options),
  );
}

/**
 * Катает урон нагрузки `DamagePart[]` по частям: кости, доля спасброска, затем
 * защиты цели (по правилам сопротивление применяется после прочих изменений).
 * Сегментирует части (`@dmg.<type>`); лечащие части и контекстные `@`-формулы
 * пропускаются — источник не подставил их числа.
 *
 * Условные слагаемые (`@target.full`, `@target.type.undead`) ядро развернуло в
 * ветки с гейтами — здесь они сверяются с самой целью
 * ({@link damageReachesTarget}). Без сверки катались бы ВСЕ ветки сразу, и
 * «взаимоисключающие» `@target.full`/`@target.notFull` давали бы двойной урон.
 *
 * Зовут её срабатывания: хода, входа, выхода и событий урона. Урон эффекта на
 * цели при попадании складывает клиент из тех же частей
 * ({@link listEffectDamageSegments}, {@link settleEffectDamage}): его кости
 * бросаются на сервере отдельно.
 *
 * Части с `requiresDamage` катаются только когда источник сообщил, что урон
 * уже нанесён (`options.damageDealt`).
 *
 * @param damageParts - части урона эффекта
 * @param stats - resolved-статы цели (нужны защиты от урона)
 * @param entity - сущность-цель (нужна для гейтов условных веток)
 * @param options - доля урона, крит и гейты частей
 * @returns урон по частям
 */
export function rollEffectDamageParts(
  damageParts: DamagePart[],
  stats: ResolvedActorStats,
  entity: DnDSceneEntity,
  options: EffectDamageRollOptions = {},
): EffectDamageRoll {
  const segments = planEffectDamage(damageParts, entity, options);

  const rolls = segments.map((segment) => rollDamageFormula(segment.formula));

  return settleEffectDamage(segments, rolls, stats, options.scale);
}

/**
 * Урон эффекта по уже брошенным формулам: доля спасброска от суммы частей,
 * затем защиты цели по типу.
 *
 * @param segments - части из {@link listEffectDamageSegments} с решённым типом
 * @param rolls - что выпало по каждой, в том же порядке
 * @param stats - resolved-статы цели (нужны защиты от урона)
 * @param scale - доля урона по исходу спасброска
 * @returns урон по частям
 */
export function settleEffectDamage(
  segments: readonly ResolvedDamagePartInput[],
  rolls: readonly RolledDamageFormula[],
  stats: ResolvedActorStats,
  scale = 1,
): EffectDamageRoll {
  const scaledTotals = scaleDamageTotals(
    rolls.map((rolled) => Math.max(0, rolled.total)),
    scale,
  );

  const result: EffectDamageRoll = {
    total: 0,
    types: [],
    values: [],
    outcome: 'normal',
    lines: [],
    rolls: [],
  };

  for (const [index, segment] of segments.entries()) {
    const types = segment.types ?? (segment.type ? [segment.type] : []);

    const defense =
      types.length > 0
        ? applyMultiTypeDamageDefenses(
            scaledTotals[index],
            types,
            stats.damageDefenses,
          )
        : { finalDamage: scaledTotals[index], outcome: 'normal' as const };

    for (const type of types) {
      if (!result.types.includes(type)) {
        result.types.push(type);
      }
    }

    if (defense.outcome !== 'normal') {
      result.outcome = defense.outcome;
    }

    result.total += defense.finalDamage;
    result.values.push(...rolls[index].values);
    result.rolls.push(...listDiceRolls(segment.formula, rolls[index]));

    result.lines.push({
      formula: segment.formula,
      ...(segment.type ? { type: segment.type } : {}),
      ...(segment.types ? { types: segment.types } : {}),
      values: rolls[index].values,
      applied: defense.finalDamage,
      outcome: defense.outcome,
    });
  }

  return result;
}

/**
 * Урон нагрузки эффекта одним исходом для подписи в чате
 * ({@link rollEffectDamageParts}).
 *
 * @param effectName - название эффекта (для подписи)
 * @param damageParts - части урона эффекта
 * @param stats - resolved-статы цели (нужны защиты от урона)
 * @param entity - сущность-цель (нужна для гейтов условных веток)
 * @param options - доля и бросок костей
 * @returns исход урона или `null`, если урона не получилось
 */
export function rollEffectDamage(
  effectName: string,
  damageParts: DamagePart[],
  stats: ResolvedActorStats,
  entity: DnDSceneEntity,
  options: EffectDamageRollOptions = {},
): TurnDamageOutcome | null {
  const rolled = rollEffectDamageParts(damageParts, stats, entity, options);

  if (rolled.total <= 0) {
    return null;
  }

  return {
    effectName,
    total: rolled.total,
    types: rolled.types,
    values: rolled.values,
    rolls: rolled.rolls,
  };
}

/** Откуда пришёл разовый эффект */
export interface EntryEffectOptions extends SceneMoveOptions {
  /** Зона, в которую вошли или из которой вышли; у ауры поля нет */
  sourceAreaId?: string;
  /** Ауры чужих токенов, накрывающие сущность (спасбросок, иммунитеты) */
  ambientEffects?: readonly ActiveEffect[];
  /**
   * Чей сейчас ход: состояние «до конца следующего хода», наложенное на ходу
   * своего якоря, не спадает в конце этого же хода.
   */
  activeTurnActorId?: string | null;
  /**
   * Закончить каст эффекта: действие «Закончить каст». Без поля (клиент)
   * снимается только сам эффект.
   */
  endCast?: (effect: ActiveEffect) => void;
  /** Урон события: `@damage` действия «Максимум хитов уменьшается» */
  eventDamage?: number;
  /**
   * Данные события срабатывания, выполняемого по ответу человека: спасбросок
   * получателя после согласия или выбора цели считает по ним Сл формулой
   * (`@damage`), режим «если…» и автоматический исход — как бросок без вопроса
   */
  eventData?: TriggerEventData;
  /**
   * Цель атаки, по которой попали критически (событие броска атаки): урон
   * срабатывания, идущий ей, удваивает кости, как урон самой атаки. Другим
   * получателям и лечению крит ничего не даёт
   */
  criticalTargetId?: string;
  /**
   * Не привязывать наложенное к касту: наложения «когда заклинание
   * заканчивается» переживают сам каст.
   */
  detachFromCast?: boolean;
  /**
   * Куда складывать строки действия «Сообщить» и перевода на следующую
   * ступень. Без поля сообщение просто не показывается: клиент сводки не
   * собирает.
   */
  collectNote?: (note: string) => void;
  /**
   * Смещение фишки носителя за это перемещение — у события пути: по нему зона
   * «идёт за носителем».
   */
  movementOffset?: SceneOffset;
}

/** Исход срабатывания эффекта области/ауры при входе/выходе */
export interface EntryEffectResult {
  /** Исход урона (если был) — для подписи в чате */
  damageOutcome: TurnDamageOutcome | null;
  /** Исход лечения (если было) — сколько восстановилось на деле */
  healingOutcome?: TurnHealingOutcome | null;
  /** Исход спасброска при наложении (если был) — для подписи в чате */
  saveOutcome: TurnSaveOutcome | null;
  /** Повешена ли длящаяся копия-статус на цель (мутация `activeEffects`) */
  statusApplied: boolean;
}

/**
 * Катает лечащие части урона каждый ход: `@heal` восстанавливает хиты,
 * `@heal.temp` даёт временные. Формулы с `@`, которые не подставил источник,
 * сервер не катает.
 *
 * @param effectName - название эффекта (для подписи)
 * @param damageParts - части урона эффекта
 * @param reportSkipped - куда сообщить о слагаемом, которое не посчиталось
 * @returns исход лечения либо `null`, если лечащих частей нет
 */
export function rollEffectHealing(
  effectName: string,
  damageParts: DamagePart[],
  reportSkipped?: SkippedFormulaReporter,
): TurnHealingOutcome | null {
  const segments = expandDamageParts(
    damageParts,
    undefined,
    resolveDiceCountExpressions,
  );

  let healed = 0;
  let tempHp = 0;

  const values: number[] = [];
  const rolls: RolledFormula[] = [];

  for (const segment of segments) {
    if (!segment.isHealing) {
      continue;
    }

    if (segment.formula.includes('@')) {
      reportSkipped?.(segment.formula);

      continue;
    }

    const rolled = rollDamageFormula(segment.formula);

    if (segment.healTemp) {
      tempHp += rolled.total;
    } else {
      healed += rolled.total;
    }

    values.push(...rolled.values);
    rolls.push(...listDiceRolls(segment.formula, rolled));
  }

  if (healed <= 0 && tempHp <= 0) {
    return null;
  }

  return { effectName, healed, tempHp, values, rolls };
}

/**
 * Лечение и временные хиты за тик одним изменением: хиты не выше максимума,
 * временные не складываются — остаются большие (правило 5e).
 *
 * @param entity - сущность
 * @param healed - восстановленные хиты
 * @param tempHp - выданные временные хиты
 * @returns `true`, если хиты изменились
 */
export function applyTurnHealing(
  entity: DnDSceneEntity,
  healed: number,
  tempHp: number,
): boolean {
  const restored = restoreEntityHitPoints(entity, healed, tempHp);

  return restored.healed > 0 || restored.tempHp > 0;
}

/**
 * Лечит и даёт временные хиты по правилам 5e и отвечает, сколько прибавилось
 * на деле: хиты не выше максимума, временные не складываются, запреты лечения
 * режут своё.
 *
 * @param entity - сущность (меняется)
 * @param healed - хиты к восстановлению
 * @param tempHp - временные хиты к выдаче
 * @returns прибавка хитов и временных хитов
 */
export function restoreEntityHitPoints(
  entity: DnDSceneEntity,
  healed: number,
  tempHp: number,
): { healed: number; tempHp: number } {
  const allowed = limitEntityHealing(entity, {
    hitPoints: healed,
    temporary: tempHp,
  });

  const current = resolveEntityCurrentHp(entity);
  const max = resolveEntityMaxHp(entity);
  const temp = resolveEntityTempHp(entity);

  const nextCurrent = Math.max(
    current,
    Math.min(max, current + allowed.hitPoints),
  );

  const nextTemp = Math.max(temp, allowed.temporary);

  if (nextCurrent !== current || nextTemp !== temp) {
    writeEntityHitPoints(entity, { current: nextCurrent, temp: nextTemp });
  }

  return { healed: nextCurrent - current, tempHp: nextTemp - temp };
}

/** Итог спасброска против урона каждый ход в сводке */
const RECURRING_DAMAGE_SAVE_STATUS: Record<
  EffectSaveOutcome | 'failed',
  string
> = {
  negate: '✓ без урона',
  half: '✓ половина урона',
  failed: '✗ полный урон',
};

/** Перед пометкой об укрытии в строке спасброска сводки */
const SAVE_COVER_SEPARATOR = ' · ';

/** Подпись временных хитов в сводке эффектов */
const TEMP_HP_SUMMARY_LABEL = 'временных HP';

/** Подпись восстановленного, когда выпало больше, чем влезло до максимума */
const HEALED_SUMMARY_LABEL = 'восстановлено';

/** Итог лечения, когда хиты упёрлись в максимум */
const FULL_HP_RESULT_LABEL = 'хиты полные';

/**
 * Бросок эффекта для чата в форме ядра.
 *
 * @param roll - брошенная формула
 * @param label - подпись броска
 * @returns бросок для сообщения чата
 */
function toEffectDiceRoll(roll: RolledFormula, label: string): DiceRollData {
  return {
    formula: formatDiceFormula(roll.formula),
    total: roll.total,
    dice: roll.dice.map((group) => ({
      count: group.values.length,
      sides: group.sides,
      values: group.values,
      dropped: [],
      critSuccesses: [],
      critFailures: [],
    })),
    details: roll.details,
    label,
  };
}

/**
 * Кубики эффектов сущности для чата: урон и лечение, брошенные сервером. Ядро
 * пишет их сообщениями-бросками, клиенты катают кубики; итог исхода подписан у
 * его броска, и сводка его не повторяет.
 *
 * @param entityName - имя сущности
 * @param damageOutcomes - исходы урона
 * @param healingOutcomes - исходы лечения
 * @returns броски для чата
 */
export function buildEffectDiceRolls(
  entityName: string,
  damageOutcomes: readonly TurnDamageOutcome[],
  healingOutcomes: readonly TurnHealingOutcome[] = [],
): DiceRollData[] {
  const damageRolls = damageOutcomes.flatMap((outcome) =>
    toOutcomeDiceRolls(
      outcome.rolls,
      `${outcome.effectName} → ${entityName}`,
      formatDamageResult(outcome),
    ),
  );

  const healingRolls = healingOutcomes.flatMap((outcome) =>
    toOutcomeDiceRolls(
      outcome.rolls,
      `${outcome.effectName} → ${entityName}`,
      formatHealingResult(outcome),
    ),
  );

  return [...damageRolls, ...healingRolls];
}

/** Подпись момента хода в сводке эффектов */
export const TURN_TIMING_SUMMARY_LABELS: Record<EffectSaveTiming, string> = {
  startOfTurn: 'начало хода',
  endOfTurn: 'конец хода',
};

/** Подпись момента хода наложившего в сводке эффектов */
const SOURCE_TURN_SUMMARY_LABELS: Record<EffectSaveTiming, string> = {
  startOfTurn: 'начало хода наложившего',
  endOfTurn: 'конец хода наложившего',
};

/**
 * Подпись момента хода в сводке: ход носителя или наложившего.
 *
 * @param timing - момент хода
 * @param turnOf - чей ход
 * @returns подпись момента
 */
export function resolveTurnSummaryLabel(
  timing: EffectSaveTiming,
  turnOf: EffectTriggerTurnOwner = 'subject',
): string {
  return turnOf === 'source'
    ? SOURCE_TURN_SUMMARY_LABELS[timing]
    : TURN_TIMING_SUMMARY_LABELS[timing];
}

/**
 * Форматирует сводку периодических эффектов за тик хода в текст для чата.
 *
 * @param entityName - имя сущности
 * @param timing - момент хода (начало/конец)
 * @param result - результат `processTurnEffects`
 * @param turnOf - чей ход: носителя или наложившего
 * @returns строка для чата или `null`, если показывать нечего
 */
export function formatTurnEffectsMessage(
  entityName: string,
  timing: EffectSaveTiming,
  result: TurnEffectsResult,
  turnOf: EffectTriggerTurnOwner = 'subject',
): string | null {
  const whenLabel = resolveTurnSummaryLabel(timing, turnOf);

  return appendEffectsSummaryNotes(
    formatEffectsSummary(
      entityName,
      whenLabel,
      result.damageOutcomes,
      result.saveOutcomes,
      formatRecurringSaveStatus,
      result.healingOutcomes,
    ),
    entityName,
    whenLabel,
    result.notes,
  );
}

/**
 * Дописывает к сводке строки «сообщить»: напоминание приходит и тогда, когда
 * ни урона, ни спасброска не было, — под своим заголовком.
 *
 * @param summary - сводка бросков либо `null`, если бросков не было
 * @param entityName - имя сущности
 * @param whenLabel - подпись момента
 * @param notes - строки сообщений
 * @returns строка для чата или `null`, если показывать нечего
 */
export function appendEffectsSummaryNotes(
  summary: string | null,
  entityName: string,
  whenLabel: string,
  notes: readonly string[],
): string | null {
  if (notes.length === 0) {
    return summary;
  }

  return [
    summary ?? formatEffectsSummaryHeader(entityName, whenLabel),
    ...notes,
  ].join('\n');
}

/**
 * Итог повторного спасброска в сводке: успех снимает эффект.
 *
 * @param save - исход спасброска
 * @returns подпись итога
 */
export function formatRecurringSaveStatus(save: TurnSaveOutcome): string {
  if (save.damageOnSuccess) {
    return save.passed
      ? RECURRING_DAMAGE_SAVE_STATUS[save.damageOnSuccess]
      : RECURRING_DAMAGE_SAVE_STATUS.failed;
  }

  return save.passed ? '✓ снят' : '✗ держится';
}

/**
 * Итог спасброска при входе в зону или ауру в сводке чата.
 *
 * @param save - исход спасброска
 * @returns подпись итога
 */
export function formatEntrySaveStatus(save: TurnSaveOutcome): string {
  return save.passed ? '✓ успех' : '✗ провал';
}

/**
 * Первая строка сводки сработавших эффектов.
 *
 * @param entityName - имя сущности
 * @param whenLabel - подпись момента («начало хода», «область»)
 * @returns заголовок сводки
 */
export function formatEffectsSummaryHeader(
  entityName: string,
  whenLabel: string,
): string {
  return `Эффекты (${whenLabel}): ${entityName}`;
}

/**
 * Выпавшее в строке сводки: детали брошенных формул («[3, 1] + 2 = »), без них
 * — выпавшие кости.
 *
 * @param outcome - исход урона или лечения
 * @returns начало строки перед итогом
 */
function formatRollBreakdown(
  outcome: Pick<TurnDamageOutcome, 'values' | 'rolls'>,
): string {
  if (outcome.rolls.length > 0) {
    return `${outcome.rolls.map((roll) => roll.details).join(' + ')} = `;
  }

  return outcome.values.length > 0 ? `[${outcome.values.join(', ')}] = ` : '';
}

/**
 * Общий форматтер сводки сработавших эффектов в строку чата.
 *
 * @param entityName - имя сущности
 * @param whenLabel - подпись момента (напр. «начало хода», «вход в область»)
 * @param damageOutcomes - исходы урона
 * @param saveOutcomes - исходы спасбросков
 * @param formatSaveStatus - как подписать итог спасброска (зависит от контекста:
 *   периодический спас снимает эффект, спас при наложении отменяет/уменьшает урон)
 * @param healingOutcomes - исходы лечения и временных хитов
 * @returns строка для чата или `null`, если показывать нечего
 */
export function formatEffectsSummary(
  entityName: string,
  whenLabel: string,
  damageOutcomes: TurnDamageOutcome[],
  saveOutcomes: TurnSaveOutcome[],
  formatSaveStatus: (save: TurnSaveOutcome) => string,
  healingOutcomes: TurnHealingOutcome[] = [],
): string | null {
  const lines = [formatEffectsSummaryHeader(entityName, whenLabel)];

  // Урон и лечение с костями показаны карточками бросков (`buildEffectDiceRolls`)
  for (const damage of damageOutcomes.filter(isSummaryOnlyOutcome)) {
    const typeLabel = formatDamageTypeLabels(damage.types) || 'урон';

    const breakdown = formatRollBreakdown(damage);

    lines.push(
      `${damage.effectName}: ${breakdown}−${damage.total} HP (${typeLabel})`,
    );
  }

  for (const healing of healingOutcomes.filter(isSummaryOnlyOutcome)) {
    const breakdown = formatRollBreakdown(healing);

    if (healing.rolled !== undefined && healing.rolled > healing.healed) {
      lines.push(
        `${healing.effectName}: ${breakdown}${healing.rolled}, ${HEALED_SUMMARY_LABEL} +${healing.healed} HP`,
      );
    } else if (healing.healed > 0) {
      lines.push(`${healing.effectName}: ${breakdown}+${healing.healed} HP`);
    }

    if (healing.tempHp > 0) {
      lines.push(
        `${healing.effectName}: ${breakdown}${healing.tempHp} ${TEMP_HP_SUMMARY_LABEL}`,
      );
    }
  }

  for (const save of saveOutcomes) {
    const abilityLabel = ABILITY_GENITIVE_LABELS[save.ability];

    // Засчитанный без броска исход костей не имеет — честно так и пишем
    const rolled = save.forced
      ? FORCED_SAVE_SUMMARY_LABELS[save.forced]
      : `[${save.roll}] = ${save.total} против Сл ${save.dc}`;

    // Без подписи прибавка к выпавшему взялась бы ниоткуда
    const coverNote =
      save.cover && !save.forced
        ? `${SAVE_COVER_SEPARATOR}${formatCoverNote(save.cover)}`
        : '';

    lines.push(
      `${save.effectName}: спасбросок ${abilityLabel} ${rolled} — ${formatSaveStatus(save)}${coverNote}`,
    );
  }

  return lines.length > 1 ? lines.join('\n') : null;
}

/**
 * Показывается ли исход только строкой сводки: у исхода без костей карточки
 * броска нет.
 *
 * @param outcome - исход урона или лечения
 * @returns `true`, если исход пишет сводка
 */
function isSummaryOnlyOutcome(
  outcome: Pick<TurnDamageOutcome, 'rolls'>,
): boolean {
  return outcome.rolls.length === 0;
}

/**
 * Названия типов урона исхода через «/». Тип без названия (служебный `choice`)
 * пропускается.
 *
 * @param types - ключи типов урона
 * @returns названия; пустая строка — назвать нечего
 */
function formatDamageTypeLabels(types: readonly string[]): string {
  return types.flatMap((type) => resolveDamageTypeLabel(type) ?? []).join('/');
}

/**
 * Итог урона для подписи броска: «−5 HP (Огненный урон)».
 *
 * @param outcome - исход урона
 * @returns итог
 */
function formatDamageResult(outcome: TurnDamageOutcome): string {
  const typeLabel = formatDamageTypeLabels(outcome.types);

  return typeLabel
    ? `−${outcome.total} HP (${typeLabel})`
    : `−${outcome.total} HP`;
}

/**
 * Итог лечения для подписи броска: «+5 HP», «+2 HP (хиты полные)», «5
 * временных HP».
 *
 * @param outcome - исход лечения
 * @returns итог
 */
function formatHealingResult(outcome: TurnHealingOutcome): string {
  const parts: string[] = [];

  const capped =
    outcome.rolled !== undefined && outcome.rolled > outcome.healed;

  if (outcome.healed > 0 || capped) {
    parts.push(
      capped
        ? `+${outcome.healed} HP (${FULL_HP_RESULT_LABEL})`
        : `+${outcome.healed} HP`,
    );
  }

  if (outcome.tempHp > 0) {
    parts.push(`${outcome.tempHp} ${TEMP_HP_SUMMARY_LABEL}`);
  }

  return parts.join(', ');
}

/**
 * Броски одного исхода: итог подписан у последнего броска.
 *
 * @param rolls - брошенные формулы исхода
 * @param label - подпись исхода
 * @param result - итог исхода
 * @returns броски для чата
 */
function toOutcomeDiceRolls(
  rolls: readonly RolledFormula[],
  label: string,
  result: string,
): DiceRollData[] {
  return rolls.map((roll, index) =>
    toEffectDiceRoll(
      roll,
      index === rolls.length - 1 && result ? `${label}: ${result}` : label,
    ),
  );
}
