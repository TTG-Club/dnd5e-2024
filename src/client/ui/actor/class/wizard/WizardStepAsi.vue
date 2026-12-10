<script setup lang="ts">
  /**
   * Шаг мастера: {{ WIZARD_ASI_LABELS.title }} (ASI) / Черты.
   *
   * Позволяет выбрать между +2 к одной или +1/+1 к двум характеристикам либо
   * взять черту из компендиума: по правилам 2024 года повышение характеристик
   * — тоже черта, и пул выбора задаёт само умение класса.
   */
  import type {
    AbilityType,
    DnDAbilityScores,
    DnDActor,
    FeatChoice,
    Spell,
  } from '@vtt/shared/system/dnd.js';

  import type {
    CompendiumFeat,
    WizardAsiState,
    WizardTakenFeat,
  } from './useClassWizard';

  import { computed } from 'vue';

  import {
    ABILITY_SCORE_INCREASE_LIMIT,
    DEFAULT_ABILITY_SCORE,
    MAX_ABILITY_INCREASE_PER_SCORE,
  } from '@vtt/shared/system/dnd.js';

  import { CLASS_WIZARD_LABELS, WIZARD_ASI_LABELS } from '../../constants';
  import FeatChoicesFields from '../../feat/FeatChoicesFields.vue';
  import WizardFeatPicker from '../../feat/WizardFeatPicker.vue';
  import { ABILITY_LABELS } from './constants';

  const props = defineProps<{
    currentAbilities: DnDAbilityScores;
    asiState: WizardAsiState;
    /** Черты компендиума — пул режима «Взять черту» */
    feats: ReadonlyArray<CompendiumFeat>;
    /** Лист персонажа: по нему из пула уходят уже взятые черты */
    actor: DnDActor;
    /** Выбор черты из даров умения; null — пул по правилу листа */
    featChoice: FeatChoice | null;
    /** Взятая черта с её собственными вопросами; null — черта не выбрана */
    takenFeat: WizardTakenFeat | null;
    /** Ответы на собственные вопросы взятой черты: ключ выбора → значения */
    featOwnAnswers: Record<string, string[]>;
    /** Бонус мастерства: от него зависит количество у части выборов */
    proficiencyBonus: number;
    /** Заклинания каталога — пул выбора заклинания */
    spells?: ReadonlyArray<Spell>;
    /**
     * Наибольший круг ячеек на получаемом уровне — граница выбора «не выше
     * доступных ячеек»: лист этот уровень ещё не получил.
     */
    maxSpellSlotLevel?: number;
  }>();

  const emit = defineEmits<{
    'update:asiState': [state: WizardAsiState];
    'update:featOwnAnswers': [
      answersKey: string,
      answers: Record<string, string[]>,
    ];
  }>();

  /**
   * Записывает ответы взятой черты на её собственные вопросы.
   *
   * @param answers - ключ выбора → выбранные значения
   */
  function updateFeatOwnAnswers(answers: Record<string, string[]>): void {
    if (props.takenFeat) {
      emit('update:featOwnAnswers', props.takenFeat.answersKey, answers);
    }
  }

  /** Список всех характеристик */
  const ABILITY_KEYS: AbilityType[] = [
    'strength',
    'dexterity',
    'constitution',
    'intelligence',
    'wisdom',
    'charisma',
  ];

  /** Общее количество очков, уже распределённых */
  const totalSpent = computed(() => {
    return Object.values(props.asiState.abilityIncreases).reduce(
      (sum, increment) => sum + (increment ?? 0),
      0,
    );
  });

  /** Остаток очков для распределения */
  const pointsRemaining = computed(() => 2 - totalSpent.value);

  /**
   * Погашен ли «+» у характеристики: очков не осталось, прибавка уже
   * наибольшая или итог поднялся бы выше предела повышения.
   *
   * @param ability - характеристика
   * @returns `true`, если повышать дальше нельзя
   */
  function isIncrementBlocked(ability: AbilityType): boolean {
    const increment = props.asiState.abilityIncreases[ability] ?? 0;
    const score = props.currentAbilities[ability] ?? DEFAULT_ABILITY_SCORE;

    return (
      pointsRemaining.value <= 0
      || increment >= MAX_ABILITY_INCREASE_PER_SCORE
      || score + increment >= ABILITY_SCORE_INCREASE_LIMIT
    );
  }

  /** Переключает режим ASI/Feat */
  function setMode(mode: 'asi' | 'feat') {
    emit('update:asiState', {
      ...props.asiState,
      mode,
      abilityIncreases: {},
      featKey: null,
    });
  }

  /** Увеличивает значение характеристики на 1 (максимум +2 на одну, до 20 итого) */
  function incrementAbility(ability: AbilityType) {
    const currentScore =
      props.currentAbilities[ability] ?? DEFAULT_ABILITY_SCORE;

    const currentIncrement = props.asiState.abilityIncreases[ability] ?? 0;

    if (pointsRemaining.value <= 0) {
      return;
    }

    if (currentIncrement >= MAX_ABILITY_INCREASE_PER_SCORE) {
      return;
    }

    if (currentScore + currentIncrement + 1 > ABILITY_SCORE_INCREASE_LIMIT) {
      return;
    }

    emit('update:asiState', {
      ...props.asiState,
      abilityIncreases: {
        ...props.asiState.abilityIncreases,
        [ability]: currentIncrement + 1,
      },
    });
  }

  /** Уменьшает увеличение характеристики */
  function decrementAbility(ability: AbilityType) {
    const currentIncrement = props.asiState.abilityIncreases[ability] ?? 0;

    if (currentIncrement <= 0) {
      return;
    }

    const newIncreases = { ...props.asiState.abilityIncreases };

    if (currentIncrement - 1 === 0) {
      delete newIncreases[ability];
    } else {
      newIncreases[ability] = currentIncrement - 1;
    }

    emit('update:asiState', {
      ...props.asiState,
      abilityIncreases: newIncreases,
    });
  }

  /** Сбрасывает все распределения */
  function resetAbilities() {
    emit('update:asiState', {
      ...props.asiState,
      abilityIncreases: {},
    });
  }

  /**
   * Записывает черту, взятую вместо повышения характеристик.
   *
   * @param featKey - ключ черты компендиума; null — выбор снят
   */
  function setFeatKey(featKey: string | null) {
    emit('update:asiState', { ...props.asiState, featKey });
  }
