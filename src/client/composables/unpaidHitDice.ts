/**
 * Кости цены, которые бросили, но ещё не оплатили. Действие могло не состояться:
 * сервер отказал следующим кубикам, окно закрыли, началась пауза. То же действие
 * с той же ценой получит эти же кости — иначе неудачный бросок отменяли бы
 * закрытием окна.
 *
 * Выпавшее лежит и в хранилище браузера: перезагрузка страницы кости не
 * перебрасывает. Хранилище закрыто (частное окно) — помнит только вкладка.
 *
 * @module client/composables/unpaidHitDice
 */

import type { DiceFormulaTerm } from '@vtt/shared/system/dnd.js';

import type { ServerDiceGroups } from './serverDice';

import { z } from 'zod';

import { useWorldStore } from '@/stores/worldStore';

import { createDiceGroups } from './serverDice';

/** Ключ хранилища браузера */
const UNPAID_HIT_DICE_STORAGE_KEY = 'dnd5e:unpaid-hit-dice';

/**
 * Сколько бросков хранится, не больше: действие могли так и не повторить, и
 * старые записи иначе копились бы вечно
 */
const MAX_STORED_ROLLS = 100;

/** Выпавшее в хранилище: его могла записать другая версия или сам человек */
const StoredDiceSchema = z.object({
  values: z.array(z.number().min(0).lt(1)).min(1),
  serverRollIds: z.array(z.string()).optional(),
});

/** Всё хранилище: негодная запись соседних не портит */
const StoredRollsSchema = z.record(
  z.string(),
  StoredDiceSchema.nullable().catch(null),
);

/** Выпавшее в том виде, в каком оно лежит в хранилище */
type StoredDice = z.infer<typeof StoredDiceSchema>;

/** Броски этой вкладки, в том числе ещё летящие */
const unpaidRolls = new Map<string, Promise<ServerDiceGroups>>();

/**
 * Читает неоплаченные броски из хранилища браузера.
 *
 * @returns броски по ключам в порядке записи
 */
function readStoredRolls(): Map<string, StoredDice> {
  try {
    const stored = StoredRollsSchema.parse(
      JSON.parse(
        window.localStorage.getItem(UNPAID_HIT_DICE_STORAGE_KEY) ?? '{}',
      ),
    );

    return new Map(
      Object.entries(stored).flatMap(([key, dice]) =>
        dice ? [[key, dice] as const] : [],
      ),
    );
  } catch {
    // Хранилище закрыто или испорчено — помним только в этой вкладке
    return new Map();
  }
}

/**
 * Записывает неоплаченные броски в хранилище браузера, самые новые.
 *
 * @param rolls - броски по ключам
 */
function writeStoredRolls(rolls: ReadonlyMap<string, StoredDice>): void {
  try {
    window.localStorage.setItem(
      UNPAID_HIT_DICE_STORAGE_KEY,
      JSON.stringify(Object.fromEntries([...rolls].slice(-MAX_STORED_ROLLS))),
    );
  } catch {
    // Хранилище закрыто или переполнено — кости помнит вкладка
  }
}

/**
 * Ключ броска в пределах мира: у копии мира те же id персонажей.
 *
 * @param key - ключ костей цены
 * @returns ключ с миром
 */
function scopeToWorld(key: string): string {
  return JSON.stringify([useWorldStore().currentWorld?.id ?? null, key]);
}

/**
 * Бросает кости цены. Уже выпавшие и не оплаченные не перебрасываются.
 *
 * @param key - ключ костей: кто платит, за что, чем и какими костями
 * @param hitDice - кости: запись хранилища с другим их числом не годится
 * @param roll - бросок
 * @returns выпавшее; один и тот же промис, пока кости не оплачены
 * @throws RollRefusedError - сервер отказал: запоминать нечего
 */
export function rollUnpaidHitDice(
  key: string,
  hitDice: readonly DiceFormulaTerm[],
  roll: () => Promise<ServerDiceGroups>,
): Promise<ServerDiceGroups> {
  const scopedKey = scopeToWorld(key);
  const known = unpaidRolls.get(scopedKey);

  if (known) {
    return known;
  }

  const diceCount = hitDice.reduce((total, { count }) => total + count, 0);
  const stored = readStoredRolls().get(scopedKey);

  const rolling =
    stored?.values.length === diceCount
      ? Promise.resolve(createDiceGroups(stored.values, stored.serverRollIds))
      : roll().then((dice) => {
          const { values, serverRollIds } = dice;

          writeStoredRolls(
            readStoredRolls().set(scopedKey, {
              values: [...values],
              ...(serverRollIds ? { serverRollIds } : {}),
            }),
          );

          return dice;
        });

  unpaidRolls.set(scopedKey, rolling);

  rolling.catch(() => {
    unpaidRolls.delete(scopedKey);
  });

  return rolling;
}

/**
 * Ждёт ли ещё оплаты именно этот бросок: им мог заплатить другой такой же каст.
 *
 * @param key - ключ костей
 * @param rolling - бросок, полученный от {@link rollUnpaidHitDice}
 * @returns `true`, если им ещё можно платить
 */
export function isHitDiceUnpaid(
  key: string,
  rolling: Promise<ServerDiceGroups>,
): boolean {
  return unpaidRolls.get(scopeToWorld(key)) === rolling;
}

/**
 * Забывает оплаченные кости: следующее такое же действие бросит новые.
 *
 * @param key - ключ костей
 */
export function forgetPaidHitDice(key: string): void {
  const scopedKey = scopeToWorld(key);
  const stored = readStoredRolls();

  unpaidRolls.delete(scopedKey);

  if (stored.delete(scopedKey)) {
    writeStoredRolls(stored);
  }
}
