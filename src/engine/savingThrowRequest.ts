/**
 * Контракт запроса спасброска у владельца цели.
 *
 * Ядро доставляет запрос броска адресно (`api.rollRequests`), но правил не
 * знает: и нагрузка запроса, и результат ответа для него непрозрачны и едут
 * через сеть как `unknown`. Форму придумывает система — и описана она здесь,
 * ОДИН раз на обе стороны канала: инициатор нагрузку кладёт, слот адресата её
 * разбирает, инициатор разбирает пришедший назад ответ.
 *
 * Обе формы заданы схемами, а не только типами: то, что приезжает по сети с
 * чужого клиента, — внешние данные, и разбирать их обязательно проверкой.
 *
 * @module system/dnd/savingThrowRequest
 */

import type { RollRequestOutcome, SceneEntity } from '@vtt/shared';

import type { ConditionRef } from './conditionKeys.js';
import type { CreatureCategory } from './creatureTypes.js';
import type { AbilityType } from './types.js';

import { z } from 'zod';

import { isCreatureEntity } from '@vtt/shared';

import {
  ABILITY_GENITIVE_LABELS,
  isAbilityType,
  isCreatureCategory,
} from './consts.js';
import { GRANTED_COVERS } from './cover.js';
import { EFFECT_TRIGGER_SAVE_MODES } from './effectTriggerTypes.js';

/**
 * Части подписи запроса спасброска: «Огненный шар — Спасбросок Ловкости (Сл 15)».
 * Подпись собирают обе стороны — клиент (запрос по заклинанию) и сервер (зона,
 * эффект хода), поэтому части лежат в движке.
 */
export const SAVING_THROW_REQUEST_TITLE_PARTS = {
  /** Подпись самого броска: дальше характеристика в родительном падеже */
  rollPrefix: 'Спасбросок ',
  /** Сложность в подписи: «… (Сл 15)» */
  dcPrefix: ' (Сл ',
  dcSuffix: ')',
} as const;

/** Разделитель «чей запрос» и его подписи в плашках ядра */
export const REQUEST_SOURCE_SEPARATOR = ' — ';

/**
 * Подпись запроса с источником: «Огненный шар — Спасбросок…», «Аура жизни —
 * Выберите цель (1)». Источник неизвестен — одна подпись.
 *
 * @param title - подпись самого запроса
 * @param sourceName - чей это запрос (заклинание, эффект, зона), если известно
 * @returns подпись для плашки ядра
 */
export function withRequestSource(title: string, sourceName?: string): string {
  return sourceName
    ? `${sourceName}${REQUEST_SOURCE_SEPARATOR}${title}`
    : title;
}

/** Исход запроса, в котором есть ответ */
export type AnsweredRollRequestOutcome = Extract<
  RollRequestOutcome,
  { status: 'answered' | 'takenOver' }
>;

/**
 * Пришёл ли на запрос ответ: бросил сам адресат или за него — ГМ или
 * инициатор. Отказ, срок и отклонение ответа не несут.
 *
 * @param outcome - исход запроса от ядра
 * @returns `true`, если в исходе есть ответ
 */
export function isRollRequestAnswered(
  outcome: RollRequestOutcome,
): outcome is AnsweredRollRequestOutcome {
  return outcome.status === 'answered' || outcome.status === 'takenOver';
}

/**
 * Название спасброска: «Спасбросок Ловкости». Одно на подпись запроса,
 * заголовок окна и строку чата.
 *
 * @param ability - характеристика спасброска
 * @returns название
 */
export function formatSavingThrowName(ability: AbilityType): string {
  return `${SAVING_THROW_REQUEST_TITLE_PARTS.rollPrefix}${ABILITY_GENITIVE_LABELS[ability]}`;
}

/**
 * Подпись запроса для плашек ядра: «Огненный шар — Спасбросок Ловкости (Сл 15)».
 *
 * Имени цели здесь нет намеренно: ядро показывает её само, рядом с подписью.
 *
 * @param ability - характеристика спасброска
 * @param dc - сложность
 * @param sourceName - чем бьют (заклинание, действие, зона), если известно
 * @returns короткая подпись запроса
 */
export function formatSavingThrowRequestTitle(
  ability: AbilityType,
  dc: number,
  sourceName?: string,
): string {
  const { dcPrefix, dcSuffix } = SAVING_THROW_REQUEST_TITLE_PARTS;

  return withRequestSource(
    `${formatSavingThrowName(ability)}${dcPrefix}${dc}${dcSuffix}`,
    sourceName,
  );
}

/**
 * Бросает ли сущность спасброски сама, без окна.
 *
 * Существа (NPC) по умолчанию бросают сами: окно на каждый спасбросок стаи
 * волков мастеру не нужно. Персонажи — только если игрок явно включил
 * «Авто-спасброски»: по умолчанию игрок бросает свои спасброски сам.
 *
 * Правило одно для клиента (спасбросок от заклинания) и сервера (зона,
 * эффект хода) — поэтому оно в движке.
 *
 * @param entity - сущность, которая бросает
 * @returns `true`, если спасбросок бросается автоматически
 */
