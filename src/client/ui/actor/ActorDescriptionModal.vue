<script setup lang="ts">
  import type { ChatCardType, SourceDefinition } from '@vtt/shared';
  import type { ActiveEffect } from '@vtt/shared/system/dnd.js';

  import type { DetailKind } from '../detail';

  import { computed } from 'vue';

  import ItemDescriptionRenderer from '@/shared_ui/components/ItemDescriptionRenderer.vue';

  import {
    DETAIL_COLUMN_CLASS,
    DETAIL_SCROLL_CLASS,
    DETAIL_TABS_UI,
    DetailWindow,
  } from '../detail';
  import SystemTabs from '../tabs/SystemTabs.vue';
  import { ShareToChatHeaderButton, WindowHeaderButton } from '../window';
  import {
    ACTOR_DESCRIPTION_MODAL_LABELS,
    COPY_TO_ITEMS_LABEL,
    FORM_FIELD_LABELS,
    FORM_TAB_LABELS,
  } from './constants';
  import ItemEffectsView from './ItemEffectsView.vue';

  /** Бейдж внутри поля */
  export interface DescriptionBadge {
    text: string;
    color?: string;
    variant?: string;
    size?: string;
    mono?: boolean;
  }

  /** Поле данных для отображения */
  export interface DescriptionField {
    /** Иконка Fluent слева */
    icon?: string;
    /** Текстовый лейбл */
    label?: string;
    /** Бейджи */
    badges?: DescriptionBadge[];
    /** Текст после бейджей */
    suffix?: string;
    /** Размер строки: 'sm' (по умолчанию, серый) или 'md' (обычный) */
    size?: 'sm' | 'md';
  }

  interface Props {
    open: boolean;
    title: string;
    subtitle?: string;
    /** Вид записи: значок и подпись над названием («Черта», «Глоссарий») */
    kind?: DetailKind;
    zIndex: number;
    /** Массив полей-строк с данными */
    fields?: DescriptionField[];
    /** Основной текст описания */
    description?: string;
    /**
     * Текст вкладки «Автоматизация» (Markdown) — что сущность выдаёт
     * автоматически. Если задан, тело модалки делится на две вкладки:
     * «Описание» и «Автоматизация». Используется в просмотре черты.
     */
    automation?: string;
    /**
     * Активные эффекты записи — вкладка «Эффекты».
     *
     * Отличие пустого массива от `undefined` намеренное и несёт смысл: массив
     * (даже пустой) значит «записи такого рода носят эффекты», и вкладка тогда
     * есть всегда — иначе по её отсутствию нельзя было бы отличить «эффектов
     * нет» от «здесь их не показывают». `undefined` — у записей без эффектов
     * вовсе (умение класса, особенность вида).
     */
    effects?: ActiveEffect[];
    /** Готовый лейбл источника — отображается в header (приоритетнее sourceKey) */
    sourceLabel?: string;
    /** Ключ источника — подпись резолвится автоматически */
    sourceKey?: string;
    /** Определение источника, вписанное вместе с записью */
    source?: SourceDefinition;
    /** Принадлежит ли к SRD — показывает бейдж в header */
    isSRD?: boolean;
    /** Данные для кнопки отправки в чат */
    shareCard?: {
      cardType: ChatCardType;
      title: string;
      payload: string;
    };
    /** Показывать кнопку копирования в предметы */
    showCopyButton?: boolean;
    /** Дополнительный информационный блок (например, для повторяемых свойств) */
    alert?: {
      title?: string;
      description: string;
      color?: 'primary' | 'warning' | 'info' | 'success' | 'error' | 'neutral';
      icon?: string;
    };
  }

  const props = withDefaults(defineProps<Props>(), {
    subtitle: undefined,
    kind: undefined,
    fields: () => [],
    description: '',
    automation: undefined,
    effects: undefined,
    sourceLabel: undefined,
    sourceKey: undefined,
    source: undefined,
    isSRD: false,
    shareCard: undefined,
    showCopyButton: false,
    alert: undefined,
  });

  const emit = defineEmits<{
    'update:open': [value: boolean];
    'copy': [];
    'bring-to-front': [];
  }>();

  const isOpen = computed({
    get: () => props.open,
    set: (value) => emit('update:open', value),
  });

  /**
   * Вкладки тела. «Описание» есть всегда, остальные — по переданным данным.
   * Одна вкладка вкладкой не бывает: тело тогда показывается как обычно.
   */
  const descriptionTabs = computed(() => {
    const items: Array<{ label: string; slot: string }> = [
      { label: FORM_FIELD_LABELS.description, slot: 'description' },
    ];

    if (props.automation) {
      items.push({
        label: ACTOR_DESCRIPTION_MODAL_LABELS.tabAutomation,
        slot: 'automation',
      });
    }

    if (props.effects) {
      items.push({ label: FORM_TAB_LABELS.effects, slot: 'effects' });
    }

    return items;
  });

  /** Тело делится вкладками: кроме описания есть что показать */
  const hasTabs = computed(() => descriptionTabs.value.length > 1);

  /**
   * Книга для бейджа источника. Явная подпись перекрывает резолв по ключу:
   * часть вызывающих (умения класса, особенности вида) передаёт не книгу, а
   * происхождение записи — расшифровывать такую строку нечем и незачем.
   */
  const bookSource = computed(() =>
    props.sourceLabel
      ? {}
      : { sourceKey: props.sourceKey, source: props.source },
  );
