<script setup lang="ts">
  // Корневой вход `@nuxt/ui` — это Nuxt-модуль, типы компонентов он не отдаёт
  import type { DropdownMenuItem } from '@nuxt/ui/components/DropdownMenu.vue';

  import type { CreatureAction } from '@vtt/shared/system/dnd.js';

  import type { SheetRowStat } from '../actor/sheetRowTypes';

  import { computed } from 'vue';

  import { resolveActionLimit } from '@vtt/shared/system/dnd.js';

  import {
    SHEET_ROW_ARIA_LABELS,
    SHEET_ROW_DAMAGE_STAT_KEY,
  } from '../actor/constants';
  import SheetRowStats from '../actor/SheetRowStats.vue';
  import {
    CREATURE_ACTION_MENU_LABELS,
    CREATURE_ROW_ARIA_LABELS,
    describeActionLimitBadge,
  } from './constants';

  interface Props {
    /** Действие или особенность существа */
    action: CreatureAction;
    /** Значок записи: он же кнопка броска у боевых записей */
    icon: string;
    /** Подпись под названием: вид дальности и досягаемость */
    subtitle?: string;
    /** Плитки параметров: атака или спасбросок и урон */
    stats?: SheetRowStat[];
    /** Пункты меню строки — общие для правой кнопки мыши и «⋮» */
    menuItems?: DropdownMenuItem[][];
    /** Запись бросается: значок слева становится кнопкой */
    canUse?: boolean;
    /** Строку можно перетащить на хотбар */
    canDrag?: boolean;
    /**
     * Почему запись сейчас не совершить («Реакция недоступна: Электрошок»):
     * подсказка значка называет причину, а бросок отвечает плашкой
     */
    blockedReason?: string | null;
    /** Запись потрачена (перезарядка, «раз в N ходов»): значок горит предупреждением */
    isSpent?: boolean;
  }

  const props = withDefaults(defineProps<Props>(), {
    subtitle: '',
    stats: () => [],
    menuItems: () => [],
    canUse: false,
    canDrag: false,
    blockedReason: null,
    isSpent: false,
  });

  /** Подсказка значка: причина запрета главнее «Совершить» */
  const useTooltip = computed(() => {
    if (!props.canUse) {
      return undefined;
    }

    return props.blockedReason ?? CREATURE_ACTION_MENU_LABELS.use;
  });

  const emit = defineEmits<{
    /** Открыть запись: просмотр или правка — решает список */
    'open': [];
    /** Бросок записи (значок слева, плитки атаки и спасброска) */
    'use': [];
    /** Бросок только урона записи (плитка урона) */
    'roll-damage': [];
    /** Начало перетаскивания строки на хотбар */
    'dragstart': [event: DragEvent];
  }>();

  /** Сколько активных эффектов накладывает запись; 0 — бейджа нет */
  const effectsCount = computed(() => props.action.activeEffects?.length ?? 0);

  /** Значок перезарядки или «раз в N ходов»; нет ограничения — значка нет */
  const limitBadge = computed(() =>
    describeActionLimitBadge(resolveActionLimit(props.action)),
  );

  /** Потраченная запись выделяет свой значок ограничения */
  const limitBadgeColor = computed(() =>
    props.isSpent ? 'warning' : 'neutral',
  );

  /**
   * Значок слева повторяет кнопку надевания в снаряжении: горит у записи,
   * которую бросают, и остаётся приглушённой меткой у пассивной особенности.
   */
  const iconClass = computed(() =>
    props.canUse
      ? 'cursor-pointer border-primary/60 bg-primary/15 text-primary hover:border-primary'
      : 'border-default/50 bg-default/40 text-muted',
  );

  function handleOpen(): void {
    emit('open');
  }

  function handleUse(): void {
    if (!props.canUse) {
      return;
    }

    emit('use');
  }

  /**
   * Бросок с плитки: «Урон» катит только урон, остальные плитки совершают
   * запись обычным путём.
   *
   * @param stat - нажатая плитка
   */
  function handleStatRoll(stat: SheetRowStat): void {
    if (!props.canUse) {
      return;
    }

    if (stat.key === SHEET_ROW_DAMAGE_STAT_KEY) {
      emit('roll-damage');

      return;
    }

    emit('use');
  }

  function handleDragStart(event: DragEvent): void {
    emit('dragstart', event);
  }
