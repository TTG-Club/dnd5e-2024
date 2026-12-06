<!--
  Вкладка «Применение»: подробности главных выборов над вкладками
  (`EffectDeliveryChoice`) — чем платят за применение, на каком расстоянии и
  по какой области, радиус и цели ауры, цена ресурсом, условие наложения и
  вариант. Сворачивать здесь нечего: главные выборы ушли наверх, и вкладка
  короткая.
-->
<script setup lang="ts">
  import type {
    ActiveEffect,
    DndEffectAura,
    EffectActivation,
    EffectFormLayout,
    EffectPay,
    EffectVariantPick,
  } from '@vtt/shared/system/dnd.js';

  import type {
    EffectActivationCostChoice,
    EffectUseAreaChoice,
  } from '../constants';

  import { computed } from 'vue';

  import {
    DEFAULT_ACTIVATION_AMOUNT,
    DEFAULT_EFFECT_VARIANT_PICK,
    DEFAULT_REACH_FEET,
    isToggleActivatedEffect,
    MAX_EFFECT_USE_AREA_SIZE,
    MIN_ACTIVATION_RANGE,
    useAreaHasWidth,
  } from '@vtt/shared/system/dnd.js';

  import { useWorldDistance } from '../../../composables/worldDistance';
  import WorldDistanceInput from '../../actor/WorldDistanceInput.vue';
  import {
    SegmentedChoice,
    SettingsGroup,
    SettingsRow,
  } from '../../entity-settings';
  import {
    DEFAULT_USE_AREA_SIZE,
    EFFECT_ACTIVATION_COST_OPTIONS,
    EFFECT_ACTIVATION_COUNTER_LABELS,
    EFFECT_ACTIVATION_EXTRA_LABELS,
    EFFECT_ACTIVATION_RANGE_LABELS,
    EFFECT_AURA_LABELS,
    EFFECT_AURA_RADIUS_STEP,
    EFFECT_LANDING_CONDITION_LABELS,
    EFFECT_NO_KNOWN_TAGS,
    EFFECT_USE_AREA_OPTIONS,
    EFFECT_VARIANT_LABELS,
    NO_ACTIVATION_COST,
    NO_USE_AREA,
  } from '../constants';
  import {
    EFFECT_AURA_TARGET_OPTIONS,
    EFFECT_VARIANT_PICK_OPTIONS,
  } from '../effectFormOptions';
  import { EFFECT_PAY_FIELD_LABELS } from '../payLabels';
  import EffectFormBlock from './EffectFormBlock.vue';
  import EffectPayFields from './EffectPayFields.vue';
  import EffectTriggerConditionPicker from './EffectTriggerConditionPicker.vue';

  const props = defineProps<{
    /** Раскладка окна */
    layout: EffectFormLayout;
  }>();

  const { localizeLabel, formatRulesFeet } = useWorldDistance();

  /** Подсказка дальности применения: досягаемость касания в единице мира */
  const activationRangeHint = computed(() =>
    EFFECT_ACTIVATION_RANGE_LABELS.hint(formatRulesFeet(DEFAULT_REACH_FEET)),
  );

  const effect = defineModel<ActiveEffect>('effect', { required: true });

  /**
   * Меняет ресурс применения.
   *
   * @param patch - изменённые поля
   */
  function updateActivation(patch: Partial<EffectActivation>): void {
    const { activation } = effect.value;

    if (activation) {
      effect.value = {
        ...effect.value,
        activation: { ...activation, ...patch },
      };
    }
  }

  const activationCounter = computed({
    get: () => effect.value.activation?.counter ?? '',
    set: (counter: string) => updateActivation({ counter }),
  });

  // Пустое поле — переключатель сам по себе: имя снимается, а не пишется ""
  const activationExclusive = computed({
    get: () => effect.value.activation?.exclusive ?? '',
    set: (exclusive: string) =>
      updateActivation({ exclusive: exclusive.trim() ? exclusive : undefined }),
  });

  /** Имя включения — только у переключателя: применение ничего не держит */
  const showActivationExclusive = computed(() =>
    isToggleActivatedEffect(effect.value),
  );

  const activationAmount = computed({
    get: () => effect.value.activation?.amount ?? DEFAULT_ACTIVATION_AMOUNT,
    set: (amount: number | null) => {
      if (amount !== null) {
        updateActivation({ amount });
      }
    },
  });

  // Трата хода на применение или включение: «нет» — ход не тратится
  const activationCost = computed({
    get: () => effect.value.activation?.cost ?? NO_ACTIVATION_COST,
    set: (cost: EffectActivationCostChoice) => {
      updateActivation({
        cost: cost === NO_ACTIVATION_COST ? undefined : cost,
      });
    },
  });

  /** Ширина — только у линии */
  const activationAreaHasWidth = computed(() =>
    useAreaHasWidth(effect.value.activation?.area?.shape),
  );

  // Концентрация применения: снятая отметка не пишется вовсе
  const activationConcentration = computed({
    get: () => effect.value.activation?.concentration === true,
    set: (concentration: boolean) => {
      updateActivation({ concentration: concentration ? true : undefined });
    },
  });

  // Область применения: «нет» — одна цель по выбору
  const activationAreaShape = computed({
    get: () => effect.value.activation?.area?.shape ?? NO_USE_AREA,
    set: (shape: EffectUseAreaChoice) => {
      updateActivation({
        area:
          shape === NO_USE_AREA
            ? undefined
            : {
                ...effect.value.activation?.area,
                shape,
                size:
                  effect.value.activation?.area?.size ?? DEFAULT_USE_AREA_SIZE,
              },
      });
    },
  });

  const activationAreaSize = computed({
    get: () => effect.value.activation?.area?.size ?? DEFAULT_USE_AREA_SIZE,
    set: (size: number | null) => {
      const area = effect.value.activation?.area;

      if (area && size !== null) {
        updateActivation({ area: { ...area, size } });
      }
    },
  });

  const activationAreaWidth = computed({
    get: () => effect.value.activation?.area?.width ?? null,
    set: (width: number | null) => {
      const area = effect.value.activation?.area;

      if (area) {
        updateActivation({ area: { ...area, width: width ?? undefined } });
      }
    },
  });

  const activationRange = computed({
    get: () => effect.value.activation?.range ?? null,
    set: (range: number | null) =>
      updateActivation({ range: range === null ? undefined : range }),
  });

  /** Пустая дальность — касание */
  function clearActivationRange(): void {
    activationRange.value = null;
  }

  const pay = computed({
    get: () => effect.value.pay,
    set: (next: EffectPay | undefined) => {
      effect.value = { ...effect.value, pay: next };
    },
  });

  /**
   * Меняет поле ауры.
   *
   * @param patch - изменённые поля
   */
  function updateAura(patch: Partial<DndEffectAura>): void {
    const { aura } = effect.value;

    if (aura) {
      effect.value = { ...effect.value, aura: { ...aura, ...patch } };
    }
  }

  const auraRadius = computed({
    get: () => effect.value.aura?.radius ?? 0,
    set: (radius: number | null) => {
      if (radius !== null) {
        updateAura({ radius });
      }
    },
  });

  const auraTarget = computed({
    get: () => effect.value.aura?.target ?? 'allies',
    set: (target: DndEffectAura['target']) => updateAura({ target }),
  });

  const auraRadiusFormula = computed({
    get: () => effect.value.aura?.radiusFormula ?? '',
    set: (radiusFormula: string) =>
      updateAura({ radiusFormula: radiusFormula || undefined }),
  });

  const auraWhileCapable = computed({
    get: () => effect.value.aura?.whileCapable === true,
    set: (whileCapable: boolean | 'indeterminate') =>
      updateAura({ whileCapable: whileCapable === true || undefined }),
  });

  const auraApplyToSelf = computed({
    get: () => effect.value.aura?.applyToSelf ?? false,
    set: (applyToSelf: boolean | 'indeterminate') =>
      updateAura({ applyToSelf: applyToSelf === true }),
  });

  const landingCondition = computed({
    get: () => effect.value.landingCondition,
    set: (next: string | undefined) => {
      effect.value = { ...effect.value, landingCondition: next };
    },
  });

  const hasVariant = computed({
    get: () => effect.value.variant !== undefined,
    set: (enabled: boolean) => {
      effect.value = {
        ...effect.value,
        variant: enabled
          ? {
              group: EFFECT_VARIANT_LABELS.defaultGroup,
              label: effect.value.name,
            }
          : undefined,
      };
    },
  });

  /**
   * Меняет поле варианта. Пустое поле не пишется: вариант без группы или
   * подписи разбор записи выбросил бы.
   *
   * @param patch - изменённые поля
   * @param patch.group - ключ группы
   * @param patch.label - подпись варианта
   */
  function updateVariant(patch: {
    group?: string | number;
    label?: string | number;
  }): void {
    const { variant } = effect.value;
    const group = String(patch.group ?? variant?.group ?? '').trim();
    const label = String(patch.label ?? variant?.label ?? '').trim();

    if (variant && group && label) {
      effect.value = { ...effect.value, variant: { ...variant, group, label } };
    }
  }

  // Выбор бросающим — значение по умолчанию: в данных оно не пишется
  const variantPick = computed({
    get: () => effect.value.variant?.pick ?? DEFAULT_EFFECT_VARIANT_PICK,
    set: (pick: EffectVariantPick) => {
      const { variant } = effect.value;

      if (!variant) {
        return;
      }

      const { pick: _pick, ...rest } = variant;

      effect.value = {
        ...effect.value,
        variant:
          pick === DEFAULT_EFFECT_VARIANT_PICK ? rest : { ...rest, pick },
      };
    },
  });

  const auraVisible = computed({
    get: () => effect.value.aura?.visible ?? false,
    set: (visible: boolean | 'indeterminate') =>
      updateAura({ visible: visible === true }),
  });

  /** Настройки ауры показаны: доставка — аура, и у эффекта она задана */
  const showAuraSettings = computed(
    () => props.layout.showAuraSettings && effect.value.aura !== undefined,
  );

  /** У применения есть настройки: ресурс листа либо само применение */
  const showActivationGroup = computed(
    () =>
      props.layout.activationModes.length > 0
      && (props.layout.showActivationCounter
        || effect.value.activation !== undefined),
  );
