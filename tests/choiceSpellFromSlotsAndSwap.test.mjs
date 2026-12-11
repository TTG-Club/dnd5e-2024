import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { loadEngineBundle } from './helpers/engineBundle.mjs';

/**
 * «Магические открытия» Коллегии знаний барда: выбор заклинаний с кругом «не
 * выше доступных ячеек» (`spellFilter.fromSlots`) и заменой одного выбранного
 * при повышении уровня (`rechooseOnLevelUp`). Выгрузка компендиума шлёт обе
 * отметки, лист сайта ведёт себя так же — поведение должно совпадать.
 */

const engine = await loadEngineBundle(`
  export * from './src/engine/index.ts';
`);

const featEditor = await loadEngineBundle(`
  export {
    buildFeatData,
    featDataToGrants,
    getSpellPickLevelValue,
    parseSpellPickLevelValue,
  } from './src/client/ui/actor/feat/featEditorTypes.ts';
`);

/** Каталог: заговор, 1, 3 и 4 круг из списков жреца, друида и волшебника. */
const spells = [
  { id: 'guidance', name: 'Указание', level: 0, classKeys: ['cleric'] },
  { id: 'cure-wounds', name: 'Лечение ран', level: 1, classKeys: ['druid'] },
  { id: 'fireball', name: 'Огненный шар', level: 3, classKeys: ['wizard'] },
  {
    id: 'counterspell',
    name: 'Контрзаклинание',
    level: 3,
    classKeys: ['wizard'],
  },
  { id: 'banishment', name: 'Изгнание', level: 4, classKeys: ['cleric'] },
  {
    id: 'bardic-only',
    name: 'Только бардовское',
    level: 1,
    classKeys: ['bard'],
  },
];

/** Выбор «Магических открытий» в том виде, в каком его шлёт выгрузка. */
const discoveriesChoice = {
  key: 'magical-discoveries',
  type: 'spell',
  count: 2,
  alwaysPrepared: true,
  rechooseOnLevelUp: true,
  spellFilter: {
    fromSlots: true,
    classKeys: ['cleric', 'druid', 'wizard'],
  },
};

/**
 * Лист барда заданного уровня.
 *
 * @param {number} level - уровень барда
 * @param {object[]} spellList - заклинания листа
 */
function bard(level, spellList = []) {
  return {
    id: 'actor',
    system: {
      classes: [{ classKey: 'bard', level, casterType: 'full' }],
      proficiencies: {},
    },
    features: [],
    spells: spellList,
  };
}

/**
 * Id заклинаний пула.
 *
 * @param {object} actor - лист
 * @param {object} [context] - дополнение контекста пула
 */
function poolIds(actor, context = {}) {
  return engine
    .resolveFeatChoicePool(discoveriesChoice, actor, { spells, ...context })
    .map((option) => option.value)
    .sort();
}

describe('круг «не выше доступных ячеек»', () => {
  it('бард 6 уровня: заговор и круги до 3 подходят, 4 круг — нет', () => {
    assert.deepEqual(poolIds(bard(6)), [
      'counterspell',
      'cure-wounds',
      'fireball',
      'guidance',
    ]);
  });

  it('бард 7 уровня: открывается 4 круг', () => {
    assert.ok(poolIds(bard(7)).includes('banishment'));
  });

  it('круг, переданный мастером, старше листа', () => {
    // На листе 5 уровень (3 круг), мастер берёт 7-й — 4 круг уже доступен
    assert.ok(
      poolIds(bard(5), { maxSpellSlotLevel: 4 }).includes('banishment'),
    );

    assert.ok(!poolIds(bard(7), { maxSpellSlotLevel: 1 }).includes('fireball'));
  });

  it('без ячеек остаются только заговоры', () => {
    const fighter = {
      ...bard(1),
      system: {
        classes: [{ classKey: 'fighter', level: 6 }],
        proficiencies: {},
      },
    };

    assert.deepEqual(poolIds(fighter), ['guidance']);
  });

  it('фильтр без круга ячеек пропускает только заговоры', () => {
    const filter = discoveriesChoice.spellFilter;

    assert.equal(engine.matchesFeatSpellFilter(spells[0], filter), true);
    assert.equal(engine.matchesFeatSpellFilter(spells[1], filter), false);
    assert.equal(engine.matchesFeatSpellFilter(spells[2], filter, [], 3), true);

    assert.equal(
      engine.matchesFeatSpellFilter(spells[4], filter, [], 3),
      false,
    );
  });

  it('числовой потолок при отметке не читается', () => {
    const filter = { fromSlots: true, maxLevel: 1 };

    assert.equal(engine.matchesFeatSpellFilter(spells[2], filter, [], 3), true);
  });

  it('пул не выходит за списки классов фильтра', () => {
    assert.ok(!poolIds(bard(6)).includes('bardic-only'));
  });

  it('исключённые значения в пул не идут', () => {
    assert.ok(
      !poolIds(bard(6), { excludedValues: ['fireball'] }).includes('fireball'),
    );
  });
});

