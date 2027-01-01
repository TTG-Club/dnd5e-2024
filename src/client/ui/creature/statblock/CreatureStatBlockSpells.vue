<script setup lang="ts">
  /**
   * Заклинания статблока: блоки со своими числами, группы по частоте и
   * названия. Название открывает карточку заклинания, оттуда его и сотворяют.
   */
  import type {
    CreatureSpellPlacement,
    DnDCreature,
    Spell,
  } from '@vtt/shared/system/dnd.js';

  import { computed } from 'vue';

  import { useModalManager } from '@/shared_ui/composables/useModalManager';
  import {
    calculateCreatureSpellBlockNumbers,
    ensureCreatureSpellsInBlocks,
    hasCreatureSpellGroupUsesLeft,
  } from '@vtt/shared/system/dnd.js';

  import { refuseSpellCast } from '../../../composables/actionRefusal';
  import {
    createCreatureSpellCasterPort,
    startCreatureSpellCast,
  } from '../../../composables/creatureSpellCast';
  import { GRANT_SECTION_LABELS } from '../../actor/constants';
  import { formatSignedNumber } from '../../actor/utils/formatSignedNumber';
  import {
    CREATURE_SPELL_BLOCKS_LABELS,
    CREATURE_STAT_BLOCK_LABELS,
    CREATURE_STAT_BLOCK_LIST_SEPARATOR,
    getCreatureSpellGroupLabel,
  } from '../constants';
  import StatBlockHeading from './StatBlockHeading.vue';

  const props = defineProps<{
    creature: DnDCreature;
  }>();

  const { openModal } = useModalManager();

  const blockViews = computed(() => {
    const spells = props.creature.spells ?? [];
    const spellsById = new Map(spells.map((spell) => [spell.id, spell]));

    return ensureCreatureSpellsInBlocks(
      spells,
      props.creature.system.spellcastingBlocks ?? [],
    ).map((block) => {
      const numbers = calculateCreatureSpellBlockNumbers(props.creature, block);

      const numberLabels = [
        numbers.saveDC === undefined
          ? ''
          : `${CREATURE_STAT_BLOCK_LABELS.spellSaveDC} ${numbers.saveDC}`,
        numbers.attackBonus === undefined
          ? ''
          : `${CREATURE_STAT_BLOCK_LABELS.spellAttack} ${formatSignedNumber(numbers.attackBonus)}`,
      ];

      return {
        id: block.id,
        title: block.name || CREATURE_SPELL_BLOCKS_LABELS.unnamedBlock,
        numbers: numberLabels
          .filter(Boolean)
          .join(CREATURE_STAT_BLOCK_LIST_SEPARATOR),
        groups: block.groups
          .map((group) => ({
            id: group.id,
            label: getCreatureSpellGroupLabel(group),
            groupClass: hasCreatureSpellGroupUsesLeft(group)
              ? ''
              : 'opacity-60',
            spells: group.spells.flatMap((spellRef) => {
              const spell = spellsById.get(spellRef.spellId);

              return spell
                ? [{ spell, placement: { block, group, ref: spellRef } }]
                : [];
            }),
          }))
          .filter((group) => group.spells.length > 0),
      };
    });
  });

  const hasSpells = computed(() =>
    blockViews.value.some((block) => block.groups.length > 0),
  );

  /**
   * Открывает карточку заклинания с кнопкой сотворения.
   *
   * @param spell - заклинание существа
   * @param placement - группа, из которой его сотворят
   */
  function openSpell(spell: Spell, placement: CreatureSpellPlacement): void {
    const creatureId = props.creature.id;

    openModal('SpellDetailModal', {
      spell,
      showCastButton: true,
      onCast: () =>
        startCreatureSpellCast(
          spell,
          placement,
          createCreatureSpellCasterPort(creatureId, refuseSpellCast),
        ),
    });
  }
</script>

<template>
  <section
    v-if="hasSpells"
    class="flex flex-col gap-2"
  >
    <StatBlockHeading :title="GRANT_SECTION_LABELS.spells" />

    <div
      v-for="block in blockViews"
      :key="block.id"
      class="flex flex-col gap-0.5"
    >
      <div class="flex flex-wrap items-baseline gap-x-2">
        <span class="font-bold text-highlighted">{{ block.title }}</span>

        <span class="text-xs text-muted">{{ block.numbers }}</span>
      </div>

      <div
        v-for="group in block.groups"
        :key="group.id"
        class="leading-relaxed"
        :class="group.groupClass"
      >
        <span class="mr-1 text-muted">{{ group.label }}:</span>

        <button
          v-for="entry in group.spells"
          :key="entry.spell.id"
          type="button"
          class="mr-2 cursor-pointer text-primary transition-colors hover:text-highlighted focus-visible:text-highlighted"
          :title="CREATURE_STAT_BLOCK_LABELS.openSpell"
          @click.left.exact.prevent="openSpell(entry.spell, entry.placement)"
        >
          {{ entry.spell.name }}
        </button>
      </div>
    </div>
  </section>
</template>
