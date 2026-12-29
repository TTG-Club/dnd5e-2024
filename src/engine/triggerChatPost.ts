/**
 * Сводки срабатываний, которые система пишет в чат сама: урон — с окраской боя,
 * бросок существа ведущего — «только ведущему». Сводку из исхода правил ядро
 * пишет всем и без окраски, поэтому помеченные движком сообщения
 * (`triggerChat.ts`) уходят отсюда, а из исхода убираются. Непомеченные
 * остаются ядру.
 *
 * Порядок строк в ленте — прежний: броски узла, его сводка, затем другие
 * стороны. Поэтому непомеченное сообщение, которое ядро написало бы раньше
 * помеченного, система пишет тоже — без окраски.
 *
 * Автор — тот же, что у сводок ядра: участник, чьё действие запустило правила.
 * Известен он только у события клиента; хуки хода, срока и боевого снимка его
 * не называют, и там пишет ведущий — выдавать урон за действие случайного
 * игрока нельзя. Строку «только ведущему» всегда пишет ведущий: автор видит
 * своё сообщение, и игрок-автор прочёл бы её.
 *
 * Сообщение игрока подписывается его действующей сущностью
 * (`speakerEntityId`): без неё ядро подпишет бросок персонажем, за которого
 * игрок играл последним, — у игрока с двумя персонажами это бывает не тот.
 * Сообщение ведущего не подписывается никем: его существо может быть скрыто, а
 * у урона без известного автора в исходе есть только пострадавший, и карточка
 * назвала бы бьющим его.
 *
 * Состояния у модуля нет: на сервере разом идут несколько миров, и чат каждого
 * хранит его экземпляр системы.
 *
 * @module system/dnd/triggerChatPost
 */

import type { DiceRollData, SceneEntity, ServerChatPost } from '@vtt/shared';

import type {
  DndRelatedTriggerResult,
  DndTriggerResult,
} from './triggerChat.js';

import { isEntityOwner } from '@vtt/shared';

import { joinChatSummary, mapDeferredResults } from './triggerChat.js';

/** Роль ведущего у участника мира */
const GAME_MASTER_ROLE = 'admin';

/** Участник мира */
export interface ChatParticipant {
  id: string;
  role: string;
}

/** Чат мира, в который система пишет сама */
export interface TriggerChat {
  /** Пишет сообщение; `false` — ядро его не приняло */
  post: (message: ServerChatPost) => boolean;
  /** Участники мира; пусто — ядро их не назвало */
  listUsers: () => ChatParticipant[];
}

/** Чат на момент сообщения: ответ игрока может прийти после остановки мира */
export type TriggerChatSource = () => TriggerChat | null;

/** Чьё действие запустило правила */
export interface ActingParticipant {
  /** Участник, приславший событие */
  userId: string;
  /** Сущность, от чьего имени он действует; нет — событие её не называет */
  entityId?: string;
}

/** Кем подписано сообщение */
type MessageAuthor = Pick<ServerChatPost, 'authorUserId' | 'speakerEntityId'>;

/** Авторы сообщений исхода; поля нет — писать не от кого */
interface MessageAuthors {
  /** Сообщений, которые видят все */
  open?: MessageAuthor;
  /** Строк «только ведущему» */
  guarded?: MessageAuthor;
}

/**
 * Сообщение исхода. `source` — откуда оно взято: бросок либо сам исход (его
 * сводка); по нему написанное убирается из исхода.
 */
interface ChatDraft {
  source: DiceRollData | DndRelatedTriggerResult;
  message: Omit<ServerChatPost, 'authorUserId'>;
  /** Помечено движком: ядро написало бы его не так, как нужно */
  isMarked: boolean;
  /** Строка «только ведущему»: не написалась — ядру её не отдают */
  isGuarded: boolean;
}

/** Откуда взяты написанные сообщения */
type SentSources = ReadonlySet<ChatDraft['source']>;

/**
 * Ведущий ли участник.
 *
 * @param user - участник мира
 * @returns `true` для ведущего
 */
function isGameMaster(user: ChatParticipant): boolean {
  return user.role === GAME_MASTER_ROLE;
}

/**
 * От чьего имени писать сообщения исхода (см. описание модуля).
 *
 * @param users - участники мира
 * @param acting - чьё действие запустило правила; нет — ядро не сказало
 * @returns авторы открытых и закрытых сообщений
 */
