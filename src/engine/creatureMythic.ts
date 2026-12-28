/**
 * Правка блока мифических действий существа.
 *
 * @module system/dnd/creatureMythic
 */

import type { CreatureMythic } from './creatureTypes.js';

/**
 * Блок мифических действий с изменёнными полями. Блок есть у единиц существ,
 * поэтому первая правка заводит его сама — с пустым списком действий.
 *
 * @param mythic - блок существа; нет — `undefined`
 * @param changes - изменившиеся поля
 * @returns новый блок
 */
export function patchCreatureMythic(
  mythic: CreatureMythic | undefined,
  changes: Partial<CreatureMythic>,
): CreatureMythic {
  return { actions: [], ...mythic, ...changes };
}
