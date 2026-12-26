import { engine } from '../scenarios/_fixtures.mjs';
import { loadHandler } from './sourceHandler.mjs';

/** Разбор целей заклинания */
const RESOLUTION_PATH = 'src/client/composables/useSpellResolution.ts';

/** Бросок виден всем */
export const PUBLIC_VISIBILITY = { isPrivateRoll: false, isGmOnlyRoll: false };

/** Функции разбора, через которые идёт серия снарядов */
const SERIES_HANDLERS = [
  'settleBonusPartTypes',
  'buildRolledBonusPart',
  'rollPaidFormula',
  'animateProjectileDamage',
  'prepareTargetsTogether',
  'settlePreparedTarget',
];

/**
 * Настоящая серия атак снарядов с заданным окружением. Цель, чьи кубики
 * брошены, применяет порт `applyPreparedTarget` теста.
 *
 * @param {object} ports - окружение; меняется на месте
 * @returns {Promise<Function>} серия
 */
export async function loadProjectileSeries(ports) {
  ports.RESOLUTION_LOG_PREFIX ??= '[test]';
  ports.listPartDamageTypeChoices ??= engine.listPartDamageTypeChoices;
  ports.settleDamageTypeChoices ??= engine.settleDamageTypeChoices;

  ports.prepareTarget ??= (entity, context) =>
    Promise.resolve({ entity, context });

  for (const name of SERIES_HANDLERS) {
    ports[name] ??= await loadHandler(RESOLUTION_PATH, name, ports);
  }

  return loadHandler(RESOLUTION_PATH, 'resolveProjectileAttackSeries', ports);
}
