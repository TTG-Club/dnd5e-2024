import assert from 'node:assert/strict';

import { it } from 'vitest';

import { loadClientModules } from './helpers/clientModules.mjs';

/**
 * Названия владений инструментами на листе: ключ видит только тот, кто завёл
 * владение без названия.
 */

const { useToolVocabulary } = await loadClientModules(
  `export { useToolVocabulary } from './src/client/composables/useToolVocabulary.ts';`,
  {
    '@/stores/itemsStore': {
      useItemsStore: () => ({
        itemsByType: () => [
          {
            id: 'item_tool',
            type: 'tool',
            name: 'Набор картографа',
            nameEn: 'Mapping kit',
          },
        ],
      }),
    },
  },
);

it('у инструмента, группы на выбор и предмета мира есть название', () => {
  const { labels, vocabulary } = useToolVocabulary();

  assert.equal(labels.value['thieves-tools'], 'Воровские инструменты');
  assert.equal(labels.value['gaming-set'], 'Игровой набор (на выбор)');

  assert.equal(
    labels.value['musical-instrument'],
    'Музыкальный инструмент (на выбор)',
  );

  assert.equal(labels.value['mapping-kit'], 'Набор картографа');

  // Группа — не инструмент: в окне выбора владений её нет
  assert.equal(
    vocabulary.value.some(({ key }) => key === 'gaming-set'),
    false,
  );
});
