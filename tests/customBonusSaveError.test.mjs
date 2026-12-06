import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { describe, it } from 'vitest';

import { listClientSources, toSystemPath } from './helpers/clientSources.mjs';
import { createActor, engine } from './scenarios/_fixtures.mjs';

/**
 * Свои бонусы с ошибкой в формуле не записываются ни в одном окне.
 *
 * Строка вида «формула», которая не разбирается, при следующем чтении записи
 * молча выпадает (`parseCustomBonuses`). Раньше «Применить» гасло только в
 * окне безоружного удара, а остальные окна сохраняли такую строку — и игрок
 * терял бонус, не узнав об этом. Проверка одна на всех
 * (`findCustomBonusSaveError`), а каждое окно с `CustomBonusRows` обязано по
 * ней гасить кнопку и показывать причину (`CustomBonusSaveError`).
 */

/** Компонент строк своих бонусов: его ставят окна */
const ROWS_TAG = '<CustomBonusRows';

/** Сам компонент строк и показ причины — не окна */
const NOT_WINDOWS = new Set([
  'src/client/ui/actor/CustomBonusRows.vue',
  'src/client/ui/actor/CustomBonusSaveError.vue',
]);

/**
 * Окна со своими бонусами на момент написания: навыки, спасброски, КД,
 * скорость, инициатива, ячейки, оружие, характеристики, мастерство,
 * заклинательство, подготовка, хиты существа, безоружный удар
 */
const KNOWN_WINDOW_COUNT = 13;

/** Пустая заготовка строки-формулы */
const FORMULA_ROW = {
  id: 'row',
  kind: 'formula',
  ability: 'strength',
  value: 0,
  label: 'Перчатки',
  formula: '@prof + 1',
};

/**
 * Строка-формула с заданной формулой.
 *
 * @param {string} formula - формула
 * @param {object} [extra] - прочие поля строки
 * @returns {object} свой бонус
 */
function formulaRow(formula, extra = {}) {
  return { ...FORMULA_ROW, formula, ...extra };
}

/**
 * Пережила ли строка запись и чтение.
 *
 * @param {object} row - свой бонус черновика
 * @returns {boolean} строка читается обратно
 */
function survivesStorage(row) {
  return (
    engine.parseCustomBonuses([engine.toStoredCustomBonus(row)]).length === 1
  );
}

describe('свои бонусы: общая проверка записи', () => {
  it('пустая формула — ошибка, и при чтении такая строка выпала бы', () => {
    const row = formulaRow('   ');

    assert.equal(
      engine.findCustomBonusSaveError([row]),
      `${engine.CUSTOM_BONUS_SAVE_ERROR_PREFIX} «Перчатки»: ${engine.CUSTOM_BONUS_FORMULA_ERRORS.empty}`,
    );

    assert.equal(survivesStorage(row), false);
  });

  it('невалидная формула и незнакомый токен — ошибка', () => {
    for (const formula of ['@prof +', '@str + 1', '@skill.nonsense']) {
      const row = formulaRow(formula);

      assert.notEqual(engine.getCustomBonusSaveError(row), undefined, formula);
      assert.notEqual(engine.findCustomBonusSaveError([row]), undefined);
      assert.equal(survivesStorage(row), false, formula);
    }
  });

  it('токен, недоступный в окне, записи не мешает: строка недействующая', () => {
    const actor = createActor();

    const skillWindow = engine.withCustomBonusScope(
      engine.buildWeaponCustomBonusContext(
        actor,
        engine.resolveActorStats(actor),
      ),
      'skill',
    );

    const row = formulaRow('@skill.athletics + @hp.max');

    assert.match(
      engine.getCustomBonusFormulaError(row.formula, skillWindow),
      /здесь не действует/u,
    );

    assert.equal(engine.isCustomBonusActive(skillWindow, row), false);
    assert.equal(engine.findCustomBonusSaveError([row]), undefined);
    assert.equal(survivesStorage(row), true);
  });

  it('верная формула и старые три вида — без ошибки', () => {
    const rows = [
      formulaRow('@prof + @mod.str'),
      { ...FORMULA_ROW, kind: 'flat', value: 2 },
      // Брошенная формула у старого вида ждёт возврата к «Формуле» и не мешает
      { ...FORMULA_ROW, kind: 'ability', formula: '@prof +' },
      { ...FORMULA_ROW, kind: 'proficiency', formula: undefined },
    ];

    assert.equal(engine.findCustomBonusSaveError(rows), undefined);

    for (const row of rows) {
      assert.equal(engine.getCustomBonusSaveError(row), undefined);
      assert.equal(survivesStorage(row), true);
    }
  });

  it('проверка идёт по всем спискам окна; пустая пометка — без кавычек', () => {
    const broken = formulaRow('1 +', { label: '  ' });

    assert.equal(
      engine.findCustomBonusSaveError([formulaRow('@prof')], [], [broken]),
      `${engine.CUSTOM_BONUS_SAVE_ERROR_PREFIX}: ${engine.getCustomBonusSaveError(broken)}`,
    );

    assert.equal(engine.findCustomBonusSaveError(), undefined);
  });
});

