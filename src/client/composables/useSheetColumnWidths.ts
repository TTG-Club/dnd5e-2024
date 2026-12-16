import type { ComputedRef, Ref } from 'vue';

import { useElementSize, useLocalStorage } from '@vueuse/core';
import { computed, onScopeDispose, ref, watch } from 'vue';
import { z } from 'zod';

import { readRootFontSize } from './useSheetLayout';

/** Колонка листа, ширину которой игрок двигает мышью */
export interface SheetColumnSpec {
  /** Наименьшая ширина колонки (rem): уже неё содержимое не помещается */
  minWidthRem: number;
  /** Доля свободной ширины листа, которую колонка занимает по умолчанию */
  defaultShare: number;
}

/** Настройка колонок листа: подвижные колонки слева и остаток справа */
export interface SheetColumnsConfig {
  /** Ключ хранилища браузера, под которым запоминаются доли колонок */
  storageKey: string;
  /** Подвижные колонки слева направо; последняя колонка листа — остаток */
  columns: readonly SheetColumnSpec[];
  /** Наименьшая ширина остатка (rem) — колонки вкладок */
  restMinWidthRem: number;
}

/** Ширины колонок листа и ручки между ними */
export interface SheetColumnWidths {
  /** Ширины подвижных колонок в пикселях */
  widths: ComputedRef<number[]>;
  /** Середины промежутков за каждой подвижной колонкой — места ручек (px) */
  handleOffsets: ComputedRef<number[]>;
  /** Номер ручки, которую тянут прямо сейчас, иначе `null` */
  activeHandle: Ref<number | null>;
  /** Начинает перетаскивание ручки за колонкой `index` */
  startResize: (index: number, event: PointerEvent) => void;
  /** Возвращает колонкам ширины по умолчанию и забывает выбор игрока */
  resetWidths: () => void;
}

/** Доли колонок в хранилище: числа от нуля до единицы */
const STORED_SHARES_SCHEMA = z.array(z.number().positive().max(1));

/**
 * Читает доли колонок из хранилища. Запись чужая для листа: её мог оставить
 * старый выпуск или правка руками, поэтому всё негодное читается как «нет».
 *
 * @param raw - строка из хранилища
 * @returns доли колонок или `null`
 */