</script>

<template>
  <SettingsGroup v-if="showActivationGroup">
    <template v-if="layout.showActivationCounter">
      <SettingsRow
        :label="EFFECT_ACTIVATION_COUNTER_LABELS.counter"
        :hint="EFFECT_ACTIVATION_COUNTER_LABELS.hint"
      >
        <UInput
          v-model="activationCounter"
          :placeholder="EFFECT_ACTIVATION_COUNTER_LABELS.counterPlaceholder"
          class="w-64"
        />
      </SettingsRow>

      <SettingsRow
        v-if="activationCounter"
        :label="EFFECT_ACTIVATION_COUNTER_LABELS.amount"
      >
        <UInputNumber
          v-model="activationAmount"
          :min="DEFAULT_ACTIVATION_AMOUNT"
          class="w-28"
        />
      </SettingsRow>

      <SettingsRow
        v-if="showActivationExclusive"
        :label="EFFECT_ACTIVATION_COUNTER_LABELS.exclusive"
        :hint="EFFECT_ACTIVATION_COUNTER_LABELS.exclusiveHint"
      >
        <UInput
          v-model="activationExclusive"
          :placeholder="EFFECT_ACTIVATION_COUNTER_LABELS.exclusivePlaceholder"
          class="w-64"
        />
      </SettingsRow>
    </template>

    <template v-if="effect.activation">
      <SettingsRow
        :label="EFFECT_ACTIVATION_EXTRA_LABELS.cost"
        :hint="EFFECT_ACTIVATION_EXTRA_LABELS.costHint"
      >
        <USelect
          v-model="activationCost"
          :items="EFFECT_ACTIVATION_COST_OPTIONS"
          value-key="value"
          class="w-56"
          :portal="false"
        />
      </SettingsRow>

      <template v-if="layout.showActivationRange">
        <SettingsRow
          :label="localizeLabel(EFFECT_ACTIVATION_RANGE_LABELS.range)"
          :hint="activationRangeHint"
        >
          <WorldDistanceInput
            v-model="activationRange"
            :min="MIN_ACTIVATION_RANGE"
            :placeholder="EFFECT_ACTIVATION_RANGE_LABELS.placeholder"
            class="w-36"
            @clear="clearActivationRange"
          />
        </SettingsRow>

        <SettingsRow
          :label="EFFECT_ACTIVATION_EXTRA_LABELS.area"
          :hint="EFFECT_ACTIVATION_EXTRA_LABELS.areaHint"
        >
          <USelect
            v-model="activationAreaShape"
            :items="EFFECT_USE_AREA_OPTIONS"
            value-key="value"
            class="w-56"
            :portal="false"
          />
        </SettingsRow>

        <SettingsRow
          v-if="effect.activation.area"
          :label="localizeLabel(EFFECT_ACTIVATION_EXTRA_LABELS.areaSize)"
        >
          <WorldDistanceInput
            v-model="activationAreaSize"
            :min="1"
            :max="MAX_EFFECT_USE_AREA_SIZE"
            class="w-36"
          />
        </SettingsRow>

        <SettingsRow
          v-if="activationAreaHasWidth"
          :label="localizeLabel(EFFECT_ACTIVATION_EXTRA_LABELS.areaWidth)"
        >
          <WorldDistanceInput
            v-model="activationAreaWidth"
            :min="1"
            :max="MAX_EFFECT_USE_AREA_SIZE"
            class="w-36"
          />
        </SettingsRow>

        <SettingsRow
          :label="EFFECT_ACTIVATION_EXTRA_LABELS.concentration"
          :hint="EFFECT_ACTIVATION_EXTRA_LABELS.concentrationHint"
        >
          <USwitch v-model="activationConcentration" />
        </SettingsRow>
      </template>
    </template>
  </SettingsGroup>

  <SettingsGroup v-if="showAuraSettings">
    <SettingsRow :label="localizeLabel(EFFECT_AURA_LABELS.radius)">
      <WorldDistanceInput
        v-model="auraRadius"
        :min="0"
        :step="EFFECT_AURA_RADIUS_STEP"
        class="w-36"
      />
    </SettingsRow>

    <SettingsRow :label="EFFECT_AURA_LABELS.target">
      <SegmentedChoice
        v-model="auraTarget"
        :options="EFFECT_AURA_TARGET_OPTIONS"
      />
    </SettingsRow>

    <SettingsRow :label="EFFECT_AURA_LABELS.applyToSelf">
      <USwitch v-model="auraApplyToSelf" />
    </SettingsRow>

    <SettingsRow :label="EFFECT_AURA_LABELS.visible">
      <USwitch v-model="auraVisible" />
    </SettingsRow>

    <SettingsRow
      :label="EFFECT_AURA_LABELS.radiusFormula"
      :hint="EFFECT_AURA_LABELS.radiusFormulaHint"
    >
      <UInput
        v-model="auraRadiusFormula"
        :placeholder="EFFECT_AURA_LABELS.radiusFormulaPlaceholder"
        class="w-72"
      />
    </SettingsRow>

    <SettingsRow :label="EFFECT_AURA_LABELS.whileCapable">
      <USwitch v-model="auraWhileCapable" />
    </SettingsRow>
  </SettingsGroup>

  <!-- Цена ресурсом: у заклинания это цена каста сверх ячейки, у применения и
    переключателя — цена кнопки -->
  <EffectFormBlock v-if="layout.showPay">
    <EffectPayFields
      v-model="pay"
      :hint="EFFECT_PAY_FIELD_LABELS.hintEffect"
    />
  </EffectFormBlock>

  <EffectFormBlock v-if="layout.showLandingCondition">
    <EffectTriggerConditionPicker
      v-model:condition="landingCondition"
      event="applied"
      :known-tags="EFFECT_NO_KNOWN_TAGS"
      :title="EFFECT_LANDING_CONDITION_LABELS.title"
      :hint="EFFECT_LANDING_CONDITION_LABELS.hint"
      :empty-text="EFFECT_LANDING_CONDITION_LABELS.always"
    />
  </EffectFormBlock>

  <SettingsGroup v-if="layout.showVariant">
    <SettingsRow
      :label="EFFECT_VARIANT_LABELS.toggle"
      :hint="EFFECT_VARIANT_LABELS.toggleHint"
    >
      <USwitch v-model="hasVariant" />
    </SettingsRow>

    <template v-if="effect.variant">
      <SettingsRow :label="EFFECT_VARIANT_LABELS.group">
        <UInput
          :model-value="effect.variant.group"
          class="w-56"
          @update:model-value="updateVariant({ group: $event })"
        />
      </SettingsRow>

      <SettingsRow :label="EFFECT_VARIANT_LABELS.label">
        <UInput
          :model-value="effect.variant.label"
          class="w-56"
          @update:model-value="updateVariant({ label: $event })"
        />
      </SettingsRow>

      <SettingsRow :label="EFFECT_VARIANT_LABELS.pick">
        <USelect
          v-model="variantPick"
          :items="EFFECT_VARIANT_PICK_OPTIONS"
          value-key="value"
          class="w-56"
          :portal="false"
        />
      </SettingsRow>
    </template>
  </SettingsGroup>
</template>
