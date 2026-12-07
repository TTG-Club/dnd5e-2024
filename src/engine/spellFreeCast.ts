/**
 * Наложение заклинания без ячейки за счёт ресурса листа — общий механизм
 * выдачи заклинаний записями: «раз в долгий отдых без траты ячейки».
 *
 * Связь кладёт выдача записи (`GrantedSpellRef.freeCastCounter` →
 * `Spell.freeCastCounter` на листе), а сколько раз и когда возвращается,
 * задаёт сам счётчик листа: его максимум и правила отдыха. Наложенное так
 * заклинание идёт базовым кругом, ячейку не тратит, а тратит единицу
 * счётчика. Пустой счётчик варианта «без ячейки» не даёт.
 */

import type { DnDActor, Spell } from './dndEntities.js';
import type { DnDActorSystem } from './types.js';

import { resolveCounterMax } from './counterResource.js';

/** Наложение без ячейки, доступное сейчас */
export interface SpellFreeCast {
  /** Ключ счётчика листа */
  counterKey: string;
  /** Название счётчика, как на листе */
  name: string;
  /** Сколько осталось */
  current: number;
  /** Максимум счётчика */
  max: number;
}

/**
 * Можно ли сейчас наложить заклинание без ячейки: у заклинания листа есть
 * связь с ресурсом, ресурс на листе есть и не пуст.
 *
 * @param caster - заклинатель
 * @param spell - заклинание листа
 * @returns ресурс с остатком либо `null`, если варианта «без ячейки» нет
 */
export function resolveSpellFreeCast(
  caster: DnDActor,
  spell: Pick<Spell, 'freeCastCounter'>,
): SpellFreeCast | null {
  const counterKey = spell.freeCastCounter;

  if (!counterKey) {
    return null;
  }

  const counter = (caster.system?.classCounters ?? []).find(
    (entry) => entry.counterKey === counterKey,
  );

  if (!counter || counter.current <= 0) {
    return null;
  }

  return {
    counterKey,
    name: counter.name || counterKey,
    current: counter.current,
    max: resolveCounterMax(caster, counter),
  };
}

/**
 * Лист после наложения без ячейки: единица счётчика потрачена. Исходный лист
 * не меняется.
 *
 * @param system - лист заклинателя
 * @param counterKey - ключ счётчика
 * @returns новый лист; счётчика нет — тот же
 */
export function withSpentFreeCast(
  system: DnDActorSystem,
  counterKey: string,
): DnDActorSystem {
  const counters = system.classCounters ?? [];

  if (!counters.some((counter) => counter.counterKey === counterKey)) {
    return system;
  }

  return {
    ...system,
    classCounters: counters.map((counter) =>
      counter.counterKey === counterKey
        ? { ...counter, current: Math.max(0, counter.current - 1) }
        : counter,
    ),
  };
}
