<script setup lang="ts">
  // Корневой вход `@nuxt/ui` — это Nuxt-модуль, типы компонентов он не отдаёт
  import type { DropdownMenuItem } from '@nuxt/ui/components/DropdownMenu.vue';

  import { computed } from 'vue';

  import { SHEET_FILTER_MENU_ICON } from './constants';
  import { getFilterChipClass } from './utils/filterChipClass';

  const props = defineProps<{
    /** Пункты меню */
    items: DropdownMenuItem[];
    /** Название кнопки для скринридера */
    label: string;
    /** Подсказка по наведению */
    tooltip: string;
    /** В меню отмечено что-то кроме умолчания: кнопка горит тёплым */
    active: boolean;
  }>();

  const chipClass = computed(() => getFilterChipClass(props.active, 'icon'));
</script>

<template>
  <!-- Меню под одним значком в ряду отбора: сюда уходит то, к чему обращаются
    реже, чем к чипам и поиску -->
  <UDropdownMenu
    :items="items"
    :content="{ align: 'end' }"
    :ui="{ item: 'cursor-pointer' }"
  >
    <!-- Отметку несут галочки пунктов меню, а не сама кнопка: `aria-pressed` на
      ней спорил бы с ролью кнопки, раскрывающей меню -->
    <UTooltip :text="tooltip">
      <button
        type="button"
        :class="chipClass"
        :aria-label="label"
      >
        <UIcon
          :name="SHEET_FILTER_MENU_ICON"
          class="size-4"
        />
      </button>
    </UTooltip>
  </UDropdownMenu>
</template>
