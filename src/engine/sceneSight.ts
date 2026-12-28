/**
 * «Видит ли одно существо другое» и «на свету ли оно» — правило D&D поверх
 * фактов ядра.
 *
 * Ядро отдаёт только нейтральные факты о паре фишек (`SceneSightFacts`, VTTG
 * 0.9.700+): есть ли линия взгляда сквозь стены, попадает ли цель в сектор
 * обзора, сколько между фишками и насколько освещено место каждой. Правило
 * собирает система — здесь:
 *
 * - слепой (флаг `vision.blinded` либо выключенное зрение фишки) не видит
 *   никого;
 * - невидимого (флаг `vision.invisible`) видит только тот, кто видит сквозь
 *   невидимость (ниже);
 * - стена или закрытая дверь на линии взгляда, цель вне сектора обзора или
 *   дальше дальности зрения фишки — не видит;
 * - видимая часть цели в темноте — видит, только если до цели дотягивается
 *   тёмное зрение (своё, от эффекта, предмета или умения).
 *
 * Сквозь невидимость, засаду и темноту видят (правила 2024):
 *
 * - **слепое зрение** в своей дальности: глаза ему не нужны, поэтому слепота,
 *   выключенное зрение и сектор обзора не мешают, мешает только преграда;
 * - **истинное зрение** в своей дальности: это всё же взгляд, и слепота,
 *   сектор и преграда его останавливают;
 * - **флаг `vision.seeInvisible`** («Видение невидимого»): невидимый виден как
 *   обычный — по свету, дальности и сектору.
 *
 * Чувство вибрации зрением не считается и в правило не входит: оно называет
 * место существа, а не показывает его.
 *
 * Туман и магическая тьма (область «закрывает обзор») останавливают пока и
 * слепое, и истинное зрение: в готовой линии взгляда ядра такие области сложены
 * со стенами. Это задача системы — README, подраздел «Что ядро уже даёт, а
 * система ещё не использует».
 *
 * Дальности особых чувств берёт сама система (`sightSenses.ts`). На туман и на
 * то, чья фишка нарисована у игрока, они не влияют: это решает ядро — п. 1
 * § «Чего не хватает для полноценного SDK».
 *
 * Фактов может не быть: ядро их не передало, сущность без фишки на сцене, фишки на
 * разных сценах. Тогда ответ — «неизвестно» (`undefined`), и правило, которое
 * его спросило, молчит: ни «вижу», ни «не вижу» не выполняются.
 *
 * @module system/dnd/sceneSight
 */

import type {
  GridSettings,
  SceneLightLevel,
  SceneSightFacts,
  SystemTriggerContext,
} from '@vtt/shared';

import type { EffectFlagKey } from './activeEffectTypes.js';
import type { DnDSceneEntity } from './dndEntities.js';

import { brighterLightLevel } from '@vtt/shared';

import {
  isWithinSceneLimit,
  RULES_DISTANCE_UNIT,
  toSceneFeetLimit,
} from './attackUtils.js';
import { resolveActorStats } from './effectPipeline.js';
import { computeEntityVision } from './entityVision.js';
import { resolveSightSenses } from './sightSenses.js';
import {
  isTokenVisionEnabled,
  VISION_BLINDED_FLAG,
  VISION_INVISIBLE_FLAG,
} from './visionUtils.js';

/**
 * Флаг преимущества атаки, которым записывается «цель не видит атакующего».
 * Отдельного флага у правила нет: это то же общее преимущество атаки, и с
 * помехой оно гасится так же.
 */
export const UNSEEN_ATTACKER_ADVANTAGE_FLAG: EffectFlagKey = 'attack.advantage';

/** Флаг «видит невидимых»: невидимый для носителя — как обычный */
const SEE_INVISIBLE_FLAG: EffectFlagKey = 'vision.seeInvisible';

/** Чем существо смотрит: то, с чем сравниваются факты ядра */
export interface SightAbility {
  /** Зрение есть: не выключено настройкой фишки и существо не ослеплено */
  enabled: boolean;
  /** Дальность обычного зрения в единицах сцены; 0 — без ограничений */
  range: number;
  /** Дальность тёмного зрения в единицах сцены; 0 — тёмного зрения нет */
  darkvision: number;
  /** Дальность слепого зрения в единицах сцены; 0 — слепого зрения нет */
  blindsight: number;
  /** Дальность истинного зрения в единицах сцены; 0 — истинного зрения нет */
  truesight: number;
  /** Видит невидимых как обычных («Видение невидимого») */
  seesInvisible: boolean;
}

