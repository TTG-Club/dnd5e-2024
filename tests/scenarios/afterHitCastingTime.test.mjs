import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { loadEngineBundle } from '../helpers/engineBundle.mjs';

/**
 * Время накладывания «бонусное действие сразу после попадания»
 * (`bonus-action-after-hit`, кары паладина) — как его видит и отбирает система.
 *
 * Строка листа показывает короткую подпись, по которой кару видно сразу, а
 * полная фраза книги — в подсказке и в карточке заклинания. При отборе это
 * то же бонусное действие: фильтр листа «Бонусное действие» и отбор
 * заклинаний черты по `bonus-action` его находят. Обратное неверно: отбор
 * «после попадания» обычных бонусных заклинаний не берёт.
 *
 * Всё — настоящими функциями движка и клиента.
 */

const bundle = await loadEngineBundle(`
  export {
    CASTING_TIME_LABELS,
    isBonusActionCastingTime,
    matchesCastingTimeUnit,
    matchesFeatSpellFilter,
  } from './src/engine/index.ts';
  export {
    SPELL_CASTING_TIME_FILTER_BY_UNIT,
  } from './src/client/ui/actor/constants.ts';
  export {
    describeSpellRowCastingTimeHint,
    formatSpellRowCastingTime,
  } from './src/client/ui/actor/utils/spellRowDetails.ts';
`);

/** Подпись строки листа не длиннее этого — строка узкая */
const ROW_LABEL_MAX_LENGTH = 40;

/** Единицы времени, которые знает система */
const CASTING_TIME_UNITS = Object.keys(bundle.CASTING_TIME_LABELS);

/**
 * Заклинание листа с заданным временем накладывания.
 *
 * @param castingTimeUnit - единица времени
 * @param overrides - прочие поля
 */
function createSpell(castingTimeUnit, overrides = {}) {
  return {
    id: `spell_${castingTimeUnit}`,
    name: 'Заклинание',
    level: 1,
    school: 'evocation',
    castingTimeValue: 1,
    castingTimeUnit,
    components: { verbal: true, somatic: false, material: false },
    range: 0,
    rangeUnit: 'self',
    durationValue: 0,
    durationUnit: 'instantaneous',
    concentration: false,
    ritual: false,
    targetType: 'creature',
    deliveryType: 'touch',
    saveType: 'none',
    description: '',
    classKeys: ['paladin'],
    ...overrides,
  };
}

const smite = createSpell('bonus-action-after-hit');
const bonusSpell = createSpell('bonus-action');

describe('время «после попадания» в строке листа', () => {
  it('[ACT01] подпись короткая и отличается от обычного бонусного действия', () => {
    const smiteLabel = bundle.formatSpellRowCastingTime(smite);
    const bonusLabel = bundle.formatSpellRowCastingTime(bonusSpell);

    assert.notEqual(smiteLabel, bonusLabel);
    assert.match(smiteLabel, /после попадания/u);

    assert.ok(
      smiteLabel.length <= ROW_LABEL_MAX_LENGTH,
      `подпись «${smiteLabel}» длиннее ${ROW_LABEL_MAX_LENGTH} знаков`,
    );

    assert.notEqual(
      smiteLabel,
      bundle.CASTING_TIME_LABELS['bonus-action-after-hit'],
    );
  });

  it('[ACT02] полная фраза — в подсказке строки и в подписи карточки', () => {
    const fullPhrase = bundle.CASTING_TIME_LABELS['bonus-action-after-hit'];

    assert.match(fullPhrase, /сразу после попадания/u);
    assert.match(fullPhrase, /безоружным ударом/u);
    assert.equal(bundle.describeSpellRowCastingTimeHint(smite), fullPhrase);
  });

  it('[ACT03] несокращённое время подсказки не получает', () => {
    assert.equal(bundle.describeSpellRowCastingTimeHint(bonusSpell), '');

    assert.equal(
      bundle.formatSpellRowCastingTime(bonusSpell),
      bundle.CASTING_TIME_LABELS['bonus-action'],
    );
  });
});

describe('время «после попадания» при отборе', () => {
  it('[ACT04] фильтр листа «Бонусное действие» находит кару', () => {
    assert.equal(
      bundle.SPELL_CASTING_TIME_FILTER_BY_UNIT['bonus-action-after-hit'],
      'bonus-action',
    );
  });

  it('[ACT05] группа листа «бонусное действие» и правило движка совпадают', () => {
    for (const unit of CASTING_TIME_UNITS) {
      assert.equal(
        bundle.SPELL_CASTING_TIME_FILTER_BY_UNIT[unit] === 'bonus-action',
        bundle.isBonusActionCastingTime(unit),
        `единица ${unit}`,
      );
    }
  });

  it('[ACT06] отбор заклинаний черты по бонусному действию находит кару', () => {
    const filter = { castingTime: 'bonus-action' };

    assert.equal(bundle.matchesFeatSpellFilter(smite, filter), true);
    assert.equal(bundle.matchesFeatSpellFilter(bonusSpell, filter), true);

    assert.equal(
      bundle.matchesFeatSpellFilter(createSpell('action'), filter),
      false,
    );
  });

  it('[ACT07] отбор «после попадания» обычных бонусных заклинаний не берёт', () => {
    const filter = { castingTime: 'bonus-action-after-hit' };

    assert.equal(bundle.matchesFeatSpellFilter(smite, filter), true);
    assert.equal(bundle.matchesFeatSpellFilter(bonusSpell, filter), false);

    assert.equal(
      bundle.matchesCastingTimeUnit('bonus-action', 'bonus-action-after-hit'),
      false,
    );
  });
});
