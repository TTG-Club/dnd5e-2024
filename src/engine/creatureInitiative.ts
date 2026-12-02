/**
 * Инициатива существа: добавка сверх характеристики и итог статблока.
 *
 * Лист, полоса боя и серверный бросок считают инициативу одной формулой:
 * модификатор характеристики инициативы (обычно Ловкости) + `initiativeBonus`
 * (добавка СВЕРХ характеристики — бонус мастерства «Бдительного», плоская
 * прибавка из окна настройки) + свои бонусы. Итог статблока лежит рядом в
 * `initiative.value` («+2») и ни в каком расчёте не участвует.
 *
 * Часть существ компендиума пришла с итогом в `initiativeBonus` (волк: Ловкость
 * 15, итог «+2», добавка 2), и формула прибавляла Ловкость второй раз: +4
 * вместо +2. Здесь добавка восстанавливается по итогу — ОДИН раз на существо
 * (`normalizeCreature`: при копировании из пака в мир, а у существ, уже
 * лежащих в мире, — при первой загрузке). Сверку отмечает флаг
 * `initiativeBonusChecked`: после неё правка мастера (характеристика выросла,
 * а итог статблока ещё старый) больше не принимается за ошибку пака. Итог
 * статблока затем держится согласованным с характеристикой и добавкой.
 *
 * @module system/dnd/creatureInitiative
 */

import type { CreatureInitiative } from './creatureTypes.js';

import { isRecord } from '@vtt/shared';

import { calculateAbilityModifier } from './calculations.js';
import { DEFAULT_ABILITY_SCORE, isAbilityType } from './consts.js';

/** Знак минуса в статблоке сайта бывает типографским */
const SIGNED_NUMBER_PATTERN = /^\s*(?:([+\-−])\s*)?(\d+)\s*$/u;

/** Флаг одноразовой сверки добавки с итогом статблока */
const INITIATIVE_BONUS_CHECKED_KEY = 'initiativeBonusChecked';

/** Основа «пассивной» инициативы статблока: 10 + итог */
const INITIATIVE_LABEL_BASE = 10;

/**
 * Число из итога статблока: «+2», «−1», «0» или число.
 *
 * @param value - итог инициативы из статблока
 * @returns целое число либо `null`, если это не число
 */
export function parseInitiativeTotal(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isInteger(value) ? value : null;
  }

  if (typeof value !== 'string') {
    return null;
  }

  const match = SIGNED_NUMBER_PATTERN.exec(value);

  if (!match) {
    return null;
  }

  const magnitude = Number(match[2]);

  return match[1] === '-' || match[1] === '−' ? -magnitude : magnitude;
}

/**
 * Модификатор характеристики инициативы существа (по умолчанию Ловкости).
 *
 * @param system - `system` существа
 * @returns модификатор
 */
function resolveInitiativeAbilityModifier(
  system: Record<string, unknown>,
): number {
  const ability = isAbilityType(system.initiativeAbility)
    ? system.initiativeAbility
    : 'dexterity';

  const abilities = isRecord(system.abilities) ? system.abilities : {};
  const score = abilities[ability];

  return calculateAbilityModifier(
    typeof score === 'number' ? score : DEFAULT_ABILITY_SCORE,
  );
}

/**
 * Восстанавливает добавку к инициативе существа по итогу статблока.
 *
 * Правило идемпотентно и трогает только расхождение одного вида:
 * - модификатор + добавка уже равны итогу — ничего не меняется;
 * - добавки нет — она берётся как итог − модификатор;
 * - добавка равна итогу при ненулевом модификаторе — в ней записан итог
 *   (ошибка пака), она становится итог − модификатор.
 *
 * Любое другое расхождение — правка мастера (добавка или характеристика
 * изменены после импорта) — не трогается: итог статблока устарел, а не
 * добавка. Настоящая добавка (мастерство к инициативе: Ловкость +2, итог
 * «+4», добавка 2) уже сходится с итогом и тоже остаётся.
 *
 * @param system - `system` существа (мутабельная запись)
 * @returns изменилась ли добавка
 */
export function repairCreatureInitiativeBonus(
  system: Record<string, unknown>,
): boolean {
  const initiative = isRecord(system.initiative)
    ? system.initiative
    : undefined;

  const total = parseInitiativeTotal(initiative?.value);

  if (total === null) {
    return false;
  }

  const modifier = resolveInitiativeAbilityModifier(system);
  const bonus = system.initiativeBonus;

  if (typeof bonus !== 'number') {
    system.initiativeBonus = total - modifier;

    return true;
  }

  if (modifier + bonus === total) {
    return false;
  }

  if (bonus === total && modifier !== 0) {
    system.initiativeBonus = total - modifier;

    return true;
  }

  return false;
}

/**
 * Итог статблока по характеристике и добавке существа; пишет его, только
 * если он разошёлся. Свои бонусы (`initiativeBonuses`) в итог статблока не
 * входят — как и в пак.
 *
 * @param system - `system` существа (мутабельная запись)
 * @returns изменился ли итог
 */
function syncCreatureInitiativeSummary(
  system: Record<string, unknown>,
): boolean {
  if (
    !isRecord(system.initiative)
    || typeof system.initiativeBonus !== 'number'
  ) {
    return false;
  }

  const modifier = resolveInitiativeAbilityModifier(system);

  const summary = buildCreatureInitiativeSummaryFromModifier(
    modifier,
    system.initiativeBonus,
  );

  if (
    system.initiative.value === summary.value
    && system.initiative.label === summary.label
  ) {
    return false;
  }

  system.initiative = { ...system.initiative, ...summary };

  return true;
}

/**
 * Инициатива существа при нормализации: добавка сверяется с итогом пака ОДИН
 * раз (флаг `initiativeBonusChecked`), затем итог статблока держится
 * согласованным с характеристикой и добавкой. Идемпотентно.
 *
 * @param system - `system` существа (мутабельная запись)
 * @returns изменилось ли что-то
 */
export function normalizeCreatureInitiative(
  system: Record<string, unknown>,
): boolean {
  let changed = false;

  if (system[INITIATIVE_BONUS_CHECKED_KEY] !== true) {
    repairCreatureInitiativeBonus(system);
    system[INITIATIVE_BONUS_CHECKED_KEY] = true;
    changed = true;
  }

  return syncCreatureInitiativeSummary(system) || changed;
}

/**
 * Итог статблока по модификатору и добавке.
 *
 * @param modifier - модификатор характеристики инициативы
 * @param bonus - добавка сверх характеристики
 * @returns итог статблока («+2» и «12»)
 */
function buildCreatureInitiativeSummaryFromModifier(
  modifier: number,
  bonus: number,
): CreatureInitiative {
  const total = modifier + bonus;

  return {
    label: String(INITIATIVE_LABEL_BASE + total),
    value: total >= 0 ? `+${total}` : `${total}`,
  };
}

/**
 * Итог статблока для новой настройки инициативы: после правки в окне он
 * сходится с формулой листа, и восстановление добавки его не тронет.
 *
 * @param abilityScore - значение характеристики инициативы
 * @param bonus - добавка сверх характеристики
 * @returns итог статблока («+2» и «12»)
 */
export function buildCreatureInitiativeSummary(
  abilityScore: number,
  bonus: number,
): CreatureInitiative {
  return buildCreatureInitiativeSummaryFromModifier(
    calculateAbilityModifier(abilityScore),
    bonus,
  );
}