function parseStoredShares(raw: string): number[] | null {
  try {
    const parsed = STORED_SHARES_SCHEMA.safeParse(JSON.parse(raw));

    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * Сумма чисел.
 *
 * @param values - числа
 * @returns их сумма
 */
function sumOf(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

/**
 * Укладывает желаемые ширины в лист: ни одна колонка не уже своего минимума,
 * а остатку хватает места. Если места мало, колонки ужимаются пропорционально
 * своему запасу над минимумом; минимумы важнее остатка.
 *
 * @param desired - желаемые ширины колонок (px)
 * @param minimums - наименьшие ширины колонок (px)
 * @param available - ширина листа без промежутков (px)
 * @param restMinimum - наименьшая ширина остатка (px)
 * @returns ширины колонок (px)
 */
function fitWidths(
  desired: readonly number[],
  minimums: readonly number[],
  available: number,
  restMinimum: number,
): number[] {
  const widths = desired.map((width, index) =>
    Math.max(width, minimums[index] ?? 0),
  );

  const overflow = sumOf(widths) + restMinimum - available;
  const slacks = widths.map((width, index) => width - (minimums[index] ?? 0));
  const totalSlack = sumOf(slacks);

  if (overflow <= 0 || totalSlack <= 0) {
    return widths;
  }

  const ratio = Math.min(1, overflow / totalSlack);

  return widths.map((width, index) => width - (slacks[index] ?? 0) * ratio);
}

/**
 * Ширины колонок листа. Колонки хранятся долями ширины листа, а не пикселями:
 * растянули окно — колонки растут вместе с ним в тех же пропорциях. Между
 * колонками стоят ручки; ширину, выставленную ручкой, лист запоминает в
 * браузере и открывается с ней в следующий раз.
 *
 * @param containerRef - элемент колонок; его ширина и промежуток делятся между колонками
 * @param config - колонки, их минимумы и ключ хранилища
 * @returns ширины колонок, места ручек и управление перетаскиванием
 */
export function useSheetColumnWidths(
  containerRef: Readonly<Ref<HTMLElement | null>>,
  config: SheetColumnsConfig,
): SheetColumnWidths {
  const { width: containerWidth } = useElementSize(containerRef);

  /** Промежуток между колонками (px) — его задают классы сетки */
  const columnGap = ref(0);
  /** Размер шрифта страницы: минимумы в rem растут с масштабом интерфейса */
  const rootFontSize = ref(readRootFontSize());

  watch(containerWidth, () => {
    const container = containerRef.value;

    if (!container) {
      return;
    }

    const view = container.ownerDocument.defaultView ?? window;
    const gap = Number.parseFloat(view.getComputedStyle(container).columnGap);

    columnGap.value = Number.isFinite(gap) ? gap : 0;
    rootFontSize.value = readRootFontSize();
  });

  const storedShares = useLocalStorage<number[] | null>(
    config.storageKey,
    null,
    {
      serializer: {
        read: parseStoredShares,
        write: (shares) => JSON.stringify(shares),
      },
    },
  );

  /** Доли во время перетаскивания: в хранилище они уходят, когда ручку отпустят */
  const draftShares = ref<number[] | null>(null);
  const activeHandle = ref<number | null>(null);

  const defaultShares = config.columns.map((column) => column.defaultShare);

  const shares = computed<number[]>(() => {
    const picked = draftShares.value ?? storedShares.value;

    // Запись под другое число колонок к этому листу не относится
    return picked?.length === defaultShares.length ? picked : defaultShares;
  });

  const minimums = computed(() =>
    config.columns.map((column) => column.minWidthRem * rootFontSize.value),
  );

  const restMinimum = computed(
    () => config.restMinWidthRem * rootFontSize.value,
  );

  const available = computed(() =>
    Math.max(0, containerWidth.value - columnGap.value * config.columns.length),
  );

  const widths = computed(() =>
    fitWidths(
      shares.value.map((share) => share * available.value),
      minimums.value,
      available.value,
      restMinimum.value,
    ),
  );

  const handleOffsets = computed(() =>
    widths.value.map(
      (_width, index) =>
        sumOf(widths.value.slice(0, index + 1))
        + columnGap.value * (index + 0.5),
    ),
  );

  /** Снимает слушатели текущего перетаскивания */
  let stopDragging: (() => void) | null = null;

  /**
   * Новые ширины колонок при сдвиге ручки. Ручка между двумя подвижными
   * колонками переносит ширину из одной в другую — как граница между ними;
   * ручка перед остатком меняет только свою колонку, остаток подстраивается.
   *
   * @param index - номер ручки
   * @param startWidths - ширины в начале перетаскивания
   * @param delta - сдвиг указателя (px)
   * @returns ширины колонок (px)
   */
  function resizedWidths(
    index: number,
    startWidths: readonly number[],
    delta: number,
  ): number[] {
    const ownStart = startWidths[index] ?? 0;
    const ownMinimum = minimums.value[index] ?? 0;
    const neighbourIndex = index + 1;

    if (neighbourIndex < startWidths.length) {
      const pairWidth = ownStart + (startWidths[neighbourIndex] ?? 0);
      const neighbourMinimum = minimums.value[neighbourIndex] ?? 0;

      const ownWidth = Math.min(
        Math.max(ownStart + delta, ownMinimum),
        Math.max(ownMinimum, pairWidth - neighbourMinimum),
      );

      return startWidths.map((width, position) => {
        if (position === index) {
          return ownWidth;
        }

        return position === neighbourIndex ? pairWidth - ownWidth : width;
      });
    }

    const othersWidth = sumOf(startWidths) - ownStart;
    const ownMaximum = available.value - restMinimum.value - othersWidth;

    const ownWidth = Math.min(
      Math.max(ownStart + delta, ownMinimum),
      Math.max(ownMinimum, ownMaximum),
    );

    return startWidths.map((width, position) =>
      position === index ? ownWidth : width,
    );
  }

  function startResize(index: number, event: PointerEvent): void {
    if (event.button !== 0 || available.value <= 0) {
      return;
    }

    // Без этого перетаскивание выделяет текст колонок
    event.preventDefault();
    stopDragging?.();

    const view = event.view ?? window;
    const startX = event.clientX;
    const startWidths = widths.value;

    activeHandle.value = index;

    function handleMove(moveEvent: PointerEvent): void {
      const nextWidths = resizedWidths(
        index,
        startWidths,
        moveEvent.clientX - startX,
      );

      draftShares.value = nextWidths.map((width) => width / available.value);
    }

    function handleUp(): void {
      if (draftShares.value) {
        storedShares.value = draftShares.value;
      }

      stopDragging?.();
    }

    view.addEventListener('pointermove', handleMove);
    view.addEventListener('pointerup', handleUp);
    view.addEventListener('pointercancel', handleUp);

    stopDragging = () => {
      view.removeEventListener('pointermove', handleMove);
      view.removeEventListener('pointerup', handleUp);
      view.removeEventListener('pointercancel', handleUp);
      draftShares.value = null;
      activeHandle.value = null;
      stopDragging = null;
    };
  }

  function resetWidths(): void {
    storedShares.value = null;
  }

  // Лист закрыли посреди перетаскивания — слушатели окна не должны остаться
  onScopeDispose(() => {
    stopDragging?.();
  });

  return { widths, handleOffsets, activeHandle, startResize, resetWidths };
}
