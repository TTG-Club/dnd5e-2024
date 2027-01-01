<script setup lang="ts">
  /**
   * Портрет существа: картинка фишки в круге и рамка фишки поверх. Общий для
   * шапки листа и карточки у фишки; место и размер задаёт тот, кто его ставит.
   */
  import type { DnDCreature } from '@vtt/shared/system/dnd.js';

  import { computed } from 'vue';

  import TokenMediaPreview from '@/shared_ui/components/TokenMediaPreview.vue';
  import { useImageFallback } from '@/shared_ui/composables';
  import {
    getTokenTransformStyle,
    handleImageError,
  } from '@/shared_ui/utils/domUtils';
  import { getAssetUrl } from '@vtt/shared';

  import { CREATURE_ICON } from './constants';

  interface Props {
    creature: DnDCreature;
    /** Порт сервера мира: картинки мира лежат у него */
    worldPort?: number;
  }

  const props = withDefaults(defineProps<Props>(), {
    worldPort: undefined,
  });

  const tokenImage = computed(
    () =>
      getAssetUrl(props.creature.token?.imageUrl, props.worldPort) || undefined,
  );

  const tokenFrame = computed(() => {
    const frameUrl = props.creature.token?.frameUrl;

    return frameUrl ? getAssetUrl(frameUrl, props.worldPort) : null;
  });

  const tokenImageStyle = computed(() =>
    getTokenTransformStyle(props.creature.token),
  );

  // Показ картинки токена с фолбэком на иконку при пустом/битом пути
  const { showImage, handleImageError: onTokenImageError } = useImageFallback(
    () => props.creature.token?.imageUrl,
  );
</script>

<template>
  <div class="relative h-full w-full">
    <div
      class="relative h-full w-full bg-elevated"
      style="clip-path: circle(44% at 50% 50%); overflow: hidden"
    >
      <TokenMediaPreview
        v-if="showImage"
        :src="tokenImage"
        :alt="creature.name"
        class="absolute inset-0 h-full w-full max-w-none object-contain transition-none select-none"
        :style="tokenImageStyle"
        draggable="false"
        @error="onTokenImageError"
      />

      <div
        v-else
        class="absolute inset-0 flex items-center justify-center text-dimmed"
      >
        <UIcon
          :name="CREATURE_ICON"
          class="h-1/2 w-1/2"
        />
      </div>
    </div>

    <img
      v-if="tokenFrame"
      :src="tokenFrame"
      alt=""
      class="pointer-events-none absolute inset-0 h-full w-full object-contain drop-shadow-xl select-none"
      draggable="false"
      @error="handleImageError"
    />
  </div>
</template>
