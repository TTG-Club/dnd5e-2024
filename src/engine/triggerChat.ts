/**
 * Пометки исхода срабатываний для чата — поверх контракта ядра.
 *
 * Контракт (`SystemDeferredTriggerResult`) знает у сводки только текст и
 * кубики: ядро пишет их всем и без окраски. Движок знает больше — был ли урон
 * и чей это бросок. Поля лишние для ядра, и оно их не читает: по ним сообщения
 * пишет сама система (`triggerChatPost.ts`), а ручку чата и участников мира ей
 * даёт серверная часть (`src/server/serverChat.ts`).
 *
 * @module system/dnd/triggerChat
 */

import type {
  DiceRollData,
  SceneEntity,
  SystemDeferredTrigger,
  SystemDeferredTriggerResult,
  SystemRelatedTriggerResult,
} from '@vtt/shared';

/** Окраска сообщения боя: нанесённый урон и броски атаки */
export const DAMAGE_CHAT_TONE = 'damage';

/** Пометки исхода для чата */
export interface TriggerChatMarks {
  /** Правила нанесли урон: сводка и броски исхода — сообщения боя */
  chatTone?: typeof DAMAGE_CHAT_TONE;
  /**
   * Строка, которую у существа ведущего видит только ведущий; у сущности
   * игрока она открыта всем. Стоит отдельно от `chatSummary`: слитая с ней,
   * она либо раскрылась бы игрокам, либо скрыла бы от них остальную сводку.
   * Кто хозяин — игрок или ведущий, — сами правила не знают: участников мира
   * называет серверная часть
   */
  guardedSummary?: string;
  /**
   * `guardedSummary` видит только ведущий, чья бы сущность ни была: её фишка
   * скрыта, и строка об итоге выдала бы, что она здесь
   */
  isSummarySecret?: true;
}

/** Исход срабатываний с пометками для чата */
export interface DndTriggerResult
  extends SystemDeferredTriggerResult, TriggerChatMarks {}

/** Исход другой стороны с пометками для чата */
export interface DndRelatedTriggerResult
  extends SystemRelatedTriggerResult, TriggerChatMarks {}

/**
 * Складывает строки сводки: пустых частей в ней нет.
 *
 * @param parts - части сводки
 * @returns общий текст либо `null`, если писать нечего
 */
export function joinChatSummary(
  parts: ReadonlyArray<string | null | undefined>,
): string | null {
  return parts.filter(Boolean).join('\n') || null;
}

/**
 * Меняет исходы, которых срабатывание ещё ждёт: ответ игрока приходит позже, и
 * его исход обязан пройти ту же обработку, что и сразу готовый.
 *
 * @param deferred - ожидания исхода
 * @param transform - обработка исхода ответа вместе с его живой сущностью
 * @returns те же ожидания с обработанными исходами
 */
export function mapDeferredResults(
  deferred: readonly SystemDeferredTrigger[],
  transform: (
    result: DndTriggerResult,
    entity: SceneEntity,
  ) => DndTriggerResult,
): SystemDeferredTrigger[] {
  return deferred.map((trigger) => ({
    ...trigger,
    resolution: trigger.resolution.then((apply) =>
      apply ? (entity: SceneEntity) => transform(apply(entity), entity) : null,
    ),
  }));
}

/**
 * Бросок строкой: карточка с кубиками видна всем, а в закрытой строке итог
 * нужен.
 *
 * @param rollData - бросок исхода
 * @returns подпись броска, выпавшее и итог
 */
function describeRoll(rollData: DiceRollData): string {
  const breakdown = `${rollData.details} = ${rollData.total}`;

  return rollData.label ? `${rollData.label}: ${breakdown}` : breakdown;
}

/**
 * Убирает всё, что исход пишет в чат, из открытых сообщений: сводка и броски
 * становятся строкой `guardedSummary` — у самой сущности, у других сторон и у
 * ответов, которых исход ещё ждёт. На хиты и эффекты это не влияет.
 *
 * Нужно итогам о сущности, чью фишку видят не все, там, где ядро пишет сводку
 * всем.
 *
 * @param result - исход правил
 * @param options - кому откроется строка
 * @param options.isSecret - `true` — только ведущему, чья бы сущность ни была
 *   (фишку скрыл ведущий); `false` — по хозяину сущности: у существа ведущего —
 *   только ведущему, у сущности игрока — всем
 * @returns исход без открытых сообщений
 */
export function toGuardedResult<Result extends DndTriggerResult>(
  result: Result,
  options: { isSecret: boolean },
): Result {
  const guardedSummary = joinChatSummary([
    ...(result.chatRolls ?? []).map(describeRoll),
    result.chatSummary,
    result.guardedSummary,
  ]);

  return {
    ...result,
    chatSummary: null,
    chatRolls: undefined,
    chatTone: undefined,
    ...(guardedSummary ? { guardedSummary } : {}),
    ...(guardedSummary && options.isSecret ? { isSummarySecret: true } : {}),
    ...(result.related
      ? {
          related: result.related.map((side) => toGuardedResult(side, options)),
        }
      : {}),
    ...(result.deferred
      ? {
          deferred: mapDeferredResults(result.deferred, (answered) =>
            toGuardedResult(answered, options),
          ),
        }
      : {}),
  };
}
