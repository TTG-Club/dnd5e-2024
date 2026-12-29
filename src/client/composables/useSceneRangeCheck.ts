import type { DistanceUnit, SceneDistanceGrid, Token } from '@vtt/shared';
import type {
  ReachMeasureOptions,
  Spell,
  SpellRangeSource,
} from '@vtt/shared/system/dnd.js';

import { useTargetStore } from '@/stores/targetStore';
import { useWorldMeasureStore } from '@/stores/worldMeasureStore';
import { useWorldStore } from '@/stores/worldStore';
import {
  checkSpellRange,
  getCasterSpellAttackType,
  getSpellMaxRange,
  resolveWorldUnitShort,
  roundSceneDistanceLabel,
  snapSceneDistanceToRulesFoot,
  toReachDistance,
} from '@vtt/shared/system/dnd.js';

import { OUT_OF_RANGE_LABELS } from '../ui/actor/constants';
import { refuseAction } from './actionRefusal';
import { createSceneLevelMeasure } from './sceneLevelMeasure';
import { useWorldEntities } from './useWorldEntities';

/** Результат измерения дистанции между токенами на сцене */
export interface SceneTokenDistance {
  /**
   * Расстояние между краями токенов в 3D (в единицах сцены), приведённое к
   * целому числу футов правил; сквозь стену или перекрытие без проёма —
   * бесконечность
   */
  distance: number;
  /** Единица измерения сцены */
  units: DistanceUnit;
  /**
   * Сетка сцены (единица и масштаб): по ней пределы правил переводятся в
   * единицы сцены правилом совпадения клеток
   */
  scene: SceneDistanceGrid;
  /** Короткая метка единицы измерения (для сообщений) */
  unitLabel: string;
}

/** Результат проверки дистанции каста заклинания */
export interface SpellRangeCheckResult {
  /** Разрешён ли каст по дистанции */
  allowed: boolean;
  /** Предел дистанции заклинания в единицах сцены (null — без ограничений) */
  maxRange: number | null;
  /** Расстояние до цели */
  distance: number;
  /** Метка единицы измерения */
  unitLabel: string;
}

/**
 * Измеряет расстояние между токеном атакующего актора и токеном-целью
 * на текущей сцене.
 *
 * Общая обвязка для проверок дистанции оружия (`dnd5eMacros.ts`),
 * действий существ (`useCreatureRangeCheck.ts`) и заклинаний.
 *
 * Токенов у атакующего может быть несколько: мастер ставит одно существо на
 * сцену несколько раз, и у всех копий общий id. Какая из них атакует, лист не
 * знает, поэтому мерить надо от ближайшей к цели. Раньше брался первый
 * попавшийся токен — атака «дальнего» гоблина давала помеху за дистанцию или
 * «цель вне досягаемости», хотя бил тот, что стоит рядом.
 *
 * Цель — единственная фишка самого атакующего: расстояние 0. Применение «на
 * цель» с дальностью допускает получателем самого применившего.
 *
 * Мера — в 3D, с этажами и высотой полёта (`sceneLevels.ts` движка): летун в
 * 10 футах над головой — 10 футов, а цель за перекрытием без проёма или за
 * стеной (на высоте её отрезка) не достаётся вовсе — ни ударом, ни
 * заклинанием. Туман мешает, только когда цель надо видеть.
 *
 * @param attackerActorId - ID актора-атакующего (ищутся его токены)
 * @param targetTokenId - ID токена-цели
 * @param options - чего требует удар от цели
 * @returns расстояние и единицы измерения, либо null (нет сцены / токенов)
 */
