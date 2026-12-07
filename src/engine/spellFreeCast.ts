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
 * Ключи счётчиков, за счёт которых заклинание листа накладывается без ячейки,
 * в порядке очереди: своя связь записи, затем данные чужими выдачами — в
 * порядке выдачи. Повторы убраны.
 *
 * @param spell - заклинание листа
 * @returns ключи счётчиков; пусто — только ячейками
 */
export function listSpellFreeCastCounters(
  spell: Pick<Spell, 'freeCastCounter' | 'borrowedFreeCast'>,
): string[] {
  const keys = [
    spell.freeCastCounter,
    ...(spell.borrowedFreeCast ?? []).map((link) => link.counterKey),
  ].filter((key): key is string => Boolean(key));

  return [...new Set(keys)];
}

/**
 * Можно ли сейчас наложить заклинание без ячейки: у заклинания листа есть
 * связь с ресурсом, ресурс на листе есть и не пуст.
 *
 * Связей несколько (два источника выдали одно заклинание с разными
 * ресурсами) — предлагается первая непустая по очереди
 * {@link listSpellFreeCastCounters}: потрачена первая — следующее наложение
 * берёт вторую. Ни одна связь не теряется.
 *
 * @param caster - заклинатель
 * @param spell - заклинание листа
 * @returns ресурс с остатком либо `null`, если варианта «без ячейки» нет
 */
export function resolveSpellFreeCast(
  caster: DnDActor,
  spell: Pick<Spell, 'freeCastCounter' | 'borrowedFreeCast'>,
): SpellFreeCast | null {
  const counters = caster.system?.classCounters ?? [];

  for (const counterKey of listSpellFreeCastCounters(spell)) {
    const counter = counters.find((entry) => entry.counterKey === counterKey);

    if (counter && counter.current > 0) {
      return {
        counterKey,
        name: counter.name || counterKey,
        current: counter.current,
        max: resolveCounterMax(caster, counter),
      };
    }
  }

  return null;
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
