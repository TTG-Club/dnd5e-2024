import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';
import { beforeEach, describe, it } from 'vitest';

import { listClientDiceCalls } from './helpers/diceReach.mjs';

/**
 * Кубики системы бросает сервер. Проверяется, что броски одного тика уходят
 * одной просьбой, отказ виден человеку один раз, а мимо сервера бросить нельзя.
 */

const systemRoot = fileURLToPath(new URL('../', import.meta.url));

/** Приложение глазами помощника: стор кубиков и уведомления */
const host = {
  requests: [],
  toasts: [],
  pauses: [],
  answers: [],
  answer: undefined,
};

globalThis.serverRollsTestHost = host;

const bundle = await build({
  entryPoints: [join(systemRoot, 'src/client/composables/serverRolls.ts')],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  plugins: [
    {
      name: 'host-stores',
      setup(builder) {
        builder.onResolve(
          { filter: /diceRollerStore$|systemToastStore$|^@vueuse\/core$/ },
          (request) => ({
            path: request.path,
            namespace: 'host',
          }),
        );

        builder.onLoad({ filter: /.*/, namespace: 'host' }, () => ({
          contents: `
            const host = globalThis.serverRollsTestHost;
            export const useDiceRollerStore = () => host.store;
            export const promiseTimeout = (delay) => {
              host.pauses.push(delay);
              return Promise.resolve();
            };
            export const useSystemToastStore = () => ({
              add: (toast) => host.toasts.push(toast),
            });
          `,
        }));
      },
    },
  ],
});

