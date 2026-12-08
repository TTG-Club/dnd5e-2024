<script setup lang="ts">
  /**
   * Шапка окна настроек: мини-токен и имя с подписью. Мини-токен живой —
   * рамка, поворот и картинка меняются на нём сразу, с какой бы вкладки их
   * ни правили.
   */
  import type { TokenSettingsForm } from '../../composables/useTokenSettingsForm';

  import { HEADER_TOKEN_SIZE } from './constants';
  import TokenPreviewFigure from './TokenPreviewFigure.vue';

  defineProps<{
    name: string;
    /** Строка под именем: класс и уровень либо размер и тип существа */
    subtitle: string;
    token: TokenSettingsForm;
    assetPort?: number;
    placeholderIcon: string;
  }>();
</script>

<template>
  <div class="mb-5 flex items-center gap-4 pt-1">
    <TokenPreviewFigure
      :token="token"
      :size="HEADER_TOKEN_SIZE"
      :asset-port="assetPort"
      :placeholder-icon="placeholderIcon"
      compact
    />

    <div class="min-w-0 flex-1">
      <h3
        class="truncate font-serif text-xl font-semibold tracking-wide text-highlighted"
      >
        {{ name }}
      </h3>

      <p class="mt-0.5 truncate text-sm text-muted">
        {{ subtitle }}
      </p>
    </div>
  </div>
</template>
