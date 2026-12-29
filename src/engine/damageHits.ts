/**
 * Удары для событий урона: что знает о каждом ударе клиент (типы, крит, кто
 * бил) и как оно едет на сервер в боевом снимке.
 *
 * Модуль без правил: его пишут применение урона (`damageApplication.ts`) и
 * снимок боевого состояния, а читают события урона (`effectDamageEvents.ts`).
 */

import type { DnDSceneEntity } from './dndEntities.js';
import type { TriggerDamageData } from './triggerConditions.js';
import type { TurnDamageOutcome } from './turnEffects.js';

import { z } from 'zod';

import { parseEachValid } from './lenientParse.js';

/** Удар: урон события, его типы, крит и кто бил */
export interface DamageHit extends TriggerDamageData {
  /** Кто нанёс урон — другая сторона события */
  sourceId?: string;
  /**
   * Урон после защит без того, что приняли временные хиты, и без среза нулём:
   * у лежащего на нуле потеря хитов — ноль, а спасброскам от смерти нужен сам
   * урон. Нет поля — равен `amount`
   */
  dealt?: number;
  /**
   * Хиты цели прямо перед этим уроном. Знает только сервер о своём уроне:
   * удар из снимка клиента поля не несёт
   */
  hpBefore?: number;
  /**
   * Действие, которым нанесён удар: один бросок атаки, один каст. По нему
   * событие «носитель нанёс урон» срабатывает у нанёсшего один раз на
   * действие, сколько бы целей оно ни задело. Нет поля — действие неизвестно
   */
  actionId?: string;
}

/** Сколько ударов принимает один боевой снимок */
const MAX_DAMAGE_HITS = 16;

/** Сколько типов урона у одного удара */
const MAX_DAMAGE_HIT_TYPES = 8;

/** Самый длинный ключ действия удара */
const MAX_ACTION_ID_LENGTH = 200;

/** Действие удара: пустое или слишком длинное значение отбрасывается */
const ActionIdSchema = z
  .string()
  .min(1)
  .max(MAX_ACTION_ID_LENGTH)
  .optional()
  .catch(undefined);

/** Zod-схема удара из боевого снимка клиента */
const DamageHitSchema = z.object({
  amount: z.number().finite().nonnegative(),
  types: z.array(z.string().min(1)).max(MAX_DAMAGE_HIT_TYPES).catch([]),
  critical: z.boolean().catch(false),
  sourceId: z.string().min(1).optional().catch(undefined),
  dealt: z.number().finite().nonnegative().optional().catch(undefined),
  taken: z.number().finite().nonnegative().optional().catch(undefined),
  actionId: ActionIdSchema,
});

/**
 * Удары из боевого снимка. Снимок пришёл по сети: негодный удар выбрасывается
 * один, лишние сверх предела — тоже.
 *
 * @param value - поле `damage` снимка
 * @returns удары
 */
export function parseDamageHits(value: unknown): DamageHit[] {
  return parseEachValid(DamageHitSchema, value).slice(0, MAX_DAMAGE_HITS);
}

/**
 * Удары, записанные в копию сущности до отправки. Ключ — сама копия: клиент
 * клонирует цель на каждый удар, и запись живёт ровно столько, сколько копия.
 */
const recordedHits = new WeakMap<DnDSceneEntity, DamageHit[]>();

/** Хиты цели вокруг удара и сам урон после защит */
export interface HitPointsAroundHit {
  hpBefore: number;
  tempBefore: number;
  hpAfter: number;
  tempAfter: number;
  /** Сколько урона приняли временные хиты */
  tempAbsorbed: number;
  /** Урон после защит */
  damage: number;
}

/** Сила удара: потеря хитов, урон по хитам и урон целиком */
export type DamageHitLoss = Required<
  Pick<DamageHit, 'amount' | 'dealt' | 'taken'>
>;

/**
 * Сила удара по хитам цели. Урон по хитам (`dealt`) считается без того, что
 * приняли временные: на нуле хитов потеря — ноль, а спасброски от смерти
 * считают удар.
 *
 * @param change - хиты вокруг удара
 * @returns поля удара
 */
