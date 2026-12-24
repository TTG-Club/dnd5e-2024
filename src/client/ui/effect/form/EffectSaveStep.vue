<!--
  Раздел «Спасбросок» одноимённой вкладки: нужен ли спасбросок, какой и что
  даёт успех. Там, где спасброска быть не может, раздел объясняет, как его
  получить.
-->
<script setup lang="ts">
  import type {
    AbilityType,
    ActiveEffect,
    EffectFormLayout,
    EffectSave,
    EffectSuccessOutcome,
  } from '@vtt/shared/system/dnd.js';

  import { computed } from 'vue';

  import {
    ABILITY_OPTIONS,
    DEFAULT_EFFECT_SAVE_ABILITY,
    DEFAULT_SAVE_FAIL_BY,
    isSkillType,
    layoutAcceptsSourceSaveDc,
    MAX_SAVE_FAIL_BY,
    MIN_SAVE_FAIL_BY,
    normalizeAltAbilities,
    readEffectSuccessOutcome,
    writeEffectSaveEnabled,
    writeEffectSuccessOutcome,
  } from '@vtt/shared/system/dnd.js';

  import { FORM_FIELD_LABELS } from '../../actor/constants';
  import { SettingsGroup, SettingsRow } from '../../entity-settings';
  import {
    EFFECT_ACTION_SAVE_SUCCESS_TITLES,
    EFFECT_SAVE_STEP_LABELS,
    EFFECT_SAVE_UNAVAILABLE_HINTS,
    EFFECT_SOURCE_DC_LABELS,
    NO_DC_SKILL,
  } from '../constants';
  import {
    buildSuccessOutcomeOptions,
    EFFECT_ESCAPE_SKILL_OPTIONS,
  } from '../effectFormOptions';
  import EffectFormBlock from './EffectFormBlock.vue';
  import SaveDcField from './SaveDcField.vue';

  const props = defineProps<{
    /** Раскладка окна */
    layout: EffectFormLayout;
    /** Сл источника для «Авто», если окно её знает */
    sourceSaveDc?: number;
  }>();

  const effect = defineModel<ActiveEffect>('effect', { required: true });

  /** Заголовок выбора «при успехе» спасброска заклинания или действия */
  const actionSaveSuccessTitle = computed(
    () => EFFECT_ACTION_SAVE_SUCCESS_TITLES[props.layout.context],
  );

  /**
   * Эффект на цели заклинания или действия: у них свой спасбросок, и
   * спасбросок эффекта — дополнительный.
   */
  const isActionTarget = computed(
    () =>
      props.layout.delivery === 'target'
      && actionSaveSuccessTitle.value !== undefined,
  );

  const toggleLabel = computed(() => {
    if (isActionTarget.value) {
      return EFFECT_SAVE_STEP_LABELS.ownToggle;
    }

    // У зоны и ауры бросает не цель атаки, а вошедший или вышедший
    return props.layout.showTrigger
      ? EFFECT_SAVE_STEP_LABELS.areaToggle
      : EFFECT_SAVE_STEP_LABELS.toggle;
  });

  const toggleHint = computed(() =>
    isActionTarget.value
      ? EFFECT_SAVE_STEP_LABELS.ownToggleHint
      : EFFECT_SAVE_STEP_LABELS.toggleHint,
  );

  const successTitle = computed(() =>
    props.layout.successOutcomeForActionSave
      ? (actionSaveSuccessTitle.value ?? EFFECT_SAVE_STEP_LABELS.successTitle)
      : EFFECT_SAVE_STEP_LABELS.successTitle,
  );

  const successOptions = computed(() =>
    buildSuccessOutcomeOptions(props.layout),
  );

  /** Выбирать есть из чего: единственный вариант «ничего» не показывается */
  const showSuccessChoice = computed(() => successOptions.value.length > 1);

  const hasSave = computed({
    get: () => effect.value.applySave !== undefined,
    set: (enabled: boolean) => {
      effect.value = writeEffectSaveEnabled(
        effect.value,
        enabled,
        props.layout,
      );
    },
  });

  /**
   * Меняет поле спасброска.
   *
   * @param patch - изменённые поля
   */
  function updateSave(patch: Partial<EffectSave>): void {
    const { applySave } = effect.value;

    if (applySave) {
      effect.value = {
        ...effect.value,
        applySave: { ...applySave, ...patch },
      };
    }
  }

  const acceptsSourceSaveDc = computed(() =>
    layoutAcceptsSourceSaveDc(props.layout),
  );

  const saveAbility = computed({
    get: () => effect.value.applySave?.ability ?? DEFAULT_EFFECT_SAVE_ABILITY,
    set: (ability: AbilityType) => updateSave({ ability }),
  });

  // Ещё характеристики на выбор цели: «спасбросок Силы или Ловкости»
  const saveAltAbilities = computed({
    get: () => effect.value.applySave?.altAbilities ?? [],
    set: (abilities: AbilityType[]) => {
      updateSave({
        altAbilities: normalizeAltAbilities(saveAbility.value, abilities),
      });
    },
  });

  // Сл — итог проверки навыка применившего: пусто — обычная Сл
  const saveDcSkill = computed({
    get: () => effect.value.applySave?.dcSkill ?? NO_DC_SKILL,
    set: (skill: string) => {
      updateSave({ dcSkill: isSkillType(skill) ? skill : undefined });
    },
  });

  /** Навыки для Сл от проверки: «обычная Сл» первым пунктом */
  const dcSkillItems = [
    { value: NO_DC_SKILL, label: EFFECT_SAVE_STEP_LABELS.dcSkillNone },
    ...EFFECT_ESCAPE_SKILL_OPTIONS,
  ];

  const saveDc = computed({
    get: () => effect.value.applySave?.dc ?? props.layout.minSaveDc,
    set: (dc: number) => updateSave({ dc }),
  });

  const saveDcFormula = computed({
    get: () => effect.value.applySave?.dcFormula,
    set: (dcFormula: string | undefined) => updateSave({ dcFormula }),
  });

  const allowWilling = computed({
    get: () => effect.value.applySave?.allowWilling === true,
    set: (enabled: boolean) => {
      const applySave = effect.value.applySave;

      if (applySave) {
        effect.value = {
          ...effect.value,
          applySave: { ...applySave, allowWilling: enabled ? true : undefined },
        };
      }
    },
  });

  // Общий бросок — только у эффектов одной атаки или действия
  const canShareSave = computed(() => props.layout.delivery === 'target');

  const sharedSave = computed({
    get: () => effect.value.applySave?.shared === true,
    set: (enabled: boolean) =>
      updateSave({ shared: enabled ? true : undefined }),
  });

  const hasFailThreshold = computed({
    get: () => effect.value.applySave?.failBy !== undefined,
    set: (enabled: boolean) =>
      updateSave({ failBy: enabled ? DEFAULT_SAVE_FAIL_BY : undefined }),
  });

  // Очищенное поле числа — порога нет
  const failBy = computed({
    get: () => effect.value.applySave?.failBy,
    set: (margin: number | null | undefined) =>
      updateSave({ failBy: margin ?? undefined }),
  });

  const successOutcome = computed({
    get: () => readEffectSuccessOutcome(effect.value),
    set: (outcome: EffectSuccessOutcome) => {
      effect.value = writeEffectSuccessOutcome(effect.value, outcome);
    },
  });
