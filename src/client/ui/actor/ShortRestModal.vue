<script setup lang="ts">
  import type {
    ActorClassEntry,
    HitDiceGroup,
    HitDiceSpendRules,
    ManualHitDieGroup,
    ShortRestHitDiceResult,
  } from '@vtt/shared/system/dnd.js';

  import { computed, reactive, watch } from 'vue';

  import UDraggableModal from '@/shared_ui/components/UDraggableModal.vue';
  import { Z_INDEX } from '@/shared_ui/consts';
  import { useChatStore } from '@/stores/chatStore';
  import {
    formatHitDiceRollTerm,
    getHitDiceGroups,
    listHitDiceCharges,
    lowHitDiceBonus,
    NO_HIT_DICE_SPEND_RULES,
    spendHitDice,
  } from '@vtt/shared/system/dnd.js';

  import {
    readRollVisibility,
    withRollVisibility,
  } from '../../composables/rollVisibility';
  import { rollOnServer, runRollAction } from '../../composables/serverRolls';
  import { useRollLock } from '../../composables/useRollLock';
  import {
    DICE_ROLL_LABELS,
    HIT_DIE_LETTER,
    HIT_POINTS_LABELS,
    MODAL_BUTTON_LABELS,
    REST_LABELS,
    SHORT_REST_LABELS,
  } from './constants';

  interface Props {
    open: boolean;
    /** Классы актора (источник костей хитов и счётчика потраченных) */
    classes?: ActorClassEntry[];
    /** Ручные кости хитов (для актёров без классов / NPC) */
    manualHitDice?: ManualHitDieGroup[];
    currentHitPoints: number;
    /**
     * Потолок лечения костями — С прибавкой эффектов (`hitPoints.max`), то же
     * число, что в плитке хитов листа. Запас листа сюда не годится: с ним отдых
     * не долечивал бы до показанного максимума.
     */
    maxHitPoints: number;
    /** Модификатор Телосложения (прибавляется к каждой потраченной кости) */
    conMod: number;
    /**
     * Как черты владельца меняют трату костей хитов: максимум вместо броска,
     * «1 и 2 как 3», бесплатная первая кость. Те же правила читает цена
     * ресурсом (`engine/effectPay.ts`)
     */
    hitDiceRules?: HitDiceSpendRules;
  }

  const props = withDefaults(defineProps<Props>(), {
    classes: () => [],
    manualHitDice: () => [],
    hitDiceRules: () => NO_HIT_DICE_SPEND_RULES,
  });

  const emit = defineEmits<{
    'update:open': [value: boolean];
    'apply': [result: ShortRestHitDiceResult];
  }>();

  const chatStore = useChatStore();

  const isOpen = computed({
    get: () => props.open,
    set: (value) => emit('update:open', value),
  });

  const { isRolling, runLocked } = useRollLock();

  /** Сколько костей каждого размера игрок собирается потратить в этот отдых */
  const pending = reactive<Record<number, number>>({});

  /** Сводные группы костей хитов (классы + ручные) по размеру */
  const hitDiceGroups = computed(() =>
    getHitDiceGroups(props.classes, props.manualHitDice),
  );

  /** Запись кости хитов группы: «к8» */
  function formatHitDie(die: number): string {
    return `${HIT_DIE_LETTER}${die}`;
  }

  /** Есть ли вообще кости хитов */
  const hasHitDice = computed(() =>
    hitDiceGroups.value.some((group) => group.total > 0),
  );

  /** Форматированный модификатор Телосложения (напр. «+2», «−1») */
  const conModLabel = computed(() =>
    props.conMod >= 0 ? `+${props.conMod}` : `−${Math.abs(props.conMod)}`,
  );

  /** Выбранные к трате кости по граням */
  const pendingPicks = computed(() =>
    hitDiceGroups.value.map((group) => ({
      die: group.die,
      count: pending[group.die] ?? 0,
    })),
  );

  /** Суммарно выбрано костей к трате */
  const totalPending = computed(() =>
    hitDiceGroups.value.reduce(
      (sum, group) => sum + (pending[group.die] ?? 0),
      0,
    ),
  );

  /** Текст кнопки завершения отдыха (зависит от выбора костей) */
  const finishButtonLabel = computed(() =>
    totalPending.value > 0
      ? SHORT_REST_LABELS.rollAndFinish
      : SHORT_REST_LABELS.finish,
  );

  /**
   * Формула броска выбранных костей (напр. «2к10 + 1к8 + 4»). Под правилом
   * «максимум вместо броска» кости не бросаются — в формулу идёт их максимум.
   */
  const rollFormula = computed(() => {
    const diceParts = pendingPicks.value
      .filter((pick) => pick.count > 0)
      .map((pick) => formatHitDiceRollTerm(pick, props.hitDiceRules.maximize));

    if (diceParts.length === 0) {
      return '';
    }

    const conTotal = totalPending.value * props.conMod;

    let formula = diceParts.join(' + ');

    if (conTotal > 0) {
      formula += ` + ${conTotal}`;
    } else if (conTotal < 0) {
      formula += ` - ${Math.abs(conTotal)}`;
    }

    return formula;
  });

  // При открытии — обнуляем выбор
  watch(
    () => props.open,
    (opened) => {
      if (opened) {
        for (const key of Object.keys(pending)) {
          delete pending[Number(key)];
        }

        for (const group of hitDiceGroups.value) {
          pending[group.die] = 0;
        }
      }
    },
  );

  /**
   * Можно ли убрать кость из траты: уже брошенные не убирают.
   *
   * @param group - кости одного размера
   * @returns `true`, если есть что убрать
   */
  function canRemoveDie(group: HitDiceGroup): boolean {
    return !isRolling.value && (pending[group.die] ?? 0) > 0;
  }

  /**
   * Можно ли добавить кость к трате: не больше доступных и не после броска.
   *
   * @param group - кости одного размера
   * @returns `true`, если есть что добавить
   */
  function canAddDie(group: HitDiceGroup): boolean {
    return !isRolling.value && (pending[group.die] ?? 0) < group.available;
  }

  /** Изменяет количество костей к трате, не выходя за доступные */
  function adjustPending(die: number, delta: number) {
    // Кости уже брошены по прежнему выбору — потратиться должны они
    if (isRolling.value) {
      return;
    }

    const group = hitDiceGroups.value.find((item) => item.die === die);

    if (!group) {
      return;
    }

    const next = (pending[die] ?? 0) + delta;

    pending[die] = Math.max(0, Math.min(group.available, next));
  }

  /**
   * Бросает выбранные кости хитов, лечит актора, пишет результат в чат и
   * завершает короткий отдых (восстановление ресурсов делается выше по дереву).
   */
  async function finishRest(): Promise<void> {
    // Тратятся ровно брошенные кости, какой бы выбор ни стоял в окне потом
    const picks = pendingPicks.value;
    const { freeDie, lowAsThree } = props.hitDiceRules;
    const visibility = readRollVisibility(chatStore);

    // Кости — до чтения хитов: пока сервер бросает, они могли измениться
    const rollData = rollFormula.value
      ? await rollOnServer(rollFormula.value, REST_LABELS.short)
      : null;

    let updatedClasses: ActorClassEntry[] = props.classes;
    let updatedManualHitDice: ManualHitDieGroup[] = props.manualHitDice;
    let newCurrent = props.currentHitPoints;

    if (rollData) {
      // «1 и 2 считаются как 3»: роллер приложения этого правила не знает —
      // сумма поправляется по выпавшим значениям
      const lowBonus = lowAsThree
        ? lowHitDiceBonus(rollData.dice.flatMap((group) => group.values))
        : 0;

      const healed = Math.max(0, rollData.total + lowBonus);

      newCurrent = Math.min(
        props.maxHitPoints,
        props.currentHitPoints + healed,
      );

      rollData.label = `${SHORT_REST_LABELS.rollTitlePrefix}${
        newCurrent - props.currentHitPoints
      }${SHORT_REST_LABELS.rollTitleSuffix}`;

      withRollVisibility(chatStore, visibility, () =>
        chatStore.sendMessage(rollData.formula, 'roll', rollData),
      );

      // «Первая кость после отдыха не тратится»: одна из костей этого отдыха
      // даёт лечение, но не списывается
      const charges = listHitDiceCharges(picks, freeDie);

      // Иммутабельно списываем кости каждого размера по очереди
      for (const charge of charges) {
        const spent = spendHitDice(
          charge.die,
          charge.count,
          updatedClasses,
          updatedManualHitDice,
        );

        updatedClasses = spent.classes;
        updatedManualHitDice = spent.manualHitDice;
      }
    }

    emit('apply', {
      hitPointsCurrent: newCurrent,
      classes: updatedClasses,
      manualHitDice: updatedManualHitDice,
    });

    isOpen.value = false;
  }

  /**
   * Щелчок по кнопке отдыха. Сервер отказал в кубиках — окно остаётся
   * открытым, кости не потрачены.
   */
  function handleFinish(): void {
    runRollAction(runLocked(finishRest));
  }
