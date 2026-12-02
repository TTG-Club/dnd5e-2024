/**
 * Zod-схемы структурной валидации предметов D&D 5e (`DnDGameItem`).
 *
 * Валидация ДЕКЛАРАТИВНА и НАМЕРЕННО ЛЕНИВА: проверяется только обобщённый
 * «конверт» предмета (обязательные поля любой системы — id/name/type/quantity/
 * weight/cost/rarity/equipped/isReadOnly и их типы), а все системо-специфичные
 * поля пропускаются `.passthrough()`. Это защищает слой персистентности от
 * грубо повреждённых данных, НЕ рискуя отвергнуть валидный D&D-предмет с полем,
 * которое схема не перечисляет явно. Более строгую по-типовую валидацию можно
 * добавить в соответствующий вариант дискриминированного объединения позже.
 *
 * Дискриминатор — поле `type`; по нему выбирается вариант объединения. Живёт в
 * системе D&D и вызывается Ядром (EntityManager) только через контракт
 * `VttSystem.validateItemData`.
 *
 * @module system/dnd/itemSchemas
 */

import type { DnDGameItem } from './dndEntities.js';

import { z } from 'zod';

import { isRecord } from '@vtt/shared';

import { ItemContainerSchema } from './itemContainer.js';

/** Известные типы предметов D&D 5e (дискриминатор объединения). */
const ITEM_TYPES = [
  'weapon',
  'equipment',
  'feat',
  'tool',
  'background',
  'species',
  'class',
  'spell',
  // Состояние («Отравленный», своё состояние стола): не предмет склада, но
  // хранится записью мира — у неё уже есть права, рассылка и копирование
  'condition',
] as const;

/**
 * Стоимость предмета — строка (`"15 зм"`), структурированный объект SRD
 * (`{ value, currency }`) или число (легаси). Объект пропускается `passthrough`.
 */
const CostSchema = z.union([
  z.string(),
  z.number(),
  z
    .object({ value: z.number(), currency: z.string().optional() })
    .passthrough(),
]);

/**
 * Обобщённый «конверт» предмета — поля, обязательные для персистентности любой
 * системы. Системо-специфичные поля добавляются вариантами объединения через
 * `.passthrough()`.
 *
 * До этой схемы рантайм-валидации не было ВООБЩЕ, поэтому конверт обязан
 * принимать всё, что реально живёт в мирах и компендиум-паках: `coerce` для
 * числовых полей (легаси/паки хранят и `"0.5"` строкой), `rarity` — свободная
 * строка (канонический набор — забота форм UI, а не гейта персистентности).
 * Отклонение здесь = молчаливый отказ создания без отклика клиенту.
 */
const GameItemEnvelopeSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  quantity: z.coerce.number(),
  weight: z.coerce.number(),
  cost: CostSchema,
  rarity: z.string(),
  equipped: z.boolean(),
  isReadOnly: z.boolean(),
  // Контейнер проверяется у любого типа: мешком бывает и снаряжение, и
  // инструмент (набор в футляре). Поле необязательное — старые записи без него
  container: ItemContainerSchema.optional(),
  storageId: z.string().optional(),
});

/**
 * Дискриминированное по `type` объединение схем предмета. Каждый вариант —
 * обобщённый конверт с литеральным `type` и `.passthrough()` для системо-
 * специфичных полей. Явное перечисление (а не `.map`) сохраняет корректную
 * кортежную типизацию `z.discriminatedUnion`.
 */
export const GameItemSchema = z.discriminatedUnion('type', [
  GameItemEnvelopeSchema.extend({ type: z.literal('weapon') }).passthrough(),
  GameItemEnvelopeSchema.extend({ type: z.literal('equipment') }).passthrough(),
  GameItemEnvelopeSchema.extend({ type: z.literal('feat') }).passthrough(),
  GameItemEnvelopeSchema.extend({ type: z.literal('tool') }).passthrough(),
  GameItemEnvelopeSchema.extend({
    type: z.literal('background'),
  }).passthrough(),
  GameItemEnvelopeSchema.extend({ type: z.literal('species') }).passthrough(),
  GameItemEnvelopeSchema.extend({ type: z.literal('class') }).passthrough(),
  GameItemEnvelopeSchema.extend({ type: z.literal('spell') }).passthrough(),
  GameItemEnvelopeSchema.extend({ type: z.literal('condition') }).passthrough(),
]);

/** Список известных типов предметов (для потребителей вне схемы). */
export const KNOWN_ITEM_TYPES: readonly string[] = ITEM_TYPES;

/**
 * Предмет НЕ-D&D-типа. Ядро намеренно держит `GameItemType` открытым
 * (`(string & {})`): модуль в D&D-мире может завести собственный тип предмета.
 * Такой предмет — не D&D-данные, по-типовую схему к нему не применить; проверяем
 * только обобщённый конверт персистентности.
 */
const ForeignItemSchema = GameItemEnvelopeSchema.extend({
  type: z.string().min(1),
}).passthrough();

/**
 * Валидирует структуру предмета D&D 5e. Бросает `Error` с человекочитаемым
 * сообщением при нарушении обобщённого конверта или отсутствующем `type`.
 * Известные D&D-типы идут через дискриминированное объединение; неизвестный
 * `type` НЕ отклоняется (открытая модель типов ядра) — только конверт.
 * Реализация контракта `VttSystem.validateItemData`.
 *
 * @param item - произвольные данные предмета для проверки
 */
export function validateGameItem(item: unknown): void {
  const isKnownType =
    typeof item === 'object'
    && item !== null
    && 'type' in item
    && typeof item.type === 'string'
    && KNOWN_ITEM_TYPES.includes(item.type);

  const schema = isKnownType ? GameItemSchema : ForeignItemSchema;
  const result = schema.safeParse(item);

  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
      .join('; ');

    throw new Error(`Некорректные данные предмета: ${issues}`);
  }
}

/**
 * Проверяет, что значение — запись предмета D&D 5e, пригодная для показа.
 *
 * Проверка НАМЕРЕННО легче конверта персистентности ({@link validateGameItem}):
 * тот сторожит запись, которую сохраняют в мир, и требует полей склада
 * (`quantity`, `equipped`, `isReadOnly`). У записи компендиума их нет, а
 * показывать её надо — поэтому здесь проверяется только то, по чему окно
 * находит запись и выбирает себя: идентификатор, название и тип.
 *
 * Не бросает, в отличие от `validateGameItem`: испорченную запись достаточно
 * не показать, а не уронить на ней лист.
 *
 * @param value - произвольные данные записи
 * @returns `true`, если значение — запись предмета известного D&D-типа
 */
export function isDnDGameItem(value: unknown): value is DnDGameItem {
  if (!isRecord(value)) {
    return false;
  }

  return (
    typeof value.id === 'string'
    && typeof value.name === 'string'
    && typeof value.type === 'string'
    && KNOWN_ITEM_TYPES.includes(value.type)
  );
}
