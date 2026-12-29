/**
 * Бросок перезарядки по запросу сервера — сторона адресата: окно к6 у мастера
 * или хозяина существа и бросок без окна при «кидать автоматически».
 *
 * В окне бросающий сам выбирает, кому показать бросок («Все / ГМ /
 * Приватно»); у существа мастера окно открывается скрытым. Автоматический
 * бросок всегда уходит «только мастеру»: его видят мастера и автор — у мастера
 * только он, у игрока он и мастер.
 *
 * Запрос, которому не нашлось хозяина в сети, ядро отдаёт всем ведущим сразу,
 * и автоматический бросок без очереди сделал бы каждый из них. Поэтому
 * адресаты встают в очередь по порядку пользователей мира: первый бросает
 * сразу, следующий — с задержкой и только если запрос ещё не снят. Кто в сети,
 * система не знает (пробел SDK) — очередь идёт по всем, и ведущий не в сети
 * просто задерживает следующего на шаг.
 */

import type { RequestedRollReply } from '@/core/systems/uiSystemRegistry';
import type {
  ActionRechargeAnswer,
  ActionRechargeRequestPayload,
  DnDSceneEntity,
} from '@vtt/shared/system/dnd.js';

import { useChatStore } from '@/stores/chatStore';
import { useWorldStore } from '@/stores/worldStore';
import { getEntityOwnerIds, isEntityOwner } from '@vtt/shared';
import {
  ACTION_RECHARGE_REQUEST_KIND,
  formatRechargeOutcome,
  formatRechargeRequestTitle,
  getRechargeThreshold,
  RECHARGE_ROLL_FORMULA,
  resolvePublicEntityName,
} from '@vtt/shared/system/dnd.js';

import { SAVING_THROW_ROLL_LABELS } from '../ui/actor/constants';
import { CREATURE_RECHARGE_ROLL_LABELS } from '../ui/creature/constants';
import { openDiceRollWindow } from './diceRollWindow';
import {
  GM_ONLY_ROLL,
  hasPlayerOwner,
  isGameMasterUser,
} from './gmApprovalRequest';
import { retryRefusedRoll, rollOnServer, runRollAction } from './serverRolls';

/** Шаг очереди автоматического броска между адресатами, мс */
const AUTO_ROLL_QUEUE_STEP_MS = 1500;

/** Чем окно перезарядки отличается у адресата и у мастера */
export interface ActionRechargeModalOptions {
  /** Ключ окна: повторная доставка того же запроса второго окна не открывает */
  modalKey?: string;
  /** Бросок ЗА адресата: мастер взял запрос на себя */
  takeover?: boolean;
  /** Бросок сделан */
  onResult: (answer: ActionRechargeAnswer) => void;
  /**
   * Окно закрыли, не бросив. У броска по чужому запросу (есть `onDecline`)
   * это не отказ: окно лишь спрятали, запрос ждёт дальше
   */
  onCancel: () => void;
  /**
   * Отказ от чужого запроса — кнопка-иконка рядом с кнопкой броска. Только у
   * броска по запросу
   */
  onDecline?: () => void;
}

/**
 * Ответ инициатору.
 *
 * @param total - выпавшее на к6
 * @returns ответ
 */
function buildAnswer(total: number): ActionRechargeAnswer {
  return { kind: ACTION_RECHARGE_REQUEST_KIND, total };
}

/**
 * Открывает окно броска перезарядки. Бросок существа мастера по умолчанию
 * скрыт от игроков: готово ли дыхание дракона, им знать не положено.
 *
 * @param entity - существо
 * @param payload - нагрузка запроса
 * @param options - ключ окна, признак броска за адресата и исход
 * @returns идентификатор окна либо `null`, если окно с этим ключом уже открыто
 */
