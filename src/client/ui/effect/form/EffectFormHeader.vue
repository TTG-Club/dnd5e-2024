<!--
  Шапка окна эффекта: значок, название, живая сводка и «Работает». Стоит на
  месте, пока листается вкладка: правка любой настройки сразу видна в сводке,
  с какой бы вкладки её ни сделали. Текст сводки собирает движок
  (`describeEffectScenario`).
-->
<script setup lang="ts">
  import type { ActiveEffect } from '@vtt/shared/system/dnd.js';

  import { computed } from 'vue';

  import { ACTIVE_EFFECT_DEFAULTS } from '../../actor/constants';
  import {
    ACTIVE_EFFECT_FORM_LABELS,
    EFFECT_FORM_HEADER_UI,
  } from '../constants';

  defineProps<{
    /** Фраза сводки: как эффект сработает с текущими настройками */
    scenario: string;
    /** Показывать переключатель «Работает» */
    showStatusToggle: boolean;
  }>();

  const effect = defineModel<ActiveEffect>('effect', { required: true });

  const name = computed({
    get: () => effect.value.name,
    set: (value: string) => {
      effect.value = { ...effect.value, name: value };
    },
  });

  const icon = computed({
    get: () => effect.value.icon ?? '',
    set: (value: string) => {
      effect.value = { ...effect.value, icon: value || undefined };
    },
  });

  /** Значок в кружке шапки: у эффекта без значка — значок по умолчанию */
  const shownIcon = computed(() => icon.value || ACTIVE_EFFECT_DEFAULTS.icon);

  const isActive = computed({
    get: () => !effect.value.disabled,
    set: (value: boolean) => {
      effect.value = { ...effect.value, disabled: !value };
    },
  });

  /** Подпись переключателя «работает / отключён» */
  const statusLabel = computed(() =>
    isActive.value
      ? ACTIVE_EFFECT_FORM_LABELS.statusActive
      : ACTIVE_EFFECT_FORM_LABELS.statusDisabled,
  );
</script>

<template>
  <div class="mb-4 flex items-center gap-4 pt-1">
    <UPopover :portal="false">
      <button
        type="button"
        class="flex size-14 shrink-0 items-center justify-center rounded-full border border-primary/40 bg-primary/10 text-primary transition-colors hover:border-primary hover:bg-primary/20"
        :title="ACTIVE_EFFECT_FORM_LABELS.iconPick"
        :aria-label="ACTIVE_EFFECT_FORM_LABELS.iconPick"
      >
        <UIcon
          :name="shownIcon"
          class="size-7"
        />
      </button>

      <template #content>
        <div class="w-72 p-3">
          <UFormField
            :label="ACTIVE_EFFECT_FORM_LABELS.icon"
            :help="ACTIVE_EFFECT_FORM_LABELS.iconHelp"
          >
            <UInput
              v-model="icon"
              :icon="icon || undefined"
              :placeholder="ACTIVE_EFFECT_FORM_LABELS.iconPlaceholder"
              class="w-full"
            />
          </UFormField>
        </div>
      </template>
    </UPopover>

    <div class="min-w-0 flex-1">
      <!-- «Работает» стоит в одной строке с названием: по центру всей шапки
           переключатель висел между названием и сводкой и ни к чему не
           относился -->
      <div class="flex items-center gap-3">
        <UInput
          v-model="name"
          variant="ghost"
          size="lg"
          class="-ml-2.5 min-w-0 flex-1"
          :placeholder="ACTIVE_EFFECT_FORM_LABELS.namePlaceholder"
          :aria-label="ACTIVE_EFFECT_FORM_LABELS.namePlaceholder"
          :ui="EFFECT_FORM_HEADER_UI.name"
        />

        <USwitch
          v-if="showStatusToggle"
          v-model="isActive"
          :label="statusLabel"
          class="shrink-0"
        />
      </div>

      <p
        class="mt-0.5 line-clamp-3 text-sm leading-snug text-muted"
        :title="scenario"
      >
        {{ scenario }}
      </p>
    </div>
  </div>
</template>
