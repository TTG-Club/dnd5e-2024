import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

import { build } from 'esbuild';

import { hostSharedEntry, systemRoot } from './engineBundle.mjs';

/** Подмены модулей по id загрузки: бандл читает их через `globalThis` */
const loads = new Map();

globalThis.clientModuleStubs = loads;

/**
 * Собирает настоящие модули клиента вместе с движком, подменяя приложение и
 * названные модули системы. Экспорт подмены читается в момент обращения: тест
 * может поменять его после загрузки.
 *
 * @param {string} contents - экспорты проверяемых модулей
 * @param {Record<string, object>} stubs - окончание пути модуля → его экспорты;
 *   модули приложения (`@/…`) без подмены пусты
 * @returns {Promise<Record<string, unknown>>} экспорты собранного модуля
 */
export async function loadClientModules(contents, stubs) {
  const loadId = randomUUID();

  loads.set(loadId, stubs);

  const bundle = await build({
    stdin: {
      contents,
      resolveDir: systemRoot,
      sourcefile: 'client-test-entry.ts',
      loader: 'ts',
    },
    plugins: [
      {
        name: 'client-host',
        setup(pluginBuild) {
          pluginBuild.onResolve({ filter: /.*/ }, ({ path }) => {
            if (path === '@vtt/shared/system/dnd.js') {
              return { path: join(systemRoot, 'src/engine/index.ts') };
            }

            const stubbed = Object.keys(stubs).find((name) =>
              path.endsWith(name),
            );

            const isHost = /^@\/|^@nuxt\/|^@vueuse\/|^pinia$|\.vue$/u.test(
              path,
            );

            return stubbed !== undefined || isHost
              ? { path: stubbed ?? path, namespace: 'stub' }
              : undefined;
          });

          // Экспорты — в прототипе: сборщик переносит на свой объект только
          // собственные поля, а за остальными обращается к прототипу
          pluginBuild.onLoad({ filter: /.*/, namespace: 'stub' }, (module) => ({
            contents: `
              const stubs = globalThis.clientModuleStubs.get('${loadId}');
              module.exports = Object.create(new Proxy({}, {
                get: (_target, name) =>
                  name === '__esModule' || stubs[${JSON.stringify(module.path)}]?.[name],
              }));
            `,
            loader: 'js',
          }));
        },
      },
    ],
    alias: { '@vtt/shared': hostSharedEntry },
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    target: 'node20',
  });

  return import(
    `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`
  );
}

/** Отказ сервера бросать — для ветвей, которые узнают его по классу */
class RollRefusedError extends Error {
  name = 'RollRefusedError';
}

/**
 * Двойник `rollOnServer`: кости выпадают по списку, у каждого броска своя
 * отметка, ответ приходит промисом — как в приложении.
 *
 * @param {number[]} values - что выпадет по порядку, по одной кости
 * @returns {{ exports: object, requests: object[] }} экспорты модуля
 *   `serverRolls` и журнал просьб
 */
export function createServerRolls(values) {
  const requests = [];

  const pickServerRollIds = (carriers) => {
    const serverRollIds = [
      ...new Set([...carriers].flatMap((entry) => entry?.serverRollIds ?? [])),
    ];

    return serverRollIds.length > 0 ? { serverRollIds } : {};
  };

  const rollOnServer = (formula, label) => {
    requests.push({ formula, label });

    const id = `roll_${requests.length}`;

    const [, count, sides, flat] = /^(\d+)к(\d+)([+-]\d+)?$/u.exec(formula);

    const rolled = Array.from({ length: Number(count) }, () => values.shift());

    return Promise.resolve({
      formula,
      total: rolled.reduce((sum, value) => sum + value, Number(flat ?? 0)),
      dice: [{ count: Number(count), sides: Number(sides), values: rolled }],
      details: '',
      serverRollIds: [id],
    });
  };

  return {
    requests,
    exports: {
      RollRefusedError,
      rollOnServer,
      pickServerRollIds,
      retryRefusedRoll: (roll) => roll(),
      runRollAction: (action) => {
        void action;
      },
      reportRollFailure: (error) => {
        throw error;
      },
    },
  };
}

/** Ждёт, пока отработают промисы действия. */
export function settled() {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}