/**
 * Чем существо смотрит: настройки зрения фишки и поправка правил (тёмное
 * зрение от эффекта, предмета, умения) — то же, что видит сцена, — и особое
 * зрение, которого сцена не знает.
 *
 * Дальности правил записаны в футах, а расстояние в фактах ядра — в единицах
 * сцены: дальности переводятся в единицу сцены тем же пересчётом, каким ядро
 * переводит ответ хука `resolveEntityVision` для тумана (без округления —
 * иначе правило и карта разошлись бы на краю зрения). Без сетки — футы.
 *
 * Считается без кэша по объекту сущности: сервер правит сущность на месте, и
 * кэш отдал бы зрение до правки.
 *
 * @param viewer - смотрящий
 * @param gridSettings - сетка сцены смотрящего: единица и масштаб; нет — футы
 * @returns зрение смотрящего в единицах сцены
 */
export function resolveSightAbility(
  viewer: DnDSceneEntity,
  gridSettings?: Pick<GridSettings, 'units' | 'scale'>,
): SightAbility {
  const byRules = computeEntityVision(viewer);
  const stats = resolveActorStats(viewer);
  const senses = resolveSightSenses(viewer, stats.senses);
  const scene = gridSettings ?? RULES_DISTANCE_UNIT;

  const isEnabled = byRules.enabled ?? isTokenVisionEnabled(viewer.token);

  return {
    enabled: isEnabled && !stats.activeFlags.has(VISION_BLINDED_FLAG),
    range: toSceneFeetLimit(byRules.rangeUnits, scene),
    darkvision: toSceneFeetLimit(byRules.darkvisionUnits, scene),
    blindsight: toSceneFeetLimit(senses.blindsight, scene),
    truesight: toSceneFeetLimit(senses.truesight, scene),
    seesInvisible: stats.activeFlags.has(SEE_INVISIBLE_FLAG),
  };
}

/**
 * Дотягивается ли чувство до цели.
 *
 * @param range - дальность чувства в единицах сцены; 0 — чувства нет
 * @param distance - расстояние до цели в единицах сцены
 * @returns `true`, если цель в дальности чувства
 */
function isWithinSense(range: number, distance: number): boolean {
  return range > 0 && isWithinSceneLimit(distance, range);
}

/**
 * Видит ли смотрящий цель слепым или истинным зрением: темнота, невидимость и
 * засада им не помеха.
 *
 * @param facts - факты ядра о паре фишек
 * @param ability - зрение смотрящего
 * @returns `true`, если цель в дальности такого зрения и ничем не закрыта
 */
function canSenseByFacts(
  facts: SceneSightFacts,
  ability: SightAbility,
): boolean {
  if (!facts.lineOfSight) {
    return false;
  }

  if (isWithinSense(ability.blindsight, facts.distance)) {
    return true;
  }

  return (
    ability.enabled
    && facts.inVisionCone
    && isWithinSense(ability.truesight, facts.distance)
  );
}

/**
 * Видит ли смотрящий цель по фактам ядра — геометрия и свет, без состояний
 * цели.
 *
 * @param facts - факты ядра о паре фишек
 * @param ability - зрение смотрящего
 * @returns `true`, если цель видна
 */
export function canSeeByFacts(
  facts: SceneSightFacts,
  ability: SightAbility,
): boolean {
  if (canSenseByFacts(facts, ability)) {
    return true;
  }

  if (!ability.enabled || !facts.lineOfSight || !facts.inVisionCone) {
    return false;
  }

  if (ability.range > 0 && facts.distance > ability.range) {
    return false;
  }

  return facts.seenLight !== 'dark' || facts.distance <= ability.darkvision;
}

/**
 * Увидит ли смотрящий того, кого прячет невидимость или засада: слепым или
 * истинным зрением либо «Видением невидимого» — тогда цель видна как обычная.
 * Обычного и тёмного зрения для этого мало.
 *
 * @param facts - факты ядра о паре фишек
 * @param ability - зрение смотрящего
 * @returns `true`, если невидимость и засада от смотрящего не скрывают
 */
