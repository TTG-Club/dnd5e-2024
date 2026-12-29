/**
 * Укрытие открытой сцены для бросков на клиенте: КД цели атаки и спасброски
 * Ловкости.
 *
 * Правило и лучи — в движке (`cover.ts`, `coverGeometry.ts`, `sceneCover.ts`),
 * одни на клиент и сервер; здесь только подстановка сцены, сущностей мира и
 * настройки мастера.
 */

import type { Scene } from '@vtt/shared';
import type {
  AbilityType,
  AttackFlagCategory,
  CoverAreaOrigin,
  CoverDegree,
  GrantedCover,
  SceneCover,
  SceneCoverOrigin,
  SceneCoverTarget,
} from '@vtt/shared/system/dnd.js';

import { toRaw } from 'vue';

import { useSystemSettingsStore } from '@/stores/systemSettingsStore';
import { useTargetStore } from '@/stores/targetStore';
import { useWorldStore } from '@/stores/worldStore';
import {
  attackIgnoresCover,
  AUTO_COVER_SETTING_KEY,
  COVER_SAVE_ABILITY,
  createSceneCover,
  isAutoCoverEnabled,
  isSettingEnabled,
  resolveSaveCover,
  setAutoCoverSource,
} from '@vtt/shared/system/dnd.js';

import { resolveEntityStats } from './useResolvedStats';
import { useWorldEntities } from './useWorldEntities';

/**
 * Подключает настройку мира «Укрытие: считать автоматически» к движку.
 *
 * Отдаётся чтением, а не снимком: стор появляется позже регистрации системы, а
 * чтение внутри `computed` окна атаки следит за переключением настройки.
 */
export function connectCoverToEngine(): void {
  setAutoCoverSource(() =>
    isSettingEnabled(
      AUTO_COVER_SETTING_KEY,
      useSystemSettingsStore().getValue(AUTO_COVER_SETTING_KEY),
    ),
  );
}

/**
 * Укрытие на сцене. Включён ли расчёт укрытия в мире, не спрашивает: полное
 * укрытие нужно и правилу «видит» (`sceneSightFacts.ts`), а в броски оно идёт
 * через {@link resolveClientSceneCover}.
 *
 * Стены читаются без прокси Vue: перебор их лучами через
 * прокси на порядки дороже, а за окном броска карту не перестраивают. Фишки
 * читаются как есть — окно атаки пересчитает укрытие, когда цель отойдёт.
 *
 * @param scene - сцена
 * @returns укрытие на сцене
 */
export function buildSceneCover(scene: Scene): SceneCover {
  const { findCurrentDndEntity } = useWorldEntities();
  const rawScene = toRaw(scene);

  return createSceneCover({
    scene: {
      gridSettings: rawScene.gridSettings,
      floors: rawScene.floors,
      structures: rawScene.structures,
      drawings: rawScene.drawings,
      customAreas: rawScene.customAreas,
    },
    participants: scene.tokens.map((token) => ({
      token: { ...token },
      entity: findCurrentDndEntity(token.actorId),
    })),
  });
}

/**
 * Укрытие открытой сцены.
 *
 * @returns укрытие; `undefined` — сцена не открыта либо расчёт выключен
 */
export function resolveClientSceneCover(): SceneCover | undefined {
  const scene = useWorldStore().currentScene;

  return scene && isAutoCoverEnabled() ? buildSceneCover(scene) : undefined;
}

/** Кто, чем и в кого атакует — для укрытия цели */
export interface AttackCoverQuery {
  /** Атакующий */
  attackerId: string | undefined;
  /** Вид атаки: заклинанию — `'spell'`, хоть касанием, хоть лучом */
  attackType: AttackFlagCategory;
  /** Цель */
  target: SceneCoverTarget;
  /** Само заклинание лишает цель укрытия, без черты атакующего */
  ignoresCover?: boolean;
}

/** Укрытие цели от атаки */
export interface AttackCover {
  /** Что стоит между ними по карте; нет — сцена этого не знает */
  degree: CoverDegree | undefined;
  /** Атакующий игнорирует укрытие, кроме полного («Меткий стрелок») */
  ignored: boolean;
}

/**
 * Укрытие цели от атаки.
 *
 * @param query - кто, чем и в кого
 * @param sceneCover - готовое укрытие сцены: серия снарядов считает его раз
 * @returns степень и игнорирует ли её атака
 */
export function resolveAttackCover(
  query: AttackCoverQuery,
  sceneCover: SceneCover | undefined = resolveClientSceneCover(),
): AttackCover {
  const { attackerId, attackType, target } = query;

  if (!sceneCover || !attackerId) {
    return { degree: undefined, ignored: false };
  }

  const attacker = useWorldEntities().findCurrentDndEntity(attackerId);

  return {
    degree: sceneCover.degreeOf(
      { kind: 'entity', entityId: attackerId },
      target,
    ),
    ignored:
      query.ignoresCover === true
      || (attacker !== undefined
        && attackIgnoresCover(
          resolveEntityStats(attacker).activeFlags,
          attackType,
        )),
  };
}

/** Действие, от которого бросают спасброски, — для укрытия целей */
export interface ActionSaveCoverSource {
  /** Кто действует */
  casterId: string | undefined;
  /** Спасбросок навязан заклинанием */
  againstSpell: boolean;
  /** Само действие лишает цель укрытия («Священное пламя») */
  ignoresCover?: boolean;
  /**
   * Шаблон области: укрываются от его точки начала, а не от заклинателя. Нет
   * — действие бьёт от самого действующего
   */
  area?: CoverAreaOrigin | null;
}

/** Укрытие цели действия на спасброске этой характеристикой */
export type ActionSaveCover = (
  targetEntityId: string,
  ability: AbilityType,
) => GrantedCover | undefined;

/**
 * От чего укрываются на спасброске: от точки начала области, а без области —
 * от самого действующего.
 *
 * @param casterId - кто действует
 * @param area - шаблон области
 * @returns источник; `undefined` — неизвестен
 */
function pickSaveCoverOrigin(
  casterId: string | undefined,
  area: CoverAreaOrigin | null | undefined,
): SceneCoverOrigin | undefined {
  if (area) {
    return { kind: 'area', area };
  }

  return casterId ? { kind: 'entity', entityId: casterId } : undefined;
}

/**
 * Укрытие целей одного действия на спасбросках. Сцена готовится один раз и
 * только при первом спасброске Ловкости: у области целей бывает два десятка.
 *
 * @param action - кто, чем и откуда действует
 * @returns укрытие цели по её id
 */
export function createActionSaveCover(
  action: ActionSaveCoverSource,
): ActionSaveCover {
  const { casterId, againstSpell, area, ignoresCover } = action;
  const origin = pickSaveCoverOrigin(casterId, area);

  let sceneCover: SceneCover | undefined;
  let isPrepared = false;

  return (targetEntityId, ability) => {
    if (!origin || ignoresCover || ability !== COVER_SAVE_ABILITY) {
      return undefined;
    }

    if (!isPrepared) {
      sceneCover = resolveClientSceneCover();
      isPrepared = true;
    }

    const selected = useTargetStore();

    // Копий у существа несколько: действие по выбранной цели — про её фишку
    const tokenId =
      origin.kind === 'entity' && selected.targetActorId === targetEntityId
        ? (selected.targetTokenId ?? undefined)
        : undefined;

    return resolveSaveCover(sceneCover, {
      origin,
      target: { entityId: targetEntityId, tokenId },
      ability,
      againstSpell,
      caster: useWorldEntities().findCurrentDndEntity(casterId),
    });
  };
}
