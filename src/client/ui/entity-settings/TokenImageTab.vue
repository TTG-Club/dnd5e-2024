<script setup lang="ts">
  /**
   * Вкладка «Картинка»: превью токена, положение картинки в рамке и её файл.
   * Обозреватель файлов свёрнут, пока его не попросят: иначе он занимает всю
   * вкладку, а превью с ползунками уезжают за край окна.
   */
  import type { TokenSettingsForm } from '../../composables/useTokenSettingsForm';

  import { computed, ref } from 'vue';

  import { DEFAULT_TOKEN_FRAME_URL } from '@/core/tokenConsts';
  import AssetBrowser from '@/shared_ui/components/AssetBrowser.vue';

  import {
    TEXTURE_SCALE_MAX,
    TEXTURE_SCALE_MIN,
    TOKEN_TEXTURE_POSITION_DEFAULT,
    TOKEN_TEXTURE_SCALE_DEFAULT,
    useTokenPreview,
  } from '../../composables/useTokenPreview';
  import {
    TOKEN_IMAGE_ROTATION_DEFAULT,
    TOKEN_IMAGE_ROTATION_MAX,
    TOKEN_IMAGE_ROTATION_MIN,
    TOKEN_IMAGE_ROTATION_STEP,
    TOKEN_SETTINGS_LABELS,
  } from '../actor/constants';
  import {
    TOKEN_IMAGE_BROWSER_ICONS,
    TOKEN_IMAGE_PREVIEW_BACKDROP_STYLE,
    TOKEN_IMAGE_PREVIEW_SIZE,
    TOKEN_TEXTURE_SCALE_STEP,
  } from './constants';
  import SettingsGroup from './SettingsGroup.vue';
  import SettingsRow from './SettingsRow.vue';
  import TokenPreviewFigure from './TokenPreviewFigure.vue';

  const props = defineProps<{
    disabled: boolean;
    /** Порт сервера мира — для показа картинок из файлов мира */
    assetPort?: number;
    /** Порт мира для обозревателя файлов; без него обозревателя нет */
    worldPort?: number;
    /** Папка сущности в файлах мира */
    folderPath: string;
    placeholderIcon: string;
  }>();

  const token = defineModel<TokenSettingsForm>({ required: true });

  const canEdit = computed(() => !props.disabled);

  const { previewTokenSize, handleTokenMouseDown, handleTokenWheel } =
    useTokenPreview(token, canEdit, TOKEN_IMAGE_PREVIEW_SIZE);

  const isBrowserOpen = ref(false);

  /**
   * Меняет поля токена новым объектом — форма принадлежит окну.
   *
   * @param changes - изменённые поля
   */
  function patchToken(changes: Partial<TokenSettingsForm>): void {
    token.value = { ...token.value, ...changes };
  }

  const hasFrame = computed({
    get: () => Boolean(token.value.frameUrl),
    set: (value: boolean) =>
      patchToken({ frameUrl: value ? DEFAULT_TOKEN_FRAME_URL : '' }),
  });

  const textureScale = computed({
    get: () => token.value.textureScale,
    set: (value: number) => patchToken({ textureScale: value }),
  });

  const rotation = computed({
    get: () => token.value.rotation,
    set: (value: number) => patchToken({ rotation: value }),
  });

  const imageUrl = computed({
    get: () => token.value.imageUrl,
    set: (value: string) => patchToken({ imageUrl: value }),
  });

  const textureScaleLabel = computed(
    () => `${Math.round(token.value.textureScale * 100)}%`,
  );

  const rotationLabel = computed(() => `${Math.round(token.value.rotation)}°`);

  const browserToggleLabel = computed(() =>
    isBrowserOpen.value
      ? TOKEN_SETTINGS_LABELS.browseFilesHide
      : TOKEN_SETTINGS_LABELS.browseFiles,
  );

  const browserToggleIcon = computed(() =>
    isBrowserOpen.value
      ? TOKEN_IMAGE_BROWSER_ICONS.opened
      : TOKEN_IMAGE_BROWSER_ICONS.closed,
  );

  function resetTextureScale(): void {
    patchToken({ textureScale: TOKEN_TEXTURE_SCALE_DEFAULT });
  }

  function resetTexturePosition(): void {
    patchToken({
      textureX: TOKEN_TEXTURE_POSITION_DEFAULT,
      textureY: TOKEN_TEXTURE_POSITION_DEFAULT,
    });
  }

  function resetRotation(): void {
    patchToken({ rotation: TOKEN_IMAGE_ROTATION_DEFAULT });
  }

  function toggleBrowser(): void {
    isBrowserOpen.value = !isBrowserOpen.value;
  }
</script>

