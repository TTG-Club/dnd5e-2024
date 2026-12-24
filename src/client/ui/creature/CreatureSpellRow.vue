<script setup lang="ts">
  // Корневой вход `@nuxt/ui` — это Nuxt-модуль, типы компонентов он не отдаёт
  import type { DropdownMenuItem } from '@nuxt/ui/components/DropdownMenu.vue';

  import type {
    CreatureSpellIgnoredComponents,
    Spell,
  } from '@vtt/shared/system/dnd.js';

  import type { SheetRowStat } from '../actor/sheetRowTypes';

  import { computed } from 'vue';

  import { ItemImage } from '@/shared_ui/components';
  import { SPELL_USES_RECOVERY_LABELS } from '@vtt/shared/system/dnd.js';

  import {
    SHEET_ROW_ARIA_LABELS,
    SPELL_BADGE_HINTS,
    SPELL_BADGE_LABELS,
    SPELL_MENU_LABELS,
    SPELL_STAT_HINTS,
  } from '../actor/constants';
  import SheetRowCastButton from '../actor/SheetRowCastButton.vue';
  import SheetRowStats from '../actor/SheetRowStats.vue';
  import SpellComponentBadges from '../actor/SpellComponentBadges.vue';
  import SpellRowSubtitle from '../actor/SpellRowSubtitle.vue';
  import { CREATURE_ROW_ARIA_LABELS, CREATURE_ROW_ICONS } from './constants';

  interface Props {
    /** Заклинание существа */
    spell: Spell;
    /**
     * Начало подписи под названием — школа магии. Тип урона и время
     * накладывания строка дописывает сама
     */
    subtitle?: string;
    /** Плитки параметров: урон и заряды */
    stats?: SheetRowStat[];
    /** Пункты меню строки — общие для правой кнопки мыши и «⋮» */
    menuItems?: DropdownMenuItem[][];
    /** Заклинание применяется: значок слева и кнопка справа нажимаются */
    canCast?: boolean;
    /**
     * Общий счётчик группы пуст («3/день на весь список»). Строка гаснет, как
     * при пустых зарядах самого заклинания, но щелчок доходит до каста — тот
     * отказывает с причиной, а не молчит
     */
    groupExhausted?: boolean;
    /** Компоненты, которые блок существа не требует: их значков в строке нет */
    ignoredComponents?: CreatureSpellIgnoredComponents;
  }

  const props = withDefaults(defineProps<Props>(), {
    subtitle: '',
    stats: () => [],
    menuItems: () => [],
    canCast: false,
    groupExhausted: false,
    ignoredComponents: undefined,
  });

  const emit = defineEmits<{
    /** Открыть карточку заклинания */
    'open': [];
    /** Применить заклинание */
    'cast': [];
    /** Бросить только урон заклинания (плитка урона) */
    'roll-damage': [];
    /** Начало перетаскивания строки на хотбар */
    'dragstart': [event: DragEvent];
  }>();

  /** Заряды кончились (свои или общие у группы) — заклинание ждёт отдыха */
  const isExhausted = computed(() => {
    const uses = props.spell.uses;

    return (
      props.groupExhausted
      || (!!uses && uses.recovery !== 'atWill' && uses.current <= 0)
    );
  });

  /** Подсказка значка: способ отката либо пустые заряды */
  const iconTooltip = computed(() => {
    const uses = props.spell.uses;

    if (isExhausted.value) {
      return SPELL_STAT_HINTS.usesEmpty;
    }

    if (!uses || uses.recovery === 'atWill') {
      return SPELL_USES_RECOVERY_LABELS.atWill;
    }

    return SPELL_USES_RECOVERY_LABELS[uses.recovery];
  });

  /**
   * Значок слева повторяет кнопку надевания в снаряжении: горит, пока
   * заклинание готово к бою, и гаснет, когда заряды кончились.
   */
  const iconClass = computed(() => {
    if (isExhausted.value || !props.canCast) {
      return 'border-default/50 bg-default/40 text-muted';
    }

    return 'cursor-pointer border-primary/60 bg-primary/15 text-primary hover:border-primary';
  });

  /** Значок применяется как кнопка только у готового к бою заклинания */
  const isIconButton = computed(() => props.canCast && !isExhausted.value);

  function handleOpen(): void {
    emit('open');
  }

  function handleCast(): void {
    if (!props.canCast) {
      return;
    }

    emit('cast');
  }

  /** Из плиток заклинания нажимается одна — урон: заряды только показаны */
  function handleDamageRoll(): void {
    emit('roll-damage');
  }

  function handleDragStart(event: DragEvent): void {
    emit('dragstart', event);
  }
