/**
 * Escape у окна броска с подтверждением отказа: окно перехватывает клавишу
 * раньше хоста, но не тогда, когда открыт его вложенный слой — выпадающий
 * список, меню, поповер. Его Escape закрывает сам слой, а не окно.
 *
 * @module client/ui/actor/nestedLayerEscape
 */

/**
 * Признаки открытого вложенного слоя: содержимое выпадающего списка или меню
 * (Reka UI выносит его в `body` обёрткой поппера) и кнопка, раскрывшая
 * список, пока фокус ещё на ней.
 */
export const NESTED_LAYER_SELECTOR = [
  '[data-reka-popper-content-wrapper]',
  '[role="listbox"]',
  '[role="menu"]',
  '[aria-haspopup][aria-expanded="true"]',
].join(', ');

/**
 * Нажат ли Escape во вложенном слое: фокус в открытом списке, меню или на
 * раскрытой кнопке такого списка.
 *
 * @param target - элемент, на котором нажата клавиша (`event.target`)
 * @returns true, если Escape принадлежит вложенному слою
 */
export function isEscapeInNestedLayer(target: EventTarget | null): boolean {
  return (
    typeof Element !== 'undefined'
    && target instanceof Element
    && target.closest(NESTED_LAYER_SELECTOR) !== null
  );
}
