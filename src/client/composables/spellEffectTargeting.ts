import type { MeasurementTemplate } from '@vtt/shared';
import type {
  ActiveEffect,
  DnDSceneEntity,
  Spell,
} from '@vtt/shared/system/dnd.js';

import type { SpellEffectTargetProblem } from '../ui/actor/constants';
import type { StampedEffects } from './applyTimeRolls';
import type { AttackRollSnapshot } from './attackRollSnapshot';
import type { RollVisibilitySwitches } from './rollVisibility';

import { useModalManager } from '@/shared_ui/composables/useModalManager';
import { useChatStore } from '@/stores/chatStore';
import { useProjectileStore } from '@/stores/projectileStore';
import { useWorldStore } from '@/stores/worldStore';
import { generateId, isEntityOwner, isRecord } from '@vtt/shared';
import {
  applyEffectsToEntity,
  getSpellEffectTargetCount,
  isDndSceneEntity,
  isSpellReady,
  pickEffectVariants,
  readEffectVariantChoices,
  resolveCastSlot,
  resolvePublicEntityName,
  targetEffectsNeedResolution,
} from '@vtt/shared/system/dnd.js';

import {
  PROJECTILE_MODAL_KEY_PREFIX,
  PROJECTILE_PROMPT_LABELS,
  PROJECTILE_PROMPT_MODAL,
  SPELL_EFFECT_TARGET_LABELS,
  SPELL_EFFECT_TARGET_MODE,
  SPELL_TARGETS_MODAL_KEY_PREFIX,
} from '../ui/actor/constants';
import { refuseAction } from './actionRefusal';
import { rollApplyTimeFormulas, rollsOnApply } from './applyTimeRolls';
import { listAttackResolutionEntities } from './attackRollSnapshot';
import { changeEntityCombatState } from './entityCombatWrite';
import { refuseWhileSceneFrozen } from './pauseLock';
import { readRollVisibility, withRollVisibility } from './rollVisibility';
import { runRollAction } from './serverRolls';
import { resolveSpellCastId, resolveSpellCastLevel } from './spellCasts';
import {
  getTargetSpellEffects,
  postSpellEffectsMessage,
  resolveContextTarget,
  stampEffectOnApply,
} from './spellResolutionShared';
import { bindTargetEffectsToCaster } from './targetEffectSourceBinding';
import { resolveEntityStats } from './useResolvedStats';
import { isSpellTargetBlockedByRange } from './useSceneRangeCheck';
import { useSpellDamageWithParts } from './useSpellDamageWithParts';
import { useSpellResolution } from './useSpellResolution';
import { useWorldEntities } from './useWorldEntities';

/**
 * Снимок механики выбора и применения без изменяемых остатков зарядов: по нему
 * видно, что запись заклинания заменили или изменили после выбора целей.
 *
 * @param spell - заклинание
 * @returns строка для сравнения записей
 */
function serializeEffectCastDefinition(spell: Spell): string {
  return JSON.stringify({
    level: spell.level,
    range: spell.range,
    rangeUnit: spell.rangeUnit,
    rangeSpecial: spell.rangeSpecial,
    targetType: spell.targetType,
    targetCount: spell.targetCount,
    areaOfEffect: spell.areaOfEffect,
    projectiles: spell.projectiles,
    deliveryType: spell.deliveryType,
    damageParts: spell.damageParts,
    autoHit: spell.autoHit,
    saveType: spell.saveType,
    saveEffect: spell.saveEffect,
    ignoresCover: spell.ignoresCover,
    scaling: spell.scaling,
    cantripScalingTiers: spell.cantripScalingTiers,
    // Нет эффектов и пустой список — одно и то же: выгрузка компендиума пустой
    // список не пишет, а свежая запись сверяется суженной через `?? []`, и
    // «Молебен лечения» без эффектов не совпадал бы с собой никогда
    activeEffects: spell.activeEffects ?? [],
    uses: spell.uses
      ? { max: spell.uses.max, recovery: spell.uses.recovery }
      : undefined,
  });
}

