<script setup lang="ts">
  import type {
    CreatureAction,
    CreatureMythic,
    DnDCreature,
  } from '@vtt/shared/system/dnd.js';

  import type {
    CreatureActionSection,
    CreatureActionSectionKey,
  } from '../constants';

  import { computed, ref } from 'vue';

  import { patchCreatureMythic } from '@vtt/shared/system/dnd.js';

  import { SHEET_FILTER_LABELS } from '../../actor/constants';
  import FilterChip from '../../actor/FilterChip.vue';
  import FilterResetButton from '../../actor/FilterResetButton.vue';
  import SheetSearchInput from '../../actor/SheetSearchInput.vue';
  import {
    CREATURE_ACTION_SECTIONS,
    CREATURE_EMPTY_LABELS,
  } from '../constants';
  import CreatureActionsBlock from '../CreatureActionsBlock.vue';

  interface Props {
    creature: DnDCreature;
    isEditMode: boolean;
    /** Режим только просмотр (компендиум) */
    isReadOnly?: boolean;
  }

  const props = withDefaults(defineProps<Props>(), {
    isReadOnly: false,
  });

  const emit = defineEmits<{
    'update:actions': [actions: CreatureAction[]];
    'update:bonusActions': [actions: CreatureAction[]];
    'update:reactions': [actions: CreatureAction[]];
    'update:legendaryActions': [actions: CreatureAction[]];
    'update:legendaryCount': [count: number];
    'update:legendaryDescription': [description: string];
    'update:mythic': [mythic: CreatureMythic];
  }>();

  const searchQuery = ref('');

  /** Отмеченные чипами разделы; пусто — вкладка показывает все */
  const pickedSections = ref<Set<CreatureActionSectionKey>>(new Set());

  /**
   * Записи раздела: легендарные и мифические лежат внутри своих блоков данных,
   * и блока мифических у большинства существ нет.
   */
  function getSectionActions(key: CreatureActionSectionKey): CreatureAction[] {
    const system = props.creature.system;

    if (key === 'legendary') {
      return system.legendary.actions;
    }

    if (key === 'mythic') {
      return system.mythic?.actions ?? [];
    }

    return system[key];
  }

  /** Вводный текст раздела; у раздела без него — пустая строка */
  function getSectionDescription(key: CreatureActionSectionKey): string {
    const { legendary, mythic } = props.creature.system;

    if (key === 'legendary') {
      return legendary.description ?? '';
    }

    if (key === 'mythic') {
      return mythic?.description ?? '';
    }

    return '';
  }

  /** Есть ли разделу что показать: записи либо один вводный текст */
  function hasSectionContent(key: CreatureActionSectionKey): boolean {
    return (
      getSectionActions(key).length > 0 || getSectionDescription(key) !== ''
    );
  }

  /**
   * Разделы, которые есть у существа: по ним и отбирают. В режиме правки видны
   * все — иначе в пустой раздел нечем было бы добавить запись.
   */
  const availableSections = computed(() =>
    CREATURE_ACTION_SECTIONS.filter(
      (section) => props.isEditMode || hasSectionContent(section.key),
    ),
  );

  /** Стоит ли чип раздела в ряду: редкий раздел занимает место, только когда есть */
  function hasSectionChip(section: CreatureActionSection): boolean {
    return (
      !section.isRare || props.isEditMode || hasSectionContent(section.key)
    );
  }

  /** Разделы, чипы которых стоят в ряду отбора */
  const chipSections = computed(() =>
    CREATURE_ACTION_SECTIONS.filter(hasSectionChip),
  );

  /**
   * Действующий отбор: отмеченные чипами разделы. Раздел, чей чип ушёл из ряда
   * вместе с последней записью, вкладку больше не сужает — снять его было бы
   * нечем.
   */
  const activeSections = computed(() =>
    chipSections.value
      .map((section) => section.key)
      .filter((key) => pickedSections.value.has(key)),
  );

  /** Вкладка сужена: отбор есть что сбросить */
  const hasAnyFilter = computed(
    () => activeSections.value.length > 0 || searchQuery.value.trim() !== '',
  );

  /**
   * Чипы разделов в постоянном порядке: разделы задаёт не запись существа, а
   * сами правила, поэтому чип остаётся в ряду и у пустого раздела — иначе ряд
   * отбора менялся бы от существа к существу. Исключение — редкие разделы.
   */
  const sectionChips = computed(() =>
    chipSections.value.map((section) => ({
      ...section,
      isPicked: activeSections.value.includes(section.key),
    })),
  );

  /**
   * Разделы на виду после отбора по чипам, уже со всем, что нужно списку:
   * счётчик легендарных действий есть только у своего раздела.
   */
  const visibleSections = computed(() => {
    const picked =
      activeSections.value.length === 0
        ? availableSections.value
        : availableSections.value.filter((section) =>
            activeSections.value.includes(section.key),
          );

    return picked.map((section) => ({
      ...section,
      actions: getSectionActions(section.key),
      legendaryCount:
        section.key === 'legendary'
          ? props.creature.system.legendary.count
          : undefined,
      sectionDescription: getSectionDescription(section.key),
    }));
  });

  /**
   * Осталось ли на вкладке что-то под отбором. Считается по видимым разделам:
   * подпись «под отбор ничего не подошло» ставит вкладка, а не каждый раздел.
   */
  const hasVisibleRows = computed(() => {
    const query = searchQuery.value.trim().toLowerCase();

    if (!query) {
      return visibleSections.value.some((section) =>
        hasSectionContent(section.key),
      );
    }

    return visibleSections.value.some((section) =>
      getSectionActions(section.key).some(
        (action) =>
          action.name.toLowerCase().includes(query)
          || (action.nameEn ?? '').toLowerCase().includes(query),
      ),
    );
  });

  /** Вкладка пуста: у существа нет ни одной записи и ни одного вводного текста */
  const isEmpty = computed(
    () =>
      !CREATURE_ACTION_SECTIONS.some((section) =>
        hasSectionContent(section.key),
      ),
  );

  /** Ряд отбора: пустой вкладке он не нужен — ни отбирать, ни искать нечего */
  const hasFilterControls = computed(() => !isEmpty.value);

  /**
   * Нажатие на чип раздела: разделы набираются по одному, повторное нажатие
   * снимает раздел с отбора.
   *
   * @param key - раздел вкладки
   */
  function toggleSectionFilter(key: CreatureActionSectionKey): void {
    const next = new Set(pickedSections.value);

    if (next.has(key)) {
      next.delete(key);
    } else {
      next.add(key);
    }

    pickedSections.value = next;
  }

  /** Нажатие на «Сбросить»: вкладка возвращается целиком */
  function resetFilters(): void {
    pickedSections.value = new Set();
    searchQuery.value = '';
  }

  /**
   * Передаёт наверх блок мифических действий целиком: до первой правки его у
   * существа может не быть вовсе.
   *
   * @param changes - изменившиеся поля блока
   */
  function updateMythic(changes: Partial<CreatureMythic>): void {
    emit(
      'update:mythic',
      patchCreatureMythic(props.creature.system.mythic, changes),
    );
  }

  /**
   * Передаёт наверх вводный текст раздела.
   *
   * @param key - раздел вкладки
   * @param description - новый вводный текст
   */
  function handleSectionDescriptionUpdate(
    key: CreatureActionSectionKey,
    description: string,
  ): void {
    if (key === 'legendary') {
      emit('update:legendaryDescription', description);
    } else if (key === 'mythic') {
      updateMythic({ description });
    }
  }

  /**
   * Передаёт наверх обновлённый список раздела: каждый раздел живёт в своём
   * поле системы, и общего события у них нет.
   *
   * @param key - раздел вкладки
   * @param actions - новый список раздела
   */
  function handleSectionUpdate(
    key: CreatureActionSectionKey,
    actions: CreatureAction[],
  ): void {
    if (key === 'actions') {
      emit('update:actions', actions);
    } else if (key === 'bonusActions') {
      emit('update:bonusActions', actions);
    } else if (key === 'reactions') {
      emit('update:reactions', actions);
    } else if (key === 'mythic') {
      updateMythic({ actions });
    } else {
      emit('update:legendaryActions', actions);
    }
  }
