/**
 * Размер существа на выбор: статблок «Средний или Маленький».
 *
 * Компендиум отдаёт такому существу первый размер в `system.size` и весь
 * список в `system.sizeOptions`. Пока список на существе есть, выбор не сделан:
 * ведущего спрашивают при переносе существа в мир и при выставлении на сцену.
 * Выбранный размер уходит в `size` и масштаб фишки, список снимается — больше
 * существо о размере не спрашивает.
 *
 * Хиты выбор не трогает: у статблока с двумя размерами хиты одни на оба.
 */

import type { DnDCreature } from './dndEntities.js';
import type { CreatureSize } from './types.js';

import { z } from 'zod';

import {
  CREATURE_SIZE_LABELS,
  CREATURE_SIZE_TO_TOKEN_SCALE,
  CREATURE_SIZES,
  isCreatureSize,
} from './consts.js';

/** Сколько размеров нужно, чтобы было из чего выбирать */
const MIN_SIZE_OPTIONS = 2;

/** Связка размеров в подписи: «Маленький или Средний» */
const SIZE_OPTIONS_SEPARATOR = ' или ';

/**
 * Список размеров из выгрузки: строки в любом регистре. Запись другого вида
 * делает негодным весь список — угадывать размер по обломку нечем.
 */
const rawSizeOptionsSchema = z.array(z.string());

/**
 * Разбирает список размеров на выбор из внешних данных.
 *
 * Нераспознанные значения и повторы отбрасываются, порядок — от меньшего к
 * большему: выгрузка отдаёт размеры в порядке источника, а кнопки выбора
 * удобнее читать по возрастанию.
 *
 * @param value - сырое значение `system.sizeOptions`
 * @returns размеры на выбор либо `undefined`, если выбирать не из чего
 */
export function normalizeCreatureSizeOptions(
  value: unknown,
): CreatureSize[] | undefined {
  const parsed = rawSizeOptionsSchema.safeParse(value);

  if (!parsed.success) {
    return undefined;
  }

  const known = new Set<string>(
    parsed.data
      .map((entry) => entry.trim().toLowerCase())
      .filter(isCreatureSize),
  );

  const options = CREATURE_SIZES.filter((size) => known.has(size));

  return options.length >= MIN_SIZE_OPTIONS ? options : undefined;
}

/**
 * Размеры, из которых существу ещё предстоит выбрать.
 *
 * @param creature - существо
 * @returns размеры на выбор; пустой список — выбирать нечего или уже выбрано
 */
export function listCreatureSizeOptions(
  creature: Pick<DnDCreature, 'system'>,
): CreatureSize[] {
  return normalizeCreatureSizeOptions(creature.system.sizeOptions) ?? [];
}

/**
 * Подпись размера существа: один размер либо «Маленький или Средний», пока
 * выбор не сделан.
 *
 * @param creature - существо
 * @returns подпись размера
 */
export function formatCreatureSizeLabel(
  creature: Pick<DnDCreature, 'system'>,
): string {
  const options = listCreatureSizeOptions(creature);

  if (options.length === 0) {
    return CREATURE_SIZE_LABELS[creature.system.size];
  }

  return options
    .map((size) => CREATURE_SIZE_LABELS[size])
    .join(SIZE_OPTIONS_SEPARATOR);
}

/**
 * Поля существа после выбора размера: размер, масштаб фишки и снятый список
 * размеров на выбор. Остальное не трогается.
 *
 * @param creature - существо
 * @param size - выбранный размер
 * @returns `system` и `token` существа с выбранным размером
 */
export function buildCreatureSizeChoice(
  creature: DnDCreature,
  size: CreatureSize,
): Pick<DnDCreature, 'system' | 'token'> {
  const { sizeOptions: _resolvedOptions, ...system } = creature.system;

  return {
    system: { ...system, size },
    token: { ...creature.token, scale: CREATURE_SIZE_TO_TOKEN_SCALE[size] },
  };
}

/**
 * Существо с выбранным размером — копией, исходное не меняется.
 *
 * @param creature - существо
 * @param size - выбранный размер
 * @returns существо с выбранным размером
 */
export function applyCreatureSizeChoice(
  creature: DnDCreature,
  size: CreatureSize,
): DnDCreature {
  return { ...creature, ...buildCreatureSizeChoice(creature, size) };
}
