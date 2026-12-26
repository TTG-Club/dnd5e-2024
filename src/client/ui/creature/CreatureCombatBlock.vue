<script setup lang="ts">
  import type {
    AbilityType,
    ActiveEffect,
    ActorMovement,
    CreatureSystem,
    DnDCustomBonus,
    DnDCustomBonusContext,
    DnDProficiencySettings,
    MovementType,
  } from '@vtt/shared/system/dnd.js';

  import { computed, ref } from 'vue';

  import FieldsetLabel from '@/shared_ui/components/FieldsetLabel.vue';
  import { useChatStore } from '@/stores/chatStore';
  import {
    BASE_UNARMORED_AC,
    buildCreatureInitiativeSummary,
    calculateAbilityModifier,
    DEFAULT_ABILITY_SCORE,
    getCustomBonusesValue,
    getDisplayMovement,
    getMovementList,
    resolveInitiativeRollMode,
    RULES_DISTANCE_UNIT,
  } from '@vtt/shared/system/dnd.js';

  import { rollEngineFormula } from '../../composables/serverDice';
  import {
    pickServerRollIds,
    reportRollFailure,
    ROLL_TOTAL_SEPARATOR,
  } from '../../composables/serverRolls';
  import { useProficiencyBonus } from '../../composables/useProficiencyBonus';
  import { useWorldSpeed } from '../../composables/worldDistance';
  import ArmorClassModal from '../actor/ArmorClassModal.vue';
  import {
    ARMOR_CLASS_SETTINGS_LABELS,
    HIT_POINTS_LABELS,
    INITIATIVE_ROLL_LABELS,
    INITIATIVE_SETTINGS_LABELS,
    MOVEMENT_SETTINGS_LABELS,
    PROFICIENCY_SETTINGS_LABELS,
    SHEET_TILE_ICONS,
    SHEET_TILE_LABELS,
    SHEET_TILE_SHORT_LABELS,
  } from '../actor/constants';
  import DiceRollModal from '../actor/DiceRollModal.vue';
  import InitiativeModal from '../actor/InitiativeModal.vue';
  import MovementModal from '../actor/MovementModal.vue';
  import ProficiencyBonusModal from '../actor/ProficiencyBonusModal.vue';
  import SheetSettingsGear from '../actor/SheetSettingsGear.vue';
  import { formatSignedNumber } from '../actor/utils/formatSignedNumber';
  import { getSheetBlockClass } from '../actor/utils/sheetBlockClass';
  import {
    CREATURE_COMBAT_LABELS,
    CREATURE_MOVEMENT_EMPTY,
    CREATURE_PROFICIENCY_RULE_TITLE,
  } from './constants';
  import CreatureHitPointsModal from './CreatureHitPointsModal.vue';

  /** Начало строки консоли о сорванном броске хитов */
  const HIT_POINTS_ROLL_LOG_PREFIX = '[CreatureCombatBlock] бросок хитов:';

  interface Props {
    system: CreatureSystem;
    isEditMode: boolean;
    /** Модификаторы характеристик листа — для бонусов от характеристики */
    abilityMods: Record<AbilityType, number>;
    /** Итоговый бонус мастерства листа с учётом активных эффектов */
    proficiencyBonus?: number;
    /**
     * Итоговый класс доспеха листа: в нём уже учтены свои бонусы и активные
     * эффекты. Нет — показывается записанное значение.
     */
    armorClass?: number;
    /** Итоговые скорости листа — с теми же поправками */
    resolvedMovement?: Partial<Record<MovementType, number>>;
    /**
     * Действующие эффекты листа: окно передвижения называет по ним, что именно
     * изменило скорость — своими числами такое изменение не видно.
     */
    activeEffects?: readonly ActiveEffect[];
    /**
     * Числа листа для формулы хитов: по записи, без активных эффектов — окно
     * здоровья считает по ним бонус за кость и свои бонусы формулы.
     */
    hitDiceBonusContext: DnDCustomBonusContext | null;
    /**
     * Действующие флаги листа: преимущество и помеха на инициативу («В
     * засаде», «Застигнутый врасплох») — тем же правилом, что у персонажа
     */
    activeFlags?: ReadonlySet<string>;
  }

  const props = defineProps<Props>();

  const emit = defineEmits<{
    'update:system': [updates: Partial<CreatureSystem>];
  }>();

  /**
   * Оформление плитки, которую настраивают только в правке: там она нажимается
   * целиком, а в просмотре лишь показывает число. Правило и цвета — общие с
   * листом персонажа.
   */
  const editableTileClass = computed(() =>
    getSheetBlockClass({
      isEditMode: props.isEditMode,
      isClickable: props.isEditMode,
    }),
  );

  /** Оформление блока, нажимаемого в любом режиме: инициатива и здоровье */
  const clickableBlockClass = computed(() =>
    getSheetBlockClass({ isEditMode: props.isEditMode, isClickable: true }),
  );

  /**
   * Подпись плитки класса доспеха: в правке рядом встаёт шестерёнка, и полное
   * название перестаёт помещаться — там подпись сокращается. Полное остаётся у
   * скринридера.
   */
  const armorClassLabel = computed(() =>
    props.isEditMode
      ? SHEET_TILE_SHORT_LABELS.armorClass
      : SHEET_TILE_LABELS.armorClass,
  );

  const dexModifier = computed(() =>
    calculateAbilityModifier(
      props.system.abilities?.dexterity ?? DEFAULT_ABILITY_SCORE,
    ),
  );

  /** Класс доспеха плитки: итог листа, а без него — записанное значение */
  const effectiveArmorClass = computed(
    () =>
      props.armorClass ?? props.system.armorClass?.value ?? BASE_UNARMORED_AC,
  );

  // --- Бонус мастерства ---

  /** Подпись основы по правилам: показатель опасности существа */
  const proficiencyRuleTitle = computed(
    () =>
      `${CREATURE_PROFICIENCY_RULE_TITLE} ${props.system.challengeRating || '—'}`,
  );

  const {
    settings: proficiencySettings,
    value: proficiencyValue,
    tooltip: proficiencyTooltip,
  } = useProficiencyBonus({
    settings: () => props.system.proficiencySettings,
    ruleValue: () => props.system.proficiencyBonus,
    ruleTitle: proficiencyRuleTitle,
    abilityMods: () => props.abilityMods,
    resolvedValue: () => props.proficiencyBonus,
  });

  const formattedProficiency = computed(() =>
    formatSignedNumber(proficiencyValue.value),
  );

  /** Числа листа, от которых считается вклад своих бонусов */
  const bonusContext = computed<DnDCustomBonusContext>(() => ({
    abilityMods: props.abilityMods,
    proficiencyBonus: proficiencyValue.value,
  }));

  const isProficiencyBonusOpen = ref(false);

  /** Открывает окно настройки бонуса мастерства — только в правке */
  function openProficiencyBonus(): void {
    if (props.isEditMode) {
      isProficiencyBonusOpen.value = true;
    }
  }

  /**
   * Применяет настройку бонуса мастерства из окна.
   *
   * @param settings - своя основа и свои бонусы
   */
  function onProficiencySettingsApply(settings: DnDProficiencySettings): void {
    emit('update:system', { proficiencySettings: settings });
  }

  // --- Передвижение ---

  /** Дефолтные значения передвижения (для safety) */
  const DEFAULT_MOVEMENT: ActorMovement = {
    walk: 30,
    swim: 0,
    fly: 0,
    climb: 0,
    burrow: 0,
    hover: false,
    units: RULES_DISTANCE_UNIT,
  };

  const creatureMovement = computed<ActorMovement>(
    () => props.system.movement ?? DEFAULT_MOVEMENT,
  );

  /**
   * Скорости для показа: итоговые, если лист их посчитал. Правятся при этом
   * записанные — как и у листа персонажа.
   */
  const displayedMovement = computed<ActorMovement>(() => {
    const resolved = props.resolvedMovement;
    const base = creatureMovement.value;

    if (!resolved) {
      return base;
    }

    return {
      ...base,
      walk: resolved.walk ?? base.walk,
      swim: resolved.swim ?? base.swim,
      fly: resolved.fly ?? base.fly,
      climb: resolved.climb ?? base.climb,
      burrow: resolved.burrow ?? base.burrow,
    };
  });

  /** Главный вид передвижения — он и стоит в плитке */
  const displayMovement = computed(() =>
    getDisplayMovement(displayedMovement.value),
  );

  const movementList = computed(() => getMovementList(displayedMovement.value));

  /**
   * Скорость существа и сокращение единицы — оно одно у плитки и у
   * подсказки. Единица мира: запись в футах, мир может мерить метрами.
   */
  const { unitLabel: movementUnitLabel, toWorldSpeed } = useWorldSpeed(
    () => creatureMovement.value.units,
  );

  const isMovementOpen = ref(false);

  function openMovement() {
    isMovementOpen.value = true;
  }

  /**
   * Применяет обновлённые данные передвижения
   */
  /**
   * Применяет передвижение из окна: скорости и свои бонусы к ним правятся там
   * вместе.
   *
   * @param payload - настройка из окна
   * @param payload.movement - скорости существа
   * @param payload.bonuses - свои бонусы по видам передвижения
   */
  function onMovementApply(payload: {
    movement: ActorMovement;
    bonuses: Partial<Record<MovementType, DnDCustomBonus[]>>;
  }) {
    emit('update:system', {
      movement: payload.movement,
      movementBonuses: payload.bonuses,
    });
  }

  // --- Хиты ---
  const isHitPointsOpen = ref(false);

  /** Открывает окно здоровья: оно правит числа и в просмотре листа */
  function openHitPoints(): void {
    isHitPointsOpen.value = true;
  }

  /** Класс значения временных ХП: золото при наличии, приглушённый при нуле */
  const tempHitPointsClass = computed(() =>
    (props.system.hitPoints?.temp ?? 0) > 0 ? 'text-primary/80' : 'text-dimmed',
  );

  function onHitPointsApply(
    data: Partial<import('@vtt/shared/system/dnd.js').CreatureHitPoints>,
  ) {
    emit('update:system', {
      hitPoints: {
        ...props.system.hitPoints,
        ...data,
      },
    });
  }

  /** Сервер бросает хиты: кнопка занята, второй бросок не начинается */
  const isRollingHitPoints = ref(false);

  /**
   * Бросает формулу здоровья на сервере и выставляет результат в максимум И в
   * текущее значение ХП. Минимум 1 (формула вроде «1к4 - 1» может дать 0).
   * Бросок видят только мастера: хиты существа игрокам знать не положено.
   */
  async function rollHitPointsFromFormula(): Promise<void> {
    const formula = props.system.hitPoints?.formula;

    if (!formula || isRollingHitPoints.value) {
      return;
    }

    isRollingHitPoints.value = true;

    try {
      const roll = await rollEngineFormula(
        formula,
        CREATURE_COMBAT_LABELS.generateHitPoints,
      );

      const rolled = Math.max(1, roll.total);

      useChatStore().sendMessage(
        `${CREATURE_COMBAT_LABELS.hitPointsRolled}${formula}${ROLL_TOTAL_SEPARATOR}${rolled}`,
        'text',
        undefined,
        undefined,
        { gmOnly: true, ...pickServerRollIds([roll]) },
      );

      // Из правки могли выйти, пока сервер бросал: лист уже не меняется
      if (!props.isEditMode) {
        return;
      }

      emit('update:system', {
        hitPoints: {
          ...props.system.hitPoints,
          max: rolled,
          current: rolled,
        },
      });
    } catch (error) {
      reportRollFailure(error, HIT_POINTS_ROLL_LOG_PREFIX);
    } finally {
      isRollingHitPoints.value = false;
    }
  }

  // --- КД ---
  const isArmorClassOpen = ref(false);

  /** Открывает окно класса доспеха — только в правке */
  function openArmorClass(): void {
    if (props.isEditMode) {
      isArmorClassOpen.value = true;
    }
  }

  /**
   * Применяет класс доспеха из окна: расчёт и свои бонусы правятся вместе.
   *
   * @param payload - настройка из окна
   * @param payload.armorClass - расчёт класса доспеха
   * @param payload.bonuses - свои бонусы к классу доспеха
   */
  function onArmorClassApply(payload: {
    armorClass: import('@vtt/shared/system/dnd.js').ActorArmorClass;
    bonuses: DnDCustomBonus[];
  }) {
    emit('update:system', {
      armorClass: payload.armorClass,
      armorClassBonuses: payload.bonuses,
    });
  }

  // --- Инициатива ---
  const initiative = computed(() => {
    const ability = props.system.initiativeAbility ?? 'dexterity';

    const abilityModifier = calculateAbilityModifier(
      props.system.abilities?.[ability] ?? DEFAULT_ABILITY_SCORE,
    );

    return (
      abilityModifier
      + (props.system.initiativeBonus ?? 0)
      + getCustomBonusesValue(
        bonusContext.value,
        props.system.initiativeBonuses ?? [],
      )
    );
  });

  const formattedInitiative = computed(() => {
    return initiative.value >= 0
      ? `+${initiative.value}`
      : `${initiative.value}`;
  });

  const isInitiativeOpen = ref(false);
  const isDiceRollOpen = ref(false);

  const diceRollConfig = ref({
    modifier: 0,
    title: '',
    rollLabel: '',
  });

  /** Открывает окно настройки инициативы */
  function openInitiativeSettings(): void {
    isInitiativeOpen.value = true;
  }

  /** Режим броска инициативы по флагам листа */
  const initiativeRollMode = computed(() =>
    resolveInitiativeRollMode(props.activeFlags ?? new Set<string>()),
  );

  function handleInitiativeClick() {
    if (props.isEditMode) {
      openInitiativeSettings();
    } else {
      diceRollConfig.value = {
        modifier: initiative.value,
        title: INITIATIVE_ROLL_LABELS.title,
        rollLabel: INITIATIVE_ROLL_LABELS.rollLabel,
      };

      isDiceRollOpen.value = true;
    }
  }

  /**
   * Применяет настройку инициативы из окна.
   *
   * @param data - настройка из окна
   * @param data.initiativeBonus - плоская прибавка к инициативе
   * @param data.initiativeAbility - характеристика расчёта
   * @param data.bonuses - свои бонусы к инициативе
   */
  function onInitiativeApply(data: {
    initiativeBonus: number;
    initiativeAbility: AbilityType;
    bonuses: DnDCustomBonus[];
  }) {
    // Итог статблока идёт вслед за настройкой сразу, не дожидаясь
    // нормализации: так он согласован с характеристикой и добавкой и в
    // данных, и в окне
    emit('update:system', {
      initiativeBonus: data.initiativeBonus,
      initiativeAbility: data.initiativeAbility,
      initiativeBonuses: data.bonuses,
      initiative: buildCreatureInitiativeSummary(
        props.system.abilities?.[data.initiativeAbility]
          ?? DEFAULT_ABILITY_SCORE,
        data.initiativeBonus,
      ),
    });
  }
