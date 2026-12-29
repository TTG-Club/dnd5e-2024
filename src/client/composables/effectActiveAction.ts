/**
 * Кнопка «При действии» действующего эффекта — на листе и без него.
 *
 * Срабатывания «При действии» выполняет сервер: он бросает кости урона,
 * лечения, спасброска и шанса, списывает цену и пишет сводку в чат. Клиент
 * проверяет, что действовать можно, спрашивает выбор цены и точку, куда
 * перенести зону, и отдаёт событие правил: сперва срабатывания на самом
 * носителе, затем — те, которым нужна сцена.
 */

import type { CustomArea } from '@vtt/shared';
import type {
  ActiveEffect,
  EffectTrigger,
  EffectTriggerMoveAreaAction,
  ScenePosition,
} from '@vtt/shared/system/dnd.js';

import { useWorldStore } from '@/stores/worldStore';
import {
  bindLivePaid,
  buildEffectActionEvent,
  buildOwnEffectActionEvent,
  DEFAULT_TRIGGER_MOVE_DISTANCE,
  findAreaPointShift,
  findCastArea,
  formatRulesFeetInWorld,
  isAreaPointOutOfReach,
  listEffectActiveActions,
  listEffectSelfActions,
  listEffectServerActions,
  planEffectPay,
  resolveEffectActionTemplate,
  toUseAreaOfEffect,
  usesPaidHitDiceRoll,
} from '@vtt/shared/system/dnd.js';

import { useSystemToastStore } from '../stores/systemToastStore';
import { AREA_POINT_LABELS } from '../ui/effect/triggerLabels';
import { recordEntityActionSpend } from './actionSpend';
import { placeAreaTemplate, requestAreaPoint } from './areaTemplateTargets';
import { choosePayOptions } from './effectPayChoice';
import { warnPayShortfall } from './effectPaySettlement';
import { refuseWhilePaused } from './pauseLock';
import { isRepeatedPress } from './serverDice';
import { refuseWhileSheetEditing } from './sheetEditLock';
import { emitSystemClientEvent } from './systemClientEvents';
import { useWorldEntities } from './useWorldEntities';
import { readWorldDistanceMeasure } from './worldDistance';

/** Приставка ключа нажатия кнопки «При действии» */
const ACTION_PRESS_KEY = 'effect-action';

/**
 * Говорит, что переносить нечего: зоны этого каста на открытой сцене нет.
 *
 * @param effectName - эффект с кнопкой
 */
function warnAreaMissing(effectName: string): void {
  useSystemToastStore().add({
    title: effectName,
    description: AREA_POINT_LABELS.missing,
    color: 'warning',
  });
}

/**
 * Говорит, что точка дальше предела: зона уйдёт в её сторону, но не доберётся.
 *
 * @param effectName - эффект с кнопкой
 * @param distance - предел действия, футы правил
 */
function announceShortMove(
  effectName: string,
  distance: number = DEFAULT_TRIGGER_MOVE_DISTANCE,
): void {
  useSystemToastStore().add({
    title: effectName,
    description: AREA_POINT_LABELS.shortMove(
      formatRulesFeetInWorld(distance, readWorldDistanceMeasure()),
    ),
    color: 'info',
  });
}

/** Нажатая кнопка «При действии»: чей эффект и что она делает */
interface EffectActionPress {
  /** Носитель эффекта */
  entityId: string;
  /** Эффект с подставленным потраченным при включении */
  effect: ActiveEffect;
  /** Срабатывания на самом носителе */
  selfActions: EffectTrigger[];
  /**
   * Есть ли срабатывания, которым нужна сцена: действия другим (всем в радиусе,
   * под шаблоном, наложившему) и перенос зоны. Сервер выполняет их по сцене,
   * просит спасброски у владельцев и о цене спрашивает сам
   */
  hasSceneActions: boolean;
  /** Перенос зоны в выбранную точку; нет — точку не спрашивают */
  areaShift: EffectTriggerMoveAreaAction | undefined;
}

