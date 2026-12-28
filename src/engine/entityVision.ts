/**
 * Зрение сущности по правилам D&D — ответ сцене приложения.
 *
 * Сцена приложения считает туман войны и видимость по зрению токена. Тёмное
 * зрение персонажа складывается не только из настроек токена: его дают
 * эффекты умений и черт («Аспект диких земель: Сова»), надетые и настроенные
 * предметы, заклинания. Пайплайн эффектов уже считает итог в
 * `ResolvedActorStats.senses.darkvision` (база — тёмное зрение токена), и
 * приложение спрашивает его хуком системы `resolveEntityVision`. Настройки
 * токена система при этом не переписывает: база остаётся базой, а эффект,
 * снятый с листа, сразу пропадает и со сцены.
 *
 * Дальности в ответе — в футах правил: так их хранят и настройки зрения
 * токена (окно настроек D&D подписывает их футами). Сцену хук не видит, а
 * ядро VTTG 0.9.942+ по `getRulesDistanceUnit` переводит футы в единицу
 * сцены. Поэтому сущности D&D хук отвечает всегда — и дальностью обычного
 * зрения, и тёмным зрением, даже если правила их не меняли: иначе ядро взяло
 * бы футы токена как есть, и на сцене в метрах 60 фт открывали бы 60 м.
 *
 * Слепоту сцене тоже называет система (VTTG 0.9.1044+): ядро о флагах D&D не
 * знает, поэтому ослеплённой сущности хук отвечает `enabled: false` — и сцена
 * гасит её зрение, даже если в токене оно включено. Ядро старше само читало
 * флаг `vision.blinded`, так что ответ ему не мешает. Так же система называет
 * невидимых (VTTG 0.9.1045+): `invisible: true` — и сцена прячет фишку от
 * чужих; ядро старше читало флаг `vision.invisible` само. Кому невидимый всё же
 * виден, отвечает `tokenSight.ts` (VTTG 1.0.221+).
 *
 * Хук зовётся часто — на каждом кадре тумана, — поэтому ответ кэшируется по
 * объекту сущности: стор приложения заменяет сущность новым объектом при
 * каждом изменении, и старый ответ уходит вместе со старым объектом.
 *
 * @module system/dnd/entityVision
 */

import type { DnDSceneEntity } from './dndEntities.js';

import { resolveActorStats } from './effectPipeline.js';
import {
  isTokenVisionEnabled,
  TOKEN_VISION_RANGE_DEFAULT_FEET,
  VISION_BLINDED_FLAG,
  VISION_INVISIBLE_FLAG,
} from './visionUtils.js';

/**
 * Зрение сущности по правилам системы — поверх настроек токена. Форма
 * контракта хука `resolveEntityVision` приложения: незаданное поле сцена
 * берёт из токена.
 */
export interface DndEntityVision {
  /**
   * `true` — эффект дал зрение токену, у которого оно выключено; `false` —
   * сущность ослеплена и не видит ничего. Нет поля — как в токене
   */
  enabled?: boolean;
  /** `true` — сущность невидима: её фишку не видят чужие. Иначе поля нет */
  invisible?: boolean;
  /** Дальность обычного зрения в футах; 0 — без предела */
  rangeUnits: number;
  /** Дальность тёмного зрения в футах; 0 — нет */
  darkvisionUnits: number;
}

/**
 * Смотрит ли фишка глазами: зрение включено в её настройках либо его включает
 * тёмное зрение от эффекта — иначе сцена бы его не увидела, а человек не понял
 * бы, почему. База при выключенном зрении — ноль, поэтому тёмное зрение такой
 * фишки — только от правил.
 *
 * @param token - настройки фишки
 * @param darkvision - итоговая дальность тёмного зрения, футы
 * @returns `true`, если обычное зрение у фишки есть
 */
export function hasOrdinaryVision(
  token: DnDSceneEntity['token'],
  darkvision: number,
): boolean {
  return isTokenVisionEnabled(token) || darkvision > 0;
}

/** Кэш ответов по объекту сущности — см. описание модуля */
const visionCache = new WeakMap<DnDSceneEntity, DndEntityVision>();

/**
 * Считает зрение сущности без кэша. Нужен там, где сущность правят на месте
 * (сервер): кэш по объекту отдал бы зрение до правки.
 *
 * @param entity - сущность
 * @returns зрение сущности в футах правил: дальность из настроек токена,
 *   тёмное зрение — итог правил поверх токена; у ослеплённой — `enabled: false`
 */
export function computeEntityVision(entity: DnDSceneEntity): DndEntityVision {
  const isEnabled = isTokenVisionEnabled(entity.token);
  const stats = resolveActorStats(entity);
  const darkvision = stats.senses.darkvision;

  // Не задана — дальность по умолчанию правил, в футах
  const rangeUnits =
    entity.token?.vision?.range ?? TOKEN_VISION_RANGE_DEFAULT_FEET;

  // Поля нет, пока сущность видна: ответ без невидимости остаётся прежним
  const invisibility = stats.activeFlags.has(VISION_INVISIBLE_FLAG)
    ? { invisible: true }
    : {};

  // Слепота сильнее всего остального: тёмное зрение ослеплённому не помогает
  if (stats.activeFlags.has(VISION_BLINDED_FLAG)) {
    return {
      rangeUnits,
      darkvisionUnits: darkvision,
      enabled: false,
      ...invisibility,
    };
  }

  const enablesVision =
    !isEnabled && hasOrdinaryVision(entity.token, darkvision);

  return {
    rangeUnits,
    darkvisionUnits: darkvision,
    ...(enablesVision ? { enabled: true } : {}),
    ...invisibility,
  };
}

/**
 * Зрение сущности по правилам D&D: дальности токена в футах правил и тёмное
 * зрение от эффектов, предметов и умений.
 *
 * @param entity - сущность
 * @returns зрение сущности в футах правил
 */
export function resolveEntityVision(entity: DnDSceneEntity): DndEntityVision {
  const cached = visionCache.get(entity);

  if (cached) {
    return cached;
  }

  const resolved = computeEntityVision(entity);

  visionCache.set(entity, resolved);

  return resolved;
}
