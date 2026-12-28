/**
 * Укрытие на сцене: кто от кого укрыт — по фишкам и сущностям.
 *
 * Лучи считает `coverGeometry.ts`, здесь — откуда берутся стены, фишки и
 * существа-преграды: на клиенте из открытой сцены, на сервере из окружения,
 * которое даёт ядро. Правило одно на обе стороны, иначе окно атаки и сервер
 * разошлись бы в «укрыт ли».
 *
 * Ответа может не быть (`undefined`): сцена не открыта, фишки на ней нет, ядро
 * не передало стены, расчёт выключен настройкой мира. Тогда укрытия в броске
 * нет — ровно как до появления правила.
 *
 * **Спасброски, которым укрытие не помогает.** Прибавка положена, только когда
 * эффект приходит с другой стороны преграды. Поэтому источник — всегда чужой:
 * носитель ауры, тот, на ком эффект со срабатыванием «всем в радиусе» или
 * «цели атаки», заклинатель, точка начала области. Спасбросок от эффекта,
 * который уже лежит на самом бросающем (повтор в конце хода, концентрация), и
 * от зоны, в которой он стоит (болото, «Паутина»), укрытия не получает: между
 * ним и источником преграды нет.
 *
 * @module system/dnd/sceneCover
 */

import type {
  MeasurementTemplate,
  PreparedSight3d,
  SystemTriggerContext,
  Token,
} from '@vtt/shared';

import type { CoverDegree, GrantedCover } from './cover.js';
import type { CoverOrigin, CoverScene } from './coverGeometry.js';
import type { DnDSceneEntity } from './dndEntities.js';
import type {
  LevelDistance,
  LevelSceneInput,
  LevelTokenSubject,
} from './sceneLevels.js';
import type { TriggerEventData } from './triggerConditions.js';
import type { AbilityType } from './types.js';

import { resolveTokenScale } from '@vtt/shared';

import { isWithinSceneLimit } from './attackUtils.js';
import {
  COVER_SAVE_ABILITY,
  spellSaveIgnoresCover,
  toGrantedCover,
} from './cover.js';
import {
  buildCoverSight,
  buildStrikeSight,
  isDarknessArea,
  measureStrikeDistance,
  resolveCoverDegree,
  withoutObscuringAreas,
} from './coverGeometry.js';
import { resolveActorStats } from './effectPipeline.js';
import { isDndSceneEntity } from './entityGuards.js';
import { resolveEntityCurrentHp } from './hitPoints.js';
import {
  buildLevelSight,
  measureLevelDistance,
  toLevelSubject,
} from './sceneLevels.js';
import { isWithinBlindsight, isWithinTruesight } from './sightSenses.js';
import { resolveTemplateOrigin } from './templateGeometry.js';

/** Правила мира, от имени которого ядро позвало систему */
export interface WorldRules {
  /** Считает ли этот мир укрытие сам */
  isAutoCoverEnabled: () => boolean;
}

/** Кто отвечает, включён ли расчёт; `null` — некому, расчёт выключен */
let autoCoverSource: (() => boolean) | null = null;

/**
 * Подключает настройку мира «Укрытие: считать автоматически» на клиенте: её
 * читает стор ядра. Клиент открыт в одном мире, поэтому источник один.
 *
 * На сервере источника нет: там разом идут несколько миров с одним кодом
 * системы, и свою настройку каждый кладёт в контекст ({@link WorldRules}).
 *
 * @param source - чтение настройки; `null` — мир закрыт
 */
export function setAutoCoverSource(source: (() => boolean) | null): void {
  autoCoverSource = source;
}

/**
 * Считает ли мир укрытие сам.
 *
 * @returns `true`, если настройка включена
 */
export function isAutoCoverEnabled(): boolean {
  return autoCoverSource?.() ?? false;
}

/**
 * Луч по сцене как она есть: туман и тьма («закрывает обзор») для него —
 * преграда, как и для взгляда. С укрытием закрытое окно — тоже; без него — всё
 * как у взгляда ядра.
 *
 * @param scene - сетка, этажи, постройки, стены и области сцены
 * @returns подготовленная сцена
 */
