import type { IncomingAttackContext } from '@vtt/shared';
import type {
  AbilityType,
  AttackRollMode,
  DnDSceneEntity,
  EffectTriggerAttackRole,
  HeldAttackEffect,
} from '@vtt/shared/system/dnd.js';

import type { AttackRollSnapshot } from './attackRollSnapshot';

import { useProjectileStore } from '@/stores/projectileStore';
import { useWorldStore } from '@/stores/worldStore';
import {
  buildAttackRollEvent,
  buildSpellCastEvent,
  cloneEntityData,
  hasServerAttackRollTriggers,
  isDndSceneEntity,
  listHeldAttackEffects,
  listSpellCastSources,
  runAttackRollTriggers,
  runSpellCastTriggers,
  toTriggerAttackKinds,
} from '@vtt/shared/system/dnd.js';

import {
  isEntityInCombat,
  resolveActiveTurnActorId,
  resolveCombatRound,
} from './encounterTurn';
import { changeEntityCombatState } from './entityCombatWrite';
import { resolveClientSceneSight } from './sceneSightFacts';
import { emitSystemClientEvent } from './systemClientEvents';
import { useWorldEntities } from './useWorldEntities';

/**
 * События срабатываний эффектов, которые происходят на клиенте: бросок атаки
 * и каст заклинания.
 *
 * Бросок атаки делает окно броска (`DiceRollModal`). Простые срабатывания («на
 * своей следующей атаке», «на следующей атаке по носителю» — снятие и
 * наложения) расходуются здесь до броска, одной точкой для макросов хотбара и
 * листов. Срабатывания с шансом, костями, спасброском, уроном и действиями
 * другой стороне выполняет сервер: окно сообщает о броске, когда урон атаки уже записан.
 *
 * Израсходованный эффект действует на саму эту атаку и уходит после неё:
 * расход уезжает на сервер сразу, а бросок запоминает израсходованные эффекты
 * в снимке (`AttackRollSnapshot`) — по нему разбор считает удар, пришёл ответ
 * сервера или нет (`attackRollSnapshot.ts`).
 */

/** Лог-префикс событий срабатываний */
const TRIGGER_EVENTS_LOG_PREFIX = '[EffectTriggers]';

/**
 * Назначенные цели серии снарядов.
 *
 * @returns id сущностей-целей без повторов
 */
export function listProjectileTargetIds(): string[] {
  const projectileStore = useProjectileStore();
  const scene = useWorldStore().currentScene;

  if (!projectileStore.isActive || !scene) {
    return [];
  }

  const tokensById = new Map(scene.tokens.map((token) => [token.id, token]));
  const targetIds = new Set<string>();

  for (const tokenId of projectileStore.assignedTargets.keys()) {
    const actorId = tokensById.get(tokenId)?.actorId;

    if (actorId) {
      targetIds.add(actorId);
    }
  }

  return [...targetIds];
}

/**
 * D&D-сущность мира по id в момент броска.
 *
 * @param entityId - сущность
 * @returns сущность либо `undefined`
 */
function findDndWorldEntity(entityId: string): DnDSceneEntity | undefined {
  const current = useWorldEntities().findCurrentWorldEntity(entityId);

  return current && isDndSceneEntity(current) ? current : undefined;
}

/** Сторона броска атаки с другой стороной для условий */
interface AttackRollSide {
  entityId: string;
  role: EffectTriggerAttackRole;
  /** Другая сторона: цель для атакующего, атакующий для цели */
  otherId?: string;
}

/** Чем бьют: условия об атаке читают вид */
interface AttackRollKind {
  /** Тип атаки; нет — вид атаки условиям неизвестен */
  attackType?: IncomingAttackContext['attackType'];
  /** Безоружный удар: «безоружная» вместо «оружием» */
  unarmed?: boolean;
  /** Характеристика, которой считается атака, — для «атака Силой» */
  ability?: AbilityType;
  /** Удар из запаса бесплатных ударов («Шквал ударов») */
  flurry?: boolean;
}

/**
 * Прогоняет срабатывания броска атаки у одной стороны и отправляет итог.
 *
 * Сущность берётся из мира в момент броска, а не из листа: лист может держать
 * свою копию, и её старые хиты ушли бы боевым каналом вместе со снятием.
 *
 * @param side - сторона атаки
 * @param rollMode - режим броска для условий «с преимуществом»
 * @param attackKind - чем бьют: условия об атаке читают вид
 * @returns эффекты стороны, израсходованные броском, — какими были до него;
 *   расхода не было — пусто
 */
