<script setup lang="ts">
  /**
   * Характеристики в ряд: значение, модификатор и спасбросок. Модификатор
   * катит проверку, спасбросок — спасбросок.
   */
  import type {
    AbilityType,
    DnDCreature,
    ResolvedActorStats,
  } from '@vtt/shared/system/dnd.js';

  import { computed } from 'vue';

  import { ABILITY_KEYS, ABILITY_LABELS } from '@vtt/shared/system/dnd.js';

  import { ABILITY_SHORT_LABELS } from '../../actor/constants';
  import { formatSignedNumber } from '../../actor/utils/formatSignedNumber';
  import { CREATURE_STAT_BLOCK_LABELS } from '../constants';
  import StatBlockRollButton from './StatBlockRollButton.vue';

  const props = defineProps<{
    creature: DnDCreature;
    /** Итоговые числа: с эффектами и аурами */
    stats: ResolvedActorStats;
  }>();

  const emit = defineEmits<{
    /** Бросить проверку характеристики */
    check: [ability: AbilityType];
    /** Бросить спасбросок */
    save: [ability: AbilityType];
  }>();

  const tiles = computed(() =>
    ABILITY_KEYS.map((ability) => ({
      ability,
      shortLabel: ABILITY_SHORT_LABELS[ability],
      label: ABILITY_LABELS[ability],
      score: props.stats.abilities[ability],
      modifier: formatSignedNumber(props.stats.abilityMods[ability]),
      save: formatSignedNumber(props.stats.saves[ability]),
      // Владение видно сразу: остальные спасброски равны модификатору
      saveClass: props.creature.system.savingThrows.includes(ability)
        ? 'text-toned'
        : 'text-dimmed',
    })),
  );
</script>

<template>
  <!-- Карточку на столе можно сузить: шесть плиток в ряд перестают помещаться -->
  <div class="@container">
    <div class="grid grid-cols-3 gap-1 text-center @sm:grid-cols-6">
      <div
        v-for="tile in tiles"
        :key="tile.ability"
        class="flex min-w-0 flex-col items-center rounded-md bg-elevated/40 px-0.5 py-1.5"
      >
        <span
          class="text-xs font-bold tracking-wide text-toned uppercase select-none"
          :title="tile.label"
        >
          {{ tile.shortLabel }}
        </span>

        <span class="text-base font-bold text-highlighted tabular-nums">
          {{ tile.score }}
        </span>

        <StatBlockRollButton
          :label="tile.modifier"
          :hint="`${CREATURE_STAT_BLOCK_LABELS.rollCheck}, ${tile.label}`"
          @roll="emit('check', tile.ability)"
        />

        <span
          class="mt-0.5 text-xs"
          :class="tile.saveClass"
        >
          {{ CREATURE_STAT_BLOCK_LABELS.savePrefix }}
          <StatBlockRollButton
            :label="tile.save"
            :hint="`${CREATURE_STAT_BLOCK_LABELS.rollSave}, ${tile.label}`"
            @roll="emit('save', tile.ability)"
          />
        </span>
      </div>
    </div>
  </div>
</template>