export function canSeeThroughHidingByFacts(
  facts: SceneSightFacts,
  ability: SightAbility,
): boolean {
  return (
    canSenseByFacts(facts, ability)
    || (ability.seesInvisible && canSeeByFacts(facts, ability))
  );
}

/**
 * Невидимо ли существо: обычным и тёмным зрением его не увидеть, как бы светло
 * ни было.
 *
 * @param entity - существо
 * @returns `true` для невидимого
 */
export function isEntityInvisible(entity: DnDSceneEntity): boolean {
  return resolveActorStats(entity).activeFlags.has(VISION_INVISIBLE_FLAG);
}

/** Откуда правило берёт факты ядра и фишки сущностей */
export interface SceneSightSource {
  /** Факты ядра о паре фишек; `null` — фишки на сцене нет */
  getSightBetween: (
    viewerTokenId: string,
    targetTokenId: string,
  ) => SceneSightFacts | null;
  /** Фишки сущности на сцене; пусто — сущности на сцене нет */
  listTokenIds: (entity: DnDSceneEntity) => readonly string[];
  /**
   * Сетка сцены, на которой стоит сущность: в её единицу переводятся
   * дальности зрения в футах. Нет — футы правил
   */
  resolveGridSettings?: (
    entity: DnDSceneEntity,
  ) => Pick<GridSettings, 'units' | 'scale'> | undefined;
}

/** Видимость и свет сцены для правил: ответы по сущностям, а не по фишкам */
export interface SceneSight {
  /**
   * Видит ли одно существо другое.
   *
   * @returns `undefined` — неизвестно: фактов нет
   */
  canSee: (
    viewer: DnDSceneEntity,
    target: DnDSceneEntity,
  ) => boolean | undefined;
  /**
   * Видит ли одно существо другое сквозь невидимость и засаду — особым зрением
   * или «Видением невидимого». Прячется ли цель на самом деле, ответ не
   * говорит: спрашивают его там, где это уже известно.
   *
   * @returns `undefined` — неизвестно: фактов нет
   */
  seesThroughHiding: (
    viewer: DnDSceneEntity,
    target: DnDSceneEntity,
  ) => boolean | undefined;
  /**
   * Освещённость места существа.
   *
   * @returns `undefined` — неизвестно: фактов нет
   */
  lightOf: (entity: DnDSceneEntity) => SceneLightLevel | undefined;
}

/**
 * Факты ядра по всем парам фишек двух сущностей. Копий у существа на сцене
 * может быть несколько — у всех общий id.
 *
 * @param source - источник фактов
 * @param viewer - смотрящий
 * @param target - цель
 * @returns факты по каждой паре фишек, по которой ядро ответило
 */
function listSightFacts(
  source: SceneSightSource,
  viewer: DnDSceneEntity,
  target: DnDSceneEntity,
): SceneSightFacts[] {
  const targetTokenIds = source.listTokenIds(target);

  return source.listTokenIds(viewer).flatMap((viewerTokenId) =>
    targetTokenIds.flatMap((targetTokenId) => {
      const facts = source.getSightBetween(viewerTokenId, targetTokenId);

      return facts ? [facts] : [];
    }),
  );
}

/**
 * Собирает видимость и свет сцены для правил поверх источника фактов.
 *
 * У существа с несколькими копиями на сцене ответ — по лучшей паре: видит хоть
 * одна копия хоть одну копию цели — «видит»; освещённость — самой светлой
 * копии. Какая из копий действует, правила не знают.
 *
 * @param source - источник фактов; без него видимости нет
 * @returns видимость и свет либо `undefined`, если источника нет
 */