/**
 * Разбирает нажатую кнопку: что она делает на носителе, а что — по сцене.
 *
 * @param entityId - носитель эффекта
 * @param effect - эффект с кнопкой
 * @returns нажатая кнопка
 */
function describeEffectActionPress(
  entityId: string,
  effect: ActiveEffect,
): EffectActionPress {
  // Цена считается по формулам с потраченным при включении — как и действия
  const boundEffect = bindLivePaid(effect);
  const sceneActions = listEffectServerActions(boundEffect);

  return {
    entityId,
    effect: boundEffect,
    selfActions: listEffectSelfActions(boundEffect),
    hasSceneActions: sceneActions.length > 0,
    areaShift: findAreaPointShift(sceneActions),
  };
}

/**
 * Зона каста на открытой сцене. Ищется заново при каждом обращении: пока
 * выбирают точку, каст может кончиться.
 *
 * @param press - нажатая кнопка
 * @returns зона либо `undefined`
 */
function findPressArea(press: EffectActionPress): CustomArea | undefined {
  return findCastArea(
    useWorldStore().currentScene?.customAreas,
    press.effect.castId,
  );
}

/**
 * Просит поставить шаблон кнопки, если он у неё есть: серверу уходят те, кого
 * он накрыл. Шаблон ставится от фишки носителя, без предела расстояния.
 *
 * @param press - нажатая кнопка
 * @param proceed - продолжение: накрытые; `undefined` — шаблона у кнопки нет
 */
function requestActionTargets(
  press: EffectActionPress,
  proceed: (targetIds?: string[]) => void,
): void {
  const { effect, entityId } = press;
  const template = resolveEffectActionTemplate(effect);

  if (!template) {
    proceed();

    return;
  }

  placeAreaTemplate(
    toUseAreaOfEffect(template),
    entityId,
    null,
    // Правило выбора несёт сам эффект с кнопкой. Источник — эффект без
    // дальности: область исходит от носителя и его самого не задевает
    {
      id: effect.id,
      name: effect.name,
      level: 0,
      rollSource: 'effect',
      activeEffects: [effect],
    },
    proceed,
  );
}

/**
 * Тратит ход и выполняет срабатывания на самом носителе: дальше отмены нет.
 *
 * Трата хода — раньше события: боевой снимок несёт хиты числом, и ушедший
 * вторым вернул бы те, что были до срабатываний.
 *
 * @param press - нажатая кнопка
 * @param payPickIds - выбранные варианты цены; нет — цены с выбором нет
 */
function spendEffectAction(
  press: EffectActionPress,
  payPickIds: ReadonlySet<string> | undefined,
): void {
  const { effect, entityId, selfActions } = press;
  const [action] = listEffectActiveActions(effect);

  recordEntityActionSpend(entityId, action?.cost);

  if (selfActions.length > 0) {
    emitSystemClientEvent(
      buildOwnEffectActionEvent(entityId, effect.id, payPickIds),
    );
  }
}

/**
 * Можно ли ещё перенести зону: пока выбирали точку, игру могли поставить на
 * паузу, носителя — удалить, а каст — прервать. О причине человеку говорят, как
 * и о точке дальше предела.
 *
 * @param press - нажатая кнопка
 * @param areaShift - перенос зоны
 * @param areaPoint - выбранная точка
 * @returns `true`, если действие состоится
 */
function confirmAreaShift(
  press: EffectActionPress,
  areaShift: EffectTriggerMoveAreaAction,
  areaPoint: ScenePosition,
): boolean {
  if (
    refuseWhilePaused()
    || !useWorldEntities().findCurrentDndEntity(press.entityId)
  ) {
    return false;
  }

  const scene = useWorldStore().currentScene;
  const area = findPressArea(press);

  if (!scene || !area) {
    warnAreaMissing(press.effect.name);

    return false;
  }

  if (isAreaPointOutOfReach(areaShift, area, areaPoint, scene.gridSettings)) {
    announceShortMove(press.effect.name, areaShift.distance);
  }

  return true;
}

