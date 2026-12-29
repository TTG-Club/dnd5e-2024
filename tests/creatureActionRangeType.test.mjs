import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { loadHandler } from './helpers/sourceHandler.mjs';
import { engine } from './scenarios/_fixtures.mjs';

/**
 * Вид атаки действия существа. У спасброска и записи без броска его нет, а
 * форма подставляла «Ближний бой» — и дальность, которая рукопашной не
 * положена, пропадала при первом же сохранении.
 */

const FORM_PATH = 'src/client/ui/creature/CreatureActionFormModal.vue';

/** «Ужасный облик» банши: спасбросок по цели в 60 футах */
const HORRIFYING_VISAGE = {
  id: 'visage',
  name: 'Ужасный облик',
  description: [],
  saveType: 'wisdom',
  saveDC: 13,
  range: { normal: 60 },
};

/** Удар с бонусом атаки, вид которого запись не называет */
const CLAW = {
  id: 'claw',
  name: 'Коготь',
  description: [],
  attackBonus: 5,
  damageParts: [{ formula: '1к6 + 3', type: 'slashing' }],
};

describe('вид атаки действия существа', () => {
  it('спасбросок, область и запись без броска — не атака', () => {
    const breath = {
      ...HORRIFYING_VISAGE,
      areaOfEffect: { shape: 'cone', size: 30, unit: 'ft' },
    };

    const multiattack = { id: 'multi', name: 'Мультиатака', description: [] };

    for (const action of [HORRIFYING_VISAGE, breath, multiattack]) {
      assert.equal(engine.resolveCreatureActionRangeType(action), undefined);
    }
  });

  it('урон с дальностью, но без вида — вид не выдумывается', () => {
    const lullaby = {
      id: 'lullaby',
      name: 'Усыпление',
      description: [],
      damageParts: [{ formula: '4к8', type: 'psychic' }],
      range: { normal: 120 },
    };

    assert.equal(engine.creatureActionHasAttackRoll(lullaby), true);
    assert.equal(engine.resolveCreatureActionRangeType(lullaby), undefined);
  });

  it('атака без вида и дальности — рукопашная, записанный вид остаётся', () => {
    assert.equal(engine.resolveCreatureActionRangeType(CLAW), 'melee');

    assert.equal(
      engine.resolveCreatureActionRangeType({ ...CLAW, rangeType: 'ranged' }),
      'ranged',
    );
  });
});

describe('форма действия существа', () => {
  /**
   * Запись, которую форма собирает из своих полей.
   *
   * @param {object} fields - поля вида атаки и дальностей
   * @returns {Promise<object>} действие
   */
  async function saveAction(fields) {
    const build = await loadHandler(FORM_PATH, 'buildAction', {
      ...engine,
      props: { mode: 'action', action: HORRIFYING_VISAGE },
      form: {
        name: HORRIFYING_VISAGE.name,
        nameEn: '',
        description: '',
        damageParts: [],
        saveType: 'wisdom',
        saveDC: 13,
        saveEffect: 'none',
        autoHit: false,
        useArea: false,
        distanceUnit: 'ft',
        reach: 5,
        rangeLong: 0,
        activeEffects: [],
        recharge: 'none',
        ...fields,
      },
      hasCombatFields: { value: true },
      hasSave: { value: true },
      isReachEnabled: { value: true },
      isRangeEnabled: { value: true },
      isCooldownShown: { value: false },
      buildDamageAlternatives: () => [],
    });

    return build();
  }

  it('«Не атака»: дальность остаётся, вид атаки не появляется', async () => {
    const saved = await saveAction({ rangeType: 'none', rangeNormal: 60 });

    assert.equal('rangeType' in saved, false);
    assert.equal(saved.range.normal, HORRIFYING_VISAGE.range.normal);

    // Цель в 60 футах по-прежнему достижима
    assert.equal(engine.checkCreatureActionRange(saved, 60).allowed, true);
    assert.equal(engine.checkCreatureActionRange(saved, 65).allowed, false);
  });

  it('выбранный вид атаки пишется в запись', async () => {
    const saved = await saveAction({ rangeType: 'ranged', rangeNormal: 60 });

    assert.equal(saved.rangeType, 'ranged');
  });
});
