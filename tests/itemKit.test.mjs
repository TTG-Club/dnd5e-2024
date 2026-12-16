import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { loadEngineBundle } from './helpers/engineBundle.mjs';

/**
 * Наборы снаряжения: чтение состава и инвентарь при первом открытии набора.
 * Ошибка здесь — пустой набор, задвоенные предметы или двойной вес.
 */

const engine = await loadEngineBundle(`
  export * from './src/engine/index.ts';
`);

/**
 * Предмет инвентаря для проверок.
 *
 * @param {Record<string, unknown>} fields - поля поверх заготовки
 */
function makeItem(fields) {
  return {
    id: 'eq_1',
    name: 'Верёвка',
    description: '',
    type: 'equipment',
    quantity: 1,
    weight: 5,
    cost: '',
    rarity: 'none',
    equipped: false,
    isReadOnly: false,
    ...fields,
  };
}

const KIT_CONTENTS = [
  { url: 'backpack-phb', name: 'Рюкзак' },
  { url: 'oil-phb', name: 'Масло', quantity: 2, description: 'фляга' },
];

describe('состав набора', () => {
  it('читается у предмета с позициями', () => {
    const kit = makeItem({
      name: 'Набор путешественника',
      contents: KIT_CONTENTS,
    });

    assert.deepEqual(engine.readKitContents(kit), KIT_CONTENTS);
    assert.equal(engine.isKitItem(kit), true);
  });

  it('у обычного предмета и при пустом составе — не набор', () => {
    assert.equal(engine.isKitItem(makeItem({})), false);
    assert.equal(engine.isKitItem(makeItem({ contents: [] })), false);
    assert.equal(engine.isKitItem(makeItem({ contents: 'рюкзак' })), false);
  });

  it('испорченная позиция пропускается, остальные остаются', () => {
    const kit = makeItem({
      contents: [{ url: 'rope-phb' }, null, { name: 'Факел', quantity: '10' }],
    });

    assert.deepEqual(engine.readKitContents(kit), [
      { name: 'Факел', quantity: 10 },
    ]);
  });
});

describe('набор — мешок', () => {
  it('предмет с составом открывается как мешок без вместимости', () => {
    const kit = makeItem({ contents: KIT_CONTENTS });

    assert.equal(engine.isContainerItem(kit), true);
    assert.deepEqual(engine.readItemContainer(kit), {});
    assert.equal(engine.isContainerItem(makeItem({ contents: [] })), false);
  });

  it('набору в инвентаре выдаётся id хранилища', () => {
    const equipment = [makeItem({ id: 'eq_kit', contents: KIT_CONTENTS })];

    engine.assignContainerStorageIds(equipment);

    assert.equal(equipment[0].storageId, 'storage_eq_kit');
  });
});

describe('первое открытие набора', () => {
  const backpack = makeItem({
    id: 'eq_bag',
    name: 'Рюкзак',
    weight: 5,
    container: { capacityWeight: 30 },
  });

  const oil = makeItem({ id: 'eq_oil', name: 'Масло', quantity: 2 });
  const torch = makeItem({ id: 'eq_torch', name: 'Факел', quantity: 10 });

  it('набор становится мешком, состав идёт в него мимо инвентаря, рюкзак не дублируется', () => {
    const sword = makeItem({ id: 'eq_sword', name: 'Меч' });

    const kit = makeItem({
      id: 'eq_kit',
      weight: 55,
      contents: KIT_CONTENTS,
    });

    const shield = makeItem({ id: 'eq_shield', name: 'Щит' });
    const equipment = [sword, kit, shield];

    const plan = engine.planKitFill(equipment, 'eq_kit', [
      backpack,
      oil,
      torch,
    ]);

    assert.deepEqual(
      plan.equipment.map((item) => item.id),
      ['eq_sword', 'eq_kit', 'eq_shield'],
    );

    assert.equal(plan.kitItemId, 'eq_kit');

    assert.deepEqual(
      plan.contentItems.map((item) => item.id),
      ['eq_oil', 'eq_torch'],
    );

    const opened = plan.equipment[1];

    // Вес набора — вес рюкзака: содержимое теперь весит само
    assert.equal(opened.weight, 5);
    assert.deepEqual(opened.container, {});
    assert.equal('contents' in opened, false);
    assert.equal(engine.isKitItem(opened), false);
    assert.equal(engine.isContainerItem(opened), true);
    // Вход не меняется
    assert.equal(kit.weight, 55);
    assert.equal(kit.contents, KIT_CONTENTS);
    assert.equal(equipment.length, 3);
  });

  it('из стопки наборов открывается один, со своим id', () => {
    const kit = makeItem({
      id: 'eq_kit',
      quantity: 3,
      storageId: 'storage_eq_kit',
      contents: KIT_CONTENTS,
    });

    const plan = engine.planKitFill([kit], 'eq_kit', [backpack, oil]);

    assert.equal(plan.equipment[0].id, 'eq_kit');
    assert.equal(plan.equipment[0].quantity, 2);
    assert.equal(engine.isKitItem(plan.equipment[0]), true);

    const opened = plan.equipment[1];

    assert.notEqual(opened.id, 'eq_kit');
    assert.equal(opened.id, plan.kitItemId);
    assert.equal(opened.quantity, 1);
    assert.equal(opened.storageId, undefined);
  });

  it('вес набора до открытия — как после него: мешок отдельно, вещи отдельно', () => {
    assert.deepEqual(engine.measureKitContents([backpack, oil, torch]), {
      bagWeight: 5,
      // Масло 2 × 5 и факелы 10 × 5
      contentsWeight: 60,
    });

    assert.deepEqual(engine.measureKitContents([]), {
      bagWeight: 0,
      contentsWeight: 0,
    });
  });

  it('состав, который ядро не приняло, возвращается в инвентарь сразу за набором', () => {
    const sword = makeItem({ id: 'eq_sword', name: 'Меч' });
    const kit = makeItem({ id: 'eq_kit', container: {} });
    const shield = makeItem({ id: 'eq_shield', name: 'Щит' });
    const equipment = [sword, kit, shield];

    assert.deepEqual(
      engine
        .returnKitContentsToInventory(equipment, 'eq_kit', [oil, torch])
        .map((item) => item.id),
      ['eq_sword', 'eq_kit', 'eq_oil', 'eq_torch', 'eq_shield'],
    );

    // Набор успели убрать — вещи всё равно не пропадают
    assert.deepEqual(
      engine
        .returnKitContentsToInventory([sword], 'eq_kit', [oil])
        .map((item) => item.id),
      ['eq_sword', 'eq_oil'],
    );

    assert.equal(equipment.length, 3);
  });

  it('набора нет или он уже наполнен — плана нет', () => {
    const kit = makeItem({ id: 'eq_kit', contents: KIT_CONTENTS });
    const filled = makeItem({ id: 'eq_filled', container: {} });

    assert.equal(engine.planKitFill([kit], 'eq_other', [oil]), undefined);
    assert.equal(engine.planKitFill([filled], 'eq_filled', [oil]), undefined);
  });
});