function pickAuthors(
  users: readonly ChatParticipant[],
  acting: ActingParticipant | undefined,
): MessageAuthors {
  const actingUser = users.find((user) => user.id === acting?.userId);

  const master =
    actingUser && isGameMaster(actingUser)
      ? actingUser
      : users.find(isGameMaster);

  const guarded = master && { authorUserId: master.id };

  return {
    guarded,
    open:
      actingUser && !isGameMaster(actingUser)
        ? { authorUserId: actingUser.id, speakerEntityId: acting?.entityId }
        : guarded,
  };
}

/**
 * Ведёт ли сущность игрок. Владелец, которого в мире уже нет, не в счёт: его
 * существо ведёт ведущий.
 *
 * @param entity - сущность
 * @param users - участники мира
 * @returns `true`, если среди владельцев есть игрок
 */
function hasPlayerOwner(
  entity: SceneEntity,
  users: readonly ChatParticipant[],
): boolean {
  return users.some(
    (user) => !isGameMaster(user) && isEntityOwner(entity, user.id),
  );
}

/**
 * Есть ли в исходе сообщение, которое система пишет сама.
 *
 * @param result - исход правил
 * @returns `true`, если помечен он сам или исход другой стороны
 */
function hasMarks(result: DndTriggerResult): boolean {
  return (
    result.chatTone !== undefined
    || result.guardedSummary !== undefined
    || (result.related ?? []).some(hasMarks)
  );
}

/**
 * Строка «только ведущему» у сущности игрока открыта всем — и встаёт в общую
 * сводку. Строка о скрытой фишке остаётся закрытой, кто бы ни был владельцем.
 *
 * @param result - исход вместе с сущностью
 * @param users - участники мира
 * @returns исход, в котором отдельная строка осталась только закрытой
 */
function openPlayerSummaries(
  result: DndRelatedTriggerResult,
  users: readonly ChatParticipant[],
): DndRelatedTriggerResult {
  const { entity, chatSummary, guardedSummary, isSummarySecret } = result;

  const isOpen =
    guardedSummary !== undefined
    && !isSummarySecret
    && hasPlayerOwner(entity, users);

  return {
    ...result,
    ...(isOpen
      ? {
          chatSummary: joinChatSummary([chatSummary, guardedSummary]),
          guardedSummary: undefined,
        }
      : {}),
    ...(result.related
      ? {
          related: result.related.map((side) =>
            openPlayerSummaries(side, users),
          ),
        }
      : {}),
  };
}

/**
 * Сообщения исхода в том порядке, в каком их пишет ядро: броски, сводка,
 * другие стороны. Содержимое — тоже как у ядра: текст броска — его формула.
 *
 * @param result - исход вместе с сущностью
 * @returns сообщения
 */
function listDrafts(result: DndRelatedTriggerResult): ChatDraft[] {
  const { chatTone, chatSummary, guardedSummary } = result;
  const tone = chatTone ? { tone: chatTone } : {};
  const marks = { isMarked: chatTone !== undefined, isGuarded: false };

  const drafts: ChatDraft[] = (result.chatRolls ?? []).map((rollData) => ({
    ...marks,
    source: rollData,
    message: { content: rollData.formula, rollData, ...tone },
  }));

  if (chatSummary) {
    drafts.push({
      ...marks,
      source: result,
      message: { content: chatSummary, ...tone },
    });
  }

  if (guardedSummary) {
    drafts.push({
      source: result,
      message: { content: guardedSummary, isGmOnly: true },
      isMarked: true,
      isGuarded: true,
    });
  }

  return [...drafts, ...(result.related ?? []).flatMap(listDrafts)];
}

/**
 * Пишет сообщения по порядку до последнего помеченного. Не приняли одно —
 * остальные достаются ядру: порядок в ленте важнее окраски. Строка «только
 * ведущему» ядру не достаётся никогда — оно показало бы её всем.
 *
 * @param drafts - сообщения исхода
 * @param chat - чат мира
 * @param authors - авторы сообщений
 * @returns откуда взяты написанные сообщения
 */
function postDrafts(
  drafts: readonly ChatDraft[],
  chat: TriggerChat,
  authors: MessageAuthors,
): SentSources {
  const sent = new Set<ChatDraft['source']>();
  const lastMarked = drafts.map((draft) => draft.isMarked).lastIndexOf(true);

  const post = (draft: ChatDraft, author: MessageAuthor | undefined): boolean =>
    author !== undefined && chat.post({ ...draft.message, ...author });

  let isRefused = false;

  for (const draft of drafts.slice(0, lastMarked + 1)) {
    if (draft.isGuarded) {
      post(draft, authors.guarded);
    } else if (!isRefused && post(draft, authors.open)) {
      sent.add(draft.source);
    } else {
      isRefused = true;
    }
  }

  return sent;
}

