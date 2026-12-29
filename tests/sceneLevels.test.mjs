import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import {
  CELL_SIZE,
  createCreature,
  createEffect,
  createToken,
  engine,
} from './scenarios/_fixtures.mjs';

/** Сетка D&D: клетка 100 пикселей, 5 футов */
const GRID = {
  type: 'custom',
  cellSize: CELL_SIZE,
  scale: 5,
  units: 'ft',
  color: '',
  visible: true,
};

/** Та же сетка в метрах: клетка 1,5 м, как у сцены «в метрах» */
const METER_GRID = { ...GRID, scale: 1.5, units: 'm' };

/** Пол второго этажа на 10 футах: потолок первого — 10 футов */
const UPPER_FLOOR = {
  id: 'upper',
  name: '2 этаж',
  bottom: 10,
  wallHeight: 10,
};

/** Нижний этаж с высотой стен под второй */
const BASE_FLOOR = {
  id: 'base',
  name: 'Основной',
  bottom: 0,
  wallHeight: 10,
};

/**
 * Квадратный многоугольник по клеткам.
 *
 * @param {number} fromColumn - левая клетка
 * @param {number} fromRow - верхняя клетка
 * @param {number} toColumn - правая клетка (не включая)
 * @param {number} toRow - нижняя клетка (не включая)
 * @returns {object[]} вершины, пиксели
 */
function cellsPolygon(fromColumn, fromRow, toColumn, toRow) {
  return [
    { x: fromColumn * CELL_SIZE, y: fromRow * CELL_SIZE },
    { x: toColumn * CELL_SIZE, y: fromRow * CELL_SIZE },
    { x: toColumn * CELL_SIZE, y: toRow * CELL_SIZE },
    { x: fromColumn * CELL_SIZE, y: toRow * CELL_SIZE },
  ];
}

/**
 * Модель вертикали сцены.
 *
 * @param {object} options - этажи и области
 * @returns {object} модель
 */
function modelOf(options = {}) {
  return engine.buildLevelModel({ gridSettings: GRID, ...options });
}

/** Двухэтажная сцена: второй этаж — пол по всей сцене */
const twoFloors = { floors: [BASE_FLOOR, UPPER_FLOOR] };

/** Проём в полу второго этажа над клетками (3..5, 0..2) */
const hatch = {
  id: 'hatch',
  kind: 'opening',
  name: 'Люк',
  points: cellsPolygon(3, 0, 5, 2),
  floorId: 'upper',
  passes: { movement: true, sight: true, light: true, sound: true },
};