describe('редактор: круг по ячейкам и замена при повышении уровня', () => {
  it('значение селекта круга читается и пишется обратно', () => {
    const parsed = featEditor.parseSpellPickLevelValue('slots');

    assert.deepEqual(parsed, { mode: 'slots', level: undefined });

    assert.equal(
      featEditor.getSpellPickLevelValue({ mode: 'slots', level: undefined }),
      'slots',
    );
  });

  it('обе отметки переживают открытие и сохранение формы', () => {
    const featData = { type: 'feat', choices: [discoveriesChoice] };

    const saved = featEditor.buildFeatData(
      featEditor.featDataToGrants(featData),
    );

    const choice = saved.choices.find(
      (entry) => entry.key === 'magical-discoveries',
    );

    assert.equal(choice.rechooseOnLevelUp, true);
    assert.equal(choice.alwaysPrepared, true);
    assert.equal(choice.spellFilter.fromSlots, true);
    assert.equal(choice.spellFilter.maxLevel, undefined);
    assert.equal(choice.spellFilter.level, undefined);
  });

  it('снятые отметки не пишутся', () => {
    const plain = {
      key: 'spell',
      type: 'spell',
      spellFilter: { maxLevel: 2 },
    };

    const saved = featEditor.buildFeatData(
      featEditor.featDataToGrants({ type: 'feat', choices: [plain] }),
    );

    const [choice] = saved.choices;

    assert.equal('rechooseOnLevelUp' in choice, false);
    assert.equal('fromSlots' in choice.spellFilter, false);
    assert.equal(choice.spellFilter.maxLevel, 2);
  });
});