function buildFoggedReachSight(scene: LevelSceneInput): PreparedSight3d {
  return isAutoCoverEnabled()
    ? buildStrikeSight(scene)
    : buildLevelSight(scene);
}

/**
 * Луч, которым меряется, достаёт ли удар, заклинание или область до цели. По
 * правилам их останавливает только полное укрытие, а туман и тьма прячут цель,
 * но не прикрывают: они лучу не мешают.
 *
 * @param scene - сетка, этажи, постройки, стены и области сцены
 * @returns подготовленная сцена
 */
export function buildReachSight(scene: LevelSceneInput): PreparedSight3d {
  return buildFoggedReachSight(withoutObscuringAreas(scene));
}

/**
 * Расстояние удара между фишками: с укрытием преграда — по правилу углов
 * (`measureStrikeDistance`), без него — по пути тел, как раньше.
 *
 * @param sight - луч из {@link buildReachSight} или {@link buildFoggedReachSight}
 * @param attacker - атакующий
 * @param target - цель
 * @returns расстояние и признак преграды
 */
export function measureReachDistance(
  sight: PreparedSight3d,
  attacker: LevelTokenSubject,
  target: LevelTokenSubject,
): LevelDistance {
  return isAutoCoverEnabled()
    ? measureStrikeDistance(sight, attacker, target)
    : measureLevelDistance(sight.model, attacker, target, sight);
}

/** Чего требует удар или заклинание от цели */
export interface ReachMeasureOptions {
  /**
   * Цель надо видеть. Так пишут почти все заклинания и действия по цели без
   * броска атаки («существо, которое вы видите»), а бросок атаки бьёт и
   * невидимую цель — с помехой.
   */
  needsSight?: boolean;
}

/**
 * Мера удара между фишками сцены. Сущность атакующего нужна ради слепого
 * зрения: туман ему не помеха.
 */
export type ReachMeasure = (
  attacker: LevelTokenSubject,
  target: LevelTokenSubject,
  attackerEntity?: DnDSceneEntity,
) => LevelDistance;

/**
 * Готовит меру удара по сцене: достаёт ли атака или заклинание до цели.
 *
 * Туман и тьма («закрывает обзор») атаке не преграда: по цели, которую не
 * видно, бьют с помехой, и её ставит правило видимости (`sceneSight.ts`). Там,
 * где цель надо видеть, туман мешает, кроме двух случаев: цель стоит вплотную —
 * её находят на ощупь; до цели дотягивается слепое зрение атакующего. Тьма не
 * мешает ещё и истинному зрению.
 *
 * @param scene - сетка, этажи, постройки, стены и области сцены
 * @param options - чего требует удар от цели
 * @returns мера удара
 */
export function createReachMeasure(
  scene: LevelSceneInput,
  options: ReachMeasureOptions = {},
): ReachMeasure {
  const sight = buildReachSight(scene);

  const fogHidesTarget =
    options.needsSight === true
    && (scene.customAreas?.some((area) => area.blocksVision) ?? false);

  const foggedSight = fogHidesTarget ? buildFoggedReachSight(scene) : undefined;

  // Луч истинного зрения: ему мешает только непрозрачное. Тьмы на сцене нет —
  // отдельный луч не нужен
  const sightThroughDarkness =
    fogHidesTarget && scene.customAreas?.some(isDarknessArea)
      ? buildFoggedReachSight(withoutObscuringAreas(scene, isDarknessArea))
      : undefined;

  const reachesThroughFog = (
    distance: number,
    attackerEntity: DnDSceneEntity | undefined,
  ): boolean =>
    isWithinSceneLimit(distance, scene.gridSettings.scale)
    || (attackerEntity !== undefined
      && isWithinBlindsight(attackerEntity, distance, scene.gridSettings));

  return (attacker, target, attackerEntity) => {
    const measured = measureReachDistance(sight, attacker, target);

    if (
      !foggedSight
      || measured.blocked
      || reachesThroughFog(measured.distance, attackerEntity)
    ) {
      return measured;
    }

    const needsOpaqueOnly =
      sightThroughDarkness !== undefined
      && attackerEntity !== undefined
      && isWithinTruesight(
        attackerEntity,
        measured.distance,
        scene.gridSettings,
      );

    return measureReachDistance(
      needsOpaqueOnly ? sightThroughDarkness : foggedSight,
      attacker,
      target,
    );
  };
}

