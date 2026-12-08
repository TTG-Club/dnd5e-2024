<script setup lang="ts">
  import type { ChatCardType } from '@vtt/shared';

  import { useChatStore } from '@/stores/chatStore';

  import { SHARE_TO_CHAT_ICON, SHARE_TO_CHAT_LABEL } from './constants';
  import WindowHeaderButton from './WindowHeaderButton.vue';

  const props = defineProps<{
    /** Тип карточки чата (снаряжение, заклинание, умение…) */
    cardType: ChatCardType;
    /** Заголовок сообщения в чате */
    title: string;
    /** Содержимое карточки — JSON-строка записи */
    payload: string;
  }>();

  const chatStore = useChatStore();

  /**
   * Отправка идёт тем же действием стора чата, что и у кнопки ядра
   * `SendToChatButton`: своя кнопка нужна только ради вида — круглой, как
   * остальные кнопки шапки окна, а не плоской маленькой.
   */
  function shareToChat(): void {
    chatStore.sendItemCard({
      cardType: props.cardType,
      title: props.title,
      payload: props.payload,
    });
  }
</script>

<template>
  <WindowHeaderButton
    :icon="SHARE_TO_CHAT_ICON"
    :label="SHARE_TO_CHAT_LABEL"
    @click="shareToChat"
  />
</template>
