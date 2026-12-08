import { createEffect } from './_fixtures.mjs';

/**
 * Образец «Техники Открытой ладони» (монах 2024) одним эффектом с тремя
 * вариантами «на выбор» — для сценариев срабатывания и окна эффекта.
 */

/** Сл приёмов: 8 + бонус мастерства + модификатор Мудрости */
const OPEN_HAND_DC = { dc: 0, dcFormula: '8 + @prof + @mod.wis' };

/**
 * Эффект «Техника Открытой ладони» — тот же JSON, что уходит на сайт. Срок
 * отметки «Спутать» не пишется: по умолчанию — до начала следующего хода
 * носителя отметки, то есть цели удара.
 *
 * @returns {object} эффект
 */
export function openHandTechnique() {
  return createEffect('open-hand-technique', {
    name: 'Техника Открытой ладони',
    origin: 'feature',
    triggers: [
      {
        id: 'trigger_open_hand',
        event: 'attackRoll',
        role: 'attacker',
        recipient: 'other',
        condition: 'attack.landed === true && attack.flurry === true',
        actions: [],
        variants: [
          {
            id: 'addle',
            label: 'Спутать',
            actions: [
              {
                type: 'applyTag',
                tag: 'open-hand-addle',
                label: 'Спутан: без провоцированных атак',
                flags: ['actions.noOpportunityAttack'],
              },
            ],
          },
          {
            id: 'push',
            label: 'Оттолкнуть',
            save: { ability: 'strength', ...OPEN_HAND_DC },
            actions: [
              {
                type: 'move',
                kind: 'push',
                distance: 15,
                upTo: true,
                from: 'subject',
                on: 'failed',
              },
            ],
          },
          {
            id: 'topple',
            label: 'Сбить с ног',
            save: { ability: 'dexterity', ...OPEN_HAND_DC },
            actions: [
              { type: 'applyCondition', conditionKey: 'prone', on: 'failed' },
            ],
          },
        ],
      },
    ],
  });
}
