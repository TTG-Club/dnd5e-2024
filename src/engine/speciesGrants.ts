import type { DnDActor } from './dndEntities.js';
import type { FeatData } from './featTypes.js';
import type { GrantedSpellSource } from './grantedSpells.js';
import type {
  GrantedSpellRef,
  SpeciesDefinition,
  SpeciesFeature,
} from './speciesTypes.js';
import type { ActorCounterState, MovementType } from './types.js';

import { counterIdentity } from './counterIds.js';
import {
  buildFeatCounters,
  isSpeciesCounter,
  speciesCounterOwnerId,
} from './featGrants.js';

/**
 * Хелперы расчёта уровне-зависимых даров вида.
 *
 * Особенности вида могут появляться на разных уровнях персонажа и быть
 * привязаны к выбранному подвиду. Подвид задаётся двумя способами (дуал-рид):
 * легаси-вариантами внутри особенностей (`chosenSubspecies` — ключи выбранных
 * `SpeciesFeature.choices`) либо самостоятельной записью-подвидом с `parentKey`
 * (`subspecies`). Эти чистые функции используются и мастером настройки вида
 * (применение при добавлении), и листом актёра (пересчёт скорости/тёмного
 * зрения при повышении уровня).
 */

/** Оси скорости движения, которыми оперируют дары вида. */
const MOVEMENT_AXES: ReadonlyArray<
  Extract<MovementType, keyof SpeciesDefinition['speed']>
> = ['walk', 'fly', 'swim', 'climb', 'burrow'];

/**
 * Собирает плоский список особенностей вида с учётом выбранного подвида:
 * базовые особенности вида, особенности выбранных легаси-вариантов и
 * особенности записи-подвида. Уровень НЕ фильтруется — это делает вызывающий
 * код (для применения хранит все, для показа фильтрует по достижению уровня).
 *
 * @param definition - определение вида
 * @param chosenSubspecies - выбранные ключи легаси-вариантов
 * @param subspecies - выбранная запись-подвид; пусто — не выбрана
 * @returns базовые особенности + особенности выбранного подвида
 */
export function collectSpeciesFeatures(
  definition: SpeciesDefinition,
  chosenSubspecies: ReadonlyArray<string>,
  subspecies?: SpeciesDefinition | null,
): SpeciesFeature[] {
  const features: SpeciesFeature[] = [];

  for (const feature of definition.features) {
    features.push(feature);

    for (const choice of feature.choices ?? []) {
      if (!chosenSubspecies.includes(choice.key)) {
        continue;
      }

      for (const subspeciesFeature of choice.features ?? []) {
        features.push(subspeciesFeature);
      }
    }
  }

  for (const feature of subspecies?.features ?? []) {
    features.push(feature);
  }

  return features;
}

/**
 * Активна ли особенность на текущем уровне персонажа.
 *
 * @param feature - особенность вида
 * @param totalLevel - суммарный уровень персонажа
 * @returns true, если особенность уже получена по уровню
 */
export function isSpeciesFeatureActive(
  feature: SpeciesFeature,
  totalLevel: number,
): boolean {
  return (feature.level ?? 1) <= totalLevel;
}

/**
 * Считает итоговую скорость движения вида: базовая скорость плюс «не ниже»
 * прибавки от записи-подвида и от активных на текущем уровне особенностей.
 *
 * Скорости из `featData.modifiers` сюда не входят: их применяет синтетический
 * эффект даров (`buildFeatGrantEffect`), живущий на акторе своей записью.
 *
 * @param definition - определение вида
 * @param totalLevel - суммарный уровень персонажа
 * @param chosenSubspecies - выбранные ключи легаси-вариантов
 * @param subspecies - выбранная запись-подвид; пусто — не выбрана
 * @returns скорость по осям walk/fly/swim/climb/burrow
 */
