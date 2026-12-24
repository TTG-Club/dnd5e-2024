<script setup lang="ts">
  import type {
    ColumnPreset,
    EditableClassFeature,
    EditableLevelRow,
    EditableTableColumn,
    EditableTableColumnChild,
  } from './classEditorTypes';

  import { computed, ref } from 'vue';

  import { generateId } from '@vtt/shared';
  import { calculateProficiencyBonus } from '@vtt/shared/system/dnd.js';

  import { CLASS_LEVEL_TABLE_LABELS } from '../constants';
  import FormSection from '../FormSection.vue';
  import {
    buildPresetColumn,
    collectLeafColumnKeys,
    COLUMN_PRESETS,
    isReservedColumnKey,
    presetKeys,
  } from './classEditorTypes';

  /**
   * Сообщение о занятом ключе колонки: «Ключ «level» зарезервирован…». Ключ
   * стоит внутри кавычек, поэтому подпись склеивается строкой, а не шаблоном:
   * подстановки подряд форматтер вправе разорвать переносом, и Vue развёл бы
   * кавычки от ключа пробелами.
   */
  function reservedKeyMessage(key: string): string {
    return (
      CLASS_LEVEL_TABLE_LABELS.reservedKeyPrefix
      + key.trim()
      + CLASS_LEVEL_TABLE_LABELS.reservedKeySuffix
    );
  }

  const props = defineProps<{
    /** Умения — для предпросмотра «что выдаётся на уровне» (только чтение). */
    features: EditableClassFeature[];
    /** Заклинатель ли класс/подкласс (показывать колонки выбора заклинаний). */
    isCaster: boolean;
  }>();

  /** Строки таблицы прогрессии (20 уровней). */
  const rows = defineModel<EditableLevelRow[]>('rows', {
    required: true,
  });

  /** Колонки таблицы прогрессии (лист/группа). */
  const columns = defineModel<EditableTableColumn[]>('columns', {
    required: true,
  });

  // ── Перетаскивание колонок (порядок задаёт порядок столбцов в таблице) ──
  /** Индекс перетаскиваемой колонки. */
  const dragIndex = ref<number | null>(null);
  /** Индекс колонки, над которой сейчас курсор перетаскивания. */
  const dragOverIndex = ref<number | null>(null);

  /** Начинает перетаскивание колонки. */
  function onColumnDragStart(index: number, event: DragEvent): void {
    dragIndex.value = index;

    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      // Без данных Firefox не инициирует перетаскивание.
      event.dataTransfer.setData('text/plain', String(index));
    }
  }

  /** Запоминает колонку-цель под курсором. */
  function onColumnDragEnter(index: number): void {
    if (dragIndex.value !== null && dragIndex.value !== index) {
      dragOverIndex.value = index;
    }
  }

  /** Переносит перетаскиваемую колонку на позицию цели. */
  function onColumnDrop(index: number): void {
    const from = dragIndex.value;

    if (from !== null && from !== index) {
      const [moved] = columns.value.splice(from, 1);

      if (moved) {
        columns.value.splice(index, 0, moved);
      }
    }

    onColumnDragEnd();
  }

  /** Завершает перетаскивание (сброс состояния). */
  function onColumnDragEnd(): void {
    dragIndex.value = null;
    dragOverIndex.value = null;
  }

  /**
   * Плоский список листовых колонок (раскрытые группы) для ячеек таблицы.
   * Зарезервированные ключи пропускаются — для них есть встроенные колонки.
   */
  const flatLeafColumns = computed(() => {
    const cols: { key: string; label: string }[] = [];

    for (const column of columns.value) {
      if (column.children.length > 0) {
        for (const child of column.children) {
          const key = child.key.trim();

          if (key && !isReservedColumnKey(key)) {
            cols.push({ key, label: child.label || child.key });
          }
        }
      } else {
        const key = column.key.trim();

        if (key && !isReservedColumnKey(key)) {
          cols.push({ key, label: column.label || column.key });
        }
      }
    }

    return cols;
  });

  /** Ключи всех уже добавленных колонок — для дедупа пресетов. */
  const existingKeys = computed(
    () => new Set(collectLeafColumnKeys(columns.value)),
  );

  /**
   * Уже добавлен ли пресет. Для ГРУППЫ считаем добавленной, если есть хотя бы
   * один её ключ (SRD-подклассы несут усечённые группы — напр. Мистический
   * рыцарь ставит spellSlots1..4, а пресет объявляет 1..9; иначе кнопку можно
   * нажать второй раз и получить дубль). Для листа — точное наличие ключа.
   */
  function isPresetAdded(preset: ColumnPreset): boolean {
    const keys = presetKeys(preset);

    if (keys.length === 0) {
      return false;
    }

    return preset.children
      ? keys.some((key) => existingKeys.value.has(key))
      : keys.every((key) => existingKeys.value.has(key));
  }

  /** Значок кнопки пресета: галочка — такая колонка уже есть. */
  function presetIcon(preset: ColumnPreset): string {
    return isPresetAdded(preset) ? 'tabler:check' : 'tabler:plus';
  }

  /** Цвет кнопки пресета: добавленная колонка — зелёная. */
  function presetColor(preset: ColumnPreset): 'primary' | 'success' {
    return isPresetAdded(preset) ? 'success' : 'primary';
  }

  /** Цвет поля ключа: занятый системой ключ подсвечен ошибкой. */
  function columnKeyColor(key: string): 'error' | undefined {
    return isReservedColumnKey(key) ? 'error' : undefined;
  }

  /**
   * Оформление строки колонки при перетаскивании: место сброса обведено, сама
   * перетаскиваемая строка приглушена.
   *
   * @param columnIndex - номер колонки
   */
  function columnDragClass(columnIndex: number): string[] {
    return [
      dragOverIndex.value === columnIndex
        ? 'border-primary'
        : 'border-default/60',
      dragIndex.value === columnIndex ? 'opacity-50' : '',
    ];
  }

  /** Добавляет колонку-пресет, если её ещё нет. */
  function addPreset(preset: ColumnPreset): void {
    if (isPresetAdded(preset)) {
      return;
    }

    columns.value.push(buildPresetColumn(preset));
  }

  /** Имена умений, выдаваемых на каждом уровне (предпросмотр). */
  const featureNamesByLevel = computed(() => {
    const map = new Map<number, string[]>();

    /**
     * Ставит название умения на его уровень.
     *
     * @param level - уровень класса
     * @param name - название умения или его ступени роста
     */
    function addName(level: number, name: string): void {
      const list = map.get(Math.max(1, Math.round(level || 1))) ?? [];

      list.push(name);
      map.set(Math.max(1, Math.round(level || 1)), list);
    }

    for (const feature of props.features) {
      const name = feature.name.trim();

      if (!name) {
        continue;
      }

      addName(feature.level, name);

      // Ступени роста стоят в таблице своими строками — умение получают на
      // каждом их уровне заново, и предпросмотр обязан их показывать
      for (const step of feature.scaling) {
        if (step.description.trim() || step.name.trim()) {
          addName(step.level, step.name.trim() || name);
        }
      }
    }

    return map;
  });

  /** Текст предпросмотра умений уровня (с пометкой ASI). */
  function levelFeaturePreview(level: number, hasAsi: boolean): string {
    const names = [...(featureNamesByLevel.value.get(level) ?? [])];

    if (hasAsi) {
      names.push(CLASS_LEVEL_TABLE_LABELS.abilityScoreImprovement);
    }

    return names.join(', ') || '—';
  }

  /** Заполняет бонус мастерства по стандартной прогрессии для всех уровней. */
  function autofillProficiency(): void {
    for (const row of rows.value) {
      row.proficiencyBonus = calculateProficiencyBonus(row.level);
    }
  }

  /** Добавляет произвольную листовую колонку (редактируемую). */
  function addLeafColumn(): void {
    columns.value.push({
      uid: generateId('tc'),
      key: '',
      label: '',
      children: [],
      locked: false,
    });
  }

  /** Добавляет произвольную колонку-группу (редактируемую). */
  function addGroupColumn(): void {
    columns.value.push({
      uid: generateId('tc'),
      key: '',
      label: '',
      children: [{ uid: generateId('tcc'), key: '', label: '' }],
      locked: false,
    });
  }

  /** Краткое описание ключей залоченной колонки (для справки). */
  function lockedKeyHint(column: {
    key: string;
    children: { key: string }[];
  }): string {
    if (column.children.length > 0) {
      return column.children.map((child) => child.key).join(', ');
    }

    return column.key;
  }

  /** Удаляет колонку по индексу. */
  function removeColumn(index: number): void {
    columns.value.splice(index, 1);
  }

  /** Добавляет подзаголовок в группу. */
  function addChild(column: EditableTableColumn): void {
    const child: EditableTableColumnChild = {
      uid: generateId('tcc'),
      key: '',
      label: '',
    };

    column.children.push(child);
  }

  /** Удаляет подзаголовок по индексу. */
  function removeChild(column: EditableTableColumn, index: number): void {
    column.children.splice(index, 1);
  }
