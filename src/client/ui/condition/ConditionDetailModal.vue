<!--
  Карточка состояния: значок и названия в шапке, описание и вкладка «Эффекты» с разбором
  того, что состояние накладывает, пока висит на сущности.

  Вкладки те же, что у карточек предметов (`ItemDetailTabs`): состояние читают
  там же, где оружие и заклинания, и разнобой в карточках был бы заметен.
-->
<script setup lang="ts">
  import type { DnDGameItem } from '@vtt/shared/system/dnd.js';

  import { computed } from 'vue';

  import ItemDescriptionRenderer from '@/shared_ui/components/ItemDescriptionRenderer.vue';
  import {
    DEFAULT_CONDITION_ICON,
    readConditionSystemData,
  } from '@vtt/shared/system/dnd.js';

  import ItemDetailTabs from '../actor/ItemDetailTabs.vue';
  import ItemEffectsView from '../actor/ItemEffectsView.vue';
  import { DETAIL_KINDS, DetailWindow } from '../detail';
  import ConditionBadge from './ConditionBadge.vue';
  import { CONDITION_DETAIL_LABELS } from './conditionConsts';

  const props = defineProps<{
    /** Открыто ли окно */
    open: boolean;
    /** Состояние для показа */
    item: DnDGameItem | null;
    /** Скрытые пропсы менеджера окон — чтобы не было предупреждений */
    modalId?: string;
    savedPosition?: unknown;
    savedSize?: unknown;
    /** Z-index окна (управляется менеджером окон) */
    zIndex?: number;
  }>();

  const emit = defineEmits<{
    'update:open': [value: boolean];
    'bring-to-front': [];
  }>();

  const icon = computed(
    () => readConditionSystemData(props.item)?.icon ?? DEFAULT_CONDITION_ICON,
  );

  const effects = computed(() => props.item?.activeEffects ?? []);
</script>

<template>
  <DetailWindow
    :open="open"
    :title="item?.name ?? DETAIL_KINDS.condition.label"
    :subtitle="item?.nameEn || undefined"
    :kind="DETAIL_KINDS.condition"
    persist-key="ConditionDetailModal"
    :source-key="item?.sourceKey"
    :source="item?.source"
    :is-srd="item?.isSRD"
    :initial-width="480"
    :min-width="320"
    :min-height="240"
    :z-index="zIndex"
    @update:open="emit('update:open', $event)"
    @bring-to-front="emit('bring-to-front')"
  >
    <template
      v-if="item"
      #image
    >
      <div
        class="flex size-12 shrink-0 items-center justify-center rounded-lg border border-primary/25 bg-elevated/30 text-primary"
      >
        <ConditionBadge
          :icon="icon"
          :image="item.image"
          :size="28"
        />
      </div>
    </template>

    <template #default>
      <ItemDetailTabs v-if="item">
        <template #general>
          <ItemDescriptionRenderer
            v-if="item.description"
            :content="item.description"
          />
        </template>

        <!-- Вкладка «Эффекты»: разбор эффекта состояния -->
        <template #effects>
          <ItemEffectsView
            v-if="effects.length > 0"
            :effects="effects"
            :owner-name="item.name"
          />

          <p
            v-else
            class="text-sm text-dimmed"
          >
            {{ CONDITION_DETAIL_LABELS.noEffect }}
          </p>
        </template>
      </ItemDetailTabs>
    </template>
  </DetailWindow>
</template>
