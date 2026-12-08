<!--
  Шаг «Что меняет»: состояние, модификаторы, особые правила и иммунитеты к
  состояниям.

  Шаблон состояния стоит первым в шаге, а его пункты повторены в меню
  «Готовые» у особых правил: «Отравленного» ищут среди правил, и из шапки окна
  шаблон никто не находил — просили добавить состояния в список правил.
-->
<script setup lang="ts">
  import type { WritableComputedRef } from 'vue';

  import type {
    ActiveEffect,
    ConditionRef,
    CreatureCategory,
    EffectChange,
    EffectFlagKey,
    EffectFormLayout,
  } from '@vtt/shared/system/dnd.js';

  import { computed } from 'vue';

  import {
    ADJACENT_ALLY_CONDITION_LABEL,
    ADJACENT_ALLY_CONDITION_OPTIONS,
    applyConditionPresetToEffect,
    buildConditionActiveEffect,
    CHOICE_KEY_PATTERN,
    CREATURE_CATEGORY_OPTIONS,
    CREATURE_TYPE_CONDITION_SUBJECTS,
    describeConditionName,
    describeEffectChangeCondition,
    EFFECT_CONDITION_SUGGESTIONS,
    findCreatureTypeConditionSubject,
    isAdjacentAllyCondition,
    parseAnyCreatureTypeCondition,
    TARGET_ALLY_ADJACENT_CONDITION,
    writeCreatureTypeCondition,
  } from '@vtt/shared/system/dnd.js';

  import { SCROLLABLE_DROPDOWN_UI } from '../../actor/constants';
  import { SettingsGroup, SettingsRow } from '../../entity-settings';
  import {
    CONDITION_PRESET_ICON,
    DEFAULT_CONDITION_CREATURE_TYPE,
    EFFECT_ADVANCED_LABELS,
    EFFECT_MODIFIERS_STEP_LABELS,
    EFFECT_ROLL_CONDITION_ALWAYS,
  } from '../constants';
  import {
    buildConditionItems,
    buildConditionPresetMenuItems,
  } from '../effectFormOptions';
  import EffectChangeRows from './EffectChangeRows.vue';
  import EffectFlagRows from './EffectFlagRows.vue';
  import EffectFormBlock from './EffectFormBlock.vue';

  const props = defineProps<{
    /** Раскладка окна */
    layout: EffectFormLayout;
    /**
     * Кому достаётся то, что меняет эффект: «Что получает цель». Не задан —
     * эффект действует на носителя, и пояснять нечего
     */
    title?: string;
  }>();

  /** Показывать приоритет у всех модификаторов */
  const showPriorityField = defineModel<boolean>('showPriorityField', {
    required: true,
  });

  defineSlots<{
    /** Разделы вкладки между списками и редкими настройками */
    sections?: () => unknown;
  }>();

  const effect = defineModel<ActiveEffect>('effect', { required: true });

  /**
   * Сохранённый бросок: пустая строка стирает поле, а не пишет пустоту —
   * иначе эффект уносил бы в мир настройку, которой автор не задавал
   */
  const savedRoll = computed({
    get: () => effect.value.savedRoll ?? '',
    set: (formula: string) => {
      const trimmed = formula.trim();

      effect.value = {
        ...effect.value,
        savedRoll: trimmed.length > 0 ? formula : undefined,
      };
    },
  });

  /** Название состояния, которым считается эффект */
  const conditionName = computed(() =>
    effect.value.conditionKey
      ? describeConditionName(effect.value.conditionKey)
      : '',
  );

  /** Условие броска о союзнике рядом с целью — какой союзник, выбирается ниже */
  const hasAdjacentAllyCondition = computed(
    () =>
      effect.value.rollCondition !== undefined
      && isAdjacentAllyCondition(effect.value.rollCondition),
  );

  /** Условие броска о типе существа: о ком и какие типы */
  const typeCondition = computed(() =>
    effect.value.rollCondition === undefined
      ? undefined
      : parseAnyCreatureTypeCondition(effect.value.rollCondition),
  );

  // Условие из записи, которого нет в словаре подсказок (составное), тоже
  // видно в списке — иначе поле выглядело бы пустым. Условия о союзнике рядом
  // и о типе существа в списке одним пунктом: какой союзник и какие типы,
  // выбирается вторым полем
  const rollConditionOptions = computed(() => {
    const current = effect.value.rollCondition;

    const known =
      current === undefined
      || typeCondition.value !== undefined
      || EFFECT_CONDITION_SUGGESTIONS.some(
        (suggestion) => suggestion.value === current,
      );

    return [
      {
        value: EFFECT_ROLL_CONDITION_ALWAYS,
        label: EFFECT_MODIFIERS_STEP_LABELS.rollConditionAlways,
      },
      ...(known
        ? []
        : [{ value: current, label: describeEffectChangeCondition(current) }]),
      ...EFFECT_CONDITION_SUGGESTIONS.flatMap((suggestion) => {
        if (suggestion.value === TARGET_ALLY_ADJACENT_CONDITION) {
          return [{ ...suggestion, label: ADJACENT_ALLY_CONDITION_LABEL }];
        }

        return isAdjacentAllyCondition(suggestion.value)
          || parseAnyCreatureTypeCondition(suggestion.value)
          ? []
          : [suggestion];
      }),
      ...CREATURE_TYPE_CONDITION_SUBJECTS.map((subject) => ({
        value: subject,
        label:
          EFFECT_MODIFIERS_STEP_LABELS.creatureTypeConditionLabels[subject],
      })),
    ];
  });

  /**
   * Записывает условие броска.
   *
   * @param value - условие; «Всегда» — без условия
   */
  function writeRollCondition(value: string): void {
    effect.value = {
      ...effect.value,
      rollCondition: value === EFFECT_ROLL_CONDITION_ALWAYS ? undefined : value,
    };
  }

  const rollCondition = computed({
    get: () => {
      if (hasAdjacentAllyCondition.value) {
        return TARGET_ALLY_ADJACENT_CONDITION;
      }

      return (
        typeCondition.value?.subject
        ?? effect.value.rollCondition
        ?? EFFECT_ROLL_CONDITION_ALWAYS
      );
    },
    set: (value: string) => {
      const subject = findCreatureTypeConditionSubject(value);

      // Пункт о типе: список типов выбирается вторым полем, и повторный
      // выбор того же пункта его не сбрасывает
      if (subject) {
        if (typeCondition.value?.subject !== subject) {
          writeRollCondition(
            writeCreatureTypeCondition(subject, {
              types: [DEFAULT_CONDITION_CREATURE_TYPE],
              negate: false,
            }),
          );
        }

        return;
      }

      // Повторный выбор пункта о союзнике не сбрасывает выбранного союзника
      if (
        value === TARGET_ALLY_ADJACENT_CONDITION
        && hasAdjacentAllyCondition.value
      ) {
        return;
      }

      writeRollCondition(value);
    },
  });

  /**
   * Записывает условие о типе с новыми типами или отрицанием. Пустой список
   * не пишется: условие без типов не разобралось бы обратно.
   *
   * @param patch - что меняется
   * @param patch.types - типы списка
   * @param patch.negate - «кроме этих»
   */
  function writeTypeCondition(patch: {
    types?: CreatureCategory[];
    negate?: boolean;
    choiceKey?: string;
  }): void {
    const current = typeCondition.value;

    if (!current) {
      return;
    }

    const next = { ...current.condition, ...patch };

    if (next.types.length > 0 || next.choiceKey) {
      writeRollCondition(writeCreatureTypeCondition(current.subject, next));
    }
  }

  const conditionTypes = computed({
    get: () => typeCondition.value?.condition.types ?? [],
    // Свой список типов отменяет ссылку на выбор владельца
    set: (types: CreatureCategory[]) =>
      writeTypeCondition({ types, choiceKey: undefined }),
  });

  /**
   * Ключ выбора владельца, из которого берутся типы: «существа из вашего
   * Гримуара». Пустой ключ возвращает свой список типов.
   */
  const conditionChoiceKey = computed({
    get: () => typeCondition.value?.condition.choiceKey ?? '',
    set: (value: string | number) => {
      const key = String(value).trim();

      if (key === '') {
        writeTypeCondition({
          types: [DEFAULT_CONDITION_CREATURE_TYPE],
          choiceKey: undefined,
        });

        return;
      }

      // Негодный ключ не пишется: условие с ним не разобралось бы обратно
      if (CHOICE_KEY_PATTERN.test(key)) {
        writeTypeCondition({ types: [], choiceKey: key });
      }
    },
  });

  const conditionTypesNegated = computed({
    get: () => typeCondition.value?.condition.negate ?? false,
    set: (negate: boolean) => writeTypeCondition({ negate }),
  });

  const adjacentAllyCondition = computed({
    get: () => effect.value.rollCondition ?? TARGET_ALLY_ADJACENT_CONDITION,
    set: writeRollCondition,
  });

  const changes = computed({
    get: () => effect.value.changes,
    set: (value: EffectChange[]) => {
      effect.value = { ...effect.value, changes: value };
    },
  });

  const flags = computed({
    get: () => effect.value.flags,
    set: (value: EffectFlagKey[]) => {
      effect.value = { ...effect.value, flags: value };
    },
  });

  // Список вычисляемый: кроме канона в него входят состояния, заведённые в
  // мире, — они появляются и исчезают, пока окно открыто
  const conditionOptions = computed(buildConditionItems);

  /**
   * Модель необязательного списка состояний эффекта: пустой список в данных
   * не пишется.
   *
   * @param field - поле эффекта со списком состояний
   * @returns модель для выбора
   */
  function conditionListModel(
    field: 'conditionImmunities' | 'suppressConditions',
  ): WritableComputedRef<ConditionRef[]> {
    return computed({
      get: () => effect.value[field] ?? [],
      set: (keys: ConditionRef[]) => {
        effect.value = {
          ...effect.value,
          [field]: keys.length > 0 ? keys : undefined,
        };
      },
    });
  }

  /** Тип существа берётся из выбора владельца: список типов не действует */
  const hasConditionChoiceKey = computed(() => conditionChoiceKey.value !== '');

  const conditionImmunities = conditionListModel('conditionImmunities');
  const suppressConditions = conditionListModel('suppressConditions');

  /**
   * Заполняет эффект тем, что делает состояние, не трогая срабатывание.
   *
   * @param conditionKey - ключ состояния
   */
  function applyConditionPreset(conditionKey: ConditionRef): void {
    const condition = buildConditionActiveEffect(conditionKey);

    if (!condition) {
      return;
    }

    effect.value = applyConditionPresetToEffect(effect.value, condition);
  }

  // Список вычисляемый: кроме канона в него входят состояния, заведённые в
  // мире, — они появляются и исчезают, пока окно открыто. В окне самого
  // состояния шаблона нет: там эффект и есть состояние
  const conditionPresetItems = computed(() =>
    props.layout.showConditionPreset
      ? buildConditionPresetMenuItems(applyConditionPreset)
      : [],
  );

  /**
   * Перестаёт считать эффект состоянием: модификаторы и правила остаются, но
   * иммунитет к состоянию на нём больше не сработает.
   */
  function removeCondition(): void {
    effect.value = {
      ...effect.value,
      conditionKey: undefined,
      exhaustionLevel: undefined,
    };
  }
