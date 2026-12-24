<script setup lang="ts">
  import type { ChatCardType, SourceDefinition } from '@vtt/shared';

  import type { DetailKind } from '../detail';

  import { ItemImage } from '@/shared_ui/components';

  import { DetailWindow } from '../detail';
  import { ShareToChatHeaderButton, WindowHeaderButton } from '../window';
  import { ITEM_DETAIL_SHELL_LABELS } from './constants';

  defineProps<{
    /** Открыто ли модальное окно */
    open: boolean;
    /** Вид записи: значок и подпись над названием */
    kind: DetailKind;
    /** Своё имя окна — под ним хост помнит место и размер */
    persistKey: string;
    /** Своя картинка записи; нет — слева от названия ничего не стоит */
    image?: string;
    /** Заголовок — название сущности */
    title: string;
    /** Подзаголовок — английское название */
    subtitle?: string;
    /** Ключ источника контента для бейджа (PHB, DMG…) */
    sourceKey?: string;
    /** Определение источника, вписанное вместе с записью (авторская книга) */
    source?: SourceDefinition;
    /**
     * Является ли контент SRD (для бейджа «SRD»). Имя `isSrd`, а не `isSRD`,
     * намеренно: kebab-привязка `:is-srd` камелизуется в `isSrd` — с тремя
     * заглавными подряд (`isSRD`) проп не сопоставился бы и бейдж не появлялся.
     */
    isSrd?: boolean;
    /** Тип карточки для кнопки «Поделиться в чат» */
    cardType: ChatCardType;
    /** JSON-payload для кнопки «Поделиться в чат» */
    chatPayload: string;
    /** Z-index модалки (управляется родителем для bring-to-front) */
    zIndex?: number;
    /** Смещение позиции для каскадного расположения */
    positionOffset?: number;
    /** Показывать кнопку «Скопировать» */
    showCopyButton?: boolean;
    /** Показывать кнопку «Применить» (для заклинаний) */
    showCastButton?: boolean;
    /** Текст тултипа кнопки «Скопировать» (по умолчанию «Скопировать») */
    copyTooltip?: string;
  }>();

  const emit = defineEmits<{
    'update:open': [value: boolean];
    'copy': [];
    'cast': [];
    'bring-to-front': [];
  }>();
</script>

<template>
  <DetailWindow
    :open="open"
    :title="title"
    :subtitle="subtitle"
    :kind="kind"
    :source-key="sourceKey"
    :source="source"
    :is-srd="isSrd"
    :persist-key="persistKey"
    :position-offset="positionOffset"
    :initial-width="520"
    :min-width="320"
    :min-height="200"
    :z-index="zIndex"
    @update:open="emit('update:open', $event)"
    @bring-to-front="emit('bring-to-front')"
  >
    <template #actions>
      <!-- Доп. действия конкретной модалки (напр. «Атаковать» у действий существ) -->
      <slot name="header-extra" />

      <WindowHeaderButton
        v-if="showCastButton"
        icon="tabler:wand"
        :label="ITEM_DETAIL_SHELL_LABELS.cast"
        @click="emit('cast')"
      />

      <WindowHeaderButton
        v-if="showCopyButton"
        icon="tabler:copy"
        :label="copyTooltip || ITEM_DETAIL_SHELL_LABELS.copyFallback"
        @click="emit('copy')"
      />

      <ShareToChatHeaderButton
        v-if="chatPayload"
        :card-type="cardType"
        :title="title"
        :payload="chatPayload"
      />
    </template>

    <template
      v-if="image"
      #image
    >
      <ItemImage
        :image="image"
        :icon="kind.icon"
        class="size-12 shrink-0 text-primary"
      />
    </template>

    <slot name="body" />
  </DetailWindow>
</template>
