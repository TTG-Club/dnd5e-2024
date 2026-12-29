/**
 * Строка чата о броске: текст, который видят те же, кому виден сам бросок, и
 * который несёт отметки серверных кубиков.
 *
 * @module client/composables/rollChatText
 */

import type { ChatBlock } from '@vtt/shared';

import type { RollVisibilitySwitches } from './rollVisibility';
import type { ServerRollCarrier } from './serverRolls';

import { useChatStore } from '@/stores/chatStore';

import { buildSpeakerChatOptions } from './damageChatMessage';
import {
  buildTextVisibilityOptions,
  readRollVisibility,
} from './rollVisibility';
import { pickServerRollIds, sendExtraRollCards } from './serverRolls';

/** Чем строка о броске отличается от обычной */
export interface RollTextOptions {
  /** Кому видна; нет — как стоят переключатели чата */
  visibility?: RollVisibilitySwitches;
  /** Броски, чьи числа названы в строке */
  rolls?: Iterable<ServerRollCarrier | undefined>;
  /** Чьим именем подписана; нет — подпись выберет ядро */
  speakerEntityId?: string;
  /** Оформление блоками; нет — текст */
  blocks?: ChatBlock[];
}

/**
 * Пишет в чат строку о броске.
 *
 * @param content - текст
 * @param options - видимость, подпись и броски строки
 */
export function sendRollText(
  content: string,
  options: RollTextOptions = {},
): void {
  const chatStore = useChatStore();

  const {
    visibility = readRollVisibility(chatStore),
    rolls = [],
    speakerEntityId,
    blocks,
  } = options;

  chatStore.sendMessage(content, 'text', undefined, undefined, {
    ...buildSpeakerChatOptions(speakerEntityId),
    ...buildTextVisibilityOptions(visibility),
    ...(blocks ? { blocks } : {}),
    ...pickServerRollIds(rolls),
  });
}

/**
 * Досылает отметки, не вошедшие в карточку итога ({@link sendExtraRollCards}),
 * от имени того, кто действует.
 *
 * @param title - чем действовали
 * @param speakerEntityId - кто действует
 * @param visibility - кому виден итог
 * @param carriers - те же броски, что у карточки итога
 */
export function sendExtraRollTexts(
  title: string,
  speakerEntityId: string | undefined,
  visibility: RollVisibilitySwitches,
  carriers: Iterable<ServerRollCarrier | undefined>,
): void {
  sendExtraRollCards(title, carriers, (content, marks) => {
    useChatStore().sendMessage(content, 'text', undefined, undefined, {
      ...buildSpeakerChatOptions(speakerEntityId),
      ...buildTextVisibilityOptions(visibility),
      ...marks,
    });
  });
}
