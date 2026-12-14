/**
 * Выбор размера существа со статблоком «Средний или Маленький».
 *
 * Спрашивают ведущего дважды, смотря каким путём существо попало в мир:
 *
 * - кнопка «Копировать» и перенос на правую панель — до копирования
 *   (`askCreatureSize` зовёт окно компендиума);
 * - сброс на сцену — сразу после появления фишки (`token:created`): существо
 *   на сцену кладёт ядро, и до сброса спросить негде (README, § «Чего не
 *   хватает», п. 9). Фишка встаёт первым размером и меняется по ответу —
 *   масштаб фишки ядро берёт с существа.
 *
 * Пока ответа нет, список размеров остаётся на существе, и следующая его
 * фишка спросит снова.
 */

import type { Token } from '@vtt/shared';
import type { CreatureSize, DnDCreature } from '@vtt/shared/system/dnd.js';

import { ClientHooks } from '@/core/clientHooks';
import { useModalManager } from '@/shared_ui/composables/useModalManager';
import { useWorldStore } from '@/stores/worldStore';
import { getActiveSocket } from '@/system-runtime/activeSocket';
import {
  buildCreatureSizeChoice,
  CREATURE_SIZE_LABELS,
  isCreatureSize,
  isDndCreature,
  listCreatureSizeOptions,
} from '@vtt/shared/system/dnd.js';

import { CREATURE_SIZE_CHOICE_LABELS } from '../ui/creature/constants';
import { EFFECT_QUESTION_PROMPT_MODAL } from '../ui/effect/constants';
import { saveEntityFields } from './useEntityDraftWrite';
import { useWorldEntities } from './useWorldEntities';

/**
 * Существа, о размере которых уже спрашивают: две фишки одного существа,
 * выставленные подряд, не открывают два одинаковых вопроса.
 */
const askedCreatureIds = new Set<string>();

/** Подписка на новые фишки ставится один раз на загрузку системы */
let hookInstalled = false;

/**
 * Спрашивает размер существа, если у него есть из чего выбирать.
 *
 * @param creature - существо
 * @param onChoose - размер выбран
 * @param onCancel - вопрос закрыли без ответа
 * @returns `true`, если вопрос задан; `false` — выбирать нечего
 */
export function askCreatureSize(
  creature: DnDCreature,
  onChoose: (size: CreatureSize) => void,
  onCancel: () => void = () => {},
): boolean {
  const sizeOptions = listCreatureSizeOptions(creature);

  if (sizeOptions.length === 0) {
    return false;
  }

  useModalManager().openModal(EFFECT_QUESTION_PROMPT_MODAL, {
    allowMultiple: true,
    question: CREATURE_SIZE_CHOICE_LABELS.question,
    options: sizeOptions.map((size) => ({
      id: size,
      label: CREATURE_SIZE_LABELS[size],
    })),
    sourceName: creature.name,
    onAnswer: (answerId: string) => {
      if (isCreatureSize(answerId)) {
        onChoose(answerId);
      }
    },
    onCancel,
  });

  return true;
}

/**
 * Существо мира по идентификатору — живым: к ответу на вопрос его могли
 * поправить или удалить.
 *
 * @param creatureId - идентификатор существа
 * @returns существо либо `undefined`
 */
function findWorldCreature(creatureId: string): DnDCreature | undefined {
  const entity = useWorldEntities().findCurrentDndEntity(creatureId);

  return entity && isDndCreature(entity) ? entity : undefined;
}

/**
 * Записывает выбранный размер существу мира.
 *
 * @param creatureId - идентификатор существа
 * @param size - выбранный размер
 */
function saveCreatureSize(creatureId: string, size: CreatureSize): void {
  const creature = findWorldCreature(creatureId);
  const socket = getActiveSocket();

  if (!creature || !socket) {
    return;
  }

  void saveEntityFields(
    socket,
    creature,
    buildCreatureSizeChoice(creature, size),
  );
}

/**
 * Новая фишка на сцене: если её существо ещё не выбрало размер, спрашивает
 * ведущего. Хук зовётся у каждого клиента — игрокам вопрос не задаётся.
 *
 * @param _sceneId - сцена
 * @param token - новая фишка
 */
function handleTokenCreated(_sceneId: string, token: Readonly<Token>): void {
  const creatureId = token.actorId;

  if (!useWorldStore().isGM || askedCreatureIds.has(creatureId)) {
    return;
  }

  const creature = findWorldCreature(creatureId);

  if (!creature) {
    return;
  }

  const release = (): void => {
    askedCreatureIds.delete(creatureId);
  };

  const isAsked = askCreatureSize(
    creature,
    (size) => {
      release();
      saveCreatureSize(creatureId, size);
    },
    release,
  );

  if (isAsked) {
    askedCreatureIds.add(creatureId);
  }
}

/**
 * Включает вопрос о размере при выставлении существа на сцену. Повторная
 * регистрация системы вторую подписку не ставит.
 */
export function registerCreatureSizeChoice(): void {
  if (hookInstalled) {
    return;
  }

  hookInstalled = true;
  ClientHooks.on('token:created', handleTokenCreated);
}
