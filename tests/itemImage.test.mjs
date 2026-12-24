import assert from 'node:assert/strict';

import { beforeAll, describe, it } from 'vitest';

import { loadEngineBundle } from './helpers/engineBundle.mjs';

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
