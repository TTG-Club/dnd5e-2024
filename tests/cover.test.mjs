import assert from 'node:assert/strict';

import { afterEach, describe, it } from 'vitest';

import {
  CELL_SIZE,
  createCreature,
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

/** Нижний этаж и второй этаж на 10 футах */
const FLOORS = [
  { id: 'base', name: 'Основной', bottom: 0, wallHeight: 10 },
  { id: 'upper', name: '2 этаж', bottom: 10, wallHeight: 10 },
];

/**
 * Отрезок стены по координатам в клетках.
 *
 * @param {number[]} cells - `[x1, y1, x2, y2]` в клетках
 * @param {object} options - поля рисунка сверх положения
 * @returns {object} рисунок
 */
function wall(cells, options = {}) {
  return {
    id: `wall-${cells.join('-')}`,
    type: 'wall',
    points: cells.map((value) => value * CELL_SIZE),
    ...options,
  };
}

/**
 * Степень укрытия цели.
 *
 * @param {object} attacker - фишка атакующего или участник меры
 * @param {object} target - фишка цели или участник меры
 * @param {object} options - стены, этажи, области и существа сцены
 * @returns {string} степень
 */
function coverOf(attacker, target, options = {}) {
  const { creatures = [], ...scene } = options;

  const toSubject = (entry) =>
    entry.token ? entry : { token: entry, height: entry.scale * 5 };

  return engine.resolveCoverDegree(
    {
      sight: engine.buildCoverSight({ gridSettings: GRID, ...scene }),
      creatures: creatures.map(toSubject),
    },
    { kind: 'token', subject: toSubject(attacker) },
    toSubject(target),
  );
}

describe('укрытие от стен на сетке', () => {
  const archer = createToken('archer', 0, 5);
  const goblin = createToken('goblin', 6, 5);

  it('без преград укрытия нет', () => {
    assert.equal(coverOf(archer, goblin), 'none');
  });

  it('стена вдоль линии сетки рядом с рядом не задевает', () => {
    const drawings = [wall([0, 5, 8, 5]), wall([0, 6, 8, 6])];

    assert.equal(coverOf(archer, goblin, { drawings }), 'none');
  });

  it('стена закрыла половину клетки — наполовину', () => {
    const drawings = [wall([5.9, 5.5, 5.9, 9])];

    assert.equal(coverOf(archer, goblin, { drawings }), 'half');
  });

  it('сплошная стена — полное', () => {
    const drawings = [wall([4, 0, 4, 12])];

    assert.equal(coverOf(archer, goblin, { drawings }), 'total');
  });

  it('бойница: линии к углам закрыты, но тело видно — на три четверти', () => {
    const drawings = [wall([5.9, 0, 5.9, 5.45]), wall([5.9, 5.55, 5.9, 12])];

    assert.equal(coverOf(archer, goblin, { drawings }), 'threeQuarters');
  });

  it('открытая дверь не закрывает, закрытая — закрывает', () => {
    const door = [4, 0, 4, 12];

    const open = [wall(door, { type: 'door', doorState: 'open' })];
    const closed = [wall(door, { type: 'door', doorState: 'closed' })];

    assert.equal(coverOf(archer, goblin, { drawings: open }), 'none');
    assert.equal(coverOf(archer, goblin, { drawings: closed }), 'total');
  });

  it('закрытое окно — полное, открытое и бойница без стекла — нет', () => {
    const line = [4, 0, 4, 12];
    const glass = [wall(line, { type: 'window' })];
    const open = [wall(line, { type: 'window', doorState: 'open' })];
    const loophole = [wall(line, { type: 'window', movement: 'none' })];

    assert.equal(coverOf(archer, goblin, { drawings: glass }), 'total');
    assert.equal(coverOf(archer, goblin, { drawings: open }), 'none');
    assert.equal(coverOf(archer, goblin, { drawings: loophole }), 'none');
  });

  it('сцену ядра подготовка луча не правит', () => {
    const glass = Object.freeze(wall([4, 0, 4, 12], { type: 'window' }));
    const drawings = Object.freeze([glass]);

    coverOf(archer, goblin, { drawings });
    assert.equal(glass.vision, undefined);
  });

  it('невидимая стена «только движение» (обрыв) укрытия не даёт', () => {
    const drawings = [
      wall([4, 0, 4, 12], {
        vision: 'none',
        light: 'none',
        movement: 'normal',
      }),
    ];

    assert.equal(coverOf(archer, goblin, { drawings }), 'none');
  });

  it('область «закрывает обзор» прячет, но не прикрывает', () => {
    const customAreas = [
      {
        id: 'fog',
        name: 'Туман',
        shape: 'polygon',
        points: [
          { x: 300, y: 0 },
          { x: 500, y: 0 },
          { x: 500, y: 1200 },
          { x: 300, y: 1200 },
        ],
        blocksVision: true,
        blocksLight: false,
      },
    ];

    assert.equal(coverOf(archer, goblin, { customAreas }), 'none');
  });

  it('крупной цели хватает одной открытой клетки', () => {
    const ogre = createToken('ogre', 6, 5, { scale: 2 });
    const drawings = [wall([5.9, 0, 5.9, 6])];

    assert.equal(coverOf(archer, ogre, { drawings }), 'none');
    assert.notEqual(coverOf(archer, goblin, { drawings }), 'none');
  });
});

describe('укрытие и высота', () => {
  const archer = createToken('archer', 0, 5);
  const behindWall = createToken('goblin', 6, 5);

  /**
   * Стена вплотную перед целью, стоящей в шестой клетке.
   *
   * @param {number} height - высота стены, футы
   * @returns {object[]} рисунки
   */
  const wallBefore = (height) => [wall([6, 0, 6, 12], { height })];

  it('стена в 3 фута перед целью — наполовину, в 4 — на три четверти', () => {
    assert.equal(
      coverOf(archer, behindWall, { drawings: wallBefore(3) }),
      'half',
    );

    assert.equal(
      coverOf(archer, behindWall, { drawings: wallBefore(4) }),
      'threeQuarters',
    );
  });

  it('бордюр в фут не укрывает', () => {
    assert.equal(
      coverOf(archer, behindWall, { drawings: wallBefore(1) }),
      'none',
    );
  });

  it('соседи через стенку в 3 фута: укрытие наполовину', () => {
    const neighbor = createToken('neighbor', 5, 5);

    assert.equal(
      coverOf(neighbor, behindWall, { drawings: wallBefore(3) }),
      'half',
    );
  });

  it('стрелок вплотную к своей стенке стреляет поверх', () => {
    const shooter = createToken('shooter', 6, 5);
    const distant = createToken('distant', 0, 5);

    assert.equal(
      coverOf(shooter, distant, { drawings: wallBefore(3) }),
      'none',
    );
  });

  it('летун над стенкой не укрыт, лежачий за ней — не достаётся', () => {
    const flyer = createToken('flyer', 6, 5, { aboveFloor: 10 });

    const prone = { token: behindWall, height: 2.5 };

    assert.equal(coverOf(archer, flyer, { drawings: wallBefore(3) }), 'none');
    assert.equal(coverOf(archer, prone, { drawings: wallBefore(3) }), 'total');
  });

  it('с балкона через перила двор виден, цель у самых перил укрыта снизу', () => {
    const scene = {
      floors: FLOORS,
      structures: [
        {
          id: 'balcony',
          kind: 'floor-contour',
          floorId: 'upper',
          points: [
            { x: 600, y: 0 },
            { x: 900, y: 0 },
            { x: 900, y: 1200 },
            { x: 600, y: 1200 },
          ],
        },
      ],
      drawings: [wall([6, 0, 6, 12], { height: 3, floorId: 'upper' })],
    };

    const guard = createToken('guard', 6, 5, { floorId: 'upper' });
    const intruder = createToken('intruder', 0, 5);

    assert.equal(coverOf(guard, intruder, scene), 'none');
    assert.notEqual(coverOf(intruder, guard, scene), 'none');
  });
});

describe('укрытие от существ', () => {
  const archer = createToken('archer', 0, 5);
  const goblin = createToken('goblin', 6, 5);
  const ally = createToken('ally', 3, 5);

  it('существо на линии — наполовину и не больше', () => {
    assert.equal(coverOf(archer, goblin, { creatures: [ally] }), 'half');

    const crowd = [2, 3, 4, 5].map((column) =>
      createToken(`crowd-${column}`, column, 5, { scale: 1 }),
    );

    assert.equal(coverOf(archer, goblin, { creatures: crowd }), 'half');
  });

  it('стоящий в стороне не мешает', () => {
    const aside = createToken('aside', 3, 7);

    assert.equal(coverOf(archer, goblin, { creatures: [aside] }), 'none');
  });

  it('летун над линией и наездник в одном месте не мешают', () => {
    const above = createToken('above', 3, 5, { aboveFloor: 15 });
    const rider = createToken('rider', 6, 5);

    assert.equal(coverOf(archer, goblin, { creatures: [above] }), 'none');
    assert.equal(coverOf(archer, goblin, { creatures: [rider] }), 'none');
  });

  it('укрытия не складываются: действует лучшее', () => {
    const drawings = [wall([6, 0, 6, 12], { height: 4 })];

    assert.equal(
      coverOf(archer, goblin, { drawings, creatures: [ally] }),
      'threeQuarters',
    );
  });
});

describe('укрытие от точки области', () => {
  const drawings = [wall([6, 0, 6, 12], { height: 3 })];

  /**
   * Укрытие гоблина в клетке (6, 5) от взрыва на полу.
   *
   * @param {number} column - где взрыв, клетки
   * @returns {string} степень
   */
  const coverFromBlast = (column) =>
    engine.resolveCoverDegree(
      {
        sight: engine.buildCoverSight({ gridSettings: GRID, drawings }),
        creatures: [],
      },
      { kind: 'point', point: { x: column * CELL_SIZE, y: 550, z: 0 } },
      { token: createToken('goblin', 6, 5), height: 5 },
    );

  it('считается от взрыва, а не от заклинателя', () => {
    assert.equal(coverFromBlast(3), 'half');
    assert.equal(coverFromBlast(10), 'none');
  });

  it('взрыв в клетке самой цели — укрытия нет', () => {
    assert.equal(coverFromBlast(6.5), 'none');
  });
});

describe('достаёт ли удар', () => {
  afterEach(() => {
    engine.setAutoCoverSource(null);
  });

  /**
   * Преграда между лучником и гоблином по мере удара.
   *
   * @param {object[]} drawings - стены
   * @param {object} attacker - фишка атакующего
   * @param {object} target - фишка цели
   * @returns {boolean} закрыт ли путь
   */
  function isBlocked(drawings, attacker, target) {
    const sight = engine.buildReachSight({ gridSettings: GRID, drawings });

    return engine.measureReachDistance(
      sight,
      { token: attacker },
      { token: target },
    ).blocked;
  }

  const archer = createToken('archer', 0, 5);
  const goblin = createToken('goblin', 6, 5);
  const glass = [wall([4, 0, 4, 12], { type: 'window' })];

  it('стекло останавливает снаряд только с включённым укрытием', () => {
    assert.equal(isBlocked(glass, archer, goblin), false);

    engine.setAutoCoverSource(() => true);
    assert.equal(isBlocked(glass, archer, goblin), true);
  });

  it('из-за угла достаёт линия угла, а не центр фишки', () => {
    // Стена вниз от половины клетки лучника: центр и ближайшая точка закрыты
    const corner = [wall([1, 5.3, 1, 12]), wall([5.9, 0, 5.9, 5.3])];

    assert.equal(isBlocked(corner, archer, goblin), true);

    const oneSide = [wall([1, 5.3, 1, 12])];

    engine.setAutoCoverSource(() => true);
    assert.equal(isBlocked(oneSide, archer, goblin), false);
  });
});

describe('область вокруг существа и проём в полу', () => {
  /**
   * Кого на втором этаже достаёт область существа с первого.
   *
   * @param {object[]} structures - постройки сцены
   * @returns {string[]} id найденных
   */
  function findAbove(structures) {
    const below = createCreature({ id: 'below' });
    const above = createCreature({ id: 'above' });

    const surroundings = {
      token: { ...createToken('below', 0, 0), floorId: 'base' },
      gridSettings: GRID,
      floors: FLOORS,
      structures,
      neighbors: [
        {
          token: { ...createToken('above', 0, 0), floorId: 'upper' },
          entity: above,
        },
      ],
    };

    return engine
      .findEntitiesInArea(surroundings, { radius: 30, target: 'all' }, below)
      .map((entity) => entity.id)
      .filter((id) => id !== below.id);
  }

  it('сквозь сплошной пол не достаёт, сквозь проём достаёт', () => {
    const shaft = {
      id: 'shaft',
      kind: 'opening',
      floorId: 'upper',
      points: [
        { x: -CELL_SIZE, y: -CELL_SIZE },
        { x: 2 * CELL_SIZE, y: -CELL_SIZE },
        { x: 2 * CELL_SIZE, y: 2 * CELL_SIZE },
        { x: -CELL_SIZE, y: 2 * CELL_SIZE },
      ],
      passes: { movement: true, sight: true, light: true, sound: true },
    };

    assert.deepEqual(findAbove([]), []);
    assert.deepEqual(findAbove([shaft]), ['above']);
  });
});

describe('прибавки и флаги укрытия', () => {
  it('+2 и +5 — к спасброску Ловкости и ни к какому другому', () => {
    const stats = {
      saves: { dexterity: 1, constitution: 1 },
      concentrationSaveBonus: 0,
    };

    const modifierOf = (ability, cover) =>
      engine.resolveSavingThrowModifier(stats, ability, { cover });

    assert.equal(modifierOf('dexterity', undefined), 1);
    assert.equal(modifierOf('dexterity', 'half'), 3);
    assert.equal(modifierOf('dexterity', 'threeQuarters'), 6);
    assert.equal(modifierOf('constitution', 'threeQuarters'), 1);
  });

  it('прибавка к КД приходит контекстом атаки через хук ядра и один раз', () => {
    const system = new engine.Dnd5eVttSystem();
    const goblin = createCreature();
    const base = system.getEntityDefense(goblin, { attackType: 'ranged' });

    const withCover = (cover) =>
      system.getEntityDefense(goblin, { attackType: 'ranged', cover });

    assert.equal(withCover('half'), base + 2);
    assert.equal(withCover('threeQuarters'), base + 5);
    assert.equal(withCover('чужое'), base);
  });

  it('флаги действуют каждый на свой вид атаки', () => {
    const sharpshooter = new Set(['cover.ignore.rangedAttack']);
    const sniper = new Set(['cover.ignore.spellAttack']);

    assert.equal(engine.attackIgnoresCover(sharpshooter, 'ranged'), true);
    assert.equal(engine.attackIgnoresCover(sharpshooter, 'spell'), false);
    assert.equal(engine.attackIgnoresCover(sniper, 'spell'), true);
    assert.equal(engine.attackIgnoresCover(sniper, 'melee'), false);
  });

  it('флаги есть в меню редактора эффекта, в разделе своих атак', () => {
    const attack = engine.EFFECT_FLAG_MENU.find(
      (group) => group.group === 'attack',
    );

    const keys = attack.items.map((item) => item.key);

    assert.ok(keys.includes('cover.ignore.rangedAttack'));
    assert.ok(keys.includes('cover.ignore.spellAttack'));
    assert.ok(keys.includes('cover.ignore.spellSave'));
  });

  it('пометка в карточке атаки называет укрытие, но не КД', () => {
    const block = engine.buildAttackChatBlock({
      name: 'Лук',
      result: { isHit: false, isCriticalHit: false, isCriticalMiss: false },
      note: 'Снаряд 2/3',
      cover: 'half',
    });

    assert.equal(block.note, 'Снаряд 2/3 · Укрытие: наполовину (+2)');
  });
});

describe('настройки мира', () => {
  const system = new engine.Dnd5eVttSystem();

  it('обе объявлены, включены и открыты игрокам', () => {
    for (const key of [
      engine.AUTO_COVER_SETTING_KEY,
      engine.CORNER_SIGHT_SETTING_KEY,
    ]) {
      const definition = system
        .getSystemSettings()
        .find((entry) => entry.key === key);

      assert.equal(definition.type, 'boolean');
      assert.equal(definition.default, true);
      assert.equal(definition.playerReadable, true);
      assert.ok(definition.description);
    }
  });

  it('линия взгляда от углов — пока настройку не выключили', () => {
    const key = engine.CORNER_SIGHT_SETTING_KEY;

    assert.deepEqual(system.getSightLineRule({ settings: {} }), {
      viewerPoints: 'corners',
      targetPoints: 'space',
    });

    assert.equal(
      system.getSightLineRule({ settings: { [key]: false } }),
      undefined,
    );
  });
});

describe('удар сквозь туман', () => {
  const FOG = {
    id: 'fog',
    name: 'Туман',
    shape: 'polygon',
    points: [
      { x: 300, y: 0 },
      { x: 500, y: 0 },
      { x: 500, y: 1200 },
      { x: 300, y: 1200 },
    ],
    blocksVision: true,
    blocksLight: false,
  };

  const bat = createCreature({ id: 'bat' });

  bat.system.senses = 'слепое зрение 30 фт.';

  /**
   * Достаёт ли удар до цели в том же ряду.
   *
   * @param {object} scene - стены и области
   * @param {object} options - чего требует удар от цели
   * @param {object | undefined} attackerEntity - атакующий
   * @param {number} column - клетка цели
   * @returns {boolean} достаёт ли
   */
  const reaches = (scene, options, attackerEntity, column = 6) =>
    !engine.createReachMeasure({ gridSettings: GRID, ...scene }, options)(
      { token: createToken('bat', 0, 5), height: 5 },
      { token: createToken('goblin', column, 5), height: 5 },
      attackerEntity,
    ).blocked;

  /** Стена между атакующим и туманом */
  const WALL = wall([2, 0, 2, 12]);

  const NEEDS_SIGHT = { needsSight: true };

  afterEach(() => engine.setAutoCoverSource(null));

  it.each([true, false])(
    'бросок атаки бьёт сквозь туман с любого расстояния, сквозь стену — нет (укрытие считается: %s)',
    (isCoverOn) => {
      engine.setAutoCoverSource(() => isCoverOn);

      const customAreas = [FOG];

      assert.equal(reaches({ customAreas }), true);
      assert.equal(reaches({ customAreas }, undefined, bat, 9), true);
      assert.equal(reaches({ customAreas, drawings: [WALL] }), false);
    },
  );

  it.each([true, false])(
    'где цель надо видеть, туман мешает всем, кроме слепого зрения и соседа (укрытие считается: %s)',
    (isCoverOn) => {
      engine.setAutoCoverSource(() => isCoverOn);

      const customAreas = [FOG];
      const guard = createCreature();

      assert.equal(reaches({ customAreas }, NEEDS_SIGHT, guard), false);
      assert.equal(reaches({ customAreas }, NEEDS_SIGHT), false);
      assert.equal(reaches({}, NEEDS_SIGHT, guard), true, 'тумана нет');
      assert.equal(reaches({ customAreas }, NEEDS_SIGHT, bat), true);

      assert.equal(
        reaches({ customAreas }, NEEDS_SIGHT, bat, 9),
        false,
        'дальше 30 футов',
      );

      assert.equal(
        reaches({ customAreas, drawings: [WALL] }, NEEDS_SIGHT, bat),
        false,
        'стена останавливает и слепое зрение',
      );

      // Вплотную в тумане достают на ощупь, а сквозь стену — никто
      const around = [
        { ...FOG, points: FOG.points.map(({ x, y }) => ({ x: x - 400, y })) },
      ];

      assert.equal(
        reaches({ customAreas: around }, NEEDS_SIGHT, guard, 1),
        true,
      );

      assert.equal(
        reaches(
          { customAreas: around, drawings: [wall([1, 0, 1, 12])] },
          NEEDS_SIGHT,
          guard,
          1,
        ),
        false,
      );
    },
  );

  it.each([true, false])(
    'истинному зрению мешает туман, но не магическая тьма (укрытие считается: %s)',
    (isCoverOn) => {
      engine.setAutoCoverSource(() => isCoverOn);

      const darkness = { ...FOG, id: 'dark', visionCover: 'darkness' };
      const guard = createCreature();
      const watcher = createCreature({ id: 'watcher' });

      watcher.system.senses = 'истинное зрение 30 фт.';

      const blinded = {
        ...watcher,
        activeEffects: [engine.buildConditionActiveEffect('blinded')],
      };

      assert.equal(
        reaches({ customAreas: [darkness] }, NEEDS_SIGHT, watcher),
        true,
      );

      for (const [customAreas, viewer, column] of [
        [[darkness], guard, 6],
        [[darkness], blinded, 6],
        [[darkness], watcher, 9],
        [[FOG], watcher, 6],
        [[darkness, FOG], watcher, 6],
      ]) {
        assert.equal(
          reaches({ customAreas }, NEEDS_SIGHT, viewer, column),
          false,
        );
      }
    },
  );

  it.each([true, false])(
    'область накрывает и тех, кто в тумане, а за стеной — нет (укрытие считается: %s)',
    (isCoverOn) => {
      engine.setAutoCoverSource(() => isCoverOn);

      const goblin = createCreature({ id: 'goblin' });

      /** Шар с центром слева от тумана: до цели — сквозь него */
      const ball = {
        type: 'circle',
        originX: 50,
        originY: 550,
        targetX: 1050,
        targetY: 550,
      };

      const covered = (scene) =>
        engine
          .listAreaCandidates(
            ball,
            [createToken('goblin', 6, 5)],
            GRID.cellSize,
            [goblin],
            { gridSettings: GRID, ...scene },
          )
          .map(({ entity }) => entity.id);

      assert.deepEqual(covered({ customAreas: [FOG] }), ['goblin']);

      assert.deepEqual(
        covered({ customAreas: [FOG], drawings: [WALL] }),
        [],
        'стена область останавливает',
      );
    },
  );
});

describe('удар по соседу через стену', () => {
  afterEach(() => engine.setAutoCoverSource(null));

  /** Стена по линии сетки между клеткой атакующего и соседней справа */
  const LINE = [1, 0, 1, 12];

  /**
   * Достаёт ли удар до цели вплотную — с укрытием и без него.
   *
   * @param {object[]} drawings - стены
   * @param {number} row - ряд цели: 5 — сосед, 6 — наискось
   * @returns {boolean[]} с включённым расчётом укрытия и с выключенным
   */
  const reaches = (drawings, row = 5) =>
    [true, false].map((isCoverOn) => {
      engine.setAutoCoverSource(() => isCoverOn);

      return !engine.createReachMeasure({ gridSettings: GRID, drawings })(
        { token: createToken('orc', 0, 5), height: 5 },
        { token: createToken('goblin', 1, row), height: 5 },
      ).blocked;
    });

  it('сплошная стена и закрытая дверь останавливают, открытая — нет', () => {
    assert.deepEqual(reaches([wall(LINE)]), [false, false]);

    assert.deepEqual(
      reaches([wall(LINE, { type: 'door', doorState: 'closed' })]),
      [false, false],
    );

    assert.deepEqual(
      reaches([wall(LINE, { type: 'door', doorState: 'open' })]),
      [true, true],
    );
  });

  it('половина стены и угол по диагонали удару не мешают', () => {
    assert.deepEqual(reaches([wall([1, 0, 1, 5.5])]), [true, true]);
    assert.deepEqual(reaches([wall([1, 0, 1, 6])], 6), [true, true]);
  });

  it('наискось сквозь стену или угол комнаты — не достать', () => {
    assert.deepEqual(reaches([wall(LINE)], 6), [false, false]);

    assert.deepEqual(reaches([wall([1, 0, 1, 6]), wall([-5, 6, 1, 6])], 6), [
      false,
      false,
    ]);
  });

  it('стена между соседями — полное укрытие', () => {
    assert.equal(
      coverOf(createToken('orc', 0, 5), createToken('goblin', 1, 5), {
        drawings: [wall(LINE)],
      }),
      'total',
    );
  });
});
