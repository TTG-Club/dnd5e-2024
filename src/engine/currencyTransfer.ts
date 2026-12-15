/**
 * Монеты сущности для хранилищ хоста: номиналы, чтение кошелька, взять и
 * отдать монеты.
 *
 * Хост кладёт монеты в сундуки и мешки, но сами монеты знает система: какие
 * бывают (мм, см, эм, зм, пм) и где лежат у сущности (поле `system.currency`).
 * Кошелёк есть у всякой сущности с инвентарём ({@link hasInventory}) — у
 * персонажа и у существа одинаково; у существа без поля оно заводится при
 * первой выдаче. Размена нет: не хватает номинала — отказ.
 *
 * Функции не мутируют вход: возвращаются обновлённые копии.
 *
 * @module system/dnd/currencyTransfer
 */

import type { SceneEntity } from '@vtt/shared';

import type { CurrencyType } from './consts.js';
import type { DnDCurrency } from './types.js';

import { z } from 'zod';

import {
  CURRENCY_AMOUNT_MAX,
  CURRENCY_AMOUNT_MIN,
  CURRENCY_OPTIONS,
  isCurrencyType,
} from './consts.js';
import { hasInventory } from './entityGuards.js';

/** Монеты по номиналам, как их передаёт хост: id номинала → количество */
export type CoinAmounts = Readonly<Record<string, number>>;

/** Номинал монет для хоста (`VttSystem.getCurrencyDenominations`) */
export interface CoinDenomination {
  id: CurrencyType;
  label: string;
  abbreviation: string;
}

/**
 * Номиналы монет от мелкой к крупной — порядок строк в окне хранилища.
 *
 * @returns номиналы
 */
export function listCoinDenominations(): CoinDenomination[] {
  return CURRENCY_OPTIONS.map((option) => ({
    id: option.value,
    label: option.labelFull,
    abbreviation: option.labelShort,
  }));
}

/**
 * Количество одной монеты в кошельке сущности. Запись старого мира или
 * правленная руками может нести что угодно: не целое неотрицательное число —
 * ноль, а не отказ всего переноса.
 */
const walletCoinSchema = z
  .number()
  .int()
  .min(CURRENCY_AMOUNT_MIN)
  .max(CURRENCY_AMOUNT_MAX)
  .catch(CURRENCY_AMOUNT_MIN);

/** Кошелёк сущности (`system.currency`); нет поля или не объект — пустой */
const walletSchema = z
  .object({
    cp: walletCoinSchema,
    sp: walletCoinSchema,
    ep: walletCoinSchema,
    gp: walletCoinSchema,
    pp: walletCoinSchema,
  })
  .catch({ cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 });

/**
 * Монеты в запросе хоста: только известные номиналы и целые положительные
 * числа. Ответ хоста — внешние данные, как и всё, что приходит по сети
 */
const coinRequestSchema = z.record(
  z.string().refine(isCurrencyType),
  z.number().int().positive().max(CURRENCY_AMOUNT_MAX),
);

/**
 * Кошелёк сущности с инвентарём; нет поля — пустой.
 *
 * @param entity - сущность
 * @returns монеты по всем номиналам
 */
function readCurrency(entity: SceneEntity): DnDCurrency {
  // У персонажа и у существа кошелёк — в `system.currency`
  return walletSchema.parse(Reflect.get(entity.system, 'currency'));
}

/**
 * Копия сущности с новым кошельком в `system.currency`; остальное поле
 * `system` не трогается.
 *
 * @param entity - сущность
 * @param currency - новый кошелёк
 * @returns копия сущности
 */
function withCurrency(entity: SceneEntity, currency: DnDCurrency): SceneEntity {
  return { ...entity, system: { ...entity.system, currency } };
}

/**
 * Применяет изменение к кошельку: запрос проходит схему (известные
 * номиналы, целые положительные числа), итог укладывается в пределы листа.
 *
 * @param current - текущий кошелёк
 * @param amounts - монеты запроса
 * @param sign - `1` — добавить, `-1` — забрать
 * @returns новый кошелёк либо `null`, если запрос не тот или не хватает
 */
function applyCoins(
  current: DnDCurrency,
  amounts: CoinAmounts,
  sign: 1 | -1,
): DnDCurrency | null {
  const request = coinRequestSchema.safeParse(amounts);

  if (!request.success) {
    return null;
  }

  const next: DnDCurrency = { ...current };

  for (const [denomination, amount] of Object.entries(request.data)) {
    // Ключ уже проверен схемой; сужение типа нужно компилятору
    if (!isCurrencyType(denomination)) {
      return null;
    }

    const total = next[denomination] + sign * amount;

    if (total < CURRENCY_AMOUNT_MIN || total > CURRENCY_AMOUNT_MAX) {
      return null;
    }

    next[denomination] = total;
  }

  return next;
}

/**
 * Сколько монет у сущности — только положительные номиналы.
 *
 * @param entity - сущность
 * @returns монеты; у сущности без инвентаря — пусто
 */
export function getEntityCoins(entity: SceneEntity): Record<string, number> {
  if (!hasInventory(entity)) {
    return {};
  }

  return Object.fromEntries(
    Object.entries(readCurrency(entity)).filter(([, amount]) => amount > 0),
  );
}

/**
 * Забирает монеты у сущности.
 *
 * @param entity - сущность
 * @param amounts - сколько каких монет
 * @returns копия сущности с уменьшенным кошельком либо `null`, если кошелька
 *   нет, номинал незнаком или монет не хватает
 */
export function takeCoinsFromEntity(
  entity: SceneEntity,
  amounts: CoinAmounts,
): SceneEntity | null {
  if (!hasInventory(entity)) {
    return null;
  }

  const currency = applyCoins(readCurrency(entity), amounts, -1);

  return currency ? withCurrency(entity, currency) : null;
}

/**
 * Отдаёт монеты сущности.
 *
 * @param entity - сущность
 * @param amounts - сколько каких монет
 * @returns копия сущности с пополненным кошельком либо `null`, если кошелька
 *   нет, номинал незнаком или выйдет за предел листа
 */
export function giveCoinsToEntity(
  entity: SceneEntity,
  amounts: CoinAmounts,
): SceneEntity | null {
  if (!hasInventory(entity)) {
    return null;
  }

  const currency = applyCoins(readCurrency(entity), amounts, 1);

  return currency ? withCurrency(entity, currency) : null;
}
