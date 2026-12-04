<script setup lang="ts">
  import type {
    CreatureSpellIgnoredComponents,
    SpellComponents,
  } from '@vtt/shared/system/dnd.js';

  import { computed } from 'vue';

  import { SPELL_ROW_TOOLTIP_UI } from './constants';
  import { listSpellComponentBadges } from './utils/spellRowDetails';

  interface Props {
    /** Компоненты заклинания */
    components: SpellComponents;
    /** Компоненты, которые блок существа не требует, — их значков нет */
    ignored?: CreatureSpellIgnoredComponents;
  }

  const props = withDefaults(defineProps<Props>(), {
    ignored: undefined,
  });

  const badges = computed(() =>
    listSpellComponentBadges(props.components, props.ignored),
  );
</script>

<template>
  <!-- Значки компонентов — те же плашки, что «К» у концентрации: буква, а
    расшифровка (у «М» — что нужно и сколько стоит) в подсказке -->
  <UTooltip
    v-for="badge in badges"
    :key="badge.key"
    :ui="SPELL_ROW_TOOLTIP_UI"
  >
    <UBadge
      color="neutral"
      variant="subtle"
      size="sm"
      class="relative z-10 shrink-0"
    >
      {{ badge.label }}
    </UBadge>

    <!-- Подсказка текстом слота: у `text` она режется в одну строку, а
      материальный компонент бывает длинным -->
    <template #content>
      <span class="whitespace-normal">{{ badge.hint }}</span>
    </template>
  </UTooltip>
</template>