</script>

<template>
  <div class="flex min-h-50 flex-1 flex-col space-y-3">
    <!-- Шапка вкладки одной строкой: слева чипы разделов, справа поиск и
      сброс. Ряд тот же, что у вкладок листа персонажа -->
    <div
      v-if="hasFilterControls"
      class="flex flex-wrap items-center gap-x-1.5 gap-y-2"
    >
      <FilterChip
        v-for="chip in sectionChips"
        :key="chip.key"
        :label="chip.chipLabel"
        :tooltip="chip.chipHint"
        :picked="chip.isPicked"
        @toggle="toggleSectionFilter(chip.key)"
      />

      <SheetSearchInput
        v-model="searchQuery"
        class="ml-auto"
      />

      <FilterResetButton
        v-if="hasAnyFilter"
        @reset="resetFilters"
      />
    </div>

    <!-- Разделы вкладки: между ними тот же промежуток, что между группами
      снаряжения на листе персонажа -->
    <div class="flex flex-col gap-5">
      <CreatureActionsBlock
        v-for="section in visibleSections"
        :key="section.key"
        :title="section.title"
        :section="section.key"
        mode="action"
        :actions="section.actions"
        :is-edit-mode="isEditMode"
        :is-read-only="isReadOnly"
        :creature-id="creature.id"
        :creature-name="creature.name"
        :search="searchQuery"
        :legendary-count="section.legendaryCount"
        :section-description="section.sectionDescription"
        :has-description="section.hasDescription"
        @update="handleSectionUpdate(section.key, $event)"
        @update:legendary-count="emit('update:legendaryCount', $event)"
        @update:section-description="
          handleSectionDescriptionUpdate(section.key, $event)
        "
      />
    </div>

    <!-- Пустая вкладка объясняется один раз: в режиме правки её место занимают
      заголовки разделов с кнопкой «Добавить» -->
    <p
      v-if="isEmpty && !isEditMode"
      class="py-4 text-center text-sm text-dimmed"
    >
      {{ CREATURE_EMPTY_LABELS.actions }}
    </p>

    <p
      v-else-if="hasAnyFilter && !hasVisibleRows"
      class="py-4 text-center text-sm text-dimmed"
    >
      {{ SHEET_FILTER_LABELS.empty }}
    </p>
  </div>
</template>
