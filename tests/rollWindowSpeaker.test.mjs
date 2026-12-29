import assert from 'node:assert/strict';

import { it } from 'vitest';

import { loadClientModules } from './helpers/clientModules.mjs';
import { createCreature, engine } from './scenarios/_fixtures.mjs';

/**
 * Окно броска за существо подписывает карточку этим существом, а не тем, чья
 * фишка выделена. Скрытое имя в подпись броска не идёт.
 */

const windows = [];

const modules = await loadClientModules(
  `
    export { promptInitiativeRoll } from './src/client/composables/initiativeRollPrompt.ts';
    export { openActionRechargeModal } from './src/client/composables/actionRechargeRoll.ts';
  `,
  {
    './diceRollWindow': {
      openDiceRollWindow: (props) => {
        windows.push(props);

        return 'modal';
      },
    },
    '@/shared_ui/composables/useModalManager': {
      useModalManager: () => ({ closeModal: () => {}, modals: { value: [] } }),
    },
    '@/stores/chatStore': { useChatStore: () => ({}) },
    'stores/systemToastStore': {},
    'stores/systemDataStore': {},
  },
);

const dragon = createCreature({
  id: 'dragon',
  name: 'Дракон',
  token: { showName: false },
});

const OPENERS = {
  инициатива: () =>
    modules.promptInitiativeRoll(
      dragon,
      () => {},
      () => {},
    ),
  перезарядка: () =>
    modules.openActionRechargeModal(
      dragon,
      { actionName: 'Дыхание', recharge: 'd5' },
      { onResult: () => {}, onCancel: () => {} },
    ),
};

for (const [title, open] of Object.entries(OPENERS)) {
  it(`${title}: окно знает, за кого бросают`, () => {
    open();

    const { attackerId, actorName, rollLabel } = windows.at(-1);

    assert.equal(attackerId, 'dragon');
    assert.equal(actorName, 'Дракон', 'окно видит только бросающий');
    assert.doesNotMatch(rollLabel, /Дракон/u);
    assert.ok(rollLabel.includes(engine.resolvePublicEntityName(dragon)));
  });
}
