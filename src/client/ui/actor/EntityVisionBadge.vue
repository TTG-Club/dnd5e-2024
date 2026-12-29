<script setup lang="ts">
  /**
   * Значок зрения на портрете листа: какие у персонажа или существа чувства и
   * на какую дальность. Числа — итоговые, с чертами, предметами и эффектами;
   * откуда они взялись, говорит вкладка «Зрение» настроек.
   */
  import type { DnDSceneEntity } from '@vtt/shared/system/dnd.js';

  import { computed, toRef } from 'vue';

  import {
    formatVisionRange,
    hasOrdinaryVision,
    listEntitySenses,
    SENSE_ICONS,
    SENSE_LABELS,
  } from '@vtt/shared/system/dnd.js';

  import { useResolvedStats } from '../../composables/useResolvedStats';
  import { useWorldDistance } from '../../composables/worldDistance';
  import { ENTITY_VISION_LABELS } from './constants';
  import { readTokenVision } from './tokenVision';

  const props = defineProps<{
    entity: DnDSceneEntity;
  }>();

  /** Описание одного типа зрения для тултипа */
  interface VisionEntry {
    /** Иконка типа зрения (Tabler) */
    icon: string;
    /** Название типа зрения */
    label: string;
    /** Дальность в футах (0 = без ограничений) */
    range: number;
    /**
     * Чувство не открывает карту: туман и темноту приложение рисует только по
     * обычному и тёмному зрению. Помечается в тултипе звёздочкой, чтобы это не
     * выглядело поломкой.
     */
    informational?: boolean;
  }

  const { resolvedStats } = useResolvedStats(toRef(() => props.entity));
  const { measure } = useWorldDistance();

  const visionEntries = computed<VisionEntry[]>(() => {
    const senses = resolvedStats.value?.senses;

    if (!senses) {
      return [];
    }

    const vision = readTokenVision(props.entity.token);
    const entries: VisionEntry[] = [];

    // Обычное зрение с нулевой дальностью — без ограничений
    if (hasOrdinaryVision(props.entity.token, senses.darkvision)) {
      entries.push({
        icon: 'tabler:eye',
        label: ENTITY_VISION_LABELS.normalVision,
        range: vision.range,
      });
    }

    // Чувства показываются независимо от того, включено ли зрение токена: это
    // свойство сущности, а не настройка её фишки. Карта знает из них одно тёмное
    for (const { type, range } of listEntitySenses(senses)) {
      entries.push({
        icon: SENSE_ICONS[type],
        label: SENSE_LABELS[type],
        range,
        informational: type !== 'darkvision',
      });
    }

    if (senses.telepathy > 0) {
      entries.push({
        icon: 'tabler:brain',
        label: ENTITY_VISION_LABELS.telepathy,
        range: senses.telepathy,
        informational: true,
      });
    }

    return entries;
  });

  /** Есть ли чувства, которых карта не знает, — под списком тогда пояснение */
  const hasInformationalVision = computed(() =>
    visionEntries.value.some((entry) => entry.informational),
  );
</script>

<template>
  <UTooltip
    v-if="visionEntries.length > 0"
    :delay-duration="150"
    :content="{ side: 'bottom' }"
    class="absolute -bottom-1 left-1/2 z-20 -translate-x-1/2"
  >
    <div
      class="flex h-6 w-6 cursor-help items-center justify-center rounded-full border border-primary/40 bg-elevated/95 text-primary shadow-md transition-colors hover:border-primary/80"
    >
      <UIcon
        name="tabler:eye"
        class="h-4 w-4"
      />
    </div>

    <!-- Тултип со списком типов зрения -->
    <template #content>
      <div class="flex flex-col gap-1 px-1 py-0.5 text-[11px]">
        <div
          v-for="entry in visionEntries"
          :key="entry.label"
          class="flex items-center gap-1.5 whitespace-nowrap"
        >
          <UIcon
            :name="entry.icon"
            class="h-3.5 w-3.5 shrink-0 text-primary"
          />

          <span class="font-medium">{{ entry.label }}:</span>

          <span class="ml-auto text-dimmed">
            {{ formatVisionRange(entry.range, measure) }}
          </span>

          <!-- Звёздочка-сноска: пояснение к таким чувствам под списком -->
          <span
            v-if="hasInformationalVision"
            class="w-1.5 shrink-0 text-warning"
            >{{ entry.informational ? '*' : '' }}</span
          >
        </div>

        <div
          v-if="hasInformationalVision"
          class="mt-1 max-w-48 border-t border-default/50 pt-1 text-[10px] whitespace-normal text-warning"
        >
          {{ ENTITY_VISION_LABELS.informationalHint }}
        </div>
      </div>
    </template>
  </UTooltip>
</template>
