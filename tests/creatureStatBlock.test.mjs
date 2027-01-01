import assert from 'node:assert/strict';

import { describe, it, vi } from 'vitest';

import { loadClientModules } from './helpers/clientModules.mjs';
import { loadEngineBundle } from './helpers/engineBundle.mjs';
import { createCreature } from './scenarios/_fixtures.mjs';

/**
 * Карточка существа у фишки: навыки, подписи, окна бросков и регистрация.
 * Числа у карточки и листа общие — здесь проверяются сами общие расчёты.
 */

const engine = await loadEngineBundle("export * from './src/engine/index.ts';");

/** Итоговые числа приходят из стора аур — их у теста нет */
const buildRollBonusEvaluator = vi.fn(() => () => []);

const client = await loadClientModules(
  `export * from './src/client/composables/creatureCheckRoll.ts';
   export * from './src/client/ui/creature/utils/creatureIdentity.ts';
   export * from './src/client/ui/creature/utils/creatureSections.ts';
   export * from './src/client/modules/creatures/register.ts';`,
  {
    '/rollBonusEvaluator': { buildRollBonusEvaluator },
    '/creatureSizeChoice': { registerCreatureSizeChoice: () => {} },
    '/useEntityDetailModals': { useEntityDetailModals: () => ({}) },
    // Подмена целиком и есть экспорт по умолчанию
    '/CreatureStatBlock.vue': { name: 'CreatureStatBlock' },
    '/CreatureStatBlockHeader.vue': { name: 'CreatureStatBlockHeader' },
  },
);

/**
 * Волк из статблока: Внимательность с компетентностью, Скрытность с владением.
 *
 * @param {object} fields - поля блока `system` поверх статблока
 * @returns {object} существо
 */
function createWolf(fields = {}) {
  const creature = createCreature();

  return {
    ...creature,
    system: {
      ...creature.system,
      size: 'medium',
      type: 'beast',
      alignment: 'unaligned',
      challengeRating: '1/4',
      proficiencyBonus: 2,
      abilities: {
        strength: 14,
        dexterity: 15,
        constitution: 12,
        intelligence: 3,
        wisdom: 12,
        charisma: 6,
      },
      skills: { stealth: 'proficient', perception: 'expertise' },
      ...fields,
    },
  };
}

describe('навыки статблока', () => {
  it('только с владением, по алфавиту, и числа как в книге', () => {
    const wolf = createWolf();

    const expected = [
      ['perception', 5],
      ['stealth', 4],
    ];

    for (const stats of [undefined, engine.resolveActorStats(wolf)]) {
      assert.deepEqual(
        engine
          .listCreatureSkills(wolf, stats)
          .map(({ key, modifier }) => [key, modifier]),
        expected,
      );

      assert.equal(engine.getCreaturePassivePerception(wolf, stats), 15);
    }
  });

  it('свой навык виден без отметки владения', () => {
    const wolf = createWolf({
      skills: {},
      skillSettings: {
        skills: {},
        custom: [
          {
            id: 'scent',
            name: 'Чутьё',
            ability: 'wisdom',
            proficiency: 'none',
            bonuses: [],
          },
        ],
      },
    });

    const [skill] = engine.listCreatureSkills(wolf);

    assert.equal(skill.id, 'scent');
    assert.equal(skill.modifier, 1);
    assert.equal(skill.key, undefined);
  });

  it('испорченное владение читается как «нет»', () => {
    const wolf = createWolf({ skills: { stealth: 'мастер' } });

    assert.deepEqual(engine.listCreatureSkills(wolf), []);
  });
});

it('инициатива строкой статблока', () => {
  assert.deepEqual(engine.formatCreatureInitiative(2), {
    value: '+2',
    label: '12',
  });

  assert.deepEqual(engine.formatCreatureInitiative(-1), {
    value: '-1',
    label: '9',
  });
});

describe('подписи', () => {
  it('вид и опасность', () => {
    const wolf = createWolf();
    const kind = client.describeCreatureKind(wolf);

    assert.equal(kind.size, engine.CREATURE_SIZE_LABELS.medium);
    assert.equal(kind.type, engine.CREATURE_TYPE_LABELS.beast);
    assert.notEqual(kind.alignment, '');
    assert.equal(client.formatCreatureChallenge('1/4'), '1/4 (50 XP)');
    assert.equal(client.formatCreatureChallenge('—'), '—');
    assert.equal(client.formatCreatureExtraExperience(wolf.system), '');
  });

  it('разделы без блока мифических действий не падают', () => {
    const { system } = createWolf({ mythic: undefined });

    assert.deepEqual(client.getCreatureSectionActions(system, 'mythic'), []);
    assert.equal(client.getCreatureSectionDescription(system, 'mythic'), '');
    assert.equal(client.getCreatureSectionDescription(system, 'actions'), '');
  });
});

describe('окна бросков', () => {
  const wolf = createWolf();
  const getCreature = () => wolf;

  it('спасбросок читает флаги преимущества существа', () => {
    const stats = {
      ...engine.resolveActorStats(wolf),
      activeFlags: new Set(['save.advantage.dexterity']),
    };

    const roller = { getCreature, stats };

    assert.equal(
      client.buildCreatureSavingThrowRoll(roller, 'dexterity', 2)
        .initialRollMode,
      'advantage',
    );

    assert.equal(
      client.buildCreatureSavingThrowRoll(roller, 'wisdom', 1).initialRollMode,
      'normal',
    );

    assert.deepEqual(buildRollBonusEvaluator.mock.lastCall, [
      getCreature,
      'save.wisdom',
    ]);
  });

  it('прибавка ко всем проверкам идёт в бросок характеристики', () => {
    const stats = { ...engine.resolveActorStats(wolf), abilityCheckBonus: 3 };

    assert.equal(
      client.buildCreatureAbilityRoll({ getCreature, stats }, 'strength', 2)
        .modifier,
      5,
    );
  });

  it('инициатива — итоговая: эффект двигает и число, и режим броска', () => {
    const hasted = {
      ...createWolf(),
      activeEffects: [
        {
          id: 'alert',
          name: 'Настороже',
          origin: 'custom',
          disabled: false,
          duration: { type: 'permanent' },
          changes: [{ key: 'initiative', mode: 'add', value: '5' }],
          flags: ['initiative.advantage'],
        },
      ],
    };

    const roll = client.buildCreatureInitiativeRoll(
      engine.resolveActorStats(hasted),
    );

    assert.equal(roll.modifier, 7);
    assert.equal(roll.initialRollMode, 'advantage');
  });
});

it('карточку получают существа, а персонажи — нет', () => {
  let registration;

  client.register({
    entityCard: () => {},
    entityPreview: (preview) => {
      registration = preview;
    },
  });

  // Имя и портрет — шапкой: она не прокручивается вместе со статблоком
  assert.equal(registration.header.name, 'CreatureStatBlockHeader');
  assert.equal(registration.component.name, 'CreatureStatBlock');
  assert.equal(registration.isAvailable({ entity: createWolf() }), true);

  assert.equal(
    registration.isAvailable({
      entity: { ...createWolf(), entityType: 'actor' },
    }),
    false,
  );
});