/**
 * Исход для ядра: без написанных сообщений и без пометок движка.
 *
 * @param result - исход вместе с сущностью
 * @param sent - откуда взяты написанные сообщения
 * @returns исход, в котором остались только сообщения для ядра
 */
function withoutSent(
  result: DndRelatedTriggerResult,
  sent: SentSources,
): DndRelatedTriggerResult {
  return {
    ...result,
    chatSummary: sent.has(result) ? null : result.chatSummary,
    chatRolls: result.chatRolls?.filter((rollData) => !sent.has(rollData)),
    chatTone: undefined,
    guardedSummary: undefined,
    isSummarySecret: undefined,
    ...(result.related
      ? { related: result.related.map((side) => withoutSent(side, sent)) }
      : {}),
  };
}

/**
 * Пишет помеченные сообщения нескольких исходов одного срабатывания и отдаёт
 * ядру то, что осталось. Исходы без пометок не меняются.
 *
 * Чата или автора нет — всё достаётся ядру, как раньше, кроме строк «только
 * ведущему»: лучше промолчать, чем показать их всем.
 *
 * @param results - исходы с сущностями, в порядке фиксации ядром
 * @param chat - чат мира
 * @param acting - чьё действие запустило правила
 * @returns исходы для ядра в том же порядке
 */
function postMarked(
  results: readonly DndRelatedTriggerResult[],
  chat: TriggerChat | null,
  acting: ActingParticipant | undefined,
): readonly DndRelatedTriggerResult[] {
  if (!results.some(hasMarks)) {
    return results;
  }

  const users = chat?.listUsers() ?? [];
  const opened = results.map((result) => openPlayerSummaries(result, users));

  const sent: SentSources = chat
    ? postDrafts(opened.flatMap(listDrafts), chat, pickAuthors(users, acting))
    : new Set();

  return opened.map((result) => withoutSent(result, sent));
}

/**
 * Обёртывает ожидания исхода и других сторон: исход ответа игрока приходит
 * позже и проходит тот же путь.
 *
 * @param result - исход правил
 * @param chat - чат мира на момент ответа
 * @param acting - чьё действие запустило правила
 * @returns исход с обёрнутыми ожиданиями; без ожиданий — тот же объект
 */
function withAnnouncedAnswers<Result extends DndTriggerResult>(
  result: Result,
  chat: TriggerChatSource,
  acting: ActingParticipant | undefined,
): Result {
  if (!result.deferred && !result.related) {
    return result;
  }

  return {
    ...result,
    ...(result.deferred
      ? {
          deferred: mapDeferredResults(result.deferred, (answered, entity) =>
            announceTriggerResult(entity, answered, chat, acting),
          ),
        }
      : {}),
    ...(result.related
      ? {
          related: result.related.map((side) =>
            withAnnouncedAnswers(side, chat, acting),
          ),
        }
      : {}),
  };
}

/**
 * Пишет в чат помеченные сообщения события, у которого исходы нескольких
 * сущностей: порядок строк у них общий.
 *
 * @param results - исходы по сущностям
 * @param chat - чат мира: спрашивается при каждом сообщении
 * @param acting - чьё действие запустило правила; нет — неизвестно
 * @returns исходы для ядра — без написанного
 */
export function announceTriggerResults(
  results: readonly DndRelatedTriggerResult[],
  chat: TriggerChatSource,
  acting?: ActingParticipant,
): DndRelatedTriggerResult[] {
  return postMarked(results, chat(), acting).map((result) =>
    withAnnouncedAnswers(result, chat, acting),
  );
}

/**
 * Пишет в чат помеченные сообщения исхода одной сущности.
 *
 * @param entity - сущность исхода
 * @param result - исход правил
 * @param chat - чат мира: спрашивается при каждом сообщении
 * @param acting - чьё действие запустило правила; нет — неизвестно
 * @returns исход для ядра — без написанного
 */
export function announceTriggerResult<Result extends DndTriggerResult>(
  entity: SceneEntity,
  result: Result,
  chat: TriggerChatSource,
  acting?: ActingParticipant,
): Result {
  // Хуки сроков ядро зовёт у каждой сущности мира раз в секунду: исход без
  // пометок уходит как есть
  if (!hasMarks(result)) {
    return withAnnouncedAnswers(result, chat, acting);
  }

  const [remaining] = announceTriggerResults(
    [{ ...result, entity }],
    chat,
    acting,
  );

  return { ...result, ...remaining };
}
