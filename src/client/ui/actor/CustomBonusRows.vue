<script setup lang="ts">
  /**
   * Строки своих бонусов: пометка, источник и вклад.
   *
   * Источник один селектор на всё: своё число, характеристики, навык, хиты,
   * уровни и формула стоят общим списком — парой полей строка занимала бы
   * вдвое больше места. У источников, которые считаются сами, вместо поля
   * ввода стоит коробка того же размера: колонка значений не едет. Выбор
   * источника (какой навык, какие хиты, какой класс) и поле формулы стоят
   * второй строкой под ней.
   *
   * Какие источники предлагаются, решает окно (`scope`) по таблице движка
   * `CUSTOM_BONUS_SCOPE_SOURCES`. Строка с недоступным здесь источником (она
   * могла прийти из данных) не теряется: она видна, помечена недействующей и
   * считается нулём.
   *
   * Ошибки формулы две и показываются по-разному. Формула, которая не
   * разбирается (`getCustomBonusSaveError`), выпала бы при чтении записи:
   * строка подсвечена ошибкой, а окно по той же проверке списка
   * (`findCustomBonusSaveError`) гасит «Применить» и пишет причину над
   * кнопками (`CustomBonusSaveError`). Токен, которого в этом окне нет,
   * запись не портит: строка сохраняется недействующей, поэтому она лишь
   * помечена предупреждением.
   */
  import type {
    DnDCustomBonus,
    DnDCustomBonusContext,
    DnDCustomBonusScope,
    DnDCustomBonusSource,
    DnDCustomBonusSourceKind,
  } from '@vtt/shared/system/dnd.js';

  import { computed, ref } from 'vue';

  import { generateEntityId } from '@/core/entityUtils';
  import {
    ABILITY_OPTIONS,
    CUSTOM_BONUS_ABILITY_SOURCE,
    CUSTOM_BONUS_CLASS_LEVEL_SOURCE,
    CUSTOM_BONUS_FLAT_SOURCE,
    CUSTOM_BONUS_FORMULA_MAX_LENGTH,
    CUSTOM_BONUS_FORMULA_SOURCE,
    CUSTOM_BONUS_HIT_POINTS_FIELDS,
    CUSTOM_BONUS_HIT_POINTS_LABELS,
    CUSTOM_BONUS_HIT_POINTS_SOURCE,
    CUSTOM_BONUS_LABEL_MAX_LENGTH,
    CUSTOM_BONUS_MAX,
    CUSTOM_BONUS_MIN,
    CUSTOM_BONUS_SKILL_SOURCE,
    CUSTOM_BONUS_SOURCE_LABELS,
    getAvailableCustomBonusSources,
    getCustomBonusFormulaError,
    getCustomBonusSaveError,
    getCustomBonusSource,
    getCustomBonusValue,
    isCustomBonusActive,
    matchCustomBonusPreset,
    NEW_CUSTOM_BONUS,
    SKILLS_LIST,
    toCustomBonusSourceKind,
    toFormulaClassKey,
    withCustomBonusOption,
    withCustomBonusScope,
    withCustomBonusSource,
  } from '@vtt/shared/system/dnd.js';

  import {
    BONUS_INPUT_FORMAT_OPTIONS,
    CUSTOM_BONUS_FORMULA_TOKEN_HINTS,
    CUSTOM_BONUS_LABELS,
  } from './constants';
  import FieldHint from './FieldHint.vue';
  import { formatSignedNumber } from './utils/formatSignedNumber';

  /** Пункт селектора */
  interface SelectOption<Value extends string> {
    value: Value;
    label: string;
    disabled?: boolean;
  }

  /** Всё, что строке нужно для показа: считается один раз на перерисовку */
  interface BonusRowView {
    row: DnDCustomBonus;
    source: DnDCustomBonusSource;
    sourceItems: SelectOption<DnDCustomBonusSource>[];
    optionItems: SelectOption<string>[];
    option: string | undefined;
    isFormula: boolean;
    isActive: boolean;
    /** Формула не разбирается: строку нельзя записать */
    saveError: string | undefined;
    /** Формула верна, но токен её здесь не действует: строка недействующая */
    formulaWarning: string | undefined;
    formulaColor: 'error' | 'warning' | 'primary';
    /** Поле формулы подсвечено: ошибка записи или недействующий токен */
    isFormulaHighlighted: boolean;
    valueText: string;
    valueClass: string;
  }

  const props = withDefaults(
    defineProps<{
      /** Числа листа, от которых считается вклад бонусов */
      context: DnDCustomBonusContext;

      /**
       * Окно, где правятся бонусы: по нему движок решает, какие источники
       * здесь допустимы (`CUSTOM_BONUS_SCOPE_SOURCES`).
       */
      scope: DnDCustomBonusScope;

      /**
       * Показывать кнопку «Добавить бонус». У спасброска бонус заводит плюс в
       * шапке строки, и своя кнопка там только дублировала бы его.
       */
      withAdd?: boolean;
    }>(),
    { withAdd: true },
  );

  const rows = defineModel<DnDCustomBonus[]>({ required: true });

  /**
   * Строки, где игрок выбрал «Формулу» сам. Формула из одного токена
   * (`@level`) иначе тут же узналась бы готовым источником, и селектор
   * перескочил бы с «Формулы» на «Уровень персонажа».
   */
  const formulaRowIds = ref<string[]>([]);

  /** Контекст окна: источники сужены таблицей движка */
  const scopedContext = computed(() =>
    withCustomBonusScope(props.context, props.scope),
  );

  const availableSources = computed(() =>
    getAvailableCustomBonusSources(scopedContext.value),
  );

  /** Источники окна одним списком в порядке таблицы движка */
  const sourceOptions = computed(() =>
    availableSources.value.flatMap(
      (source): SelectOption<DnDCustomBonusSource>[] =>
        source === CUSTOM_BONUS_ABILITY_SOURCE
          ? ABILITY_OPTIONS.map((ability) => ({
              value: ability.value,
              label: ability.label,
            }))
          : [{ value: source, label: CUSTOM_BONUS_SOURCE_LABELS[source] }],
    ),
  );

  /** Подсказка поля формулы: токены только тех источников, что есть здесь */
  const formulaHint = computed(() =>
    [
      ...availableSources.value.flatMap((source) =>
        source === CUSTOM_BONUS_FLAT_SOURCE
        || source === CUSTOM_BONUS_FORMULA_SOURCE
          ? []
          : [CUSTOM_BONUS_FORMULA_TOKEN_HINTS[source]],
      ),
      CUSTOM_BONUS_LABELS.formulaFunctions,
    ].join('. '),
  );

  const skillOptions: SelectOption<string>[] = SKILLS_LIST.map((skill) => ({
    value: skill.key,
    label: skill.label,
  }));

  const hitPointsOptions: SelectOption<string>[] =
    CUSTOM_BONUS_HIT_POINTS_FIELDS.map((field) => ({
      value: field,
      label: CUSTOM_BONUS_HIT_POINTS_LABELS[field],
    }));

  const classOptions = computed<SelectOption<string>[]>(() =>
    (props.context.classes ?? []).map((entry) => ({
      value: toFormulaClassKey(entry.key),
      label: entry.label,
    })),
  );

  /**
   * Подпись источника для селектора.
   *
   * @param source - источник
   * @returns подпись
   */
  function labelSource(source: DnDCustomBonusSource): string {
    const kind: DnDCustomBonusSourceKind = toCustomBonusSourceKind(source);

    return kind === CUSTOM_BONUS_ABILITY_SOURCE
      ? (ABILITY_OPTIONS.find((ability) => ability.value === source)?.label
          ?? source)
      : CUSTOM_BONUS_SOURCE_LABELS[kind];
  }

  /**
   * Выбор готового источника строки.
   *
   * @param source - источник строки
   * @returns пункты второго селектора; у источника без выбора — пусто
   */
  function getOptionItems(
    source: DnDCustomBonusSource,
  ): SelectOption<string>[] {
    if (source === CUSTOM_BONUS_SKILL_SOURCE) {
      return skillOptions;
    }

    if (source === CUSTOM_BONUS_HIT_POINTS_SOURCE) {
      return hitPointsOptions;
    }

    return source === CUSTOM_BONUS_CLASS_LEVEL_SOURCE ? classOptions.value : [];
  }

  /**
   * Источник строки для селектора: «Формула», если игрок выбрал её сам.
   *
   * @param row - свой бонус
   * @returns источник строки
   */
  function getRowSource(row: DnDCustomBonus): DnDCustomBonusSource {
    return row.kind === 'formula' && formulaRowIds.value.includes(row.id)
      ? CUSTOM_BONUS_FORMULA_SOURCE
      : getCustomBonusSource(row);
  }

  /**
   * Пункты селектора строки. Источник, которого в окне нет, всё равно стоит
   * в списке — недоступным и с пометкой: иначе селектор показал бы пустоту.
   *
   * @param source - источник строки
   * @returns пункты селектора
   */
  function getSourceItems(
    source: DnDCustomBonusSource,
  ): SelectOption<DnDCustomBonusSource>[] {
    if (sourceOptions.value.some((option) => option.value === source)) {
      return sourceOptions.value;
    }

    return [
      ...sourceOptions.value,
      {
        value: source,
        label: `${labelSource(source)} — ${CUSTOM_BONUS_LABELS.inactiveSource}`,
        disabled: true,
      },
    ];
  }

  /**
   * Цвет поля формулы: ошибка записи — красным, недействующий токен —
   * предупреждением.
   *
   * @param saveError - ошибка, из-за которой строку нельзя записать
   * @param formulaWarning - токен формулы, который здесь не действует
   * @returns цвет поля
   */
  function getFormulaColor(
    saveError: string | undefined,
    formulaWarning: string | undefined,
  ): BonusRowView['formulaColor'] {
    if (saveError !== undefined) {
      return 'error';
    }

    return formulaWarning === undefined ? 'primary' : 'warning';
  }

  /**
   * Показ одной строки.
   *
   * @param row - свой бонус
   * @returns всё для разметки строки
   */
  function toRowView(row: DnDCustomBonus): BonusRowView {
    const source = getRowSource(row);
    const isActive = isCustomBonusActive(scopedContext.value, row);
    const isFormula = source === CUSTOM_BONUS_FORMULA_SOURCE;
    const saveError = getCustomBonusSaveError(row);

    const formulaWarning =
      row.kind === 'formula' && saveError === undefined
        ? getCustomBonusFormulaError(row.formula ?? '', scopedContext.value)
        : undefined;

    return {
      row,
      source,
      sourceItems: getSourceItems(source),
      optionItems: getOptionItems(source),
      option:
        row.kind === 'formula'
          ? matchCustomBonusPreset(row.formula ?? '').option
          : undefined,
      isFormula,
      isActive,
      saveError,
      formulaWarning,
      formulaColor: getFormulaColor(saveError, formulaWarning),
      isFormulaHighlighted:
        saveError !== undefined || formulaWarning !== undefined,
      valueText: isActive
        ? formatSignedNumber(getCustomBonusValue(scopedContext.value, row))
        : CUSTOM_BONUS_LABELS.inactiveValue,
      valueClass: isActive ? 'text-toned' : 'text-warning',
    };
  }

  const rowViews = computed(() => rows.value.map(toRowView));

  /**
   * Заменяет строку списка.
   *
   * @param rowId - идентификатор строки
   * @param update - новая строка по старой
   */
  function updateRow(
    rowId: string,
    update: (row: DnDCustomBonus) => DnDCustomBonus,
  ): void {
    rows.value = rows.value.map((row) =>
      row.id === rowId ? update(row) : row,
    );
  }

  /** Заводит пустой бонус: заготовка «+1» правится тут же в строке */
  function addBonus(): void {
    rows.value = [
      ...rows.value,
      { ...NEW_CUSTOM_BONUS, id: generateEntityId('bonus') },
    ];
  }

  /**
   * Убирает бонус из списка.
   *
   * @param rowId - идентификатор строки
   */
  function removeBonus(rowId: string): void {
    rows.value = rows.value.filter((row) => row.id !== rowId);
    formulaRowIds.value = formulaRowIds.value.filter((id) => id !== rowId);
  }

  /**
   * Смена источника бонуса: своё число и формула при этом не теряются — они
   * ждут возврата к ним.
   *
   * @param rowId - идентификатор строки
   * @param source - выбранный источник
   */
  function setSource(rowId: string, source: DnDCustomBonusSource): void {
    const others = formulaRowIds.value.filter((id) => id !== rowId);

    formulaRowIds.value =
      source === CUSTOM_BONUS_FORMULA_SOURCE ? [...others, rowId] : others;

    updateRow(rowId, (row) =>
      withCustomBonusSource(row, source, scopedContext.value),
    );
  }

  /**
   * Смена выбора готового источника: навык, хиты, класс.
   *
   * @param rowId - идентификатор строки
   * @param option - выбранный пункт
   */
  function setOption(rowId: string, option: string): void {
    updateRow(rowId, (row) => withCustomBonusOption(row, option));
  }

  /**
   * Правка формулы строки.
   *
   * @param rowId - идентификатор строки
   * @param formula - новая формула
   */
  function setFormula(rowId: string, formula: string): void {
    updateRow(rowId, (row) => ({ ...row, formula }));
  }