function settleAttackRollSide(
  side: AttackRollSide,
  rollMode: AttackRollMode,
  attackKind: AttackRollKind = {},
): HeldAttackEffect[] {
  const { entityId, role } = side;

  let held: HeldAttackEffect[] = [];

  // Боевым каналом: снятие с ЦЕЛИ сервер принимает только так — полную замену
  // чужой сущности он берёт лишь от владельца. Снимок несёт разницу эффектов:
  // запись урона, которую оркестратор соберёт позже из стора (ответ сервера
  // ещё не пришёл), снятый здесь эффект не вернёт — правка стора на месте
  // для этого больше не нужна
  changeEntityCombatState(entityId, (current) => {
    // Deep clone: shallow spread теряет вложенные Vue reactive-свойства
    const updated = cloneEntityData(current);

    const result = runAttackRollTriggers(updated, role, {
      inCombat: isEntityInCombat(entityId),
      activeTurnActorId: resolveActiveTurnActorId(),
      combatRound: resolveCombatRound(),
      sight: resolveClientSceneSight(),
      other: side.otherId ? findDndWorldEntity(side.otherId) : undefined,
      roll: {
        hasAdvantage: rollMode === 'advantage',
        hasDisadvantage: rollMode === 'disadvantage',
      },
      ...(attackKind.attackType
        ? {
            attack: {
              kinds: toTriggerAttackKinds(attackKind.attackType, {
                unarmed: attackKind.unarmed,
              }),
              ...(attackKind.ability ? { ability: attackKind.ability } : {}),
              ...(attackKind.flurry === true ? { flurry: true } : {}),
            },
          }
        : {}),
    });

    if (!result.changed) {
      return null;
    }

    // Копии: запись стора ответ сервера заменит, а удар считается по
    // эффектам, какими они были до расхода
    held = cloneEntityData(
      listHeldAttackEffects(
        current.activeEffects ?? [],
        updated.activeEffects ?? [],
      ),
    );

    return updated;
  });

  return held;
}

/**
 * Бросок атаки состоялся (попадание или промах): расходует срабатывания
 * атакующего и целей. Зовётся ДО броска — снятие эффекта должно опередить эмит
 * урона по цели, иначе два полных снимка сущности гонятся.
 *
 * Сбой расхода не срывает сам бросок: эффект останется, а атака пройдёт.
 *
 * @param attackerId - атакующая сущность
 * @param options - цели и режим броска
 * @param options.targetIds - по кому бросали: цель окна в момент нажатия либо
 *   назначенные цели снарядов ({@link listProjectileTargetIds})
 * @param options.rollMode - режим броска атаки
 * @param options.attackType - чем бьют: условия об атаке читают вид
 * @param options.unarmed - безоружный удар: вид атаки «безоружная», а не
 *   «оружием»
 * @param options.ability - характеристика, которой считается атака
 * @param options.flurry - удар из запаса бесплатных ударов
 * @returns снимок броска: цели (для сообщения серверу после урона) и
 *   эффекты сторон, израсходованные броском, — по ним считается этот удар
 */
export function dispatchAttackRollTriggers(
  attackerId: string,
  options: {
    targetIds: readonly string[];
    rollMode: AttackRollMode;
    attackType?: IncomingAttackContext['attackType'];
    unarmed?: boolean;
    ability?: AbilityType;
    flurry?: boolean;
  },
): AttackRollSnapshot {
  const { targetIds } = options;
  const held = new Map<string, HeldAttackEffect[]>();

  /**
   * Расходует срабатывания стороны и запоминает израсходованные эффекты.
   *
   * @param side - сторона атаки
   */
  const settle = (side: AttackRollSide): void => {
    const consumed = settleAttackRollSide(side, options.rollMode, {
      attackType: options.attackType,
      unarmed: options.unarmed,
      ability: options.ability,
      flurry: options.flurry,
    });

    if (consumed.length > 0) {
      held.set(side.entityId, consumed);
    }
  };

  try {
    // Другая сторона атакующего однозначна только при одной цели
    settle({
      entityId: attackerId,
      role: 'attacker',
      otherId: targetIds.length === 1 ? targetIds[0] : undefined,
    });

    for (const targetId of targetIds) {
      settle({ entityId: targetId, role: 'target', otherId: attackerId });
    }
  } catch (error) {
    console.error(TRIGGER_EVENTS_LOG_PREFIX, error);
  }

  return { attackerId, targetIds, held };
}

