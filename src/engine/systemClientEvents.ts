/**
 * События правил, которые случаются на клиенте и уходят на сервер ядром
 * (`system:client-event`): «прервать концентрацию», бросок атаки, каст, кнопка
 * «При действии», включение эффекта и отдых, чьи срабатывания бросают кости.
 * Форма одна на клиент и сервер; сервер проверяет её Zod-ом — событие пришло
 * по сети.
 */

import type { AttackRollMode } from './attackUtils.js';
import type { SelfTriggerAnswers } from './effectTriggerRunner.js';
import type { ScenePosition } from './forcedMovement.js';
import type { RestType } from './restEngine.js';
import type { TriggerAttackKind } from './triggerConditions.js';
import type { AbilityType } from './types.js';

import { z } from 'zod';

import { ATTACK_ROLL_MODES } from './attackUtils.js';
import { isAbilityType } from './consts.js';
import { TRIGGER_ATTACK_KINDS } from './triggerConditions.js';

/** Самый длинный ключ внутри события: срабатывание, вариант, платёж */
const MAX_EVENT_KEY_LENGTH = 300;

/** Сколько вариантов цены выбирают за один раз */
const MAX_EVENT_PAY_PICKS = 32;

/** Сколько ответов владельца несёт одно событие отдыха */
const MAX_REST_ANSWERS = 64;

/** Ключ внутри события */
const EventKeySchema = z.string().min(1).max(MAX_EVENT_KEY_LENGTH);

/** Выбранные варианты цены */
const PayPicksSchema = z.array(EventKeySchema).max(MAX_EVENT_PAY_PICKS);

/**
 * Срабатывания остаются на самом носителе: сервер выполнит их, не давая
 * дотянуться до других и до карты. Только такое событие идёт на паузе
 */
const SelfOnlySchema = z.literal(true).optional();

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
  /**
   * Каст кончается отдыхом: сервер снимает эффекты, а срабатывания «когда
   * заклинание заканчивается» у других не будит — им нечего делать спустя час,
   * а на паузе они могли бы ранить чужих. Только такое событие идёт на паузе.
   *
   * Стоит ли игра на паузе, событию неизвестно, поэтому вне её признак действует
   * так же: самодельный клиент может закончить СВОЙ каст без последствий его
   * конца. Сделать чужим что-то сверх обычного конца каста он этим не может
   */
  onRest: z.literal(true).optional(),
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

/** Точка на карте, координаты сцены: только конечные числа */
const ScenePointSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
});

/** Сколько сущностей накрывает один шаблон кнопки «При действии» */
const MAX_ACTION_TARGETS = 64;

/**
 * Zod-схема события «нажата кнопка „При действии“»: сервер выполнит её
 * срабатывания — на самом носителе либо те, чьи действия достаются другим.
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
  /**
   * Срабатывания на самом носителе. Уходят отдельным событием раньше
   * остальных: шаблон для других ещё ставят, а своё уже случилось
   */
  own: z.literal(true).optional(),
  /** Чем владелец платит за срабатывание на себе; нет — выбора не было */
  payPickIds: PayPicksSchema.optional(),
  /**
   * Куда нажавший переносит зону своего каста, координаты сцены. Поля нет —
   * точку не спрашивали, и зона стоит. Предел расстояния считает сервер
   */
  areaPoint: ScenePointSchema.optional(),
});

/**
 * Zod-схема события «эффект включили»: сервер бросит кости его срабатываний
 * «при включении». Само включение к этому времени уже записано.
 */
const EffectActivatedEventSchema = z.object({
  type: z.literal('effectActivated'),
  entityId: z.string().min(1),
  effectId: z.string().min(1),
  /** Предмет, чей эффект включили; нет — эффект лежит на самой сущности */
  itemId: z.string().min(1).optional(),
  selfOnly: SelfOnlySchema,
});

/**
 * Zod-схема события «отдых записан»: сервер бросит кости срабатываний «после
 * отдыха». Согласие и выбор цены владелец дал заранее.
 */
const RestEventSchema = z.object({
  type: z.literal('rest'),
  entityId: z.string().min(1),
  restType: z.enum(['short', 'long']),
  answers: z
    .array(
      z.object({
        key: EventKeySchema,
        pickIds: PayPicksSchema,
        variantId: EventKeySchema.optional(),
        missed: z.literal(true).optional(),
      }),
    )
    .max(MAX_REST_ANSWERS),
  selfOnly: SelfOnlySchema,
});

/**
 * Zod-схема события «носитель наложил заклинание»: сервер выполнит его
 * срабатывания каста с шансом и костями.
 */
const SpellCastEventSchema = z.object({
  type: z.literal('spellCast'),
  casterId: z.string().min(1),
  /** У заклинания был вербальный компонент */
  verbal: z.boolean(),
});

