<script setup lang="ts">
  import type { DnDGameItem } from '@vtt/shared/system/dnd.js';

  import { computed } from 'vue';

  import {
    formatItemCost,
    RARITY_COLORS,
    RARITY_LABELS,
  } from '@vtt/shared/system/dnd.js';

  import { DetailStat } from '../detail';
  import { ITEM_FORM_LABELS, WEIGHT_UNIT_LABEL } from './constants';

  const props = defineProps<{
    /** Стоимость предмета */
    cost: DnDGameItem['cost'];
    /** Вес предмета (фунты) */
    weight: DnDGameItem['weight'];
    /** Редкость предмета */
    rarity: DnDGameItem['rarity'];
  }>();

  /** CSS-класс цвета для текущей редкости */
  const rarityColorClass = computed(
    () => RARITY_COLORS[props.rarity] ?? 'text-highlighted',
  );

  /** Локализованное название редкости */
  const rarityLabel = computed(
    () => RARITY_LABELS[props.rarity] ?? props.rarity,
  );
</script>

<template>
  <!-- Плитки общего ряда показателей (`DetailStats`) -->
  <DetailStat
    v-if="rarity && rarity !== 'none'"
    :label="ITEM_FORM_LABELS.rarity"
  >
    <span :class="rarityColorClass">{{ rarityLabel }}</span>
  </DetailStat>

  <DetailStat
    v-if="cost"
    :label="ITEM_FORM_LABELS.cost"
    :value="formatItemCost(cost)"
    tone="primary"
  />

  <DetailStat
    v-if="weight"
    :label="ITEM_FORM_LABELS.weightShort"
    :value="`${weight} ${WEIGHT_UNIT_LABEL}`"
  />
</template>