export function measureTokenDistanceOnScene(
  attackerActorId: string,
  targetTokenId: string,
  options?: ReachMeasureOptions,
): SceneTokenDistance | null {
  const worldStore = useWorldStore();
  const scene = worldStore.currentScene;

  if (!scene?.tokens) {
    return null;
  }

  const targetToken = scene.tokens.find(
    (token: Token) => token.id === targetTokenId,
  );

  if (!targetToken) {
    return null;
  }

  const measure = createSceneLevelMeasure(scene, options);

  // Сама цель в кандидаты не входит: гоблин может целиться в другую копию
  // того же существа, и тогда «ближайший» оказался бы самой целью
  const distances = scene.tokens
    .filter(
      (token: Token) =>
        token.actorId === attackerActorId && token.id !== targetTokenId,
    )
    .map((token: Token) => toReachDistance(measure(token, targetToken)));

  // Других фишек у атакующего нет, а цель — его собственная: до себя 0.
  // Иначе выбрать себя получателем (выпить своё зелье) было бы нельзя
  const isSelfTarget =
    distances.length === 0 && targetToken.actorId === attackerActorId;

  if (distances.length === 0 && !isSelfTarget) {
    return null;
  }

  // Сетка сцены целиком: у сцены в своей единице системы мер (шаги) в ней
  // лежит стандартная клетка, по которой ядро пересчитывает футы правил
  const sceneGrid = scene.gridSettings;
  const { units } = sceneGrid;

  // На сетке расстояние и так кратно клетке. Без сетки оно непрерывное, и
  // приведение к целому футу правил — допуск в полфута: фишка, поставленная
  // «почти вплотную» (5,4 фт), досягаема так же, как стоящая вплотную. На
  // сцене 1,5 м на клетку соседняя фишка — ровно 1,5 м, те же 5 футов
  return {
    distance: isSelfTarget
      ? 0
      : snapSceneDistanceToRulesFoot(Math.min(...distances), sceneGrid),
    units,
    scene: sceneGrid,
    unitLabel: resolveWorldUnitShort(units, useWorldMeasureStore().measure),
  };
}

/**
 * Проверяет дистанцию каста заклинания до токена-цели на текущей сцене.
 *
 * @param spell - заклинание
 * @param casterActorId - ID актора-заклинателя
 * @param targetTokenId - ID токена-цели
 * @returns результат проверки или null (нет сцены / токенов)
 */
export function checkSpellRangeOnScene(
  spell: Spell,
  casterActorId: string,
  targetTokenId: string,
): SpellRangeCheckResult | null {
  const caster = useWorldEntities().findCurrentDndEntity(casterActorId);

  const measurement = measureTokenDistanceOnScene(
    casterActorId,
    targetTokenId,
    { needsSight: getCasterSpellAttackType(spell, caster) === undefined },
  );

  if (!measurement) {
    return null;
  }

  const rangeResult = checkSpellRange(
    spell,
    measurement.distance,
    measurement.scene,
  );

  return {
    ...rangeResult,
    distance: measurement.distance,
    unitLabel: measurement.unitLabel,
  };
}

/**
 * Предел дистанции каста заклинания в единицах текущей сцены.
 *
 * Используется для ограничения точки размещения AoE-шаблона радиусом
 * дистанции каста от токена заклинателя.
 *
 * @param spell - заклинание
 * @returns предел дистанции в единицах сцены (null — без ограничения
 *   или нет открытой сцены)
 */
export function getSpellMaxRangeOnScene(
  spell: SpellRangeSource,
): number | null {
  const scene = useWorldStore().currentScene;

  if (!scene) {
    return null;
  }

  return getSpellMaxRange(spell, scene.gridSettings);
}

/**
 * Предел дистанции для точки области существа — заклинания либо действия.
 *
 * Приложение меряет предел от первой найденной фишки заклинателя, а мастер
 * ставит одно существо на сцену несколько раз — у копий общий id. Какая из них
 * действует, лист не знает, и предел от чужой копии прижал бы область не там:
 * у существа с несколькими фишками предела нет, расстояние решает мастер —
 * README, § «Чего не хватает для полноценного SDK», п. 8.
 *
 * @param source - заклинание либо действие с областью
 * @param creatureId - ID существа
 * @returns предел дистанции в единицах сцены (null — без ограничения)
 */