/**
 * Сообщает серверу о броске атаки, когда его урон уже записан: сервер выполнит
 * срабатывания со спасброском, уроном и действиями другой стороне. Если таких
 * у сторон нет, событие не шлётся.
 *
 * @param attackerId - атакующая сущность
 * @param targetIds - цели броска
 * @param rollMode - режим броска атаки
 * @param landed - попал ли бросок; не задано — к этому времени неизвестно
 *   (серия снарядов: броски делает вызывающий уже после события)
 * @param critical - попадание критическое: урон срабатываний цели этой атаки
 *   удвоит кости
 * @param sneakAttack - в урон вошли кости Скрытой атаки
 * @param attackKind - чем бьют: вид атаки, характеристика, удар из запаса —
 *   для условий срабатываний сервера
 */
export function reportAttackRoll(
  attackerId: string,
  targetIds: readonly string[],
  rollMode: AttackRollMode,
  landed?: boolean,
  critical = false,
  sneakAttack = false,
  attackKind: AttackRollKind = {},
): void {
  const attacker = findDndWorldEntity(attackerId);

  const needsServer =
    (attacker !== undefined
      && hasServerAttackRollTriggers(attacker, 'attacker'))
    || targetIds.some((targetId) => {
      const target = findDndWorldEntity(targetId);

      return (
        target !== undefined && hasServerAttackRollTriggers(target, 'target')
      );
    });

  if (needsServer) {
    emitSystemClientEvent(
      buildAttackRollEvent(
        attackerId,
        targetIds,
        rollMode,
        landed,
        critical,
        sneakAttack,
        {
          ...(attackKind.attackType
            ? {
                kinds: toTriggerAttackKinds(attackKind.attackType, {
                  unarmed: attackKind.unarmed,
                }),
              }
            : {}),
          ability: attackKind.ability,
          flurry: attackKind.flurry,
        },
      ),
    );
  }
}

/**
 * Носитель наложил заклинание: выполняет его срабатывания «накладывает
 * заклинание» — засада кончается заклинанием с вербальным компонентом,
 * «Невидимость» 2024 — любым. Зовётся в момент, когда каст состоялся (ход и
 * ячейка потрачены), до спасбросков и урона.
 *
 * Срабатывания с шансом и костями выполняет сервер — по событию каста.
 *
 * Сбой не срывает каст: эффект останется, а заклинание пройдёт.
 *
 * @param casterId - заклинатель
 * @param verbal - у заклинания вербальный компонент, и заклинатель его не
 *   опускает
 */
export function dispatchSpellCastTriggers(
  casterId: string | undefined,
  verbal: boolean,
): void {
  const caster = casterId ? findDndWorldEntity(casterId) : undefined;

  if (!caster) {
    return;
  }

  runClientSpellCastTriggers(caster, verbal);

  if (listSpellCastSources(caster, 'server').length > 0) {
    emitSystemClientEvent(buildSpellCastEvent(caster.id, verbal));
  }
}

/**
 * Выполняет срабатывания каста без случайности: снятие и наложения на самом
 * заклинателе.
 *
 * @param caster - заклинатель
 * @param verbal - был ли вербальный компонент
 */
function runClientSpellCastTriggers(
  caster: DnDSceneEntity,
  verbal: boolean,
): void {
  // Слушать некому — снимок не шлётся вовсе
  if (listSpellCastSources(caster).length === 0) {
    return;
  }

  try {
    changeEntityCombatState(caster.id, (current) => {
      // Deep clone: shallow spread теряет вложенные Vue reactive-свойства
      const updated = cloneEntityData(current);

      const result = runSpellCastTriggers(updated, {
        spell: { verbal },
        inCombat: isEntityInCombat(caster.id),
        activeTurnActorId: resolveActiveTurnActorId(),
        combatRound: resolveCombatRound(),
      });

      return result.changed ? updated : null;
    });
  } catch (error) {
    console.error(TRIGGER_EVENTS_LOG_PREFIX, error);
  }
}