/** Фишка сцены и её сущность, если она известна */
export interface CoverParticipant {
  token: Token;
  entity?: DnDSceneEntity;
}

/** Точка начала области: план, этаж и высота над ним */
export type CoverAreaOrigin = Pick<
  MeasurementTemplate,
  'originX' | 'originY' | 'floorId' | 'aboveFloor'
>;

/** От кого или откуда укрываются */
export type SceneCoverOrigin =
  | { kind: 'token'; tokenId: string }
  | { kind: 'entity'; entityId: string }
  | { kind: 'area'; area: CoverAreaOrigin };

/** Кто укрывается: сущность, а при нескольких копиях — ещё и её фишка */
export interface SceneCoverTarget {
  entityId: string;
  tokenId?: string;
}

/** Укрытие на сцене */
export interface SceneCover {
  /**
   * Степень укрытия цели.
   *
   * @returns `undefined` — неизвестно: фишки на сцене нет
   */
  degreeOf: (
    origin: SceneCoverOrigin,
    target: SceneCoverTarget,
  ) => CoverDegree | undefined;
  /** Сущность источника: у точки области её нет */
  findOriginEntity: (origin: SceneCoverOrigin) => DnDSceneEntity | undefined;
}

/** Откуда укрытие берёт сцену */
export interface SceneCoverSource {
  /** Сетка, этажи, стены и области */
  scene: LevelSceneInput;
  /** Фишки сцены с сущностями */
  participants: readonly CoverParticipant[];
}

/**
 * Может ли существо закрыть собой другого: живое, на ногах, видимое игрокам.
 * Лежащий без хитов под ногами не прикрывает, а скрытая мастером фишка
 * прибавкой к КД выдала бы засаду.
 *
 * @param participant - фишка и её сущность
 * @returns `true`, если это преграда
 */
function isCoverCreature(participant: CoverParticipant): boolean {
  const { token, entity } = participant;

  return (
    entity !== undefined
    && token.hidden !== true
    && resolveEntityCurrentHp(entity) > 0
  );
}

/**
 * Расстояние по плану от фишки до точки — только чтобы выбрать ближайшую
 * копию, поэтому без корня.
 *
 * @param token - фишка
 * @param point - точка, пиксели
 * @param point.x - X
 * @param point.y - Y
 * @returns квадрат расстояния, пиксели
 */
function planDistanceSquared(
  token: Token,
  point: { x: number; y: number },
): number {
  return (token.x - point.x) ** 2 + (token.y - point.y) ** 2;
}

/**
 * Собирает укрытие на сцене. Лучи готовятся при первом вопросе и живут, пока
 * живёт ответ: держать его дольше одного броска или события нельзя.
 *
 * Копий у существа на сцене бывает несколько, и какая действует, правило не
 * знает — берётся ближайшая, как у проверки дальности.
 *
 * @param source - сцена и её фишки
 * @returns укрытие на сцене
 */
