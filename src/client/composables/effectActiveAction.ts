/**
 * Кнопка «При действии» действующего эффекта — на листе и без него.
 *
 * Срабатывания «При действии» выполняет сервер: он бросает кости урона,
 * лечения, спасброска и шанса, списывает цену и пишет сводку в чат. Клиент
 * проверяет, что действовать можно, спрашивает выбор цены и отдаёт событие
 * правил: сперва срабатывания на самом носителе, затем — достающиеся другим.
 */

import {
  bindLivePaid,
  buildEffectActionEvent,
  buildOwnEffectActionEvent,
  listEffectActiveActions,
  listEffectSelfActions,
  listEffectServerActions,
  planEffectPay,
  resolveEffectActionTemplate,
  toUseAreaOfEffect,
  usesPaidHitDiceRoll,
} from '@vtt/shared/system/dnd.js';

import { recordEntityActionSpend } from './actionSpend';
import { placeAreaTemplate } from './areaTemplateTargets';
import { choosePayOptions } from './effectPayChoice';
import { warnPayShortfall } from './effectPaySettlement';
import { refuseWhilePaused } from './pauseLock';
import { isRepeatedPress } from './serverDice';
import { refuseWhileSheetEditing } from './sheetEditLock';
import { emitSystemClientEvent } from './systemClientEvents';
import { useWorldEntities } from './useWorldEntities';

/** Приставка ключа нажатия кнопки «При действии» */
const ACTION_PRESS_KEY = 'effect-action';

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

  const worldEntities = useWorldEntities();
  const entity = worldEntities.findCurrentDndEntity(entityId);
  const effect = entity?.activeEffects?.find((entry) => entry.id === effectId);

  if (!entity || !effect) {
    return;
  }

  // Ответа сервера клиент не ждёт: второй щелчок подряд — не второе действие
  if (isRepeatedPress(`${ACTION_PRESS_KEY}|${entityId}|${effectId}`)) {
    return;
  }

  // Цена считается по формулам с потраченным при включении — как и действия
  const boundEffect = bindLivePaid(effect);
  const [action] = listEffectActiveActions(boundEffect);

  // Действия другим (всем в радиусе, под шаблоном, наложившему) сервер
  // выполняет по сцене и просит спасброски у владельцев. О цене таких
  // срабатываний он спрашивает сам
  const hasServerActions = listEffectServerActions(boundEffect).length > 0;
  const actions = listEffectSelfActions(boundEffect);
  const paying = actions.find((trigger) => trigger.pay !== undefined);

  /**
   * Отдаёт серверу срабатывания с действиями другим. Шаблон кнопки ставит
   * нажавший — серверу уходят те, кого он накрыл.
   */
  const runServerActions = (): void => {
    if (!hasServerActions) {
      return;
    }

    const template = resolveEffectActionTemplate(boundEffect);

    if (!template) {
      emitSystemClientEvent(buildEffectActionEvent(entityId, effectId));

      return;
    }

    // Шаблон ставится от фишки носителя, без предела расстояния
    placeAreaTemplate(
      toUseAreaOfEffect(template),
      entityId,
      null,
      // Правило выбора несёт сам эффект с кнопкой. Источник — эффект без
      // дальности: область исходит от носителя и его самого не задевает
      {
        id: boundEffect.id,
        name: boundEffect.name,
        level: 0,
        rollSource: 'effect',
        activeEffects: [boundEffect],
      },
      (targetIds) => {
        emitSystemClientEvent(
          buildEffectActionEvent(entityId, effectId, targetIds),
        );
      },
    );
  };

  /**
   * Выполняет срабатывания «При действии».
   *
   * @param payPickIds - выбранные варианты цены; нет — цены с выбором нет
   */
  const run = (payPickIds?: ReadonlySet<string>): void => {
    // Носителя могли удалить, пока выбирали цену
    if (!worldEntities.findCurrentDndEntity(entityId)) {
      return;
    }

    // Трата хода — раньше события: боевой снимок несёт хиты числом, и
    // ушедший вторым вернул бы те, что были до срабатываний
    recordEntityActionSpend(entityId, action?.cost);

    if (actions.length > 0) {
      emitSystemClientEvent(
        buildOwnEffectActionEvent(entityId, effectId, payPickIds),
      );
    }

    runServerActions();
  };

  if (!paying?.pay) {
    run();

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

  choosePayOptions(plan, effect.name, run);
}
