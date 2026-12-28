import assert from 'node:assert/strict';

import { describe, it, vi } from 'vitest';

import { loadClientModules } from './helpers/clientModules.mjs';
import { createActor, createEffect, GRID } from './scenarios/_fixtures.mjs';

/**
 * Клиентская часть переноса зоны («Лунный луч»): кнопка просит точку на карте
 * и лишь после неё тратит ход и шлёт событие серверу. Модули — настоящие,
 * подменено только приложение.
 */

const CARRIER_ID = 'actor_druid';
const CAST_ID = 'cast_moonbeam';
const CELL_SIZE = 100;

/** Пауза, после которой второй щелчок — уже новое нажатие, мс */
const PRESS_PAUSE = 600;

/** Точка в пределах 60 футов от середины зоны */
const NEAR_POINT = { x: 450, y: 50 };

/** Точка в 100 футах от середины зоны */
const FAR_POINT = { x: 2050, y: 50 };

/** Кнопка переноса луча */
const MOVE_TRIGGER = {
  id: 'trigger_move_beam',
  event: 'activate',
  cost: 'action',
  actions: [{ type: 'moveArea', kind: 'point', distance: 60 }],
};

/** Зона каста: квадрат в клетку у края сцены */
const BEAM_AREA = {
  id: 'ca_moonbeam',
  color: '#38bdf8',
  points: [
    { x: 0, y: 0 },
    { x: CELL_SIZE, y: 0 },
    { x: CELL_SIZE, y: CELL_SIZE },
    { x: 0, y: CELL_SIZE },
  ],
  source: { entityId: CARRIER_ID, label: 'Лунный луч', castId: CAST_ID },
};

/**
 * Кнопка на листе и записанное окружение: события, траты хода, уведомления и
 * запросы размещения шаблона, которые тест подтверждает сам.
 *
 * @param {object} options - что отличается
 * @param {object[]} options.areas - зоны открытой сцены
 * @param {object[]} options.triggers - срабатывания кнопки
 * @param {object} options.system - поля листа сверх умолчания
 * @returns {Promise<object>} кнопка и журналы
 */
async function loadButton({
  areas = [BEAM_AREA],
  triggers = [MOVE_TRIGGER],
  system = {},
} = {}) {
  const log = [];
  const toasts = [];
  const placements = [];
  const payRequests = [];
  const templates = new Map();
  const effect = createEffect('Лунный луч', { castId: CAST_ID, triggers });
  const actor = createActor({ id: CARRIER_ID, activeEffects: [effect] });

  actor.system = { ...actor.system, ...system };

  const world = {
    paused: false,
    carrier: actor,
    scene: {
      id: 'scene',
      width: 3000,
      height: 2000,
      gridSettings: GRID,
      tokens: [],
      customAreas: areas,
    },
  };

  const { runEntityEffectAction } = await loadClientModules(
    `export * from './src/client/composables/effectActiveAction.ts';`,
    {
      '/stores/worldStore': {
        useWorldStore: () => ({
          currentScene: world.scene,
          canPerformActions: !world.paused,
        }),
      },
      '/stores/spellTemplateStore': {
        useSpellTemplateStore: () => ({
          requestPlacement: (shape, color, actorId, onPlaced, maxDistance) =>
            placements.push({ shape, color, actorId, onPlaced, maxDistance }),
          getPlacedTemplate: (templateId) => templates.get(templateId),
          removePlacedTemplate: (templateId) => templates.delete(templateId),
          deleteTemplate: (templateId) => log.push(['removed', templateId]),
        }),
      },
      '/stores/chatStore': {
        useChatStore: () => ({
          getSocket: () => ({
            emit: (_channel, event) => log.push(['event', event]),
          }),
        }),
      },
      '/stores/systemToastStore': {
        useSystemToastStore: () => ({ add: (toast) => toasts.push(toast) }),
      },
      './useWorldEntities': {
        useWorldEntities: () => ({
          findCurrentDndEntity: (entityId) =>
            entityId === CARRIER_ID ? world.carrier : undefined,
          getCurrentWorldEntities: () => [],
        }),
      },
      './actionSpend': {
        recordEntityActionSpend: (entityId, cost) =>
          log.push(['spend', entityId, cost]),
      },
      './sheetEditLock': { refuseWhileSheetEditing: () => false },
      './worldDistance': { readWorldDistanceMeasure: () => undefined },
      './effectPayChoice': {
        choosePayOptions: (_plan, _name, proceed) => payRequests.push(proceed),
      },
    },
  );

  const listEvents = () =>
    log.filter(([kind]) => kind === 'event').map(([, event]) => event);

  return {
    log,
    toasts,
    placements,
    payRequests,
    world,
    events: listEvents,
    spends: () => log.filter(([kind]) => kind === 'spend'),
    press: () => runEntityEffectAction(CARRIER_ID, effect.id),
    /**
     * Щелчок по карте: сцена ставит шаблон и зовёт продолжение.
     *
     * @param {{ x: number, y: number }} point - куда щёлкнули
     */
    pick: (point) => {
      templates.set('tmpl', { id: 'tmpl', originX: point.x, originY: point.y });
      placements.at(-1).onPlaced('tmpl');
    },
  };
}

/**
 * Ничего не потрачено и не отправлено.
 *
 * @param {object} button - кнопка с журналами
 */
function assertNothingHappened(button) {
  assert.deepEqual(button.spends(), []);
  assert.deepEqual(button.events(), []);
}

