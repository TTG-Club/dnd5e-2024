import assert from 'node:assert/strict';

import { beforeAll, describe, it } from 'vitest';

import { loadEngineBundle } from './helpers/engineBundle.mjs';
import { loadHandler } from './helpers/sourceHandler.mjs';

/** Файл с макросами панели быстрого доступа */
const MACROS_FILE = 'src/client/macros/dnd5eMacros.ts';

/** Картинка файла мира */
const IMAGE = '/world/assets/items/sword.webp';

/** Заклинание с полями, без которых запись не считается заклинанием */
const SPELL = {
  id: 'spell-1',
  type: 'spell',
  name: 'Огненный шар',
  level: 3,
  school: 'evocation',
  castingTimeValue: 1,
  castingTimeUnit: 'action',
  components: { verbal: true, somatic: true, material: false },
  description: 'Взрыв',
};

/** Предмет-обёртка заклинания в «Мастерской» */
const WRAPPER = {
  id: 'item-1',
  type: 'spell',
  name: 'Огненный шар',
  description: 'Взрыв',
  quantity: 1,
  weight: 0,
  cost: '',
  rarity: 'common',
  equipped: false,
};

let modules;

beforeAll(async () => {
  modules = await loadEngineBundle(`
    export * from './src/engine/itemIcon.ts';
    export * from './src/engine/spellIcon.ts';
    export * from './src/engine/compendiumEntry.ts';
    export { extractSpellFromGameItem }
      from './src/client/ui/actor/utils/extractSpellFromGameItem.ts';
  `);
});

describe('своя картинка на кнопке панели', () => {
  it('картинка важнее значка, пустая строка — не картинка', () => {
    const { resolveHotbarIcon } = modules;

    assert.equal(resolveHotbarIcon({ image: IMAGE }, 'tabler:sword'), IMAGE);

    assert.equal(
      resolveHotbarIcon({ image: '  ' }, 'tabler:sword'),
      'tabler:sword',
    );

    assert.equal(resolveHotbarIcon({}, 'tabler:sword'), 'tabler:sword');
  });

  it('слот заклинания персонажа берёт картинку заклинания на сейчас', async () => {
    const { resolveHotbarIcon, SPELL_ICON } = modules;

    let spell = { id: 'spell-1', image: IMAGE };

    const resolveSpellCastSlot = await loadHandler(
      MACROS_FILE,
      'resolveSpellCastSlot',
      {
        findSpell: () => (spell ? { spell, actor: { id: 'hero' } } : null),
        isDnDActorEntity: () => true,
        resolveHotbarIcon,
        SPELL_ICON,
      },
    );

    const readSlot = () => ({
      ...resolveSpellCastSlot({ ref: 'spell-1' }, { actor: null, actors: [] }),
    });

    assert.deepEqual(readSlot(), { icon: IMAGE });

    spell = { id: 'spell-1' };
    assert.deepEqual(readSlot(), { icon: SPELL_ICON });

    // Заклинания больше нет — слот остаётся каким сохранён
    spell = null;
    assert.deepEqual(readSlot(), {});
  });

  it('слот заклинания существа ищет его у владельца из макроса', async () => {
    const { resolveHotbarIcon, SPELL_ICON } = modules;

    const resolveCreatureSpellSlot = await loadHandler(
      MACROS_FILE,
      'resolveCreatureSpellSlot',
      { isDnDCreatureEntity: Boolean, resolveHotbarIcon, SPELL_ICON },
    );

    const context = {
      actor: null,
      creatures: [
        { id: 'goblin', spells: [{ id: 'spell-1' }] },
        { id: 'mage', spells: [{ id: 'spell-1', image: IMAGE }] },
      ],
    };

    const readSlot = (actorId, ref) => ({
      ...resolveCreatureSpellSlot({ actorId, ref }, context),
    });

    assert.deepEqual(readSlot('mage', 'spell-1'), { icon: IMAGE });
    assert.deepEqual(readSlot('goblin', 'spell-1'), { icon: SPELL_ICON });
    assert.deepEqual(readSlot('mage', 'gone'), {});
  });
});

describe('картинка не теряется при переносе заклинания', () => {
  it('из обёртки «Мастерской» попадает в заклинание', () => {
    const spell = modules.extractSpellFromGameItem({
      ...WRAPPER,
      image: IMAGE,
      spellData: SPELL,
    });

    assert.equal(spell.image, IMAGE);
  });

  it('обёртка без картинки не стирает картинку заклинания', () => {
    const spell = modules.extractSpellFromGameItem({
      ...WRAPPER,
      spellData: { ...SPELL, image: IMAGE },
    });

    assert.equal(spell.image, IMAGE);
  });

  it('в свой компендиум и обратно', () => {
    const entry = modules.worldItemToCompendiumEntry('spell', {
      ...WRAPPER,
      image: IMAGE,
      spellData: SPELL,
    });

    assert.equal(entry.image, IMAGE);

    const item = modules.compendiumEntryToWorldItem('spell', entry);

    assert.equal(item.image, IMAGE);
    assert.equal(item.spellData.image, IMAGE);
  });
});
