<!--
  Кнопки «Вырваться» у панели действий: схваченным нельзя пойти, и выход
  должен быть под рукой, а не на вкладке «Эффекты» листа.

  Стоит в слоте системы `selectedEntityActions`: ядро монтирует компонент
  справа от хотбара, пока фишка выделена, и передаёт `entityId`. Кнопка без
  значка, в две строки: действие («Вырваться») и откуда («Захват»); высотой
  она с ячейку хотбара слева. Нет
  эффектов, из которых можно вырваться, — компонент ничего не рисует, и слот
  места не занимает.

  Кнопка открывает ту же плашку, что и лист (`runEffectEscape`). Показывается
  тому, кто существом управляет: ведущему — у любой фишки, игроку — у своей.
-->
<script setup lang="ts">
  import type { TypedWebSocketClient } from '@vtt/shared';

  import { computed } from 'vue';

  import {
    DEFAULT_ESCAPE_LABEL,
    formatEffectEscapeLabel,
  } from '@vtt/shared/system/dnd.js';

  import {
    formatEscapeTitle,
    runEffectEscape,
  } from '../../composables/effectEscapeAction';
  import { controlsEntityAsUser } from '../../composables/gmApprovalRequest';
  import { listSelfEscapeEffects } from '../../composables/useEntityActiveEffects';
  import { useWorldEntities } from '../../composables/useWorldEntities';

  const props = defineProps<{
    /** Выделенная сущность — актёр или существо */
    entityId: string;
    /** Мир выделенной сущности — проп слота ядра, кнопкам не нужен */
    worldId?: string;
    /** Сокет мира — проп слота ядра, кнопкам не нужен */
    socket?: TypedWebSocketClient | null;
  }>();

  const { findCurrentDndEntity } = useWorldEntities();

  /**
   * Кнопки по эффектам выделенной сущности, из которых она может вырваться
   * сама. Вторая строка кнопки — имя эффекта: захватов от разных существ
   * может быть два.
   */
  const escapeRows = computed(() => {
    const carrier = findCurrentDndEntity(props.entityId);

    if (!carrier || !controlsEntityAsUser(carrier)) {
      return [];
    }

    return listSelfEscapeEffects(carrier.activeEffects ?? []).map((effect) => ({
      id: effect.id,
      label: effect.escape?.label ?? DEFAULT_ESCAPE_LABEL,
      source: effect.name,
      tooltipTitle: formatEscapeTitle(effect),
      tooltipDetail: formatEffectEscapeLabel(effect),
    }));
  });

  /** Подсказка кнопки — над ней, в сторону сцены, как у панели над хотбаром */
  const ESCAPE_TOOLTIP_CONTENT = { side: 'top', sideOffset: 8 } as const;

  /**
   * Открывает действие «вырваться» для эффекта выделенной сущности.
   *
   * @param effectId - эффект с блоком «вырваться»
   */
  function handleEscape(effectId: string): void {
    runEffectEscape(props.entityId, effectId);
  }
</script>

<template>
  <!-- Кнопка — продолжение панели действий ядра: та же рамка, скругление и
       сплошная подложка, внутри — лунка как у ячейки хотбара. Высота 44 px =
       ячейка хотбара (42 px) + рамка панели, края кнопки на одной линии с ней -->
  <UTooltip
    v-for="row in escapeRows"
    :key="row.id"
    :content="ESCAPE_TOOLTIP_CONTENT"
  >
    <template #content>
      <div class="flex max-w-64 flex-col gap-1 text-sm">
        <span class="font-semibold">{{ row.tooltipTitle }}</span>

        <span class="text-muted">{{ row.tooltipDetail }}</span>
      </div>
    </template>

    <button
      type="button"
      :aria-label="row.tooltipTitle"
      class="escape-hud-button flex h-11 max-w-40 flex-col items-start justify-center gap-1 rounded-xl border border-muted bg-default px-3"
      @click.left.exact.prevent="handleEscape(row.id)"
    >
      <span class="text-sm leading-none font-semibold text-warning">{{
        row.label
      }}</span>

      <span class="max-w-full truncate text-xs leading-none text-muted">{{
        row.source
      }}</span>
    </button>
  </UTooltip>
</template>

<style scoped>
  /*
   * Цвета — переменные HUD из темы ядра (`--hud-*`). В покое кнопка как
   * пустая ячейка хотбара: светлая полупрозрачная лунка поверх сплошного
   * `bg-default`, подложка не просвечивает. При наведении — тёмная лунка
   * занятой ячейки и золотая кромка.
   */
  .escape-hud-button {
    --escape-hud-idle-well: color-mix(
      in oklch,
      var(--hud-slot-well) 35%,
      transparent
    );
    /* Наружная тень — как у панели действий (`shadow-xl`): еле заметная */
    --escape-hud-outer-shadow:
      0 20px 25px -5px rgb(0 0 0 / 0.1), 0 8px 10px -6px rgb(0 0 0 / 0.1);

    background-image: linear-gradient(
      var(--escape-hud-idle-well),
      var(--escape-hud-idle-well)
    );
    box-shadow:
      inset 0 1px 3px color-mix(in oklch, var(--hud-shadow) 45%, transparent),
      var(--escape-hud-outer-shadow);
    transition:
      box-shadow 150ms ease,
      border-color 150ms ease;
  }

  .escape-hud-button:hover {
    border-color: color-mix(in oklch, var(--hud-trim) 60%, transparent);
    background-image: var(--hud-slot-well-fill);
    box-shadow:
      inset 0 0 0 1px color-mix(in oklch, var(--hud-trim) 45%, transparent),
      inset 0 2px 6px var(--hud-shadow),
      var(--escape-hud-outer-shadow);
  }

  .escape-hud-button:active {
    background-image: var(--hud-slot-well-fill);
    box-shadow:
      inset 0 3px 8px var(--hud-shadow),
      var(--escape-hud-outer-shadow);
  }
</style>
