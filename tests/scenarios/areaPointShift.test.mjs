import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import {
  answeredSave,
  authoredScenario,
  CELL_SIZE,
  createActor,
  createCreature,
  createEffect,
  createRequestRoll,
  createToken,
  createZone,
  engine,
  GRID,
  MIN_ROLL,
  PLAYER_ID,
  sightFacts,
  withHp,
  withRandom,
} from './_fixtures.mjs';

/**
 * Каталог: перенос зоны каста в выбранную точку (`docs/EFFECT_SCENARIOS.md`,
 * раздел «Зоны и ауры», Z18b). «Лунный луч» 2024: действием в свои следующие
 * ходы перевести луч на расстояние до 60 футов; существо, на которое он наехал,
 * бросает спасбросок — не чаще раза за ход.
 */

const CASTER_ID = 'actor_druid';
const CAST_ID = 'cast_moonbeam';
const AREA_ID = 'ca_moonbeam';
const EFFECT_ID = 'Лунный луч: перевести';

/** Предел переноса, футы */
const MOVE_LIMIT = 60;

/** Предел переноса на карте: 60 футов — 12 клеток */
const MOVE_LIMIT_PX = 12 * CELL_SIZE;

/** Сл, которую бросок сервера с минимумом на кости не проходит */
const ZONE_DC = 15;

/** Урон луча в тесте — числом, чтобы видеть его в хитах */
const BEAM_DAMAGE = 7;

const START_HP = 40;

/** Середина зоны до переноса: клетка (1; 1) */
const AREA_CENTER = { x: 1.5 * CELL_SIZE, y: 1.5 * CELL_SIZE };

/**
 * Кнопка «Лунного луча» на заклинателе.
 *
 * @returns {object} эффект
 */
function moonbeamButton() {
  return createEffect(EFFECT_ID, {
    castId: CAST_ID,
    sourceActorId: CASTER_ID,
    triggers: [
      {
        id: 'trigger_move_beam',
        event: 'activate',
        cost: 'action',
        actions: [{ type: 'moveArea', kind: 'point', distance: MOVE_LIMIT }],
      },
    ],
  });
}

/**
 * Эффект зоны «Лунного луча»: спасбросок и урон на входе, раз за ход.
 *
 * @returns {object} эффект
 */
function moonbeamZoneEffect() {
  return createEffect('Лунный луч', {
    triggers: [
      {
        id: 'trigger_enter',
        event: 'enter',
        save: { ability: 'constitution', dc: ZONE_DC },
        actions: [
          {
            type: 'damage',
            parts: [{ formula: `${BEAM_DAMAGE}@dmg.radiant` }],
            halfOnSave: true,
          },
        ],
        limit: { max: 1, per: 'turn', key: 'moonbeam' },
      },
    ],
  });
}

/**
 * Квадрат в клетку вокруг точки.
 *
 * @param {{ x: number, y: number }} center - середина
 * @returns {object[]} вершины
 */
function cellAround(center) {
  const half = CELL_SIZE / 2;

  return [
    { x: center.x - half, y: center.y - half },
    { x: center.x + half, y: center.y - half },
    { x: center.x + half, y: center.y + half },
    { x: center.x - half, y: center.y + half },
  ];
}

/**
 * Стол: заклинатель, соседи и зона каста. Ядро в тесте — двойник: сдвиг
 * запоминается и применяется к зоне только в `hostCommitsMove`, как у
 * настоящего, которое двигает зону после фиксации исхода.
 *
 * @param {object} options - что отличается
 * @param {object[]} options.neighbors - фишки соседей: `{ entity, token }`
 * @param {object} options.zone - поля зоны
 * @param {object} options.context - поля контекста ядра
 * @returns {object} стол
 */