/** Выбранные цели каста; проверяются повторно перед расходом ресурсов. */
export interface SpellEffectTargets {
  validate: (
    castLevel?: number,
    consumeSlot?: boolean,
    isPactSlot?: boolean,
  ) => boolean;
  /** Накладывает эффекты выбранным целям напрямую — с видимостью каста */
  apply: (visibility?: RollVisibilitySwitches) => void;
  /**
   * Забирает выбранные цели для разбора оркестратором: проверяет выбор и
   * помечает каст применённым.
   *
   * @returns сущности целей либо `null`, если выбор уже не действует
   */
  claimEntities: () => DnDSceneEntity[] | null;
}

/** Получатель эффектов и то, что на него ложится */
interface EffectRecipient {
  entity: DnDSceneEntity;
  effects: readonly ActiveEffect[];
}

/**
 * Накладывает готовые эффекты и пишет в чат, кому что легло.
 *
 * @param spell - заклинание или псевдо-заклинание применения
 * @param recipients - получатели
 * @param effects - накладываемые эффекты: по ним строка чата
 * @param rolls - броски наложения: их отметки несёт та же строка
 */
function landTargetEffects(
  spell: Spell,
  recipients: readonly EffectRecipient[],
  effects: readonly ActiveEffect[],
  rolls: StampedEffects['rolls'] = [],
): void {
  for (const recipient of recipients) {
    // Цель перечитывается в момент записи, а снимок несёт разницу: эффекты
    // прежнего каста, снятые сервером после выбора целей, не возвращаются
    changeEntityCombatState(recipient.entity.id, (current) => ({
      ...current,
      activeEffects: applyEffectsToEntity(
        current,
        [...recipient.effects],
        'spell',
      ),
    }));
  }

  postSpellEffectsMessage(
    spell.name,
    // Строку о наложенном читают все: скрытое имя существа в неё не идёт
    recipients.map(({ entity }) => resolvePublicEntityName(entity)),
    effects,
    rolls,
  );
}

/**
 * Эффекты с наложившим, ходом и кастом для одной цели.
 *
 * @param effects - эффекты с числами наложившего
 * @param entity - получатель
 * @param spell - заклинание
 * @param casterId - кто накладывает
 * @returns получатель и его копии эффектов
 */
function stampForRecipient(
  effects: readonly ActiveEffect[],
  entity: DnDSceneEntity,
  spell: Spell,
  casterId: string,
): EffectRecipient {
  return {
    entity,
    effects: effects.map((effect) =>
      stampEffectOnApply(effect, {
        carrierId: entity.id,
        sourceId: casterId,
        castId: resolveSpellCastId(casterId, spell),
        castLevel: resolveSpellCastLevel(casterId, spell),
      }),
    ),
  };
}

/**
 * Накладывает эффекты «на цель» каждой сущности боевым каналом ядра. Срок
 * формулой и «Сохранённый бросок» у каждой цели свой: кости всех целей бросает
 * сервер до первой записи. Костей нет — эффекты ложатся сразу.
 *
 * @param spell - заклинание или псевдо-заклинание применения
 * @param casterId - кто накладывает
 * @param entities - получатели
 * @param visibility - кому виден каст; нет — как стоят переключатели чата
 */
function applyTargetEffectsToEntities(
  spell: Spell,
  casterId: string,
  entities: readonly DnDSceneEntity[],
  visibility?: RollVisibilitySwitches,
): void {
  const chatStore = useChatStore();
  const castVisibility = visibility ?? readRollVisibility(chatStore);

  const effects = bindTargetEffectsToCaster(
    getTargetSpellEffects(spell),
    spell,
    casterId,
  );

  if (effects.length === 0 || !chatStore.getSocket()) {
    return;
  }

  const recipients = entities.map((entity) =>
    stampForRecipient(effects, entity, spell, casterId),
  );

  if (!effects.some(rollsOnApply)) {
    withRollVisibility(chatStore, castVisibility, () =>
      landTargetEffects(spell, recipients, effects),
    );

    return;
  }

  runRollAction(
    Promise.all(
      recipients.map((recipient) => rollApplyTimeFormulas(recipient.effects)),
    ).then((stamped) => {
      withRollVisibility(chatStore, castVisibility, () =>
        landTargetEffects(
          spell,
          recipients.map(({ entity }, index) => ({
            entity,
            effects: stamped[index].effects,
          })),
          effects,
          stamped.flatMap(({ rolls }) => rolls),
        ),
      );
    }),
  );
}

