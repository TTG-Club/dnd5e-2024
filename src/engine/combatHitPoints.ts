/**
 * Хиты в боевом снимке: изменение, которое посчитал клиент, поверх хитов
 * сервера.
 *
 * Клиент считает от своей копии цели. Между копией и записью сервер мог нанести
 * урон сам: каст сменил концентрацию, «Полёт» кончился, и летящий упал. Числа
 * снимка вернули бы хиты до падения. Поэтому снимок несёт и хиты основы: по ним
 * видно, что сделал именно этот снимок.
 *
 * Два снимка от одной основы складываются, а не считаются дважды: каждый несёт
 * только своё изменение, и стор до ответа сервера хитов не меняет. Временные
 * хиты не складываются по правилам — из двух прибавок остаётся большая.
 */

import type { DamageHit, DamageHitLoss } from './damageHits.js';

import { z } from 'zod';

import { describeHitLoss } from './damageHits.js';
import { applyHpChange } from './damageUtils.js';

/** Текущие и временные хиты */
export interface CombatHitPoints {
  current: number;
  temp: number;
}

/** Zod-схема хитов основы из боевого снимка клиента */
export const CombatHitPointsSchema = z.object({
  current: z.number().finite(),
  temp: z.number().finite(),
});

/** Хиты снимка: итог клиента, основа и удары */
export interface SnapshotHitPoints extends CombatHitPoints {
  /** Хиты, от которых клиент считал; нет — старый клиент */
  base?: CombatHitPoints;
  /** Удары снимка */
  hits: readonly DamageHit[];
}

/** Хиты, которые лягут на сервере, и удары, как они легли */
export interface SettledHitPoints extends CombatHitPoints {
  hits: readonly DamageHit[];
}

/** Урон, который лёг на хиты */
export interface LandedHit extends CombatHitPoints {
  /** Сила удара по этим хитам */
  loss: DamageHitLoss;
}

/**
 * Снимает урон с хитов: сперва временные, потом текущие, не ниже нуля и не
 * выше максимума — тем же расчётом, что карточка урона.
 *
 * @param hitPoints - хиты до удара
 * @param damage - урон после защит
 * @param maxHp - максимум хитов; нет — хиты сверх максимума не срезаются
 * @returns хиты после удара и его сила
 */
export function landHit(
  hitPoints: CombatHitPoints,
  damage: number,
  maxHp: number = Number.POSITIVE_INFINITY,
): LandedHit {
  const change = applyHpChange({
    hpBefore: hitPoints.current,
    maxHp,
    tempBefore: hitPoints.temp,
    damage,
    heal: 0,
  });

  return {
    current: change.hpAfter,
    temp: change.tempAfter,
    loss: describeHitLoss({
      ...change,
      hpBefore: hitPoints.current,
      tempBefore: hitPoints.temp,
      damage,
    }),
  };
}

/**
 * Урон ударов снимка целиком — если хиты изменили только они. Лечение или
 * временные хиты в том же снимке, как и удар старого клиента без полного урона,
 * по ударам не восстановить.
 *
 * @param snapshot - хиты снимка, целые
 * @param base - хиты основы
 * @param maxHp - максимум хитов
 * @returns урон по ударам; `null` — хиты изменили не только удары
 */
function listPureDamage(
  snapshot: SnapshotHitPoints,
  base: CombatHitPoints,
  maxHp: number,
): number[] | null {
  const damages = snapshot.hits.flatMap((hit) => hit.taken ?? []);

  if (damages.length === 0 || damages.length !== snapshot.hits.length) {
    return null;
  }

  const replayed = damages.reduce<CombatHitPoints>(
    (hitPoints, damage) => landHit(hitPoints, damage, maxHp),
    base,
  );

  // Урон бывает дробным, а хиты снимка — уже целые
  return Math.trunc(replayed.current) === snapshot.current
    && Math.trunc(replayed.temp) === snapshot.temp
    ? damages
    : null;
}