</script>

<template>
  <DetailWindow
    v-model:open="isOpen"
    :initial-width="640"
    :min-width="340"
    :min-height="200"
    :title="title"
    :subtitle="subtitle"
    :kind="kind"
    persist-key="ActorDescriptionModal"
    :source-key="bookSource.sourceKey"
    :source="bookSource.source"
    :is-srd="isSRD"
    :z-index="zIndex"
    @bring-to-front="emit('bring-to-front')"
  >
    <template
      v-if="sourceLabel"
      #badges
    >
      <UBadge
        :label="sourceLabel"
        color="neutral"
        variant="subtle"
        size="sm"
      />
    </template>

    <template #actions>
      <WindowHeaderButton
        v-if="showCopyButton"
        icon="tabler:copy"
        :label="COPY_TO_ITEMS_LABEL"
        @click="emit('copy')"
      />

      <ShareToChatHeaderButton
        v-if="shareCard"
        :card-type="shareCard.cardType"
        :title="shareCard.title"
        :payload="shareCard.payload"
      />
    </template>

    <template #default>
      <div
        v-if="fields.length > 0"
        class="mb-3 flex shrink-0 flex-col gap-2"
      >
        <div
          v-for="(field, index) in fields"
          :key="index"
          class="flex items-center gap-2"
          :class="field.size === 'md' ? '' : 'text-xs text-muted'"
        >
          <UIcon
            v-if="field.icon"
            :name="field.icon"
            class="h-3.5 w-3.5 shrink-0"
          />

          <span v-if="field.label">{{ field.label }}</span>

          <UBadge
            v-for="(badge, badgeIndex) in field.badges"
            :key="badgeIndex"
            :color="badge.color ?? 'neutral'"
            :variant="badge.variant ?? 'subtle'"
            :size="badge.size ?? 'sm'"
            :class="badge.mono ? 'font-mono' : ''"
          >
            {{ badge.text }}
          </UBadge>

          <span v-if="field.suffix">{{ field.suffix }}</span>
        </div>
      </div>

      <!-- Вкладки: «Описание» и то, что передали сверх него -->
      <SystemTabs
        v-if="hasTabs"
        :items="descriptionTabs"
        :class="DETAIL_COLUMN_CLASS"
        :ui="DETAIL_TABS_UI"
      >
        <template #description>
          <ItemDescriptionRenderer
            v-if="description"
            :content="description"
          />

          <UAlert
            v-if="alert"
            :title="alert.title"
            :description="alert.description"
            :color="alert.color ?? 'warning'"
            :icon="alert.icon"
            variant="soft"
            class="mt-4"
          />
        </template>

        <template
          v-if="automation"
          #automation
        >
          <ItemDescriptionRenderer :content="automation" />
        </template>

        <template
          v-if="effects"
          #effects
        >
          <ItemEffectsView
            :effects="effects"
            :owner-name="title"
          />
        </template>
      </SystemTabs>

      <!-- Одно описание — без вкладок -->
      <div
        v-else
        :class="DETAIL_SCROLL_CLASS"
      >
        <ItemDescriptionRenderer
          v-if="description"
          :content="description"
        />

        <UAlert
          v-if="alert"
          :title="alert.title"
          :description="alert.description"
          :color="alert.color ?? 'warning'"
          :icon="alert.icon"
          variant="soft"
          class="mt-4"
        />
      </div>
    </template>
  </DetailWindow>
</template>