describe('3D-расстояние и досягаемость', () => {
  it('летун в 10 футах над средним существом — в 10 футах', () => {
    const measured = engine.measureLevelDistance(
      modelOf(),
      { token: createToken('fighter', 0, 0) },
      { token: createToken('flyer', 0, 0, { aboveFloor: 10 }) },
    );

    assert.equal(measured.distance, 10);
    assert.equal(measured.horizontalDistance, 0);
    assert.equal(measured.blocked, false);
  });

  it('летун, касающийся макушки, — в досягаемости 5 футов', () => {
    const measured = engine.measureLevelDistance(
      modelOf(),
      { token: createToken('fighter', 0, 0) },
      { token: createToken('flyer', 1, 0, { aboveFloor: 5 }) },
    );

    assert.equal(measured.distance, 5);
  });

  it('на полу соседние фишки — 5 футов, как плоская мера', () => {
    const measured = engine.measureLevelDistance(
      modelOf(twoFloors),
      { token: createToken('fighter', 0, 0) },
      { token: createToken('goblin', 1, 1) },
    );

    assert.equal(measured.distance, 5);
  });

  it('удар сквозь пол не достаёт: этаж выше без проёма', () => {
    const model = modelOf({
      floors: [
        { ...BASE_FLOOR, wallHeight: 5 },
        { ...UPPER_FLOOR, bottom: 5 },
      ],
    });

    const reach = engine.getLevelReachDistance(
      model,
      { token: createToken('goblin', 0, 0) },
      { token: createToken('ogre', 0, 0, { floorId: 'upper' }) },
    );

    assert.equal(reach, Number.POSITIVE_INFINITY);
  });

  it('сквозь открытый люк — достаёт на 3D-расстояние', () => {
    const measured = engine.measureLevelDistance(
      modelOf({ ...twoFloors, structures: [hatch] }),
      { token: createToken('goblin', 3, 0) },
      { token: createToken('archer', 4, 0, { floorId: 'upper' }) },
    );

    assert.equal(measured.blocked, false);
    assert.equal(measured.distance, 10);
  });

  it('закрытый люк — снова перекрытие', () => {
    const closed = {
      ...hatch,
      kind: 'hatch',
      state: 'closed',
      access: 'none',
    };

    const measured = engine.measureLevelDistance(
      modelOf({ ...twoFloors, structures: [closed] }),
      { token: createToken('goblin', 3, 0) },
      { token: createToken('archer', 3, 0, { floorId: 'upper' }) },
    );

    assert.equal(measured.blocked, true);
  });

  it('лучник с края балкона достаёт до двора, из глубины — нет', () => {
    // Пол второго этажа — только балкон над клетками 4..8
    const balcony = {
      ...twoFloors,
      structures: [
        {
          id: 'balcony-contour',
          kind: 'floor-contour',
          floorId: 'upper',
          points: cellsPolygon(4, 0, 8, 4),
        },
      ],
    };

    const model = modelOf(balcony);
    const goblin = { token: createToken('goblin', 2, 1) };

    const edge = engine.measureLevelDistance(model, goblin, {
      token: createToken('archer', 4, 1, { floorId: 'upper' }),
    });

    const deep = engine.measureLevelDistance(model, goblin, {
      token: createToken('archer', 6, 1, { floorId: 'upper' }),
    });

    assert.equal(edge.blocked, false);
    assert.equal(deep.blocked, true);
  });

  it('лучник в шаге от края балкона достаёт до дальнего двора', () => {
    // Балкон над клетками 4..8 на 10 футах; лучник в клетке 5 — в 5 футах
    // от края. Линия «ступни — макушка» ныряла в пол, с высоты глаз двор виден
    const model = modelOf({
      ...twoFloors,
      structures: [
        {
          id: 'balcony-contour',
          kind: 'floor-contour',
          floorId: 'upper',
          points: cellsPolygon(4, 0, 8, 4),
        },
      ],
    });

    const measured = engine.measureLevelDistance(
      model,
      { token: createToken('goblin', -9, 1) },
      { token: createToken('archer', 5, 1, { floorId: 'upper' }) },
    );

    assert.equal(measured.blocked, false);
  });
});

describe('стены на пути удара и заклинания по цели', () => {
  /**
   * Сцена с одной стеной поперёк по x = 300.
   *
   * @param {object} wall - поля стены сверх положения
   * @returns {object} сцена для 3D-луча
   */
  function sceneWithWall(wall = {}) {
    return {
      gridSettings: GRID,
      floors: [BASE_FLOOR],
      drawings: [
        {
          id: 'wall',
          type: 'wall',
          points: [300, -400, 300, 800],
          vision: 'normal',
          light: 'normal',
          ...wall,
        },
      ],
    };
  }

  /**
   * Мера между лучником в клетке 0 и гоблином в клетке 5 одного ряда.
   *
   * @param {object} scene - сцена
   * @param {object} goblinOptions - поля фишки гоблина
   * @returns {object} мера
   */
  function measureAcross(scene, goblinOptions = {}) {
    const preparedSight = engine.buildLevelSight(scene);

    return engine.measureLevelDistance(
      preparedSight.model,
      { token: createToken('archer', 0, 0) },
      { token: createToken('goblin', 5, 0, goblinOptions) },
      preparedSight,
    );
  }

  it('сплошная стена закрывает цель на своём этаже', () => {
    assert.equal(measureAcross(sceneWithWall()).blocked, true);
  });

  it('без сцены для луча стены не проверяются', () => {
    const measured = engine.measureLevelDistance(
      engine.buildLevelModel(sceneWithWall()),
      { token: createToken('archer', 0, 0) },
      { token: createToken('goblin', 5, 0) },
    );

    assert.equal(measured.blocked, false);
  });

  it('низкая стена ниже глаз не закрывает', () => {
    assert.equal(measureAcross(sceneWithWall({ height: 3 })).blocked, false);
  });

  it('летун над стеной своей высоты — достаётся', () => {
    const scene = sceneWithWall({ height: 10 });

    assert.equal(measureAcross(scene).blocked, true);
    assert.equal(measureAcross(scene, { aboveFloor: 15 }).blocked, false);
  });
});

