<script setup lang="ts">
  import type { Spell } from '@vtt/shared/system/dnd.js';

  import { computed } from 'vue';

  import {
    collectDamagePartKinds,
    getSpellDamageParts,
  } from '@vtt/shared/system/dnd.js';

  import {
    formatDamageKindLabels,
    useDamageTypeLabel,
  } from '../../composables/damageTypeChoice';
  import {
    ACTOR_SPELLS_TAB_LABELS,
    SPELL_ROW_DETAIL_LABELS,
    SPELL_ROW_TOOLTIP_UI,
  } from './constants';
  import {
    describeSpellRowCastingTimeHint,
    formatSpellRowCastingTime,
  } from './utils/spellRowDetails';

  /** Кусок подписи: текст и, если он сокращён, полная подсказка */
  interface SubtitlePart {
    key: 'lead' | 'damage' | 'castingTime';
    text: string;
    hint: string;
  }

  interface Props {
    /** Заклинание строки */
    spell: Spell;
    /** Начало подписи — школа магии (у существа ещё и оговорка статблока) */
    lead?: string;
  }

  const props = withDefaults(defineProps<Props>(), {
    lead: '',
  });

  const getDamageTypeLabel = useDamageTypeLabel();

  /**
   * Всё, что наносит заклинание, по-русски: типы, «на выбор», лечение. Ступень
   * заговора на типы не влияет — берутся части записи, без уровня владельца
   */
  const damageLabels = computed(() =>
    formatDamageKindLabels(
      collectDamagePartKinds(getSpellDamageParts(props.spell)),
      getDamageTypeLabel,
      ACTOR_SPELLS_TAB_LABELS.healing,
    ),
  );

  /**
   * Несколько типов в узкую строку не влезают: называем первый, остальные —
   * «и другие» с полным списком в подсказке.
   */
  const damageText = computed(() => {
    const [first] = damageLabels.value;

    if (!first) {
      return '';
    }

    return damageLabels.value.length > 1
      ? `${first}${SPELL_ROW_DETAIL_LABELS.moreDamageTypes}`
      : first;
  });

  const damageHint = computed(() =>
    damageLabels.value.length > 1
      ? `${SPELL_ROW_DETAIL_LABELS.damageTypesHint}: ${damageLabels.value.join(SPELL_ROW_DETAIL_LABELS.listSeparator)}`
      : '',
  );

  /** Куски подписи по порядку: школа, урон, время накладывания */
  const parts = computed<SubtitlePart[]>(() => {
    const candidates: SubtitlePart[] = [
      { key: 'lead', text: props.lead, hint: '' },
      { key: 'damage', text: damageText.value, hint: damageHint.value },
      {
        key: 'castingTime',
        text: formatSpellRowCastingTime(props.spell),
        hint: describeSpellRowCastingTimeHint(props.spell),
      },
    ];

    return candidates.filter((part) => part.text.length > 0);
  });

  const separator = SPELL_ROW_DETAIL_LABELS.separator;
</script>

<template>
  <span
    v-if="parts.length"
    class="text-xs wrap-break-word text-dimmed @xl:truncate"
  >
    <template
      v-for="(part, index) in parts"
      :key="part.key"
    >
      <span
        v-if="index > 0"
        aria-hidden="true"
        >{{ separator }}</span
      >

      <!-- Сокращённый кусок стоит над подложкой строки: иначе подсказка не
        поймает курсор -->
      <UTooltip
        v-if="part.hint"
        :ui="SPELL_ROW_TOOLTIP_UI"
      >
        <span class="relative z-10">{{ part.text }}</span>

        <template #content>
          <span class="whitespace-normal">{{ part.hint }}</span>
        </template>
      </UTooltip>

      <span v-else>{{ part.text }}</span>
    </template>
  </span>
</template>