</script>

<template>
  <div class="flex flex-col gap-3">
    <!-- Плитки стоят сеткой два на два, как в листе персонажа: четыре коротких
      числа читаются рядом, и ни одно из них не растягивается на всю колонку -->
    <div class="grid grid-cols-2 gap-3">
      <!-- КД -->
      <FieldsetLabel
        :label="armorClassLabel"
        :aria-label="SHEET_TILE_LABELS.armorClass"
        center
        class="group h-full bg-default/20 transition-colors"
        :class="editableTileClass"
        @click.left.exact.prevent="openArmorClass"
      >
        <!-- Шестерёнка ведёт в то же окно, что и клик по плитке: значок
          называет настройку, а не прячет её за догадкой -->
        <template
          v-if="isEditMode"
          #actions
        >
          <SheetSettingsGear
            :label="ARMOR_CLASS_SETTINGS_LABELS.open"
            @open="openArmorClass"
          />
        </template>

        <div class="flex h-full flex-col items-center justify-center p-2 pt-0">
          <div class="flex items-center justify-center gap-1">
            <UIcon
              :name="SHEET_TILE_ICONS.armorClass"
              class="size-5 shrink-0 text-primary"
            />

            <span
              class="text-center text-xl font-bold text-highlighted tabular-nums"
            >
              {{ effectiveArmorClass }}
            </span>
          </div>

          <div
            v-if="system.armorClass?.formula"
            class="mt-0.5 text-center text-xs leading-tight font-medium text-dimmed"
          >
            ({{ system.armorClass.formula }})
          </div>
        </div>
      </FieldsetLabel>

      <!-- Инициатива -->
      <FieldsetLabel
        :label="SHEET_TILE_LABELS.initiative"
        center
        class="h-full bg-default/20 transition-colors"
        :class="clickableBlockClass"
        @click.left.exact.prevent="handleInitiativeClick"
      >
        <template
          v-if="isEditMode"
          #actions
        >
          <SheetSettingsGear
            :label="INITIATIVE_SETTINGS_LABELS.open"
            @open="openInitiativeSettings"
          />
        </template>

        <div class="flex h-full items-center justify-center p-2 pt-0">
          <div
            class="text-xl font-bold tabular-nums"
            :class="initiative >= 0 ? 'text-highlighted' : 'text-danger'"
          >
            {{ formattedInitiative }}
          </div>
        </div>
      </FieldsetLabel>

      <!-- Мастерство -->
      <FieldsetLabel
        :label="SHEET_TILE_LABELS.proficiency"
        center
        class="h-full bg-default/20 transition-colors"
        :class="editableTileClass"
        @click.left.exact.prevent="openProficiencyBonus"
      >
        <template
          v-if="isEditMode"
          #actions
        >
          <SheetSettingsGear
            :label="PROFICIENCY_SETTINGS_LABELS.open"
            @open="openProficiencyBonus"
          />
        </template>

        <!-- Подсказка на содержимом, а не на всей плитке: вложенная в неё
          подсказка шестерёнки показалась бы вместе с этой -->
        <UTooltip
          :text="proficiencyTooltip"
          :delay-duration="300"
          :ui="{ content: 'h-auto' }"
        >
          <div class="flex h-full items-center justify-center p-2 pt-0">
            <div class="text-xl font-bold text-highlighted tabular-nums">
              {{ formattedProficiency }}
            </div>
          </div>
        </UTooltip>
      </FieldsetLabel>

      <!-- Скорость: в плитке главный вид передвижения, остальные — в подсказке.
        Так же она стоит и в листе персонажа -->
      <FieldsetLabel
        :label="displayMovement.label"
        center
        class="h-full bg-default/20 transition-colors"
        :class="editableTileClass"
        @click.left.exact.prevent="isEditMode && openMovement()"
      >
        <template
          v-if="isEditMode"
          #actions
        >
          <SheetSettingsGear
            :label="MOVEMENT_SETTINGS_LABELS.open"
            @open="openMovement"
          />
        </template>

        <UTooltip
          :delay-duration="300"
          :ui="{ content: 'h-auto' }"
        >
          <div class="flex h-full items-center justify-center p-2 pt-0">
            <div class="flex items-baseline gap-1">
              <span class="text-xl font-bold text-highlighted tabular-nums">
                {{ toWorldSpeed(displayMovement.value) }}
              </span>

              <span class="text-[10px] font-medium text-dimmed">
                {{ movementUnitLabel }}
              </span>
            </div>
          </div>

          <template #content>
            <div class="flex flex-col gap-1">
              <div
                v-for="item in movementList"
                :key="item.type"
                class="flex items-center gap-2"
              >
                <span class="tabular-nums opacity-70">
                  {{ toWorldSpeed(item.value) }} {{ movementUnitLabel }}
                </span>

                <span>
                  {{ item.label }}
                  <span
                    v-if="item.type === 'fly' && creatureMovement.hover"
                    class="text-xs italic opacity-70"
                  >
                    {{ CREATURE_COMBAT_LABELS.hoverBadge }}
                  </span>
                </span>
              </div>

              <span v-if="movementList.length === 0">
                {{ CREATURE_MOVEMENT_EMPTY }}
              </span>
            </div>
          </template>
        </UTooltip>
      </FieldsetLabel>
    </div>

    <!-- Здоровье -->
    <FieldsetLabel
      :label="SHEET_TILE_LABELS.hitPoints"
      class="group h-full bg-default/20 transition-colors"
      :class="clickableBlockClass"
      @click.left.exact.prevent="openHitPoints"
    >
      <template
        v-if="isEditMode"
        #actions
      >
        <SheetSettingsGear
          :label="CREATURE_COMBAT_LABELS.hitPointsOpen"
          @open="openHitPoints"
        />
      </template>

      <div class="flex h-full flex-col items-center justify-center p-2 pt-0">
        <!-- ХП: цифры + подписи -->
        <div class="flex w-full items-center">
          <span
            class="flex-1 text-center text-xl font-bold text-highlighted tabular-nums"
          >
            {{ system.hitPoints?.current ?? system.hitPoints?.average ?? 0 }}
          </span>

          <span class="w-3 text-center font-light text-dimmed">/</span>

          <span
            class="flex-1 text-center text-xl font-bold text-muted tabular-nums"
          >
            {{ system.hitPoints?.max ?? system.hitPoints?.average ?? 0 }}
          </span>

          <div class="mx-2 h-6 w-px bg-elevated" />

          <span
            class="flex-1 text-center text-xl font-bold tabular-nums"
            :class="tempHitPointsClass"
          >
            {{ system.hitPoints?.temp ?? 0 }}
          </span>
        </div>

        <div class="mt-0.5 flex w-full items-center">
          <span
            class="flex-1 text-center text-xs font-medium tracking-wider text-dimmed uppercase"
          >
            {{ HIT_POINTS_LABELS.current }}
          </span>

          <span class="w-3" />

          <span
            class="flex-1 text-center text-xs font-medium tracking-wider text-dimmed uppercase"
          >
            {{ HIT_POINTS_LABELS.total }}
          </span>

          <div class="mx-2 w-px" />

          <span
            class="flex-1 text-center text-xs font-medium tracking-wider text-dimmed uppercase"
          >
            {{ HIT_POINTS_LABELS.temporary }}
          </span>
        </div>

        <div class="my-2 w-full border-t border-muted/50" />

        <div class="relative flex w-full items-center justify-center gap-1">
          <UTooltip
            v-if="isEditMode && system.hitPoints?.formula"
            :text="CREATURE_COMBAT_LABELS.generateHitPoints"
          >
            <UButton
              icon="tabler:dice-5"
              variant="ghost"
              color="primary"
              size="xs"
              class="absolute top-1/2 left-0 -translate-y-1/2"
              :loading="isRollingHitPoints"
              @click.left.exact.stop.prevent="rollHitPointsFromFormula"
            />
          </UTooltip>

          <span class="text-xs font-bold tracking-wider text-dimmed uppercase">
            {{ CREATURE_COMBAT_LABELS.formulaPrefix }}
          </span>

          <span class="text-xs font-medium text-toned">
            {{ system.hitPoints?.formula || '—' }}
          </span>
        </div>

        <div
          v-if="system.hitPoints?.text"
          class="mt-1 text-center text-xs font-medium text-dimmed"
        >
          {{ system.hitPoints.text }}
        </div>
      </div>
    </FieldsetLabel>
  </div>

  <!-- Модалка передвижения — та же, что и в листе персонажа -->
  <MovementModal
    v-model:open="isMovementOpen"
    :movement="creatureMovement"
    :bonuses="system.movementBonuses"
    :context="bonusContext"
    :active-effects="activeEffects"
    :resolved-movement="displayedMovement"
    @apply="onMovementApply"
  />

  <!-- Модалка очков здоровья -->
  <CreatureHitPointsModal
    v-if="hitDiceBonusContext"
    v-model:open="isHitPointsOpen"
    :hit-points="system.hitPoints"
    :size="system.size"
    :context="hitDiceBonusContext"
    @apply="onHitPointsApply"
  />

  <!-- Модалка класса защиты -->
  <ArmorClassModal
    v-model:open="isArmorClassOpen"
    :armor-class="system.armorClass"
    :bonuses="system.armorClassBonuses"
    :context="bonusContext"
    :dex-modifier="dexModifier"
    :resolved-armor-class="armorClass"
    :active-effects="activeEffects"
    is-creature-mode
    @apply="onArmorClassApply"
  />

  <!-- Модалка настройки бонуса мастерства -->
  <ProficiencyBonusModal
    v-model:open="isProficiencyBonusOpen"
    :settings="proficiencySettings"
    :ability-mods="abilityMods"
    :rule-value="system.proficiencyBonus"
    :rule-title="proficiencyRuleTitle"
    :sheet-value="proficiencyValue"
    @apply="onProficiencySettingsApply"
  />

  <!-- Модалка инициативы -->
  <InitiativeModal
    v-model:open="isInitiativeOpen"
    :initiative-bonus="system.initiativeBonus ?? 0"
    :initiative-ability="system.initiativeAbility ?? 'dexterity'"
    :ability-scores="system.abilities"
    :bonuses="system.initiativeBonuses"
    :context="bonusContext"
    @apply="onInitiativeApply"
  />

  <!-- Бросок дайсов -->
  <DiceRollModal
    v-model:open="isDiceRollOpen"
    :modifier="diceRollConfig.modifier"
    :title="diceRollConfig.title"
    :roll-label="diceRollConfig.rollLabel"
    :roll-button-text="INITIATIVE_ROLL_LABELS.button"
    :initial-roll-mode="initiativeRollMode"
  />
</template>
