/**
 * События правил, которые случаются на клиенте и уходят на сервер ядром
 * (`system:client-event`): «прервать концентрацию», бросок атаки, кнопка «При
 * действии» с действиями другим. Форма одна
 * на клиент и сервер; сервер проверяет её Zod-ом — событие пришло по сети.
 */

import type { AttackRollMode } from './attackUtils.js';
import type { TriggerAttackKind } from './triggerConditions.js';
import type { AbilityType } from './types.js';

import { z } from 'zod';

import { ATTACK_ROLL_MODES } from './attackUtils.js';
import { isAbilityType } from './consts.js';
import { TRIGGER_ATTACK_KINDS } from './triggerConditions.js';

/** Сколько кастов заканчивает одно событие */
const MAX_EVENT_CAST_IDS = 16;

/** Самый длинный id каста — как у черновика области ядра */
const MAX_CAST_ID_LENGTH = 64;

/** Zod-схема события «закончить касты заклинателя» */
const EndCastsEventSchema = z.object({
  type: z.literal('endCasts'),
  casterId: z.string().min(1),
  castIds: z
    .array(z.string().min(1).max(MAX_CAST_ID_LENGTH))
    .min(1)
    .max(MAX_EVENT_CAST_IDS),
});

/** Сколько целей у одного броска атаки */
const MAX_ATTACK_TARGETS = 16;

/** Сколько видов атаки у одного броска: каждый вид — не больше раза */
const MAX_ATTACK_KINDS = TRIGGER_ATTACK_KINDS.length;

/** Zod-схема события «бросок атаки состоялся» */
const AttackRollEventSchema = z.object({
  type: z.literal('attackRoll'),
  attackerId: z.string().min(1),
  targetIds: z.array(z.string().min(1)).max(MAX_ATTACK_TARGETS),
  rollMode: z.enum(ATTACK_ROLL_MODES),
  /**
   * Попал ли бросок. Поля нет там, где к моменту сообщения это ещё неизвестно
   * (серия снарядов: броски делает вызывающий уже после события) — и тогда
   * части условия о попадании НЕ выполняются, как у всякой части без данных.
   */
  landed: z.boolean().optional(),
  /**
   * Попадание критическое: урон срабатываний, идущий цели этой атаки, удваивает
   * кости. Поля нет — не крит (и у клиентов старше поля)
   */
  critical: z.boolean().optional(),
  /**
   * Кости Скрытой атаки вошли в урон попавшей атаки: срабатывания «когда
   * наносите урон Скрытой атакой». Поля нет — не было (и у клиентов старше)
   */
  sneakAttack: z.boolean().optional(),
  /**
   * Чем бьют: рукопашная или дальнобойная, оружием, безоружная, заклинанием —
   * для условия «вид атаки» у срабатываний сервера. Поля нет — вид неизвестен
   * (клиенты старше поля), и части условия о виде НЕ выполняются
   */
  kinds: z.array(z.enum(TRIGGER_ATTACK_KINDS)).max(MAX_ATTACK_KINDS).optional(),
  /** Характеристика, которой считается атака, — для «атака Силой» */
  ability: z.custom<AbilityType>(isAbilityType).optional(),
  /**
   * Удар из запаса бесплатных ударов («Шквал ударов») — для приёмов «Открытой
   * ладони». Поля нет — удар обычный
   */
  flurry: z.boolean().optional(),
});

/** Сколько сущностей накрывает один шаблон кнопки «При действии» */
const MAX_ACTION_TARGETS = 64;

/**
 * Zod-схема события «нажата кнопка „При действии“»: сервер выполнит её
 * срабатывания, чьи действия достаются другим.
 */
const EffectActionEventSchema = z.object({
  type: z.literal('effectAction'),
  entityId: z.string().min(1),
  effectId: z.string().min(1),
  /**
   * Кого накрыл шаблон, поставленный нажавшим. Поля нет — шаблона у кнопки
   * нет, и получатели считаются по радиусу от фишки носителя
   */
  targetIds: z.array(z.string().min(1)).max(MAX_ACTION_TARGETS).optional(),
});

