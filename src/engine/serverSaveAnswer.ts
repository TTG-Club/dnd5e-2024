/**
 * Спасбросок за существо мастера на сервере, когда мастер не ответил.
 *
 * Игрок бросил заклинание по существу мастера: спасбросок просят у мастера
 * (`recipient: 'gm'`, `serverFallback`). Мастера нет в сети или он не ответил
 * за срок — ядро спрашивает систему на сервере, и спасбросок бросает сервер по
 * своей сущности и нагрузке запроса. Клиент игрока за существо не бросает.
 *
 * @module system/dnd/serverSaveAnswer
 */

import type {
  SceneEntity,
  UnansweredRollRequest,
  UnansweredRollRequestAnswer,
} from '@vtt/shared';

import type { DnDSceneEntity } from './dndEntities.js';
import type {
  SavingThrowRequestPayload,
  SavingThrowResult,
} from './savingThrowRequest.js';
import type { EffectSaveSpec } from './turnEffects.js';

import { resolvePublicEntityName } from './chatTargets.js';
import { isDndSceneEntity } from './entityGuards.js';
import {
  formatSavingThrowRequestTitle,
  parseSavingThrowRequestPayload,
} from './savingThrowRequest.js';
import { rollEffectSaveOutcome } from './turnEffects.js';

/** Части строки в чат о спасброске, брошенном сервером */
export const SERVER_SAVE_SUMMARY = {
  /** Между подписью и именем */
  nameSeparator: ' — ',
  /** Между именем и итогом */
  totalSeparator: ': ',
  /** Перед натуральной костью */
  naturalPrefix: ' (к20: ',
  /** После натуральной кости */
  naturalSuffix: ')',
  /** Успех */
  passed: ' — успех',
  /** Провал */
  failed: ' — провал',
  /** Почему бросал сервер */
  reason: {
    timeout: '. Ведущий не ответил — бросил сервер',
    noRecipient: '. Ведущего нет в сети — бросил сервер',
  },
} as const;

/**
 * Что бросать — из нагрузки запроса: та же форма, что получил бы мастер.
 *
 * @param payload - нагрузка запроса спасброска
 * @returns спасбросок эффекта для серверного броска
 */
function toEffectSaveSpec(payload: SavingThrowRequestPayload): EffectSaveSpec {
  return {
    effectName: payload.sourceName ?? '',
    ability: payload.ability,
    dc: payload.dc,
    againstMagic: payload.againstMagic,
    ...(payload.againstSpell ? { againstSpell: true } : {}),
    ...(payload.againstCondition
      ? { againstCondition: payload.againstCondition }
      : {}),
    ...(payload.againstConcentration ? { againstConcentration: true } : {}),
    ...(payload.mode ? { mode: payload.mode } : {}),
    ...(payload.sourceCreatureType
      ? { sourceCreatureType: payload.sourceCreatureType }
      : {}),
    ...(payload.sourceSpellSchool
      ? { sourceSpellSchool: payload.sourceSpellSchool }
      : {}),
    ...(payload.sourceDamageTypes
      ? { sourceDamageTypes: payload.sourceDamageTypes }
      : {}),
  };
}

/**
 * Строка в чат о спасброске сервера. Имя — публичное: скрытое имя существа
 * в чат не уходит.
 *
 * @param entity - бросавший
 * @param payload - что бросали
 * @param result - итог броска
 * @param reason - почему бросал сервер
 * @returns строка для чата
 */
export function formatServerSaveSummary(
  entity: DnDSceneEntity,
  payload: SavingThrowRequestPayload,
  result: SavingThrowResult,
  reason: UnansweredRollRequest['reason'],
): string {
  const parts = SERVER_SAVE_SUMMARY;

  return [
    formatSavingThrowRequestTitle(
      payload.ability,
      payload.dc,
      payload.sourceName,
    ),
    parts.nameSeparator,
    resolvePublicEntityName(entity),
    parts.totalSeparator,
    String(result.total),
    parts.naturalPrefix,
    String(result.roll),
    parts.naturalSuffix,
    result.passed ? parts.passed : parts.failed,
    parts.reason[reason],
  ].join('');
}

/**
 * Отвечает за мастера на запрос спасброска: бросок сервера по сущности, с
 * её эффектами (аур окружения сервер здесь не знает).
 *
 * @param entity - сущность, за которую просили бросить
 * @param request - нагрузка и причина
 * @returns ответ для инициатора и строка в чат; `undefined` — запрос не про
 *   спасбросок или сущность без данных системы
 */
export function answerSavingThrowOnServer(
  entity: SceneEntity,
  request: UnansweredRollRequest,
): UnansweredRollRequestAnswer | undefined {
  const payload = parseSavingThrowRequestPayload(request.payload);

  if (!payload || !isDndSceneEntity(entity)) {
    return undefined;
  }

  const save = rollEffectSaveOutcome(entity, toEffectSaveSpec(payload));

  const result: SavingThrowResult = {
    roll: save.roll,
    modifier: save.total - save.roll,
    total: save.total,
    passed: save.passed,
  };

  return {
    result,
    chatSummary: formatServerSaveSummary(
      entity,
      payload,
      result,
      request.reason,
    ),
  };
}
