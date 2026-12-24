<script setup lang="ts">
  import { computed } from 'vue';

  import {
    FORM_SECTION_CONTENT_CLASS,
    FORM_SECTION_FLUSH_CONTENT_CLASS,
    FORM_SECTION_FRAME_CLASS,
  } from './constants';
  import SectionAddButton from './SectionAddButton.vue';

  const props = withDefaults(
    defineProps<{
      title?: string;
      /** Иконка секции (`tabler:*`/`ttg:*`); стоит перед заголовком */
      icon?: string;
      /** Подсказка секции: иконка ⓘ с тултипом после текста заголовка */
      hint?: string;
      /** Подпись кнопки добавления в шапке; пусто — кнопки нет */
      addLabel?: string;
      /** Есть ли у секции содержимое; без него остаётся одна шапка */
      hasContent?: boolean;
      /** Содержимое во всю площадь блока, без отступов и своей рамки */
      flush?: boolean;
    }>(),
    {
      title: undefined,
      icon: undefined,
      hint: undefined,
      addLabel: undefined,
      hasContent: true,
      flush: false,
    },
  );

  const emit = defineEmits<{ add: [] }>();

  /** Оформление содержимого: с отступами или во всю площадь блока. */
  const contentClass = computed(() =>
    props.flush ? FORM_SECTION_FLUSH_CONTENT_CLASS : FORM_SECTION_CONTENT_CLASS,
  );

  /** Нажатие кнопки добавления: список ведёт сама секция-хозяин. */
  function add(): void {
    emit('add');
  }
</script>

<template>
  <div :class="FORM_SECTION_FRAME_CLASS">
    <!-- Шапка блока: полоса с подложкой, отделённая от полей линией, — по ней
      видно, где кончается один блок и начинается другой -->
    <div
      v-if="title || addLabel || $slots.header || $slots.actions"
      class="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg bg-elevated px-4 py-2"
    >
      <slot name="header">
        <div
          v-if="title"
          class="flex min-w-0 items-center gap-2"
        >
          <UIcon
            v-if="icon"
            :name="icon"
            class="size-5 shrink-0 text-primary"
          />

          <span class="truncate text-sm font-medium text-highlighted">
            {{ title }}
          </span>

          <!-- Текст подсказки через слот, а не проп `text`: штатный спан
               тултипа обрезает текст в одну строку классом `truncate` -->
          <UTooltip
            v-if="hint"
            :ui="{ content: 'h-auto max-w-72 py-1.5' }"
          >
            <UIcon
              name="tabler:info-circle-filled"
              class="size-3.5 shrink-0 cursor-help text-dimmed transition-colors hover:text-default"
            />

            <template #content>
              <span class="whitespace-normal">{{ hint }}</span>
            </template>
          </UTooltip>
        </div>
      </slot>

      <div class="flex shrink-0 items-center gap-2">
        <slot name="actions" />

        <SectionAddButton
          v-if="addLabel"
          :label="addLabel"
          @click.left.exact.prevent="add"
        />
      </div>
    </div>

    <!-- Содержимое. Пока в списке блока нет ни одной строки, полоса под шапкой
      не нужна; прячут её стили, а не `v-if`: редактор списка обязан оставаться
      смонтированным — кнопка «Добавить» в шапке обращается к нему -->
    <div
      v-if="hasContent"
      :class="contentClass"
    >
      <slot />
    </div>
  </div>
</template>