/** Zod-схема события правил от клиента */
const SystemClientEventSchema = z.discriminatedUnion('type', [
  EndCastsEventSchema,
  AttackRollEventSchema,
  EffectActionEventSchema,
]);

/** Событие правил от клиента */
export type SystemClientEvent = z.infer<typeof SystemClientEventSchema>;

/**
 * Событие правил от клиента по сетевому значению.
 *
 * @param payload - то, что прислал клиент
 * @returns событие либо `null`, если форма незнакома
 */
export function parseSystemClientEvent(
  payload: unknown,
): SystemClientEvent | null {
  const parsed = SystemClientEventSchema.safeParse(payload);

  return parsed.success ? parsed.data : null;
}

/**
 * Событие «закончить касты заклинателя».
 *
 * @param casterId - заклинатель
 * @param castIds - касты
 * @returns событие для `system:client-event`
 */
export function buildEndCastsEvent(
  casterId: string,
  castIds: readonly string[],
): SystemClientEvent {
  return { type: 'endCasts', casterId, castIds: [...castIds] };
}

/** Что ещё известно о броске атаки: для условий срабатываний сервера */
export interface AttackRollEventDetails {
  /** Вид атаки: рукопашная или дальнобойная, оружием или безоружная */
  kinds?: readonly TriggerAttackKind[];
  /** Характеристика, которой считается атака */
  ability?: AbilityType;
  /** Удар из запаса бесплатных ударов («Шквал ударов») */
  flurry?: boolean;
}

/**
 * Событие «бросок атаки состоялся»: сервер выполнит срабатывания атаки со
 * спасброском, уроном и действиями другой стороне.
 *
 * @param attackerId - атакующий
 * @param targetIds - цели
 * @param rollMode - режим броска
 * @param landed - попал ли бросок; не задано — к этому времени неизвестно
 * @param critical - попадание критическое; пишется только у попавшего броска
 * @param sneakAttack - в урон вошли кости Скрытой атаки; пишется только у
 *   попавшего броска
 * @param details - вид атаки, её характеристика и удар из запаса; пустое не
 *   пишется
 * @returns событие для `system:client-event`
 */
export function buildAttackRollEvent(
  attackerId: string,
  targetIds: readonly string[],
  rollMode: AttackRollMode,
  landed?: boolean,
  critical = false,
  sneakAttack = false,
  details: AttackRollEventDetails = {},
): SystemClientEvent {
  const kinds = details.kinds ?? [];

  return {
    type: 'attackRoll',
    attackerId,
    targetIds: [...targetIds],
    rollMode,
    ...(landed === undefined ? {} : { landed }),
    ...(landed === true && critical ? { critical } : {}),
    ...(landed === true && sneakAttack ? { sneakAttack } : {}),
    ...(kinds.length > 0 ? { kinds: [...kinds] } : {}),
    ...(details.ability ? { ability: details.ability } : {}),
    ...(details.flurry === true ? { flurry: true } : {}),
  };
}

/**
 * Событие «нажата кнопка „При действии“»: сервер выполнит срабатывания, чьи
 * действия достаются другим (всем в радиусе, под шаблоном, наложившему).
 *
 * @param entityId - носитель эффекта
 * @param effectId - эффект с кнопкой
 * @param targetIds - кого накрыл шаблон; нет — получатели по радиусу
 * @returns событие для `system:client-event`
 */
export function buildEffectActionEvent(
  entityId: string,
  effectId: string,
  targetIds?: readonly string[],
): SystemClientEvent {
  return {
    type: 'effectAction',
    entityId,
    effectId,
    ...(targetIds ? { targetIds: [...targetIds] } : {}),
  };
}
