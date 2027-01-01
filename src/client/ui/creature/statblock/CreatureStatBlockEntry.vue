<script setup lang="ts">
  /**
   * Запись статблока: название, боевые числа и текст. Нажатие на название
   * совершает действие целиком — с целью, попаданием и эффектами, как с листа;
   * нажатие на урон бросает один урон.
   */
  import type {
    CreatureAction,
    CreatureActionSectionKey,
    DnDCreature,
  } from '@vtt/shared/system/dnd.js';

  import type { SheetRowStat } from '../../actor/sheetRowTypes';

  import { computed } from 'vue';

  import ItemDescriptionRenderer from '@/shared_ui/components/ItemDescriptionRenderer.vue';
  import {
    getActionDescriptionMarkdown,
    resolveActionLimit,
  } from '@vtt/shared/system/dnd.js';

  import { refuseAction } from '../../../composables/actionRefusal';
  import {
    readLimitedTargetState,
    resolveActionLimitTarget,
  } from '../../../composables/creatureActionLimit';
  import {
    startCreatureAction,
    startCreatureActionDamageRoll,
  } from '../../../composables/creatureActionRoll';
  import { SHEET_ROW_DAMAGE_STAT_KEY } from '../../actor/constants';
  import { useCreatureActionView } from '../composables/useCreatureActionView';
  import { describeActionLimitBadge } from '../constants';
  import {
    canUseCreatureAction,
    getCreatureActionUseLabel,
    shareCreatureAction,
  } from '../utils/creatureActionUse';
  import StatBlockRollButton from './StatBlockRollButton.vue';

  const props = defineProps<{
    creature: DnDCreature;
    action: CreatureAction;
    /** Раздел статблока: от него зависит трата хода; у особенностей его нет */
    section?: CreatureActionSectionKey;
  }>();

  const { getActionStats } = useCreatureActionView();

  const canUse = computed(() =>
    canUseCreatureAction(props.action, props.section),
  );

  const useHint = computed(
    () => `${getCreatureActionUseLabel(props.action)}: ${props.action.name}`,
  );

  const rollStats = computed(() => getActionStats(props.action, canUse.value));

  const description = computed(() =>
    getActionDescriptionMarkdown(props.action),
  );

  /** Перезарядка или «раз в N ходов»; нет ограничения — значка нет */
  const limitBadge = computed(() =>
    describeActionLimitBadge(resolveActionLimit(props.action)),
  );

  /** Потраченная запись выделяет свой значок ограничения */
  const limitBadgeColor = computed(() =>
    readLimitedTargetState(
      props.creature,
      resolveActionLimitTarget(props.action),
    ).status === 'ready'
      ? 'neutral'
      : 'warning',
  );

  /** Вход действия: отказ — уведомлением, запись без броска — карточкой в чат */
  const actionPort = computed(() => ({
    creatureId: props.creature.id,
    section: props.section,
    refuse: refuseAction,
    announce: (action: CreatureAction) =>
      shareCreatureAction(action, props.section === undefined),
  }));

  /** Совершает действие */
  function handleUse(): void {
    startCreatureAction(props.action, actionPort.value);
  }

  /**
   * Бросок с числа: урон катит только урон, остальное совершает запись.
   *
   * @param stat - нажатое число
   */
  function handleStatRoll(stat: SheetRowStat): void {
    if (stat.key === SHEET_ROW_DAMAGE_STAT_KEY) {
      startCreatureActionDamageRoll(props.action, actionPort.value);

      return;
    }

    handleUse();
  }
</script>

<template>
  <div class="flex flex-col gap-0.5">
    <div class="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
      <button
        v-if="canUse"
        type="button"
        class="cursor-pointer text-left font-bold text-highlighted transition-colors hover:text-primary focus-visible:text-primary"
        :title="useHint"
        :aria-label="useHint"
        @click.left.exact.prevent="handleUse"
      >
        {{ action.name }}
      </button>

      <span
        v-else
        class="font-bold text-highlighted"
      >
        {{ action.name }}
      </span>

      <UBadge
        v-if="limitBadge"
        :label="limitBadge.label"
        :title="limitBadge.hint"
        :color="limitBadgeColor"
        variant="subtle"
        size="sm"
      />

      <span
        v-for="stat in rollStats"
        :key="stat.key"
        class="text-xs text-muted"
      >
        {{ stat.label }}
        <StatBlockRollButton
          v-if="stat.rollable"
          :label="stat.value"
          :hint="stat.tooltip ?? stat.label"
          @roll="handleStatRoll(stat)"
        />

        <span
          v-else
          class="font-semibold text-default"
        >
          {{ stat.value }}
        </span>
      </span>
    </div>

    <ItemDescriptionRenderer
      v-if="description"
      :content="description"
      class="md-content--compact text-sm"
    />
  </div>
</template>