describe('кнопка «При действии» с переносом зоны', () => {
  it('просит точку кругом по габариту зоны, тратит ход и шлёт событие после выбора', async () => {
    const button = await loadButton();

    button.press();

    assert.equal(button.placements.length, 1);

    // Клетка 5 футов: от середины до угла — 3,5 фута, вверх до целого
    assert.deepEqual(button.placements[0].shape, {
      shape: 'circle',
      size: 4,
      unit: 'ft',
      resizable: false,
    });

    assert.equal(button.placements[0].color, 0x38bdf8);

    assert.equal(
      button.placements[0].maxDistance,
      undefined,
      'сцена меряла бы предел от фишки, а не от зоны',
    );

    assertNothingHappened(button);

    button.pick(NEAR_POINT);

    assert.deepEqual(button.log, [
      ['removed', 'tmpl'],
      ['spend', CARRIER_ID, 'action'],
      [
        'event',
        {
          type: 'effectAction',
          entityId: CARRIER_ID,
          effectId: 'Лунный луч',
          areaPoint: NEAR_POINT,
        },
      ],
    ]);

    assert.deepEqual(button.toasts, []);
  });

  it('отмена размещения ничего не стоит, и кнопка работает снова', async () => {
    const button = await loadButton();

    vi.useFakeTimers();

    try {
      // Сцена об отмене не сообщает: продолжение просто не зовётся
      button.press();
      vi.advanceTimersByTime(PRESS_PAUSE);
      button.press();
    } finally {
      vi.useRealTimers();
    }

    assert.equal(button.placements.length, 2);
    assertNothingHappened(button);
  });

  it('точка дальше предела: событие уходит, а человеку сказано', async () => {
    const button = await loadButton();

    button.press();
    button.pick(FAR_POINT);

    assert.deepEqual(button.events()[0].areaPoint, FAR_POINT);
    assert.match(button.toasts[0].description, /Точка дальше 60/u);
  });

  it('предел меряется счётом сетки: 12 клеток наискось — ещё в пределе', async () => {
    const button = await loadButton();

    button.press();
    button.pick({ x: 1250, y: 1250 });

    assert.equal(button.events().length, 1);
    assert.deepEqual(button.toasts, []);
  });

  it('точку за краем сцены прижимает к краю', async () => {
    const button = await loadButton();

    button.press();
    button.pick({ x: -300, y: 5000 });

    // Событие уходит по сети строкой: знака у нуля там нет
    assert.deepEqual(JSON.parse(JSON.stringify(button.events()[0].areaPoint)), {
      x: 0,
      y: 2000,
    });
  });

  it('зоны каста нет — уведомление, без траты и события', async () => {
    const button = await loadButton({ areas: [] });

    button.press();

    assert.equal(button.placements.length, 0);
    assert.match(button.toasts[0].description, /Действие не потрачено/u);
    assertNothingHappened(button);
  });

  it.each([
    [
      'пауза',
      (world) => {
        world.paused = true;
      },
    ],
    [
      'конец каста',
      (world) => {
        world.scene = { ...world.scene, customAreas: [] };
      },
    ],
    [
      'удалённый носитель',
      (world) => {
        world.carrier = undefined;
      },
    ],
    [
      'другая сцена',
      (world) => {
        world.scene = { ...world.scene, id: 'scene_other' };
      },
    ],
  ])('%s за время выбора останавливает действие', async (_name, change) => {
    const button = await loadButton();

    button.press();
    change(button.world);
    button.pick(NEAR_POINT);

    assertNothingHappened(button);
  });

  it('действия на себе идут вместе с переносом — после точки', async () => {
    const button = await loadButton({
      triggers: [
        MOVE_TRIGGER,
        {
          id: 'trigger_self',
          event: 'activate',
          actions: [{ type: 'tempHp', amount: '5' }],
        },
      ],
    });

    button.press();
    assertNothingHappened(button);
    button.pick(NEAR_POINT);

    assert.deepEqual(
      button.events().map((event) => [event.own, event.areaPoint]),
      [
        [true, undefined],
        [undefined, NEAR_POINT],
      ],
    );

    assert.equal(button.spends().length, 1, 'ход потрачен один раз');
  });

  it('цена с выбором спрашивается раньше точки, а уходит после неё', async () => {
    const button = await loadButton({
      triggers: [
        MOVE_TRIGGER,
        {
          id: 'trigger_paid',
          event: 'activate',
          pay: [{ kind: 'hitDice', amount: '1', max: '3' }],
          actions: [{ type: 'tempHp', amount: '5' }],
        },
      ],
      system: { classes: [{ classKey: 'druid', level: 5, hitDie: 8 }] },
    });

    button.press();
    assert.equal(button.payRequests.length, 1);
    assert.equal(button.placements.length, 0);

    button.payRequests[0](new Set(['pick']));
    assertNothingHappened(button);
    button.pick(NEAR_POINT);

    assert.deepEqual(button.events()[0].payPickIds, ['pick']);
    assert.deepEqual(button.events()[1].areaPoint, NEAR_POINT);
  });

  it('у кнопки ещё и шаблон: ход тратится, когда выбраны и точка, и цели', async () => {
    const button = await loadButton({
      triggers: [
        MOVE_TRIGGER,
        {
          id: 'trigger_blast',
          event: 'activate',
          recipient: 'area',
          area: {
            radius: 0,
            target: 'all',
            template: { shape: 'circle', size: 10 },
          },
          actions: [{ type: 'tempHp', amount: '5' }],
        },
      ],
    });

    button.press();
    button.pick(NEAR_POINT);

    assert.equal(button.placements.length, 2, 'второй щелчок — шаблон');
    assertNothingHappened(button);

    button.pick(FAR_POINT);

    assert.equal(button.spends().length, 1);
    assert.deepEqual(button.events()[0].areaPoint, NEAR_POINT);
    assert.deepEqual(button.events()[0].targetIds, []);
  });
});
