import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { loadEngineBundle } from './helpers/engineBundle.mjs';

const miss = await loadEngineBundle(
  "export * from './src/client/composables/saveRequestMiss.ts';",
);

const escape = await loadEngineBundle(
  "export * from './src/client/ui/actor/nestedLayerEscape.ts';",
);

/**
 * Цель без результата спасброска не выпадает молча: причина разобрана явно,
 * и каждая (кроме явного отказа — у него своя строка) пишет строку в чат.
 */
describe('исход запроса спасброска без результата', () => {
  it('ответ — разобрать его', () => {
    assert.deepEqual(
      miss.resolveSaveRequestOutcomeStep(
        { status: 'answered', result: { total: 12 }, respondedByUserId: 'p1' },
        'owners',
      ),
      { step: 'answer', answer: { total: 12 } },
    );
  });

  it('снятый запрос и истёкший срок — результата нет, причина своя', () => {
    assert.deepEqual(
      miss.resolveSaveRequestOutcomeStep({ status: 'declined' }, 'owners'),
      { step: 'miss', reason: 'withdrawn' },
    );

    assert.deepEqual(
      miss.resolveSaveRequestOutcomeStep({ status: 'timeout' }, 'gm'),
      { step: 'miss', reason: 'timeout' },
    );
  });

  it('за мастера некому ответить — результата нет; у владельцев — свой бросок', () => {
    assert.deepEqual(
      miss.resolveSaveRequestOutcomeStep({ status: 'noRecipient' }, 'gm'),
      { step: 'miss', reason: 'noRecipient' },
    );

    assert.deepEqual(
      miss.resolveSaveRequestOutcomeStep({ status: 'noRecipient' }, 'owners'),
      { step: 'rollLocally' },
    );

    assert.deepEqual(
      miss.resolveSaveRequestOutcomeStep(
        { status: 'rejected', reason: 'нет права' },
        'gm',
      ),
      { step: 'miss', reason: 'rejected' },
    );
  });

  it('у каждой причины своя строка в чат с именем цели', () => {
    const reasons = [
      'withdrawn',
      'timeout',
      'unreadable',
      'noRecipient',
      'rejected',
    ];

    const lines = reasons.map((reason) =>
      miss.formatSaveMissLine('Неизвестный', reason),
    );

    assert.equal(new Set(lines).size, reasons.length);

    for (const line of lines) {
      assert.match(line, /^Неизвестный: .+ — эффект не применён$/u);
    }

    assert.equal(
      miss.formatSaveMissLine('Арт', 'timeout'),
      'Арт: ответа на спасбросок нет — эффект не применён',
    );
  });
});

describe('escape во вложенном списке окна броска', () => {
  /** Элемент-двойник: `closest` ищет по заданным признакам */
  class FakeElement {
    /**
     * @param {string[]} matchingSelectors - признаки, которые есть у предков
     */
    constructor(matchingSelectors) {
      this.matchingSelectors = matchingSelectors;
    }

    /**
     * @param {string} selector - список признаков через запятую
     * @returns {FakeElement | null} предок с признаком
     */
    closest(selector) {
      return selector
        .split(', ')
        .some((part) => this.matchingSelectors.includes(part))
        ? this
        : null;
    }
  }

  it('фокус в открытом списке — Escape принадлежит списку', () => {
    const original = globalThis.Element;

    globalThis.Element = FakeElement;

    try {
      assert.equal(
        escape.isEscapeInNestedLayer(new FakeElement(['[role="listbox"]'])),
        true,
      );

      assert.equal(
        escape.isEscapeInNestedLayer(
          new FakeElement(['[aria-haspopup][aria-expanded="true"]']),
        ),
        true,
      );

      // Обычная кнопка окна — Escape окна
      assert.equal(escape.isEscapeInNestedLayer(new FakeElement([])), false);
      assert.equal(escape.isEscapeInNestedLayer(null), false);
    } finally {
      globalThis.Element = original;
    }
  });
});