/**
 * Цели, уже выбранные человеком (плашкой «На кого применить»): забираются
 * один раз и берутся из мира в момент наложения — хиты могли измениться, пока
 * открыта плашка или ведущий решал, разрешить ли.
 *
 * @param spell - псевдо-заклинание применения
 * @param casterId - кто накладывает
 * @param entityIds - выбранные сущности
 * @returns цели для `applySpellTargetEffects`
 */
export function createChosenEffectTargets(
  spell: Spell,
  casterId: string,
  entityIds: readonly string[],
): SpellEffectTargets {
  let applied = false;

  /** Выбор действует, пока его не забрали */
  function validate(): boolean {
    return !applied && !!useChatStore().getSocket();
  }

  /**
   * Забирает выбранных: повторно те же цели не отдаются.
   *
   * @returns актуальные сущности либо `null`, если выбор уже забран
   */
  function claimEntities(): DnDSceneEntity[] | null {
    if (!validate()) {
      return null;
    }

    applied = true;

    const { findCurrentDndEntity } = useWorldEntities();

    return entityIds
      .map((entityId) => findCurrentDndEntity(entityId))
      .filter((entity): entity is DnDSceneEntity => entity !== undefined);
  }

  /**
   * Накладывает эффекты выбранным напрямую.
   *
   * @param visibility - кому виден каст
   */
  function apply(visibility?: RollVisibilitySwitches): void {
    const entities = claimEntities();

    if (entities) {
      applyTargetEffectsToEntities(spell, casterId, entities, visibility);
    }
  }

  return { validate, apply, claimEntities };
}

/** Кто накладывает эффекты на цель — для спасбросков и Сл 0 эффектов */
export interface SpellTargetEffectsSource {
  /** Идентификатор заклинателя */
  casterId: string;
  /** Сл спасброска заклинателя — ею заменяется Сл 0 эффекта */
  spellSaveDC: number;
  /** Кому виден каст; нет — как стоят переключатели чата */
  visibility?: RollVisibilitySwitches;
  /**
   * Цель, по которой бросали; `null` — её не было. Нет поля — выбранная
   * сейчас: каст доводится через ожидание, и выбранной может стать другая
   */
  targetId?: string | null;
}

/**
 * Проверка заклинателя перед расходом: чего не хватает касту, `null` — всё на
 * месте. Своя у существа — ячеек и записи на листе у него нет.
 */
export type SpellEffectCasterCheck = () => SpellEffectTargetProblem | null;

/** Что окно выбора снарядов показывает и чем продолжает каст */
export interface ProjectileTargetsPrompt {
  /** Уровень заклинателя: число снарядов заговора растёт порогами уровня */
  casterLevel: number;
  /** Круги, доступные для каста */
  availableSpellLevels: number[];
  /** Цели выбраны: продолжение каста с выбранным кругом */
  onConfirm: (selectedLevel: number) => void;
}

/**
 * Начинает выбор целей снарядов и открывает его окно — одно на каст
 * персонажа и существа. Цели вне дистанции заклинания недоступны.
 *
 * @param spell - заклинание
 * @param casterId - заклинатель
 * @param projectileCount - число снарядов
 * @param prompt - круги, уровень заклинателя и продолжение каста
 */
export function requestProjectileTargets(
  spell: Spell,
  casterId: string,
  projectileCount: number,
  prompt: ProjectileTargetsPrompt,
): void {
  const projectileStore = useProjectileStore();

  projectileStore.startTargeting(
    spell.projectiles?.targetDistribution ?? null,
    projectileCount,
    (tokenId) => !isSpellTargetBlockedByRange(spell, casterId, tokenId),
  );

  useModalManager().openModal(PROJECTILE_PROMPT_MODAL, {
    _modalKey: `${PROJECTILE_MODAL_KEY_PREFIX}-${projectileStore.sessionId}`,
    targetingSessionId: projectileStore.sessionId,
    spell,
    ...prompt,
  });
}

/**
 * Фиксирует сессию снарядов, чтобы отложенный бросок не использовал цели следующего каста.
 *
 * @param hasProjectiles - каст идёт снарядами
 * @returns проверка «выбор целей этого каста ещё действует»
 */