export function describeHitLoss(change: HitPointsAroundHit): DamageHitLoss {
  const taken = Math.max(0, change.damage);

  return {
    // Хиты сверх максимума срезаются вместе с ударом, но это не его урон
    amount: Math.min(
      taken,
      change.hpBefore + change.tempBefore - change.hpAfter - change.tempAfter,
    ),
    dealt: Math.max(0, taken - change.tempAbsorbed),
    taken,
  };
}

/**
 * Записывает удар в копию сущности: боевой снимок увезёт его на сервер. Урон
 * по хитам обязателен: без него удар по лежащему на нуле не ушёл бы вовсе.
 *
 * @param entity - копия цели, в которую уже записан урон
 * @param hit - удар
 */
export function recordDamageHit(
  entity: DnDSceneEntity,
  hit: DamageHit & Pick<DamageHitLoss, 'dealt'>,
): void {
  if (hit.amount <= 0 && hit.dealt <= 0) {
    return;
  }

  recordedHits.set(entity, [...(recordedHits.get(entity) ?? []), hit]);
}

/**
 * Удары, записанные в копию сущности.
 *
 * @param entity - копия цели
 * @returns удары по порядку
 */
export function readDamageHits(entity: DnDSceneEntity): readonly DamageHit[] {
  return recordedHits.get(entity) ?? [];
}

/**
 * Удары снимка, урезанные до того, что сущность действительно потеряла.
 * Снимок пришёл от клиента: удар больше потери поднял бы Сл концентрации, а
 * удар без потери — вызвал бы спасбросок без урона.
 *
 *
 * Весь урон удара (`taken`) больше потери бывает только у удара, опустившего
 * хиты до нуля: лишнее гасится нулём. Там он и остаётся — Сл «5 + урон»
 * («Стойкость нежити») считают от удара целиком. Пока хиты выше нуля, потеря
 * и есть весь урон, и `taken` из снимка отбрасывается.
 *
 * @param hits - удары снимка
 * @param loss - сколько хитов с временными ушло
 * @param droppedToZero - остались ли у сущности ноль хитов
 * @returns удары, чья сумма не больше потери
 */
export function clampDamageHits(
  hits: readonly DamageHit[],
  loss: number,
  droppedToZero: boolean,
): DamageHit[] {
  let remaining = Math.max(0, loss);

  return hits.flatMap((hit) => {
    const { taken, ...clamped } = hit;
    const amount = Math.min(hit.amount, remaining);

    remaining -= amount;

    if (amount <= 0) {
      return [];
    }

    return [
      droppedToZero
        ? { ...clamped, amount, taken: Math.max(taken ?? amount, amount) }
        : { ...clamped, amount },
    ];
  });
}

/**
 * Удары урона, нанесённого на сервере срабатываниями.
 *
 * @param outcomes - исходы урона
 * @returns удары
 */
export function toDamageHits(
  outcomes: readonly TurnDamageOutcome[],
): DamageHit[] {
  return outcomes.map((outcome) => ({
    amount: outcome.total,
    types: outcome.types,
    critical: false,
    ...outcome.landed,
  }));
}

/** Zod-схема подробностей удара, которые клиент передаёт в применение урона */
const DamageHitDetailsSchema = z.object({
  critical: z.boolean().catch(false),
  sourceId: z.string().min(1).optional().catch(undefined),
  /** Действие, которым нанесён удар (`DamageHit.actionId`) */
  actionId: ActionIdSchema,
  /** Типы урона, чьё сопротивление цели удар игнорирует */
  ignoredResistances: z
    .array(z.string().min(1))
    .max(MAX_DAMAGE_HIT_TYPES)
    .optional()
    .catch(undefined),
});

/** Подробности удара: крит, кто бил и какие сопротивления игнорирует */
export type DamageHitDetails = z.infer<typeof DamageHitDetailsSchema>;

/**
 * Подробности удара от вызывающего применение урона. Ядро передаёт их как
 * есть, поэтому форма проверяется: негодные — «не крит, бивший неизвестен».
 *
 * @param value - подробности удара
 * @returns крит и кто бил
 */
export function parseDamageHitDetails(value: unknown): DamageHitDetails {
  const parsed = DamageHitDetailsSchema.safeParse(value);

  return parsed.success ? parsed.data : { critical: false };
}
