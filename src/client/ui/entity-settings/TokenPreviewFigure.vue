<script setup lang="ts">
  /**
   * Токен так, как он выглядит на сцене: картинка с положением, зумом и
   * поворотом, поверх — рамка. Один рисунок на большое превью вкладки картинки
   * и мини-токен в шапке окна, иначе они показывали бы токен по-разному.
   */
  import type { TokenSettingsForm } from '../../composables/useTokenSettingsForm';

  import { computed } from 'vue';

  import TokenMediaPreview from '@/shared_ui/components/TokenMediaPreview.vue';
  import { useImageFallback } from '@/shared_ui/composables';

  import { buildTokenImageStyle } from '../../composables/useTokenPreview';
  import { resolveTokenAssetUrl } from '../../composables/useTokenSettingsForm';

  const props = defineProps<{
    token: TokenSettingsForm;
    /** Сторона токена, px */
    size: number;
    /** Порт сервера мира — для картинок из файлов мира */
    assetPort?: number;
    /** Значок на месте картинки, когда её нет или она не загрузилась */
    placeholderIcon: string;
    /** Картинку можно тянуть и масштабировать колесом */
    interactive?: boolean;
    /** Мини-токен: без пунктира клетки, картинка обрезана по рамке */
    compact?: boolean;
  }>();

  const emit = defineEmits<{
    'drag-start': [event: MouseEvent];
    'zoom': [event: WheelEvent];
  }>();

  // Показывать картинку, пока путь непустой и загрузка не упала
  const { showImage, handleImageError } = useImageFallback(
    () => props.token.imageUrl,
  );

  /** Пустой путь — `undefined`: пустую строку превью приложения приняло бы за адрес */
  const imageUrl = computed(
    () =>
      resolveTokenAssetUrl(props.token.imageUrl, props.assetPort) || undefined,
  );

  const frameUrl = computed(() =>
    resolveTokenAssetUrl(props.token.frameUrl, props.assetPort),
  );

  const imageStyle = computed(() => buildTokenImageStyle(props.token));

  const sizeStyle = computed(() => ({
    width: `${props.size}px`,
    height: `${props.size}px`,
  }));

  const cursorClass = computed(() => (props.interactive ? 'cursor-move' : ''));

  /** Без рамки мини-токен обрезается по квадрату, большое превью — нет */
  const unframedClass = computed(() =>
    props.compact ? 'overflow-hidden rounded-md' : '',
  );

  function handleMouseDown(event: MouseEvent): void {
    if (props.interactive) {
      emit('drag-start', event);
    }
  }

  /**
   * Зум колесом. Прокрутку гасим только у превью, которое её обрабатывает:
   * мини-токен в шапке не должен мешать листать окно.
   *
   * @param event - событие колеса
   */
  function handleWheel(event: WheelEvent): void {
    if (!props.interactive) {
      return;
    }

    event.preventDefault();
    emit('zoom', event);
  }
</script>

<template>
  <div
    class="relative shrink-0 transition-all duration-200"
    :style="sizeStyle"
  >
    <template v-if="token.frameUrl">
      <div
        class="relative size-full overflow-hidden bg-elevated [clip-path:circle(44%_at_50%_50%)]"
        :class="cursorClass"
        @mousedown="handleMouseDown"
        @wheel="handleWheel"
      >
        <TokenMediaPreview
          v-if="showImage"
          :src="imageUrl"
          class="absolute inset-0 size-full max-w-none object-contain transition-none select-none"
          :style="imageStyle"
          draggable="false"
          @error="handleImageError"
        />

        <div
          v-else
          class="absolute inset-0 flex items-center justify-center text-dimmed"
        >
          <UIcon
            :name="placeholderIcon"
            class="size-1/2"
          />
        </div>
      </div>

      <img
        :src="frameUrl"
        class="pointer-events-none absolute inset-0 size-full object-contain select-none"
        draggable="false"
      />
    </template>

    <!-- Без рамки: картинка свободно, квадрат клетки поверх -->
    <template v-else>
      <div
        class="flex size-full items-center justify-center"
        :class="[cursorClass, unframedClass]"
        @mousedown="handleMouseDown"
        @wheel="handleWheel"
      >
        <TokenMediaPreview
          v-if="showImage"
          :src="imageUrl"
          class="w-full max-w-none transition-none select-none"
          :style="imageStyle"
          draggable="false"
          @error="handleImageError"
        />

        <div
          v-else
          class="flex size-full items-center justify-center text-dimmed"
        >
          <UIcon
            :name="placeholderIcon"
            class="size-1/2"
          />
        </div>
      </div>

      <!-- Граница клетки поверх картинки -->
      <div
        v-if="!compact"
        class="pointer-events-none absolute inset-0 z-10 border-2 border-dashed border-primary/60"
      />
    </template>
  </div>
</template>
