<script setup lang="ts">
  /**
   * Строка безоружного удара во вкладке снаряжения листа персонажа.
   *
   * Лёгкая, не `ActorEquipmentRow`: удара нет в инвентаре, и надевать,
   * считать или удалять в нём нечего. Плитки атаки и урона — те же, что у
   * оружия (`SheetRowStats`); собирает их вкладка, строка только рисует.
   */
  import type { SheetRowStat } from './sheetRowTypes';

  import { computed } from 'vue';

  import { UNARMED_STRIKE_NAME } from '@vtt/shared/system/dnd.js';

  import { resolveUnarmedStrikeIcon } from '../../composables/unarmedStrikeAction';
  import {
    SHEET_ROW_ARIA_LABELS,
    SHEET_ROW_DAMAGE_STAT_KEY,
    UNARMED_STRIKE_LABELS,
  } from './constants';
  import SheetRowStats from './SheetRowStats.vue';

  /** Раскладка названия и подписи под ним */
  const TITLE_STATIC_CLASS = 'flex min-w-0 grow flex-col gap-1 text-left';

  /** То же, но нажимаемое всей строкой */
  const TITLE_BUTTON_CLASS = `${TITLE_STATIC_CLASS} cursor-pointer after:absolute after:inset-0 after:cursor-pointer`;

  interface Props {
    /** Плитки атаки и урона удара */
    stats: SheetRowStat[];
    /** Нажатие на строку открывает настройку: лист только для чтения — нет */
    canConfigure?: boolean;
  }

  const props = withDefaults(defineProps<Props>(), { canConfigure: true });

  const emit = defineEmits<{
    /** Бросок атаки с плитки «Атака»: попадание, затем урон */
    'roll': [];
    /** Бросок только урона с плитки «Урон» */
    'roll-damage': [];
    /** Открыть окно настройки удара */
    'configure': [];
  }>();

  /** Значок кулака — тот же, что у кнопки полки действий */
  const icon = resolveUnarmedStrikeIcon();

  /** Подпись плиток для скринридера */
  const rollAriaLabel = `${SHEET_ROW_ARIA_LABELS.roll}: ${UNARMED_STRIKE_NAME}`;

  /**
   * Название — кнопка настройки. Подложка `after:inset-0` делает нажимаемой
   * всю строку, как у строки предмета; у листа только для чтения её нет, и
   * строка не притворяется нажимаемой
   */
  const titleClass = computed(() =>
    props.canConfigure ? TITLE_BUTTON_CLASS : TITLE_STATIC_CLASS,
  );

  /**
   * Бросок с плитки — так же, как у строки оружия: «Атака» ведёт обычным
   * путём удара, «Урон» катит только урон.
   *
   * @param stat - нажатая плитка
   */
  function handleRoll(stat: SheetRowStat): void {
    if (stat.key === SHEET_ROW_DAMAGE_STAT_KEY) {
      emit('roll-damage');

      return;
    }

    emit('roll');
  }

  function handleConfigure(): void {
    emit('configure');
  }
</script>

<template>
  <!-- Рамка и ступень перестроения — те же, что у строки предмета: удар
    стоит над оружием и должен читаться одним с ним списком -->
  <div
    class="@container relative flex flex-col rounded-lg border border-default/50 bg-elevated/20 transition-colors hover:border-primary/60"
  >
    <div class="flex flex-wrap items-center gap-x-3 gap-y-2 p-3">
      <div class="flex w-full min-w-0 items-center gap-3 @xl:w-auto @xl:flex-1">
        <div
          class="flex size-10 shrink-0 items-center justify-center rounded-lg border border-primary/60 bg-primary/15 text-primary"
        >
          <UIcon
            :name="icon"
            class="size-5"
          />
        </div>

        <button
          type="button"
          :class="titleClass"
          :disabled="!canConfigure"
          :aria-label="UNARMED_STRIKE_LABELS.settings"
          @click.left.exact.prevent="handleConfigure"
        >
          <span
            class="text-sm font-medium wrap-break-word text-highlighted @xl:truncate"
          >
            {{ UNARMED_STRIKE_NAME }}
          </span>

          <span class="text-xs wrap-break-word text-dimmed @xl:truncate">
            {{ UNARMED_STRIKE_LABELS.subtitle }}
          </span>
        </button>
      </div>

      <!-- Без подсказок: разбор атаки и урона показывает окно настройки,
        которое открывает нажатие на строку -->
      <SheetRowStats
        :stats="stats"
        :roll-aria-label="rollAriaLabel"
        hide-tooltips
        @roll="handleRoll"
      />
    </div>
  </div>
</template>