export function createSceneCover(source: SceneCoverSource): SceneCover {
  const { scene, participants } = source;

  let sight: CoverScene['sight'] | undefined;

  const readSight = (): CoverScene['sight'] => {
    sight ??= buildCoverSight(scene);

    return sight;
  };

  const toSubject = ({ token, entity }: CoverParticipant): LevelTokenSubject =>
    toLevelSubject(
      token,
      scene.gridSettings,
      entity,
      resolveTokenScale(token, entity),
    );

  const listOriginTokens = (
    origin: SceneCoverOrigin,
  ): readonly CoverParticipant[] => {
    if (origin.kind === 'area') {
      return [];
    }

    return participants.filter(({ token }) =>
      origin.kind === 'token'
        ? token.id === origin.tokenId
        : token.actorId === origin.entityId,
    );
  };

  const listTargetTokens = (
    target: SceneCoverTarget,
  ): readonly CoverParticipant[] =>
    participants.filter(({ token }) =>
      target.tokenId === undefined
        ? token.actorId === target.entityId
        : token.id === target.tokenId,
    );

  /**
   * Ближайшая к точке копия.
   *
   * @param copies - копии существа
   * @param point - точка, пиксели
   * @param point.x - X
   * @param point.y - Y
   * @returns копия; нет ни одной — `undefined`
   */
  const pickNearest = (
    copies: readonly CoverParticipant[],
    point: { x: number; y: number },
  ): CoverParticipant | undefined =>
    [...copies].sort(
      (left, right) =>
        planDistanceSquared(left.token, point)
        - planDistanceSquared(right.token, point),
    )[0];

  /**
   * Кто и в кого: фишка источника (или точка области) и фишка цели.
   *
   * @param origin - источник
   * @param target - цель
   * @returns пара; `undefined` — кого-то на сцене нет
   */
  const pickPair = (
    origin: SceneCoverOrigin,
    target: SceneCoverTarget,
  ):
    | { origin: CoverOrigin; attacker?: CoverParticipant; to: CoverParticipant }
    | undefined => {
    const targets = listTargetTokens(target);

    if (origin.kind === 'area') {
      const { area } = origin;
      const to = pickNearest(targets, { x: area.originX, y: area.originY });

      return (
        to && {
          origin: {
            kind: 'point',
            point: resolveTemplateOrigin(readSight().model, area),
            floorId: area.floorId,
          },
          to,
        }
      );
    }

    const [anyTarget] = targets;

    // Целиться могут в другую копию того же существа — сама цель не источник
    const attacker =
      anyTarget
      && pickNearest(
        listOriginTokens(origin).filter(
          ({ token }) => targets.length > 1 || token.id !== anyTarget.token.id,
        ),
        anyTarget.token,
      );

    const to = attacker && pickNearest(targets, attacker.token);

    return (
      attacker
      && to && {
        origin: { kind: 'token', subject: toSubject(attacker) },
        attacker,
        to,
      }
    );
  };

  return {
    degreeOf: (origin, target) => {
      const pair = pickPair(origin, target);

      if (!pair) {
        return undefined;
      }

      const creatures = participants.filter(
        (participant) =>
          participant.token.id !== pair.to.token.id
          && participant.token.id !== pair.attacker?.token.id
          && isCoverCreature(participant),
      );

      return resolveCoverDegree(
        { sight: readSight(), creatures: creatures.map(toSubject) },
        pair.origin,
        toSubject(pair.to),
      );
    },
    findOriginEntity: (origin) => {
      const known = listOriginTokens(origin).find(
        ({ entity }) => entity !== undefined,
      );

      return known?.entity;
    },
  };
}

/**
 * За полным ли укрытием цель от фишки: ни одна линия до неё не достаёт. Туман и
 * тьма укрытием не считаются.
 *
 * @param cover - укрытие на сцене; нет — считать не по чему
 * @param viewerTokenId - от чьей фишки
 * @param target - кто укрывается
 * @returns ответ либо `undefined`, если он неизвестен
 */
export function isBehindTotalCover(
  cover: SceneCover | null | undefined,
  viewerTokenId: string,
  target: SceneCoverTarget,
): boolean | undefined {
  const degree = cover?.degreeOf(
    { kind: 'token', tokenId: viewerTokenId },
    target,
  );

  return degree === undefined ? undefined : degree === 'total';
}

/**
 * Собирает укрытие по окружению фишки от ядра. Включён ли расчёт укрытия в
 * мире, не спрашивает: полное укрытие нужно и правилу «видит».
 *
 * @param subject - чья фишка: сцена берётся вокруг неё
 * @param getSceneSurroundings - окружение фишки от ядра; нет — считать не по чему
 * @returns укрытие; `null` — фишки на сцене нет либо стен ядро не передало
 */
export function buildSurroundingsCover(
  subject: DnDSceneEntity,
  getSceneSurroundings: SystemTriggerContext['getSceneSurroundings'],
): SceneCover | null {
  const surroundings = getSceneSurroundings?.(subject, {
    includeOtherFloors: true,
  });

  // Стены ядро собирает заново при каждом обращении к полю — берём один раз
  const drawings = surroundings?.drawings;

  if (!surroundings || !drawings) {
    return null;
  }

  return createSceneCover({
    scene: {
      gridSettings: surroundings.gridSettings,
      floors: surroundings.floors,
      structures: surroundings.structures,
      drawings,
      customAreas: surroundings.areas,
    },
    participants: [
      { token: surroundings.token, entity: subject },
      ...surroundings.neighbors.map(({ token, entity }) => ({
        token,
        entity: isDndSceneEntity(entity) ? entity : undefined,
      })),
    ],
  });
}

