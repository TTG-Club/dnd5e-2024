/**
 * Почему у цели нет результата спасброска по запросу — и строка об этом в
 * чат. Цель без результата выпадает из урона и эффектов действия; явный отказ
 * адресата пишет свою строку сам, а остальные причины без строки прошли бы
 * молча — участники не узнали бы, почему цель не тронута.
 *
 * @module client/composables/saveRequestMiss
 */

import type { RollRequestOutcome } from '@vtt/shared';
import type { RollAddressee } from '@vtt/shared/system/dnd.js';

import { SAVE_REQUEST_MISS_SUFFIXES } from '../ui/actor/constants';

/**
 * Почему результата нет:
 * - `withdrawn` — запрос сняли без ответа: отозвал инициатор, отклонил
 *   мастер, закрыли окно ядра;
 * - `timeout` — истёк срок ожидания;
 * - `unreadable` — ответ пришёл, но в незнакомой форме;
 * - `noRecipient` — ответить было некому (за мастера не ответил и сервер);
 * - `rejected` — сервер не принял запрос.
 */
export type SaveRequestMissReason =
  'withdrawn' | 'timeout' | 'unreadable' | 'noRecipient' | 'rejected';

/** Что делать с исходом запроса спасброска */
export type SaveRequestOutcomeStep =
  /** Ответ есть — разобрать его */
  | { step: 'answer'; answer: unknown }
  /** Результата не будет — по причине */
  | { step: 'miss'; reason: SaveRequestMissReason }
  /** Бросить самому, как до появления канала (только у владельцев) */
  | { step: 'rollLocally' };

/**
 * Разбирает исход запроса спасброска по шагам. Владельцев нет в сети или
 * сервер не принял запрос — бросает сам нажавший; за мастера клиент игрока не
 * бросает, и тогда результата нет.
 *
 * @param outcome - исход запроса от ядра
 * @param addressee - кому ушёл запрос
 * @returns следующий шаг
 */
export function resolveSaveRequestOutcomeStep(
  outcome: RollRequestOutcome,
  addressee: Exclude<RollAddressee, 'self'>,
): SaveRequestOutcomeStep {
  if (outcome.status === 'answered' || outcome.status === 'takenOver') {
    return { step: 'answer', answer: outcome.result };
  }

  if (outcome.status === 'declined') {
    return { step: 'miss', reason: 'withdrawn' };
  }

  if (outcome.status === 'timeout') {
    return { step: 'miss', reason: 'timeout' };
  }

  // `rejected` и `noRecipient`: у владельцев — свой бросок, за мастера — нет
  return addressee === 'gm'
    ? { step: 'miss', reason: outcome.status }
    : { step: 'rollLocally' };
}

/**
 * Строка в чат о цели без результата: «Неизвестный: ответа на спасбросок нет
 * — эффект не применён». Одна на цель.
 *
 * @param publicName - имя цели для всех (`resolvePublicEntityName`)
 * @param reason - почему результата нет
 * @returns строка для чата
 */
export function formatSaveMissLine(
  publicName: string,
  reason: SaveRequestMissReason,
): string {
  return `${publicName}${SAVE_REQUEST_MISS_SUFFIXES[reason]}`;
}