export function createProjectileCastValidator(
  hasProjectiles: boolean,
): () => boolean {
  const projectileStore = useProjectileStore();
  const targetingSessionId = projectileStore.sessionId;

  return () =>
    !hasProjectiles
    || (projectileStore.isActive
      && projectileStore.sessionId === targetingSessionId);
}

/**
 * Есть ли в кого лететь снарядам: хоть одна назначенная фишка стоит на сцене и
 * принадлежит сущности мира.
 *
 * @returns `true`, если цель есть
 */
function hasProjectileTargets(): boolean {
  const tokens = useWorldStore().currentScene?.tokens ?? [];
  const { findCurrentDndEntity } = useWorldEntities();

  return [...useProjectileStore().assignedTargets.keys()].some((tokenId) =>
    findCurrentDndEntity(tokens.find((token) => token.id === tokenId)?.actorId),
  );
}

/**
 * Проверка залпа перед броском: выбор снарядов ещё этого каста и лететь им есть
 * в кого. Цели снимают и при открытом окне — без проверки каст тратил бы ячейку
 * впустую. Причину отказа говорит сама.
 *
 * @param spell - заклинание
 * @param isCurrentCast - проверка выбора ({@link createProjectileCastValidator})
 * @returns `true`, если бросать можно
 */
export function validateProjectileTargets(
  spell: Pick<Spell, 'name'>,
  isCurrentCast: () => boolean,
): boolean {
  let problem: string | undefined;

  if (!isCurrentCast()) {
    problem = SPELL_EFFECT_TARGET_LABELS.changed;
  } else if (!hasProjectileTargets()) {
    problem = PROJECTILE_PROMPT_LABELS.noTargets;
  }

  if (problem !== undefined) {
    refuseAction(spell.name, problem);
  }

  return problem === undefined;
}

/**
 * Открывает выбор разных целей через нейтральный механизм распределения ядра.
 * Цели фиксируются для этого каста и не зависят от обычной цели атаки.
 *
 * @param spell - заклинание-эффект
 * @param casterId - идентификатор заклинателя
 * @param availableSpellLevels - круги, доступные для каста
 * @param onConfirm - продолжение каста с выбранным кругом и зафиксированными целями
 * @param checkCaster - своя проверка заклинателя (существо); без неё — лист
 *   персонажа: запись заклинания, подготовка, заряды и ячейки
 */
