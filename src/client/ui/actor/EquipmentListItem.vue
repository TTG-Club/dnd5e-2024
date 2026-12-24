<script setup lang="ts">
  import type { DnDGameItem } from '@vtt/shared/system/dnd.js';

  import { computed } from 'vue';

  import { ItemImage } from '@/shared_ui/components';
  import { useItemImageUrl } from '@/shared_ui/composables';
  import {
    EQUIPMENT_CATEGORY_ICONS,
    formatItemCost,
  } from '@vtt/shared/system/dnd.js';

  import { useContextMenu } from '../../composables/useContextMenu';
  import { useListRowClass } from '../../composables/useListRowClass';
  import { useSystemDataStore } from '../../stores/systemDataStore';
  import {
    EQUIPMENT_STAT_LABELS,
    GAME_ITEM_MIME,
    WEIGHT_UNIT_LABEL,
  } from './constants';
  import ContextMenuOverlay from './ContextMenuOverlay.vue';
  import EntityRowBody from './EntityRowBody.vue';

  const props = defineProps<{
    /** Данные предмета */
    item: DnDGameItem;
    /** Показывать «Скопировать в предметы» в контекстном меню */
    showCopy?: boolean;
    /** Показывать «Редактировать» в контекстном меню */
    showEdit?: boolean;
    /** Показывать «Удалить» в контекстном меню */
    showDelete?: boolean;
    /** Показывать «В компендиум» в контекстном меню (ставит ядро в «Мастерской») */
    showAddToCompendium?: boolean;
    /**
     * «Поделиться в чат» в контекстном меню. Это обработчик `@share`, а не
     * событие: пункт показывается, только когда отправить есть кому.
     */
    onShare?: () => void;
    /** Показывать иконку категории (по умолчанию true) */
    showIcon?: boolean;
    /** Показывать стоимость (по умолчанию true) */
    showCost?: boolean;
    /** Показывать вес (по умолчанию true) */
    showWeight?: boolean;
    /**
     * Плоская строка списка: без своей плашки и скругления. Так строка встаёт в
     * список с разделителями (компендиум и окна выбора); на листе персонажа
     * строки стоят порознь, и плашка им нужна.
     */
    flat?: boolean;
  }>();

  /** Оформление строки: плоская в списке, плашкой на листе персонажа */
  const rowClass = useListRowClass(() => Boolean(props.flat));

  const emit = defineEmits<{
    /** Клик по строке (открыть детальник) */
    click: [];
    /** Скопировать в предметы */
    copy: [];
    /** Редактировать */
    edit: [];
    /** Удалить */
    delete: [];
    /** Положить запись в компендиум мира */
    addToCompendium: [];
  }>();

  const systemDataStore = useSystemDataStore();

  const {
    isMenuOpen,
    menuX,
    menuY,
    canShare,
    openContextMenu,
    handleAction,
    closeMenu,
  } = useContextMenu(props, emit, () => emit('addToCompendium'));

  /**
   * Отображаемый КД — базовый + магический бонус (`magicBonus`).
   * Для щитов показывает «+N», для остальных — абсолютное значение.
   */
  const displayAC = computed(() => {
    if (!props.item.baseArmorAC) {
      return '';
    }

    const total = props.item.baseArmorAC + (props.item.magicBonus ?? 0);

    if (props.item.equipmentCategory === 'shield') {
      return `+${total}`;
    }

    return String(total);
  });

  /**
   * Иконка по категории экипировки или baseType
   */
  const equipmentIcon = computed(() => {
    const categoryIcon = props.item.equipmentCategory
      ? EQUIPMENT_CATEGORY_ICONS[props.item.equipmentCategory]
      : undefined;

    if (categoryIcon) {
      return categoryIcon;
    }

    if (!props.item.baseType) {
      return 'tabler:shield';
    }

    const found = systemDataStore.armorBaseTypes.find(
      (bt) => bt.key === props.item.baseType,
    );

    return found?.icon ?? 'tabler:shield';
  });

  /**
   * Начинает перетаскивание предмета (D&D на актёра)
   */
  function handleDragStart(event: DragEvent, item: DnDGameItem): void {
    if (!event.dataTransfer) {
      return;
    }

    event.dataTransfer.effectAllowed = 'copy';
    event.dataTransfer.setData(GAME_ITEM_MIME, JSON.stringify(item));
  }

  const { getItemImageUrl } = useItemImageUrl();

  /** Полный адрес своей картинки; нет её — в строке значок */
  const imageUrl = computed(() => getItemImageUrl(props.item));

  /** Значок строки списка; список может его выключить */
  const rowIcon = computed(() =>
    (props.showIcon ?? true) ? equipmentIcon.value : undefined,
  );
</script>

<template>
  <div
    draggable="true"
    class="flex cursor-grab items-center gap-3 py-2 transition-colors active:cursor-grabbing"
    :class="rowClass"
    @click.left.exact.prevent="$emit('click')"
    @contextmenu="openContextMenu"
    @dragstart="handleDragStart($event, item)"
  >
    <!-- Строка списка: значок, название с английским и источник справа -->
    <template v-if="flat">
      <EntityRowBody
        :icon="rowIcon"
        :image-url="imageUrl"
        :name="item.name"
        :name-en="item.nameEn"
        :source-key="item.sourceKey"
        :source="item.source"
      />
    </template>

    <!-- Строка листа персонажа: показатели важнее книги, из которой запись -->
    <template v-else>
      <!-- Своя картинка либо значок доспеха -->
      <ItemImage
        v-if="showIcon ?? true"
        :image="item.image"
        :icon="equipmentIcon"
        class="h-4 w-4 shrink-0 text-muted"
      />

      <!-- Название -->
      <span class="flex-1 truncate text-sm font-medium text-highlighted">
        {{ item.name }}
      </span>

      <!-- Помеха Скрытности -->
      <UIcon
        v-if="item.stealthDisadvantage"
        name="tabler:eye-off"
        class="h-3.5 w-3.5 shrink-0 text-danger/60"
      />

      <!-- КЗ badge -->
      <UBadge
        v-if="displayAC"
        color="neutral"
        variant="subtle"
        size="sm"
        class="shrink-0 font-mono"
      >
        {{ EQUIPMENT_STAT_LABELS.armorClass }} {{ displayAC }}
      </UBadge>

      <!-- Стоимость -->
      <span
        v-if="item.cost && (showCost ?? true)"
        class="shrink-0 text-xs text-primary/80"
      >
        {{ formatItemCost(item.cost) }}
      </span>

      <!-- Вес -->
      <span
        v-if="item.weight && (showWeight ?? true)"
        class="shrink-0 text-xs text-dimmed"
      >
        {{ item.weight }} {{ WEIGHT_UNIT_LABEL }}
      </span>
    </template>
  </div>

  <ContextMenuOverlay
    :is-open="isMenuOpen"
    :pos-x="menuX"
    :pos-y="menuY"
    :show-copy="showCopy"
    :show-edit="showEdit"
    :show-delete="showDelete"
    :show-add-to-compendium="showAddToCompendium"
    :show-share="canShare"
    @action="handleAction"
    @close="closeMenu"
  />
</template>
