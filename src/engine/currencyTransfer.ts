/**
 * Монеты сущности для хранилищ хоста: номиналы, чтение кошелька, взять и
 * отдать монеты.
 *
 * Хост кладёт монеты в сундуки и мешки, но сами монеты знает система: какие
 * бывают (мм, см, эм, зм, пм) и где лежат у сущности (поле `currency`).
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

import {
  CURRENCY_AMOUNT_MAX,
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

/** Пустой кошелёк */
const EMPTY_CURRENCY: DnDCurrency = { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 };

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
 * Количество монет номинала в записи: только целое неотрицательное, иначе 0
 * (запись старого мира или правленная руками).
 *
 * @param currency - поле `currency` сущности в неизвестной форме
 * @param denomination - номинал
 * @returns количество
 */
function readCoin(currency: unknown, denomination: CurrencyType): number {
  if (
    currency === null
    || typeof currency !== 'object'
    || !(denomination in currency)
  ) {
    return 0;
  }

  const amount: unknown = Reflect.get(currency, denomination);

  return typeof amount === 'number' && Number.isInteger(amount) && amount > 0
    ? amount
    : 0;
}

/**
 * Кошелёк сущности с инвентарём; нет поля — пустой.
 *
 * @param entity - сущность
 * @returns монеты по всем номиналам
 */
function readCurrency(entity: SceneEntity): DnDCurrency {
  const currency: unknown =
    'currency' in entity ? entity.currency : EMPTY_CURRENCY;

  return {
    cp: readCoin(currency, 'cp'),
    sp: readCoin(currency, 'sp'),
    ep: readCoin(currency, 'ep'),
    gp: readCoin(currency, 'gp'),
    pp: readCoin(currency, 'pp'),
  };
}

/**
 * Применяет изменение к кошельку: каждый номинал запроса должен быть
 * известен, целым положительным и уложиться в пределы листа.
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
  const next: DnDCurrency = { ...current };

  for (const [denomination, amount] of Object.entries(amounts)) {
    if (
      !isCurrencyType(denomination)
      || !Number.isInteger(amount)
      || amount <= 0
    ) {
      return null;
    }

    const total = next[denomination] + sign * amount;

    if (total < 0 || total > CURRENCY_AMOUNT_MAX) {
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

  if (!currency) {
    return null;
  }

  // Через переменную: у нейтрального `SceneEntity` хоста поля `currency` нет,
  // а у сущности системы — есть
  const updated = { ...entity, currency };

  return updated;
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

  if (!currency) {
    return null;
  }

  // Через переменную: у нейтрального `SceneEntity` хоста поля `currency` нет,
  // а у сущности системы — есть
  const updated = { ...entity, currency };

  return updated;
}
