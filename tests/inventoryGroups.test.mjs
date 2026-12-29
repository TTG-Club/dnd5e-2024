import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { loadEngineBundle } from './helpers/engineBundle.mjs';

/**
 * Раскладка инвентаря: под каким заголовком лежит предмет и в каком порядке
 * он показан. Ошибка здесь — предмет не там, где его ищет игрок.
 */

const engine = await loadEngineBundle(`
  export * from './src/engine/index.ts';
  export { parseInventorySortMode } from './src/client/ui/actor/utils/inventorySortStorage.ts';
`);

const GROUP_CASES = [
  ['меч', { type: 'weapon', rangeType: 'melee' }, 'meleeWeapon'],
  ['оружие без дальности', { type: 'weapon' }, 'meleeWeapon'],
  [
    'лук по базовому типу',
    { type: 'weapon', baseType: 'longbow' },
    'rangedWeapon',
  ],
  [
    'лук с типом боеприпаса — оружие, а не стрелы',
    {
      type: 'weapon',
      rangeType: 'ranged',
      weaponProperties: ['ammunition'],
      ammunitionType: 'arrow',
    },
    'rangedWeapon',
  ],
  [
    'магические стрелы записью-оружием',
    { type: 'weapon', ammunitionType: 'arrow', consumable: true },
    'ammunition',
  ],
  [
    'обычные стрелы',
    { type: 'equipment', ammunitionType: 'arrow', consumable: true },
    'ammunition',
  ],
  ['доспех', { type: 'equipment', equipmentCategory: 'light' }, 'armor'],
  ['щит', { type: 'equipment', equipmentCategory: 'shield' }, 'armor'],
  [
    'зелье без отметки расхода',
    { type: 'equipment', equipmentCategory: 'potion' },
    'consumable',
  ],
  ['еда', { type: 'equipment', equipmentCategory: 'food' }, 'consumable'],
  [
    'свиток',
    {
      type: 'equipment',
      equipmentCategory: 'adventurer-equipment',
      consumable: true,
    },
    'consumable',
  ],
  ['кольцо', { type: 'equipment', equipmentCategory: 'ring' }, 'gear'],
  [
    'жезл с зарядами',
    {
      type: 'equipment',
      equipmentCategory: 'wand',
      uses: { current: 3, max: 7 },
    },
    'gear',
  ],
  ['предмет незнакомого типа', { type: 'loot' }, 'gear'],
  ['инструмент', { type: 'tool' }, 'tool'],
];

describe('группа предмета инвентаря', () => {
  it.each(GROUP_CASES)('%s', (_title, item, group) => {
    assert.equal(engine.getInventoryGroup(item), group);
  });
});

const ITEMS = [
  { id: 'rope', name: 'Верёвка', weight: 5, cost: '1 зм' },
  { id: 'gem', name: 'алмаз', weight: 0, cost: { value: 5, currency: 'pp' } },
  {
    id: 'tent',
    name: 'Палатка',
    weight: 20,
    cost: { value: 20, currency: 'sp' },
  },
  { id: 'note', name: 'Записка', weight: 0 },
];

/**
 * Идентификаторы предметов в порядке показа.
 *
 * @param {string} mode - порядок показа
 */
function sortedIds(mode) {
  return engine
    .sortInventoryItems(ITEMS, mode, (item) => item.weight)
    .map((item) => item.id);
}

describe('порядок показа инвентаря', () => {
  it('вручную — как в инвентаре', () => {
    assert.deepEqual(sortedIds('manual'), ['rope', 'gem', 'tent', 'note']);
  });

  it('по имени — от А до Я без учёта регистра', () => {
    assert.deepEqual(sortedIds('name'), ['gem', 'rope', 'note', 'tent']);
  });

  it('по весу — тяжёлое сверху, равные в ручном порядке', () => {
    assert.deepEqual(sortedIds('weight'), ['tent', 'rope', 'gem', 'note']);
  });

  it('по цене — с учётом вида монет, без цены внизу', () => {
    assert.deepEqual(sortedIds('cost'), ['gem', 'tent', 'rope', 'note']);
  });

  it('не трогает исходный массив', () => {
    sortedIds('name');

    assert.equal(ITEMS[0].id, 'rope');
  });
});

describe('запомненный порядок показа', () => {
  it('читает известный порядок', () => {
    assert.equal(engine.parseInventorySortMode('weight'), 'weight');
  });

  it('неизвестная запись — вручную', () => {
    assert.equal(engine.parseInventorySortMode('rarity'), 'manual');
  });
});