describe('рост существа', () => {
  it('рост по размеру и лёжа ниже', () => {
    const ogre = createCreature({ system: { ...createCreature().system } });

    ogre.system.size = 'large';
    assert.equal(engine.resolveDndEntityHeight(ogre), 10);

    const prone = {
      ...ogre,
      activeEffects: [createEffect('prone', { conditionKey: 'prone' })],
    };

    assert.equal(engine.resolveDndEntityHeight(prone), 5);
  });

  it('хук отдаёт рост в футах с единицей — ядро переведёт его в единицу сцены', () => {
    const system = new engine.Dnd5eVttSystem();
    const ogre = createCreature({ system: { ...createCreature().system } });

    ogre.system.size = 'large';

    assert.deepEqual(system.resolveEntityHeight(ogre), {
      value: 10,
      units: engine.RULES_DISTANCE_UNIT,
    });

    assert.equal(
      system.resolveEntityHeight({ id: 'x', system: {} }),
      undefined,
    );
  });

  it('своя мера системы берёт рост в единицах сцены', () => {
    const ogre = createCreature({ system: { ...createCreature().system } });

    ogre.system.size = 'large';

    assert.equal(engine.resolveDndEntitySceneHeight(ogre, GRID), 10);
    // Клетка 1,5 м — клетка правил: 10 фт — две клетки, 3 м
    assert.equal(engine.resolveDndEntitySceneHeight(ogre, METER_GRID), 3);

    assert.equal(
      engine.resolveDndEntitySceneHeight(ogre, { ...METER_GRID, scale: 2 }),
      3.048,
    );

    // Сетка без единицы — футы, как у старых сцен ядра
    assert.equal(engine.resolveDndEntitySceneHeight(ogre, {}), 10);
  });
});

