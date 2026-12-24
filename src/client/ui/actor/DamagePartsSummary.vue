<script setup lang="ts">
  import type { DamagePart } from '@vtt/shared/system/dnd.js';

  import type { DetailStatTone } from '../detail';

  import { computed } from 'vue';

  import { describeDamagePart } from '@vtt/shared/system/dnd.js';

  import { formatDamageTypeChoiceLabel } from '../../composables/damageTypeChoice';
  import { useSystemDataStore } from '../../stores/systemDataStore';
  import { DetailStat } from '../detail';
  import { DAMAGE_PART_LABELS } from './constants';

  const props = defineProps<{
    /** Части урона/лечения для отображения */
    parts: DamagePart[];
  }>();

  const systemDataStore = useSystemDataStore();

  /** Карта key → локализованное название типа урона */
  const damageTypeMap = computed(() => {
    const map = new Map<string, string>();

    for (const damageType of systemDataStore.damageTypes) {
      map.set(damageType.key, damageType.name);
    }

    return map;
  });

  /** Цвет формулы: лечение зелёное, урон красный */
  function getTone(isHealing: boolean): DetailStatTone {
    return isHealing ? 'healing' : 'danger';
  }

  /** Название типа урона по ключу; незнакомый ключ — как есть */
  function getTypeLabel(type: string): string {
    return damageTypeMap.value.get(type) ?? type;
  }

  /**
   * Части с готовыми подписями: «Урон»/«Лечение», формула без токенов и
   * локализованные типы (несколько — через « + »; временные ХП помечаются).
   */
  const items = computed(() =>
    props.parts.map((part) => {
      const info = describeDamagePart(part);

      const labels = [
        ...info.types.map(getTypeLabel),
        ...info.typeChoices.map((choice) =>
          formatDamageTypeChoiceLabel(choice, getTypeLabel),
        ),
      ];

      if (info.isTemp) {
        labels.push(DAMAGE_PART_LABELS.temporaryHitPoints);
      }

      return {
        formula: info.formula,
        tone: getTone(info.isHealing),
        kind: info.isHealing
          ? DAMAGE_PART_LABELS.healing
          : DAMAGE_PART_LABELS.damage,
        typeLabel: labels.join(' + '),
      };
    }),
  );
</script>

<template>
  <DetailStat
    v-for="(item, index) in items"
    :key="index"
    :label="item.kind"
    :tone="item.tone"
  >
    <span class="font-mono text-base font-semibold">{{ item.formula }}</span>

    <span
      v-if="item.typeLabel"
      class="ml-1.5 text-xs font-normal text-muted"
      >{{ item.typeLabel }}</span
    >
  </DetailStat>
</template>