export function computeSpeciesMovement(
  definition: SpeciesDefinition,
  totalLevel: number,
  chosenSubspecies: ReadonlyArray<string>,
  subspecies?: SpeciesDefinition | null,
): Record<(typeof MOVEMENT_AXES)[number], number> {
  const movement: Record<(typeof MOVEMENT_AXES)[number], number> = {
    walk: definition.speed.walk,
    fly: definition.speed.fly ?? 0,
    swim: definition.speed.swim ?? 0,
    climb: definition.speed.climb ?? 0,
    burrow: definition.speed.burrow ?? 0,
  };

  if (subspecies) {
    for (const axis of MOVEMENT_AXES) {
      const value = subspecies.speed[axis];

      if (typeof value === 'number' && value > movement[axis]) {
        movement[axis] = value;
      }
    }
  }

  const features = collectSpeciesFeatures(
    definition,
    chosenSubspecies,
    subspecies,
  );

  for (const feature of features) {
    if (!feature.movement || feature.isInformationalOnly) {
      continue;
    }

    if (!isSpeciesFeatureActive(feature, totalLevel)) {
      continue;
    }

    for (const axis of MOVEMENT_AXES) {
      const value = feature.movement[axis];

      if (typeof value === 'number' && value > movement[axis]) {
        movement[axis] = value;
      }
    }
  }

  return movement;
}

/**
 * Считает дальность тёмного зрения вида: максимум из легаси-даров `darkvision`,
 * блоков `featData` (записи, подвида и активных особенностей) и активных на
 * текущем уровне особенностей с полем `darkvision`.
 *
 * @param definition - определение вида
 * @param totalLevel - суммарный уровень персонажа
 * @param chosenSubspecies - выбранные ключи легаси-вариантов
 * @param subspecies - выбранная запись-подвид; пусто — не выбрана
 * @returns дальность тёмного зрения в футах (0, если нет)
 */
export function computeSpeciesDarkvision(
  definition: SpeciesDefinition,
  totalLevel: number,
  chosenSubspecies: ReadonlyArray<string>,
  subspecies?: SpeciesDefinition | null,
): number {
  let darkvision = 0;

  const raise = (value: number | undefined): void => {
    if (typeof value === 'number' && value > darkvision) {
      darkvision = value;
    }
  };

  for (const record of subspecies ? [definition, subspecies] : [definition]) {
    for (const grant of record.grants ?? []) {
      if (grant.type === 'darkvision') {
        raise(grant.range);
      }
    }

    raise(record.featData?.darkvision);
  }

  const features = collectSpeciesFeatures(
    definition,
    chosenSubspecies,
    subspecies,
  );

  for (const feature of features) {
    if (feature.isInformationalOnly) {
      continue;
    }

    if (!isSpeciesFeatureActive(feature, totalLevel)) {
      continue;
    }

    raise(feature.darkvision);
    raise(feature.featData?.darkvision);
  }

  return darkvision;
}

/**
 * Дальность обычного зрения вида: запись-подвид переопределяет родителя, как
 * и скоростью. Ни у кого не задано — `undefined`: токен оставляет свою
 * дальность, а не сбрасывается в «без ограничений».
 *
 * @param definition - определение вида
 * @param subspecies - выбранная запись-подвид; пусто — не выбрана
 * @returns дальность в футах либо `undefined`
 */
export function resolveSpeciesVision(
  definition: SpeciesDefinition,
  subspecies?: SpeciesDefinition | null,
): number | undefined {
  return subspecies?.vision ?? definition.vision;
}

/** Один источник блока даров `featData` у вида: запись целиком или особенность. */
export interface SpeciesFeatDataSource {
  /** Стабильный ключ источника — им подписываются эффект даров и ответы игрока. */
  sourceKey: string;
  /** Название источника — им подписывается эффект даров на акторе. */
  sourceName: string;
  featData: FeatData;
}

/**
 * Собирает источники блоков даров `featData` вида: сама запись, запись-подвид и
 * активные на текущем уровне особенности (включая особенности подвида и
 * выбранных легаси-вариантов). Информационные особенности даров не дают.
 *
 * Общий для мастера (применение и вопросы к игроку) и отката: оба обязаны
 * видеть один и тот же список источников, иначе снятие вида оставило бы дары.
 *
 * @param definition - определение вида
 * @param totalLevel - суммарный уровень персонажа
 * @param chosenSubspecies - выбранные ключи легаси-вариантов
 * @param subspecies - выбранная запись-подвид; пусто — не выбрана
 * @returns источники блоков даров в порядке применения
 */