export function requestSpellEffectTargets(
  spell: Spell,
  casterId: string,
  availableSpellLevels: number[],
  onConfirm: (slotLevel: number, targets: SpellEffectTargets) => void,
  checkCaster?: SpellEffectCasterCheck,
): void {
  const worldStore = useWorldStore();
  const { findCurrentWorldEntity } = useWorldEntities();
  const projectileStore = useProjectileStore();
  const chatStore = useChatStore();
  const worldId = worldStore.currentWorld?.id;
  const sceneId = worldStore.currentScene?.id;
  const userId = worldStore.currentUser?.id;
  const spellDefinition = serializeEffectCastDefinition(spell);

  // Каст приходит уже суженным до выбранных вариантов («Наставление:
  // Акробатика»), а на листе лежит полная запись — сверять её надо суженной
  // тем же выбором, иначе каст отклонялся бы всегда
  const variantChoices = readEffectVariantChoices(spell.activeEffects ?? []);

  /** Читает актуальную сущность, включая существа и изменения других игроков. */
  function findEntity(entityId: string): DnDSceneEntity | undefined {
    const entity = findCurrentWorldEntity(entityId);

    return entity && isDndSceneEntity(entity) ? entity : undefined;
  }

  /** Проверяет, что кастер всё ещё доступен в том же мире и на той же сцене. */
  function hasCastContext(): boolean {
    return (
      !!worldId
      && !!sceneId
      && !!userId
      && worldStore.currentWorld?.id === worldId
      && worldStore.currentScene?.id === sceneId
      && worldStore.currentUser?.id === userId
      && worldStore.canPerformActions
      && !!chatStore.getSocket()
      && !!worldStore.currentScene?.tokens?.some(
        (token) => token.actorId === casterId,
      )
      && (worldStore.isGM || isEntityOwner(findEntity(casterId), userId))
    );
  }

  /** Проверяет существование, явную видимость и дистанцию выбранного токена. */
  function canTargetToken(tokenId: string): boolean {
    const token = worldStore.currentScene?.tokens?.find(
      (entry) => entry.id === tokenId,
    );

    return (
      hasCastContext()
      && !!token
      && (worldStore.isGM || !token.hidden)
      && !!findEntity(token.actorId)
      && !isSpellTargetBlockedByRange(spell, casterId, tokenId)
    );
  }

  /** Одна сущность занимает одну цель, даже если представлена несколькими токенами. */
  function canAssignToken(tokenId: string): boolean {
    if (!canTargetToken(tokenId)) {
      return false;
    }

    const tokens = worldStore.currentScene?.tokens ?? [];
    const candidate = tokens.find((token) => token.id === tokenId);

    return !tokens.some(
      (token) =>
        token.id !== tokenId
        && token.actorId === candidate?.actorId
        && projectileStore.assignedTargets.has(token.id),
    );
  }

  if (refuseWhileSceneFrozen()) {
    return;
  }

  if (!hasCastContext()) {
    refuseAction(spell.name, SPELL_EFFECT_TARGET_LABELS.unavailable);

    return;
  }

  projectileStore.startTargeting(
    'distinct',
    getSpellEffectTargetCount(spell, availableSpellLevels[0] ?? spell.level),
    canAssignToken,
  );

  const targetingSessionId = projectileStore.sessionId;

  /** Фиксирует цели, освобождает режим карты и передаёт каст следующему шагу. */
  function confirmTargets(slotLevel: number): boolean {
    if (
      !projectileStore.isActive
      || projectileStore.sessionId !== targetingSessionId
    ) {
      return false;
    }

    const chosenTargets = [...projectileStore.assignedTargets.keys()].map(
      (tokenId) => ({
        tokenId,
        entityId: worldStore.currentScene?.tokens?.find(
          (token) => token.id === tokenId,
        )?.actorId,
      }),
    );

    let applied = false;

    /**
     * Проверяет актуальное заклинание и остаток выбранного вида ячеек.
     *
     * @returns чего не хватает; `null` — каст оплатить есть чем
     */
    function findResourceProblem(
      castLevel: number,
      consumeSlot: boolean,
      isPactSlot: boolean,
    ): SpellEffectTargetProblem | null {
      const caster = findEntity(casterId);

      if (!caster || caster.entityType !== 'actor') {
        return 'changed';
      }

      const currentSpell = caster.spells?.find(
        (entry) => entry.id === spell.id,
      );

      if (!currentSpell) {
        return 'spellChanged';
      }

      // Лист старого мира, чьи заговоры ещё не разобраны, держит их доступными
      const cantripsTracked =
        isRecord(caster.system) && caster.system.cantripsTracked === true;

      if (!isSpellReady(currentSpell, cantripsTracked)) {
        return 'notPrepared';
      }

      if (currentSpell.uses) {
        return currentSpell.uses.recovery === 'atWill'
          || currentSpell.uses.current > 0
          ? null
          : 'noUses';
      }

      if (!consumeSlot || castLevel === 0) {
        return null;
      }

      // Свои бонусы к ячейкам считаются от итоговых статов — как на вкладке
      // заклинаний, иначе вкладка и проверка каста разошлись бы в числе ячеек
      return resolveCastSlot(
        caster,
        castLevel,
        isPactSlot,
        resolveEntityStats(caster).abilityBonusContext,
      )
        ? null
        : 'noSlot';
    }

    /** Отменяет старый каст, если запись заклинания заменили или изменили. */
    function hasCurrentSpellDefinition(): boolean {
      const caster = findEntity(casterId);

      if (!caster || caster.entityType !== 'actor') {
        return false;
      }

      const currentSpell = caster.spells?.find(
        (entry) => entry.id === spell.id,
      );

      return (
        !!currentSpell
        && serializeEffectCastDefinition({
          ...currentSpell,
          activeEffects: pickEffectVariants(
            currentSpell.activeEffects ?? [],
            variantChoices,
          ),
        }) === spellDefinition
      );
    }

    /** Выбранные цели на месте, свои и по-прежнему доступны заклинанию. */
    function hasCurrentTargets(): boolean {
      return (
        chosenTargets.length > 0
        && chosenTargets.length <= getSpellEffectTargetCount(spell, slotLevel)
        && chosenTargets.every(
          (chosen) =>
            canTargetToken(chosen.tokenId)
            && worldStore.currentScene?.tokens?.some(
              (token) =>
                token.id === chosen.tokenId
                && token.actorId === chosen.entityId,
            ),
        )
      );
    }

    /**
     * Почему каст с выбранными целями больше не действителен. Причина названа
     * своя: неподготовленное заклинание раньше отказывало фразой про цели, и
     * игрок выбирал их заново без толку.
     *
     * @returns причина отказа; `null` — каст в силе
     */
    function findProblem(
      castLevel: number | undefined,
      consumeSlot: boolean,
      isPactSlot: boolean,
    ): SpellEffectTargetProblem | null {
      if (applied || !hasCastContext()) {
        return 'changed';
      }

      if (!checkCaster && !hasCurrentSpellDefinition()) {
        return 'spellChanged';
      }

      if (castLevel !== undefined && castLevel !== slotLevel) {
        return 'changed';
      }

      let resourceProblem: SpellEffectTargetProblem | null = null;

      if (checkCaster) {
        resourceProblem = checkCaster();
      } else if (castLevel !== undefined) {
        resourceProblem = findResourceProblem(
          castLevel,
          consumeSlot,
          isPactSlot,
        );
      }

      if (resourceProblem) {
        return resourceProblem;
      }

      return hasCurrentTargets() ? null : 'changed';
    }

    /** Не позволяет потратить ячейку на удалённую, подменённую или недоступную цель. */
    function validate(
      castLevel?: number,
      consumeSlot = false,
      isPactSlot = false,
    ): boolean {
      const problem = findProblem(castLevel, consumeSlot, isPactSlot);

      if (problem) {
        refuseAction(spell.name, SPELL_EFFECT_TARGET_LABELS[problem]);
      }

      return problem === null;
    }

    /**
     * Забирает выбранные цели: выбор ещё действует — каст помечается
     * применённым, и повторно те же цели не отдаются.
     *
     * @returns сущности целей либо `null`
     */
    function claimEntities(): DnDSceneEntity[] | null {
      if (!chatStore.getSocket() || !validate()) {
        return null;
      }

      applied = true;

      return chosenTargets
        .map((chosen) =>
          chosen.entityId ? findEntity(chosen.entityId) : undefined,
        )
        .filter((entity): entity is DnDSceneEntity => entity !== undefined);
    }

    /**
     * Накладывает эффект каждой выбранной сущности боевым каналом ядра.
     *
     * @param visibility - кому виден каст
     */
    function apply(visibility?: RollVisibilitySwitches): void {
      const entities = claimEntities();

      if (entities) {
        applyTargetEffectsToEntities(spell, casterId, entities, visibility);
      }
    }

    if (!validate(slotLevel)) {
      return false;
    }

    projectileStore.stopTargeting();
    onConfirm(slotLevel, { validate, apply, claimEntities });

    return true;
  }

  useModalManager().openModal(PROJECTILE_PROMPT_MODAL, {
    _modalKey: generateId(SPELL_TARGETS_MODAL_KEY_PREFIX),
    targetingSessionId,
    spell,
    casterLevel: 0,
    availableSpellLevels,
    targetMode: SPELL_EFFECT_TARGET_MODE,
    onConfirm: confirmTargets,
  });
}

