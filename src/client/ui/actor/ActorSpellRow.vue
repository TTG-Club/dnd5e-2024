<script setup lang="ts">
  // Корневой вход `@nuxt/ui` — это Nuxt-модуль, типы компонентов он не отдаёт
  import type { DropdownMenuItem } from '@nuxt/ui/components/DropdownMenu.vue';

  import type { Spell } from '@vtt/shared/system/dnd.js';

  import type { SheetRowStat } from './sheetRowTypes';

  import { computed } from 'vue';

  import { ItemImage } from '@/shared_ui/components';
  import {
    canTogglePrepared,
    CANTRIP_SPELL_LEVEL,
    isGrantedSpell,
    isSpellReady,
    SPELL_ICON,
  } from '@vtt/shared/system/dnd.js';

  import {
    SHEET_ROW_ARIA_LABELS,
    SPELL_BADGE_HINTS,
    SPELL_BADGE_LABELS,
    SPELL_MENU_LABELS,
    SPELL_PREPARED_LABELS,
  } from './constants';
  import SheetRowCastButton from './SheetRowCastButton.vue';
  import SheetRowStats from './SheetRowStats.vue';
  import SpellComponentBadges from './SpellComponentBadges.vue';
  import SpellRowSubtitle from './SpellRowSubtitle.vue';

  interface Props {
    /** Заклинание книги персонажа */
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
    /**
     * Заговоры книги у актора уже отмечаются подготовкой. Нет — лист старый, и
     * все его заговоры доступны, пока их не разобрали по колонке «Заговоры».
     */
    cantripsTracked?: boolean;
    /**
     * Почему заклинание сейчас не наложить («Реакция недоступна: Электрошок»);
     * нет — каст доступен. Кнопка тогда гаснет с причиной в подсказке
     */
    castBlockedReason?: string | null;
  }

  const props = withDefaults(defineProps<Props>(), {
    subtitle: '',
    stats: () => [],
    menuItems: () => [],
    cantripsTracked: true,
    castBlockedReason: null,
  });

  const castTooltip = computed(
    () => props.castBlockedReason ?? SPELL_MENU_LABELS.cast,
  );

  /** Кнопка каста под запретом: для читалок экрана */
  const isCastBlocked = computed(() => Boolean(props.castBlockedReason));

  const emit = defineEmits<{
    /** Открыть описание заклинания */
    'open': [];
    /** Применить заклинание (кнопка каста и пункт меню) */
    'cast': [];
    /** Бросить только урон заклинания (плитка урона) */
    'roll-damage': [];
    /** Переключить подготовку */
    'toggle-prepared': [];
    /** Начало перетаскивания строки на хотбар */
    'dragstart': [event: DragEvent];
  }>();

  /**
   * Подготовку переключают у заклинаний и заговоров книги: выданный заговор и
   * заклинание домена подготовлены сами.
   */
  const canPrepare = computed(() => canTogglePrepared(props.spell));

  const isPrepared = computed(() =>
    isSpellReady(props.spell, props.cantripsTracked),
  );

  const preparedTooltip = computed(() => {
    if (
      props.spell.level === CANTRIP_SPELL_LEVEL
      && isGrantedSpell(props.spell)
    ) {
      return SPELL_PREPARED_LABELS.grantedCantrip;
    }

    if (props.spell.alwaysPrepared) {
      return SPELL_PREPARED_LABELS.always;
    }

    return isPrepared.value
      ? SPELL_PREPARED_LABELS.unprepare
      : SPELL_PREPARED_LABELS.prepare;
  });

  /**
   * Значок подготовки повторяет кнопку надевания в снаряжении: горит, когда
   * заклинание готово к бою. Неподготовленное заклинание горит только под
   * курсором — и лишь если подготовку вообще переключают.
   */
  const preparedIconClass = computed(() => {
    if (isPrepared.value) {
      return 'border-primary/60 bg-primary/15 text-primary';
    }

    return canPrepare.value
      ? 'border-default/50 bg-default/40 text-muted hover:border-primary/60'
      : 'border-default/50 bg-default/40 text-muted';
  });

  function handlePreparedToggle(): void {
    if (!canPrepare.value) {
      return;
    }

    emit('toggle-prepared');
  }

  function handleOpen(): void {
    emit('open');
  }

  function handleCast(): void {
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
    <!-- Строка заклинания — тот же кирпич, что и строка снаряжения: своя
      рамка, свой @container и та же раскладка на узком листе -->
    <div
      class="@container flex flex-col rounded-lg border border-default/50 bg-elevated/20 transition-colors hover:border-primary/60"
      :draggable="true"
      @dragstart="handleDragStart"
    >
      <div class="relative flex flex-wrap items-center gap-x-3 gap-y-2 p-3">
        <div
          class="flex w-full min-w-0 items-center gap-3 @xl:w-auto @xl:flex-1"
        >
          <UTooltip :text="preparedTooltip">
            <!-- Выданный заговор и всегда подготовленное заклинание не
              переключаются: им значок не кнопка, а метка состояния -->
            <component
              :is="canPrepare ? 'button' : 'span'"
              :type="canPrepare ? 'button' : undefined"
              class="relative z-10 flex size-10 shrink-0 items-center justify-center rounded-lg border transition-colors"
              :class="[preparedIconClass, canPrepare ? 'cursor-pointer' : '']"
              :aria-pressed="canPrepare ? isPrepared : undefined"
              :aria-label="
                canPrepare ? `${preparedTooltip}: ${spell.name}` : undefined
              "
              @click.left.exact.prevent.stop="handlePreparedToggle"
            >
              <!-- Картинка меньше кнопки: по её рамке и фону видно, подготовлено
                ли заклинание -->
              <ItemImage
                :image="spell.image"
                :icon="SPELL_ICON"
                class="size-8"
              >
                <UIcon
                  :name="SPELL_ICON"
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
            :aria-label="`${SHEET_ROW_ARIA_LABELS.openSpell}: ${spell.name}`"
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

              <SpellComponentBadges :components="spell.components" />

              <!-- Заклинание выдано умением (черта, вид, предыстория): игроку
                важно видеть, что оно не выбрано им самим и уйдёт вместе с
                источником. Название умения бывает длинным — режем его, полное
                остаётся в подсказке -->
              <UTooltip
                v-if="spell.grantedByFeature"
                :text="`${SPELL_BADGE_HINTS.granted}: ${spell.grantedByFeature}`"
              >
                <UBadge
                  color="neutral"
                  variant="subtle"
                  size="sm"
                  class="relative z-10 min-w-0 shrink-0"
                >
                  <UIcon
                    name="tabler:sparkles"
                    class="size-3 shrink-0"
                  />

                  <span class="max-w-32 truncate">
                    {{ spell.grantedByFeature }}
                  </span>
                </UBadge>
              </UTooltip>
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
          :tooltip="castTooltip"
          :label="`${SPELL_MENU_LABELS.cast}: ${spell.name}`"
          :blocked="isCastBlocked"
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
              :aria-label="`${SHEET_ROW_ARIA_LABELS.spellActions}: ${spell.name}`"
            />
          </UDropdownMenu>
        </div>
      </div>
    </div>
  </UContextMenu>
</template>