<template>
  <div class="space-y-4 pt-4">
    <div
      class="relative flex h-52 items-center justify-center overflow-hidden rounded-lg border border-default/50 bg-default/50 select-none"
    >
      <!-- Точечный фон: видно прозрачные места картинки -->
      <div
        class="absolute inset-0 opacity-20"
        :style="TOKEN_IMAGE_PREVIEW_BACKDROP_STYLE"
      />

      <label
        class="absolute top-2 left-2 z-20 flex items-center gap-1.5 rounded-md bg-default/80 px-2 py-1 text-xs text-muted"
      >
        {{ TOKEN_SETTINGS_LABELS.previewFrame }}

        <USwitch
          v-model="hasFrame"
          size="xs"
          :disabled="disabled"
        />
      </label>

      <div
        class="absolute top-2 right-2 z-20 flex flex-col items-end gap-0.5 text-[10px] text-dimmed"
      >
        <span class="flex items-center gap-1">
          <UIcon name="tabler:hand-move" />
          {{ TOKEN_SETTINGS_LABELS.previewMove }}
        </span>

        <span class="flex items-center gap-1">
          <UIcon name="tabler:zoom-in" />
          {{ TOKEN_SETTINGS_LABELS.previewZoom }}
        </span>
      </div>

      <UButton
        class="absolute right-2 bottom-2 z-20"
        icon="tabler:focus-centered"
        color="neutral"
        variant="soft"
        size="xs"
        :title="TOKEN_SETTINGS_LABELS.imagePositionReset"
        :disabled="disabled"
        @click.left.exact.prevent="resetTexturePosition"
      />

      <TokenPreviewFigure
        :token="token"
        :size="previewTokenSize"
        :asset-port="assetPort"
        :placeholder-icon="placeholderIcon"
        :interactive="canEdit"
        @drag-start="handleTokenMouseDown"
        @zoom="handleTokenWheel"
      />
    </div>

    <SettingsGroup>
      <SettingsRow :label="TOKEN_SETTINGS_LABELS.imageScale">
        <USlider
          v-model="textureScale"
          class="w-36"
          size="sm"
          :min="TEXTURE_SCALE_MIN"
          :max="TEXTURE_SCALE_MAX"
          :step="TOKEN_TEXTURE_SCALE_STEP"
          :disabled="disabled"
        />

        <span class="w-10 text-right text-xs text-muted tabular-nums">
          {{ textureScaleLabel }}
        </span>

        <UButton
          icon="tabler:rotate-clockwise"
          color="neutral"
          variant="ghost"
          size="xs"
          :title="TOKEN_SETTINGS_LABELS.imageScaleReset"
          :disabled="disabled"
          @click.left.exact.prevent="resetTextureScale"
        />
      </SettingsRow>

      <SettingsRow
        :label="TOKEN_SETTINGS_LABELS.imageRotation"
        :hint="TOKEN_SETTINGS_LABELS.imageRotationHint"
      >
        <USlider
          v-model="rotation"
          class="w-36"
          size="sm"
          :min="TOKEN_IMAGE_ROTATION_MIN"
          :max="TOKEN_IMAGE_ROTATION_MAX"
          :step="TOKEN_IMAGE_ROTATION_STEP"
          :disabled="disabled"
        />

        <span class="w-10 text-right text-xs text-muted tabular-nums">
          {{ rotationLabel }}
        </span>

        <UButton
          icon="tabler:rotate-clockwise"
          color="neutral"
          variant="ghost"
          size="xs"
          :title="TOKEN_SETTINGS_LABELS.imageRotationReset"
          :disabled="disabled"
          @click.left.exact.prevent="resetRotation"
        />
      </SettingsRow>
    </SettingsGroup>

    <SettingsGroup>
      <div class="flex items-center gap-2 px-4 py-2.5">
        <UInput
          v-model="imageUrl"
          class="min-w-0 flex-1"
          size="sm"
          icon="tabler:link"
          :placeholder="TOKEN_SETTINGS_LABELS.imageUrlPlaceholder"
          :aria-label="TOKEN_SETTINGS_LABELS.imageUrl"
          :disabled="disabled"
        />

        <UButton
          v-if="worldPort"
          color="neutral"
          variant="soft"
          size="sm"
          :icon="browserToggleIcon"
          :disabled="disabled"
          @click.left.exact.prevent="toggleBrowser"
        >
          {{ browserToggleLabel }}
        </UButton>
      </div>

      <div
        v-if="worldPort && isBrowserOpen"
        class="max-h-80 overflow-y-auto p-2"
      >
        <AssetBrowser
          v-model="imageUrl"
          :world-port="worldPort"
          :root-path="folderPath"
          :initial-path="folderPath"
        />
      </div>
    </SettingsGroup>
  </div>
</template>