/**
 * Разбирает эффекты на цель тем же оркестратором, что и уронные заклинания:
 * свой спасбросок эффекта (окном или запросом владельцу), урон эффекта, Сл 0
 * повторного спасброска. Частей урона нет — оркестратор разбирает только
 * эффекты.
 *
 * @param spell - заклинание
 * @param source - заклинатель и его Сл спасброска
 * @param effectTargets - цели, зафиксированные при выборе; без них — выбранная цель
 * @param attack - снимок броска атаки, если эффекты ложатся по попаданию
 */
function resolveSpellTargetEffects(
  spell: Spell,
  source: SpellTargetEffectsSource,
  effectTargets?: SpellEffectTargets,
  attack?: AttackRollSnapshot,
): void {
  const targetEntities = effectTargets
    ? effectTargets.claimEntities()
    : undefined;

  const socket = useChatStore().getSocket();

  if (targetEntities === null || !socket) {
    return;
  }

  const { resolveSpellDamageWithParts } = useSpellDamageWithParts();

  runRollAction(
    resolveSpellDamageWithParts(
      {
        spell,
        damageTotal: 0,
        spellSaveDC: source.spellSaveDC,
        actors: listAttackResolutionEntities(attack),
        socket,
        casterId: source.casterId,
        attack,
        visibility: source.visibility,
        targetId: source.targetId,
      },
      [],
      {
        scene: useWorldStore().currentScene,
        cachedTemplate: null,
        targetEntities,
      },
    ),
  );
}