</script>

<template>
  <div class="space-y-3">
    <span class="mb-2 block text-sm font-medium text-toned">
      {{ WIZARD_ASI_LABELS.title }}
    </span>

    <!-- Переключатель ASI / Feat -->
    <div class="flex gap-2">
      <UButton
        size="sm"
        :color="asiState.mode === 'asi' ? 'primary' : 'neutral'"
        :variant="asiState.mode === 'asi' ? 'solid' : 'outline'"
        @click.left.exact.prevent="setMode('asi')"
      >
        {{ WIZARD_ASI_LABELS.raiseAbilities }}
      </UButton>

      <UButton
        size="sm"
        :color="asiState.mode === 'feat' ? 'primary' : 'neutral'"
        :variant="asiState.mode === 'feat' ? 'solid' : 'outline'"
        @click.left.exact.prevent="setMode('feat')"
      >
        {{ WIZARD_ASI_LABELS.takeFeat }}
      </UButton>
    </div>

    <!-- Режим ASI -->
    <div
      v-if="asiState.mode === 'asi'"
      class="space-y-2"
    >
      <div class="flex items-center justify-between">
        <span class="text-sm text-muted">
          {{ WIZARD_ASI_LABELS.distributeHint }}
        </span>

        <div class="flex items-center gap-2">
          <span
            class="text-sm font-bold"
            :class="pointsRemaining > 0 ? 'text-warning' : 'text-healing'"
          >
            {{ WIZARD_ASI_LABELS.pointsRemainingPrefix }}{{ pointsRemaining }}
          </span>

          <UButton
            v-if="totalSpent > 0"
            size="2xs"
            color="neutral"
            variant="ghost"
            icon="tabler:refresh"
            @click.left.exact.prevent="resetAbilities"
          />
        </div>
      </div>

      <div class="grid grid-cols-2 gap-2">
        <div
          v-for="ability in ABILITY_KEYS"
          :key="ability"
          class="flex items-center justify-between rounded-md border border-default/50 bg-elevated/30 px-2.5 py-1.5"
        >
          <div class="flex min-w-0 items-baseline gap-1.5">
            <span class="truncate text-base font-medium text-toned">{{
              ABILITY_LABELS[ability]
            }}</span>

            <span class="text-base font-bold text-highlighted">
              {{ currentAbilities[ability] ?? 10 }}
            </span>

            <template v-if="(asiState.abilityIncreases[ability] ?? 0) > 0">
              <span class="text-base text-dimmed">→</span>

              <span class="text-base font-bold text-healing">
                {{
                  (currentAbilities[ability] ?? 10)
                  + (asiState.abilityIncreases[ability] ?? 0)
                }}
              </span>
            </template>
          </div>

          <div class="flex items-center gap-1">
            <UButton
              size="2xs"
              color="neutral"
              variant="soft"
              icon="tabler:minus"
              :disabled="(asiState.abilityIncreases[ability] ?? 0) <= 0"
              @click.left.exact.prevent="decrementAbility(ability)"
            />

            <span class="w-4 text-center text-xs font-bold text-highlighted">
              {{ asiState.abilityIncreases[ability] ?? 0 }}
            </span>

            <UButton
              size="2xs"
              color="neutral"
              variant="soft"
              icon="tabler:plus"
              :disabled="isIncrementBlocked(ability)"
              @click.left.exact.prevent="incrementAbility(ability)"
            />
          </div>
        </div>
      </div>
    </div>

    <!-- Режим черты: пикер компендиума, пул задан умением класса -->
    <div
      v-else
      class="space-y-2"
    >
      <p class="text-sm text-dimmed">
        {{ WIZARD_ASI_LABELS.featHint }}
      </p>

      <WizardFeatPicker
        :choice="featChoice"
        :feats="feats"
        :actor="actor"
        :model-value="asiState.featKey"
        @update:model-value="setFeatKey"
      />

      <!-- Собственные вопросы взятой черты — те же, что в окне выбора при
        перетаскивании её на лист: без ответов «Телекинетик» лёг бы без
        прибавки и характеристики -->
      <div
        v-if="takenFeat?.ownChoices.length"
        class="flex flex-col gap-2 rounded-md border border-default/50 bg-elevated/30 p-3"
      >
        <span class="text-sm font-medium text-toned">
          {{ CLASS_WIZARD_LABELS.featOwnChoicesPrefix
          }}{{ takenFeat.feat.name }}
        </span>

        <FeatChoicesFields
          :model-value="featOwnAnswers"
          :choices="takenFeat.ownChoices"
          :actor="actor"
          :proficiency-bonus="proficiencyBonus"
          :spells="spells"
          :max-spell-slot-level="maxSpellSlotLevel"
          @update:model-value="updateFeatOwnAnswers"
        />
      </div>
    </div>
  </div>
</template>
