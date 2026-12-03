import assert from 'node:assert/strict';

import { describe, it } from 'vitest';

import {
  change,
  createActor,
  createEffect,
  engine,
} from './scenarios/_fixtures.mjs';

/**
 * Снятие эффектов и максимум хитов: текущие хиты опускаются, только когда
 * снятый эффект поднимал максимум; пока список эффектов тот же, хиты не
 * трогаются. Ядро зовёт снятие по сроку у каждой сущности мира на каждой
 * границе хода, поэтому сущность без перемен обязана выходить без пересчёта.
 */

/** Максимум хитов листа */
const SHEET_MAX = 20;

/** Прибавка «Подмоги» к максимуму */
const AID_BONUS = 5;

/**
 * Персонаж с заданными хитами и эффектами.
 *
 * @param {number} current - текущие хиты
 * @param {object[]} activeEffects - эффекты
 * @returns {object} персонаж
 */
function heroWith(current, activeEffects) {
  const hero = createActor({ activeEffects });

  hero.system.hitPoints = {
    ...hero.system.hitPoints,
    current,
    max: SHEET_MAX,
    temp: 0,
  };

  return hero;
}

/**
 * «Подмога»: +5 к максимуму хитов.
 *
 * @returns {object} эффект
 */
function aidEffect() {
  return createEffect('Подмога', {
    changes: [change('hitPoints.max', String(AID_BONUS))],
  });
}

describe('снятие эффектов и максимум хитов', () => {
  it('снятый эффект поднимал максимум — хиты опускаются до нового', () => {
    const hero = heroWith(SHEET_MAX + AID_BONUS, [aidEffect()]);

    const changed = engine.removeEffectsWithinMaxHp(hero, (carrier) => {
      carrier.activeEffects = [];

      return true;
    });

    assert.equal(changed, true);
    assert.equal(engine.resolveEntityCurrentHp(hero), SHEET_MAX);
    assert.equal(engine.resolveEntityMaxHp(hero), SHEET_MAX);
  });

  it('снят эффект без прибавки к максимуму — хиты те же', () => {
    const hero = heroWith(SHEET_MAX + AID_BONUS, [
      aidEffect(),
      createEffect('Метка', {}),
    ]);

    const changed = engine.removeEffectsWithinMaxHp(hero, (carrier) => {
      carrier.activeEffects = carrier.activeEffects.filter(
        (effect) => effect.name !== 'Метка',
      );

      return true;
    });

    assert.equal(changed, true);
    assert.equal(engine.resolveEntityCurrentHp(hero), SHEET_MAX + AID_BONUS);
  });

  it('снимать нечего — сущность не меняется и ответ «не изменилась»', () => {
    const hero = heroWith(SHEET_MAX + AID_BONUS, [aidEffect()]);
    const effectsBefore = hero.activeEffects;

    const changed = engine.removeEffectsWithinMaxHp(hero, () => false);

    assert.equal(changed, false);
    assert.equal(hero.activeEffects, effectsBefore);
    assert.equal(engine.resolveEntityCurrentHp(hero), SHEET_MAX + AID_BONUS);
  });

  it('хиты выше максимума по другой причине не трогаются, пока эффекты те же', () => {
    // Мастер вписал хиты руками выше максимума: снятие по сроку их не правит
    const hero = heroWith(SHEET_MAX + AID_BONUS, []);

    const changed = engine.removeEffectsWithinMaxHp(hero, () => true);

    assert.equal(changed, true);
    assert.equal(engine.resolveEntityCurrentHp(hero), SHEET_MAX + AID_BONUS);
  });

  it('эффект заменён копией с тем же вкладом — максимум не упал, хиты те же', () => {
    const hero = heroWith(SHEET_MAX + AID_BONUS, [aidEffect()]);

    const changed = engine.removeEffectsWithinMaxHp(hero, (carrier) => {
      // Так тикает срок: эффект пересоздаётся, а не правится на месте
      carrier.activeEffects = carrier.activeEffects.map((effect) => ({
        ...effect,
      }));

      return true;
    });

    assert.equal(changed, true);
    assert.equal(engine.resolveEntityCurrentHp(hero), SHEET_MAX + AID_BONUS);
  });
});
