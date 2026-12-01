import assert from 'node:assert/strict';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';
import { describe, it } from 'vitest';

/**
 * Закрытие окна спасброска: своё окно без запроса — отказ по цели, и только
 * после подтверждения; окно по запросу — возврат к карточке; явные кнопки и
 * другие броски — как раньше.
 */

const systemRoot = fileURLToPath(new URL('../', import.meta.url));

const bundle = await build({
  entryPoints: [join(systemRoot, 'src/client/composables/saveWindowClose.ts')],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
});

const close = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`
);

/** Окно спасброска, ещё не брошенное, без подтверждения на экране */
const OPEN = {
  confirmRequired: true,
  hasRolled: false,
  closeAccepted: false,
  confirming: false,
};

describe('что значит закрыть окно спасброска', () => {
  it('своё окно — отказ после подтверждения, окно по запросу — возврат к карточке', () => {
    assert.equal(
      close.resolveSaveWindowCloseMeaning('own'),
      'declineAfterConfirm',
    );

    assert.equal(close.resolveSaveWindowCloseMeaning('request'), 'keepRequest');
  });
});

describe('попытка закрыть окно броска', () => {
  it('крестик или Escape на своём окне — подтверждение', () => {
    assert.equal(close.resolveRollWindowCloseStep(OPEN), 'askConfirm');
  });

  it('на открытом подтверждении Escape — вернуться к броску', () => {
    assert.equal(
      close.resolveRollWindowCloseStep({ ...OPEN, confirming: true }),
      'backToRoll',
    );
  });

  it('подтверждённый отказ и явная кнопка «Отказаться» закрывают сразу', () => {
    assert.equal(
      close.resolveRollWindowCloseStep({ ...OPEN, closeAccepted: true }),
      'close',
    );
  });

  it('после броска окно закрывается без вопроса', () => {
    assert.equal(
      close.resolveRollWindowCloseStep({ ...OPEN, hasRolled: true }),
      'close',
    );
  });

  it('окно атаки, проверки, урона и окно по запросу — как раньше', () => {
    assert.equal(
      close.resolveRollWindowCloseStep({ ...OPEN, confirmRequired: false }),
      'close',
    );
  });
});
