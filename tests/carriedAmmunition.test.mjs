import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { loadHandler } from './helpers/sourceHandler.mjs';
import { createActor, engine } from './scenarios/_fixtures.mjs';

/**
 * Боеприпасы в мешках: стрелы в колчане.
 *
 * Содержимое мешков хранит ядро, а не лист. Лук раньше искал стрелы только в
 * инвентаре листа, и стрелы, убранные в колчан, для него пропадали: в меню
 * «Боеприпасы» оставались одни болты. Теперь запас выстрела — инвентарь и всё
 * из мешков персонажа, а стрела из колчана списывается командой ядра
 * «потратить из хранилища», лист при этом не переписывается.
 */

const CARRIED_PATH = 'src/client/composables/carriedAmmunition.ts';
const USE_PATH = 'src/client/composables/effectActivationUse.ts';

const longbow = {
  id: 'longbow',
  name: 'Длинный лук',
  type: 'weapon',
  quantity: 1,
  weaponProperties: ['ammunition', 'heavy', 'two-handed'],
  ammunitionType: 'arrows',
  activeEffects: [],
};

const quiverBag = {
  id: 'quiver',
  name: 'Колчан',
  type: 'equipment',
  quantity: 1,
  storageId: 'st_quiver',
  container: {},
};

const arrows = {
  id: 'arrows',
  name: 'Стрела',
  type: 'equipment',
  quantity: 19,
  consumable: true,
  ammunitionType: 'arrows',
};

const bolts = {
  id: 'bolts',
  name: 'Болт',
  type: 'equipment',
  quantity: 30,
  consumable: true,
  ammunitionType: 'bolts',
};

/**
 * Хранилища мира: колчан у лучника, внутри стрелы.
 *
 * @param {object[]} quiverItems - содержимое колчана
 * @returns {Map<string, object>} хранилища по id
 */
function storagesOf(quiverItems = [arrows]) {
  return new Map([
    [
      'st_quiver',
      {
        id: 'st_quiver',
        name: 'Колчан',
        location: { kind: 'entity', entityId: 'archer' },
        items: quiverItems,
        access: 'owners',
      },
    ],
  ]);
}

/**
 * Помощники запаса с хранилищами ядра из таблицы.
 *
 * @param {Map<string, object>} storages - хранилища мира
 */
async function loadPool(storages) {
  const getItemStorageService = () => ({
    getStorage: (storageId) => storages.get(storageId),
  });

  const readCarriedBagItems = await loadHandler(
    CARRIED_PATH,
    'readCarriedBagItems',
    {
      getItemStorageService,
      isDnDGameItem: engine.isDnDGameItem,
      listCarriedStorageItems: engine.listCarriedStorageItems,
    },
  );

  const buildAmmunitionPool = await loadHandler(
    CARRIED_PATH,
    'buildAmmunitionPool',
    { readCarriedBagItems },
  );

  const findAmmunitionBag = await loadHandler(
    CARRIED_PATH,
    'findAmmunitionBag',
    { readCarriedBagItems },
  );

  return { buildAmmunitionPool, findAmmunitionBag };
}

describe('стрелы в колчане', () => {
  it('лук видит стрелы из колчана в меню и стреляет ими', async () => {
    const { buildAmmunitionPool, findAmmunitionBag } =
      await loadPool(storagesOf());

    const equipment = [longbow, quiverBag, bolts];
    const pool = buildAmmunitionPool('archer', equipment);

    assert.deepEqual(
      Array.from(
        engine.listLoadableAmmunition(pool, longbow),
        (item) => item.id,
      ),
      ['arrows'],
      'болты в лук не идут, стрелы из колчана — идут',
    );

    assert.equal(engine.findWeaponAmmunition(pool, longbow)?.id, 'arrows');
    assert.equal(engine.countWeaponAmmunition(pool, longbow), 19);

    assert.deepEqual(engine.describeWeaponAttackAvailability(pool, longbow), {
      remaining: 19,
    });

    assert.equal(
      findAmmunitionBag('archer', equipment, 'arrows')?.name,
      'Колчан',
    );

    assert.equal(findAmmunitionBag('archer', equipment, 'bolts'), undefined);
  });

  it('заряженная стрела из колчана остаётся заряженной', async () => {
    const { buildAmmunitionPool } = await loadPool(storagesOf());

    const loadedBow = { ...longbow, loadedAmmunitionId: 'arrows' };
    const pool = buildAmmunitionPool('archer', [loadedBow, quiverBag]);

    assert.equal(engine.findLoadedAmmunition(pool, loadedBow)?.id, 'arrows');
  });

  it('чужой колчан и двойник предмета листа в запас не идут', async () => {
    const { buildAmmunitionPool } = await loadPool(
      storagesOf([arrows, { ...bolts, id: 'longbow' }]),
    );

    assert.deepEqual(
      Array.from(
        buildAmmunitionPool('archer', [longbow, quiverBag]),
        (item) => item.id,
      ),
      ['longbow', 'quiver', 'arrows'],
    );

    assert.deepEqual(
      Array.from(
        buildAmmunitionPool('copy', [longbow, quiverBag]),
        (item) => item.id,
      ),
      ['longbow', 'quiver'],
      'колчан несёт другой персонаж — копия листа его стрел не берёт',
    );
  });

  it('выстрел тратит стрелу из колчана у ядра, лист не переписывается', async () => {
    const { findAmmunitionBag } = await loadPool(storagesOf());

    const archer = createActor({
      id: 'archer',
      equipment: [longbow, quiverBag],
    });

    const consumed = [];
    const sheetWrites = [];

    const spendShotAmmunition = await loadHandler(
      USE_PATH,
      'spendShotAmmunition',
      {
        useWorldEntities: () => ({
          findCurrentDndEntity: (entityId) =>
            entityId === archer.id ? archer : undefined,
        }),
        findAmmunitionBag,
        consumeBagAmmunition: (storageId, itemId) =>
          consumed.push({ storageId, itemId }),
        changeEntityEquipment: (...args) => sheetWrites.push(args),
        spendAmmunition: engine.spendAmmunition,
      },
    );

    spendShotAmmunition('archer', 'arrows');

    assert.deepEqual(consumed, [{ storageId: 'st_quiver', itemId: 'arrows' }]);
    assert.equal(sheetWrites.length, 0);
  });
});
