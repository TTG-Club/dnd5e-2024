/**
 * Применение урона/лечения и наложение эффектов на сущность-цель по правилам
 * D&D 5e (защиты от урона, временные ХП, иммунитеты к состояниям, слияние
 * эффектов) плюс производные боевые характеристики цели (КД, активные флаги).
 *
 * Логика системо-зависима, поэтому живёт в системе D&D и вызывается Ядром
 * (нейтральный `targetStore`) через контракт `VttSystem`:
 * `applyDamageToEntity` / `applyEffectsToEntity` / `getEntityDefense` (КД) /
 * `getEntityActiveFlags`. Стор отвечает лишь за выбор цели и WS-отправку.
 *
 * Здесь же живёт БОЕВОЕ СОСТОЯНИЕ — `pickCombatState` / `applyCombatState`:
 * пара, которой ядро переносит исход боя на чужую цель узким каналом
 * `entity:apply-combat-state` вместо полной замены сущности.
 *
 * @module system/dnd/damageApplication
 */

import type { ActiveEffect, EffectOrigin } from './activeEffectTypes.js';
import type { EffectChanges } from './combatEffectChanges.js';
import type { CombatHitPoints, SettledHitPoints } from './combatHitPoints.js';
import type { CoveredAttackContext } from './cover.js';
import type { DamageHit } from './damageHits.js';
import type {
  DamageDefenseOutcome,
  DamageDefenses,
  DndDamageApplyResult,
} from './damageUtils.js';
import type { DnDSceneEntity } from './dndEntities.js';
import type {
  EffectTriggerUsageLedger,
  TriggerUsageChanges,
} from './effectTriggerUsage.js';
import type { DefensibleDamageType } from './types.js';

import { z } from 'zod';

import { generateId, isRecord } from '@vtt/shared';

import { ActiveEffectsArraySchema } from './activeEffectTypes.js';
import {
  applyEffectChanges,
  diffEffects,
  EffectChangesSchema,
  readCombatBaseline,
} from './combatEffectChanges.js';
import {
  CombatHitPointsSchema,
  settleSnapshotHitPoints,
} from './combatHitPoints.js';
import {
  buildConditionActiveEffect,
  resolveEffectConditionKey,
} from './conditionTemplates.js';
import { getCoverBonus } from './cover.js';
import {
  describeHitLoss,
  parseDamageHitDetails,
  parseDamageHits,
  readDamageHits,
  recordDamageHit,
} from './damageHits.js';
import {
  applyDamageDefenses,
  applyHpChange,
  withoutIgnoredResistances,
} from './damageUtils.js';
import { cloneEntityData } from './dataClone.js';
import {
  isEffectBlockedByImmunity,
  mergeAppliedEffects,
} from './effectAutomation.js';
import {
  collectActiveEffects,
  evaluateDefensiveACBonus,
  getEntityConditionImmunities,
  resolveActorStats,
} from './effectPipeline.js';
import {
  applyTriggerUsageChanges,
  diffTriggerUsage,
  hasTriggerUsageChanges,
  parseTriggerUsage,
  readTriggerUsage,
  TriggerUsageChangesSchema,
  writeTriggerUsage,
} from './effectTriggerUsage.js';
import { limitEntityHealing } from './healingLimits.js';
import {
  isEntityHpShownToPlayers,
  resolveEntityCurrentHp,
  resolveEntityMaxHp,
  resolveEntityTempHp,
  writeEntityHitPoints,
} from './hitPoints.js';
import { buildResolvedFormulaContext } from './resolvedFormulaContext.js';
import { withInitializedDuration } from './turnEffects.js';

/** Флаг «защиты от урона не действуют» */
export const DEFENSES_SUPPRESSED_FLAG = 'defense.suppressAll';

/** Флаг «сопротивления урону не действуют» — иммунитеты остаются */
export const RESISTANCES_SUPPRESSED_FLAG = 'defense.suppressResistances';

/** Защиты снятого флагом существа: ни сопротивлений, ни иммунитетов */
const NO_DAMAGE_DEFENSES: DamageDefenses = {
  resistances: new Set(),
  immunities: new Set(),
  vulnerabilities: new Set(),
};