export function collectSpeciesFeatDataSources(
  definition: SpeciesDefinition,
  totalLevel: number,
  chosenSubspecies: ReadonlyArray<string>,
  subspecies?: SpeciesDefinition | null,
): SpeciesFeatDataSource[] {
  const sources: SpeciesFeatDataSource[] = [];

  if (definition.featData) {
    sources.push({
      sourceKey: definition.key,
      sourceName: definition.name,
      featData: definition.featData,
    });
  }

  if (subspecies?.featData) {
    sources.push({
      sourceKey: subspecies.key,
      sourceName: subspecies.name,
      featData: subspecies.featData,
    });
  }

  const features = collectSpeciesFeatures(
    definition,
    chosenSubspecies,
    subspecies,
  );

  for (const feature of features) {
    if (!feature.featData || feature.isInformationalOnly) {
      continue;
    }

    if (!isSpeciesFeatureActive(feature, totalLevel)) {
      continue;
    }

    sources.push({
      sourceKey: `feature:${feature.key}`,
      sourceName: feature.name,
      featData: feature.featData,
    });
  }

  return sources;
}

/**
 * Пересобирает ресурсы вида по его источникам даров на текущем уровне.
 *
 * Источники — те же, что применяет мастер ({@link collectSpeciesFeatDataSources}):
 * запись, подвид и активные на уровне особенности. Считаются ресурсы тем же
 * {@link buildFeatCounters}, что и у черты: ступени идут от уровня персонажа,
 * потраченное сохраняется, а ресурс, которого до сих пор не было, приходит
 * полным. Ресурсы вида, чьих источников больше нет (вид сменили, подвид другой),
 * снимаются.
 *
 * Счётчики остаются на своих местах: пересчёт идёт на каждой смене уровня, и
 * плитки листа не должны каждый раз переезжать в конец списка.
 *
 * @param actor - лист персонажа: уровень, характеристики, бонус мастерства
 * @param counters - текущий список счётчиков актора
 * @param sources - источники даров вида; пусто — ресурсов вида не остаётся
 * @param featDataChoices - ответы игрока по ключу источника: из них берётся
 * заклинательная характеристика для `@mod.spell`
 * @returns новый список: чужие счётчики как были, ресурсы вида пересчитаны
 */
export function refreshSpeciesCounters(
  actor: DnDActor,
  counters: ReadonlyArray<ActorCounterState>,
  sources: ReadonlyArray<SpeciesFeatDataSource>,
  featDataChoices: Record<string, Record<string, string[]>> = {},
): ActorCounterState[] {
  const rebuilt = new Map<string, ActorCounterState>();

  for (const source of sources) {
    const built = buildFeatCounters(
      {
        id: speciesCounterOwnerId(source.sourceKey),
        featData: source.featData,
        choices: featDataChoices[source.sourceKey],
      },
      actor,
      counters,
    );

    for (const counter of built) {
      rebuilt.set(counterIdentity(counter), counter);
    }
  }

  const result: ActorCounterState[] = [];

  for (const counter of counters) {
    if (!isSpeciesCounter(counter)) {
      result.push(counter);

      continue;
    }

    const identity = counterIdentity(counter);
    const replacement = rebuilt.get(identity);

    // Взятая замена убирается из очереди: повтор того же ресурса в списке
    // второй плиткой не вернётся
    if (replacement) {
      result.push(replacement);
      rebuilt.delete(identity);
    }
  }

  return [...result, ...rebuilt.values()];
}

/**
 * Снимает с листа все ресурсы, выданные видом.
 *
 * @param counters - текущий список счётчиков актора
 * @returns счётчики без ресурсов вида
 */
export function removeSpeciesCounters(
  counters: ReadonlyArray<ActorCounterState>,
): ActorCounterState[] {
  return counters.filter((counter) => !isSpeciesCounter(counter));
}

