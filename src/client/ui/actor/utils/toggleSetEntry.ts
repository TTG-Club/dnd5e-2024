/**
 * Новое множество с переключённым значением: было — убирается, не было —
 * добавляется. Исходное множество не трогается — отбор в `ref` меняется
 * заменой, и Vue видит изменение.
 *
 * @param entries - текущее множество
 * @param entry - переключаемое значение
 * @returns новое множество
 */
export function toggleSetEntry<Entry>(
  entries: ReadonlySet<Entry>,
  entry: Entry,
): Set<Entry> {
  const toggled = new Set(entries);

  if (toggled.has(entry)) {
    toggled.delete(entry);
  } else {
    toggled.add(entry);
  }

  return toggled;
}