/**
 * Защиты цели от урона без сопротивлений, которые игнорирует урон атакующего
 * («Сила могилы»).
 *
 * @param entity - цель
 * @param ignoredResistances - типы урона, чьё сопротивление не действует; нет —
 *   действуют все
 * @returns защиты цели
 */
export function resolveTargetDamageDefenses(
  entity: DnDSceneEntity,
  ignoredResistances: readonly string[] | undefined,
): DamageDefenses {
  const stats = resolveActorStats(entity);

  // «Защиты не действуют» («Изгоняющая кара»): сопротивления и иммунитеты цели
  // сняты целиком, а не по одному типу
  if (stats.activeFlags.has(DEFENSES_SUPPRESSED_FLAG)) {
    return NO_DAMAGE_DEFENSES;
  }

  // «Теряет все сопротивления урону» («Увядающая кара»): иммунитеты и
  // уязвимости остаются
  const defenses = stats.activeFlags.has(RESISTANCES_SUPPRESSED_FLAG)
    ? { ...stats.damageDefenses, resistances: new Set<DefensibleDamageType>() }
    : stats.damageDefenses;

  return withoutIgnoredResistances(defenses, ignoredResistances);
}

/**
 * Строит `ActiveEffect` для наложения на цель.
 *
 * Эффект, опознанный как состояние D&D 5e, получает источник `condition` и
 * ключ состояния — по ним лист и значок на токене узнают состояние. Нагрузка
 * при этом берётся у АВТОРА эффекта: имя, модификаторы, флаги, повторный
 * спасбросок и снятие после атаки. Раньше состояние пересобиралось из шаблона
 * целиком, и «Отравлен с −2 к КД и спасброском в конце хода» ложился на цель
 * голым «Отравлен». Из шаблона собирается только заготовка — эффект, у которого
 * нет ни модификаторов, ни флагов (узнан по одному имени).
 *
 * Длительность и цель применения всегда авторские.
 *
 * @param effect - исходный эффект из действия/оружия
 * @param fallbackOrigin - origin для не-condition эффектов
 * @returns готовый `ActiveEffect` для добавления в `activeEffects`
 */
function buildEffectForTarget(
  effect: ActiveEffect,
  fallbackOrigin: EffectOrigin,
): ActiveEffect {
  const conditionKey = resolveEffectConditionKey(effect);

  if (!conditionKey) {
    return withInitializedDuration({
      ...effect,
      id: generateId('effect'),
      origin: fallbackOrigin,
    });
  }

  const conditionEffect = buildConditionActiveEffect(conditionKey, {
    duration: effect.duration,
    effectTarget: effect.effectTarget,
  });

  if (!conditionEffect) {
    return withInitializedDuration({
      ...effect,
      id: generateId('effect'),
      origin: fallbackOrigin,
    });
  }

  const hasAuthorPayload = effect.changes.length > 0 || effect.flags.length > 0;

  // Остальные поля автора (повторный спасбросок, урон каждый ход, снятие после
  // атаки) переживают и заготовку: шаблон их не знает
  return withInitializedDuration({
    ...effect,
    id: conditionEffect.id,
    origin: conditionEffect.origin,
    conditionKey,
    description: effect.description || conditionEffect.description,
    icon: effect.icon ?? conditionEffect.icon,
    changes: hasAuthorPayload ? effect.changes : conditionEffect.changes,
    flags: hasAuthorPayload ? effect.flags : conditionEffect.flags,
    conditionImmunities:
      effect.conditionImmunities ?? conditionEffect.conditionImmunities,
    exhaustionLevel: effect.exhaustionLevel ?? conditionEffect.exhaustionLevel,
    // Автор выхода не описал — действует выход самого состояния: из захвата
    // вырываются по правилам, чем бы его ни наложили
    escape: effect.escape ?? conditionEffect.escape,
  });
}

