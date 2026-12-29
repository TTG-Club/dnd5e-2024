/**
 * Чат мира из API ядра: ручка `api.chat.post` (VTTG 0.9.929+) и участники мира.
 * Здесь только проверка того, что пришло от ядра; какие сообщения писать, от
 * чьего имени и кому их видно, решает движок (`triggerChatPost.ts`).
 */

import type { ServerChatPost } from '@vtt/shared';
import type { TriggerChat } from '@vtt/shared/system/dnd.js';

import { z } from 'zod';

import { isRecord } from '@vtt/shared';

/** Начало строки журнала о сбое чата */
const SERVER_CHAT_LOG_PREFIX = '[dnd5e-chat]';

/** Участники мира: из записи ядра нужны только id и роль */
const WorldUsersSchema = z.array(
  z.object({ id: z.string(), role: z.string() }),
);

/** Проверенная часть API системы: чат и участники мира */
interface ChatApi {
  chat: { post: (message: ServerChatPost) => unknown };
  state: { getUsers: () => unknown };
}

/**
 * Есть ли в API системы чат и участники мира.
 *
 * @param api - API системы от ядра: для контракта — непрозрачное значение
 * @returns `true`, если писать в чат можно
 */
function hasChatApi(api: unknown): api is ChatApi {
  return (
    isRecord(api)
    && isRecord(api.chat)
    && typeof api.chat.post === 'function'
    && isRecord(api.state)
    && typeof api.state.getUsers === 'function'
  );
}

/**
 * Чат мира из API системы. Сам чат ядро поднимает позже запуска системы —
 * поэтому обращение к нему идёт при каждом сообщении.
 *
 * Сбой чата правила не роняет: сообщение считается не написанным.
 *
 * @param api - API системы от ядра
 * @returns чат; `null` — ядро его не отдаёт
 */
export function pickServerChat(api: unknown): TriggerChat | null {
  if (!hasChatApi(api)) {
    return null;
  }

  return {
    post: (message) => {
      try {
        return typeof api.chat.post(message) === 'string';
      } catch (error) {
        console.error(SERVER_CHAT_LOG_PREFIX, 'сообщение не написано:', error);

        return false;
      }
    },
    listUsers: () => {
      try {
        const users = WorldUsersSchema.safeParse(api.state.getUsers());

        return users.success ? users.data : [];
      } catch (error) {
        console.error(SERVER_CHAT_LOG_PREFIX, 'участники не прочитаны:', error);

        return [];
      }
    },
  };
}