describe('«Тактика стаи» и этажи', () => {
  /**
   * Существо с отношением в настройках фишки.
   *
   * @param {string} id - сущность
   * @param {string} disposition - отношение
   * @returns {object} существо
   */
  function creatureOf(id, disposition) {
    const creature = createCreature({ id });

    return { ...creature, token: { ...creature.token, disposition } };
  }

  const wolf = creatureOf('wolf', 'hostile');
  const goblin = creatureOf('goblin', 'friendly');
  const packmate = creatureOf('packmate', 'hostile');

  const byId = new Map(
    [wolf, goblin, packmate].map((entry) => [entry.id, entry]),
  );

  /**
   * Союзники волка рядом с гоблином.
   *
   * @param {object} packmateOverrides - где стоит второй волк
   * @param {object[]} floors - этажи сцены
   * @param {object} gridSettings - сетка сцены; нет — футы
   * @returns {object[]} союзники рядом
   */
  function alliesNearGoblin(packmateOverrides, floors, gridSettings = GRID) {
    const tokens = [
      createToken('wolf', 0, 0),
      createToken('goblin', 1, 0),
      createToken('packmate', 2, 0, packmateOverrides),
    ];

    return engine.listAdjacentAllies({
      tokens,
      gridSettings,
      floors,
      attackerId: 'wolf',
      targetToken: tokens[1],
      getEntity: (entityId) => byId.get(entityId),
    });
  }

  it('союзник рядом на том же этаже — в счёт', () => {
    assert.equal(alliesNearGoblin({}, twoFloors.floors).length, 1);
  });

  it('союзник этажом выше за перекрытием — не в счёт', () => {
    const floors = [
      { ...BASE_FLOOR, wallHeight: 5 },
      { ...UPPER_FLOOR, bottom: 5 },
    ];

    assert.equal(alliesNearGoblin({ floorId: 'upper' }, floors).length, 0);
  });

  it('союзник-летун высоко над целью — не рядом', () => {
    assert.equal(alliesNearGoblin({ aboveFloor: 15 }, undefined).length, 0);
  });

  it('сцена в метрах: летун в 4,5 м над целью ростом 1,52 м — не рядом', () => {
    // Рост в футах на сцене в метрах вышел бы 5 м, и летун «стоял» бы рядом
    assert.equal(
      alliesNearGoblin({ aboveFloor: 4.5 }, undefined, METER_GRID).length,
      0,
    );

    assert.equal(alliesNearGoblin({}, undefined, METER_GRID).length, 1);
  });
});

describe('ауры по вертикали', () => {
  const source = createToken('paladin', 0, 0);

  it('летун над аурой в 10 футов: зазор 15 — мимо, 5 — в ауре', () => {
    const high = createToken('flyer', 0, 0, { aboveFloor: 20 });
    const low = createToken('flyer', 0, 0, { aboveFloor: 10 });
    const levels = engine.buildGridAuraLevels(GRID);

    assert.equal(
      engine.isAuraReachingTarget(
        source,
        high,
        10,
        GRID,
        engine.resolveAuraVertical(levels, source, high),
      ),
      false,
    );

    assert.equal(
      engine.isAuraReachingTarget(
        source,
        low,
        10,
        GRID,
        engine.resolveAuraVertical(levels, source, low),
      ),
      true,
    );
  });

  it('без высоты — тот же ответ, что по плану', () => {
    const target = createToken('goblin', 2, 0);
    const levels = engine.buildGridAuraLevels(GRID);

    assert.equal(
      engine.isAuraReachingTarget(
        source,
        target,
        10,
        GRID,
        engine.resolveAuraVertical(levels, source, target),
      ),
      engine.isAuraReachingTarget(source, target, 10, GRID),
    );
  });

  it('сквозь перекрытие аура не проходит', () => {
    const levels = { model: modelOf(twoFloors) };
    const above = createToken('ally', 0, 0, { floorId: 'upper' });

    assert.equal(
      engine.isAuraReachingTarget(
        source,
        above,
        30,
        GRID,
        engine.resolveAuraVertical(levels, source, above),
      ),
      false,
    );
  });

  it('хук ядра auraReachesVertically: зазор против радиуса', () => {
    const system = new engine.Dnd5eVttSystem();
    const subject = (bottom, top) => ({ verticalRange: { bottom, top } });

    assert.equal(
      system.auraReachesVertically(
        { radius: 10 },
        subject(0, 5),
        subject(15, 20),
      ),
      true,
    );

    assert.equal(
      system.auraReachesVertically(
        { radius: 10 },
        subject(0, 5),
        subject(20, 25),
      ),
      false,
    );
  });
});