/**
 * Применяет урон или лечение к сущности (мутирует её ХП) с учётом защит от урона
 * (иммунитет/сопротивление/уязвимость) и правила временных ХП (урон снимает temp
 * первым, лечение их не трогает). Возвращает сводку изменения для UI/чата.
 *
 * Урон записывается ударом в сущность (`recordDamageHit`): боевой снимок
 * увезёт его на сервер, и там сработают «получил урон» и «хиты упали до 0».
 *
 * @param entity - сущность-цель (обычно глубокая копия для безопасной WS-отправки)
 * @param amount - величина изменения ХП (положительное число)
 * @param isHealing - true = лечение (прибавить), false = урон (вычесть)
 * @param damageType - тип урона (для проверки защит); только для урона
 * @param details - подробности удара от вызывающего: крит, кто бил
 * @returns сводка результата применения
 */
export function applyTargetDamage(
  entity: DnDSceneEntity,
  amount: number,
  isHealing: boolean,
  damageType?: string,
  details?: unknown,
): DndDamageApplyResult {
  const hpBefore = resolveEntityCurrentHp(entity);
  const maxHp = resolveEntityMaxHp(entity);

  let finalAmount = amount;
  let defenseOutcome: DamageDefenseOutcome = 'normal';

  // Запрет лечения: «не может восстанавливать хиты»
  if (isHealing) {
    finalAmount = limitEntityHealing(entity, {
      hitPoints: amount,
      temporary: 0,
    }).hitPoints;
  }

  // Учитываем защиты цели: иммунитет (урон 0), сопротивление (½), уязвимость (×2)
  if (!isHealing && damageType) {
    const defenseResult = applyDamageDefenses(
      amount,
      damageType,
      resolveTargetDamageDefenses(
        entity,
        parseDamageHitDetails(details).ignoredResistances,
      ),
    );

    finalAmount = defenseResult.finalDamage;
    defenseOutcome = defenseResult.outcome;
  }

  const tempBefore = resolveEntityTempHp(entity);

  // Урон сначала снимает временные ХП (правило 5e), лечение их не трогает
  const hpChange = applyHpChange({
    hpBefore,
    maxHp,
    tempBefore,
    damage: isHealing ? 0 : finalAmount,
    heal: isHealing ? finalAmount : 0,
  });

  writeEntityHitPoints(entity, {
    current: hpChange.hpAfter,
    temp: hpChange.tempAfter,
  });

  if (!isHealing) {
    const { critical, sourceId, actionId } = parseDamageHitDetails(details);

    recordDamageHit(entity, {
      ...describeHitLoss({
        ...hpChange,
        hpBefore,
        tempBefore,
        damage: finalAmount,
      }),
      types: damageType ? [damageType] : [],
      critical,
      sourceId,
      ...(actionId ? { actionId } : {}),
    });
  }

  return {
    actorName: entity.name,
    hpBefore,
    hpAfter: hpChange.hpAfter,
    tempAbsorbed: hpChange.tempAbsorbed,
    defenseOutcome,
    ...(isHealing ? {} : { damageDealt: Math.max(0, finalAmount) }),
    hpChange: {
      hpBefore,
      hpAfter: hpChange.hpAfter,
      tempBefore,
      tempAfter: hpChange.tempAfter,
      isPublic: isEntityHpShownToPlayers(entity),
    },
  };
}

/**
 * Накладывает эффекты на сущность (мутирует список эффектов копии): отсеивает
 * состояния, к которым цель иммунна, и эффекты, которые на таких состояниях
 * держатся, собирает полноценные condition-эффекты и
 * сливает с текущими (один и тот же статус не стакается: действует самый
 * сильный, при равной силе — новый, 5e 2024). Вызывающий
 * заранее отфильтровал отключённые эффекты.
 *
 * @param entity - сущность-цель (обычно глубокая копия)
 * @param effects - накладываемые эффекты (уже без отключённых)
 * @param origin - источник эффекта (метка в `activeEffects`)
 * @returns обновлённый массив `activeEffects` для записи в сущность
 */
