/**
 * Фильтры окон выбора (`CompendiumRefPickerModal`, `GrantPoolPickerModal`).
 *
 * Оба окна рисуют фильтры общей панелью приложения, а какие блоки в ней стоят,
 * описывают сами: у окна выбора своих данных манифеста нет. Здесь — сборка этого
 * описания и порядок значений, который знает вызывающий, а не система.
 */

import type {
  CompendiumFilter,
  CompendiumValueFormatter,
  CompendiumView,
} from '@vtt/shared';

/**
 * Ключи, под которыми окна системы запоминают раскладку панели фильтров
 * (ширину, скрытие, раскрытые блоки). У справочника и окна выбора записи за
 * ключом идёт тип записей: фильтры у заклинаний и существ разные.
 */
export const FILTER_PANEL_STORAGE_KEYS = {
  compendium: 'compendium',
  refPicker: 'ref-picker',
  grantPool: 'grant-pool-picker',
} as const;

/** Разделитель частей ключа раскладки панели фильтров. */
const STORAGE_KEY_SEPARATOR = '-';

/**
 * Ключ раскладки панели фильтров окна для заданных типов записей.
 *
 * @param windowKey - ключ окна из {@link FILTER_PANEL_STORAGE_KEYS}
 * @param kinds - типы записей окна; пусто — ключ окна как есть
 * @returns ключ раскладки
 */
export function filterPanelStorageKey(
  windowKey: string,
  kinds: readonly string[],
): string {
  return [windowKey, ...kinds.filter(Boolean)].join(STORAGE_KEY_SEPARATOR);
}

/** Идентификатор главного фильтра окна выбора (категория, круг, раздел). */
export const PICKER_MAIN_FILTER_ID = 'main';

/** Идентификатор фильтра по источнику в окне выбора. */
export const PICKER_SOURCE_FILTER_ID = 'source';

/** Ширина номера в ключе порядка: хватает на десять тысяч значений. */
const ORDER_KEY_WIDTH = 4;

/** Номер значений, не названных в порядке: они встают после названных. */
const UNLISTED_ORDER_KEY = '9'.repeat(ORDER_KEY_WIDTH);

/**
 * Формат значений фильтра с порядком, заданным списком: названные в списке
 * значения идут в его порядке, остальные — за ними по алфавиту. Пустой список
 * даёт чистый алфавит.
 *
 * Кругам заклинаний алфавит не годится: «Заговор» уехал бы за девятый круг.
 *
 * @param order - значения в порядке показа
 * @returns формат значений для движка показа
 */
export function orderedValueFormatter(
  order: readonly string[],
): CompendiumValueFormatter {
  const positions = new Map(order.map((value, index) => [value, index]));

  return {
    label: (value) => String(value),
    sortKey: (value) => {
      const text = String(value);
      const position = positions.get(text);

      const orderKey =
        position === undefined
          ? UNLISTED_ORDER_KEY
          : String(position).padStart(ORDER_KEY_WIDTH, '0');

      return `${orderKey} ${text}`;
    },
  };
}

/**
 * Вид списка окна выбора: главный фильтр (если вызывающий его назвал) и,
 * по желанию, фильтр по источнику — свёрнутый, чтобы не заслонять главный.
 *
 * Блок без значений панель не показывает сама, поэтому фильтр по источнику
 * можно объявлять всегда: у записей без источника его просто не будет.
 *
 * @param options - что объявить
 * @param options.mainLabel - заголовок главного фильтра; пусто — его нет
 * @param options.mainPath - поле строки со значением главного фильтра
 * @param options.sourceLabel - заголовок фильтра по источнику; пусто — его нет
 * @param options.sourcePath - поле строки с подписью источника
 * @returns вид списка для движка показа
 */
export function buildPickerView(options: {
  mainLabel: string;
  mainPath: string;
  sourceLabel?: string;
  sourcePath?: string;
}): CompendiumView {
  const filters: CompendiumFilter[] = [];

  if (options.mainLabel) {
    filters.push({
      id: PICKER_MAIN_FILTER_ID,
      label: options.mainLabel,
      type: 'enum',
      path: options.mainPath,
      style: 'list',
    });
  }

  if (options.sourceLabel && options.sourcePath) {
    filters.push({
      id: PICKER_SOURCE_FILTER_ID,
      label: options.sourceLabel,
      type: 'enum',
      path: options.sourcePath,
      style: 'list',
      collapsed: true,
    });
  }

  return { layout: 'filtered', filters };
}
