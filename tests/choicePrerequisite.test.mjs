import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { loadClientModules } from './helpers/clientModules.mjs';

const { choicePrerequisiteText } = await loadClientModules(
  `export { choicePrerequisiteText } from './src/client/ui/actor/utils/choicePrerequisite';`,
  {},
);

/**
 * Требования воззваний приходят с сайта вместе с подписью и ссылками, а окно
 * выбора показывает их простым текстом со своей подписью.
 */

describe('текст требований варианта', () => {
  it('ссылка остаётся подписью, а подпись «Требования» не двоится', () => {
    assert.equal(
      choicePrerequisiteText(
        'Требования: уровень колдуна 2+, урон при [броске атаки](https://new.ttg.club/glossary/attack-roll-phb)',
      ),
      'уровень колдуна 2+, урон при броске атаки',
    );
  });

  it('узнаёт единственное число и пробел в начале', () => {
    assert.equal(
      choicePrerequisiteText(' Требование: 9-ый уровень или выше'),
      '9-ый уровень или выше',
    );
  });

  it('квадратные скобки без ссылки и текст без подписи не трогает', () => {
    const text = '9-ый уровень, воззвание Договор Легиона [Pact of the Legion]';

    assert.equal(choicePrerequisiteText(text), text);
  });

  it('пустые требования не показываются', () => {
    assert.equal(choicePrerequisiteText(undefined), undefined);
    assert.equal(choicePrerequisiteText('Требования: '), undefined);
  });
});