export function applyEffectsToEntity(
  entity: DnDSceneEntity,
  effects: ActiveEffect[],
  origin: EffectOrigin,
): ActiveEffect[] {
  const existing = entity.activeEffects ?? [];

  // Иммунитеты к состояниям: у существ — статические + от активных эффектов,
  // у актёров — от активных эффектов (виды/предметы дают через них). К таким
  // состояниям эффект не накладывается.
  const conditionImmunities = getEntityConditionImmunities(entity);

  // Отсеиваем то, чего не пускает иммунитет. Иммунитет «только от существ этих типов»
  // считается по тому, кто накладывает, — у каждого эффекта он свой
  const applicableEffects = effects.filter((effect) => {
    const immunities = effect.sourceCreatureType
      ? getEntityConditionImmunities(entity, [], effect.sourceCreatureType)
      : conditionImmunities;

    // Состояние старой записи опознаётся по имени: своего ключа у неё нет
    return !isEffectBlockedByImmunity(
      { ...effect, conditionKey: resolveEffectConditionKey(effect) },
      immunities,
    );
  });

  // Один и тот же статус не стакается (5e 2024): действует самый сильный,
  // при равной силе — новый; разные эффекты складываются.
  return mergeAppliedEffects(
    existing,
    applicableEffects.map((effect) => buildEffectForTarget(effect, origin)),
  );
}

/**
 * Боевое состояние цели D&D 5e — единственное, что участник боя вправе изменить
 * у ЧУЖОЙ сущности: очки здоровья (текущие и временные) и активные эффекты.
 *
 * Максимум ХП, характеристики, инвентарь, владелец и прочий лист в снимок НЕ
 * входят и каналом `entity:apply-combat-state` недосягаемы — на этом держится
 * его безопасность.
 */
export interface DndCombatState {
  /** Текущие очки здоровья после применения исхода боя */
  hpCurrent: number;
  /** Временные очки здоровья после применения исхода боя */
  hpTemp: number;
  /**
   * Хиты копии, от которой клиент считал снимок. Есть поле — сервер берёт из
   * `hpCurrent` и `hpTemp` только изменение и применяет его к СВОИМ хитам
   * ({@link settleSnapshotHitPoints}): урон, который он нанёс после копии,
   * иначе откатился бы. Нет поля (старый клиент) — полная замена.
   */
  hpBase?: CombatHitPoints;
  /**
   * Полный список активных эффектов цели после применения исхода боя.
   * Остаётся обязательным: старый сервер разницу не знает и берёт его
   */
  activeEffects: ActiveEffect[];
  /**
   * Разница эффектов относительно копии, от которой клиент считал снимок.
   * Есть поле — сервер сливает её со СВОИМ списком, а `activeEffects` не
   * берёт: конец каста, снявший эффекты после копии, иначе откатился бы.
   * Нет поля (старый клиент, копия без основы) — полная замена, как раньше.
   */
  effectChanges?: EffectChanges;
  /**
   * Счётчики лимитов срабатываний («не чаще раза в ход») целиком. Остаётся
   * для старого сервера: разницу журнала он не знает. Нет поля — счётчики не
   * трогаются.
   */
  effectUsage?: EffectTriggerUsageLedger;
  /**
   * Разница журнала относительно копии: расход приращением, сброс снятием
   * ключа. Есть поле — сервер сливает его со СВОИМ журналом, а `effectUsage`
   * не берёт: расход «раз в ход», записанный после копии, иначе откатился бы
   * и лимит сработал бы второй раз. Нет поля — полная замена, как раньше.
   */
  effectUsageChanges?: TriggerUsageChanges;
  /**
   * Удары, от которых изменились хиты: по ним сервер прогоняет «получил урон»
   * и «хиты упали до 0». Нет поля — событий урона нет (отмена, правка хитов).
   */
  damage?: DamageHit[];
}

/**
 * Меняет ли копия хоть что-нибудь в боевом состоянии относительно основы:
 * хиты, эффекты, журнал срабатываний либо удар с потерей хитов (удар по
 * лежащему на нуле хиты не меняет, но двигает спасброски от смерти).
 *
 * Тот же перечень, по которому сервер решает, принять ли снимок
 * ({@link writeCombatState}): снимок без изменений он не записывает и отвечает
 * `'unchanged'`. Такой снимок клиент не шлёт вовсе — незачем гонять по сети
 * то, что ничего не меняет.
 *
 * @param base - сущность, от которой считали копию
 * @param next - копия после действия
 * @returns `false`, если снимку нечего нести
 */