</script>

<template>
  <UContextMenu :items="menuItems">
    <!-- Строка действия — тот же кирпич, что и строка снаряжения на листе
      персонажа: своя рамка, свой @container и та же раскладка на узком листе -->
    <div
      class="@container flex flex-col rounded-lg border border-default/50 bg-elevated/20 transition-colors hover:border-primary/60"
      :draggable="canDrag"
      @dragstart="handleDragStart"
    >
      <div class="relative flex flex-wrap items-center gap-x-3 gap-y-2 p-3">
        <div
          class="flex w-full min-w-0 items-center gap-3 @xl:w-auto @xl:flex-1"
        >
          <UTooltip :text="useTooltip">
            <!-- Пассивной особенности значок не кнопка, а метка: бросать у неё
              нечего -->
            <component
              :is="canUse ? 'button' : 'span'"
              :type="canUse ? 'button' : undefined"
              class="relative z-10 flex size-10 shrink-0 items-center justify-center rounded-lg border transition-colors"
              :class="iconClass"
              :aria-label="
                canUse
                  ? `${CREATURE_ROW_ARIA_LABELS.use}: ${action.name}`
                  : undefined
              "
              @click.left.exact.prevent.stop="handleUse"
            >
              <UIcon
                :name="icon"
                class="size-5"
              />
            </component>
          </UTooltip>

          <!-- Подложка `after:inset-0` делает нажимаемой всю строку, а не одно
            название: попасть в неё мышью проще -->
          <button
            type="button"
            class="flex min-w-0 grow cursor-pointer flex-col gap-1 text-left after:absolute after:inset-0 after:cursor-pointer"
            :aria-label="`${CREATURE_ROW_ARIA_LABELS.openAction}: ${action.name}`"
            @click.left.exact.prevent="handleOpen"
          >
            <span
              class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 @xl:flex-nowrap"
            >
              <span
                class="text-sm font-medium wrap-break-word text-highlighted @xl:truncate"
              >
                {{ action.name }}
              </span>

              <UTooltip
                v-if="effectsCount > 0"
                :text="CREATURE_ACTION_MENU_LABELS.effects"
              >
                <UBadge
                  color="warning"
                  variant="subtle"
                  size="sm"
                  class="relative z-10 shrink-0"
                >
                  <UIcon
                    name="tabler:sparkles"
                    class="mr-0.5 size-3"
                  />
                  {{ effectsCount }}
                </UBadge>
              </UTooltip>

              <UTooltip
                v-if="limitBadge"
                :text="limitBadge.hint"
              >
                <UBadge
                  :color="limitBadgeColor"
                  variant="subtle"
                  size="sm"
                  class="relative z-10 shrink-0"
                >
                  <UIcon
                    name="tabler:refresh"
                    class="mr-0.5 size-3"
                  />
                  {{ limitBadge.label }}
                </UBadge>
              </UTooltip>
            </span>

            <span
              v-if="subtitle"
              class="text-xs wrap-break-word text-dimmed @xl:truncate"
            >
              {{ subtitle }}
            </span>
          </button>
        </div>

        <!-- Плитки параметров — общий кирпич со строкой снаряжения: атака и
          урон катятся по нажатию -->
        <SheetRowStats
          :stats="stats"
          :roll-aria-label="`${SHEET_ROW_ARIA_LABELS.roll}: ${action.name}`"
          @roll="handleStatRoll"
        />

        <!-- Меню прижимается вправо и стоит над подложкой названия -->
        <div class="relative z-10 ml-auto flex shrink-0 items-center gap-1">
          <UDropdownMenu
            :items="menuItems"
            :content="{ align: 'end' }"
          >
            <UButton
              icon="tabler:dots-vertical"
              color="neutral"
              variant="ghost"
              size="xs"
              square
              :aria-label="`${CREATURE_ROW_ARIA_LABELS.actionMenu}: ${action.name}`"
            />
          </UDropdownMenu>
        </div>
      </div>
    </div>
  </UContextMenu>
</template>
