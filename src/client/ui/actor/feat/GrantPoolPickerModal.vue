<script setup lang="ts">
  /**
   * Окно выбора значений дара: что строка выдаёт либо из чего игрок выбирает.
   *
   * Устроено как окно выбора записи компендиума (`CompendiumRefPickerModal`):
   * слева — откуда берутся значения и чем их сузить, справа — поиск и список с
   * отметками. Разница только в источнике: там записи паков, здесь справочники
   * правил и данные мира, у которых пака нет. Общий вид важнее общего кода —
   * автор ходит по обоим окнам подряд и не должен переучиваться.
   *
   * Левая колонка у дара — это ВИДЫ строки: у обычной строки он один и колонка
   * показывает только «Все», у смешанной («Умелый»: навык или инструмент) —
   * каждый вид своей строкой. Под ними фильтр: категория оружия, приём, к какой
   * характеристике относится навык.
   */

  import { computed, ref, watch } from 'vue';

  import { FilterListToolbar, FilterPanel } from '@/shared_ui/components';
  import UDraggableModal from '@/shared_ui/components/UDraggableModal.vue';
  import { useCompendiumView } from '@/shared_ui/composables/useCompendiumView';

  import {
    COMPENDIUM_LABELS,
    COMPENDIUM_PACK_BUTTON_CLASS,
    COMPENDIUM_PACK_BUTTON_IDLE_CLASS,
    COMPENDIUM_PACK_BUTTON_SELECTED_CLASS,
    MODAL_BUTTON_LABELS,
    POOL_PICKER_LABELS,
    REF_PICKER_LABELS,
  } from '../constants';
  import PickerListRow from '../PickerListRow.vue';
  import {
    buildPickerView,
    FILTER_PANEL_STORAGE_KEYS,
    orderedValueFormatter,
    PICKER_MAIN_FILTER_ID,
  } from '../utils/pickerFilters';

  /** Значение, доступное к выбору. */
  export interface PoolPickerOption {
    /** То, что уйдёт на лист (`sleightOfHand`, `battleaxe`) */
    value: string;
    /** Подпись для автора и игрока */
    name: string;
    /** Английское название — второй строкой; есть не у всех справочников */
    nameEn?: string;
    /** Вид дара, которому значение принадлежит: им работает левая колонка */
    group: string;
    /** Значение фильтра («Воинское», «Прорубание»); пусто — под фильтр не идёт */
    filter?: string;
  }

  /** Вид дара строки — строка левой колонки. */
  export interface PoolPickerGroup {
    id: string;
    name: string;
  }

  /** Псевдо-группа «все виды» — выбрана по умолчанию. */
  const ALL_GROUPS_ID = '__all__';

  const props = withDefaults(
    defineProps<{
      open: boolean;
      /** Заголовок окна — что именно выбирают */
      title: string;
      /** Виды дара строки в порядке показа */
      groups: PoolPickerGroup[];
      /** Все значения всех видов строки */
      options: PoolPickerOption[];
      /** Уже отмеченные значения строки */
      selected: string[];
      /** Подпись панели фильтра; пусто — общая «Фильтр» */
      filterLabel?: string;
      /**
       * Порядок значений фильтра. Пусто — по алфавиту; там, где порядок
       * содержательный (простое перед воинским), его задают списком.
       */
      filterOrder?: string[];
      /** Z-index (управляется вызывающим для bring-to-front) */
      zIndex?: number;
    }>(),
    { filterLabel: '', filterOrder: () => [], zIndex: undefined },
  );

  const emit = defineEmits<{
    'update:open': [value: boolean];
    /** Отметки подтверждены — строка забирает их целиком */
    'apply': [values: string[]];
  }>();

  const searchQuery = ref('');
  const selectedGroupId = ref<string>(ALL_GROUPS_ID);

  /** Отмеченные значения — правятся на копии, применяются кнопкой */
  const localSelected = ref<string[]>([]);

  const selectedKeys = computed(() => new Set(localSelected.value));

  /** Подпись панели фильтра: вызывающий мог её и не назвать */
  const filterPlaceholder = computed(
    () => props.filterLabel || REF_PICKER_LABELS.filterPlaceholder,
  );

  /**
   * Значения выбранного вида; «все» — весь набор строки. Пустое значение
   * фильтра снимается: пустая строка встала бы в панели безымянным вариантом.
   */
  const groupOptions = computed<PoolPickerOption[]>(() =>
    props.options
      .filter(
        (option) =>
          selectedGroupId.value === ALL_GROUPS_ID
          || option.group === selectedGroupId.value,
      )
      .map((option) => ({ ...option, filter: option.filter || undefined })),
  );

  /** Вид списка для общей панели фильтров: один фильтр строки дара */
  const pickerView = computed(() =>
    buildPickerView({ mainLabel: filterPlaceholder.value, mainPath: 'filter' }),
  );

  /** Порядок значений фильтра: его знает вызывающий, а не система */
  const pickerFormatters = computed(() => ({
    [PICKER_MAIN_FILTER_ID]: orderedValueFormatter(props.filterOrder),
  }));

  const { filteredEntries, resetFilters, filterController } = useCompendiumView(
    {
      view: pickerView,
      items: groupOptions,
      searchQuery,
      formatters: pickerFormatters,
    },
  );

  /** Значения после фильтра и поиска по подписи */
  const visibleOptions = computed<PoolPickerOption[]>(() =>
    filteredEntries.value.filter(
      (option): option is PoolPickerOption => 'value' in option,
    ),
  );

  /** Сколько значений у вида — числом в его строке слева */
  function groupCount(groupId: string): number {
    return props.options.filter((option) => option.group === groupId).length;
  }

  /**
   * Оформление строки левой колонки: выбранная подсвечена, прочие теплеют
   * только под курсором.
   *
   * @param isActive - выбрана ли строка
   */
  function sidebarButtonClass(isActive: boolean): string {
    const stateClass = isActive
      ? COMPENDIUM_PACK_BUTTON_SELECTED_CLASS
      : COMPENDIUM_PACK_BUTTON_IDLE_CLASS;

    return `${COMPENDIUM_PACK_BUTTON_CLASS} ${stateClass}`;
  }

  /**
   * Отмечает или снимает отметку со значения.
   *
   * @param value - значение набора
   */
  function toggleValue(value: string): void {
    localSelected.value = selectedKeys.value.has(value)
      ? localSelected.value.filter((selected) => selected !== value)
      : [...localSelected.value, value];
  }

  /** Отмечает всё, что сейчас показано: «все простые» одним движением */
  function selectVisible(): void {
    const known = new Set(localSelected.value);

    localSelected.value = [
      ...localSelected.value,
      ...visibleOptions.value
        .map((option) => option.value)
        .filter((value) => !known.has(value)),
    ];
  }

  /** Снимает отметки со всего, что сейчас показано */
  function clearVisible(): void {
    const shown = new Set(visibleOptions.value.map((option) => option.value));

    localSelected.value = localSelected.value.filter(
      (value) => !shown.has(value),
    );
  }

  function handleModalClose(): void {
    emit('update:open', false);
  }

  /** Отдаёт отметки строке и закрывает окно */
  function applySelection(): void {
    emit('apply', [...localSelected.value]);
    emit('update:open', false);
  }

  // Открытие сбрасывает поиск и фильтр и берёт отметки строки заново: окно одно
  // на всю форму, и прошлый его показ к этой строке отношения не имеет
  watch(
    () => props.open,
    (isOpen) => {
      if (!isOpen) {
        return;
      }

      searchQuery.value = '';
      selectedGroupId.value = ALL_GROUPS_ID;
      resetFilters();
      localSelected.value = [...props.selected];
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
        <!-- Колонка фильтров: общая панель приложения. Сверху — виды строки:
          сначала выбирают, ЧТО за значения, потом сужают, какие именно -->
        <FilterPanel
          :controller="filterController"
          :storage-key="FILTER_PANEL_STORAGE_KEYS.grantPool"
        >
          <div class="flex flex-col gap-1">
            <button
              type="button"
              :class="sidebarButtonClass(selectedGroupId === ALL_GROUPS_ID)"
              @click.left.exact.prevent="selectedGroupId = ALL_GROUPS_ID"
            >
              <span class="truncate">{{ POOL_PICKER_LABELS.allGroups }}</span>

              <span class="shrink-0 text-xs text-dimmed">
                {{ options.length }}
              </span>
            </button>

            <!-- Один вид собой колонку не наполняет: «Все» и он — одно и то же -->
            <template v-if="groups.length > 1">
              <button
                v-for="group in groups"
                :key="group.id"
                type="button"
                :class="sidebarButtonClass(selectedGroupId === group.id)"
                @click.left.exact.prevent="selectedGroupId = group.id"
              >
                <span class="truncate">{{ group.name }}</span>

                <span class="shrink-0 text-xs text-dimmed">
                  {{ groupCount(group.id) }}
                </span>
              </button>
            </template>
          </div>
        </FilterPanel>

        <!-- Значения выбранного вида -->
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
            <div
              v-if="visibleOptions.length > 0"
              class="flex flex-col divide-y divide-accented/25"
            >
              <PickerListRow
                v-for="option in visibleOptions"
                :key="option.value"
                :name="option.name"
                :name-en="option.nameEn"
                :badge="option.filter"
                :selected="selectedKeys.has(option.value)"
                @toggle="toggleValue(option.value)"
              />
            </div>

            <div
              v-else
              class="py-8 text-center text-sm text-dimmed"
            >
              {{ COMPENDIUM_LABELS.nothingFound }}
            </div>
          </div>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex items-center justify-between gap-3">
        <div class="flex items-center gap-2">
          <span class="text-xs text-dimmed">
            {{ REF_PICKER_LABELS.selectedPrefix }}{{ localSelected.length }}
          </span>

          <!-- Отметить показанное: отобрал «Простое» — и взял его целиком -->
          <UButton
            :label="POOL_PICKER_LABELS.selectVisible"
            color="neutral"
            variant="soft"
            size="xs"
            :disabled="visibleOptions.length === 0"
            @click.left.exact.prevent="selectVisible"
          />

          <UButton
            :label="POOL_PICKER_LABELS.clearVisible"
            color="neutral"
            variant="ghost"
            size="xs"
            :disabled="visibleOptions.length === 0"
            @click.left.exact.prevent="clearVisible"
          />
        </div>

        <div class="flex gap-3">
          <UButton
            :label="MODAL_BUTTON_LABELS.cancel"
            color="neutral"
            variant="ghost"
            @click.left.exact.prevent="handleModalClose"
          />

          <UButton
            :label="MODAL_BUTTON_LABELS.apply"
            color="primary"
            @click.left.exact.prevent="applySelection"
          />
        </div>
      </div>
    </template>
  </UDraggableModal>
</template>