export function resolveAutoSaves(entity: SceneEntity): boolean {
  return isCreatureEntity(entity)
    ? (entity.autoSaves ?? true)
    : entity.autoSaves === true;
}

/**
 * Метка нашей нагрузки. По ней слот адресата отличает свой запрос от чужого:
 * тем же каналом поедут проверки характеристик и что угодно ещё.
 */
export const SAVING_THROW_REQUEST_KIND = 'savingThrow';

/**
 * Нагрузка запроса спасброска — всё, чего адресату хватит, чтобы посчитать
 * бросок у себя.
 *
 * Модификатора и режима (преимущество/помеха) здесь НЕТ намеренно: их считает
 * сторона адресата по своей же сущности. Инициатор их не знает лучше — у него
 * может быть устаревший снимок эффектов цели, а бросок должен идти по тому
 * состоянию, которое видит владелец.
 */
export const savingThrowRequestPayloadSchema = z.object({
  /** Метка формы — у чужого запроса она другая */
  kind: z.literal(SAVING_THROW_REQUEST_KIND),
  /**
   * Характеристика спасброска. `z.custom` даёт узкий `AbilityType` без `as`, а
   * проверка та же, что и у данных мира.
   */
  ability: z.custom<AbilityType>(isAbilityType),
  /** Сложность (СЛ): с ней адресат сравнивает свой бросок */
  dc: z.number(),
  /**
   * Спасбросок навязан магией. Едет явно: от этого зависят флаги вроде
   * «Мантии сопротивления заклинаниям», а адресат не видит, чем его бьют.
   */
  againstMagic: z.boolean(),
  /**
   * Спасбросок навязан именно заклинанием: «Кольцо отражения заклинаний» у
   * адресата. Нет поля — не заклинание (старый инициатор его не шлёт).
   */
  againstSpell: z.boolean().optional(),
  /**
   * Состояние, которого спасбросок позволяет избежать (флаги преимущества
   * против конкретного состояния). Рантайм широкий: состояния стола дают свои
   * ключи помимо канонных.
   */
  againstCondition: z
    .custom<ConditionRef>((value) => typeof value === 'string')
    .optional(),
  /** Спасбросок концентрации: «Боевой заклинатель» у адресата */
  againstConcentration: z.boolean().optional(),
  /** Преимущество или помеха самого спасброска */
  mode: z.enum(EFFECT_TRIGGER_SAVE_MODES).optional().catch(undefined),
  /**
   * Согласная цель вправе не бросать: окно адресата покажет «Не
   * сопротивляюсь». Решает владелец цели — инициатор только разрешает.
   */
  allowWilling: z.boolean().optional(),
  /** Чем бьют — «Огненный шар», «Укус»: уходит в заголовок окна у адресата */
  sourceName: z.string().optional(),
  /**
   * Тип того, кто вызвал спасбросок: у адресата включает эффекты с условием
   * `source.creatureType` («Защита от зла и добра»)
   */
  sourceCreatureType: z
    .custom<CreatureCategory>(isCreatureCategory)
    .optional()
    .catch(undefined),
  /**
   * Школа заклинания, вызвавшего спасбросок: у адресата включает эффекты с
   * условием `source.spellSchool`
   */
  sourceSpellSchool: z.string().optional().catch(undefined),
  /**
   * Типы урона того, что вызвало спасбросок: у адресата включают эффекты с
   * условием `source.damageType`
   */
  sourceDamageTypes: z.array(z.string()).optional().catch(undefined),
  /**
   * Укрытие цели от источника: сцену и точку, откуда бьют, знает инициатор, а
   * прибавку к своему спасброску Ловкости считает адресат
   */
  cover: z.enum(GRANTED_COVERS).optional().catch(undefined),
});

/** Нагрузка запроса спасброска (форма — `savingThrowRequestPayloadSchema`) */
export type SavingThrowRequestPayload = z.infer<
  typeof savingThrowRequestPayloadSchema
>;

/** Разделитель частей ключа действия у запросов спасброска */
const SAVE_REQUEST_BATCH_KEY_SEPARATOR = '|';

/**
 * Ключ ОДНОГО действия, к которому относится запрос спасброска: кто просит,
 * чем бьют, какой спасбросок и какая сложность. Запросы одной области (по
 * запросу на цель) дают один ключ; запросы разных инициаторов и разных
 * действий — разные. По нему адресат бросает «за всех» только в пределах
 * действия.
 *
 * @param requesterUserId - кто просит
 * @param payload - нагрузка запроса
 * @returns ключ действия
 */
export function buildSaveRequestBatchKey(
  requesterUserId: string,
  payload: Pick<SavingThrowRequestPayload, 'ability' | 'dc' | 'sourceName'>,
): string {
  return [
    requesterUserId,
    payload.sourceName ?? '',
    payload.ability,
    String(payload.dc),
  ].join(SAVE_REQUEST_BATCH_KEY_SEPARATOR);
}