</script>

<template>
  <SettingsGroup v-if="layout.showSave">
    <SettingsRow
      :label="toggleLabel"
      :hint="toggleHint"
    >
      <USwitch v-model="hasSave" />
    </SettingsRow>

    <template v-if="effect.applySave">
      <SettingsRow :label="FORM_FIELD_LABELS.ability">
        <USelect
          v-model="saveAbility"
          :items="ABILITY_OPTIONS"
          value-key="value"
          class="w-56"
          :portal="false"
        />
      </SettingsRow>

      <SettingsRow :label="FORM_FIELD_LABELS.saveDc">
        <SaveDcField
          v-model="saveDc"
          v-model:formula="saveDcFormula"
          formula-allowed
          :auto-allowed="acceptsSourceSaveDc"
          :auto-label="EFFECT_SOURCE_DC_LABELS[layout.context]"
          :auto-value="sourceSaveDc"
        />
      </SettingsRow>

      <SettingsRow
        :label="EFFECT_SAVE_STEP_LABELS.allowWilling"
        :hint="EFFECT_SAVE_STEP_LABELS.allowWillingHint"
      >
        <USwitch v-model="allowWilling" />
      </SettingsRow>

      <SettingsRow
        v-if="canShareSave"
        :label="EFFECT_SAVE_STEP_LABELS.shared"
        :hint="EFFECT_SAVE_STEP_LABELS.sharedHint"
      >
        <USwitch v-model="sharedSave" />
      </SettingsRow>

      <SettingsRow
        :label="EFFECT_SAVE_STEP_LABELS.failBy"
        :hint="EFFECT_SAVE_STEP_LABELS.failByHint"
      >
        <USwitch v-model="hasFailThreshold" />
      </SettingsRow>

      <SettingsRow
        v-if="hasFailThreshold"
        :label="EFFECT_SAVE_STEP_LABELS.failByValue"
      >
        <UInputNumber
          v-model="failBy"
          :min="MIN_SAVE_FAIL_BY"
          :max="MAX_SAVE_FAIL_BY"
          class="w-28"
        />
      </SettingsRow>
    </template>
  </SettingsGroup>

  <EffectFormBlock v-else-if="layout.saveUnavailableReason">
    <p class="text-sm text-muted">
      {{ EFFECT_SAVE_UNAVAILABLE_HINTS[layout.saveUnavailableReason] }}
    </p>
  </EffectFormBlock>

  <EffectFormBlock
    v-if="showSuccessChoice"
    :title="successTitle"
  >
    <URadioGroup
      v-model="successOutcome"
      :items="successOptions"
      value-key="value"
      variant="card"
      size="sm"
      :ui="{ fieldset: 'grid grid-cols-1 gap-2 sm:grid-cols-2' }"
    />
  </EffectFormBlock>

  <SettingsGroup v-if="layout.showSave && effect.applySave">
    <SettingsRow
      :label="EFFECT_SAVE_STEP_LABELS.altAbilities"
      :hint="EFFECT_SAVE_STEP_LABELS.altAbilitiesHint"
    >
      <USelect
        v-model="saveAltAbilities"
        :items="ABILITY_OPTIONS"
        value-key="value"
        multiple
        class="w-64"
        :portal="false"
      />
    </SettingsRow>

    <SettingsRow
      v-if="layout.useActivated"
      :label="EFFECT_SAVE_STEP_LABELS.dcSkill"
      :hint="EFFECT_SAVE_STEP_LABELS.dcSkillHint"
    >
      <USelect
        v-model="saveDcSkill"
        :items="dcSkillItems"
        value-key="value"
        class="w-64"
        :portal="false"
      />
    </SettingsRow>
  </SettingsGroup>
</template>