</script>

<template>
  <p
    v-if="title"
    class="px-1 font-serif text-sm tracking-wide text-muted"
  >
    {{ title }}
  </p>

  <SettingsGroup v-if="conditionName || conditionPresetItems.length > 0">
    <SettingsRow
      v-if="conditionName"
      :label="EFFECT_MODIFIERS_STEP_LABELS.conditionPresetTitle"
    >
      <UBadge
        color="primary"
        variant="subtle"
        size="lg"
        icon="tabler:heart-broken"
      >
        {{ conditionName }}
      </UBadge>

      <UDropdownMenu
        v-if="conditionPresetItems.length > 0"
        :items="conditionPresetItems"
        :content="{ align: 'end' }"
        :ui="SCROLLABLE_DROPDOWN_UI"
      >
        <UButton
          color="neutral"
          variant="ghost"
          size="xs"
          :icon="CONDITION_PRESET_ICON"
          :label="EFFECT_MODIFIERS_STEP_LABELS.conditionPresetChange"
          :title="EFFECT_MODIFIERS_STEP_LABELS.conditionPresetChangeHint"
        />
      </UDropdownMenu>

      <UButton
        color="neutral"
        variant="ghost"
        size="xs"
        icon="tabler:x"
        :title="EFFECT_MODIFIERS_STEP_LABELS.conditionRemoveHint"
        :aria-label="EFFECT_MODIFIERS_STEP_LABELS.conditionRemove"
        @click.left.exact.prevent="removeCondition"
      />
    </SettingsRow>

    <SettingsRow
      v-else
      :label="EFFECT_MODIFIERS_STEP_LABELS.conditionPresetTitle"
      :hint="EFFECT_MODIFIERS_STEP_LABELS.conditionPresetHint"
    >
      <UDropdownMenu
        :items="conditionPresetItems"
        :content="{ align: 'end' }"
        :ui="SCROLLABLE_DROPDOWN_UI"
      >
        <UButton
          color="primary"
          variant="soft"
          size="sm"
          :icon="CONDITION_PRESET_ICON"
          :label="EFFECT_MODIFIERS_STEP_LABELS.conditionPresetPick"
        />
      </UDropdownMenu>
    </SettingsRow>
  </SettingsGroup>

  <EffectFormBlock>
    <EffectChangeRows
      v-model:changes="changes"
      :show-priority-field="showPriorityField"
    />
  </EffectFormBlock>

  <EffectFormBlock>
    <EffectFlagRows
      v-model:flags="flags"
      :condition-preset-items="conditionPresetItems"
    />
  </EffectFormBlock>

  <SettingsGroup v-if="layout.showConditionImmunities">
    <SettingsRow
      :label="EFFECT_MODIFIERS_STEP_LABELS.immunitiesTitle"
      :hint="EFFECT_MODIFIERS_STEP_LABELS.immunitiesHint"
    >
      <USelectMenu
        v-model="conditionImmunities"
        :items="conditionOptions"
        value-key="value"
        label-key="label"
        multiple
        class="w-72"
        :placeholder="EFFECT_MODIFIERS_STEP_LABELS.immunitiesPlaceholder"
        :portal="false"
      />
    </SettingsRow>

    <SettingsRow
      :label="EFFECT_MODIFIERS_STEP_LABELS.suppressTitle"
      :hint="EFFECT_MODIFIERS_STEP_LABELS.suppressHint"
    >
      <USelectMenu
        v-model="suppressConditions"
        :items="conditionOptions"
        value-key="value"
        label-key="label"
        multiple
        class="w-72"
        :placeholder="EFFECT_MODIFIERS_STEP_LABELS.suppressPlaceholder"
        :portal="false"
      />
    </SettingsRow>
  </SettingsGroup>

  <!-- Разделы окна про то же «что меняет»: ступени, свет, особые правила.
       Стоят до редких настроек — условия броска и приоритета -->
  <slot name="sections" />

  <SettingsGroup>
    <SettingsRow
      :label="EFFECT_MODIFIERS_STEP_LABELS.rollConditionTitle"
      :hint="EFFECT_MODIFIERS_STEP_LABELS.rollConditionHint"
    >
      <USelectMenu
        v-model="rollCondition"
        :items="rollConditionOptions"
        value-key="value"
        label-key="label"
        class="w-80"
        :portal="false"
      />
    </SettingsRow>

    <SettingsRow
      v-if="typeCondition"
      :label="EFFECT_MODIFIERS_STEP_LABELS.creatureTypesTitle"
      :hint="EFFECT_MODIFIERS_STEP_LABELS.creatureTypesHint"
      stacked
    >
      <div class="flex flex-wrap items-center gap-3">
        <USelectMenu
          v-model="conditionTypes"
          :items="CREATURE_CATEGORY_OPTIONS"
          value-key="value"
          label-key="label"
          multiple
          class="min-w-56 flex-1"
          :disabled="hasConditionChoiceKey"
          :portal="false"
        />

        <USwitch
          v-model="conditionTypesNegated"
          :label="EFFECT_MODIFIERS_STEP_LABELS.creatureTypesExcept"
        />

        <UTooltip :text="EFFECT_MODIFIERS_STEP_LABELS.creatureTypesChoiceHint">
          <UInput
            v-model="conditionChoiceKey"
            :placeholder="EFFECT_MODIFIERS_STEP_LABELS.creatureTypesChoice"
            class="w-56"
          />
        </UTooltip>
      </div>
    </SettingsRow>

    <SettingsRow
      v-if="hasAdjacentAllyCondition"
      :label="EFFECT_MODIFIERS_STEP_LABELS.adjacentAllyTitle"
      :hint="EFFECT_MODIFIERS_STEP_LABELS.adjacentAllyHint"
    >
      <USelectMenu
        v-model="adjacentAllyCondition"
        :items="ADJACENT_ALLY_CONDITION_OPTIONS"
        value-key="value"
        label-key="label"
        class="w-72"
        :portal="false"
      />
    </SettingsRow>

    <SettingsRow
      :label="EFFECT_MODIFIERS_STEP_LABELS.savedRollTitle"
      :hint="EFFECT_MODIFIERS_STEP_LABELS.savedRollHint"
    >
      <UInput
        v-model="savedRoll"
        :placeholder="EFFECT_MODIFIERS_STEP_LABELS.savedRollPlaceholder"
        class="w-56"
      />
    </SettingsRow>

    <SettingsRow
      :label="EFFECT_ADVANCED_LABELS.priorityField"
      :hint="EFFECT_ADVANCED_LABELS.priorityFieldHint"
    >
      <USwitch v-model="showPriorityField" />
    </SettingsRow>
  </SettingsGroup>
</template>