export function changesCombatState(
  base: DnDSceneEntity,
  next: DnDSceneEntity,
): boolean {
  const effectChanges = diffEffects(
    base.activeEffects ?? [],
    next.activeEffects ?? [],
  );

  return (
    resolveEntityCurrentHp(next) !== resolveEntityCurrentHp(base)
    || resolveEntityTempHp(next) !== resolveEntityTempHp(base)
    || effectChanges.add.length > 0
    || effectChanges.update.length > 0
    || effectChanges.removeIds.length > 0
    || hasTriggerUsageChanges(
      diffTriggerUsage(readTriggerUsage(base), readTriggerUsage(next)),
    )
    || readDamageHits(next).some((hit) => (hit.dealt ?? 0) > 0)
  );
}

/**
 * Снимает с сущности её боевое состояние для отправки на сервер.
 *
 * @param entity - сущность-цель с уже применённым исходом боя
 * @returns снимок боевого состояния
 */
export function pickCombatState(entity: DnDSceneEntity): DndCombatState {
  const damage = readDamageHits(entity);
  const activeEffects = entity.activeEffects ?? [];
  const baseline = readCombatBaseline(entity);

  return {
    hpCurrent: resolveEntityCurrentHp(entity),
    hpTemp: resolveEntityTempHp(entity),
    activeEffects,
    // Разница журнала — всегда, когда есть основа, даже пустая: без неё
    // сервер взял бы журнал копии целиком
    ...(baseline === undefined
      ? {}
      : {
          hpBase: baseline.hitPoints,
          effectChanges: diffEffects(baseline.activeEffects, activeEffects),
          effectUsageChanges: diffTriggerUsage(
            baseline.effectUsage,
            readTriggerUsage(entity),
          ),
        }),
    ...(entity.system.effectUsage === undefined
      ? {}
      : { effectUsage: entity.system.effectUsage }),
    ...(damage.length > 0 ? { damage: [...damage] } : {}),
  };
}

/**
 * Чем кончилась запись боевого снимка. «Менять нечего» и «снимок негоден»
 * различаются: первое — штатный случай (удар по цели с нулём хитов), о
 * втором ядро предупреждает в журнале.
 */
export type CombatStateWrite = 'applied' | 'unchanged' | 'invalid';

/** Zod-схема хитов боевого снимка клиента; удары разбираются поштучно */
const SnapshotHitPointsSchema = z.object({
  hpCurrent: z.number().finite(),
  hpTemp: z.number().finite(),
  hpBase: CombatHitPointsSchema.optional(),
  damage: z.unknown(),
});

/**
 * Хиты, которые боевой снимок оставит у сущности сервера, и его удары, как они
 * легли на эти хиты. Сущность не меняется.
 *
 * @param entity - сущность-цель из состояния мира
 * @param state - снимок боевого состояния от клиента
 * @returns хиты и удары; `null` — хиты снимка негодны
 */
export function resolveSnapshotHitPoints(
  entity: DnDSceneEntity,
  state: unknown,
): SettledHitPoints | null {
  const parsed = SnapshotHitPointsSchema.safeParse(state);

  if (!parsed.success) {
    return null;
  }

  const { hpCurrent, hpTemp, hpBase, damage } = parsed.data;

  return settleSnapshotHitPoints(
    {
      current: resolveEntityCurrentHp(entity),
      temp: resolveEntityTempHp(entity),
    },
    resolveEntityMaxHp(entity),
    {
      current: Math.trunc(hpCurrent),
      temp: Math.trunc(hpTemp),
      ...(hpBase
        ? {
            base: {
              current: Math.trunc(hpBase.current),
              temp: Math.trunc(hpBase.temp),
            },
          }
        : {}),
      hits: parseDamageHits(damage),
    },
  );
}