function createTable({ neighbors = [], zone = {}, context = {} } = {}) {
  const caster = withHp(createActor, START_HP, {
    id: CASTER_ID,
    activeEffects: [moonbeamButton()],
  });

  const area = createZone(AREA_ID, [moonbeamZoneEffect()], {
    points: cellAround(AREA_CENTER),
    source: { entityId: CASTER_ID, label: 'Лунный луч', castId: CAST_ID },
    ...zone,
  });

  const entities = new Map([
    [caster.id, caster],
    ...neighbors.map(({ entity }) => [entity.id, entity]),
  ]);

  const system = new engine.Dnd5eVttSystem();
  const shifts = [];

  const surroundings = {
    token: createToken(CASTER_ID, 0, 8),
    gridSettings: GRID,
    neighbors,
    areas: [area],
  };

  const hostContext = {
    userId: PLAYER_ID,
    isGameMaster: false,
    canControl: (entity) => entity.id === CASTER_ID,
    getEntity: (entityId) => entities.get(entityId),
    getSceneSurroundings: () => surroundings,
    moveArea: (areaId, offset) => shifts.push({ areaId, offset }),
    ...context,
  };

  return {
    area,
    caster,
    entities,
    shifts,
    system,
    /**
     * Кнопка «При действии» с выбранной точкой.
     *
     * @param {object} areaPoint - точка; нет — точку не прислали
     * @param {string} entityId - чья кнопка
     * @returns {object[]} исходы для ядра
     */
    press: (areaPoint, entityId = CASTER_ID) =>
      withRandom([MIN_ROLL, MIN_ROLL, MIN_ROLL], () =>
        system.handleClientEvent(
          engine.buildEffectActionEvent(
            entityId,
            EFFECT_ID,
            undefined,
            areaPoint,
          ),
          hostContext,
        ),
      ),
    /**
     * Ядро сдвигает зону и сверяет эффекты «пока внутри» — без разового входа.
     *
     * @param {object} entity - сущность под зоной
     * @returns {boolean} изменила ли её сверка
     */
    hostCommitsMove: (entity) => {
      for (const { offset } of shifts.splice(0)) {
        area.points = area.points.map((point) => ({
          x: point.x + offset.dx,
          y: point.y + offset.dy,
        }));
      }

      return system.syncAreaEffects(
        entity,
        new Set(),
        new Set([AREA_ID]),
        [area],
        { triggerOneShots: false },
      ).changed;
    },
  };
}

/** Клетка в 6 клетках (30 футов) правее середины зоны */
const NEAR_CELL = { column: 7, row: 1 };

const NEAR_POINT = {
  x: AREA_CENTER.x + 6 * CELL_SIZE,
  y: AREA_CENTER.y,
};

/**
 * Существо на клетке, куда переносят зону.
 *
 * @param {object} overrides - поля существа
 * @returns {object} сосед `{ entity, token }`
 */
function orcAtNearCell(overrides = {}) {
  const entity = withHp(createCreature, START_HP, {
    id: 'creature_orc',
    ...overrides,
  });

  return {
    entity,
    token: createToken(entity.id, NEAR_CELL.column, NEAR_CELL.row),
  };
}

