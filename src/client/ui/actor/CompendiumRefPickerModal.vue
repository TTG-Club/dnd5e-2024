<script setup lang="ts">
  /**
   * Окно выбора записи компендиума — для полей, где запись задаётся ССЫЛКОЙ:
   * требования черты (нужна черта, класс, вид, предыстория), выдаваемые
   * заклинания и основной вид у происхождения.
   *
   * Слева перечислены компендиумы (паки сервера плюс записи, созданные в самом
   * мире) — их бывает много, и надо понимать, откуда берётся запись; справа —
   * записи выбранного компендиума с поиском.
   *
   * От окна выдачи вида на листе (`CompendiumPickerModal`) отличается тем, что
   * не знает про актёра: оно ничего не применяет и ничего не снимает, а только
   * возвращает выбранные ссылки. Поэтому и типов записей ему всё равно сколько —
   * тип приходит пропом.
   */

  import type { PackKindEntries } from '@/core/compendiumDataClient';
  import type { CompendiumEntry, TypedWebSocketClient } from '@vtt/shared';

  import { computed, ref, watch } from 'vue';

  import { loadCompendiumKindByPack } from '@/core/compendiumDataClient';
  import { FilterListToolbar, FilterPanel } from '@/shared_ui/components';
  import UDraggableModal from '@/shared_ui/components/UDraggableModal.vue';
  import { useCompendiumView } from '@/shared_ui/composables/useCompendiumView';
  import { useItemsStore } from '@/stores/itemsStore';
  import { compendiumEntryKey, isRecord } from '@vtt/shared';
  import { WORLD_PACK_ID } from '@vtt/shared/system/dnd.js';

  import { useProgressiveList } from '../../composables/useProgressiveList';
  import { useSourceLabels } from '../../composables/useSourceLabel';
  import CompendiumPackList from './CompendiumPackList.vue';
  import {
    ALL_PACKS_ID,
    COMPENDIUM_LABELS,
    COMPENDIUM_PICKER_LABELS,
    MODAL_BUTTON_LABELS,
    REF_PICKER_LABELS,
  } from './constants';
  import PickerListRow from './PickerListRow.vue';
  import PickerSkeletonRows from './PickerSkeletonRows.vue';
  import {
    buildPickerView,
    FILTER_PANEL_STORAGE_KEYS,
    filterPanelStorageKey,
    orderedValueFormatter,
    PICKER_MAIN_FILTER_ID,
  } from './utils/pickerFilters';
  import {
    pickerRowId,
    sortPickerRowsByName,
    withUniqueRowIds,
  } from './utils/pickerRows';

  /** Выбранная ссылка: чем запись адресуется и откуда она взята. */
  export interface PickedCompendiumRef {
    /** Ключ записи: `id` у черт и заклинаний, `key` у классов/видов/предысторий */
    url: string;
    name: string;
    packId: string;
    packName: string;
  }

  /**
   * Выбранная запись целиком — для тех, кто кладёт на лист саму запись, а не
   * ссылку на неё (предмет в инвентарь).
   */
  export interface PickedCompendiumEntry {
    entry: CompendiumEntry;
    packId: string;
    packName: string;
  }

  /** Чем запись адресуется и как называется — то, что окно берёт из записи. */
  export interface PickerEntryFields {
    /** Ключ записи: он уходит в `url` выбранной ссылки */
    key: string;
    name: string;
    nameEn: string;
  }

  /** Запись компендиума, годная в ссылку: у неё есть ключ и название. */
  interface PickerEntry extends PickerEntryFields {
    /**
     * Ключ строки: собственный `id` записи вместе с паком. В режиме «все
     * компендиумы» одна и та же запись приезжает из нескольких паков и стоит
     * отдельной строкой — различать их одним ключом записи нельзя. Ключ ссылки
     * (`key`) сюда не годится: варианты предмета делят одну ссылку.
     */
    rowId: string;
    packId: string;
    packName: string;
    /** Ключ источника — пометкой справа в строке списка */
    sourceKey: string;
    /** Значение фильтра записи (напр. категория черты); пусто — не задано */
    filterValue: string;
    /**
     * То же значение для панели фильтров. `undefined` у записи без значения:
     * пустая строка встала бы в панели безымянным вариантом.
     */
    filterKey?: string;
    /** Сокращение источника для панели фильтров; `undefined` — источника нет */
    sourceLabel?: string;
    /** Приписка слева от источника (напр. цена предмета); пусто — её нет */
    note: string;
    /** Сама запись — уходит вызывающему вместе со ссылкой */
    entry: CompendiumEntry;
  }

  /**
   * Поля записи по умолчанию: ключ считает общий `compendiumEntryKey`, название
   * берётся у самой записи. Без ключа или названия запись в ссылку не годится —
   * по ним требование и сверяется.
   *
   * @param entry - запись компендиума
   * @returns поля записи либо `null`, если в ссылку она не годится
   */
  function defaultEntryFields(
    entry: CompendiumEntry,
  ): PickerEntryFields | null {
    const key = compendiumEntryKey(entry);

    if (!key || !isRecord(entry) || typeof entry.name !== 'string') {
      return null;
    }

    return {
      key,
      name: entry.name,
      nameEn: typeof entry.nameEn === 'string' ? entry.nameEn : '',
    };
  }

  const props = withDefaults(
    defineProps<{
      /** Открыто ли окно */
      open: boolean;
      /** WebSocket-клиент: загрузка записей компендиума по пакам */
      socket: TypedWebSocketClient | null;
      /**
       * Тип записей компендиума (`feat`, `class`, `species`, `background`,
       * `spell`). Списком — когда записи одного смысла разложены по разным
       * разделам: предметы снаряжения лежат сразу в трёх (`equipment`,
       * `weapon`, `tool`), а выбирать их надо одним списком.
       */
      kind: string | readonly string[];
      /** Заголовок окна — что именно выбирают */
      title: string;
      /** Z-index (управляется вызывающим для bring-to-front) */
      zIndex?: number;
      /**
       * Множественный выбор. Выключенный — новая отметка вытесняет прежнюю: в
       * поле-ссылку вроде основного вида влезает ровно одна запись, и молча
       * отбрасывать лишние отметки хуже, чем не давать их поставить.
       */
      multiple?: boolean;
      /**
       * Своя подготовка записи: чем она адресуется и как называется. `null`
       * убирает запись из списка. Нужна там, где общий ключ записи не годится
       * (у вида мира ключ вида лежит в `speciesData`, а `id` предмета в ссылку
       * не подходит) или где подходят не все записи типа.
       */
      resolveEntry?: (entry: CompendiumEntry) => PickerEntryFields | null;
      /**
       * По какому полю записи фильтровать список — напр. категория черты
       * («Боевой стиль»). Не задана — панели фильтра нет.
       *
       * Набор значений окно собирает из того, что реально приехало в паках, а
       * не из зашитого справочника: категории задаёт сайт, и свой список здесь
       * разошёлся бы с ним у первой же новой категории.
       */
      filterValue?: (entry: CompendiumEntry) => string | undefined;
      /** Подпись фильтра — что именно выбирают в панели */
      filterLabel?: string;
      /**
       * Порядок значений фильтра. Пусто — по алфавиту; кругам заклинаний он не
       * годится: «Заговор» уехал бы в конец, за девятый круг.
       */
      filterOrder?: string[];
      /**
       * Приписка строки слева от источника — напр. цена предмета. Под неё у
       * строки отводится колонка одной ширины, и приписки стоят вровень.
       */
      entryNote?: (entry: CompendiumEntry) => string;
      /**
       * Показывать в строке кнопку карточки записи. Саму карточку открывает
       * вызывающий по событию `open-entry`: окно не знает, какой записи какое
       * окно просмотра положено.
       */
      showEntryInfo?: boolean;
      /**
       * Подпись второго действия над отмеченными записями — рядом с
       * подтверждением (напр. «Купить»). Пусто — кнопки нет.
       */
      extraActionLabel?: string;
      /** Значок кнопки второго действия */
      extraActionIcon?: string;
    }>(),
    {
      zIndex: undefined,
      multiple: true,
      resolveEntry: undefined,
      filterValue: undefined,
      filterLabel: '',
      filterOrder: () => [],
      entryNote: undefined,
      showEntryInfo: false,
      extraActionLabel: '',
      extraActionIcon: undefined,
    },
  );

  const emit = defineEmits<{
    'update:open': [value: boolean];
    /** Отмеченные записи подтверждены */
    'select': [refs: PickedCompendiumRef[]];
    /** Те же отмеченные записи целиком — приходит вместе с `select` */
    'select-entries': [entries: PickedCompendiumEntry[]];
    /** Просят показать карточку записи */
    'open-entry': [entry: CompendiumEntry];
    /**
     * Второе действие над отмеченными записями. Окно при этом НЕ закрывается:
     * у действия своё подтверждение, и отказ от него должен вернуть к списку с
     * теми же отметками. Закрывает окно вызывающий, когда действие состоялось.
     */
    'extra-action': [entries: PickedCompendiumEntry[]];
  }>();

  /** Типы записей списком: проп принимает и один тип, и несколько. */
  const kinds = computed<readonly string[]>(() =>
    typeof props.kind === 'string' ? [props.kind] : props.kind,
  );

  const itemsStore = useItemsStore();
  const { getSourceDefinition } = useSourceLabels();

  /**
   * Пометка строки: сокращение источника («PHB»), а без него — компендиум, из
   * которого запись приехала. Пустой пометки не бывает: по ней и различают
   * одноимённые записи разных книг.
   *
   * @param entry - строка списка
   */
  function entryBadge(entry: PickerEntry): string {
    return (
      getSourceDefinition(entry.sourceKey)?.abbreviation ?? entry.filterValue
    );
  }

  const compendiumPacks = ref<PackKindEntries[]>([]);
  const isLoading = ref(false);
  const searchQuery = ref('');
  const selectedPackId = ref<string>(ALL_PACKS_ID);

  /** Подпись панели фильтра: вызывающий мог её и не назвать */
  const filterPlaceholder = computed(
    () => props.filterLabel || REF_PICKER_LABELS.filterPlaceholder,
  );

  /**
   * Отмеченные записи. Храним их целиком, а не ключи: отметку не должны терять
   * ни переключение компендиума, ни поиск.
   */
  const selectedEntries = ref<PickerEntry[]>([]);

  /**
   * Приводит запись компендиума к строке выбора. Поля берёт `resolveEntry`
   * вызывающего, а без него — общее правило {@link defaultEntryFields}.
   *
   * @param entry - запись компендиума
   * @param packId - идентификатор пака-источника
   * @param packName - название пака-источника
   */
  function toPickerEntry(
    entry: CompendiumEntry,
    packId: string,
    packName: string,
  ): PickerEntry | null {
    const fields = props.resolveEntry
      ? props.resolveEntry(entry)
      : defaultEntryFields(entry);

    if (!fields) {
      return null;
    }

    const sourceKey =
      isRecord(entry) && typeof entry.sourceKey === 'string'
        ? entry.sourceKey
        : '';

    const filterValue = props.filterValue?.(entry)?.trim() ?? '';

    return {
      ...fields,
      // Строку адресует собственный ключ записи (`id`), а не ключ ссылки:
      // варианты предмета делят одну ссылку, но `id` у каждого свой
      rowId: pickerRowId(packId, compendiumEntryKey(entry) ?? fields.key),
      packId,
      packName,
      sourceKey,
      filterValue,
      filterKey: filterValue || undefined,
      sourceLabel: getSourceDefinition(sourceKey)?.abbreviation,
      note: props.entryNote?.(entry) ?? '',
      entry,
    };
  }

  /**
   * Записи нужного типа, созданные в самом мире. Копия записи компендиума
   * получает НОВЫЙ ключ и в паках уже не находится — без этого источника её
   * нельзя было бы выбрать.
   */
  const worldEntries = computed<PickerEntry[]>(() =>
    withUniqueRowIds(
      kinds.value
        .flatMap((kind) => itemsStore.itemsByType(kind))
        .map((worldItem) =>
          toPickerEntry(
            worldItem,
            WORLD_PACK_ID,
            COMPENDIUM_PICKER_LABELS.worldPack,
          ),
        )
        .filter((entry): entry is PickerEntry => entry !== null),
    ),
  );

  /** Компендиумы левой колонки: паки сервера плюс записи мира */
  const packs = computed<
    { packId: string; packName: string; entries: PickerEntry[] }[]
  >(() => {
    const result = compendiumPacks.value.map((pack) => ({
      packId: pack.packId,
      packName: pack.packName,
      entries: withUniqueRowIds(
        pack.entries
          .map((entry) => toPickerEntry(entry, pack.packId, pack.packName))
          .filter((entry): entry is PickerEntry => entry !== null),
      ),
    }));

    if (worldEntries.value.length > 0) {
      result.push({
        packId: WORLD_PACK_ID,
        packName: COMPENDIUM_PICKER_LABELS.worldPack,
        entries: worldEntries.value,
      });
    }

    return result;
  });

  /** Показываем ли сразу все компендиумы */
  const isAllPacks = computed(() => selectedPackId.value === ALL_PACKS_ID);

  /**
   * Название компендиума в строке. Показывается только в режиме «все»: внутри
   * выбранного пака он и так назван слева, и повторять его в каждой строке
   * незачем.
   *
   * @param entry - строка списка
   */
  function packLabel(entry: PickerEntry): string {
    return isAllPacks.value ? entry.packName : '';
  }

  /**
   * Записи выбранного компендиума. В режиме «все» одинаковые записи разных
   * паков НЕ схлопываются: копия из тестового компендиума может отличаться от
   * рабочей, и брать вместо неё «ту, что нашлась первой», нельзя — каждая копия
   * стоит своей строкой с названием пака.
   */
  const packEntries = computed<PickerEntry[]>(() => {
    if (!isAllPacks.value) {
      return (
        packs.value.find((pack) => pack.packId === selectedPackId.value)
          ?.entries ?? []
      );
    }

    return sortPickerRowsByName(packs.value.flatMap((pack) => pack.entries));
  });

  /**
   * Вид списка для общей панели фильтров: фильтр вызывающего (категория,
   * круг, раздел) и фильтр по источнику. Источник объявлен всегда: у записей
   * без источника панель его блок не покажет.
   */
  const pickerView = computed(() =>
    buildPickerView({
      mainLabel: props.filterValue ? filterPlaceholder.value : '',
      mainPath: 'filterKey',
      sourceLabel: REF_PICKER_LABELS.filterSource,
      sourcePath: 'sourceLabel',
    }),
  );

  /** Порядок значений фильтра вызывающего: его знает он, а не система */
  const pickerFormatters = computed(() => ({
    [PICKER_MAIN_FILTER_ID]: orderedValueFormatter(props.filterOrder),
  }));

  /** Ключ раскладки панели фильтров — свой у каждого набора типов записей */
  const filterStorageKey = computed(() =>
    filterPanelStorageKey(FILTER_PANEL_STORAGE_KEYS.refPicker, kinds.value),
  );

  const { filteredEntries, hasActiveFilters, resetFilters, filterController } =
    useCompendiumView({
      view: pickerView,
      items: packEntries,
      searchQuery,
      formatters: pickerFormatters,
    });

  /** Записи после поиска по названию (русскому и английскому) и фильтров */
  const visibleEntries = computed<PickerEntry[]>(() =>
    filteredEntries.value.filter(
      (entry): entry is PickerEntry => 'rowId' in entry,
    ),
  );

  /** Строки, нарисованные сейчас: длинный список показывается порциями */
  const {
    visibleItems: renderedEntries,
    hasMore: hasMoreEntries,
    endMarker: entriesEndMarker,
  } = useProgressiveList(visibleEntries);

  /** Отмеченные строки — по паре «пак + ключ» */
  const selectedRowIds = computed(
    () => new Set(selectedEntries.value.map((entry) => entry.rowId)),
  );

  /**
   * Что показать вместо списка: под поиском и фильтром «ничего не нашлось», а
   * без них записей этого типа в мире просто нет — и чинить это надо по-разному.
   */
  const emptyMessage = computed(() =>
    searchQuery.value.trim() || hasActiveFilters.value
      ? COMPENDIUM_LABELS.nothingFound
      : REF_PICKER_LABELS.empty,
  );

  const canConfirm = computed(() => selectedEntries.value.length > 0);

  /**
   * Подпись подтверждения: множественный выбор пополняет список, одиночный
   * занимает единственное поле — «Добавить» там читалось бы как ещё одна запись.
   */
  const confirmLabel = computed(() =>
    props.multiple ? MODAL_BUTTON_LABELS.add : REF_PICKER_LABELS.pick,
  );

  /**
   * Отмечает или снимает отметку. По умолчанию выбор множественный: требование
   * «нужен класс» читается как «любой из перечисленных», а заклинаний черта
   * выдаёт сколько угодно. Одиночный выбор вытесняет прежнюю отметку.
   *
   * Копии одной записи из разных компендиумов вытесняют друг друга и при
   * множественном выборе: ссылка адресуется ключом записи, и две копии дали бы
   * одну и ту же ссылку дважды — берётся та, чью строку отметили последней.
   *
   * @param entry - запись компендиума
   */
  function toggleSelection(entry: PickerEntry): void {
    if (selectedRowIds.value.has(entry.rowId)) {
      selectedEntries.value = selectedEntries.value.filter(
        (selected) => selected.rowId !== entry.rowId,
      );

      return;
    }

    const withoutSameKey = selectedEntries.value.filter(
      (selected) => selected.key !== entry.key,
    );

    selectedEntries.value = props.multiple
      ? [...withoutSameKey, entry]
      : [entry];
  }

  /** Отмеченные записи целиком — в том виде, в каком их ждёт вызывающий */
  function listPickedEntries(): PickedCompendiumEntry[] {
    return selectedEntries.value.map((entry) => ({
      entry: entry.entry,
      packId: entry.packId,
      packName: entry.packName,
    }));
  }

  /** Отдаёт отмеченные записи второму действию; окно остаётся открытым */
  function runExtraAction(): void {
    if (!canConfirm.value) {
      return;
    }

    emit('extra-action', listPickedEntries());
  }

  /** Отдаёт отмеченные записи вызывающему и закрывает окно */
  function confirmSelection(): void {
    if (!canConfirm.value) {
      return;
    }

    emit(
      'select',
      selectedEntries.value.map((entry) => ({
        url: entry.key,
        name: entry.name,
        packId: entry.packId,
        packName: entry.packName,
      })),
    );

    emit('select-entries', listPickedEntries());

    emit('update:open', false);
  }

  function handleModalClose(): void {
    emit('update:open', false);
  }

  /** Загружает записи выбранных типов по пакам компендиума. */
  async function loadEntries(): Promise<void> {
    const socket = props.socket;

    if (!socket) {
      compendiumPacks.value = [];

      return;
    }

    isLoading.value = true;

    try {
      // Несколько типов сливаются в ОДИН список паков: пак предметов держит и
      // снаряжение, и оружие, и инструменты, а в левой колонке он должен
      // остаться одной строкой. Записи копируются — списки в кеше общие.
      const merged = new Map<string, PackKindEntries>();

      // Типы запрашиваются разом, а не по очереди: у предметов их три, и
      // ожидание каждого по отдельности складывалось
      const packsByKind = await Promise.all(
        kinds.value.map((kind) => loadCompendiumKindByPack(socket, kind)),
      );

      for (const packsOfKind of packsByKind) {
        for (const pack of packsOfKind) {
          const known = merged.get(pack.packId);

          if (known) {
            known.entries = [...known.entries, ...pack.entries];
          } else {
            merged.set(pack.packId, { ...pack, entries: [...pack.entries] });
          }
        }
      }

      compendiumPacks.value = [...merged.values()];
    } finally {
      isLoading.value = false;
    }
  }

  // Открытие окна (и смена типа записей) сбрасывает поиск и отметки и
  // запрашивает записи нужного типа.
  watch(
    () => [props.open, kinds.value.join(',')] as const,
    ([isOpen]) => {
      if (!isOpen) {
        return;
      }

      searchQuery.value = '';
      selectedPackId.value = ALL_PACKS_ID;
      resetFilters();
      selectedEntries.value = [];
      void loadEntries();
    },
    { immediate: true },
  );