/**
 * Временные хиты сервера после изменения клиента. Прибавка не складывается с
 * тем, что уже есть: берётся большее.
 *
 * @param server - временные хиты сервера
 * @param base - временные хиты основы
 * @param next - временные хиты снимка
 * @returns временные хиты
 */
function shiftTempHitPoints(
  server: number,
  base: number,
  next: number,
): number {
  return next > base
    ? Math.max(server, next)
    : Math.max(0, server - (base - next));
}

/**
 * Хиты, которые лягут на сервере.
 *
 * - Основы нет (старый клиент) — числа снимка.
 * - Хиты изменили только удары — удары наносятся хитам сервера заново: его
 *   временные хиты примут своё, а остаток сверх нуля считается от того, что у
 *   цели было на самом деле.
 * - Иначе — разница «основа → снимок»; не менялось — остаются хиты сервера.
 *
 * @param server - хиты сервера
 * @param maxHp - максимум хитов на сервере
 * @param snapshot - хиты снимка
 * @returns хиты в границах и удары
 */
export function settleSnapshotHitPoints(
  server: CombatHitPoints,
  maxHp: number,
  snapshot: SnapshotHitPoints,
): SettledHitPoints {
  const { base, hits } = snapshot;

  /** Текущие хиты — от нуля до максимума сервера */
  const clampCurrent = (current: number): number =>
    Math.max(0, Math.min(maxHp, current));

  if (!base) {
    return {
      current: clampCurrent(snapshot.current),
      temp: Math.max(0, snapshot.temp),
      hits,
    };
  }

  const damages = listPureDamage(snapshot, base, maxHp);

  if (!damages) {
    return {
      // Не менялось — остаются хиты сервера, даже вписанные сверх максимума
      current:
        snapshot.current === base.current
          ? server.current
          : clampCurrent(server.current + snapshot.current - base.current),
      temp: shiftTempHitPoints(server.temp, base.temp, snapshot.temp),
      hits,
    };
  }

  // Хиты сверх максимума удар снимает первыми: срез до ударов отнял бы их дважды
  let hitPoints: CombatHitPoints = server;

  const landedHits = hits.map((hit, index): DamageHit => {
    const { loss, ...after } = landHit(hitPoints, damages[index] ?? 0, maxHp);

    const hpBefore = hitPoints.current;

    hitPoints = after;

    return { ...hit, ...loss, hpBefore };
  });

  return {
    current: Math.trunc(hitPoints.current),
    temp: Math.trunc(hitPoints.temp),
    hits: landedHits,
  };
}

/** Доля одного попадания в уроне по цели */
export interface StrikeShare {
  /** Урон попадания после защит */
  damage: number;
  /** Критическое ли оно */
  critical: boolean;
}

/**
 * Удары серии попаданий, нанесённых одним изменением хитов: каждое попадание —
 * отдельная атака. Сумма урона ударов равна общему урону: округление и вычеты
 * достаются тому попаданию, на котором пришлись.
 *
 * @param hitPoints - хиты цели до серии
 * @param total - общий урон серии после защит
 * @param strikes - попадания по порядку
 * @returns сила и крит каждого удара
 */
export function splitStrikes(
  hitPoints: CombatHitPoints,
  total: number,
  strikes: readonly StrikeShare[],
): (DamageHitLoss & Pick<DamageHit, 'critical'>)[] {
  let current = hitPoints;
  let sum = 0;
  let dealt = 0;

  return strikes.map(({ damage, critical }, index) => {
    sum += damage;

    // Последнему попаданию — всё, что осталось от общего урона
    const reached =
      index === strikes.length - 1
        ? total
        : Math.max(dealt, Math.min(total, sum));

    const { loss, ...after } = landHit(current, reached - dealt);

    current = after;
    dealt = reached;

    return { ...loss, critical };
  });
}
