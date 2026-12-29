import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import {
  authoredScenario,
  CELL_SIZE,
  createCreature,
  createEffect,
  createToken,
  createZone,
  engine,
  GRID,
  withHp,
} from './scenarios/_fixtures.mjs';

/**
 * Путь внутри зоны («Шипастая поросль»): эффект зоны считает пройденное в ней,
 * а не всё перемещение, и слышит того, кто пробежал её насквозь.
 */

const WALKER_ID = 'walker';
const HIT_POINTS = 100;
const HALF_CELL = CELL_SIZE / 2;

/** Как сводка эффекта называет урон за путь */
const PATH_SUMMARY = /за каждые 5 фт пути/;

/** Шаг между рядами гексов с вершиной вверху, px */
const HEX_ROW_STEP = (CELL_SIZE * Math.sqrt(3)) / 2;

/** Зона на всю сцену */
const WHOLE_SCENE = [
  { x: 0, y: 0 },
  { x: 20 * CELL_SIZE, y: 0 },
  { x: 20 * CELL_SIZE, y: 20 * CELL_SIZE },
  { x: 0, y: 20 * CELL_SIZE },
];

/** Зона занимает колонки 4–7 ряда 0: четыре клетки, 20 футов */
const FIRST_ZONE_COLUMN = 4;
const LAST_ZONE_COLUMN = 7;

/**
 * Прямоугольная зона по клеткам.
 *
 * @param {object[]} effects - эффекты зоны
 * @param {object} overrides - высота, выключатель, другие вершины
 * @returns {object} зона
 */
function createSpikes(effects, overrides = {}) {
  const left = FIRST_ZONE_COLUMN * CELL_SIZE;
  const right = (LAST_ZONE_COLUMN + 1) * CELL_SIZE;

  return createZone('ca_spikes', effects, {
    points: [
      { x: left, y: 0 },
      { x: right, y: 0 },
      { x: right, y: 3 * CELL_SIZE },
      { x: left, y: 3 * CELL_SIZE },
    ],
    ...overrides,
  });
}

/**
 * Эффект зоны: по одному урону за каждые пять футов пути.
 *
 * @param {object} trigger - что отличается у срабатывания
 * @returns {object} эффект
 */
function spikesEffect(trigger = {}) {
  return createEffect('Шипы', {
    effectTarget: 'zone',
    areaTrigger: 'stay',
    triggers: [
      {
        id: 'trigger_spikes_path',
        event: 'moved',
        everyFeet: 5,
        actions: [{ type: 'damage', parts: [{ formula: '1@dmg.piercing' }] }],
        ...trigger,
      },
    ],
  });
}

/**
 * Клетка по колонке и ряду — центром, как её присылает ядро.
 *
 * @param {number} column - колонка
 * @param {number} row - ряд
 * @returns {{ x: number, y: number }} центр клетки
 */
function cellCenter(column, row = 0) {
  return {
    x: column * CELL_SIZE + HALF_CELL,
    y: row * CELL_SIZE + HALF_CELL,
  };
}

/**
 * Проводит существо по клеткам и возвращает полученный урон.
 *
 * @param {object} options - перемещение и сцена
 * @param {[number, number][]} options.cells - клетки пути, начальная — первой
 * @param {number} options.distance - длина пути от ядра, фт
 * @param {boolean} options.jump - одним шагом в последнюю клетку
 * @param {object[]} options.areas - зоны сцены
 * @param {object} options.surroundings - что отличается у сцены
 * @param {object} options.movement - что отличается у перемещения
 * @param {object} options.context - остальные возможности ядра
 * @param {object[]} options.activeEffects - эффекты на существе
 * @param {object} options.walker - кто идёт; нет — новое существо
 * @returns {number} урон за это перемещение
 */
function walk({
  cells,
  distance = (cells.length - 1) * 5,
  jump = false,
  areas = [createSpikes([spikesEffect()])],
  surroundings = {},
  movement = {},
  context = {},
  activeEffects = [],
  walker = withHp(createCreature, HIT_POINTS, { activeEffects }),
}) {
  const system = new engine.Dnd5eVttSystem();
  const hitPointsBefore = engine.resolveEntityCurrentHp(walker);
  const [start] = cells;
  const finish = cells.at(-1);
  const to = createToken(WALKER_ID, ...finish);

  const steps = (jump ? [finish] : cells.slice(1)).map((cell) =>
    cellCenter(...cell),
  );

  system.applyMovementEffects(
    walker,
    {
      from: createToken(WALKER_ID, ...start),
      to,
      distance,
      steps,
      forced: false,
      stopped: false,
      gridSettings: GRID,
      ...movement,
    },
    {
      getSceneSurroundings: () => ({
        token: to,
        gridSettings: GRID,
        neighbors: [],
        areas,
        ...surroundings,
      }),
      ...context,
    },
  );

  return hitPointsBefore - engine.resolveEntityCurrentHp(walker);
}