/**
 * Укрытие на сцене вокруг сущности — на сервере, по окружению от ядра.
 *
 * @param subject - участник события: сцена берётся вокруг него
 * @param context - возможности ядра и правила мира
 * @returns укрытие; `undefined` — выключено либо стен ядро не передало
 */
export function createContextSceneCover(
  subject: DnDSceneEntity,
  context:
    | (Pick<SystemTriggerContext, 'getSceneSurroundings'> & WorldRules)
    | undefined,
): SceneCover | undefined {
  if (!context?.isAutoCoverEnabled()) {
    return undefined;
  }

  let resolved: SceneCover | null | undefined;

  /**
   * Окружение собирается при первом вопросе: спасброски Ловкости от чужого
   * источника редки, а событий у сервера много.
   *
   * @returns укрытие; `null` — считать не по чему
   */
  const readCover = (): SceneCover | null => {
    if (resolved !== undefined) {
      return resolved;
    }

    resolved = buildSurroundingsCover(subject, context.getSceneSurroundings);

    return resolved;
  };

  return {
    degreeOf: (origin, target) => readCover()?.degreeOf(origin, target),
    findOriginEntity: (origin) => readCover()?.findOriginEntity(origin),
  };
}

/** Укрытие бросающего от уже известного источника эффекта */
export type SaveCoverResolver = (
  recipient: DnDSceneEntity,
  ability: AbilityType,
  againstSpell: boolean,
) => GrantedCover | undefined;

/** Спасбросок, для которого ищут укрытие */
export interface SaveCoverQuery {
  /** Откуда приходит эффект */
  origin: SceneCoverOrigin;
  /** Кто бросает */
  target: SceneCoverTarget;
  /** Характеристика спасброска */
  ability: AbilityType;
  /** Спасбросок навязан заклинанием */
  againstSpell?: boolean;
  /** Заклинатель, если источник — точка области */
  caster?: DnDSceneEntity;
}

/**
 * Укрытие бросающего спасбросок. Помогает только Ловкости; заклинатель с
 * флагом «спасброски от заклинаний — без укрытия» его лишает.
 *
 * @param cover - укрытие на сцене; нет — считать не по чему
 * @param query - кто, чем и от кого
 * @returns укрытие с прибавкой либо `undefined`
 */
export function resolveSaveCover(
  cover: SceneCover | undefined,
  query: SaveCoverQuery,
): GrantedCover | undefined {
  const { origin, target, ability } = query;

  if (
    !cover
    || ability !== COVER_SAVE_ABILITY
    || (origin.kind === 'entity' && origin.entityId === target.entityId)
  ) {
    return undefined;
  }

  const caster = query.againstSpell
    ? (query.caster ?? cover.findOriginEntity(origin))
    : undefined;

  if (caster && spellSaveIgnoresCover(resolveActorStats(caster).activeFlags)) {
    return undefined;
  }

  return toGrantedCover(cover.degreeOf(origin, target));
}

/**
 * Данные события с укрытием от источника эффекта: по ним спасбросок
 * срабатывания получает прибавку, кто бы его ни бросал — сервер или игрок.
 *
 * @param eventData - данные события
 * @param cover - укрытие на сцене; нет — данные те же
 * @param origin - откуда приходит эффект; нет — эффект не внешний
 * @returns данные события
 */
export function withSaveCover(
  eventData: TriggerEventData,
  cover: SceneCover | undefined,
  origin: SceneCoverOrigin | undefined,
): TriggerEventData {
  return cover && origin
    ? {
        ...eventData,
        saveCover: (recipient, ability, againstSpell) =>
          resolveSaveCover(cover, {
            origin,
            target: { entityId: recipient.id },
            ability,
            againstSpell,
          }),
      }
    : eventData;
}