</script>

<template>
  <div class="flex flex-col gap-2">
    <div
      v-for="view in rowViews"
      :key="view.row.id"
      class="flex flex-col gap-1"
    >
      <!-- Строка не переносится: корзина ходит за своим бонусом, и на
        отдельной строке её не с чем связать. Пометка с источником вместо
        переноса ужимаются — их поля тянутся по остатку ширины -->
      <div class="flex items-center gap-2">
        <UInput
          v-model="view.row.label"
          :maxlength="CUSTOM_BONUS_LABEL_MAX_LENGTH"
          :placeholder="CUSTOM_BONUS_LABELS.labelPlaceholder"
          size="sm"
          class="min-w-0 grow basis-40"
        />

        <USelect
          :model-value="view.source"
          :items="view.sourceItems"
          value-key="value"
          label-key="label"
          size="sm"
          class="min-w-0 grow basis-32"
          :aria-label="CUSTOM_BONUS_LABELS.source"
          @update:model-value="setSource(view.row.id, $event)"
        />

        <UInputNumber
          v-if="view.row.kind === 'flat'"
          v-model="view.row.value"
          :min="CUSTOM_BONUS_MIN"
          :max="CUSTOM_BONUS_MAX"
          :format-options="BONUS_INPUT_FORMAT_OPTIONS"
          size="sm"
          class="w-28 shrink-0"
        />

        <span
          v-else
          class="w-28 shrink-0 rounded-md border border-default/50 bg-elevated/40 px-2 py-1 text-center text-sm font-semibold tabular-nums"
          :class="view.valueClass"
        >
          {{ view.valueText }}
        </span>

        <!-- Размер тот же, что у полей строки: кнопка стоит с ними в ряд, и
          меньшая ростом сбивала бы линию -->
        <UTooltip :text="CUSTOM_BONUS_LABELS.remove">
          <UButton
            icon="tabler:trash"
            color="error"
            variant="ghost"
            size="sm"
            square
            class="shrink-0"
            :aria-label="CUSTOM_BONUS_LABELS.remove"
            @click.left.exact.prevent="removeBonus(view.row.id)"
          />
        </UTooltip>
      </div>

      <USelect
        v-if="view.optionItems.length > 0"
        :model-value="view.option"
        :items="view.optionItems"
        value-key="value"
        label-key="label"
        size="sm"
        class="w-full"
        :aria-label="CUSTOM_BONUS_LABELS.option"
        @update:model-value="setOption(view.row.id, $event)"
      />

      <div
        v-if="view.isFormula"
        class="flex items-center gap-2"
      >
        <UInput
          :model-value="view.row.formula ?? ''"
          :maxlength="CUSTOM_BONUS_FORMULA_MAX_LENGTH"
          :placeholder="CUSTOM_BONUS_LABELS.formulaPlaceholder"
          :color="view.formulaColor"
          :highlight="view.isFormulaHighlighted"
          :aria-label="CUSTOM_BONUS_LABELS.formula"
          icon="tabler:calculator"
          size="sm"
          class="min-w-0 grow font-mono text-xs"
          @update:model-value="setFormula(view.row.id, $event)"
        />

        <FieldHint :text="formulaHint" />
      </div>

      <p
        v-if="view.saveError"
        class="text-xs text-error"
      >
        {{ view.saveError }}
      </p>

      <p
        v-else-if="view.formulaWarning"
        class="text-xs text-warning"
      >
        {{ view.formulaWarning }}
      </p>

      <p
        v-else-if="!view.isActive"
        class="text-xs text-warning"
      >
        {{ CUSTOM_BONUS_LABELS.inactive }}
      </p>
    </div>

    <!-- Кнопка во всю ширину с пунктиром: она же место будущей строки, поэтому
      пустому списку не нужна отдельная подпись «бонусов нет» -->
    <UButton
      v-if="withAdd"
      :label="CUSTOM_BONUS_LABELS.add"
      icon="tabler:plus"
      color="neutral"
      variant="ghost"
      size="sm"
      block
      class="border border-dashed border-default hover:border-primary hover:text-primary"
      @click.left.exact.prevent="addBonus"
    />
  </div>
</template>