/**
 * Разбирает нагрузку запроса броска.
 *
 * @param value - непрозрачный `payload` запроса от ядра
 * @returns нагрузка спасброска либо `null`, если форма чужая
 */
export function parseSavingThrowRequestPayload(
  value: unknown,
): SavingThrowRequestPayload | null {
  const parsed = savingThrowRequestPayloadSchema.safeParse(value);

  return parsed.success ? parsed.data : null;
}

/** Исходы, которые можно засчитать без броска */
export const FORCED_SAVE_OUTCOMES = ['success', 'failure'] as const;

/** Какой исход засчитан без броска */
export type ForcedSaveOutcome = (typeof FORCED_SAVE_OUTCOMES)[number];

/**
 * Как строки чата и сводки называют исход, засчитанный без броска. Один
 * источник для сервера (сводка эффекта хода) и клиента (строка окна и
 * карточки).
 */
export const FORCED_SAVE_SUMMARY_LABELS: Record<ForcedSaveOutcome, string> = {
  success: 'успех засчитан без броска',
  failure: 'провал засчитан без броска',
};

/**
 * Результат спасброска — и своего, и приехавшего ответом на запрос.
 * Засчитанный без броска исход обязан совпадать с `passed`: ответ
 * `{ passed: true, forced: 'failure' }` противоречив и не принимается.
 */
export const savingThrowResultSchema = z
  .object({
    /** Натуральное значение кости, без модификатора */
    roll: z.number(),
    /** Модификатор спасброска цели */
    modifier: z.number(),
    /** Итог: кость плюс модификатор */
    total: z.number(),
    /** Пройден ли спасбросок */
    passed: z.boolean(),
    /**
     * Исход засчитан без броска: «тут точно успех» или «тут точно провал».
     * Числа выше тогда условные (нули) — по ним исход не считают
     */
    forced: z.enum(FORCED_SAVE_OUTCOMES).optional(),
  })
  .refine(
    (result) =>
      result.forced === undefined
      || result.passed === (result.forced === 'success'),
  );

/** Результат броска спасброска */
export type SavingThrowResult = z.infer<typeof savingThrowResultSchema>;

/**
 * Может ли тот, кто отвечает на запрос спасброска, решить его без броска —
 * засчитать успех или провал либо отказаться за цель. Да — законный адресат
 * запроса (владелец цели; мастер, если запрос адресован ему) и мастер. Нет —
 * инициатор-игрок, взявший чужой запрос на себя: он может только бросить,
 * иначе игрок засчитал бы чужому персонажу провал без броска.
 *
 * @param takeover - бросок «за адресата» (запрос взяли на себя)
 * @param isGameMaster - отвечает мастер
 * @returns true, если можно засчитать исход и отказаться
 */
export function mayDecideSaveWithoutRoll(
  takeover: boolean,
  isGameMaster: boolean,
): boolean {
  return !takeover || isGameMaster;
}

/**
 * Спасбросок, засчитанный без броска: успех или провал, костей нет.
 *
 * @param forced - какой исход засчитан
 * @returns результат спасброска с пометкой `forced`
 */
export function buildForcedSavingThrowResult(
  forced: ForcedSaveOutcome,
): SavingThrowResult {
  return {
    roll: 0,
    modifier: 0,
    total: 0,
    passed: forced === 'success',
    forced,
  };
}

/**
 * Ответ адресата «отказываюсь»: цепочка для этой цели прерывается, с ней
 * ничего не происходит. Едет обычным ответом на запрос — так отказ один на
 * цель, а не на всё действие.
 */
export const savingThrowDeclinedAnswerSchema = z.object({
  declined: z.literal(true),
});

/** Ответ «отказываюсь» */
export type SavingThrowDeclinedAnswer = z.infer<
  typeof savingThrowDeclinedAnswerSchema
>;

/** Ответ «отказываюсь» — единственное значение */
export const SAVING_THROW_DECLINED_ANSWER: SavingThrowDeclinedAnswer = {
  declined: true,
};

/**
 * Отказался ли адресат от спасброска этой цели.
 *
 * @param value - непрозрачный `result` из исхода запроса
 * @returns `true`, если это ответ «отказываюсь»
 */
export function isSavingThrowDeclinedAnswer(value: unknown): boolean {
  return savingThrowDeclinedAnswerSchema.safeParse(value).success;
}

/**
 * Разбирает ответ на запрос спасброска.
 *
 * @param value - непрозрачный `result` из исхода запроса
 * @returns результат спасброска либо `null`, если форма чужая
 */
export function parseSavingThrowResult(
  value: unknown,
): SavingThrowResult | null {
  const parsed = savingThrowResultSchema.safeParse(value);

  return parsed.success ? parsed.data : null;
}