</script>

<template>
  <UContextMenu :items="menuItems">
    <!-- Строка заклинания существа — тот же кирпич, что и строка заклинания на
      листе персонажа: своя рамка, свой @container и та же раскладка -->
    <div
      class="@container flex flex-col rounded-lg border border-default/50 bg-elevated/20 transition-colors hover:border-primary/60"
      :draggable="true"
      @dragstart="handleDragStart"
    >
      <div class="relative flex flex-wrap items-center gap-x-3 gap-y-2 p-3">
        <div
          class="flex w-full min-w-0 items-center gap-3 @xl:w-auto @xl:flex-1"
        >
          <UTooltip :text="iconTooltip">
            <component
              :is="isIconButton ? 'button' : 'span'"
              :type="isIconButton ? 'button' : undefined"
              class="relative z-10 flex size-10 shrink-0 items-center justify-center rounded-lg border transition-colors"
              :class="iconClass"
              :aria-label="
                isIconButton
                  ? `${SPELL_MENU_LABELS.cast}: ${spell.name}`
                  : undefined
              "
              @click.left.exact.prevent.stop="handleCast"
            >
              <!-- Картинка меньше кнопки: по её рамке и фону видно, можно ли
                применить заклинание -->
              <ItemImage
                :image="spell.image"
                :icon="CREATURE_ROW_ICONS.spell"
                class="size-8"
              >
                <UIcon
                  :name="CREATURE_ROW_ICONS.spell"
                  class="size-5"
                />
              </ItemImage>
            </component>
          </UTooltip>

          <!-- Подложка `after:inset-0` делает нажимаемой всю строку, а не одно
            название: попасть в неё мышью проще -->
          <button
            type="button"
            class="flex min-w-0 grow cursor-pointer flex-col gap-1 text-left after:absolute after:inset-0 after:cursor-pointer"
            :aria-label="`${CREATURE_ROW_ARIA_LABELS.openSpell}: ${spell.name}`"
            @click.left.exact.prevent="handleOpen"
          >
            <span
              class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 @xl:flex-nowrap"
            >
              <span
                class="text-sm font-medium wrap-break-word text-highlighted @xl:truncate"
              >
                {{ spell.name }}
              </span>

              <UTooltip
                v-if="spell.concentration"
                :text="SPELL_BADGE_HINTS.concentration"
              >
                <UBadge
                  color="warning"
                  variant="subtle"
                  size="sm"
                  class="relative z-10 shrink-0"
                >
                  {{ SPELL_BADGE_LABELS.concentration }}
                </UBadge>
              </UTooltip>

              <UTooltip
                v-if="spell.ritual"
                :text="SPELL_BADGE_HINTS.ritual"
              >
                <UBadge
                  color="info"
                  variant="subtle"
                  size="sm"
                  class="relative z-10 shrink-0"
                >
                  {{ SPELL_BADGE_LABELS.ritual }}
                </UBadge>
              </UTooltip>

              <SpellComponentBadges
                :components="spell.components"
                :ignored="ignoredComponents"
              />
            </span>

            <SpellRowSubtitle
              :spell="spell"
              :lead="subtitle"
            />
          </button>
        </div>

        <!-- Применение стоит перед плиткой урона — как «Атака» перед
          «Уроном» у оружия: сначала действие, потом его урон. Кнопка нужна
          отдельно от плитки: у заклинания без урона плитки нет, а применяют
          и его -->
        <SheetRowCastButton
          v-if="canCast"
          :tooltip="SPELL_MENU_LABELS.cast"
          :label="`${SPELL_MENU_LABELS.cast}: ${spell.name}`"
          @cast="handleCast"
        />

        <!-- Плитки параметров — общий кирпич со строкой снаряжения: урон
          катится по нажатию — только урон, без каста, — заряды просто
          показаны -->
        <SheetRowStats
          :stats="stats"
          :roll-aria-label="`${SHEET_ROW_ARIA_LABELS.roll}: ${spell.name}`"
          @roll="handleDamageRoll"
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
              :aria-label="`${CREATURE_ROW_ARIA_LABELS.spellMenu}: ${spell.name}`"
            />
          </UDropdownMenu>
        </div>
      </div>
    </div>
  </UContextMenu>
</template>
