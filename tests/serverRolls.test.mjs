import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';
import { beforeEach, describe, it } from 'vitest';

/**
 * Кубики системы бросает сервер. Проверяется, что броски одного тика уходят
 * одной просьбой, отказ виден человеку один раз, а мимо сервера бросить нельзя.
 */

const systemRoot = fileURLToPath(new URL('../', import.meta.url));

/** Приложение глазами помощника: стор кубиков и уведомления */
const host = { requests: [], toasts: [], answer: undefined };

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
          { filter: /diceRollerStore$|systemToastStore$/ },
          (request) => ({
            path: request.path,
            namespace: 'host',
          }),
        );

        builder.onLoad({ filter: /.*/, namespace: 'host' }, () => ({
          contents: `
            const host = globalThis.serverRollsTestHost;
            export const useDiceRollerStore = () => host.store;
            export const useSystemToastStore = () => ({
              add: (toast) => host.toasts.push(toast),
            });
          `,
        }));
      },
    },
  ],
});

const { pickServerRollIds, RollRefusedError, rollOnServer } = await import(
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
        host.answer ?? {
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

  it('у каждой подписи своя просьба, больше двадцати формул — несколько', async () => {
    await Promise.all([
      rollOnServer('1к4', 'Урон'),
      ...Array.from({ length: 45 }, () => rollOnServer('1к20', 'Спасбросок')),
    ]);

    assert.deepEqual(
      host.requests.map(({ label, formulas }) => [label, formulas.length]),
      [
        ['Урон', 1],
        ['Спасбросок', 20],
        ['Спасбросок', 20],
        ['Спасбросок', 5],
      ],
    );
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
