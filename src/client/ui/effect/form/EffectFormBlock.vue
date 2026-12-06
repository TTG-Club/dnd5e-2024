<!--
  Блок вкладки окна эффекта для содержимого, которое не строка «название —
  элемент»: список модификаторов, урон, условие. Рамка та же, что у группы
  строк (`SettingsGroup`), чтобы вкладка читалась одним столбцом одинаковых
  блоков.
-->
<script setup lang="ts">
  import FieldHint from '../../actor/FieldHint.vue';
  import { SETTINGS_FRAME_CLASS } from '../../entity-settings';
  import { EFFECT_FORM_BLOCK_PADDING_CLASS } from '../constants';

  defineProps<{
    /** Заголовок блока; не задан — блок без шапки */
    title?: string;
    /** Пояснение к блоку простыми словами */
    hint?: string;
  }>();

  defineSlots<{
    /** Содержимое блока */
    default: () => unknown;
    /** Кнопки в строке заголовка */
    actions?: () => unknown;
  }>();
</script>

<template>
  <section :class="[SETTINGS_FRAME_CLASS, EFFECT_FORM_BLOCK_PADDING_CLASS]">
    <header
      v-if="title"
      class="mb-2.5 flex min-h-6 items-center gap-1.5"
    >
      <span class="text-sm text-toned">{{ title }}</span>

      <FieldHint
        v-if="hint"
        :text="hint"
      />

      <div
        v-if="$slots.actions"
        class="ml-auto flex shrink-0 items-center gap-1"
      >
        <slot name="actions" />
      </div>
    </header>

    <div class="flex flex-col gap-3">
      <slot />
    </div>
  </section>
</template>
