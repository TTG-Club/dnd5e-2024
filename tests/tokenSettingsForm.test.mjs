import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { loadClientModules } from './helpers/clientModules.mjs';
import { createActor, createCreature } from './scenarios/_fixtures.mjs';

/**
 * Поля особых чувств в окне настроек: что читается из сущности и что уходит в
 * запись. Чувства существа с сайта остаются строкой статблока, пока их не
 * поправили руками.
 */

/**
 * Форма настроек токена настоящим модулем клиента.
 *
 * @param {object} entity - персонаж или существо
 * @returns {Promise<object>} форма, уже прочитанная из сущности
 */
async function openForm(entity) {
  const { useTokenSettingsForm } = await loadClientModules(
    "export * from './src/client/composables/useTokenSettingsForm.ts';",
    {
      '@/core/tokenConsts': { TOKEN_SCALE_DEFAULT: 1 },
      './useTokenPreview': {
        TOKEN_TEXTURE_POSITION_DEFAULT: 0.5,
        TOKEN_TEXTURE_SCALE_DEFAULT: 1,
        TOKEN_TINT_DEFAULT: '#ffffff',
      },
      './worldDistance': {
        useWorldDistance: () => ({
          measure: { value: { small: 'ft', cell: 5 } },
        }),
      },
    },
  );

  const form = useTokenSettingsForm(() => entity);

  form.resetTokenForm();

  return form;
}

/** Летучая мышь с сайта */
function siteBat() {
  const bat = createCreature();

  bat.system = { ...bat.system, senses: 'слепое зрение 60 фт.' };

  return bat;
}

describe('особые чувства в окне настроек', () => {
  it('поля показывают чувства с сайта, а нетронутая форма ничего не пишет', async () => {
    const form = await openForm(siteBat());

    assert.equal(form.senseSettings.value.blindsight, 60);
    assert.equal(form.tokenFormChanged.value, false);
    assert.equal(form.buildSenseUpdate(), undefined);
  });

  it('поправленное уходит в запись целиком — строка больше не читается', async () => {
    const form = await openForm(siteBat());

    form.senseSettings.value = { ...form.senseSettings.value, truesight: 30 };

    assert.equal(form.tokenFormChanged.value, true);

    assert.deepEqual(form.buildSenseUpdate(), {
      blindsight: 60,
      truesight: 30,
      tremorsense: 0,
    });
  });

  it('у персонажа чувства вписываются и снимаются', async () => {
    const actor = createActor();

    actor.system = { ...actor.system, senseRanges: { blindsight: 10 } };

    const form = await openForm(actor);

    assert.equal(form.senseSettings.value.blindsight, 10);

    form.senseSettings.value = { ...form.senseSettings.value, blindsight: 0 };

    assert.equal(form.buildSenseUpdate().blindsight, 0);
  });
});
