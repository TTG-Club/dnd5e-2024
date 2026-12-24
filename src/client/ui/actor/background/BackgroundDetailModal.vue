<script setup lang="ts">
  import type {
    BackgroundDefinition,
    Feature,
  } from '@vtt/shared/system/dnd.js';

  import { computed } from 'vue';

  import { loadCompendiumKind } from '@/core/compendiumDataClient';
  import ItemDescriptionRenderer from '@/shared_ui/components/ItemDescriptionRenderer.vue';
  import { useChatStore } from '@/stores/chatStore';
  import {
    ABILITY_LABELS,
    buildFeatGrantsSummary,
    SKILLS_LABELS,
    toolProficiencyLabel,
  } from '@vtt/shared/system/dnd.js';

  import { useFeatModal } from '../../../composables/useFeatModal';
  import { useWorldDistance } from '../../../composables/worldDistance';
  import {
    DETAIL_KINDS,
    DetailSection,
    DetailStat,
    DetailStats,
    DetailWindow,
  } from '../../detail';
  import { ShareToChatHeaderButton, WindowHeaderButton } from '../../window';
  import {
    BACKGROUND_DETAIL_LABELS,
    COPY_TO_ITEMS_LABEL,
    FORM_FIELD_LABELS,
    GRANT_SECTION_LABELS,
    SELECT_FOR_ACTOR_LABEL,
  } from '../constants';
  import ItemDetailTabs from '../ItemDetailTabs.vue';
  import ItemEffectsView from '../ItemEffectsView.vue';

  const props = defineProps<{
    open: boolean;
    backgroundDefinition?: BackgroundDefinition | null;
    item?: BackgroundDefinition | null;
    zIndex?: number;
    positionOffset?: number;
    showCopyButton?: boolean;
    /**
     * Показать кнопку «Выбрать» (окно открыто из выбора предыстории для
     * персонажа)
     */
    showSelectButton?: boolean;
  }>();

  const { measure } = useWorldDistance();

  const data = computed(() => props.item ?? props.backgroundDefinition);

  const emit = defineEmits<{
    'update:open': [value: boolean];
    'bring-to-front': [];
    'copy': [];
    /** Запись выбрана для листа персонажа */
    'select': [];
  }>();

  /** Список характеристик с русскими названиями */
  const abilitiesDisplay = computed(() => {
    if (!data.value?.abilityGrant?.abilities) {
      return '';
    }

    return data.value.abilityGrant.abilities
      .map((ability) => ABILITY_LABELS[ability] || ability)
      .join(', ');
  });

  /** Список навыков с русскими названиями */
  const skillsDisplay = computed(() => {
    if (!data.value?.skillGrant?.skills) {
      return '';
    }

    return data.value.skillGrant.skills
      .map((skill) => SKILLS_LABELS[skill] || skill)
      .join(', ');
  });

  /** Строка инструментов */
  const toolsDisplay = computed(() => {
    if (!data.value?.toolGrant) {
      return '';
    }

    let toolsStr = (data.value.toolGrant.items || [])
      .map((tool) => toolProficiencyLabel(tool))
      .join(', ');

    if (data.value.toolGrant.choices?.count) {
      if (toolsStr) {
        toolsStr += BACKGROUND_DETAIL_LABELS.listAnd;
      }

      toolsStr += `${data.value.toolGrant.choices.count}${BACKGROUND_DETAIL_LABELS.toolChoiceSuffix}`;
    }

    return toolsStr;
  });

  /**
   * Авто-сводка расширenных даров (владения/защиты/языки/тёмное зрение/
   * заклинания/эффекты) из `featData`+`activeEffects`. Пусто — блок скрыт.
   */
  const grantsSummary = computed(() =>
    data.value ? buildFeatGrantsSummary(data.value, measure.value) : '',
  );

  const chatStore = useChatStore();
  const { openFeatDescription: openFeat } = useFeatModal();

  /**
   * Проверяет, что запись компендиума — черта.
   *
   * @param value - запись компендиума
   * @returns true, если запись имеет форму черты
   */
  function isFeatureEntry(value: unknown): value is Feature {
    return (
      typeof value === 'object'
      && value !== null
      && 'id' in value
      && 'name' in value
    );
  }

  async function openFeatDescription(featIdOrFallback?: string): Promise<void> {
    if (!featIdOrFallback && !data.value?.featGrant?.featId) {
      return;
    }

    const featId = data.value?.featGrant?.featId || featIdOrFallback;

    const socket = chatStore.getSocket();

    if (!socket) {
      return;
    }

    // CompendiumEntry[] расширяем до unknown[], т.к. Feature не подтип
    // CompendiumEntry и guard иначе не сузит при filter.
    const entries: unknown[] = await loadCompendiumKind(socket, 'feat');
    const feats = entries.filter(isFeatureEntry);

    const feat = feats.find((entry) => entry.id === featId);

    if (!feat) {
      return;
    }

    // Через общий просмотр черты, а не своим `openModal`: черта, открытая из
    // предыстории, — та же самая черта, и вкладки «Автоматизация»/«Эффекты» у
    // неё должны быть те же, что и на листе.
    openFeat(feat);
  }
</script>