/**
 * Клетки одного ряда подряд.
 *
 * @param {number} from - первая колонка
 * @param {number} to - последняя колонка
 * @returns {[number, number][]} клетки
 */
function rowOfCells(from, to) {
  return Array.from({ length: to - from + 1 }, (_cell, index) => [
    from + index,
    0,
  ]);
}

describe('путь внутри зоны', () => {
  it('вошёл последним шагом — считается одна клетка, а не вся пробежка', () => {
    assert.equal(walk({ cells: rowOfCells(0, FIRST_ZONE_COLUMN) }), 1);
  });

  it('пробежал насквозь — считаются все клетки зоны', () => {
    assert.equal(walk({ cells: rowOfCells(0, 10) }), 4);
  });

  it('прошёл внутри — каждая клетка; вышел — шаг наружу не в счёт', () => {
    assert.equal(walk({ cells: rowOfCells(4, 7) }), 3);
    assert.equal(walk({ cells: rowOfCells(7, 8) }), 0);
  });

  it('прошёл мимо — урона нет', () => {
    assert.equal(
      walk({
        cells: [
          [0, 5],
          [1, 5],
          [2, 5],
        ],
      }),
      0,
    );
  });

  it('толчок одним шагом: клетки внутри зоны считаются по прямой', () => {
    const pushed = { forced: true };

    assert.equal(
      walk({
        cells: [
          [5, 0],
          [7, 0],
        ],
        distance: 10,
        jump: true,
        movement: pushed,
      }),
      2,
      'на 10 футов по шипам',
    );

    assert.equal(
      walk({
        cells: [
          [2, 0],
          [5, 0],
        ],
        distance: 15,
        jump: true,
        movement: pushed,
      }),
      2,
      'из трёх клеток две в шипах',
    );
  });

  it('крупное существо: шаг маршрута — клетка, где бы ни стоял центр', () => {
    // Ядро ведёт маршрут по середине нарисованной фишки 2×2, а начало пути
    // меряет по полю `scale` самой фишки — они расходятся на полклетки
    const steps = [7, 6, 5].map((column) => ({
      x: column * CELL_SIZE,
      y: HALF_CELL,
    }));

    assert.equal(
      walk({ cells: rowOfCells(4, 7).reverse(), movement: { steps } }),
      3,
      'три шага маршрута — три клетки',
    );
  });

  it('гексы: каждый шаг в соседнюю клетку — пять футов', () => {
    const hexGrid = { ...GRID, shape: 'hexPointy' };

    // Соседние гексы по диагонали: по горизонтали полшага, по вертикали — ряд
    const steps = [1, 2, 3].map((step) => ({
      x: 5 * CELL_SIZE + HALF_CELL + step * HALF_CELL,
      y: HALF_CELL + step * HEX_ROW_STEP,
    }));

    assert.equal(
      walk({
        cells: rowOfCells(5, 8),
        movement: { steps, gridSettings: hexGrid },
        surroundings: { gridSettings: hexGrid },
        areas: [createSpikes([spikesEffect()], { points: WHOLE_SCENE })],
      }),
      3,
    );
  });

  it('без сетки длинный отрезок маршрута считается по частям', () => {
    const gridless = { ...GRID, shape: 'none' };

    const steps = [cellCenter(3), cellCenter(9)];

    assert.equal(
      walk({
        cells: rowOfCells(0, 9),
        movement: { steps, gridSettings: gridless },
        surroundings: { gridSettings: gridless },
      }),
      4,
      'отрезок через всю зону кончается за ней',
    );
  });

  it('диагонали 5-10-5: длина внутри — тем же правилом, что весь путь', () => {
    const diagonal = [
      [2, 0],
      [3, 0],
      [4, 1],
      [5, 2],
    ];

    assert.equal(walk({ cells: diagonal, distance: 15 }), 2, 'клетка — 5 фт');

    assert.equal(
      walk({ cells: diagonal, distance: 20 }),
      3,
      'вторая диагональ стоит 10 фт',
    );
  });

  it('летящий над зоной с высотой её не касается', () => {
    const areas = [
      createSpikes([spikesEffect()], { vertical: { bottom: 0, top: 0 } }),
    ];

    const cells = rowOfCells(4, 7);

    assert.equal(
      walk({
        cells,
        areas,
        surroundings: { verticalRange: { bottom: 0, top: 5 } },
      }),
      3,
      'по земле',
    );

    assert.equal(
      walk({
        cells,
        areas,
        surroundings: { verticalRange: { bottom: 30, top: 35 } },
      }),
      0,
      'в 30 футах над землёй',
    );
  });

  it('копия эффекта на существе урон не удваивает и чужой путь не считает', () => {
    const copy = {
      ...spikesEffect(),
      id: 'effect_copy',
      origin: 'area',
      originId: 'ca_spikes',
      effectTarget: undefined,
    };

    assert.equal(
      walk({ cells: rowOfCells(4, 7), activeEffects: [copy] }),
      3,
      'только сама зона',
    );

    assert.equal(
      walk({ cells: rowOfCells(0, 3), activeEffects: [copy] }),
      0,
      'снаружи копия молчит',
    );
  });

  it('выключенная зона и зона «при входе» путь не слышат', () => {
    const cells = rowOfCells(4, 7);

    assert.equal(
      walk({
        cells,
        areas: [createSpikes([spikesEffect()], { effectsEnabled: false })],
      }),
      0,
    );

    assert.equal(
      walk({
        cells,
        areas: [createSpikes([{ ...spikesEffect(), areaTrigger: 'enter' }])],
      }),
      0,
    );
  });

  it('сцена вокруг сущности — другая: её зоны к пути не относятся', () => {
    const cells = rowOfCells(4, 7);
    const otherToken = createToken('copy', 0, 0);

    assert.equal(
      walk({
        cells,
        surroundings: { token: otherToken, gridSettings: { ...GRID } },
      }),
      0,
      'фишка на другой сцене',
    );

    assert.equal(
      walk({ cells, surroundings: { token: otherToken } }),
      3,
      'другая копия существа на той же сцене',
    );
  });

  it('без сцены от ядра зона молчит', () => {
    assert.equal(
      walk({
        cells: rowOfCells(4, 7),
        context: { getSceneSurroundings: () => null },
      }),
      0,
    );
  });

  it('без шага — раз за перемещение, где в зоне пройдена хоть клетка', () => {
    const areas = [createSpikes([spikesEffect({ everyFeet: undefined })])];

    assert.equal(walk({ cells: rowOfCells(0, 10), areas }), 1);
    assert.equal(walk({ cells: rowOfCells(0, 3), areas }), 0);
  });

  it('лимит «раз в ход» у пути и входа — общий на зону', () => {
    const limit = { max: 1, per: 'turn', key: 'spikes' };
    const effect = spikesEffect({ limit });

    const zone = createSpikes([
      {
        ...effect,
        triggers: [
          ...effect.triggers,
          { ...effect.triggers[0], id: 'trigger_spikes_enter', event: 'enter' },
        ],
      },
    ]);

    const inCombat = {
      isInCombat: () => true,
      getActiveTurnActorId: () => WALKER_ID,
    };

    const path = { cells: rowOfCells(4, 7), areas: [zone], context: inCombat };

    assert.equal(walk(path), 1, 'три клетки, а урон один');

    const entrant = withHp(createCreature, HIT_POINTS);

    engine.syncActorAreaEffects(
      entrant,
      new Set(),
      new Set([zone.id]),
      [zone],
      {
        isInCombat: inCombat.isInCombat,
      },
    );

    assert.equal(engine.resolveEntityCurrentHp(entrant), HIT_POINTS - 1);
    assert.equal(walk({ ...path, walker: entrant }), 0, 'вход уже ударил');
  });

  it('окно эффекта предлагает путь зоне «пока внутри», но не ауре', () => {
    assert.match(authoredScenario(spikesEffect(), 'spell'), PATH_SUMMARY);
    assert.match(authoredScenario(spikesEffect(), 'zone'), PATH_SUMMARY);

    const aura = engine.resolveEffectFormLayout('spell', {
      ...spikesEffect(),
      effectTarget: 'self',
      aura: { radius: 10, target: 'enemies' },
    });

    assert.equal(aura.triggerEvents.includes('moved'), false);
  });
});
