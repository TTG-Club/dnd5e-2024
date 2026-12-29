<script setup lang="ts">
  import type {
    ClassDefinition,
    ClassFeature,
    ClassLevelEntry,
    FeatChoice,
    SubclassDefinition,
  } from '@vtt/shared/system/dnd.js';

  import { computed, nextTick, ref } from 'vue';

  import ItemDescriptionRenderer from '@/shared_ui/components/ItemDescriptionRenderer.vue';
  import { useChatStore } from '@/stores/chatStore';
  import {
    classOwnCounterDefinitions,
    findSubclassDefinition,
    subclassCounterDefinitions,
    toolProficiencyLabel,
    withCounterTableColumns,
    withSubclassRecords,
  } from '@vtt/shared/system/dnd.js';

  import { useClassCatalog } from '../../../composables/useClassCatalog';
  import { useSourceLabels } from '../../../composables/useSourceLabel';
  import { useWeaponProficiencyLabels } from '../../../composables/useWeaponProficiencyLabels';
  import { copySubclassToWorkshop } from '../../../composables/workshopCopy';
  import {
    DETAIL_COLUMN_CLASS,
    DETAIL_KINDS,
    DETAIL_TABS_UI,
    DetailCard,
    DetailSection,
    DetailStat,
    DetailStats,
    DetailWindow,
  } from '../../detail';
  import SystemTabs from '../../tabs/SystemTabs.vue';
  import { WindowHeaderButton } from '../../window';
  import {
    ABILITY_DELIMITER_LABELS,
    ABILITY_LABELS,
    ARMOR_PROF_SHORT_LABELS,
    CASTER_TYPE_LABELS,
    CLASS_DETAIL_LABELS,
    CLASS_LEVEL_TABLE_LABELS,
    COPY_TO_ITEMS_LABEL,
    FORM_FIELD_LABELS,
    FORM_TAB_LABELS,
    GRANT_SECTION_LABELS,
    HIT_DIE_LETTER,
    SELECT_FOR_ACTOR_LABEL,
    SKILL_LABELS,
    TOOL_PROF_LABELS,
  } from '../constants';
  import ItemEffectsView from '../ItemEffectsView.vue';
  import SourceBadge from '../SourceBadge.vue';
  import StartingEquipmentOptionBody from '../StartingEquipmentOptionBody.vue';
  import { formatLevelBadge } from '../utils/formatLevelBadge';
  import ClassFeatureChoicesView from './ClassFeatureChoicesView.vue';

  /**
   * Строка владения: подписи категорий и приписка свободным текстом через запятую.
   * Так же их склеивает сайт — приписка там дополняет список, а не заменяет его.
   *
   * @param labels - подписи выбранных категорий
   * @param custom - приписка записи; пусто — её нет
   * @returns строка для плитки; «Нет», когда не задано ничего
   */
  function joinProficiency(labels: string[], custom?: string): string {
    const parts = custom?.trim() ? [...labels, custom.trim()] : labels;

    return parts.length > 0 ? parts.join(', ') : CLASS_DETAIL_LABELS.empty;
  }

  /** Проверяет, является ли умение генеричной заглушкой подкласса («Умение подкласса», «Подкласс воина») */
  function isSubclassPlaceholder(feature: ClassFeature): boolean {
    return (
      feature.name === CLASS_DETAIL_LABELS.subclassFeature
      || feature.name.startsWith(CLASS_DETAIL_LABELS.subclassPrefix)
    );
  }

  /** Запись кости хитов класса: «к8» */
  function formatHitDie(die: number): string {
    return `${HIT_DIE_LETTER}${die}`;
  }

  /** Извлекает значение динамической колонки из строки таблицы уровней */
  function getCellValue(row: ClassLevelEntry, key: string): string | number {
    const value = row[key];

    if (typeof value === 'string' || typeof value === 'number') {
      return value;
    }

    return '—';
  }

  const props = defineProps<{
    /** Открыто ли модальное окно */
    open: boolean;
    /** Определение класса для отображения */
    classDefinition: ClassDefinition | null;
    /** Пак записи; пусто — не известен, подклассы клеятся из первого пака с ней */
    packId?: string;
    /** Z-index модалки */
    zIndex?: number;
    /** Смещение позиции для каскадного расположения */
    positionOffset?: number;
    /** Показать кнопку «Выбрать» (окно открыто из выбора класса для персонажа) */
    showSelectButton?: boolean;
    /**
     * Показать кнопки копирования в «Мастерскую» — у класса и у каждого его
     * подкласса (окно открыто из компендиума)
     */
    showCopyButton?: boolean;
  }>();

  const emit = defineEmits<{
    'update:open': [value: boolean];
    'bring-to-front': [];
    /** Класс копируют в «Мастерскую» */
    'copy': [];
    /** Запись выбрана для листа персонажа */
    'select': [];
  }>();

  const { recordsFor } = useClassCatalog();

  /**
   * Класс, который показываем: к записи приклеены подклассы — свои из того же
   * пака и заведённые в мире отдельными записями. Окно открывают по самой
   * записи (панель предметов, браузер компендиума, ссылка из описания), а там
   * их ещё нет.
   */
  const displayedClass = computed(() =>
    props.classDefinition
      ? withSubclassRecords(
          props.classDefinition,
          recordsFor({ key: props.classDefinition.key, packId: props.packId }),
        )
      : null,
  );

  /**
   * Заголовок списка навыков на выбор: «Можно выбрать 2 навыка». Число стоит
   * между приставкой и хвостом, поэтому подпись склеивается строкой, а не
   * шаблоном: подстановки подряд форматтер вправе разорвать переносом.
   */
  const skillChoicesTitle = computed(
    () =>
      CLASS_DETAIL_LABELS.skillChoicesPrefix
      + (displayedClass.value?.skillChoices.count ?? 0)
      + CLASS_DETAIL_LABELS.skillChoicesSuffix,
  );

  /**
   * Основные характеристики строкой: «Сила и Телосложение», «Сила или
   * Ловкость». Разделитель приходит записью — у одной характеристики его нет,
   * а у списка без разделителя остаётся запятая.
   */
  const primaryAbilitiesLabel = computed(() => {
    const abilities = displayedClass.value?.primaryAbilities ?? [];

    const labels = abilities.map(
      (ability) => ABILITY_LABELS[ability] ?? ability,
    );

    const delimiter = displayedClass.value?.primaryAbilitiesDelimiter;

    if (labels.length < 2 || !delimiter) {
      return labels.join(', ');
    }

    const head = labels.slice(0, -1).join(', ');
    const last = labels[labels.length - 1];

    return `${head} ${ABILITY_DELIMITER_LABELS[delimiter]} ${last}`;
  });

  const { getSourceLabel } = useSourceLabels();
  const { weaponProficiencyLabel } = useWeaponProficiencyLabels();

  /**
   * Ключ подкласса, выбранного для просмотра таблицы; `null` — не выбран.
   *
   * Ключ, а не название: два выпуска одного подкласса носят одно имя, и по
   * имени выбор всегда попадал бы в первый из них.
   */
  const selectedSubclassKey = ref<string | null>(null);

  /** Выбранный подкласс записи; null — подкласс не выбран. */
  const selectedSubclass = computed(() => {
    if (!selectedSubclassKey.value) {
      return null;
    }

    return displayedClass.value
      ? (findSubclassDefinition(displayedClass.value, selectedSubclassKey.value)
          ?? null)
      : null;
  });

  /**
   * Строка владения инструментами. Класс хранит его человекочитаемым текстом, а
   * не ключами словаря, поэтому подпись собирает общий разбор — иначе позиция,
   * пришедшая ссылкой разметки, показывалась бы этой ссылкой целиком.
   */
  const toolProficienciesDisplay = computed(() =>
    (displayedClass.value?.toolProficiencies ?? [])
      .map((tool) => TOOL_PROF_LABELS[tool] ?? toolProficiencyLabel(tool))
      .join(', '),
  );

  /** Все умения базового класса сгруппированные по уровню */
  const featuresByLevel = computed(() => {
    const classDef = displayedClass.value;

    if (!classDef) {
      return new Map<number, ClassFeature[]>();
    }

    const map = new Map<number, ClassFeature[]>();

    // Умения ТОЛЬКО базового класса
    for (const feature of classDef.features) {
      if (selectedSubclass.value && isSubclassPlaceholder(feature)) {
        continue;
      }

      const level = feature.level;
      const existing = map.get(level) ?? [];

      existing.push(feature);
      map.set(level, existing);
    }

    // Умения выбранного подкласса
    if (selectedSubclass.value) {
      for (const feature of selectedSubclass.value.features) {
        const level = feature.level;
        const existing = map.get(level) ?? [];

        existing.push(feature);
        map.set(level, existing);
      }
    }

    // Сортируем фичи внутри одного уровня (сначала базовые, потом подкласса)
    for (const [level, features] of map.entries()) {
      features.sort((a, b) => {
        if (a.subclassKey && !b.subclassKey) {
          return 1;
        }

        if (!a.subclassKey && b.subclassKey) {
          return -1;
        }

        return 0;
      });

      map.set(level, features);
    }

    return map;
  });

  /**
   * Выборы даров записи и её умений: из них выводятся колонки количества
   * («Приёмы» воина). Ряд по уровням у выбора задан ступенями, и колонкой его
   * набирать второй раз не нужно.
   *
   * @param definition - класс либо подкласс
   */
  function classChoices(
    definition: Pick<ClassDefinition, 'featData' | 'features'>,
  ): FeatChoice[] {
    const own = definition.featData?.choices ?? [];

    const fromFeatures = (definition.features ?? []).flatMap(
      (feature) => feature.featData?.choices ?? [],
    );

    return [...own, ...fromFeatures];
  }

  /**
   * Таблица класса вместе с колонками его ресурсов: ресурс, отмеченный
   * «Показывать в таблице», рисуется колонкой, а её ряд по уровням берётся из
   * прогрессии либо формулы самого ресурса — второй раз автор их не набирает.
   *
   * Считается при показе, а не хранится: иначе колонка разошлась бы с ресурсом
   * при первой же его правке.
   */
  const classTable = computed(() => {
    const definition = displayedClass.value;

    if (!definition) {
      return { levelTable: [], tableColumns: [] };
    }

    // Свои ресурсы класса: ресурсы подклассов из общего списка выгрузки в
    // таблицу самого класса не идут — колонку даёт выбранный подкласс
    return withCounterTableColumns(
      definition.levelTable ?? [],
      definition.tableColumns ?? [],
      classOwnCounterDefinitions(definition),
      classChoices(definition),
    );
  });

  /** То же для выбранного подкласса: его ресурсы дают свои колонки. */
  const subclassTable = computed(() => {
    const definition = displayedClass.value;
    const subclass = selectedSubclass.value;

    if (!definition || !subclass) {
      return null;
    }

    return withCounterTableColumns(
      subclass.levelTable ?? [],
      subclass.tableColumns ?? [],
      subclassCounterDefinitions(definition, subclass.key),
      classChoices(subclass),
    );
  });

  /** Активная таблица уровней — базовые данные, дополненные колонками подкласса */
  const activeLevelTable = computed(() => {
    const baseTable = classTable.value.levelTable;

    if (selectedSubclass.value) {
      const subclassRows = subclassTable.value?.levelTable ?? [];

      if (subclassRows.length > 0) {
        // Мержим строки: базовые данные + данные подкласса для каждого уровня
        return baseTable.map((baseRow) => {
          const subclassRow = subclassRows.find(
            (subRow) => subRow.level === baseRow.level,
          );

          return subclassRow ? { ...baseRow, ...subclassRow } : baseRow;
        });
      }
    }

    return baseTable;
  });

  /** Активные колонки таблицы — базовые + колонки подкласса (если есть) */
  const activeTableColumns = computed(() => {
    const baseColumns = classTable.value.tableColumns;
    const subclassColumns = subclassTable.value?.tableColumns ?? [];

    return subclassColumns.length > 0
      ? [...baseColumns, ...subclassColumns]
      : baseColumns;
  });

  /** Активная заклинательная конфигурация — подкласса (если выбран и имеет свою) или базового класса */
  const activeSpellcasting = computed(() => {
    if (selectedSubclass.value?.spellcasting) {
      return selectedSubclass.value.spellcasting;
    }

    return displayedClass.value?.spellcasting ?? null;
  });

  /** Есть ли у таблицы колонки с группировкой (двухуровневая шапка) */
  const hasGroupedColumns = computed(() => {
    return activeTableColumns.value.some((column) => !!column.children?.length);
  });

  /** Плоский список всех колонок (раскрытые группы) для рендера ячеек */
  const flatColumns = computed(() => {
    const cols: Array<{ key: string; widthClass: string }> = [];

    for (const column of activeTableColumns.value) {
      if (column.children?.length) {
        for (const child of column.children) {
          cols.push({ key: child.key, widthClass: 'w-6.5' });
        }
      } else if (column.key) {
        cols.push({ key: column.key, widthClass: 'w-16' });
      }
    }

    return cols;
  });

  /** Строка владений доспехами */
  const armorProfLabel = computed(() => {
    const classDef = displayedClass.value;

    if (!classDef) {
      return CLASS_DETAIL_LABELS.empty;
    }

    return joinProficiency(
      classDef.armorProficiencies.map(
        (armor) => ARMOR_PROF_SHORT_LABELS[armor] ?? armor,
      ),
      classDef.armorProficienciesCustom,
    );
  });

  /** Строка владений оружием */
  const weaponProfLabel = computed(() => {
    const classDef = displayedClass.value;

    if (!classDef) {
      return CLASS_DETAIL_LABELS.empty;
    }

    return joinProficiency(
      classDef.weaponProficiencies.map((weapon) =>
        weaponProficiencyLabel(weapon, true),
      ),
      classDef.weaponProficienciesCustom,
    );
  });

  /** Отсортированные умения класса по уровню */
  const sortedFeatures = computed(() => {
    if (!displayedClass.value) {
      return [];
    }

    return [...displayedClass.value.features].sort((a, b) => a.level - b.level);
  });

  /** Хранит ID развернутых подклассов */
  const expandedSubclasses = ref<Set<string>>(new Set());

  /** Пункт выбора подкласса: подпись с источником и ключ-значение. */
  interface SubclassOption {
    label: string;
    value: string;
  }

  /**
   * Подпись подкласса в списке выбора: название и книга. Книга нужна там же,
   * где ключ, — одноимённые выпуски подкласса без неё выглядят повтором.
   *
   * @param subclass - подкласс записи
   */
  function subclassOptionLabel(
    subclass: Pick<SubclassDefinition, 'name' | 'sourceKey' | 'source'>,
  ): string {
    const sourceLabel = getSourceLabel(subclass.sourceKey, subclass.source);

    return sourceLabel
      ? `${subclass.name}${CLASS_DETAIL_LABELS.subclassSourceSeparator}${sourceLabel}`
      : subclass.name;
  }

  /** Опции для выбора подкласса */
  const subclassOptions = computed((): SubclassOption[] => {
    const classDef = displayedClass.value;

    if (!classDef || !classDef.subclasses) {
      return [];
    }

    return classDef.subclasses.map((subclass) => ({
      label: subclassOptionLabel(subclass),
      value: subclass.key,
    }));
  });

  /** Подпись выбранного подкласса в поле выбора; пусто — не выбран. */
  const selectedSubclassLabel = computed(() =>
    selectedSubclass.value ? subclassOptionLabel(selectedSubclass.value) : '',
  );

  const chatStore = useChatStore();

  /**
   * Копирует подкласс отдельной записью. Копию собирает окно, а не тот, кто
   * его открыл: контракт карточки ядра знает только копирование всей записи.
   * Подкласс берётся у показанного класса — у него уже уникальные ключи
   * подклассов и общий список ресурсов.
   *
   * @param subclass - подкласс показанного класса
   */
  function copySubclass(subclass: SubclassDefinition): void {
    if (!displayedClass.value) {
      return;
    }

    copySubclassToWorkshop(
      chatStore.getSocket(),
      displayedClass.value,
      subclass,
      props.packId,
    );
  }

  /**
   * Подсказка кнопки копирования в шапке: с выбранным подклассом она копирует
   * только его.
   */
  const headerCopyLabel = computed(() =>
    selectedSubclass.value
      ? CLASS_DETAIL_LABELS.copySubclass
      : COPY_TO_ITEMS_LABEL,
  );

  /**
   * Копирование из шапки. Выбранный в окне подкласс — это то, что смотрят
   * сейчас, и копировать ради него весь класс со всеми подклассами незачем:
   * уходит один подкласс со ссылкой на класс компендиума.
   */
  function copyFromHeader(): void {
    if (selectedSubclass.value) {
      copySubclass(selectedSubclass.value);

      return;
    }

    emit('copy');
  }

  function toggleSubclass(key: string) {
    if (expandedSubclasses.value.has(key)) {
      expandedSubclasses.value.delete(key);
    } else {
      expandedSubclasses.value.add(key);
    }
  }

  /** Вкладки окна класса */
  const CLASS_DETAIL_TAB = {
    general: 'general',
    progression: 'progression',
    subclasses: 'subclasses',
    effects: 'effects',
  } as const;

  /** Открытая вкладка */
  const activeTab = ref<string | number>(CLASS_DETAIL_TAB.general);

  /**
   * Вкладки: описание класса, таблица с умениями, подклассы и эффекты самого
   * класса. Последние две — только когда показать есть что.
   */
  const tabItems = computed(() => {
    const items: { label: string; slot: string; value: string }[] = [
      {
        label: FORM_TAB_LABELS.main,
        slot: CLASS_DETAIL_TAB.general,
        value: CLASS_DETAIL_TAB.general,
      },
      {
        label: CLASS_DETAIL_LABELS.tabProgression,
        slot: CLASS_DETAIL_TAB.progression,
        value: CLASS_DETAIL_TAB.progression,
      },
    ];

    if (displayedClass.value?.subclasses?.length) {
      items.push({
        label: CLASS_DETAIL_LABELS.tabSubclasses,
        slot: CLASS_DETAIL_TAB.subclasses,
        value: CLASS_DETAIL_TAB.subclasses,
      });
    }

    if (displayedClass.value?.activeEffects?.length) {
      items.push({
        label: FORM_TAB_LABELS.effects,
        slot: CLASS_DETAIL_TAB.effects,
        value: CLASS_DETAIL_TAB.effects,
      });
    }

    return items;
  });

  /** Подпись списка подклассов: «Боевой архетип (3 ур.)» */
  const subclassesTitle = computed(() =>
    displayedClass.value
      ? `${displayedClass.value.subclassLabel} (${formatLevelBadge(displayedClass.value.subclassLevel)})`
      : '',
  );

  /** Плитка магии: «Магия · Полный заклинатель» */
  const spellcastingLabel = computed(() => {
    const spellcasting = activeSpellcasting.value;

    return spellcasting
      ? `${CLASS_DETAIL_LABELS.spellcastingPrefix} ${CASTER_TYPE_LABELS[spellcasting.type] ?? spellcasting.type}`
      : '';
  });

  /** Спасброски класса строкой */
  const savingThrowsLabel = computed(() =>
    (displayedClass.value?.savingThrowProficiencies ?? [])
      .map((ability) => ABILITY_LABELS[ability] ?? ability)
      .join(', '),
  );

  /**
   * Прокрутка до умения из таблицы уровней. Умения подкласса лежат на соседней
   * вкладке в свёрнутой карточке: сначала открываем и то и другое.
   *
   * @param feature - умение, по которому щёлкнули
   */
  async function scrollToFeature(feature: ClassFeature): Promise<void> {
    if (feature.subclassKey) {
      expandedSubclasses.value.add(feature.subclassKey);
      activeTab.value = CLASS_DETAIL_TAB.subclasses;
      await nextTick();
    }

    document
      .getElementById(`feature-${feature.key}`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
</script>

<template>
  <DetailWindow
    :open="open"
    :title="displayedClass?.name ?? CLASS_DETAIL_LABELS.fallbackTitle"
    :subtitle="displayedClass?.nameEn || undefined"
    :kind="DETAIL_KINDS.class"
    persist-key="ClassDetailModal"
    :source-key="displayedClass?.sourceKey"
    :source="displayedClass?.source"
    :is-srd="displayedClass?.isSRD !== false"
    :position-offset="positionOffset"
    :initial-width="1000"
    :initial-height="700"
    :min-width="360"
    :min-height="400"
    :z-index="zIndex"
    @update:open="emit('update:open', $event)"
    @bring-to-front="emit('bring-to-front')"
  >
    <template #actions>
      <WindowHeaderButton
        v-if="showCopyButton"
        icon="tabler:copy"
        :label="headerCopyLabel"
        @click="copyFromHeader"
      />

      <WindowHeaderButton
        v-if="showSelectButton"
        icon="tabler:check"
        :label="SELECT_FOR_ACTOR_LABEL"
        @click="emit('select')"
      />
    </template>

    <template #default>
      <!-- Скрытые вкладки не выгружаются: таблица прокручивает к умениям
        подкласса, которые лежат на соседней вкладке -->
      <SystemTabs
        v-if="displayedClass"
        v-model="activeTab"
        :items="tabItems"
        :unmount-on-hide="false"
        :class="DETAIL_COLUMN_CLASS"
        :ui="DETAIL_TABS_UI"
      >
        <!-- Основное: показатели, описание, навыки и снаряжение -->
        <template #general>
          <div class="flex flex-col gap-4">
            <DetailStats>
              <DetailStat
                v-if="primaryAbilitiesLabel"
                :label="CLASS_DETAIL_LABELS.primaryAbilities"
                :value="primaryAbilitiesLabel"
              />

              <DetailStat
                :label="CLASS_DETAIL_LABELS.hitDie"
                :value="formatHitDie(displayedClass.hitDie)"
                tone="primary"
              />

              <DetailStat
                :label="GRANT_SECTION_LABELS.savingThrows"
                :value="savingThrowsLabel"
              />

              <!-- Заклинатели и подклассы с магией -->
              <DetailStat
                v-if="activeSpellcasting"
                :label="spellcastingLabel"
                :value="
                  ABILITY_LABELS[activeSpellcasting.ability]
                  ?? activeSpellcasting.ability
                "
                tone="magic"
              />

              <DetailStat
                :label="CLASS_DETAIL_LABELS.equipmentProficiency"
                :value="armorProfLabel"
              />

              <DetailStat
                :label="CLASS_DETAIL_LABELS.weaponProficiency"
                :value="weaponProfLabel"
              />

              <DetailStat
                v-if="displayedClass.toolProficiencies?.length"
                :label="GRANT_SECTION_LABELS.tools"
                :value="toolProficienciesDisplay"
              />
            </DetailStats>

            <DetailSection
              v-if="displayedClass.description"
              :title="FORM_FIELD_LABELS.description"
            >
              <ItemDescriptionRenderer :content="displayedClass.description" />
            </DetailSection>

            <DetailSection :title="skillChoicesTitle">
              <div class="flex flex-wrap gap-1.5">
                <UBadge
                  v-for="skill in displayedClass.skillChoices.from"
                  :key="skill"
                  :label="SKILL_LABELS[skill] ?? skill"
                  color="neutral"
                  variant="soft"
                  size="md"
                />
              </div>
            </DetailSection>

            <DetailSection
              v-if="displayedClass.startingEquipment?.length"
              :title="CLASS_DETAIL_LABELS.startingEquipment"
            >
              <div
                v-for="eq in displayedClass.startingEquipment"
                :key="eq.key"
                class="flex gap-1.5 rounded-lg border border-default/50 bg-elevated/30 px-3 py-2 text-sm text-toned"
              >
                <span class="font-bold text-muted">{{ eq.key }})</span>

                <StartingEquipmentOptionBody :option="eq" />
              </div>
            </DetailSection>
          </div>
        </template>

        <!-- Таблица уровней и умения класса -->
        <template #progression>
          <div class="flex flex-col gap-4">
            <!-- Выбор подкласса для таблицы -->
            <div
              v-if="displayedClass.subclasses?.length > 0"
              class="flex w-full items-center rounded-lg border border-default/50 bg-elevated/30 p-1 sm:w-96"
            >
              <span class="pl-2 text-xs font-medium text-muted">
                {{ CLASS_DETAIL_LABELS.subclassPickerPrefix }}
              </span>

              <USelectMenu
                v-model="selectedSubclassKey"
                :items="subclassOptions"
                value-key="value"
                :placeholder="CLASS_DETAIL_LABELS.subclassPickerPlaceholder"
                variant="none"
                class="min-w-0 flex-1"
                :ui="{ content: 'min-w-fit' }"
                :searchable="false"
              >
                <template #label>
                  <span class="truncate">
                    {{
                      selectedSubclassLabel
                      || CLASS_DETAIL_LABELS.subclassPickerPlaceholder
                    }}
                  </span>
                </template>
              </USelectMenu>

              <UButton
                v-if="selectedSubclassKey"
                icon="tabler:x"
                color="neutral"
                variant="ghost"
                size="2xs"
                class="mr-1"
                :padded="false"
                @click.left.exact.prevent="selectedSubclassKey = null"
              />
            </div>

            <DetailSection :title="CLASS_DETAIL_LABELS.levelTableTitle">
              <div
                class="custom-scrollbar w-full overflow-hidden overflow-x-auto rounded-lg border border-default/50"
              >
                <table class="w-full min-w-175 table-fixed text-xs">
                  <colgroup>
                    <col class="w-10" />

                    <col class="w-12" />

                    <col />

                    <col
                      v-for="col in flatColumns"
                      :key="'colgroup_' + col.key"
                      :class="col.widthClass"
                    />
                  </colgroup>

                  <thead>
                    <tr class="bg-elevated/50">
                      <th
                        class="w-10 px-2 py-1.5 text-left align-middle text-muted"
                        :rowspan="hasGroupedColumns ? 2 : 1"
                      >
                        {{ CLASS_LEVEL_TABLE_LABELS.columnLevel }}
                      </th>

                      <th
                        class="w-12 px-2 py-1.5 text-left align-middle text-muted"
                        :rowspan="hasGroupedColumns ? 2 : 1"
                      >
                        {{ CLASS_LEVEL_TABLE_LABELS.columnProficiency }}
                      </th>

                      <th
                        class="px-2 py-1.5 text-left align-middle text-muted"
                        :rowspan="hasGroupedColumns ? 2 : 1"
                      >
                        {{ CLASS_LEVEL_TABLE_LABELS.columnFeatures }}
                      </th>

                      <!-- Динамические колонки (Верхний уровень) -->
                      <th
                        v-for="col in activeTableColumns"
                        :key="col.key || col.label"
                        class="px-1 py-1.5 text-center align-middle text-muted"
                        :class="
                          col.children ? 'border-b border-default/50' : ''
                        "
                        :colspan="col.children ? col.children.length : 1"
                        :rowspan="col.children ? 1 : hasGroupedColumns ? 2 : 1"
                      >
                        {{ col.label }}
                      </th>
                    </tr>

                    <tr
                      v-if="hasGroupedColumns"
                      class="bg-elevated/50"
                    >
                      <template
                        v-for="col in activeTableColumns"
                        :key="col.label + '_group'"
                      >
                        <th
                          v-for="child in col.children || []"
                          :key="child.key"
                          class="px-0 py-1.5 text-center text-[11px] font-medium text-muted"
                        >
                          {{ child.label }}
                        </th>
                      </template>
                    </tr>
                  </thead>

                  <tbody>
                    <tr
                      v-for="row in activeLevelTable"
                      :key="row.level"
                      class="border-t border-default/30"
                    >
                      <td class="px-2 py-1 align-top text-toned">
                        {{ row.level }}
                      </td>

                      <td class="px-2 py-1 align-top text-muted">
                        +{{ row.proficiencyBonus }}
                      </td>

                      <td
                        class="px-2 py-1 align-top wrap-break-word whitespace-normal text-toned"
                      >
                        <template v-if="featuresByLevel.get(row.level)?.length">
                          <span
                            v-for="(feature, index) in featuresByLevel.get(
                              row.level,
                            )!"
                            :key="feature.key"
                          >
                            <button
                              class="transition-colors hover:underline focus:outline-none"
                              :class="
                                feature.subclassKey
                                  ? 'text-primary'
                                  : 'text-toned hover:text-primary'
                              "
                              @click.left.exact.prevent="
                                scrollToFeature(feature)
                              "
                            >
                              {{ feature.name }}
                            </button>

                            <span
                              v-if="
                                index
                                < featuresByLevel.get(row.level)!.length - 1
                              "
                              >,
                            </span>
                          </span>
                        </template>

                        <span
                          v-else
                          class="text-dimmed"
                          >—</span
                        >
                      </td>

                      <td
                        v-for="col in flatColumns"
                        :key="col.key"
                        class="px-0 py-1 text-center align-top font-mono text-[11px] text-muted"
                      >
                        {{ getCellValue(row, col.key) }}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </DetailSection>

            <DetailSection
              v-if="displayedClass.features.length > 0"
              :title="CLASS_DETAIL_LABELS.featuresTitle"
            >
              <DetailCard
                v-for="feature in sortedFeatures"
                :id="`feature-${feature.key}`"
                :key="feature.key"
                :title="feature.name"
                :level="formatLevelBadge(feature.level)"
              >
                <ItemDescriptionRenderer :content="feature.description" />

                <!-- Варианты умения: манёвры, воззвания, боевые стили.
                  Свёрнуты: развёрнутыми они закрыли бы собой весь класс -->
                <ClassFeatureChoicesView
                  v-if="feature.choices?.length"
                  :choices="feature.choices"
                  :config="feature.choiceConfig"
                />

                <ItemEffectsView
                  v-if="feature.activeEffects?.length"
                  :effects="feature.activeEffects"
                  :owner-name="feature.name"
                  class="mt-2"
                />
              </DetailCard>
            </DetailSection>
          </div>
        </template>

        <!-- Подклассы -->
        <template #subclasses>
          <DetailSection :title="subclassesTitle">
            <div
              v-for="subclass in displayedClass.subclasses"
              :key="subclass.key"
              class="flex flex-col overflow-hidden rounded-lg border border-default/50 bg-elevated/30 transition-colors"
            >
              <div class="flex items-center">
                <button
                  class="flex min-w-0 flex-1 items-center justify-between p-3 text-left transition-colors hover:bg-accented/30"
                  @click.left.exact.prevent="toggleSubclass(subclass.key)"
                >
                  <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span
                      class="font-serif text-base tracking-wide text-primary"
                      >{{ subclass.name }}</span
                    >

                    <span class="text-xs text-dimmed">{{
                      subclass.nameEn
                    }}</span>

                    <SourceBadge
                      :source-key="subclass.sourceKey"
                      :source="subclass.source"
                      class="ml-2"
                    />
                  </div>

                  <UIcon
                    :name="
                      expandedSubclasses.has(subclass.key)
                        ? 'tabler:chevron-down'
                        : 'tabler:chevron-right'
                    "
                    class="h-5 w-5 text-dimmed"
                  />
                </button>

                <UTooltip
                  v-if="showCopyButton"
                  :text="CLASS_DETAIL_LABELS.copySubclass"
                >
                  <UButton
                    icon="tabler:copy"
                    size="xs"
                    color="primary"
                    variant="ghost"
                    class="mx-2 shrink-0"
                    @click.left.exact.prevent="copySubclass(subclass)"
                  />
                </UTooltip>
              </div>

              <div
                v-if="expandedSubclasses.has(subclass.key)"
                class="border-t border-default/50 p-3"
              >
                <ItemDescriptionRenderer
                  :content="subclass.description"
                  class="text-muted"
                />

                <!-- Умения подкласса -->
                <div
                  v-if="subclass.features?.length"
                  class="mt-3 flex flex-col gap-2 border-t border-default/50 pt-3"
                >
                  <DetailCard
                    v-for="feature in subclass.features"
                    :id="`feature-${feature.key}`"
                    :key="feature.key"
                    :title="feature.name"
                    :level="formatLevelBadge(feature.level)"
                  >
                    <ItemDescriptionRenderer :content="feature.description" />

                    <ClassFeatureChoicesView
                      v-if="feature.choices?.length"
                      :choices="feature.choices"
                      :config="feature.choiceConfig"
                      is-subclass
                    />
                  </DetailCard>
                </div>
              </div>
            </div>
          </DetailSection>
        </template>

        <!-- Эффекты самого класса. Отдельно от умений: их даёт класс целиком,
          и приписывать их первому попавшемуся умению значило бы соврать об
          источнике -->
        <template #effects>
          <ItemEffectsView
            :effects="displayedClass.activeEffects ?? []"
            :owner-name="displayedClass.name"
          />
        </template>
      </SystemTabs>
    </template>
  </DetailWindow>
</template>