/**
 * Записывает боевое состояние в сущность на сервере, мутируя её.
 *
 * Снимок пришёл от клиента, поэтому доверия ему нет: ХП проходят через границы
 * СЕРВЕРНОЙ сущности (максимум ХП каналом не меняется, значит лечением за предел
 * не выйти и отрицательных хитов не выставить), а эффекты — через ту же
 * Zod-схему, что и обычное сохранение актёра.
 *
 * @param entity - сущность-цель из состояния мира (мутируется)
 * @param state - снимок боевого состояния от клиента
 * @returns `'applied'` — снимок записан; `'unchanged'` — форма верная, но
 *   менять нечего; `'invalid'` — снимок негоден
 */
export function writeCombatState(
  entity: DnDSceneEntity,
  state: unknown,
): CombatStateWrite {
  if (!isRecord(state)) {
    return 'invalid';
  }

  const { activeEffects, effectUsage } = state;
  const hitPoints = resolveSnapshotHitPoints(entity, state);

  if (!hitPoints) {
    return 'invalid';
  }

  const parsedEffects = ActiveEffectsArraySchema.safeParse(activeEffects);

  if (!parsedEffects.success) {
    return 'invalid';
  }

  const nextEffects = resolveNextEffects(
    entity.activeEffects ?? [],
    parsedEffects.data,
    state.effectChanges,
  );

  // Негодная разница — снимок целиком отвергнут: полный список от копии
  // клиента затёр бы то, что сервер изменил после неё
  if (nextEffects === null) {
    return 'invalid';
  }

  const nextUsage = resolveNextTriggerUsage(
    readTriggerUsage(entity),
    effectUsage,
    state.effectUsageChanges,
  );

  // Негодная разница журнала — снимок отвергнут, как и с негодной разницей
  // эффектов
  if (nextUsage === null) {
    return 'invalid';
  }

  const usageChanged =
    nextUsage !== undefined
    && JSON.stringify(readTriggerUsage(entity)) !== JSON.stringify(nextUsage);

  // Удар по лежащему на нуле хитов ничего не меняет в хитах, но двигает
  // серию спасбросков от смерти
  const dealtOnly = hitPoints.hits.some((hit) => (hit.dealt ?? 0) > 0);

  const changed =
    dealtOnly
    || hitPoints.current !== resolveEntityCurrentHp(entity)
    || hitPoints.temp !== resolveEntityTempHp(entity)
    || JSON.stringify(entity.activeEffects ?? [])
      !== JSON.stringify(nextEffects)
    || usageChanged;

  if (!changed) {
    return 'unchanged';
  }

  writeEntityHitPoints(entity, {
    current: hitPoints.current,
    temp: hitPoints.temp,
  });

  entity.activeEffects = nextEffects;

  if (nextUsage !== undefined) {
    writeTriggerUsage(entity, nextUsage);
  }

  return 'applied';
}

/**
 * Записывает боевое состояние в сущность на сервере — как
 * {@link writeCombatState}, но отвечает одним признаком: изменилась ли она.
 *
 * @param entity - сущность-цель из состояния мира (мутируется)
 * @param state - снимок боевого состояния от клиента
 * @returns true, если снимок принят и сущность изменилась
 */
export function applyCombatState(
  entity: DnDSceneEntity,
  state: unknown,
): boolean {
  return writeCombatState(entity, state) === 'applied';
}

/**
 * Журнал срабатываний, который ляжет на сервере: разница от клиента, слитая с
 * журналом сервера, либо (без разницы) журнал снимка целиком.
 *
 * @param current - журнал сущности на сервере
 * @param fullLedger - поле `effectUsage` снимка
 * @param rawChanges - поле `effectUsageChanges` снимка
 * @returns новый журнал; `undefined` — журнал не трогается (старый клиент
 *   его не прислал); `null` — разница негодна
 */
function resolveNextTriggerUsage(
  current: EffectTriggerUsageLedger,
  fullLedger: unknown,
  rawChanges: unknown,
): EffectTriggerUsageLedger | null | undefined {
  if (rawChanges === undefined) {
    // Счётчики целиком — только если клиент их прислал: снимок без поля не
    // должен стирать счётчики сервера
    return fullLedger === undefined ? undefined : parseTriggerUsage(fullLedger);
  }

  const parsedChanges = TriggerUsageChangesSchema.safeParse(rawChanges);

  return parsedChanges.success
    ? applyTriggerUsageChanges(current, parsedChanges.data)
    : null;
}