describe('замена заклинания при повышении уровня', () => {
  const sources = [
    {
      featureKey: 'magical-discoveries',
      featureName: 'Магические открытия',
      featureLevel: 6,
      featData: { type: 'feat', choices: [discoveriesChoice] },
    },
  ];

  const answers = { 'magical-discoveries': ['fireball', 'cure-wounds'] };

  /** Проверка пула «на какое»: бард 7 уровня, каталог целиком */
  const poolCheck = { actor: bard(7), context: { spells } };

  it('на уровне получения умения замены нет', () => {
    assert.deepEqual(
      engine.collectChoiceSpellSwapOffers(sources, answers, 6),
      [],
    );
  });

  it('без сохранённого ответа замены нет', () => {
    assert.deepEqual(engine.collectChoiceSpellSwapOffers(sources, {}, 7), []);
  });

  it('выбор без отметки замены не предлагает', () => {
    const plain = [
      {
        ...sources[0],
        featData: {
          type: 'feat',
          choices: [{ ...discoveriesChoice, rechooseOnLevelUp: undefined }],
        },
      },
    ];

    assert.deepEqual(
      engine.collectChoiceSpellSwapOffers(plain, answers, 7),
      [],
    );
  });

  it('на следующем уровне замена предлагается с тем же пулом по одному', () => {
    const [offer] = engine.collectChoiceSpellSwapOffers(sources, answers, 7);

    assert.deepEqual(offer.knownSpellIds, ['fireball', 'cure-wounds']);
    assert.equal(offer.takeChoice.count, 1);
    assert.equal(offer.takeChoice.spellFilter.fromSlots, true);
    assert.notEqual(offer.takeChoice.key, discoveriesChoice.key);
    assert.equal(offer.takeChoice.rechooseOnLevelUp, undefined);

    // Пул «на какое» — по кругу ячеек нового уровня и без уже выбранного
    const pool = engine
      .resolveFeatChoicePool(offer.takeChoice, bard(6), {
        spells,
        maxSpellSlotLevel: 4,
        excludedValues: offer.knownSpellIds,
      })
      .map((option) => option.value)
      .sort();

    assert.deepEqual(pool, ['banishment', 'counterspell', 'guidance']);
  });

  it('наполовину сделанная замена держит шаг, пустая и полная — нет', () => {
    const offers = engine.collectChoiceSpellSwapOffers(sources, answers, 7);
    const [offer] = offers;

    assert.equal(engine.countIncompleteChoiceSpellSwaps(offers, {}), 0);

    assert.equal(
      engine.countIncompleteChoiceSpellSwaps(offers, {
        [offer.removeKey]: ['fireball'],
      }),
      1,
    );

    assert.equal(
      engine.countIncompleteChoiceSpellSwaps(offers, {
        [offer.takeChoice.key]: ['banishment'],
      }),
      1,
    );

    assert.equal(
      engine.countIncompleteChoiceSpellSwaps(offers, {
        [offer.removeKey]: ['fireball'],
        [offer.takeChoice.key]: ['banishment'],
      }),
      0,
    );
  });

  it('взятое встаёт на место убранного в ответе игрока', () => {
    const offers = engine.collectChoiceSpellSwapOffers(sources, answers, 7);
    const [offer] = offers;

    const swaps = engine.resolveChoiceSpellSwaps(
      offers,
      {
        [offer.removeKey]: ['fireball'],
        [offer.takeChoice.key]: ['banishment'],
      },
      poolCheck,
    );

    assert.equal(swaps.length, 1);

    const updated = engine.applyChoiceSpellSwapsToAnswers(
      { ...answers, other: ['x'] },
      swaps,
    );

    assert.deepEqual(updated, {
      'magical-discoveries': ['banishment', 'cure-wounds'],
      'other': ['x'],
    });

    // Исходный ответ не меняется
    assert.deepEqual(answers['magical-discoveries'], [
      'fireball',
      'cure-wounds',
    ]);
  });

  it('убрать то, чего не выбирали, нельзя', () => {
    const offers = engine.collectChoiceSpellSwapOffers(sources, answers, 7);
    const [offer] = offers;

    assert.deepEqual(
      engine.resolveChoiceSpellSwaps(
        offers,
        {
          [offer.removeKey]: ['guidance'],
          [offer.takeChoice.key]: ['banishment'],
        },
        poolCheck,
      ),
      [],
    );
  });

  it('класс, названный выбором списка, вписывается в фильтр замены', () => {
    const initiate = {
      key: 'initiate-spell',
      type: 'spell',
      rechooseOnLevelUp: true,
      spellFilter: {
        level: 1,
        classKeys: ['cleric', 'druid', 'wizard'],
        classesFromChoiceKey: 'spellList',
      },
    };

    const [offer] = engine.collectChoiceSpellSwapOffers(
      [
        {
          featureKey: 'feature',
          featureName: 'Умение',
          featureLevel: 1,
          featData: { type: 'feat', choices: [initiate] },
        },
      ],
      { 'initiate-spell': ['cure-wounds'], 'spellList': ['druid'] },
      2,
    );

    assert.deepEqual(offer.takeChoice.spellFilter.classKeys, ['druid']);
    assert.equal(offer.takeChoice.spellFilter.classesFromChoiceKey, undefined);
  });

  it('с листа уходит только убранное заклинание умения', () => {
    const sheetSpells = [
      {
        id: 's1',
        name: 'Огненный шар',
        level: 3,
        grantedByFeature: 'Магические открытия',
      },
      {
        id: 's2',
        name: 'Лечение ран',
        level: 1,
        grantedByFeature: 'Магические открытия',
      },
      {
        id: 's3',
        name: 'Огненный шар',
        level: 3,
        grantedByFeature: 'Другое умение',
      },
      { id: 's4', name: 'Огненный шар', level: 3 },
    ];

    const kept = engine.removeGrantedSpellOfFeature(
      sheetSpells,
      'Магические открытия',
      'огненный шар',
    );

    assert.deepEqual(
      kept.map((spell) => spell.id),
      ['s2', 's3', 's4'],
    );
  });

  it('новое заклинание кладётся тем же путём, что и выбранное в умении', () => {
    const offers = engine.collectChoiceSpellSwapOffers(sources, answers, 7);
    const [offer] = offers;

    const [swap] = engine.resolveChoiceSpellSwaps(
      offers,
      {
        [offer.removeKey]: ['fireball'],
        [offer.takeChoice.key]: ['banishment'],
      },
      poolCheck,
    );

    const granted = engine.collectFeatGrantedSpellSources(
      {
        name: swap.featureName,
        featData: { type: 'feat', choices: [swap.takeChoice] },
        choices: { [swap.takeChoice.key]: [swap.takeSpellId] },
      },
      bard(7),
    );

    assert.equal(granted.length, 1);
    assert.equal(granted[0].spellId, 'banishment');
    assert.equal(granted[0].featureName, 'Магические открытия');
    assert.equal(granted[0].alwaysPrepared, true);
    assert.equal(granted[0].chosenByPlayer, true);
  });

  it('взятое не из пула «на какое» замену не делает', () => {
    const offers = engine.collectChoiceSpellSwapOffers(sources, answers, 7);
    const [offer] = offers;

    /**
     * Замены при выбранном «на какое».
     *
     * @param {string} takeId - id взятого
     * @param {object} check - лист и контекст пула
     */
    const resolveWith = (takeId, check) =>
      engine.resolveChoiceSpellSwaps(
        offers,
        { [offer.removeKey]: ['fireball'], [offer.takeChoice.key]: [takeId] },
        check,
      );

    // 4 круг на 6 уровне ячеек нет
    assert.deepEqual(
      resolveWith('banishment', {
        actor: bard(6),
        context: { spells, maxSpellSlotLevel: 3 },
      }),
      [],
    );

    // Чужой список
    assert.deepEqual(resolveWith('bardic-only', poolCheck), []);

    // Уже выбранное
    assert.deepEqual(resolveWith('cure-wounds', poolCheck), []);

    // Каталог не загружен — замен нет
    assert.deepEqual(
      resolveWith('banishment', { actor: bard(7), context: {} }),
      [],
    );
  });

  it('взятое на этом уровне в шаге умений второй раз взамен не берут', () => {
    const [offer] = engine.collectChoiceSpellSwapOffers(sources, answers, 7, {
      'magical-discoveries': ['counterspell'],
    });

    assert.ok(offer.excludedSpellIds.includes('counterspell'));
    assert.ok(offer.excludedSpellIds.includes('fireball'));

    assert.deepEqual(
      engine.resolveChoiceSpellSwaps(
        [offer],
        {
          [offer.removeKey]: ['fireball'],
          [offer.takeChoice.key]: ['counterspell'],
        },
        poolCheck,
      ),
      [],
    );
  });

  it('что заменить — только заклинания, выданные на лист этим умением', () => {
    // Ключ выбора у двух умений общий: ответ класса под ним смешан
    const shared = [
      ...sources,
      {
        featureKey: 'other-feature',
        featureName: 'Другое умение',
        featureLevel: 3,
        featData: { type: 'feat', choices: [discoveriesChoice] },
      },
    ];

    const offers = engine.collectChoiceSpellSwapOffers(
      shared,
      { 'magical-discoveries': ['fireball', 'cure-wounds', 'guidance'] },
      7,
    );

    const sheetSpells = [
      {
        id: 'a',
        name: 'Огненный шар',
        grantedByFeature: 'Магические открытия',
      },
      { id: 'b', name: 'Лечение ран', grantedByFeature: 'Магические открытия' },
      { id: 'c', name: 'Указание', grantedByFeature: 'Другое умение' },
    ];

    const narrowed = engine.narrowChoiceSpellSwapOffers(
      offers,
      sheetSpells,
      spells,
    );

    assert.deepEqual(
      narrowed.map((offer) => offer.knownSpellIds),
      [['fireball', 'cure-wounds'], ['guidance']],
    );

    // Без каталога назвать нечего — заменить нечего
    assert.deepEqual(
      engine
        .narrowChoiceSpellSwapOffers(offers, sheetSpells, [])
        .map((offer) => offer.knownSpellIds),
      [[], []],
    );
  });

  it('замена, которой нечего снять с листа, не применяется', () => {
    const offers = engine.collectChoiceSpellSwapOffers(sources, answers, 7);
    const [offer] = offers;

    const swaps = engine.resolveChoiceSpellSwaps(
      offers,
      {
        [offer.removeKey]: ['fireball'],
        [offer.takeChoice.key]: ['banishment'],
      },
      poolCheck,
    );

    const granted = {
      id: 's1',
      name: 'Огненный шар',
      level: 3,
      grantedByFeature: 'Магические открытия',
    };

    // Снято — замена применена
    const applied = engine.applyChoiceSpellSwapRemovals(
      [granted],
      swaps,
      spells,
    );

    assert.deepEqual(applied.spells, []);
    assert.equal(applied.appliedSwaps.length, 1);

    // Названия нет в каталоге — лист и замены как были
    const noName = engine.applyChoiceSpellSwapRemovals([granted], swaps, []);

    assert.deepEqual(noName.spells, [granted]);
    assert.deepEqual(noName.appliedSwaps, []);

    // На листе заклинание лежит не выдачей умения
    const own = { ...granted, grantedByFeature: undefined };

    const notGranted = engine.applyChoiceSpellSwapRemovals(
      [own],
      swaps,
      spells,
    );

    assert.deepEqual(notGranted.spells, [own]);
    assert.deepEqual(notGranted.appliedSwaps, []);
  });

  it('ответ уровня по ключу замены сливается с исправленным, а не затирает его', () => {
    const previous = engine.applyChoiceSpellSwapsToAnswers(answers, [
      {
        featureKey: 'magical-discoveries',
        featureName: 'Магические открытия',
        choiceKey: 'magical-discoveries',
        removeSpellId: 'fireball',
        takeSpellId: 'banishment',
        takeChoice: discoveriesChoice,
      },
    ]);

    const merged = engine.mergeLevelChoiceAnswers(
      { ...previous, skill: ['stealth'] },
      { 'magical-discoveries': ['counterspell'], 'skill': ['arcana'] },
      new Set(['magical-discoveries']),
    );

    assert.deepEqual(merged, {
      'magical-discoveries': ['banishment', 'cure-wounds', 'counterspell'],
      // Ключ без замены по-прежнему затирается ответом уровня
      'skill': ['arcana'],
    });
  });
});
