/**
 * Единая точка чтения и записи хитов сущности D&D 5e (актор или существо).
 *
 * Формы отличаются: у актора `system.hitPoints.current`/`max` — обязательные
 * числа, у существа обязателен только `average` (среднее из статблока), а
 * `current`/`max` появляются лишь после того, как хиты кто-то реально задал
 * (модалка ХП, случайный бросок при создании копии, урон). Существо из
 * компендиума, созданное вручную (`DEFAULT_CREATURE`) или клонированное с
 * порчей данных приходит вообще без них.
 *
 * Отсюда правило, обязательное для ВСЕХ боевых путей: отсутствующий запас хитов
 * читается как `average`, ровно так же, как его показывает интерфейс (карточка
 * существа `current ?? average`, полоска над токеном `current ?? max ??
 * average`). Раньше боевая математика вместо этого читала `current ?? 0` /
 * `max ?? 0`, и существо без явных хитов становилось НЕУЯЗВИМЫМ: урон считался
 * от 0 хитов, серверный кламп по `max = 0` решал «ничего не изменилось», а
 * интерфейс всё это время показывал полное здоровье по откату на `average`.
 *
 * Здесь же живёт единственный ПИСАТЕЛЬ хитов `writeEntityHitPoints`: запись
 * приходится сужать по виду сущности (у union `system` иначе не сходятся типы),
 * и эта пятистрочная развилка была скопирована в четырёх боевых путях.
 *
 * NB: у `effectPipeline` есть свой `resolveHitPointsMax` для НЕПРОЗРАЧНОГО
 * блоба `system.hitPoints` (там сущность ещё не сужена, а дефолт — 10 хитов
 * базовой характеристики). Здесь работа с уже типизированной сущностью.
 *
 * @module system/dnd/hitPoints
 */

import type { HpDisplayMode } from '@vtt/shared';

import type { ActiveEffect } from './activeEffectTypes.js';
import type { DnDActor, DnDSceneEntity } from './dndEntities.js';
import type { DnDHitPoints } from './types.js';

import { isActorEntity, isCreatureEntity } from '@vtt/shared';

import { calculateAbilityModifier } from './calculations.js';
import { getTotalLevel } from './classTypes.js';
import {
  resolveMaxHitPointsDelta,
  targetHpGateMatches,
} from './effectPipeline.js';

/**
 * Ключ ресурса «хиты» для полосок ядра (`VttSystem.getEntityResources`). По
 * нему же ядро просит записать новое значение кнопками у фишки.
 */
export const HIT_POINTS_RESOURCE_KEY = 'hp';

/** Подпись ресурса «хиты» для игрока */
export const HIT_POINTS_RESOURCE_LABEL = 'Хиты';

/**
 * Хиты после ручного изменения базового Телосложения.
 *
 * Меняем сохранённый запас на разницу модификаторов за каждый уровень, а не
 * пересчитываем его по классам: ручной максимум и полученный урон сохраняются.
 * Прибавки предыстории и других эффектов добавляются отдельно пайплайном.
 *
 * @param actor - персонаж до изменения характеристики
 * @param nextConstitution - новое базовое Телосложение
 * @returns новые хиты листа без мутации персонажа
 */
export function resolveHitPointsAfterBaseConstitutionChange(
  actor: DnDActor,
  nextConstitution: number,
): DnDHitPoints {
  const modifierDelta =
    calculateAbilityModifier(nextConstitution)
    - calculateAbilityModifier(actor.system.abilities.constitution);

  const hitPointsDelta = modifierDelta * getTotalLevel(actor.system.classes);

  if (hitPointsDelta === 0) {
    return { ...actor.system.hitPoints };
  }

  const max = Math.max(1, actor.system.hitPoints.max + hitPointsDelta);
  const { current } = actor.system.hitPoints;

  return {
    ...actor.system.hitPoints,
    // На 0 хитов персонаж без сознания: правка листа не лечит, поднимает его
    // только лечение или спасброски от смерти
    current:
      current === 0 ? 0 : Math.min(max, Math.max(0, current + hitPointsDelta)),
    max,
  };
}