/**
 * Уровень персонажа, на котором вид выдаёт заклинание: уровень особенности или
 * уровень самого заклинания, смотря что позже.
 *
 * @param feature - особенность вида
 * @param ref - заклинание особенности
 * @returns уровень персонажа, с которого заклинание доступно
 */
export function speciesSpellOpensAt(
  feature: Pick<SpeciesFeature, 'level'>,
  ref: Pick<GrantedSpellRef, 'requiredLevel'>,
): number {
  return Math.max(feature.level ?? 1, ref.requiredLevel ?? 1);
}

/**
 * Выдан ли видом заклинание на этом уровне персонажа.
 *
 * Вид выбирают и до класса, когда уровней ещё нет, — такой лист считается
 * персонажем первого уровня, иначе вид не выдал бы даже заговор.
 *
 * @param feature - особенность вида
 * @param ref - заклинание особенности
 * @param characterLevel - суммарный уровень персонажа (0 — классов ещё нет)
 * @returns true, если заклинание уже открыто
 */
export function isSpeciesSpellOpen(
  feature: Pick<SpeciesFeature, 'level'>,
  ref: Pick<GrantedSpellRef, 'requiredLevel'>,
  characterLevel: number,
): boolean {
  return speciesSpellOpensAt(feature, ref) <= Math.max(1, characterLevel);
}

/**
 * Собирает связи «заклинание компендиума → особенность-источник» из вида —
 * включая особенности легаси-вариантов и записи-подвида. Берёт только
 * связанные с компендиумом (`spellId`) заклинания; дедуп по `spellId`.
 * Используется резолвером granted-заклинаний для подгрузки данных из
 * компендиума.
 *
 * Заклинание открывается на уровне персонажа: на уровне особенности или на своём
 * `requiredLevel`, смотря что позже. У «Наследия преисподней» особенность одна, а
 * заклинания 3-го и 5-го уровня приходят позже заговора — без проверки вид
 * выдавал бы их сразу.
 *
 * @param definition - определение вида
 * @param subspecies - выбранная запись-подвид; пусто — не выбрана
 * @param options - ограничения выдачи
 * @param options.characterLevel - суммарный уровень персонажа (0 — классов ещё
 *   нет, считается первым); пусто — без проверки уровня
 * @param options.featureChoices - выбранные легаси-варианты (ключ особенности →
 *   ключ варианта); пусто — особенности всех вариантов
 * @returns источники granted-заклинаний (только со `spellId`)
 */
export function collectSpeciesGrantedSpellSources(
  definition: SpeciesDefinition,
  subspecies?: SpeciesDefinition | null,
  options: {
    characterLevel?: number;
    featureChoices?: Record<string, string>;
  } = {},
): GrantedSpellSource[] {
  const { characterLevel, featureChoices } = options;
  const sources: GrantedSpellSource[] = [];
  const seenSpellIds = new Set<string>();

  const addFromFeature = (feature: SpeciesFeature): void => {
    if (feature.isInformationalOnly) {
      return;
    }

    for (const ref of feature.grantedSpells ?? []) {
      if (!ref.spellId || seenSpellIds.has(ref.spellId)) {
        continue;
      }

      if (
        characterLevel !== undefined
        && !isSpeciesSpellOpen(feature, ref, characterLevel)
      ) {
        continue;
      }

      seenSpellIds.add(ref.spellId);

      sources.push({
        spellId: ref.spellId,
        featureName: feature.name,
        packId: ref.packId,
        // Врождённые заклинания вида доступны без подготовки по правилу источника.
        alwaysPrepared: ref.alwaysPrepared ?? true,
        ...(ref.freeCastCounter
          ? { freeCastCounter: ref.freeCastCounter }
          : {}),
      });
    }
  };

  for (const feature of definition.features) {
    addFromFeature(feature);

    for (const choice of feature.choices ?? []) {
      if (featureChoices && featureChoices[feature.key] !== choice.key) {
        continue;
      }

      for (const choiceFeature of choice.features ?? []) {
        addFromFeature(choiceFeature);
      }
    }
  }

  for (const feature of subspecies?.features ?? []) {
    addFromFeature(feature);
  }

  return sources;
}