</script>

<template>
  <UDraggableModal
    v-model:open="isOpen"
    :draggable="false"
    :resizable="false"
    :blocking="true"
    :min-width="380"
    :min-height="240"
    :title="REST_LABELS.short"
    :z-index="Z_INDEX.MODAL_ELEVATED"
  >
    <template #body>
      <div class="space-y-4">
        <!-- Текущие хиты -->
        <div
          class="flex items-center justify-between rounded-lg bg-elevated/50 p-3"
        >
          <span class="text-xs tracking-wider text-muted uppercase">
            {{ SHORT_REST_LABELS.hitPoints }}
          </span>

          <span class="font-bold text-highlighted">
            {{ currentHitPoints }}
            <span class="text-dimmed"> / {{ maxHitPoints }}</span>
          </span>
        </div>

        <!-- Кости хитов -->
        <div class="flex flex-col gap-2">
          <div class="flex items-center justify-between">
            <span
              class="text-[10px] font-bold tracking-wider text-muted uppercase"
            >
              {{ SHORT_REST_LABELS.spendHitDice }}
            </span>

            <span class="text-xs text-dimmed">
              {{ SHORT_REST_LABELS.constitutionModPrefix }}
              <span class="font-bold text-highlighted">
                {{ conModLabel }}
              </span>
            </span>
          </div>

          <div
            v-if="!hasHitDice"
            class="text-sm text-dimmed"
          >
            {{ HIT_POINTS_LABELS.hitDiceEmpty }}
          </div>

          <div
            v-for="group in hitDiceGroups"
            :key="group.die"
            class="flex items-center justify-between rounded bg-elevated/40 p-2"
          >
            <div class="flex items-center gap-2">
              <UIcon
                name="tabler:dice-5"
                class="h-4 w-4 text-healing"
              />

              <span class="font-bold text-highlighted">{{
                formatHitDie(group.die)
              }}</span>

              <span class="text-xs text-dimmed">
                {{ SHORT_REST_LABELS.availablePrefix }} {{ group.available }} /
                {{ group.total }}
              </span>
            </div>

            <div class="flex items-center gap-2">
              <UButton
                size="xs"
                color="neutral"
                variant="soft"
                icon="tabler:minus"
                :disabled="!canRemoveDie(group)"
                @click.left.exact.prevent="adjustPending(group.die, -1)"
              />

              <span class="w-6 text-center font-bold text-highlighted">
                {{ pending[group.die] ?? 0 }}
              </span>

              <UButton
                size="xs"
                color="neutral"
                variant="soft"
                icon="tabler:plus"
                :disabled="!canAddDie(group)"
                @click.left.exact.prevent="adjustPending(group.die, 1)"
              />
            </div>
          </div>
        </div>

        <!-- Формула -->
        <div
          v-if="totalPending > 0"
          class="rounded-lg bg-elevated/50 p-3 text-center"
        >
          <span class="text-xs tracking-wider text-muted uppercase">
            {{ DICE_ROLL_LABELS.formula }}
          </span>

          <div class="mt-1 font-mono text-lg font-bold text-highlighted">
            {{ rollFormula }}
          </div>
        </div>

        <div class="border-t border-muted" />

        <!-- Кнопки -->
        <div class="flex justify-end gap-2 pt-1">
          <UButton
            variant="ghost"
            color="neutral"
            size="md"
            @click.left.exact.prevent="isOpen = false"
          >
            {{ MODAL_BUTTON_LABELS.cancel }}
          </UButton>

          <UButton
            color="primary"
            size="md"
            :loading="isRolling"
            @click.left.exact.prevent="handleFinish"
          >
            <UIcon
              name="tabler:campfire"
              class="mr-1 h-4 w-4"
            />
            {{ finishButtonLabel }}
          </UButton>
        </div>
      </div>
    </template>
  </UDraggableModal>
</template>