/**
 * Записанный в лист максимум хитов — БЕЗ активных эффектов.
 *
 * У существа: явный `max`, иначе `average` из статблока, иначе 0 (у существ с
 * текстовыми хитами вида «половина хитов призывателя» `average` равен `null`).
 *
 * Нужен там, где важен именно запас листа: «полные хиты» существа без явного
 * `current` и отсчёт самой прибавки эффектов. Все остальные чтения максимума
 * идут через {@link resolveEntityMaxHp} — с эффектами.
 *
 * @param entity - сущность (актор или существо)
 * @returns максимум хитов по записи листа
 */
export function resolveBaseMaxHp(entity: DnDSceneEntity): number {
  if (isCreatureEntity(entity)) {
    const { average, max } = entity.system.hitPoints;

    return max ?? average ?? 0;
  }

  return entity.system.hitPoints.max;
}

/**
 * Максимум хитов сущности С УЧЁТОМ активных эффектов (ключ `hitPoints.max`).
 *
 * Эффекты вроде «Ложной жизни» поднимают потолок хитов, и знать об этом обязаны
 * все боевые пути разом: лечение до максимума, ограничение текущих хитов сверху,
 * плитка хитов листа и сводка HUD. Поэтому потолок считается здесь, в
 * единственной точке чтения хитов, а не у каждого потребителя по-своему — иначе
 * эффект работал бы в лечении и не работал в ограничении.
 *
 * ВНЕ охвата: полоса над токеном рисуется ядром, которое читает `system` как
 * непрозрачный блоб (`useSceneTokens`) и о ключе `hitPoints.max` не знает —
 * там показывается запас листа, пока в контракте `VttSystem` нет метода чтения
 * хитов сущности.
 *
 * Считается прибавкой к запасу листа, а не значением из пайплайна целиком:
 * у пайплайна свой отсчёт для непрозрачного блока хитов (дефолт в 10), и
 * подменять им запас существа с текстовыми хитами нельзя.
 *
 * @param entity - сущность (актор или существо)
 * @returns максимум хитов с учётом эффектов
 */
export function resolveEntityMaxHp(entity: DnDSceneEntity): number {
  return Math.max(
    0,
    resolveBaseMaxHp(entity) + resolveMaxHitPointsDelta(entity),
  );
}

/**
 * Текущие хиты сущности.
 *
 * У существа без явного `current` — полный запас: статблок описывает существо
 * целым и невредимым, пока по нему не прошёлся урон.
 *
 * @param entity - сущность (актор или существо)
 * @returns текущие хиты
 */
export function resolveEntityCurrentHp(entity: DnDSceneEntity): number {
  if (isCreatureEntity(entity)) {
    // Запас листа, а не потолок с эффектами: статблок описывает существо целым,
    // а прибавка эффекта — временная надстройка, «полным» её не считают
    return entity.system.hitPoints.current ?? resolveBaseMaxHp(entity);
  }

  return entity.system.hitPoints.current;
}

/**
 * Временные хиты сущности (у обоих видов поле необязательное).
 *
 * @param entity - сущность (актор или существо)
 * @returns временные хиты
 */
export function resolveEntityTempHp(entity: DnDSceneEntity): number {
  return entity.system.hitPoints.temp ?? 0;
}

/**
 * Записывает исход боя в хиты сущности (МУТИРУЕТ её).
 *
 * Ветка по виду сущности обязательна: у union `DnDActorSystem | CreatureSystem`
 * присваивание не сужается без неё. Сущность неизвестного вида не трогаем —
 * молча, как и раньше: писать в неопознанную форму Ядра нельзя.
 *
 * Максимум хитов каналом боя не меняется, поэтому его здесь нет: у существа
 * `max` может так и остаться незаданным, и чтение продолжит откатываться на
 * `average` (см. `resolveEntityMaxHp`).
 *
 * @param entity - сущность-цель (обычно глубокая копия для отправки на сервер)
 * @param hitPoints - новые текущие и временные хиты
 * @param hitPoints.current - текущие хиты
 * @param hitPoints.temp - временные хиты
 */
export function writeEntityHitPoints(
  entity: DnDSceneEntity,
  hitPoints: { current: number; temp: number },
): void {
  if (isCreatureEntity(entity)) {
    entity.system.hitPoints.current = hitPoints.current;
    entity.system.hitPoints.temp = hitPoints.temp;
  } else if (isActorEntity(entity)) {
    entity.system.hitPoints.current = hitPoints.current;
    entity.system.hitPoints.temp = hitPoints.temp;
  }
}

