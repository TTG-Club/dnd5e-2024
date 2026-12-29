<script setup lang="ts">
  import type {
    AbilityType,
    AttackRollMode,
    DnDActor,
    DnDCustomBonus,
    DnDCustomBonusContext,
    EffectTargetKey,
  } from '@vtt/shared/system/dnd.js';

  import type { RollBonusEvaluator } from '../../composables/rollBonusEvaluator';
  import type { AbilityBonusSource } from './AbilityScore.vue';

  import { computed, ref, toRef } from 'vue';

  import {
    ABILITY_CHECK_KEY,
    ABILITY_KEYS,
    ABILITY_SCORE_MAX,
    ABILITY_SCORE_MIN,
    calculateAbilityModifier,
    formatAbilityCheckName,
    getActorAbilityModifiers,
    getActorProficiencyBonus,
    getCustomBonusDisplayLabel,
    getCustomBonusesValue,
    getCustomBonusLevels,
    getCustomBonusValue,
    resolveAbilityCheckModifier,
    resolveAbilityCheckRollMode,
    resolveHitPointsAfterBaseConstitutionChange,
  } from '@vtt/shared/system/dnd.js';

  import { buildRollBonusEvaluator } from '../../composables/rollBonusEvaluator';
  import { useResolvedStats } from '../../composables/useResolvedStats';
  import AbilityScore from './AbilityScore.vue';
  import AbilityScoreSettingsModal from './AbilityScoreSettingsModal.vue';
  import {
    ABILITY_CHECK_ROLL_LABELS,
    ABILITY_LABELS,
    ABILITY_SHORT_LABELS,
    ABILITY_TILES_GRID_CLASS,
    CUSTOM_BONUS_LABELS,
    DICE_ROLL_DEFAULT_BUTTON,
  } from './constants';
  import DiceRollModal from './DiceRollModal.vue';

  interface Props {
    actor: DnDActor;
    isEditMode: boolean;
  }

  const props = defineProps<Props>();

  const emit = defineEmits<{
    'update:actor': [updates: Partial<DnDActor>];
    /** Характеристика под курсором; null — курсор ушёл со всех плиток */
    'highlight': [abilityKey: AbilityType | null];
  }>();

  /**
   * Плитка характеристики зажглась или погасла.
   *
   * Гашение отдаётся как «нет характеристики», а не как «погасла эта»: уходя
   * на соседнюю плитку, курсор сперва покидает старую, и только потом входит
   * в новую — порядок событий сам собой оставляет наверху нужную.
   *
   * @param abilityKey - характеристика плитки
   * @param isActive - плитка под курсором или в фокусе
   */
  function handleAbilityHighlight(
    abilityKey: AbilityType,
    isActive: boolean,
  ): void {
    emit('highlight', isActive ? abilityKey : null);
  }

  const { resolvedStats, combinedEffects } = useResolvedStats(
    toRef(() => props.actor),
  );

  /**
   * Числа листа, от которых считается вклад своих бонусов к характеристикам.
   *
   * Берутся из расчёта листа: там это числа ДО прибавок к характеристикам —
   * бонус «+мод. Мудрости к Силе» считается по ним, и разбор в подсказке
   * обязан показывать те же слагаемые. Пока статы не сошлись, считаем по
   * записи листа — иначе строка мигала бы нулём.
   */
  const bonusContext = computed<DnDCustomBonusContext>(
    () =>
      resolvedStats.value?.abilityBonusContext ?? {
        abilityMods: getActorAbilityModifiers(props.actor),
        proficiencyBonus: getActorProficiencyBonus(props.actor),
        ...getCustomBonusLevels(props.actor),
      },
  );

  /**
   * Свои бонусы к значению характеристики.
   *
   * @param abilityKey - характеристика
   * @returns бонусы листа (пусто — их не заводили)
   */
  function getAbilityBonuses(abilityKey: AbilityType): DnDCustomBonus[] {
    return props.actor.system.abilityBonuses?.[abilityKey] ?? [];
  }

  /**
   * Значение характеристики целиком: с эффектами и своими бонусами. Без
   * разрешённых статов — число самого листа.
   *
   * @param abilityKey - характеристика
   * @returns итоговое значение
   */
  function getResolvedValue(abilityKey: AbilityType): number {
    return (
      resolvedStats.value?.abilities[abilityKey]
      ?? props.actor.system.abilities[abilityKey]
    );
  }

  /**
   * Итог характеристики задан активным эффектом целиком: свои бонусы в него не
   * идут, пока эффект держится.
   *
   * @param abilityKey - характеристика
   * @returns `true`, если значение перезаписано эффектом
   */
  function isAbilityOverridden(abilityKey: AbilityType): boolean {
    const key: EffectTargetKey = `ability.${abilityKey}`;

    return resolvedStats.value?.overriddenKeys.has(key) ?? false;
  }

  /**
   * Вклад активных эффектов в значение характеристики: итог листа за вычетом
   * числа самого листа и своих бонусов. Под перезаписью эффектом бонусы в итог
   * не вошли, и вычитать их оттуда нечего.
   *
   * @param abilityKey - характеристика
   * @returns вклад эффектов
   */
  function getEffectsBonus(abilityKey: AbilityType): number {
    // Пока статы не сошлись, раскладывать нечего: итог равен числу листа, и
    // вычитание своих бонусов ушло бы в минус вымышленным «вкладом эффектов»
    if (!resolvedStats.value) {
      return 0;
    }

    const sheetValue = props.actor.system.abilities[abilityKey];
    const difference = getResolvedValue(abilityKey) - sheetValue;

    if (isAbilityOverridden(abilityKey)) {
      return difference;
    }

    return (
      difference
      - getCustomBonusesValue(bonusContext.value, getAbilityBonuses(abilityKey))
    );
  }

  /**
   * Слагаемые итогового значения характеристики: активные эффекты и свои
   * бонусы. Подсказка овала перечисляет их поимённо — иначе разницу между
   * базовым числом и итогом объяснять нечем.
   *
   * @param abilityKey - характеристика
   * @returns источники прибавок
   */
  function getAbilityBonusSources(
    abilityKey: AbilityType,
  ): AbilityBonusSource[] {
    const targetKey: EffectTargetKey = `ability.${abilityKey}`;
    const sources: AbilityBonusSource[] = [];

    for (const effect of combinedEffects.value) {
      for (const change of effect.changes) {
        if (change.key !== targetKey || change.condition) {
          continue;
        }

        const numericValue = Number(change.value);

        if (!Number.isNaN(numericValue) && numericValue !== 0) {
          sources.push({
            name: effect.name,
            value: numericValue,
          });
        }
      }
    }

    // Под перезаписью эффектом свои бонусы в итог не идут: показывать их в
    // разборе значило бы объяснять число слагаемыми, которых в нём нет
    if (isAbilityOverridden(abilityKey)) {
      return sources;
    }

    for (const bonus of getAbilityBonuses(abilityKey)) {
      const value = getCustomBonusValue(bonusContext.value, bonus);

      if (value !== 0) {
        sources.push({
          name: getCustomBonusDisplayLabel(bonus, CUSTOM_BONUS_LABELS.unnamed),
          value,
        });
      }
    }

    return sources;
  }

  /** Плитка характеристики: все её числа собраны в одном месте */
  interface AbilityTile {
    key: AbilityType;
    label: string;
    shortLabel: string;
    /**
     * Число в овале: в правке — записанное в листе (его же правят кнопками),
     * иначе итог с эффектами и своими бонусами.
     */
    value: number;
    baseValue: number;
    /** Итог со всеми прибавками: его показывает разбор в подсказке */
    totalValue: number;
    modifier: number;
    bonusSources: AbilityBonusSource[];
  }

  const abilityTiles = computed<AbilityTile[]>(() =>
    ABILITY_KEYS.map((abilityKey) => {
      const sheetValue = props.actor.system.abilities[abilityKey];
      const resolvedValue = getResolvedValue(abilityKey);

      return {
        key: abilityKey,
        label: ABILITY_LABELS[abilityKey],
        shortLabel: ABILITY_SHORT_LABELS[abilityKey],
        value: props.isEditMode ? sheetValue : resolvedValue,
        baseValue: sheetValue,
        totalValue: resolvedValue,
        modifier:
          resolvedStats.value?.abilityMods[abilityKey]
          ?? calculateAbilityModifier(sheetValue),
        bonusSources: getAbilityBonusSources(abilityKey),
      };
    }),
  );

  const isDiceRollOpen = ref(false);

  /** Конфигурация модалки броска */
  interface DiceRollConfig {
    modifier: number;
    title: string;
    rollLabel: string;
    rollButtonText: string;
    initialRollMode: AttackRollMode;
    evaluateBonusRollFormulas?: RollBonusEvaluator;
  }

  const diceRollConfig = ref<DiceRollConfig>({
    modifier: 0,
    title: '',
    rollLabel: '',
    rollButtonText: DICE_ROLL_DEFAULT_BUTTON,
    initialRollMode: 'normal',
  });

  function updateAbility(ability: AbilityType, value: number) {
    // Валидация диапазона
    const clampedValue = Math.max(
      ABILITY_SCORE_MIN,
      Math.min(ABILITY_SCORE_MAX, value),
    );

    emit('update:actor', {
      system: {
        ...props.actor.system,
        abilities: {
          ...props.actor.system.abilities,
          [ability]: clampedValue,
        },
        // Базовое Телосложение уже входит в запас листа, поэтому его изменение
        // должно сдвинуть и хиты — иначе пайплайн добавит лишь долю эффектов
        ...(ability === 'constitution'
          ? {
              hitPoints: resolveHitPointsAfterBaseConstitutionChange(
                props.actor,
                clampedValue,
              ),
            }
          : {}),
      },
    });
  }

  // --- Настройка характеристики ---

  const isAbilitySettingsOpen = ref(false);

  /** Характеристика, чью настройку открыли: окно одно на все шесть плиток */
  const settingsAbility = ref<AbilityType>('strength');

  /**
   * Открывает настройку своих бонусов к характеристике.
   *
   * @param abilityKey - характеристика плитки
   */
  function openAbilitySettings(abilityKey: AbilityType): void {
    settingsAbility.value = abilityKey;
    isAbilitySettingsOpen.value = true;
  }

  /**
   * Применяет свои бонусы к характеристике из окна.
   *
   * @param payload - настройка из окна
   * @param payload.ability - характеристика
   * @param payload.bonuses - её свои бонусы
   */
  function onAbilitySettingsApply(payload: {
    ability: AbilityType;
    bonuses: DnDCustomBonus[];
  }): void {
    const abilityBonuses = { ...props.actor.system.abilityBonuses };

    if (payload.bonuses.length > 0) {
      abilityBonuses[payload.ability] = payload.bonuses;
    } else {
      // Пустой список не хранится: без ключа характеристика считается по
      // правилам, и запись листа не копит пустые массивы
      delete abilityBonuses[payload.ability];
    }

    emit('update:actor', {
      system: { ...props.actor.system, abilityBonuses },
    });
  }

  function handleAbilityRoll(
    modifier: number,
    label: string,
    abilityKey: AbilityType,
  ) {
    const initialRollMode: AttackRollMode = resolveAbilityCheckRollMode({
      flags: resolvedStats.value?.activeFlags ?? new Set(),
      ability: abilityKey,
    });

    diceRollConfig.value = {
      // Прибавка ко всем проверкам — только броску: плитка показывает модификатор
      modifier: resolveAbilityCheckModifier(modifier, resolvedStats.value),
      evaluateBonusRollFormulas: buildRollBonusEvaluator(
        () => props.actor,
        ABILITY_CHECK_KEY,
      ),
      title: `${ABILITY_CHECK_ROLL_LABELS.titlePrefix}${label}`,
      rollLabel: formatAbilityCheckName({
        check: 'ability',
        ability: abilityKey,
      }),
      rollButtonText: ABILITY_CHECK_ROLL_LABELS.button,
      initialRollMode,
    };

    isDiceRollOpen.value = true;
  }
