import { loadClientModules } from './clientModules.mjs';
import { loadHandler } from './sourceHandler.mjs';

/** Единственное место, откуда система открывает окно броска */
const DICE_ROLL_WINDOW_PATH = 'src/client/composables/diceRollWindow.ts';

/** Окно броска */
const DICE_ROLL_MODAL_PATH = 'src/client/ui/actor/DiceRollModal.vue';

/** Счётчик ключей окон в тестах: у каждого открытия свой */
let keyCounter = 0;

/** Менеджер окон того теста, который сейчас открывает окно */
let activeModalManager = () => ({ openModal: () => null });

// Проверка до кубиков и расход после них — настоящие
// eslint-disable-next-line antfu/no-top-level-await
export const commitRoll = await loadHandler(
  DICE_ROLL_WINDOW_PATH,
  'commitRoll',
  {},
);

// eslint-disable-next-line antfu/no-top-level-await
const buildRollGuards = await loadHandler(
  DICE_ROLL_WINDOW_PATH,
  'buildRollGuards',
  { commitRoll },
);

/**
 * Нажатие «Бросить» в открытом окне: проверка до кубиков, затем расход.
 *
 * @param {object} props - свойства окна
 * @param {number} [castLevel] - круг каста
 * @param {boolean} [consumeSlot] - тратится ли ячейка
 * @returns {boolean} состоялся ли бросок
 */
export function confirmRoll(props, castLevel = 0, consumeSlot = false) {
  return (
    (props.beforeRoll?.(castLevel, consumeSlot, false) ?? true)
    && (props.commitRoll?.() ?? true)
  );
}

// Настоящий помощник собирается один раз на модуль; менеджер окон
// подставляется на каждый вызов
// eslint-disable-next-line antfu/no-top-level-await
const openDiceRollWindow = await loadHandler(
  DICE_ROLL_WINDOW_PATH,
  'openDiceRollWindow',
  {
    useModalManager: () => activeModalManager(),
    DICE_ROLL_MODAL: 'DiceRollModal',
    DICE_ROLL_MODAL_KEY_PREFIX: 'dice-roll',
    generateId: (prefix) => `${prefix}-${(keyCounter += 1)}`,
    // Окна источников тесты входов не ведут: заменять нечего
    closeRollWindow: () => false,
    CLOSE_LISTENER_PROP: 'onUpdate:open',
    sourceWindows: new Map(),
    buildRollGuards,
  },
);

/**
 * Настоящий `openDiceRollWindow` поверх подменённого менеджера окон теста.
 * Заглушка `openModal`, которая ничего не возвращает, считается открывшимся
 * окном: так тесты, написанные до помощника, видят окно открытым.
 *
 * @param {() => { openModal: Function }} useModalManager - менеджер окон теста
 * @returns {(props: object, options?: object) => string | null} помощник
 */
export function bindOpenDiceRollWindow(useModalManager) {
  return (props, options) => {
    activeModalManager = () => ({
      openModal: (name, modalProps) => {
        const modalId = useModalManager().openModal(name, modalProps);

        return modalId === undefined ? modalProps._modalKey : modalId;
      },
    });

    return openDiceRollWindow(props, options);
  };
}

/** Настоящие кубики окна (`windowRollDice.ts`) и движок к ним: собираются раз */
let windowDiceBundle;

/**
 * Собирает бросок кубиков окна и движок.
 *
 * @returns {Promise<object>} `rollWindowDice` и движок
 */
function loadWindowDice() {
  windowDiceBundle ??= loadClientModules(
    `
      export { rollWindowDice } from './src/client/composables/windowRollDice.ts';
      export * as engine from './src/engine/index.ts';
    `,
    { 'stores/systemToastStore': {}, 'stores/systemDataStore': {} },
  );

  return windowDiceBundle;
}

/** Функции окна, из которых складывается бросок: от снимка до применения */
const ROLL_HANDLERS = [
  'notifyCancel',
  'claimRoll',
  'isRollAllowed',
  'rollWindowFormula',
  'readRollModeFlags',
  'buildRollContext',
  'buildLiveRollContext',
  'scalePartFormula',
  'collectRollParts',
  'resolveAttackRollTarget',
  'buildAttackParams',
  'buildSimpleRollFormula',
  'takeRollSnapshot',
  'applyWithSnapshot',
  'refreshRollMode',
  'handleFailedRoll',
  'handleRefusedCommit',
  'settleRollDamageTypeChoices',
  'listSnapshotTargets',
  'announceAttackRoll',
  'finishAttackRoll',
  'buildHitDetails',
  'waitForAttackDisplay',
  'resolveCheckOutcomeBadge',
  'performAttackRoll',
  'performSimpleRoll',
  'showRolledParts',
  'performPartsRoll',
  'performPartsAttackRoll',
  'settleWindowRoll',
];

/**
 * Настоящий `performRoll` окна броска вместе со всем, из чего он складывается:
 * защита от повторного броска, снимок окна, кубики, применение. Порты —
 * окружение окна; чего тест не дал, то помощник заводит сам: функции —
 * настоящие, поля — пустые.
 *
 * @param {object} ports - окружение окна: свойства, состояние, заглушки
 * @returns {Promise<() => Promise<void>>} бросок окна
 */
export async function loadPerformRoll(ports) {
  const { engine, rollWindowDice } = await loadWindowDice();

  const refs = {
    hasRolled: false,
    isOpen: true,
    resumableAttempt: null,
    isRollRefused: false,
    rollType: 'public',
    attackRollMode: 'normal',
    coverChoice: 'auto',
    bonusValue: 0,
    selectedSpellLevel: 0,
    consumeSpellSlot: false,
    usePactSlot: false,
    hasSpellCast: false,
    // Скрытая атака в этих бросках не участвует: окно без её порта
    isSneakAttackApplied: false,
    pickedSneakAttackOptionIds: [],
    activeDamageVariant: undefined,
    rollDamageParts: ports.props.damageParts,
    rollEvaluateBonusDamageParts: undefined,
    rollDamageTypeChoice: undefined,
    rollOnRollParts: ports.props.onRollParts,
    rollFormula: ports.props.formula,
    effectiveFormula: ports.props.formula,
    resolvedDamageType: ports.props.damageType,
    partTypeChoiceRows: [],
    hasAttackRoll: false,
    targetAc: null,
    appliedCover: undefined,
    attackChatIcon: {},
    currentConditionalBonuses: { attackBonus: 0, damageBonus: 0 },
    currentBonusRollFormulas: [],
  };

  for (const [name, value] of Object.entries(refs)) {
    ports[name] ??= { value };
  }

  ports.props.open ??= true;
  ports.isUnmounted ??= false;
  ports.cancelNotified ??= false;
  ports.rollActionId ??= 'roll-action';
  ports.rollWindowDice ??= rollWindowDice;
  ports.targetStore ??= { targetActorId: null, targetName: null };
  ports.resolvePublicTargetName ??= (_entityId, name) => name;
  ports.resolveAttackerIgnoredResistances ??= () => [];

  ports.applyResolvedRollMode ??= () => {};

  for (const [name, value] of Object.entries(engine)) {
    ports[name] ??= value;
  }

  for (const name of ROLL_HANDLERS) {
    ports[name] = Object.hasOwn(ports, name)
      ? ports[name]
      : await loadHandler(DICE_ROLL_MODAL_PATH, name, ports);
  }

  return loadHandler(DICE_ROLL_MODAL_PATH, 'performRoll', ports);
}
