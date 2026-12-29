import { loadHandler } from './sourceHandler.mjs';

/**
 * Настоящий разбор эффектов «на цель» клиента без приложения: функции берутся
 * из исходника, правила — из движка, мир и наложение — портами теста.
 */

const resolutionPath = 'src/client/composables/useTargetEffectResolution.ts';

/**
 * Загружает разбор эффектов цели.
 *
 * @param {object} engine - собранный движок системы
 * @param {object} ports - порты окружения поверх умолчаний: мир, подстановка
 *   чисел наложившего, штамп наложения, предупреждение
 * @returns {Promise<object>} функции разбора
 */
export async function loadTargetEffectResolution(engine, ports = {}) {
  const base = {
    // Мир без сущностей: наложившего и его типа нет
    useWorldEntities: () => ({
      findCurrentDndEntity: () => undefined,
      findEntityCreatureType: () => undefined,
    }),
    buildLandingContext: () => ({}),
    // Числа наложившего в фикстуре уже подставлены
    bindTargetEffectsToCaster: (effects) => [...effects],
    // У фикстур нет урона при наложении — бросать нечего
    rollTargetEffectDamage: () =>
      Promise.resolve({ damage: 0, outcome: 'normal', lines: [] }),
    stampEffectOnApply: (effect) => effect,
    // Сцены у фикстур нет — укрываться не за чем
    createSpellSaveCover: () => () => undefined,
    resolveSpellCastId: () => undefined,
    resolveSpellCastLevel: () => 0,
    warnUnresolvedSaveDc: () => {},
    UNRESOLVED_SAVE_DC_LABELS: engine.UNRESOLVED_SAVE_DC_LABELS,
    findUnresolvedApplySaveDc: engine.findUnresolvedApplySaveDc,
    getTargetSpellEffects: engine.getTargetSpellEffects,
    isDndSceneEntity: engine.isDndSceneEntity,
    getEntityConditionImmunities: engine.getEntityConditionImmunities,
    resolveActorStats: engine.resolveActorStats,
    passesLandingCondition: engine.passesLandingCondition,
    resolveEffectApplication: engine.resolveEffectApplication,
    resolveEffectSaveDc: engine.resolveEffectSaveDc,
    missesSaveFailThreshold: engine.missesSaveFailThreshold,
    groupEffectsBySharedSave: engine.groupEffectsBySharedSave,
    isSpellRoll: engine.isSpellRoll,
    describeSpellSaveSource: engine.describeSpellSaveSource,
    pickTargetSaveAbility: (entity, save) =>
      engine.pickSaveAbility(entity, save),
    isMagicRoll: engine.isMagicRoll,
    isMagicalEffect: engine.isMagicalEffect,
    hasLastingEffectPayload: engine.hasLastingEffectPayload,
    isEffectBlockedByImmunity: engine.isEffectBlockedByImmunity,
    stampSourceTurnSaveDc: engine.stampSourceTurnSaveDc,
    ...ports,
  };

  /**
   * Функция разбора с теми же портами.
   *
   * @param {string} name - имя функции
   * @param {object} extra - уже загруженные функции разбора
   * @returns {Promise<Function>} функция
   */
  const load = (name, extra = {}) =>
    loadHandler(resolutionPath, name, { ...base, ...extra });

  const listEffectsWithOwnSave = await load('listEffectsWithOwnSave');
  const listLandingTargetEffects = await load('listLandingTargetEffects');

  const resolveTargetConditionImmunities = await load(
    'resolveTargetConditionImmunities',
  );

  const shared = {
    listEffectsWithOwnSave,
    listLandingTargetEffects,
    usesActionSave: await load('usesActionSave'),
    resolveTargetConditionImmunities,
  };

  const listLandingEffectsWithOwnSave = await load(
    'listLandingEffectsWithOwnSave',
    shared,
  );

  const listEffectSaveRolls = await load('listEffectSaveRolls', {
    ...shared,
    listLandingEffectsWithOwnSave,
  });

  const rollTargetEffects = await load('rollTargetEffects', shared);

  return {
    listLandingEffectsWithOwnSave,
    resolveEffectSaves: await load('resolveEffectSaves', {
      ...shared,
      listEffectSaveRolls,
    }),
    rollEffectSaves: await load('rollEffectSaves', {
      ...shared,
      listEffectSaveRolls,
    }),
    targetEffectsCanLand: await load('targetEffectsCanLand', shared),
    collectTargetEffects: await load('collectTargetEffects', {
      rollTargetEffects,
      TARGET_EFFECTS_LOG_PREFIX: '[test]',
      // Сбой разбора не глотается: тест обязан упасть
      reportRollFailure: (error) => {
        throw error;
      },
    }),
  };
}