export function getCreatureAreaRangeOnScene(
  source: SpellRangeSource,
  creatureId: string,
): number | null {
  const tokens = useWorldStore().currentScene?.tokens ?? [];

  const creatureTokens = tokens.filter(
    (token: Token) => token.actorId === creatureId,
  );

  return creatureTokens.length > 1 ? null : getSpellMaxRangeOnScene(source);
}

/**
 * Гейт по дистанции для конкретного токена-цели: если цель вне дистанции
 * заклинания — говорит об этом действовавшему и блокирует действие.
 *
 * Используется и для одиночной цели (`isSpellCastBlockedByRange`),
 * и per-target при распределении снарядов (`projectileStore`).
 *
 * @param spell - заклинание
 * @param casterActorId - ID актора-заклинателя
 * @param targetTokenId - ID токена-цели
 * @returns true, если действие заблокировано (цель вне дистанции)
 */
export function isSpellTargetBlockedByRange(
  spell: Spell,
  casterActorId: string,
  targetTokenId: string,
): boolean {
  const rangeCheck = checkSpellRangeOnScene(
    spell,
    casterActorId,
    targetTokenId,
  );

  if (!rangeCheck || rangeCheck.allowed) {
    return false;
  }

  // Предел показываем явно, чтобы расстояние до цели не читалось как требование
  const maxRangeSuffix =
    rangeCheck.maxRange === null
      ? ''
      : `${OUT_OF_RANGE_LABELS.spellRangePrefix}${roundSceneDistanceLabel(rangeCheck.maxRange)} ${rangeCheck.unitLabel}`;

  refuseAction(
    spell.name,
    `${OUT_OF_RANGE_LABELS.outOfSpellRange}${formatSceneDistance(rangeCheck.distance, rangeCheck.unitLabel)}${maxRangeSuffix}${OUT_OF_RANGE_LABELS.close}`,
  );

  return true;
}

/**
 * Расстояние до цели для сообщений: число с единицей, а цель за преградой —
 * словами (бесконечность в тексте ничего не скажет).
 *
 * @param distance - расстояние
 * @param unitLabel - единица
 * @returns подпись
 */
export function formatSceneDistance(
  distance: number,
  unitLabel: string,
): string {
  return Number.isFinite(distance)
    ? `${roundSceneDistanceLabel(distance)} ${unitLabel}`
    : OUT_OF_RANGE_LABELS.behindBarrier;
}

/**
 * Удар оружием или действие существа не достаёт до цели: отказ действовавшему.
 * Один на оба пути — вкладку снаряжения, лист существа и горячую панель.
 *
 * @param sourceName - чем бьют
 * @param measurement - расстояние до цели
 * @param measurement.distance - расстояние
 * @param measurement.unitLabel - единица
 */
export function refuseOutOfReach(
  sourceName: string,
  measurement: { distance: number; unitLabel: string },
): void {
  refuseAction(
    sourceName,
    `${OUT_OF_RANGE_LABELS.outOfReach}${formatSceneDistance(measurement.distance, measurement.unitLabel)}${OUT_OF_RANGE_LABELS.close}`,
  );
}

/**
 * Гейт каста по дистанции: если выбрана цель и она вне дистанции заклинания —
 * говорит об этом действовавшему и блокирует каст.
 *
 * Зеркалирует поведение оружейной атаки (`weapon-attack` в `dnd5eMacros.ts`):
 * без выбранной цели каст не блокируется. AoE-заклинания ограничиваются
 * точкой размещения шаблона, снаряды — per-target проверкой при назначении.
 *
 * @param spell - заклинание
 * @param casterActorId - ID актора-заклинателя
 * @returns true, если каст заблокирован (цель вне дистанции)
 */
export function isSpellCastBlockedByRange(
  spell: Spell,
  casterActorId: string,
): boolean {
  const targetStore = useTargetStore();

  if (!targetStore.targetTokenId) {
    return false;
  }

  return isSpellTargetBlockedByRange(
    spell,
    casterActorId,
    targetStore.targetTokenId,
  );
}