/**
 * Накладывает эффекты заклинания, предназначенные цели. Цели, выбранные для
 * этого каста, получают их сами; без них эффекты ложатся на цель каста. Для
 * безуронных заклинаний строка в чате — единственный отклик, поэтому она
 * пишется всегда.
 *
 * Эффекты со своим спасброском, уроном или Сл 0 повторного спасброска напрямую
 * не накладываются — их разбирает оркестратор (`resolveSpellTargetEffects`).
 *
 * @param spell - заклинание
 * @param source - заклинатель и его Сл спасброска
 * @param effectTargets - цели, зафиксированные при выборе; без них — выбранная цель
 * @param attack - снимок броска атаки, если эффекты ложатся по попаданию:
 *   цель разбирается с эффектами, которые бросок израсходовал
 */
export function applySpellTargetEffects(
  spell: Spell,
  source: SpellTargetEffectsSource,
  effectTargets?: SpellEffectTargets,
  attack?: AttackRollSnapshot,
): void {
  if (targetEffectsNeedResolution(spell)) {
    resolveSpellTargetEffects(spell, source, effectTargets, attack);

    return;
  }

  if (effectTargets) {
    effectTargets.apply(source.visibility);

    return;
  }

  const target = resolveContextTarget({
    actors: listAttackResolutionEntities(attack),
    targetId: source.targetId,
  });

  if (target && isDndSceneEntity(target)) {
    applyTargetEffectsToEntities(
      spell,
      source.casterId,
      [target],
      source.visibility,
    );
  }
}

/**
 * Разбирает цели каста без окна броска (`flow: 'effectsOnly'` плана каста):
 * спасбросок заклинания без урона («Удержание личности») бросает цель — через
 * тот же оркестратор, что и у уронных заклинаний, с нулём урона; без
 * спасброска эффекты на цель ложатся `applySpellTargetEffects`. Один путь на
 * лист и горячую панель: раньше панель катила такому касту d20 и отдавала
 * итог в разбор как урон, а лист у врождённого заклинания спасбросок не
 * спрашивал вовсе.
 *
 * @param spell - заклинание каста
 * @param source - заклинатель и его Сл спасброска
 * @param options - цели и шаблон каста
 * @param options.effectTargets - цели, зафиксированные при выборе
 * @param options.template - шаблон области: цели спасброска — в нём
 */
export function settleNoRollSpellTargets(
  spell: Spell,
  source: SpellTargetEffectsSource,
  options: {
    effectTargets?: SpellEffectTargets;
    template?: MeasurementTemplate | null;
  } = {},
): void {
  if (spell.saveType === 'none') {
    applySpellTargetEffects(spell, source, options.effectTargets);

    return;
  }

  const socket = useChatStore().getSocket();
  const actors = useWorldEntities().getCurrentWorldEntities();

  if (getTargetSpellEffects(spell).length === 0 || !socket || !actors.length) {
    return;
  }

  // Цели, выбранные окном («Удержание личности» ячейкой выше), бросают
  // спасбросок каждая; без них — выбранная цель
  const targetEntities = options.effectTargets
    ? options.effectTargets.claimEntities()
    : undefined;

  if (targetEntities === null) {
    return;
  }

  runRollAction(
    useSpellResolution().resolveSpellDamage(
      {
        spell,
        damageTotal: 0,
        spellSaveDC: source.spellSaveDC,
        actors,
        socket,
        casterId: source.casterId,
        visibility: source.visibility,
        targetId: source.targetId,
      },
      {
        scene: useWorldStore().currentScene,
        cachedTemplate: options.template ?? null,
        targetEntities,
      },
    ),
  );
}