export function createSceneSight(
  source: SceneSightSource | undefined,
): SceneSight | undefined {
  if (!source) {
    return undefined;
  }

  /**
   * Выполняется ли правило хотя бы у одной пары фишек.
   *
   * @param viewer - смотрящий
   * @param target - цель
   * @param holds - правило по фактам и зрению смотрящего
   * @returns ответ либо `undefined`, если фактов нет
   */
  const checkPairs = (
    viewer: DnDSceneEntity,
    target: DnDSceneEntity,
    holds: (facts: SceneSightFacts, ability: SightAbility) => boolean,
  ): boolean | undefined => {
    const facts = listSightFacts(source, viewer, target);

    if (facts.length === 0) {
      return undefined;
    }

    const ability = resolveSightAbility(
      viewer,
      source.resolveGridSettings?.(viewer),
    );

    return facts.some((pairFacts) => holds(pairFacts, ability));
  };

  return {
    canSee: (viewer, target) =>
      checkPairs(
        viewer,
        target,
        isEntityInvisible(target) ? canSeeThroughHidingByFacts : canSeeByFacts,
      ),
    seesThroughHiding: (viewer, target) =>
      checkPairs(viewer, target, canSeeThroughHidingByFacts),
    lightOf: (entity) => {
      const levels = listSightFacts(source, entity, entity).map(
        (facts) => facts.viewerLight,
      );

      return levels.length > 0 ? levels.reduce(brighterLightLevel) : undefined;
    },
  };
}

/**
 * Источник фактов на сервере: контекст срабатывания ядра. Фишку сущности
 * называет сцена вокруг неё (`getSceneSurroundings`).
 *
 * @param context - возможности ядра
 * @returns источник либо `undefined`: поле контекста необязательное, и без
 *   него фактов нет
 */
export function createContextSightSource(
  context:
    | Pick<SystemTriggerContext, 'getSceneSurroundings' | 'getSightBetween'>
    | undefined,
): SceneSightSource | undefined {
  const getSightBetween = context?.getSightBetween;
  const getSceneSurroundings = context?.getSceneSurroundings;

  if (!getSightBetween || !getSceneSurroundings) {
    return undefined;
  }

  return {
    getSightBetween,
    listTokenIds: (entity) => {
      const token = getSceneSurroundings(entity)?.token;

      return token ? [token.id] : [];
    },
    resolveGridSettings: (entity) => getSceneSurroundings(entity)?.gridSettings,
  };
}

/** Что видимость значит для броска атаки (D&D 2024, «Невидимые атакующие и цели») */
export interface AttackSight {
  /** Атакующий не видит цель — бросок с помехой */
  isTargetUnseen: boolean;
  /** Цель не видит атакующего — бросок с преимуществом */
  isAttackerUnseen: boolean;
  /**
   * Атакующий видит цель сквозь невидимость и засаду: помехи они ему не дают
   */
  isTargetSeenThroughHiding: boolean;
  /**
   * Цель видит атакующего сквозь невидимость и засаду: преимущества они ему не
   * дают
   */
  isAttackerSeenThroughHiding: boolean;
}

/** Видимость ничего не меняет в броске: фактов нет либо обе стороны видят */
const NO_ATTACK_SIGHT: AttackSight = {
  isTargetUnseen: false,
  isAttackerUnseen: false,
  isTargetSeenThroughHiding: false,
  isAttackerSeenThroughHiding: false,
};

/**
 * Что видимость значит для броска атаки по цели: атака по цели, которую не
 * видишь, — с помехой; атака по цели, которая не видит тебя, — с
 * преимуществом. Обе сразу гасят друг друга, как любые преимущество и помеха.
 *
 * Тот, кто видит сквозь невидимость и засаду, отменяет их выгоду: «если
 * существо каким-либо образом вас видит, против него вы её не получаете».
 * Сами флаги снимает `dropSeenThroughHiding` (`attackRollModeReasons.ts`).
 *
 * Неизвестная видимость (нет сцены, нет фишки, нет фактов) броска не меняет.
 *
 * @param sight - видимость сцены; нет — фактов нет
 * @param attacker - атакующий
 * @param target - цель; нет — атака без цели
 * @returns что видимость добавляет броску
 */
export function resolveAttackSight(
  sight: SceneSight | undefined,
  attacker: DnDSceneEntity,
  target: DnDSceneEntity | undefined,
): AttackSight {
  if (!sight || !target || target.id === attacker.id) {
    return NO_ATTACK_SIGHT;
  }

  return {
    isTargetUnseen: sight.canSee(attacker, target) === false,
    isAttackerUnseen: sight.canSee(target, attacker) === false,
    isTargetSeenThroughHiding:
      sight.seesThroughHiding(attacker, target) === true,
    isAttackerSeenThroughHiding:
      sight.seesThroughHiding(target, attacker) === true,
  };
}