describe('шаблоны в объёме', () => {
  /** Огненный шар: сфера радиусом 20 футов с центром во дворе */
  const fireball = {
    id: 'fireball',
    type: 'circle',
    originX: 250,
    originY: 200,
    targetX: 650,
    targetY: 200,
  };

  /** Сцена с балконом над клетками 4..8 на 10 футах */
  const balconyScene = {
    ...twoFloors,
    structures: [
      {
        id: 'balcony-contour',
        kind: 'floor-contour',
        floorId: 'upper',
        points: cellsPolygon(4, 0, 8, 4),
      },
    ],
  };

  it('сфера огненного шара задевает стоящего на балконе', () => {
    const onBalcony = createToken('archer', 4, 1, { floorId: 'upper' });

    const found = engine.findTokensInTemplate(
      fireball,
      [onBalcony],
      CELL_SIZE,
      {
        model: modelOf(balconyScene),
      },
    );

    assert.deepEqual(
      found.map((token) => token.id),
      ['token_archer'],
    );
  });

  it('сфера с балкона задевает двор за краем балкона', () => {
    const below = createToken('goblin', 2, 1);

    const found = engine.findTokensInTemplate(
      { ...fireball, floorId: 'upper' },
      [below],
      CELL_SIZE,
      { model: modelOf(balconyScene) },
    );

    assert.deepEqual(
      found.map((token) => token.id),
      ['token_goblin'],
    );
  });

  it('сплошная стена на одном этаже блокирует сферу', () => {
    const behindWall = createToken('goblin', 4, 1);

    const sceneWithWall = {
      ...twoFloors,
      gridSettings: GRID,
      drawings: [
        {
          id: 'solid-wall',
          type: 'wall',
          points: [300, 0, 300, 400],
          vision: 'normal',
          light: 'normal',
        },
      ],
    };

    const candidates = engine.listAreaCandidates(
      fireball,
      [behindWall],
      CELL_SIZE,
      [createCreature({ id: 'goblin' })],
      sceneWithWall,
    );

    assert.deepEqual(candidates, []);
  });

  it('сфера не жжёт сквозь пол комнату над точкой начала', () => {
    const above = createToken('archer', 2, 2, { floorId: 'upper' });

    const found = engine.findTokensInTemplate(fireball, [above], CELL_SIZE, {
      model: modelOf(twoFloors),
    });

    assert.equal(found.length, 0);
  });

  it('сфера: летун на 25 футах над центром — вне шара', () => {
    const flyer = createToken('flyer', 2, 2, { aboveFloor: 25 });
    const levels = { model: modelOf() };

    assert.equal(
      engine.findTokensInTemplate(fireball, [flyer], CELL_SIZE, levels).length,
      0,
    );

    assert.equal(
      engine.findTokensInTemplate(fireball, [flyer], CELL_SIZE).length,
      1,
    );
  });

  it('цилиндр и круг с высотой — своей высоты, круг без неё — сфера', () => {
    const origin = { x: 250, y: 200, z: 0 };
    const cylinder = { ...fireball, type: 'cylinder', height: 40 };
    const highPoint = { x: 300, y: 200, z: 30 };

    assert.equal(
      engine.isPointInTemplateVolume(highPoint, origin, cylinder, CELL_SIZE, 5),
      true,
    );

    assert.equal(
      engine.isPointInTemplateVolume(highPoint, origin, fireball, CELL_SIZE, 5),
      false,
    );

    assert.equal(
      engine.isPointInTemplateVolume(
        { ...highPoint, z: 45 },
        origin,
        cylinder,
        CELL_SIZE,
        5,
      ),
      false,
    );

    // Цилиндры сайт отдаёт кругом: высота в записи делает круг цилиндром
    const roundWithHeight = engine.withTemplateAreaHeight(
      fireball,
      { shape: 'circle', size: 20, height: 40, unit: 'ft' },
      GRID,
    );

    assert.equal(roundWithHeight.height, 40);

    assert.equal(
      engine.isPointInTemplateVolume(
        highPoint,
        origin,
        roundWithHeight,
        CELL_SIZE,
        5,
      ),
      true,
    );
  });

  it('стена и куб с записанной высотой — ровно на неё, «по земле» задевает стоящих', () => {
    const wall = {
      ...fireball,
      type: 'ray',
      originX: 0,
      originY: 200,
      targetX: 1200,
      targetY: 200,
      width: CELL_SIZE,
    };

    /**
     * @param {object} template - шаблон
     * @param {object} area - область записи
     * @param {number} aboveFloor - высота существа над полом
     * @returns {boolean} задето ли существо
     */
    const hits = (template, area, aboveFloor) =>
      engine.findTokensInTemplate(
        engine.withTemplateAreaHeight(template, area, GRID),
        [createToken('target', 2, 2, { aboveFloor })],
        CELL_SIZE,
        { model: modelOf() },
      ).length === 1;

    const wallArea = { shape: 'ray', size: 60, width: 5, unit: 'ft' };

    assert.equal(hits(wall, { ...wallArea, height: 20 }, 15), true);
    assert.equal(hits(wall, { ...wallArea, height: 20 }, 25), false);
    assert.equal(hits(wall, wallArea, 15), false);

    const square = {
      ...fireball,
      type: 'rect',
      originX: 0,
      originY: 0,
      targetX: 400,
      targetY: 400,
    };

    const groundArea = { shape: 'rect', size: 20, height: 0, unit: 'ft' };

    assert.equal(hits(square, groundArea, 0), true);
    assert.equal(hits(square, groundArea, 5), false);
    assert.equal(hits(square, { ...groundArea, height: undefined }, 5), true);
  });

  it('куб вверх на сторону, линия — на полширины', () => {
    const origin = { x: 0, y: 0, z: 0 };

    const cube = {
      ...fireball,
      type: 'rect',
      originX: 0,
      originY: 0,
      targetX: 300,
      targetY: 300,
    };

    const line = {
      ...fireball,
      type: 'ray',
      originX: 0,
      originY: 50,
      targetX: 600,
      targetY: 50,
      width: 100,
    };

    assert.equal(
      engine.isPointInTemplateVolume(
        { x: 150, y: 150, z: 14 },
        origin,
        cube,
        CELL_SIZE,
        5,
      ),
      true,
    );

    assert.equal(
      engine.isPointInTemplateVolume(
        { x: 150, y: 150, z: 16 },
        origin,
        cube,
        CELL_SIZE,
        5,
      ),
      false,
    );

    assert.equal(
      engine.isPointInTemplateVolume(
        { x: 300, y: 50, z: 2 },
        { x: 0, y: 50, z: 0 },
        line,
        CELL_SIZE,
        5,
      ),
      true,
    );

    assert.equal(
      engine.isPointInTemplateVolume(
        { x: 300, y: 50, z: 5 },
        { x: 0, y: 50, z: 0 },
        line,
        CELL_SIZE,
        5,
      ),
      false,
    );
  });

  it('конус объёмный: вверх раскрывается так же, как вбок', () => {
    const cone = {
      ...fireball,
      type: 'cone',
      originX: 0,
      originY: 0,
      targetX: 600,
      targetY: 0,
    };

    const origin = { x: 0, y: 0, z: 0 };

    // На 20 футах по оси ширина 20: полширины 10 вверх — в конусе, 12 — нет
    assert.equal(
      engine.isPointInTemplateVolume(
        { x: 400, y: 0, z: 9 },
        origin,
        cone,
        CELL_SIZE,
        5,
      ),
      true,
    );

    assert.equal(
      engine.isPointInTemplateVolume(
        { x: 400, y: 0, z: 12 },
        origin,
        cone,
        CELL_SIZE,
        5,
      ),
      false,
    );
  });

  it('хук isPointInTemplate3d на высоте начала совпадает с плоским', () => {
    const system = new engine.Dnd5eVttSystem();
    const origin = { x: 250, y: 200, z: 0 };

    for (const point of [
      { x: 250, y: 260, z: 0 },
      { x: 700, y: 200, z: 0 },
    ]) {
      assert.equal(
        system.isPointInTemplate3d(point, CELL_SIZE, fireball, origin),
        system.isPointInTemplate(point.x, point.y, CELL_SIZE, fireball),
      );
    }
  });
});