/**
 * Переносит зону каста: просит точку на карте, а у кнопки с шаблоном — ещё и
 * его. Ход и цена тратятся после всех выборов: отменённое размещение ничего не
 * стоит и не теряет выбранную точку.
 *
 * @param press - нажатая кнопка
 * @param areaShift - перенос зоны
 * @param payPickIds - выбранные варианты цены; нет — цены с выбором нет
 */
function runAreaShift(
  press: EffectActionPress,
  areaShift: EffectTriggerMoveAreaAction,
  payPickIds: ReadonlySet<string> | undefined,
): void {
  const area = findPressArea(press);

  if (!area) {
    warnAreaMissing(press.effect.name);

    return;
  }

  requestAreaPoint(area, press.entityId, (areaPoint) => {
    requestActionTargets(press, (targetIds) => {
      if (!confirmAreaShift(press, areaShift, areaPoint)) {
        return;
      }

      spendEffectAction(press, payPickIds);

      emitSystemClientEvent(
        buildEffectActionEvent(
          press.entityId,
          press.effect.id,
          targetIds,
          areaPoint,
        ),
      );
    });
  });
}

/**
 * Выполняет срабатывания «При действии», когда цена выбрана.
 *
 * @param press - нажатая кнопка
 * @param payPickIds - выбранные варианты цены; нет — цены с выбором нет
 */
function proceedEffectAction(
  press: EffectActionPress,
  payPickIds?: ReadonlySet<string>,
): void {
  // Носителя могли удалить, пока выбирали цену
  if (!useWorldEntities().findCurrentDndEntity(press.entityId)) {
    return;
  }

  if (press.areaShift) {
    runAreaShift(press, press.areaShift, payPickIds);

    return;
  }

  spendEffectAction(press, payPickIds);

  if (press.hasSceneActions) {
    requestActionTargets(press, (targetIds) => {
      emitSystemClientEvent(
        buildEffectActionEvent(press.entityId, press.effect.id, targetIds),
      );
    });
  }
}

/**
 * Запускает действие действующего эффекта сущности мира: цена срабатывания,
 * трата хода, сами срабатывания и сводка в чат.
 *
 * Запрет траты хода («нет реакций») проверяет вызывающий — у него есть куда
 * показать причину.
 *
 * @param entityId - носитель эффекта
 * @param effectId - эффект, чьё действие запускают
 */
export function runEntityEffectAction(
  entityId: string,
  effectId: string,
): void {
  // Лист в режиме правки — кнопка ждёт «Сохранить» или отмены
  if (refuseWhileSheetEditing(entityId)) {
    return;
  }

  // Игра на паузе — действие не начинается
  if (refuseWhilePaused()) {
    return;
  }

  const entity = useWorldEntities().findCurrentDndEntity(entityId);
  const effect = entity?.activeEffects?.find((entry) => entry.id === effectId);

  if (!entity || !effect) {
    return;
  }

  // Ответа сервера клиент не ждёт: второй щелчок подряд — не второе действие
  if (isRepeatedPress(`${ACTION_PRESS_KEY}|${entityId}|${effectId}`)) {
    return;
  }

  const press = describeEffectActionPress(entityId, effect);

  // Переносить нечего — незачем спрашивать и цену
  if (press.areaShift && !findPressArea(press)) {
    warnAreaMissing(effect.name);

    return;
  }

  const paying = press.selfActions.find((trigger) => trigger.pay !== undefined);

  if (!paying?.pay) {
    proceedEffectAction(press);

    return;
  }

  const plan = planEffectPay(entity, paying.pay, {
    ...(effect.carriedItemId ? { itemId: effect.carriedItemId } : {}),
    rollHitDice: usesPaidHitDiceRoll(paying),
  });

  if (plan.shortfall !== null) {
    warnPayShortfall(effect.name, plan.shortfall);

    return;
  }

  choosePayOptions(plan, effect.name, (payPickIds) => {
    proceedEffectAction(press, payPickIds);
  });
}
