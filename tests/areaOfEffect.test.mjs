/**
 * Область заклинания и действия существа: что форма правки показывает и что
 * сохраняет. Высота бывает у цилиндра, стены и куба; фигура говорит, чем был
 * круг, — сайт отдаёт кругом и сферу, и цилиндр, и эманацию.
 */
import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import { engine } from './scenarios/_fixtures.mjs';

describe('область заклинания: форма, высота, фигура', () => {
  /**
   * Поля формы правки.
   *
   * @param {object} overrides - отличия
   * @returns {object} поля
   */
  const draftOf = (overrides) => ({
    shape: 'circle',
    size: 20,
    width: 5,
    height: undefined,
    unit: 'ft',
    ...overrides,
  });

  it('круг с сайта: цилиндр открывается цилиндром, сфера и старая запись — кругом', () => {
    const round = { shape: 'circle' };

    assert.equal(
      engine.resolveAreaShape({ ...round, figure: 'cylinder' }),
      'cylinder',
    );

    assert.equal(engine.resolveAreaShape({ ...round, height: 40 }), 'cylinder');

    for (const figure of ['sphere', 'emanation', undefined]) {
      assert.equal(engine.resolveAreaShape({ ...round, figure }), 'circle');
    }

    assert.equal(engine.resolveAreaShape({ shape: 'ray', height: 20 }), 'ray');
  });

  it('у формы остаются только её поля', () => {
    const filled = { width: 5, height: 40 };

    assert.deepEqual(engine.buildAreaOfEffect(draftOf(filled)), {
      shape: 'circle',
      size: 20,
      figure: 'sphere',
      unit: 'ft',
    });

    assert.deepEqual(
      engine.buildAreaOfEffect(draftOf({ ...filled, shape: 'cylinder' })),
      { shape: 'cylinder', size: 20, height: 40, unit: 'ft' },
    );

    assert.deepEqual(
      engine.buildAreaOfEffect(draftOf({ ...filled, shape: 'ray' })),
      { shape: 'ray', size: 20, width: 5, height: 40, unit: 'ft' },
    );

    assert.deepEqual(
      engine.buildAreaOfEffect(draftOf({ ...filled, shape: 'cone' })),
      { shape: 'cone', size: 20, unit: 'ft' },
    );
  });

  it('ноль — высота «только по земле», пустое поле — высоты нет', () => {
    for (const shape of ['rect', 'cylinder', 'ray']) {
      const areaOf = (height) =>
        engine.buildAreaOfEffect(draftOf({ shape, height }));

      assert.equal(areaOf(0).height, 0, shape);
      assert.equal('height' in areaOf(undefined), false, shape);
    }
  });

  it('«Землетрясение»: круг на земле переживает открытие и сохранение формы', () => {
    const loaded = {
      shape: 'circle',
      size: 100,
      height: 0,
      unit: 'ft',
      figure: 'cylinder',
    };

    assert.deepEqual(
      engine.buildAreaOfEffect(
        draftOf({
          shape: engine.resolveAreaShape(loaded),
          size: loaded.size,
          height: loaded.height,
        }),
        loaded,
      ),
      { shape: 'cylinder', size: 100, height: 0, unit: 'ft' },
    );
  });

  it('фигура круга не меняется, пока не сменили форму', () => {
    const figureOf = (previous) =>
      engine.buildAreaOfEffect(draftOf({}), previous).figure;

    const round = { shape: 'circle', size: 20, unit: 'ft' };

    assert.equal(figureOf({ ...round, figure: 'emanation' }), 'emanation');
    // Неизвестный круг мог быть цилиндром: сферой его молча не называем
    assert.equal(figureOf(round), undefined);
    assert.equal(figureOf({ ...round, figure: 'cylinder' }), 'sphere');
    assert.equal(figureOf({ ...round, shape: 'cone' }), 'sphere');
  });
});