/** Zod-схема события правил от клиента */
const SystemClientEventSchema = z.discriminatedUnion('type', [
  EndCastsEventSchema,
  AttackRollEventSchema,
  EffectActionEventSchema,
  EffectActivatedEventSchema,
  RestEventSchema,
  SpellCastEventSchema,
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
 * Кто действует в событии: атакующий, заклинатель, носитель эффекта,
 * отдохнувший. От его имени подписываются сообщения чата о том, что событие
 * наделало.
 *
 * @param payload - событие, пришедшее по сети
 * @returns id сущности либо `undefined`, если форма незнакома
 */
export function resolveClientEventActorId(
  payload: unknown,
): string | undefined {
  const event = parseSystemClientEvent(payload);

  if (!event) {
    return undefined;
  }

  switch (event.type) {
    case 'attackRoll':
      return event.attackerId;
    case 'endCasts':
    case 'spellCast':
      return event.casterId;
    default:
      return event.entityId;
  }
}

/**
 * Можно ли выполнить событие на паузе: отдых и включение эффекта, которые
 * ничего не делают другим. Бросок атаки, каст, кнопка «При действии» и обычный
 * конец концентрации ждут.
 *
 * Отвечает по одному событию — одинаково на сервере и на клиенте. Верить
 * признакам `selfOnly` и `onRest` можно: их исполняет сам сервер, и событие с
 * ними до чужих не дотягивается, кто бы его ни прислал.
 *
 * @param payload - событие, пришедшее по сети
 * @returns `true`, если пауза его не держит
 */
export function isSystemClientEventAllowedOnPause(payload: unknown): boolean {
  const event = parseSystemClientEvent(payload);

  switch (event?.type) {
    case 'rest':
    case 'effectActivated':
      return event.selfOnly === true;
    case 'endCasts':
      return event.onRest === true;
    default:
      return false;
  }
}

/**
 * Событие «закончить касты заклинателя».
 *
 * @param casterId - заклинатель
 * @param castIds - касты
 * @param onRest - касты кончаются отдыхом на паузе
 * @returns событие для `system:client-event`
 */
export function buildEndCastsEvent(
  casterId: string,
  castIds: readonly string[],
  onRest = false,
): SystemClientEvent {
  return {
    type: 'endCasts',
    casterId,
    castIds: [...castIds],
    ...(onRest ? { onRest } : {}),
  };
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
 * действия достаются другим (всем в радиусе, под шаблоном, наложившему) или
 * переносят зону в выбранную точку.
 *
 * @param entityId - носитель эффекта
 * @param effectId - эффект с кнопкой
 * @param targetIds - кого накрыл шаблон; нет — получатели по радиусу
 * @param areaPoint - куда переносят зону; нет — точку не спрашивали
 * @returns событие для `system:client-event`
 */
export function buildEffectActionEvent(
  entityId: string,
  effectId: string,
  targetIds?: readonly string[],
  areaPoint?: ScenePosition,
): SystemClientEvent {
  return {
    type: 'effectAction',
    entityId,
    effectId,
    ...(targetIds ? { targetIds: [...targetIds] } : {}),
    ...(areaPoint ? { areaPoint: { x: areaPoint.x, y: areaPoint.y } } : {}),
  };
}

/**
 * Событие «нажата кнопка „При действии“» для срабатываний на самом носителе:
 * кости урона, лечения, спасброска и шанса бросает сервер.
 *
 * @param entityId - носитель эффекта
 * @param effectId - эффект с кнопкой
 * @param payPickIds - выбранные варианты цены; нет — выбора не было
 * @returns событие для `system:client-event`
 */
export function buildOwnEffectActionEvent(
  entityId: string,
  effectId: string,
  payPickIds?: ReadonlySet<string>,
): SystemClientEvent {
  return {
    type: 'effectAction',
    entityId,
    effectId,
    own: true,
    ...(payPickIds ? { payPickIds: [...payPickIds] } : {}),
  };
}

/**
 * Событие «эффект включили»: сервер выполнит его срабатывания «при включении».
 *
 * @param entityId - носитель
 * @param effectId - включённый эффект
 * @param itemId - предмет, чей эффект включили; нет — эффект самой сущности
 * @param selfOnly - срабатывания остаются на носителе: событие идёт на паузе
 * @returns событие для `system:client-event`
 */
export function buildEffectActivatedEvent(
  entityId: string,
  effectId: string,
  itemId?: string,
  selfOnly = false,
): SystemClientEvent {
  return {
    type: 'effectActivated',
    entityId,
    effectId,
    ...(itemId === undefined ? {} : { itemId }),
    ...(selfOnly ? { selfOnly } : {}),
  };
}

/**
 * Событие «отдых записан»: сервер выполнит срабатывания «после отдыха».
 *
 * @param entityId - кто отдохнул
 * @param restType - вид отдыха
 * @param answers - ответы владельца на вопросы срабатываний
 * @param selfOnly - срабатывания остаются на носителе: событие идёт на паузе
 * @returns событие для `system:client-event`
 */
export function buildRestEvent(
  entityId: string,
  restType: RestType,
  answers: SelfTriggerAnswers,
  selfOnly = false,
): SystemClientEvent {
  return {
    type: 'rest',
    entityId,
    restType,
    answers: [...answers].map(([key, answer]) => ({
      key,
      pickIds: [...answer.pickIds],
      ...(answer.variantId === undefined
        ? {}
        : { variantId: answer.variantId }),
      ...(answer.missed ? { missed: true } : {}),
    })),
    ...(selfOnly ? { selfOnly } : {}),
  };
}

/**
 * Событие «носитель наложил заклинание»: сервер выполнит срабатывания каста с
 * шансом и костями.
 *
 * @param casterId - заклинатель
 * @param verbal - был ли вербальный компонент
 * @returns событие для `system:client-event`
 */
export function buildSpellCastEvent(
  casterId: string,
  verbal: boolean,
): SystemClientEvent {
  return { type: 'spellCast', casterId, verbal };
}