/**
 * Список эффектов, который ляжет на сервере: разница от клиента, слитая со
 * списком сервера, либо (без разницы) полный список снимка.
 *
 * @param current - эффекты сущности на сервере
 * @param fullList - полный список снимка, уже проверенный схемой
 * @param rawChanges - поле `effectChanges` снимка
 * @returns новый список; `null` — разница негодна или итог выходит за предел
 */
function resolveNextEffects(
  current: readonly ActiveEffect[],
  fullList: ActiveEffect[],
  rawChanges: unknown,
): ActiveEffect[] | null {
  if (rawChanges === undefined) {
    return fullList;
  }

  const parsedChanges = EffectChangesSchema.safeParse(rawChanges);

  if (!parsedChanges.success) {
    return null;
  }

  const merged = applyEffectChanges(current, parsedChanges.data);

  return ActiveEffectsArraySchema.safeParse(merged).success ? merged : null;
}

/**
 * Возвращает итоговый класс доспеха (КД) сущности с учётом модификаторов.
 * Если передан контекст входящей атаки — учитывает условные бонусы к КД
 * (например, Щит ловли стрел даёт +2 КД от дальнобойных атак) и укрытие цели.
 *
 * Прибавка укрытия кладётся в КД только здесь: окно атаки, снаряды и действия
 * существ спрашивают КД одной этой функцией, и дважды она не сложится.
 *
 * @param entity - сущность-цель
 * @param attackContext - опциональный контекст входящей атаки
 *   (melee/ranged/spell) и укрытие цели от неё
 * @returns эффективное значение КД
 */
export function getEntityArmorClass(
  entity: DnDSceneEntity,
  attackContext?: CoveredAttackContext,
): number {
  const stats = resolveActorStats(entity);

  let totalAC = stats.armorClass;

  if (attackContext) {
    const effects = collectActiveEffects(entity);

    totalAC += evaluateDefensiveACBonus(
      effects,
      attackContext,
      buildResolvedFormulaContext(entity, { stats }),
    );

    totalAC += getCoverBonus(attackContext.cover);
  }

  return totalAC;
}

/**
 * Возвращает набор активных флагов сущности (производных от активных эффектов) —
 * используется механикой попаданий/спасбросков для проверки условий.
 *
 * @param entity - сущность-цель
 * @returns множество активных флагов
 */
export function getEntityActiveFlags(
  entity: DnDSceneEntity,
): ReadonlySet<string> {
  return resolveActorStats(entity).activeFlags;
}

/** Сущность после урона частями и сколько хитов он снял на деле */
export interface DamagedEntityCopy<Entity extends DnDSceneEntity> {
  /** Копия сущности с нанесённым уроном */
  entity: Entity;
  /** Снято хитов после защит цели, вместе с временными */
  dealt: number;
}

/** Часть урона, чьи кости уже брошены */
export interface RolledDamagePart {
  /** Что выпало */
  total: number;
  /** Тип урона: защиты цели считаются по нему */
  type?: string;
}

/**
 * Наносит уже брошенный урон КОПИИ сущности: исходная не меняется. Нужна
 * клиенту, которому нельзя править сущность мира на месте («урон за неудачную
 * попытку вырваться»): копию увозит боевой снимок. Кости здесь не бросаются —
 * их бросил сервер до записи.
 *
 * @param entity - кто получает урон
 * @param parts - брошенные части урона
 * @returns копия с уроном и снятые хиты
 */
export function applyDamagePartsToCopy<Entity extends DnDSceneEntity>(
  entity: Entity,
  parts: readonly RolledDamagePart[],
): DamagedEntityCopy<Entity> {
  const hurt = cloneEntityData(entity);

  for (const part of parts) {
    applyTargetDamage(hurt, Math.max(0, part.total), false, part.type);
  }

  return {
    entity: hurt,
    dealt:
      resolveEntityCurrentHp(entity)
      + resolveEntityTempHp(entity)
      - resolveEntityCurrentHp(hurt)
      - resolveEntityTempHp(hurt),
  };
}