</script>

<template>
  <div class="flex flex-col gap-4">
    <!-- Плитки характеристик: шесть одинаковых блоков, свои у них только
      числа — поэтому список, а не шесть повторов разметки.

      Свой `@container`: колонки считаются по ширине самого ряда, а не экрана —
      на узком листе плитки встают в два ряда по три -->
    <div class="@container">
      <div :class="ABILITY_TILES_GRID_CLASS">
        <AbilityScore
          v-for="tile in abilityTiles"
          :key="tile.key"
          :label="tile.label"
          :short-label="tile.shortLabel"
          :value="tile.value"
          :base-value="tile.baseValue"
          :total-value="tile.totalValue"
          :modifier="tile.modifier"
          :is-edit-mode="isEditMode"
          with-settings
          :bonus-sources="tile.bonusSources"
          @update:value="updateAbility(tile.key, $event)"
          @roll="(mod, label) => handleAbilityRoll(mod, label, tile.key)"
          @highlight="handleAbilityHighlight(tile.key, $event)"
          @open-settings="openAbilitySettings(tile.key)"
        />
      </div>
    </div>

    <!-- Модалка броска проверки характеристики -->
    <DiceRollModal
      v-model:open="isDiceRollOpen"
      :modifier="diceRollConfig.modifier"
      :title="diceRollConfig.title"
      :roll-label="diceRollConfig.rollLabel"
      :actor-name="actor.name"
      :roll-button-text="diceRollConfig.rollButtonText"
      :initial-roll-mode="diceRollConfig.initialRollMode"
      :evaluate-bonus-roll-formulas="diceRollConfig.evaluateBonusRollFormulas"
    />

    <!-- Модалка настройки характеристики: одна на все плитки -->
    <AbilityScoreSettingsModal
      v-model:open="isAbilitySettingsOpen"
      :ability="settingsAbility"
      :sheet-value="actor.system.abilities[settingsAbility]"
      :effects-bonus="getEffectsBonus(settingsAbility)"
      :is-overridden="isAbilityOverridden(settingsAbility)"
      :bonuses="getAbilityBonuses(settingsAbility)"
      :context="bonusContext"
      @apply="onAbilitySettingsApply"
    />
  </div>
</template>
