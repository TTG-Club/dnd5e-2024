import assert from 'node:assert/strict';

import { it } from 'vitest';

import { loadEngineBundle } from './helpers/engineBundle.mjs';
import { loadHandler } from './helpers/sourceHandler.mjs';

/**
 * Быстрые шаблоны эффектов области — заготовки для мастера: если флаг в
 * шаблоне переименовали или убрали из движка, кнопка продолжит добавлять
 * эффект, который ничего не делает. Тест сверяет шаблоны с движком.
 */

const engine = await loadEngineBundle(
  [
    'export {',
    '  DEFAULT_EFFECT_CHANGE_PRIORITY,',
    '  EFFECT_TARGET_SUGGESTIONS,',
    '  EFFECT_FLAG_LABELS,',
    "} from './src/engine/activeEffectTypes.ts';",
  ].join('\n'),
);

/** Наибольшая длина подписи кнопки, которую принимает ядро */
const LABEL_MAX_LENGTH = 40;

/** Сколько шаблонов ядро показывает в окне области */
const TEMPLATES_MAX_COUNT = 24;

/** Цена клетки труднопроходимой местности в шаблоне */
const DIFFICULT_TERRAIN_COST = '2';

const templates = await loadHandler(
  'src/client/ui/effect/areaEffectTemplates.ts',
  'AREA_EFFECT_TEMPLATE_SOURCES',
  {
    DIFFICULT_TERRAIN_COST,
    DEFAULT_EFFECT_CHANGE_PRIORITY: engine.DEFAULT_EFFECT_CHANGE_PRIORITY,
  },
);

it('каждый флаг шаблона известен движку', () => {
  for (const template of templates) {
    for (const flag of template.flags ?? []) {
      assert.ok(
        flag in engine.EFFECT_FLAG_LABELS,
        `шаблон «${template.label}»: движок не знает флаг ${flag}`,
      );
    }
  }
});

/** Ключи модификаторов, которые движок предлагает в окне эффекта */
const knownChangeKeys = new Set(
  engine.EFFECT_TARGET_SUGGESTIONS.map((suggestion) => suggestion.value),
);

it('каждый модификатор шаблона известен движку', () => {
  for (const template of templates) {
    for (const change of template.changes ?? []) {
      assert.ok(
        knownChangeKeys.has(change.key),
        `шаблон «${template.label}»: движок не знает ключ ${change.key}`,
      );
    }
  }
});

it('шаблон не пустой: в нём есть флаг или модификатор', () => {
  for (const template of templates) {
    const size =
      (template.flags?.length ?? 0) + (template.changes?.length ?? 0);

    assert.ok(size > 0, `шаблон «${template.label}» ничего не делает`);
  }
});

it('шаблоны проходят проверку ядра: свой ключ, короткая подпись, не больше предела', () => {
  const ids = templates.map((template) => template.id);

  assert.equal(new Set(ids).size, ids.length, 'ключи шаблонов повторяются');
  assert.ok(templates.length <= TEMPLATES_MAX_COUNT);

  for (const template of templates) {
    assert.ok(template.label.length > 0);

    assert.ok(
      template.label.length <= LABEL_MAX_LENGTH,
      `подпись «${template.label}» длиннее ${LABEL_MAX_LENGTH} знаков`,
    );
  }
});