/**
 * Текущие хиты, до которых их надо опустить, когда эффекты ушли и максимум
 * упал. Только при падении максимума: хиты выше максимума по другой причине
 * (правка листа руками) не трогаем, и никогда не лечим.
 *
 * @param entity - сущность уже без снятых эффектов
 * @param maxBefore - максимум хитов до снятия
 * @returns новые текущие хиты либо `undefined`, если опускать нечего
 */
function resolveCurrentHpWithinLoweredMax(
  entity: DnDSceneEntity,
  maxBefore: number,
): number | undefined {
  const maxAfter = resolveEntityMaxHp(entity);

  return maxAfter < maxBefore && resolveEntityCurrentHp(entity) > maxAfter
    ? maxAfter
    : undefined;
}

/**
 * Опускает текущие хиты до упавшего максимума (МУТИРУЕТ сущность). Максимум
 * считается от эффектов на лету, а текущие хиты — записанное число: конец
 * «Подмоги» вернул бы 25 из 20, если их не опустить. Временные хиты не
 * трогаются — они сверх максимума по правилам.
 *
 * @param entity - сущность уже без снятых эффектов
 * @param maxBefore - максимум хитов до снятия
 * @returns `true`, если хиты опущены
 */
export function clampCurrentHpToLoweredMax(
  entity: DnDSceneEntity,
  maxBefore: number,
): boolean {
  const current = resolveCurrentHpWithinLoweredMax(entity, maxBefore);

  if (current === undefined) {
    return false;
  }

  writeEntityHitPoints(entity, {
    current,
    temp: resolveEntityTempHp(entity),
  });

  return true;
}

/**
 * Тот же ли список эффектов: те же объекты в том же порядке. Снятие и ход
 * срока эффекты не правят на месте — заменяют список и изменённые эффекты
 * новыми объектами, поэтому сверки по ссылке хватает.
 *
 * @param before - список до
 * @param after - список после
 * @returns `true`, если списки поэлементно совпадают
 */
function isSameEffectList(
  before: readonly ActiveEffect[],
  after: readonly ActiveEffect[],
): boolean {
  return (
    before.length === after.length
    && before.every((effect, index) => effect === after[index])
  );
}

/**
 * Снимает эффекты и следом опускает хиты до упавшего максимума — общая
 * обёртка путей снятия (срок, конец каста, срабатывание).
 *
 * Максимум хитов считается только если список эффектов изменился. Ядро зовёт
 * снятие по сроку на каждой границе хода у КАЖДОЙ сущности мира, и у
 * подавляющего большинства снимать нечего; а максимум хитов — это полный
 * расчёт показателей сущности, дважды (до и после). Пока эффекты те же,
 * максимум упасть не мог, и опускать хиты не от чего. Максимум «до» считается
 * по прежнему списку эффектов, который снятие не правит, а заменяет.
 *
 * @param entity - сущность (мутируется)
 * @param remove - снятие эффектов; `true`, если сущность изменилась
 * @returns `true`, если изменились эффекты или хиты
 */
export function removeEffectsWithinMaxHp(
  entity: DnDSceneEntity,
  remove: (carrier: DnDSceneEntity) => boolean,
): boolean {
  const effectsBefore = [...(entity.activeEffects ?? [])];
  const removed = remove(entity);

  if (isSameEffectList(effectsBefore, entity.activeEffects ?? [])) {
    return removed;
  }

  const maxBefore = resolveEntityMaxHp({
    ...entity,
    activeEffects: effectsBefore,
  });

  return clampCurrentHpToLoweredMax(entity, maxBefore) || removed;
}

/** Правка сущности листом при смене эффектов */
export interface EntityEffectsPatch<Entity extends DnDSceneEntity> {
  activeEffects: NonNullable<DnDSceneEntity['activeEffects']>;
  /** Только когда хиты опущены до упавшего максимума */
  system?: Entity['system'];
}