</script>

<template>
  <UDraggableModal
    :open="open"
    :title="title"
    :initial-width="820"
    :initial-height="620"
    :min-width="620"
    :min-height="420"
    :z-index="zIndex"
    :ui="{ body: 'overflow-hidden p-0 flex flex-col' }"
    @update:open="handleModalClose"
  >
    <template #body>
      <div class="flex min-h-0 flex-1">
        <!-- Колонка фильтров: общая панель приложения. Сверху — компендиумы:
          сначала выбирают, ОТКУДА берут запись, потом сужают, КАКУЮ именно -->
        <FilterPanel
          :controller="filterController"
          :storage-key="filterStorageKey"
        >
          <CompendiumPackList
            v-model="selectedPackId"
            :packs="packs"
          />
        </FilterPanel>

        <!-- Записи выбранного компендиума -->
        <div class="flex min-h-0 min-w-0 flex-1 flex-col">
          <!-- Поиск по названию — над списком; рядом число найденного и
            плашки действующих фильтров -->
          <FilterListToolbar
            v-model:search="searchQuery"
            class="px-3 pt-3 pb-1"
            :controller="filterController"
            :placeholder="COMPENDIUM_LABELS.searchPlaceholder"
          />

          <div class="min-h-0 flex-1 overflow-y-auto px-2 py-2">
            <PickerSkeletonRows v-if="isLoading" />

            <div
              v-else-if="visibleEntries.length > 0"
              class="flex flex-col divide-y divide-accented/25"
            >
              <div
                v-for="entry in renderedEntries"
                :key="entry.rowId"
                class="flex items-stretch gap-1"
              >
                <PickerListRow
                  class="min-w-0 flex-1"
                  :name="entry.name"
                  :name-en="entry.nameEn"
                  :pack-name="packLabel(entry)"
                  :badge="entryBadge(entry)"
                  :note="entry.note"
                  :selected="selectedRowIds.has(entry.rowId)"
                  @toggle="toggleSelection(entry)"
                />

                <!-- Карточка записи: нажимается вся отведённая кнопке область,
                  во всю высоту строки — в мелкий значок целиться неудобно.
                  Без скругления: подсветка продолжает подсветку строки -->
                <button
                  v-if="showEntryInfo"
                  type="button"
                  class="flex shrink-0 cursor-pointer items-center justify-center px-3 text-dimmed transition-colors hover:bg-primary/10 hover:text-default"
                  :aria-label="REF_PICKER_LABELS.openEntry"
                  @click.left.exact.prevent="emit('open-entry', entry.entry)"
                >
                  <UIcon
                    name="tabler:info-circle"
                    class="size-5"
                  />
                </button>
              </div>

              <!-- Метка конца показанной части: дойдя до неё, список
                дорисовывает следующую порцию -->
              <div
                v-if="hasMoreEntries"
                ref="entriesEndMarker"
                class="h-px"
              />
            </div>

            <div
              v-else
              class="py-8 text-center text-sm text-dimmed"
            >
              {{ emptyMessage }}
            </div>
          </div>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex items-center justify-between gap-3">
        <span class="text-xs text-dimmed">
          {{ REF_PICKER_LABELS.selectedPrefix }}{{ selectedEntries.length }}
        </span>

        <div class="flex gap-3">
          <UButton
            :label="MODAL_BUTTON_LABELS.cancel"
            color="neutral"
            variant="ghost"
            @click.left.exact.prevent="handleModalClose"
          />

          <UButton
            v-if="extraActionLabel"
            :label="extraActionLabel"
            :icon="extraActionIcon"
            color="primary"
            variant="soft"
            :disabled="!canConfirm"
            @click.left.exact.prevent="runExtraAction"
          />

          <UButton
            :label="confirmLabel"
            color="primary"
            :disabled="!canConfirm"
            @click.left.exact.prevent="confirmSelection"
          />
        </div>
      </div>
    </template>
  </UDraggableModal>
</template>
