import { engine } from '../scenarios/_fixtures.mjs';
import { loadHandler } from './sourceHandler.mjs';

/** Разбор целей заклинания */
const RESOLUTION_PATH = 'src/client/composables/useSpellResolution.ts';

/** План и кубики залпа */
const VOLLEY_PATH = 'src/client/composables/projectileVolley.ts';

/** Бросок виден всем */
export const PUBLIC_VISIBILITY = { isPrivateRoll: false, isGmOnlyRoll: false };

/** Функции, через которые идёт залп: от плана до применения */
const VOLLEY_HANDLERS = [
  [VOLLEY_PATH, 'aimAt'],
  [VOLLEY_PATH, 'planProjectileVolley'],
  [VOLLEY_PATH, 'buildRolledBonusPart'],
  [VOLLEY_PATH, 'rollBonusPartTypes'],
  [VOLLEY_PATH, 'resolveAimedShot'],
  [VOLLEY_PATH, 'rollAttackVolley'],
  [VOLLEY_PATH, 'rollAutoHitVolley'],
  [VOLLEY_PATH, 'rollProjectileVolley'],
  [RESOLUTION_PATH, 'animateProjectileDamage'],
  [RESOLUTION_PATH, 'prepareTargetsTogether'],
  [RESOLUTION_PATH, 'settlePreparedTarget'],
  [RESOLUTION_PATH, 'sendProjectileAttackCard'],
  [RESOLUTION_PATH, 'describeVolleyBonusParts'],
  [RESOLUTION_PATH, 'resolveProjectileVolley'],
];

/**
 * Настоящий залп снарядов с заданным окружением: план по назначенным целям,
 * кубики, применение. Цель, чьи кубики брошены, применяет порт
 * `applyPreparedTarget` теста.
 *
 * @param {object} ports - окружение; меняется на месте
 * @returns {Promise<Function>} залп: контекст разбора и что известно до броска
 */
export async function loadProjectileSeries(ports) {
  ports.RESOLUTION_LOG_PREFIX ??= '[test]';
  ports.listPartDamageTypeChoices ??= engine.listPartDamageTypeChoices;
  ports.settleDamageTypeChoices ??= engine.settleDamageTypeChoices;

  ports.prepareTarget ??= (entity, context) =>
    Promise.resolve({ entity, context });

  ports.spellIsHealing ??= () => false;

  // Случайных типов урона у фикстур нет
  ports.rollDamageTypeChoices ??= () =>
    Promise.resolve({ picks: new Map(), rolls: [] });

  for (const [path, name] of VOLLEY_HANDLERS) {
    ports[name] ??= await loadHandler(path, name, ports);
  }

  return async (context, { attack, resolvedDamageFormula, scene }) => {
    ports.useWorldStore = () => ({ currentScene: scene });
    ports.listAttackResolutionEntities = () => context.actors;

    const plan = ports.planProjectileVolley({
      spell: context.spell,
      casterId: context.casterId,
      damageFormula: resolvedDamageFormula,
      bonusDamageParts: [],
      attack,
    });

    const volley = await ports.rollProjectileVolley(plan, ports.rollOnServer);

    await ports.resolveProjectileVolley(context, volley);
  };
}