/**
 * Правка листа под новый список эффектов: удалили или выключили «Подмогу» —
 * текущие хиты не выше нового максимума. Исходная сущность не меняется:
 * лист держит её общей со стором. `system` уходит только с опущенными
 * хитами — иначе лист отправлял бы его целиком на каждый щелчок тумблера.
 *
 * @param entity - сущность с прежними эффектами
 * @param nextEffects - новый список эффектов
 * @returns новые эффекты и, если нужно, `system` с опущенными хитами
 */
export function buildEntityEffectsPatch<Entity extends DnDSceneEntity>(
  entity: Entity,
  nextEffects: NonNullable<DnDSceneEntity['activeEffects']>,
): EntityEffectsPatch<Entity> {
  const current = resolveCurrentHpWithinLoweredMax(
    { ...entity, activeEffects: nextEffects },
    resolveEntityMaxHp(entity),
  );

  if (current === undefined) {
    return { activeEffects: nextEffects };
  }

  // Свежие `system` и `hitPoints`: запись хитов мутирует, а исходные — общие
  // со стором. Запись, а не литерал хитов: у актора и существа формы разные
  const clamped = {
    ...entity,
    system: {
      ...entity.system,
      hitPoints: { ...entity.system.hitPoints },
    },
  };

  writeEntityHitPoints(clamped, {
    current,
    temp: resolveEntityTempHp(entity),
  });

  return { activeEffects: nextEffects, system: clamped.system };
}

// ── Окровавленность ───────────────────────────────────────────

/**
 * Окровавлена ли сущность по хитам: не больше половины максимума («Bloodied»
 * правил 2024). Без максимума хитов — нет: половины от нуля не бывает.
 *
 * @param entity - персонаж или существо
 * @returns `true`, если хитов не больше половины
 */
export function isEntityBloodied(entity: DnDSceneEntity): boolean {
  const maxHp = resolveEntityMaxHp(entity);

  return (
    maxHp > 0
    && targetHpGateMatches('halfOrLess', resolveEntityCurrentHp(entity), maxHp)
  );
}

/** Тип сущности, для которого мир задаёт вид ХП по умолчанию */
export type HpDisplayEntityKind = 'actor' | 'creature';

/** Откуда берётся вид ХП, когда у сущности не выбран свой */
export type HpDisplayDefaultResolver = (
  kind: HpDisplayEntityKind,
) => HpDisplayMode;

/**
 * Вид ХП без настройки мира — так же, как рисует ядро, пока мастер ничего не
 * выбрал: персонажу полоска, существу состояние.
 *
 * @param kind - тип сущности
 * @returns вид ХП по умолчанию
 */
function resolveBuiltinHpDisplayMode(kind: HpDisplayEntityKind): HpDisplayMode {
  return kind === 'actor' ? 'bar' : 'text';
}

/** Текущий источник вида ХП по умолчанию; клиент подменяет его настройкой мира */
let resolveDefaultHpDisplayMode: HpDisplayDefaultResolver =
  resolveBuiltinHpDisplayMode;

/**
 * Подключает вид ХП по умолчанию, заданный мастером для мира. Движок не знает,
 * где живут настройки мира, — их приносит клиент системы при регистрации.
 *
 * @param resolver - вид ХП для типа сущности; `null` — вернуть встроенный
 */
export function setHpDisplayDefaultResolver(
  resolver: HpDisplayDefaultResolver | null,
): void {
  resolveDefaultHpDisplayMode = resolver ?? resolveBuiltinHpDisplayMode;
}

/**
 * Видят ли игроки хиты сущности числом. Настройка токена «Отображение ХП»:
 * полоска показывает запас хитов всем, текстовое состояние («Невредим»,
 * «Ранен») и «Скрыть» числа скрывают — их знает только мастер. Не задано — вид по
 * умолчанию для мира (см. `setHpDisplayDefaultResolver`).
 *
 * По этому же правилу карточка чата решает, кому показать хиты цели до и
 * после удара.
 *
 * @param entity - сущность (актор или существо)
 * @returns `true`, если хиты сущности открыты игрокам
 */
export function isEntityHpShownToPlayers(entity: DnDSceneEntity): boolean {
  const displayMode =
    entity.token?.hpDisplayMode
    ?? resolveDefaultHpDisplayMode(
      isActorEntity(entity) ? 'actor' : 'creature',
    );

  return displayMode === 'bar';
}