/**
 * Окна системы, где стоят строки своих бонусов.
 *
 * @returns {{ path: string, source: string }[]} путь от корня и текст
 */
function listBonusWindows() {
  return listClientSources()
    .map((absolute) => ({
      path: toSystemPath(absolute),
      source: readFileSync(absolute, 'utf8'),
    }))
    .filter(
      ({ path, source }) =>
        path.endsWith('.vue')
        && !NOT_WINDOWS.has(path)
        && source.includes(ROWS_TAG),
    );
}

/** Признак запрета записи, который отдаёт общий composable окон */
const SAVE_BLOCKED = 'isSaveBlocked';

/**
 * Гасит ли привязка `:disabled` кнопку по ошибке своих бонусов: прямо или
 * через вычисляемое значение, в теле которого стоит признак запрета.
 *
 * @param {string} source - текст окна
 * @returns {boolean} кнопка гаснет по ошибке бонусов
 */
function disablesBySaveError(source) {
  return [...source.matchAll(/:disabled="([^"]+)"/gu)].some(([, binding]) => {
    if (binding.includes(SAVE_BLOCKED)) {
      return true;
    }

    const computedBody = new RegExp(
      `const ${binding.trim()} = computed\\(([\\s\\S]*?)\\);\\n`,
      'u',
    ).exec(source);

    return computedBody?.[1].includes(SAVE_BLOCKED) ?? false;
  });
}

describe('свои бонусы: каждое окно учитывает ошибку записи', () => {
  const windows = listBonusWindows();

  it('общий запрет окон считает причину проверкой движка', () => {
    const gate = readFileSync(
      new URL(
        '../src/client/composables/useCustomBonusSaveError.ts',
        import.meta.url,
      ),
      'utf8',
    );

    assert.match(gate, /findCustomBonusSaveError\(\.\.\.readBonusLists\(\)\)/u);
    assert.match(gate, /saveError\.value !== undefined/u);
  });

  it('окна со строками бонусов найдены', () => {
    assert.ok(
      windows.length >= KNOWN_WINDOW_COUNT,
      `окон с ${ROWS_TAG}: ${windows.length}`,
    );
  });

  for (const { path, source } of windows) {
    it(`${path}: проверка, погашенная кнопка и причина`, () => {
      assert.match(
        source,
        /const \{ saveError, isSaveBlocked \} = useCustomBonusSaveError\(/u,
        'причину считает общая проверка движка через общий composable',
      );

      assert.match(
        source,
        /if \(([^)]*\|\| )?isSaveBlocked\.value\)/u,
        'применение без проверки не пишет',
      );

      assert.ok(disablesBySaveError(source), 'кнопка гаснет по ошибке');

      assert.match(
        source,
        /<CustomBonusSaveError\s[^>]*:error="saveError"/u,
        'причина показана общим компонентом',
      );
    });
  }
});
