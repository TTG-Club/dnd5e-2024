import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { copyManifestAndData } from '../scripts/lib/distAssets.mjs';
import { listClientSources, toSystemPath } from './helpers/clientSources.mjs';
import { loadEngineBundle, systemRoot } from './helpers/engineBundle.mjs';

/**
 * Манифест системы глазами приложения: какие разделы будут в мире и доезжает
 * ли список до собранной папки.
 *
 * Список в манифесте полный: пропавшая из него строка молча убирает раздел у
 * игроков, а лишняя — показывает то, чего в мире D&D быть не должно. Разбирает
 * список настоящий код приложения из соседнего чекаута.
 */

const host = await loadEngineBundle(`
  export {
    DECLARED_WORLD_FEATURES,
    resolveWorldFeatures,
  } from '../vttg/packages/shared/src/worldFeatures.ts';
  export { compareVersions } from '@vtt/shared';
  export { getWsEventFeature } from '../vttg/packages/server/src/core/wsEventFeatures.ts';
`);

const manifest = JSON.parse(
  readFileSync(path.join(systemRoot, 'system.json'), 'utf-8'),
);

/** Имя события сокета в кавычках: `'items:create'` */
const SOCKET_EVENT_PATTERN = /'([a-z][a-z-]*:[a-z][a-z-]*)'/gu;

describe('разделы мира', () => {
  it('приложение принимает список целиком, без замечаний', () => {
    const { features, warnings } = host.resolveWorldFeatures(manifest, []);

    expect(warnings).toEqual([]);
    expect([...features].sort()).toEqual([...manifest.features].sort());
  });

  it('явный список не меняет мир: разделы те же, что без него', () => {
    const { features: legacyFeatures } = host.resolveWorldFeatures(
      { id: manifest.id },
      [],
    );

    expect(host.resolveWorldFeatures(manifest, []).features).toEqual(
      legacyFeatures,
    );
  });

  it('карт, таблиц, зон, связанных фишек и переброса в мире D&D нет', () => {
    const declaredOnly = host.DECLARED_WORLD_FEATURES.filter((feature) =>
      manifest.features.includes(feature),
    );

    expect(declaredOnly).toEqual([]);
  });

  it('раздел, в который клиент системы пишет сам, объявлен', () => {
    const usedFeatures = new Map();

    for (const sourcePath of listClientSources()) {
      const source = readFileSync(sourcePath, 'utf-8');

      for (const [, event] of source.matchAll(SOCKET_EVENT_PATTERN)) {
        const feature = host.getWsEventFeature(event);

        if (feature) {
          usedFeatures.set(feature, `${event} — ${toSystemPath(sourcePath)}`);
        }
      }
    }

    // Пустая находка значила бы, что сверка перестала видеть события
    expect(usedFeatures.size).toBeGreaterThan(0);

    const undeclared = [...usedFeatures].filter(
      ([feature]) => !manifest.features.includes(feature),
    );

    expect(undeclared).toEqual([]);
  });
});

describe('совместимость', () => {
  it('проверенная версия приложения не ниже минимальной', () => {
    const { minimum, verified } = manifest.compatibility;

    expect(host.compareVersions(verified, minimum)).toBeGreaterThanOrEqual(0);
  });
});

describe('сборка', () => {
  it('разделы доезжают до манифеста собранной папки', () => {
    const dist = mkdtempSync(path.join(tmpdir(), 'dnd5e-manifest-'));

    writeFileSync(path.join(dist, 'client.js'), '');
    writeFileSync(path.join(dist, 'index.js'), '');

    copyManifestAndData(systemRoot, dist);

    const built = JSON.parse(
      readFileSync(path.join(dist, 'system.json'), 'utf-8'),
    );

    expect(built.features).toEqual(manifest.features);
    expect(built.hostContract.version).toBeTruthy();
  });
});