const {
  createResumableRolls,
  pickServerRollIds,
  retryRefusedRoll,
  RollRefusedError,
  rollOnServer,
  sendExtraRollCards,
} = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`
);

/**
 * Стор кубиков приложения, которое умеет бросать без сообщения.
 *
 * @returns {object} стор
 */
function createServerStore() {
  return {
    checkFormula: (formula) => {
      if (formula === 'мусор') {
        throw new Error('Формула не разобрана');
      }
    },
    requestRolls: (formulas, label) => {
      host.requests.push({ formulas, label });

      return Promise.resolve(
        host.answers.shift()
          ?? host.answer ?? {
            ok: true,
            rolls: formulas.map((formula) => ({
              formula,
              total: formula.length,
              dice: [],
              serverRollIds: [`id:${formula}`],
            })),
          },
      );
    },
    parseAndRoll: () => assert.fail('бросок мимо сервера'),
  };
}

beforeEach(() => {
  Object.assign(host, {
    requests: [],
    toasts: [],
    pauses: [],
    answers: [],
    answer: undefined,
    store: createServerStore(),
  });
});

describe('бросок на сервере', () => {
  it('броски одного тика уходят одной просьбой и возвращаются по местам', async () => {
    const rolls = await Promise.all([
      rollOnServer('1к20', 'Атака'),
      rollOnServer('1к8+3', 'Атака'),
    ]);

    assert.deepEqual(host.requests, [
      { formulas: ['1к20', '1к8+3'], label: 'Атака' },
    ]);

    assert.deepEqual(
      rolls.map((roll) => roll.formula),
      ['1к20', '1к8+3'],
    );
  });

  it('спасброски области — одна просьба, хотя подпись у каждой цели своя', async () => {
    await Promise.all([
      rollOnServer('1к20', 'Спасбросок — Арт'),
      rollOnServer('1к20+2', 'Спасбросок — Боб'),
      rollOnServer('1к20', 'Спасбросок — Арт'),
    ]);

    assert.deepEqual(host.requests, [
      {
        formulas: ['1к20', '1к20+2', '1к20'],
        label: 'Спасбросок — Арт; Спасбросок — Боб',
      },
    ]);
  });

  it('больше двадцати формул — несколько просьб, подпись — не длиннее предела', async () => {
    await Promise.all(
      Array.from({ length: 45 }, (_unused, index) =>
        rollOnServer('1к20', `Спасбросок цели номер ${index}`),
      ),
    );

    assert.deepEqual(
      host.requests.map(({ formulas }) => formulas.length),
      [20, 20, 5],
    );

    assert.ok(host.requests.every(({ label }) => label.length <= 120));
  });

  it('отказ сервера — одно уведомление на просьбу и ошибка каждому броску', async () => {
    host.answer = { ok: false, reason: 'Броски запрещены' };

    const outcomes = await Promise.allSettled([
      rollOnServer('1к20'),
      rollOnServer('1к6'),
    ]);

    assert.ok(
      outcomes.every(({ reason }) => reason instanceof RollRefusedError),
    );

    assert.equal(host.toasts.length, 1);
    assert.equal(host.toasts[0].description, 'Броски запрещены');
  });

  it('оплаченный бросок после отказа повторяется сам — с понятным уведомлением', async () => {
    host.answers = [{ ok: false, reason: 'Слишком часто' }];

    const roll = await retryRefusedRoll(() => rollOnServer('1к8', 'Кара'));

    assert.equal(roll.formula, '1к8');
    assert.equal(host.requests.length, 2);
    assert.equal(host.pauses.length, 1);

    assert.deepEqual(
      host.toasts.map(({ title }) => title),
      ['Бросок не состоялся', 'Повторяем бросок'],
    );
  });

  it('повторы не бесконечны, а чужая ошибка не повторяется', async () => {
    host.answer = { ok: false, reason: 'Броски запрещены' };

    await assert.rejects(
      retryRefusedRoll(() => rollOnServer('1к8')),
      RollRefusedError,
    );

    assert.equal(host.requests.length, 4);

    let calls = 0;

    await assert.rejects(
      retryRefusedRoll(() => {
        calls += 1;

        return Promise.reject(new Error('сломалось'));
      }),
      /сломалось/u,
    );

    assert.equal(calls, 1);
  });

  it('после отказа на уроне попадание не перебрасывается', async () => {
    const rolls = createResumableRolls((formula) => rollOnServer(formula));
    const first = rolls.start();

    assert.equal(rolls.hasResults(), false);

    const attack = await first('1к20');

    host.answers = [{ ok: false, reason: 'Слишком часто' }];
    await assert.rejects(first('1к8'), RollRefusedError);
    assert.equal(rolls.hasResults(), true);

    const second = rolls.start();

    assert.equal(await second('1к20'), attack);
    assert.equal((await second('1к8')).formula, '1к8');

    assert.deepEqual(
      host.requests.map(({ formulas }) => formulas),
      [['1к20'], ['1к8'], ['1к8']],
    );
  });

  it('формула на том же месте сменилась — прежний бросок не о ней', async () => {
    const rolls = createResumableRolls((formula) => rollOnServer(formula));

    await rolls.start()('4 + 1к8');

    const again = rolls.start();

    assert.equal((await again('12 + 1к8')).formula, '12 + 1к8');
    assert.equal(host.requests.length, 2);
  });

  it('негодная формула срывает только себя', async () => {
    const [broken, valid] = await Promise.allSettled([
      rollOnServer('мусор'),
      rollOnServer('1к6'),
    ]);

    assert.equal(broken.status, 'rejected');
    assert.equal(valid.status, 'fulfilled');
    assert.deepEqual(host.requests[0].formulas, ['1к6']);
  });

  it('приложение без серверного броска бросает у себя, как раньше', async () => {
    host.store = { parseAndRoll: (formula) => ({ formula, total: 3 }) };

    assert.deepEqual(await rollOnServer('1к6'), { formula: '1к6', total: 3 });
    assert.deepEqual(host.requests, []);
  });

  it('карточка называет отметки всех своих бросков без повторов', () => {
    assert.deepEqual(
      pickServerRollIds([
        { serverRollIds: ['a', 'b'] },
        undefined,
        {},
        { serverRollIds: ['b', 'c'] },
      ]),
      { serverRollIds: ['a', 'b', 'c'] },
    );

    assert.deepEqual(pickServerRollIds([{}]), {});
  });

  it('больше ста отметок: лишние досылаются отдельными строками', () => {
    const carriers = Array.from({ length: 250 }, (_unused, index) => ({
      serverRollIds: [`id-${index}`],
    }));

    const sent = [];

    sendExtraRollCards('Град', carriers, (content, marks) =>
      sent.push({ content, ids: marks.serverRollIds }),
    );

    assert.equal(pickServerRollIds(carriers).serverRollIds.length, 100);

    assert.deepEqual(
      sent.map(({ content, ids }) => [content, ids.length, ids[0]]),
      [
        ['Град: кубики', 100, 'id-100'],
        ['Град: кубики', 50, 'id-200'],
      ],
    );
  });
});

it('клиент системы не бросает кубики мимо сервера', async () => {
  const clientRoot = join(systemRoot, 'src/client');

  const files = (await readdir(clientRoot, { recursive: true })).filter(
    (file) => /\.(?:ts|vue)$/u.test(file) && !file.endsWith('serverRolls.ts'),
  );

  const offenders = [];

  for (const file of files) {
    if (
      /\bparseAndRoll\(/u.test(await readFile(join(clientRoot, file), 'utf8'))
    ) {
      offenders.push(file);
    }
  }

  assert.deepEqual(offenders, [], 'бросайте через `rollOnServer`');
});

/** Сколько ждать разбора всех исходников: их сотни */
const SOURCE_SCAN_TIMEOUT_MS = 60_000;

/** Функции движка, которым клиент отдаёт уже выпавшее: номер аргумента с ним */
const READY_DICE_ARGUMENTS = {
  chooseCreatureActionDamage: 3,
  rollCastFailChance: 2,
  rollRandomEffectVariants: 2,
  settleEffectPay: 5,
  triggerChanceHolds: 2,
  stampApplyTimeFormulas: 2,
  withInitializedDuration: 2,
  pickRolledDamageType: 2,
  // Второй аргумент — типы, решённые заранее: и выбор человека, и кость
  settleDamageTypeChoices: 2,
  // Пятый аргумент — бросок на шанс, который делает сервер
  askRestTriggers: 5,
};

/** Функции, которые бросают кости только при условии, клиентом исключённом */
const SAFE_DICE_CALLS = {
  // Срабатывания с костями отданы серверу (`deferTriggers`)
  activateEffectOnEntity: ['src/client/composables/effectToggle.ts'],
  activateItemEffectOnEntity: ['src/client/composables/itemEffectToggle.ts'],
  applyActorRest: [
    'src/client/composables/restWorldTime.ts',
    'src/client/ui/actor/Dnd5eActorSheet.vue',
  ],
  applyShortRestWithHitDice: ['src/client/ui/actor/Dnd5eActorSheet.vue'],
  applyCreatureRest: ['src/client/ui/creature/CreatureSheet.vue'],
  // Срабатывания с шансом и костями в клиентский список не попадают
  runAttackRollTriggers: ['src/client/composables/useEffectTriggerEvents.ts'],
  runSpellCastTriggers: ['src/client/composables/useEffectTriggerEvents.ts'],
  // Формула без костей — арифметика (`toRollableFormula` ответил `null`)
  rollDamageFormula: ['src/client/composables/serverDice.ts'],
  // Срок и сохранённый бросок посчитаны до наложения (`applyTimeRolls.ts`)
  applyEffectsToEntity: ['src/client/composables/spellEffectTargeting.ts'],
  // Каст, применение умения и действие существа бросают их заранее
  // (`completeWithApplyTimeRolls`)
  withInitializedDuration: ['src/client/composables/spellResolutionShared.ts'],
  // Метка концентрации: ни срока формулой, ни сохранённого броска у неё нет
  buildConcentrationEffect: ['src/client/composables/spellCastCompletion.ts'],
  // Считают прибавку без костей у уже брошенной части урона
  buildSingleTargetDamageRecord: ['src/client/ui/actor/DiceRollModal.vue'],
  describeDamagePartRoll: ['src/client/composables/useSpellDamageWithParts.ts'],
  withRerolledDamage: ['src/client/composables/attackDamageActions.ts'],
};

it(
  'клиент системы не бросает кости движка в браузере',
  () => {
    const offenders = listClientDiceCalls().filter(
      ({ file, name, argumentCount }) =>
        !(argumentCount >= READY_DICE_ARGUMENTS[name])
        && !SAFE_DICE_CALLS[name]?.includes(file),
    );

    assert.deepEqual(
      [...new Set(offenders.map(({ file, name }) => `${file}: ${name}`))],
      [],
      'бросьте кости на сервере и отдайте движку выпавшее (`serverDice.ts`)',
    );
  },
  SOURCE_SCAN_TIMEOUT_MS,
);