</script>

<template>
  <div class="flex flex-col gap-4">
    <!-- Дизайнер колонок -->
    <FormSection
      :title="CLASS_LEVEL_TABLE_LABELS.columnsTitle"
      icon="tabler:columns"
    >
      <template #actions>
        <UButton
          icon="tabler:plus"
          :label="CLASS_LEVEL_TABLE_LABELS.addColumn"
          color="neutral"
          variant="soft"
          size="xs"
          @click.left.exact.prevent="addLeafColumn"
        />

        <UButton
          icon="tabler:plus"
          :label="CLASS_LEVEL_TABLE_LABELS.addGroup"
          color="neutral"
          variant="soft"
          size="xs"
          @click.left.exact.prevent="addGroupColumn"
        />
      </template>

      <div class="flex flex-col gap-2">
        <!-- Стандартные DND-колонки: добавляются залоченными (ключ/название вшиты) -->
        <div class="flex flex-wrap items-center gap-2">
          <span class="text-[11px] text-dimmed">
            {{ CLASS_LEVEL_TABLE_LABELS.presetsPrefix }}
          </span>

          <UButton
            v-for="preset in COLUMN_PRESETS"
            :key="preset.id"
            :label="preset.button"
            :icon="presetIcon(preset)"
            :color="presetColor(preset)"
            variant="soft"
            size="xs"
            :disabled="isPresetAdded(preset)"
            @click.left.exact.prevent="addPreset(preset)"
          />
        </div>

        <div
          v-if="columns.length === 0"
          class="text-xs text-dimmed italic"
        >
          {{ CLASS_LEVEL_TABLE_LABELS.columnsEmpty }}
        </div>

        <div
          v-for="(column, columnIndex) in columns"
          :key="column.uid"
          class="flex items-start gap-2 rounded-md border bg-default/30 p-2 transition-colors"
          :class="columnDragClass(columnIndex)"
          @dragover.prevent
          @dragenter.prevent="onColumnDragEnter(columnIndex)"
          @drop.prevent="onColumnDrop(columnIndex)"
        >
          <!-- Ручка перетаскивания: задаёт порядок колонки в таблице -->
          <button
            type="button"
            class="mt-1.5 shrink-0 cursor-grab text-dimmed transition-colors hover:text-highlighted active:cursor-grabbing"
            draggable="true"
            :aria-label="CLASS_LEVEL_TABLE_LABELS.reorderColumn"
            @dragstart="onColumnDragStart(columnIndex, $event)"
            @dragend="onColumnDragEnd"
          >
            <UIcon
              name="tabler:grip-vertical"
              class="h-4 w-4"
            />
          </button>

          <div class="flex min-w-0 flex-1 flex-col gap-2">
            <!-- Залоченная стандартная колонка: только просмотр + удаление -->
            <div
              v-if="column.locked"
              class="flex items-center gap-2"
            >
              <UIcon
                name="tabler:lock"
                class="h-4 w-4 shrink-0 text-dimmed"
              />

              <span class="truncate text-sm font-medium text-highlighted">
                {{ column.label }}
              </span>

              <UBadge
                color="neutral"
                variant="subtle"
                size="sm"
                class="shrink-0 font-mono"
              >
                {{ lockedKeyHint(column) }}
              </UBadge>

              <UButton
                icon="tabler:trash"
                color="error"
                variant="ghost"
                size="xs"
                class="ml-auto shrink-0"
                :aria-label="CLASS_LEVEL_TABLE_LABELS.removeColumn"
                @click.left.exact.prevent="removeColumn(columnIndex)"
              />
            </div>

            <!-- Произвольная колонка: редактируемая -->
            <template v-else>
              <div class="flex items-center gap-2">
                <UInput
                  v-model="column.label"
                  :placeholder="CLASS_LEVEL_TABLE_LABELS.columnTitle"
                  class="flex-1"
                />

                <UInput
                  v-if="column.children.length === 0"
                  v-model="column.key"
                  :placeholder="CLASS_LEVEL_TABLE_LABELS.columnKeyPlaceholder"
                  :color="columnKeyColor(column.key)"
                  class="flex-1"
                />

                <span
                  v-else
                  class="text-[11px] text-dimmed"
                >
                  {{ CLASS_LEVEL_TABLE_LABELS.groupBadge }}
                </span>

                <UButton
                  icon="tabler:trash"
                  color="error"
                  variant="ghost"
                  size="xs"
                  :aria-label="CLASS_LEVEL_TABLE_LABELS.removeColumn"
                  @click.left.exact.prevent="removeColumn(columnIndex)"
                />
              </div>

              <p
                v-if="
                  column.children.length === 0
                  && isReservedColumnKey(column.key)
                "
                class="text-[11px] text-error"
              >
                {{ reservedKeyMessage(column.key) }}
              </p>

              <!-- Подзаголовки группы -->
              <div
                v-if="column.children.length > 0"
                class="flex flex-col gap-1.5 pl-3"
              >
                <div
                  v-for="(child, childIndex) in column.children"
                  :key="child.uid"
                  class="flex items-center gap-2"
                >
                  <UInput
                    v-model="child.label"
                    :placeholder="
                      CLASS_LEVEL_TABLE_LABELS.childTitlePlaceholder
                    "
                    class="w-35"
                  />

                  <UInput
                    v-model="child.key"
                    :placeholder="CLASS_LEVEL_TABLE_LABELS.childKeyPlaceholder"
                    :color="columnKeyColor(child.key)"
                    class="flex-1"
                  />

                  <UButton
                    icon="tabler:trash"
                    color="error"
                    variant="ghost"
                    size="xs"
                    :aria-label="CLASS_LEVEL_TABLE_LABELS.removeChild"
                    @click.left.exact.prevent="removeChild(column, childIndex)"
                  />
                </div>

                <UButton
                  icon="tabler:plus"
                  :label="CLASS_LEVEL_TABLE_LABELS.addChild"
                  color="neutral"
                  variant="ghost"
                  size="xs"
                  class="self-start"
                  @click.left.exact.prevent="addChild(column)"
                />
              </div>
            </template>
          </div>
        </div>
      </div>
    </FormSection>

    <!-- Таблица 20 уровней -->
    <FormSection
      :title="CLASS_LEVEL_TABLE_LABELS.progressionTitle"
      icon="tabler:table"
      flush
    >
      <template #actions>
        <UButton
          icon="tabler:wand"
          :label="CLASS_LEVEL_TABLE_LABELS.autoProficiency"
          color="neutral"
          variant="soft"
          size="xs"
          @click.left.exact.prevent="autofillProficiency"
        />
      </template>

      <div
        class="custom-scrollbar w-full overflow-x-auto [&_:is(td,th):first-child]:pl-4"
      >
        <table class="w-full min-w-160 text-xs">
          <thead>
            <tr class="bg-elevated/50 text-muted">
              <th class="px-2 py-1.5 text-left">
                {{ CLASS_LEVEL_TABLE_LABELS.columnLevel }}
              </th>

              <th class="px-2 py-1.5 text-left">
                {{ CLASS_LEVEL_TABLE_LABELS.columnProficiency }}
              </th>

              <th class="px-2 py-1.5 text-center">ASI</th>

              <th
                v-if="isCaster"
                class="px-2 py-1.5 text-center"
              >
                {{ CLASS_LEVEL_TABLE_LABELS.columnCantrips }}
              </th>

              <th
                v-if="isCaster"
                class="px-2 py-1.5 text-center"
              >
                {{ CLASS_LEVEL_TABLE_LABELS.columnSpells }}
              </th>

              <th
                v-for="col in flatLeafColumns"
                :key="col.key"
                class="px-1 py-1.5 text-center"
              >
                {{ col.label }}
              </th>

              <th class="px-2 py-1.5 text-left">
                {{ CLASS_LEVEL_TABLE_LABELS.columnFeatures }}
              </th>
            </tr>
          </thead>

          <tbody>
            <tr
              v-for="row in rows"
              :key="row.level"
              class="border-t border-default/30"
            >
              <td class="px-2 py-1 text-toned">{{ row.level }}</td>

              <td class="px-1 py-1">
                <UInputNumber
                  v-model="row.proficiencyBonus"
                  :min="0"
                  :max="9"
                  size="xs"
                  :ui="{ base: 'w-16' }"
                />
              </td>

              <td class="px-1 py-1 text-center">
                <UCheckbox v-model="row.hasAsi" />
              </td>

              <td
                v-if="isCaster"
                class="px-1 py-1"
              >
                <UInputNumber
                  v-model="row.newCantrips"
                  :min="0"
                  :max="20"
                  size="xs"
                  :ui="{ base: 'w-16' }"
                />
              </td>

              <td
                v-if="isCaster"
                class="px-1 py-1"
              >
                <UInputNumber
                  v-model="row.newSpells"
                  :min="0"
                  :max="20"
                  size="xs"
                  :ui="{ base: 'w-16' }"
                />
              </td>

              <td
                v-for="col in flatLeafColumns"
                :key="col.key"
                class="px-1 py-1"
              >
                <UInput
                  v-model="row.columns[col.key]"
                  size="xs"
                  placeholder="—"
                  :ui="{ base: 'w-14' }"
                />
              </td>

              <td class="px-2 py-1 text-dimmed">
                {{ levelFeaturePreview(row.level, row.hasAsi) }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <p class="text-[11px] text-dimmed">
        {{ CLASS_LEVEL_TABLE_LABELS.hint }}
      </p>
    </FormSection>
  </div>
</template>