<template>
  <DetailWindow
    :open="open"
    :title="data ? data.name : BACKGROUND_DETAIL_LABELS.fallbackTitle"
    :subtitle="data?.nameEn || undefined"
    :kind="DETAIL_KINDS.background"
    persist-key="BackgroundDetailModal"
    :source-key="data?.sourceKey"
    :source="data?.source"
    :is-srd="data?.isSRD !== false"
    :position-offset="positionOffset"
    :initial-width="720"
    :initial-height="600"
    :min-width="340"
    :min-height="400"
    :z-index="zIndex"
    @update:open="emit('update:open', $event)"
    @bring-to-front="emit('bring-to-front')"
  >
    <template #actions>
      <WindowHeaderButton
        v-if="showCopyButton"
        icon="tabler:copy"
        :label="COPY_TO_ITEMS_LABEL"
        @click="emit('copy')"
      />

      <WindowHeaderButton
        v-if="showSelectButton"
        icon="tabler:check"
        :label="SELECT_FOR_ACTOR_LABEL"
        @click="emit('select')"
      />

      <ShareToChatHeaderButton
        v-if="data"
        card-type="background"
        :title="data.name"
        :payload="JSON.stringify(data)"
      />
    </template>

    <template #default>
      <ItemDetailTabs v-if="data">
        <!-- Вкладка «Основное» — описание, дары и стартовое снаряжение -->
        <template #general>
          <div class="flex flex-col gap-4">
            <DetailStats>
              <DetailStat
                v-if="abilitiesDisplay"
                :label="BACKGROUND_DETAIL_LABELS.abilities"
                :value="abilitiesDisplay"
              />

              <DetailStat
                v-if="skillsDisplay"
                :label="GRANT_SECTION_LABELS.skills"
                :value="skillsDisplay"
              />

              <DetailStat
                v-if="toolsDisplay"
                :label="GRANT_SECTION_LABELS.tools"
                :value="toolsDisplay"
              />
            </DetailStats>

            <DetailSection
              v-if="data.description"
              :title="FORM_FIELD_LABELS.description"
            >
              <ItemDescriptionRenderer :content="data.description" />
            </DetailSection>

            <!-- Черта от предыстории -->
            <DetailSection
              v-if="data.featGrant"
              :title="BACKGROUND_DETAIL_LABELS.featTitle"
            >
              <!-- Конкретная черта -->
              <div
                v-if="data.featGrant.featId"
                class="flex items-center justify-between rounded-lg border border-default/50 bg-elevated/30 px-3 py-2"
              >
                <span class="text-sm font-medium text-highlighted">
                  {{ data.featGrant.featName }}
                  <span class="text-xs text-dimmed"
                    >({{ data.featGrant.featNameEn }})</span
                  >
                </span>

                <UButton
                  icon="tabler:info-circle"
                  color="primary"
                  variant="ghost"
                  size="2xs"
                  @click.left.exact.prevent="openFeatDescription()"
                />
              </div>

              <!-- Выбор черты -->
              <div
                v-else-if="data.featGrant.featChoices?.length"
                class="space-y-2"
              >
                <p class="text-xs text-muted">
                  {{ BACKGROUND_DETAIL_LABELS.featChoicePrefix }}
                </p>

                <div class="flex flex-wrap gap-2">
                  <UBadge
                    v-for="choice in data.featGrant.featChoices"
                    :key="choice"
                    color="neutral"
                    variant="soft"
                    class="cursor-pointer transition-colors hover:bg-accented"
                    @click.left.exact.prevent="openFeatDescription(choice)"
                  >
                    {{ choice }}
                  </UBadge>
                </div>
              </div>
            </DetailSection>

            <!-- Дополнительные дары (featData) -->
            <DetailSection
              v-if="grantsSummary"
              :title="BACKGROUND_DETAIL_LABELS.extraGrantsTitle"
            >
              <ItemDescriptionRenderer :content="grantsSummary" />
            </DetailSection>

            <!-- Стартовое снаряжение -->
            <DetailSection
              v-if="data.equipmentOptions?.length"
              :title="BACKGROUND_DETAIL_LABELS.equipmentTitle"
            >
              <ul class="flex flex-col gap-2">
                <li
                  v-for="(option, idx) in data.equipmentOptions"
                  :key="idx"
                  class="flex items-start gap-2 rounded-lg border border-default/50 bg-elevated/30 px-3 py-2"
                >
                  <div
                    class="mt-1 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-elevated text-[10px] text-muted"
                  >
                    {{
                      idx === 0
                        ? BACKGROUND_DETAIL_LABELS.equipmentOptionA
                        : BACKGROUND_DETAIL_LABELS.equipmentOptionB
                    }}
                  </div>

                  <ItemDescriptionRenderer
                    :content="option.description"
                    class="min-w-0 flex-1"
                  />
                </li>
              </ul>
            </DetailSection>
          </div>
        </template>

        <!-- Вкладка «Эффекты» — только просмотр. Вкладка стоит всегда, даже
          пустая: предыстория эффекты носит, и по отсутствию вкладки нельзя
          было бы понять, их нет или их тут не показывают -->
        <template #effects>
          <ItemEffectsView
            :effects="data.activeEffects ?? []"
            :owner-name="data.name"
          />
        </template>
      </ItemDetailTabs>
    </template>
  </DetailWindow>
</template>