describe('каталог: перенос зоны в выбранную точку', () => {
  it('[Z18b] Лунный луч: действием в точку на карте, не дальше 60 футов', () => {
    assert.match(
      authoredScenario(moonbeamButton(), 'spell'),
      /переносит зону в выбранную точку, до 60 фт/,
    );

    const table = createTable();

    table.press(NEAR_POINT);

    assert.equal(table.shifts.length, 1);
    assert.equal(table.shifts[0].areaId, AREA_ID);

    assert.equal(
      table.shifts[0].offset.dx,
      6 * CELL_SIZE,
      'ближе предела — ровно в точку',
    );

    assert.equal(Math.abs(table.shifts[0].offset.dy), 0);

    const farTable = createTable();

    farTable.press({ x: AREA_CENTER.x, y: AREA_CENTER.y + 20 * CELL_SIZE });

    const [{ offset }] = farTable.shifts;

    assert.equal(Math.abs(offset.dx), 0);

    assert.equal(
      offset.dy,
      MOVE_LIMIT_PX,
      'дальше предела — на 60 футов в сторону точки',
    );
  });

  it('[Z18b] Без точки, без зоны каста и чужой кнопкой зона стоит', () => {
    const withoutPoint = createTable();

    withoutPoint.press(undefined);
    assert.deepEqual(withoutPoint.shifts, []);

    const strangerCast = createTable({
      zone: {
        source: { entityId: CASTER_ID, label: 'Другой каст', castId: 'other' },
      },
    });

    strangerCast.press(NEAR_POINT);
    assert.deepEqual(strangerCast.shifts, []);

    const stranger = createTable({ context: { canControl: () => false } });

    assert.deepEqual(stranger.press(NEAR_POINT), []);
    assert.deepEqual(stranger.shifts, []);

    // Ядро без сдвига зон: действие молчит и не падает
    const oldHost = createTable({ context: { moveArea: undefined } });

    assert.doesNotThrow(() => oldHost.press(NEAR_POINT));
  });

  it('[Z18b] Негодную точку событие не принимает', () => {
    const event = engine.buildEffectActionEvent(
      CASTER_ID,
      EFFECT_ID,
      undefined,
      NEAR_POINT,
    );

    assert.deepEqual(engine.parseSystemClientEvent(event), event);

    for (const areaPoint of [
      { x: Number.POSITIVE_INFINITY, y: 0 },
      { x: 'сюда', y: 0 },
      { x: 1 },
    ]) {
      assert.equal(
        engine.parseSystemClientEvent({ ...event, areaPoint }),
        null,
      );
    }
  });

  it('[Z18b] Наехала на стоящего — спасбросок и урон, как на входе', () => {
    const orc = orcAtNearCell();

    const bystander = {
      entity: withHp(createCreature, START_HP, { id: 'creature_bystander' }),
      token: createToken('creature_bystander', 3, 6),
    };

    const table = createTable({ neighbors: [orc, bystander] });
    const [own] = table.press(NEAR_POINT);

    assert.deepEqual(
      own.related.map((outcome) => outcome.entity.id),
      ['creature_orc'],
      'вошёл только тот, кого зона накрыла',
    );

    assert.equal(own.related[0].changed, true);
    assert.match(own.related[0].chatSummary, /спасбросок Телосложения/);

    assert.equal(
      engine.resolveEntityCurrentHp(orc.entity),
      START_HP - BEAM_DAMAGE,
    );

    // Сверка ядра после сдвига второго удара не даёт
    table.hostCommitsMove(orc.entity);

    assert.equal(
      engine.resolveEntityCurrentHp(orc.entity),
      START_HP - BEAM_DAMAGE,
    );
  });

  it('[Z18b] Стоял внутри и остался — повторно не бьёт; вышел из-под зоны — «при выходе» молчит', () => {
    const inside = {
      entity: withHp(createCreature, START_HP, { id: 'creature_inside' }),
      token: createToken('creature_inside', 1, 1),
    };

    // Зона в три клетки шириной сдвигается на одну: клетка (1; 1) в ней остаётся
    const wide = {
      points: [
        { x: 0, y: 0 },
        { x: 3 * CELL_SIZE, y: 0 },
        { x: 3 * CELL_SIZE, y: 3 * CELL_SIZE },
        { x: 0, y: 3 * CELL_SIZE },
      ],
    };

    const table = createTable({ neighbors: [inside], zone: wide });

    const [stayed] = table.press({
      x: AREA_CENTER.x + CELL_SIZE,
      y: AREA_CENTER.y,
    });

    assert.equal(table.shifts.length, 1);
    assert.equal(stayed.related, undefined);
    assert.equal(engine.resolveEntityCurrentHp(inside.entity), START_HP);

    // Ушла совсем: срабатывание «при выходе» не проигрывается
    const exitEffect = createEffect('Прощальный ожог', {
      areaTrigger: 'exit',
      damageParts: [{ formula: '5', type: 'fire' }],
    });

    const leaving = createTable({
      neighbors: [inside],
      zone: { effects: [exitEffect] },
    });

    const [left] = leaving.press(NEAR_POINT);

    assert.equal(leaving.shifts.length, 1);
    assert.equal(left.related, undefined);
    assert.equal(engine.resolveEntityCurrentHp(inside.entity), START_HP);
  });

  it('[Z18b] Второй наезд в тот же ход не бьёт: «не чаще раза за ход»', () => {
    const orc = orcAtNearCell();

    const table = createTable({
      neighbors: [orc],
      context: { isInCombat: () => true },
    });

    table.press(NEAR_POINT);
    table.hostCommitsMove(orc.entity);

    const hurt = START_HP - BEAM_DAMAGE;

    assert.equal(engine.resolveEntityCurrentHp(orc.entity), hurt);

    // Луч ушёл и вернулся в том же ходу
    table.press(AREA_CENTER);
    table.hostCommitsMove(orc.entity);
    table.press(NEAR_POINT);

    assert.equal(engine.resolveEntityCurrentHp(orc.entity), hurt);
  });

  it('[Z18b] «Пока внутри» ложится один раз, сверка ядра второй копии не даёт', () => {
    const orc = orcAtNearCell();

    const table = createTable({
      neighbors: [orc],
      zone: {
        effects: [createEffect('Сияние', { flags: ['attack.disadvantage'] })],
      },
    });

    table.press(NEAR_POINT);

    const listStay = () =>
      orc.entity.activeEffects.filter((effect) => effect.originId === AREA_ID);

    assert.equal(listStay().length, 1);

    assert.equal(
      table.hostCommitsMove(orc.entity),
      false,
      'сверка ничего не меняет',
    );

    assert.equal(listStay().length, 1);
  });

  it('[Z18b] Две фишки одной сущности под зоной — один вход', () => {
    const orc = orcAtNearCell();

    const twin = {
      entity: orc.entity,
      token: { ...orc.token, id: 'token_orc_copy' },
    };

    const table = createTable({ neighbors: [orc, twin] });
    const [own] = table.press(NEAR_POINT);

    assert.equal(own.related.length, 1);

    assert.equal(
      engine.resolveEntityCurrentHp(orc.entity),
      START_HP - BEAM_DAMAGE,
    );
  });

  it('[Z18b] Заклинатель, накрытый своей зоной, тоже входит в неё', () => {
    const table = createTable();

    const [own] = table.press({
      x: 0.5 * CELL_SIZE,
      y: 8.5 * CELL_SIZE,
    });

    assert.deepEqual(
      own.related.map((outcome) => outcome.entity.id),
      [CASTER_ID],
    );

    assert.equal(
      engine.resolveEntityCurrentHp(table.caster),
      START_HP - BEAM_DAMAGE,
    );
  });

  it('[Z18b] Спасбросок персонажа игрока просят у владельца', async () => {
    const hero = {
      entity: withHp(createActor, START_HP, { id: 'actor_hero' }),
      token: createToken('actor_hero', NEAR_CELL.column, NEAR_CELL.row),
    };

    const double = createRequestRoll();

    const table = createTable({
      neighbors: [hero],
      context: { requestRoll: double.requestRoll },
    });

    const [own] = table.press(NEAR_POINT);
    const [entered] = own.related;

    assert.equal(double.requests.length, 1);
    assert.equal(engine.resolveEntityCurrentHp(hero.entity), START_HP);

    double.answer(answeredSave(false));

    const apply = await entered.deferred[0].resolution;

    apply(hero.entity);

    assert.equal(
      engine.resolveEntityCurrentHp(hero.entity),
      START_HP - BEAM_DAMAGE,
    );
  });

  it('[Z18b] Скрытая фишка: урон проходит, а итог видит только ведущий', async () => {
    const orc = orcAtNearCell();

    orc.token.hidden = true;

    const hero = {
      entity: withHp(createActor, START_HP, { id: 'actor_hero' }),
      token: createToken('actor_hero', NEAR_CELL.column, NEAR_CELL.row, {
        hidden: true,
      }),
    };

    const double = createRequestRoll();

    const table = createTable({
      neighbors: [orc, hero],
      zone: {
        effects: [
          createEffect('Лунный луч', {
            triggers: [
              {
                ...moonbeamZoneEffect().triggers[0],
                actions: [
                  {
                    type: 'damage',
                    parts: [{ formula: '2к10@dmg.radiant' }],
                  },
                ],
              },
            ],
          }),
        ],
      },
      context: { requestRoll: double.requestRoll },
    });

    const [own] = table.press(NEAR_POINT);

    const orcOutcome = own.related.find(
      (outcome) => outcome.entity.id === 'creature_orc',
    );

    assert.equal(engine.resolveEntityCurrentHp(orc.entity), START_HP - 2);
    assert.equal(orcOutcome.chatSummary, null);
    assert.equal(orcOutcome.chatRolls, undefined, 'карточки с кубиками нет');
    assert.equal(orcOutcome.isSummarySecret, true);
    assert.match(orcOutcome.guardedSummary, /спасбросок Телосложения/);
    assert.match(orcOutcome.guardedSummary, /−2 HP/, 'урон назван строкой');

    // Ответ владельца на спасбросок скрывается так же
    const heroOutcome = own.related.find(
      (outcome) => outcome.entity.id === 'actor_hero',
    );

    double.answer(answeredSave(false));

    const apply = await heroOutcome.deferred[0].resolution;
    const answered = withRandom([MIN_ROLL, MIN_ROLL], () => apply(hero.entity));

    assert.equal(engine.resolveEntityCurrentHp(hero.entity), START_HP - 2);
    assert.equal(answered.chatSummary, null);
    assert.equal(answered.chatRolls, undefined);
    assert.equal(answered.isSummarySecret, true);
    assert.match(answered.guardedSummary, /−2 HP/);
  });

  it('[Z18b] Скрыта только одна из копий — итог открыт, как обычно', () => {
    const orc = orcAtNearCell();

    const hiddenTwin = {
      entity: orc.entity,
      token: { ...orc.token, id: 'token_orc_copy', hidden: true },
    };

    const table = createTable({ neighbors: [orc, hiddenTwin] });
    const [own] = table.press(NEAR_POINT);

    assert.match(own.related[0].chatSummary, /спасбросок Телосложения/);
    assert.equal(own.related[0].isSummarySecret, undefined);
  });

  it('[Z18b] Выключенная зона переезжает, но входа не даёт', () => {
    const orc = orcAtNearCell();

    const table = createTable({
      neighbors: [orc],
      zone: { effectsEnabled: false },
    });

    const [own] = table.press(NEAR_POINT);

    assert.equal(table.shifts.length, 1);
    assert.equal(own.related, undefined);
    assert.equal(engine.resolveEntityCurrentHp(orc.entity), START_HP);
  });

  it('[Z18b] Летун над зоной с высотой в неё не входит', () => {
    const orc = {
      ...orcAtNearCell(),
      verticalRange: { bottom: 50, top: 55 },
    };

    const table = createTable({
      neighbors: [orc],
      zone: { vertical: { bottom: 0, top: 40 } },
    });

    const [own] = table.press(NEAR_POINT);

    assert.equal(own.related, undefined);
    assert.equal(engine.resolveEntityCurrentHp(orc.entity), START_HP);
  });

  it('[Z18b] Предел меряется счётом сетки: наискось — те же 12 клеток', () => {
    const offsetTo = (cells) => {
      const table = createTable();

      table.press({
        x: AREA_CENTER.x + cells * CELL_SIZE,
        y: AREA_CENTER.y + cells * CELL_SIZE,
      });

      return table.shifts[0].offset;
    };

    assert.deepEqual(offsetTo(10), {
      dx: 10 * CELL_SIZE,
      dy: 10 * CELL_SIZE,
    });

    assert.deepEqual(offsetTo(20), { dx: MOVE_LIMIT_PX, dy: MOVE_LIMIT_PX });
  });

  it('[Z18b] Накрыта только скрытая копия — итог лишь ведущему, хотя видимая стоит рядом', () => {
    const orc = orcAtNearCell();

    const visibleTwin = {
      entity: orc.entity,
      token: createToken('orc_visible', 3, 6),
    };

    orc.token.hidden = true;

    const [own] = createTable({ neighbors: [visibleTwin, orc] }).press(
      NEAR_POINT,
    );

    assert.equal(own.related[0].chatSummary, null);
    assert.equal(own.related[0].isSummarySecret, true);
  });

  it('[Z18b] Фишка вне линии взгляда заклинателя: итог отдельной строкой, у видимой — открыт', () => {
    /**
     * Исход входа существа при таком взгляде заклинателя.
     *
     * @param {boolean} lineOfSight - видит ли заклинатель накрытого
     * @returns {object} исход
     */
    const enterWithSight = (lineOfSight) => {
      const orc = orcAtNearCell();

      const table = createTable({
        neighbors: [orc],
        context: { getSightBetween: () => sightFacts({ lineOfSight }) },
      });

      const [own] = table.press(NEAR_POINT);

      assert.equal(
        engine.resolveEntityCurrentHp(orc.entity),
        START_HP - BEAM_DAMAGE,
      );

      return own.related[0];
    };

    const unseen = enterWithSight(false);

    assert.equal(unseen.chatSummary, null);
    assert.match(unseen.guardedSummary, /спасбросок Телосложения/);

    assert.equal(
      unseen.isSummarySecret,
      undefined,
      'персонажу игрока строка открыта: кому — решает хозяин сущности',
    );

    assert.match(enterWithSight(true).chatSummary, /спасбросок Телосложения/);
  });

  it('[Z18b] Лист сохранили, пока ждали согласия: вход накрывает нынешнего заклинателя', async () => {
    const double = createRequestRoll();
    const table = createTable({ context: { requestRoll: double.requestRoll } });
    const [trigger] = table.caster.activeEffects[0].triggers;

    trigger.ask = true;

    const [own] = table.press({ x: 0.5 * CELL_SIZE, y: 8.5 * CELL_SIZE });

    assert.deepEqual(table.shifts, [], 'без согласия зона стоит');

    // Ядро записало новый лист: прежний объект больше не живой
    const saved = { ...structuredClone(table.caster), name: 'Новое имя' };

    table.entities.set(CASTER_ID, saved);

    double.answer({
      status: 'answered',
      result: { optionId: 'yes' },
      respondedByUserId: PLAYER_ID,
    });

    const apply = await own.deferred[0].resolution;
    const answered = withRandom([MIN_ROLL], () => apply(saved));

    assert.equal(table.shifts.length, 1);

    assert.ok(
      answered.related.every((outcome) => outcome.entity === saved),
      'исход несёт живой объект',
    );

    assert.equal(engine.resolveEntityCurrentHp(table.caster), START_HP);
  });

  it('[Z18b] Зона заклинания переходит на этаж заклинателя, зона на все этажи — нет', () => {
    const caster = createActor({ id: CASTER_ID });

    /**
     * Этаж зоны после сдвига.
     *
     * @param {object} overrides - поля зоны
     * @returns {string | undefined} этаж
     */
    const floorAfterShift = (overrides) => {
      const area = createZone(AREA_ID, [moonbeamZoneEffect()], {
        points: cellAround(AREA_CENTER),
        floorId: 'ground',
        source: { entityId: CASTER_ID, label: 'Лунный луч', castId: CAST_ID },
        ...overrides,
      });

      return engine.listAreaShiftEntrants(
        {
          token: createToken(CASTER_ID, 0, 8, { floorId: 'upper' }),
          gridSettings: GRID,
          neighbors: [],
          areas: [area],
        },
        caster,
        new Map([[AREA_ID, { dx: CELL_SIZE, dy: 0 }]]),
      ).areas[0].floorId;
    };

    assert.equal(floorAfterShift({}), 'upper');

    assert.equal(
      floorAfterShift({
        floorSpan: { fromFloorId: 'ground', toFloorId: 'upper' },
      }),
      'ground',
    );
  });

  it('[Z18b] «В выбранную точку» есть только у кнопки и не переживает смену события', () => {
    assert.ok(engine.listAreaShiftKinds('activate').includes('point'));
    assert.ok(!engine.listAreaShiftKinds('turnStart').includes('point'));
    assert.ok(!engine.listAreaShiftKinds('activate').includes('follow'));
    assert.ok(engine.listAreaShiftKinds('moved').includes('follow'));

    const action = { type: 'moveArea', kind: 'point', distance: MOVE_LIMIT };

    assert.equal(engine.fitActionToEvent(action, 'activate'), action);

    assert.deepEqual(engine.fitActionToEvent(action, 'turnStart'), {
      ...action,
      kind: 'away',
    });
  });
});