export function openActionRechargeModal(
  entity: DnDSceneEntity,
  payload: ActionRechargeRequestPayload,
  options: ActionRechargeModalOptions,
): string | null {
  const title = formatRechargeRequestTitle(
    payload.actionName,
    payload.recharge,
  );

  return openDiceRollWindow(
    {
      title: options.takeover
        ? `${SAVING_THROW_ROLL_LABELS.takeoverPrefix}${title}`
        : title,
      rollLabel: `${title}${SAVING_THROW_ROLL_LABELS.nameSeparator}${resolvePublicEntityName(entity)}`,
      rollButtonText: CREATURE_RECHARGE_ROLL_LABELS.button,
      actorName: entity.name,
      // Карточку подписывает бросающий, а не тот, чья фишка выделена
      attackerId: entity.id,
      formula: RECHARGE_ROLL_FORMULA,
      // Порог перезарядки как Сл: подпись броска в чате сама скажет, успех
      // это или провал
      targetDc: getRechargeThreshold(payload.recharge),
      onRoll: (total: number) => {
        options.onResult(buildAnswer(total));
      },
      onCancel: options.onCancel,
      ...(options.onDecline ? { onDecline: options.onDecline } : {}),
      // Окно по умолчанию открыто всем; у существа ведущего — только ему
      ...(hasPlayerOwner(entity)
        ? {}
        : { initialRollVisibility: GM_ONLY_ROLL }),
    },
    options.modalKey === undefined ? {} : { modalKey: options.modalKey },
  );
}

/**
 * Бросает перезарядку без окна — «кидать автоматически». Итог уходит в чат
 * сообщением «только мастеру».
 *
 * @param entity - существо
 * @param payload - нагрузка запроса
 * @returns ответ инициатору
 * @throws RollRefusedError - сервер отказал и после повторов
 */
export async function rollActionRecharge(
  entity: DnDSceneEntity,
  payload: ActionRechargeRequestPayload,
): Promise<ActionRechargeAnswer> {
  const rollData = await retryRefusedRoll(() =>
    rollOnServer(RECHARGE_ROLL_FORMULA, payload.actionName),
  );

  const outcome = formatRechargeOutcome(
    entity.name,
    payload.actionName,
    payload.recharge,
    rollData.total,
  );

  useChatStore().sendMessage(
    RECHARGE_ROLL_FORMULA,
    'roll',
    { ...rollData, label: outcome },
    undefined,
    {
      speakerEntityId: entity.id,
      gmOnly: true,
    },
  );

  return buildAnswer(rollData.total);
}

/**
 * Место текущего пользователя в очереди адресатов: хозяева существа, если он
 * хозяин, иначе ведущие мира. Порядок — по id, одинаковый у всех клиентов.
 *
 * @param entity - существо
 * @returns место с нуля; `0`, если пользователя в очереди нет
 */
function resolveAutoRollQueuePlace(entity: DnDSceneEntity): number {
  const worldStore = useWorldStore();
  const userId = worldStore.connectionState.loggedAsUserId;

  if (!userId) {
    return 0;
  }

  const queue = isEntityOwner(entity, userId)
    ? [...getEntityOwnerIds(entity)]
    : (worldStore.currentWorld?.users ?? [])
        .map((user) => user.id)
        .filter(isGameMasterUser);

  return Math.max(0, queue.sort().indexOf(userId));
}

/**
 * Автоматический бросок по запросу — в свою очередь: первый адресат бросает
 * сразу, остальные ждут и бросают, только если запрос никто не снял. Сервер
 * отказал в кубиках — инициатор получает отказ: без ответа начало хода ждало
 * бы до конца срока.
 *
 * @param entity - существо
 * @param payload - нагрузка запроса
 * @param reply - ответ инициатору
 */
export function answerActionRechargeInTurn(
  entity: DnDSceneEntity,
  payload: ActionRechargeRequestPayload,
  reply: RequestedRollReply,
): void {
  let isCancelled = false;

  reply.onCancelled(() => {
    isCancelled = true;
  });

  setTimeout(
    () => {
      if (!isCancelled) {
        runRollAction(
          rollActionRecharge(entity, payload).then(
            (answer) => {
              reply.answer(answer);
            },
            (error: unknown) => {
              reply.decline();

              throw error;
            },
          ),
        );
      }
    },
    resolveAutoRollQueuePlace(entity) * AUTO_ROLL_QUEUE_STEP_MS,
  );
}
