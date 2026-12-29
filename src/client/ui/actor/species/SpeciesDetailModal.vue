<script setup lang="ts">
  import type {
    ActiveEffect,
    DamageDefenseKind,
    SpeciesDefinition,
    SpeciesFeatureChoice,
  } from '@vtt/shared/system/dnd.js';

  import { computed } from 'vue';

  import ItemDescriptionRenderer from '@/shared_ui/components/ItemDescriptionRenderer.vue';
  import { useChatStore } from '@/stores/chatStore';
  import {
    DAMAGE_DEFENSE_KIND_LABELS,
    DAMAGE_TYPE_LABELS,
    formatSpeciesSizeWithHeight,
    getConditionEntry,
    getLanguageLabel,
  } from '@vtt/shared/system/dnd.js';

  import { useSpeciesCatalog } from '../../../composables/useSpeciesCatalog';
  import { copySpeciesToWorkshop } from '../../../composables/workshopCopy';
  import { useWorldDistance } from '../../../composables/worldDistance';
  import {
    DETAIL_COLUMN_CLASS,
    DETAIL_KINDS,
    DETAIL_TABS_UI,
    DetailCard,
    DetailSection,
    DetailStat,
    DetailStats,
    DetailWindow,
  } from '../../detail';
  import SystemTabs from '../../tabs/SystemTabs.vue';
  import { WindowHeaderButton } from '../../window';
  import {
    COPY_TO_ITEMS_LABEL,
    CREATURE_SIZE_LABELS,
    CREATURE_TYPE_LABELS,
    FORM_FIELD_LABELS,
    GRANT_FIELD_LABELS,
    GRANT_SECTION_LABELS,
    SELECT_FOR_ACTOR_LABEL,
    SPECIES_DETAIL_LABELS,
    SPECIES_FORM_LABELS,
  } from '../constants';
  import ItemEffectsView from '../ItemEffectsView.vue';
  import SourceBadge from '../SourceBadge.vue';
  import { formatLevelBadge } from '../utils/formatLevelBadge';
  import { formatSpeciesSpeeds } from '../utils/formatSpeciesSpeeds';

  const props = defineProps<{
    open: boolean;
    speciesDefinition: SpeciesDefinition | null;
    zIndex?: number;
    positionOffset?: number;
    /** Показать кнопку «Выбрать» (окно открыто из выбора вида для персонажа) */
    showSelectButton?: boolean;
    /**
     * Показать кнопки копирования в «Мастерскую» — у вида и у каждого его
     * подвида (окно открыто из компендиума)
     */
    showCopyButton?: boolean;
    /** Пак записи; пусто — не известен, подвиды берутся из первого пака с ней */
    packId?: string;
  }>();

  const { measure, formatRulesFeet } = useWorldDistance();

  const emit = defineEmits<{
    'update:open': [value: boolean];
    'bring-to-front': [];
    /** Вид копируют в «Мастерскую» */
    'copy': [];
    /** Запись выбрана для листа персонажа */
    'select': [];
  }>();

  /** Подвид открывается этим же окном, но в шапке назван подвидом */
  const kind = computed(() =>
    props.speciesDefinition?.parentKey
      ? DETAIL_KINDS.subspecies
      : DETAIL_KINDS.species,
  );

  const displayType = computed(() => {
    if (!props.speciesDefinition) {
      return '';
    }

    const creatureType = props.speciesDefinition.creatureType;

    return CREATURE_TYPE_LABELS[creatureType] || creatureType;
  });

  const displaySize = computed(() => {
    if (!props.speciesDefinition) {
      return '';
    }

    const heights = props.speciesDefinition.heights;

    return props.speciesDefinition.size
      .map((sizeValue) =>
        formatSpeciesSizeWithHeight(
          CREATURE_SIZE_LABELS[sizeValue] || sizeValue,
          heights?.[sizeValue],
          measure.value,
        ),
      )
      .join(SPECIES_DETAIL_LABELS.sizeSeparator);
  });

  const speedDisplay = computed(() =>
    props.speciesDefinition
      ? formatSpeciesSpeeds(props.speciesDefinition.speed, measure.value)
      : '',
  );

  // Информационные гранты (доп. способности)
  const infoGrants = computed(() => {
    if (!props.speciesDefinition) {
      return [];
    }

    const grants: { title: string; desc: string }[] = [];

    (props.speciesDefinition.grants ?? []).forEach((grant) => {
      if (grant.type === 'darkvision') {
        grants.push({
          title: SPECIES_DETAIL_LABELS.darkvision,
          desc: formatRulesFeet(grant.range, SPECIES_DETAIL_LABELS.speedUnit),
        });
      } else if (grant.type === 'damageDefense') {
        const typesByKind = new Map<DamageDefenseKind, string[]>();

        for (const entry of grant.entries) {
          const list = typesByKind.get(entry.kind) ?? [];

          list.push(DAMAGE_TYPE_LABELS[entry.damageType] ?? entry.damageType);
          typesByKind.set(entry.kind, list);
        }

        for (const [kind, types] of typesByKind) {
          grants.push({
            title: DAMAGE_DEFENSE_KIND_LABELS[kind],
            desc: types.join(', '),
          });
        }
      } else if (grant.type === 'conditionImmunity') {
        if (grant.conditions.length > 0) {
          grants.push({
            title: GRANT_FIELD_LABELS.conditionImmunities,
            desc: grant.conditions
              .map((key) => getConditionEntry(key)?.nameRu ?? key)
              .join(', '),
          });
        }
      } else if (
        grant.type === 'language'
        && (!grant.choices || grant.choices.count === 0)
      ) {
        if (grant.items.length > 0) {
          grants.push({
            title: GRANT_SECTION_LABELS.languages,
            desc: grant.items.map(getLanguageLabel).join(', '),
          });
        }
      } else if (
        grant.type === 'weaponProficiency'
        && (!grant.choices || grant.choices.count === 0)
      ) {
        if (grant.items.length > 0) {
          grants.push({
            title: GRANT_SECTION_LABELS.weapons,
            desc: grant.items.join(', '),
          });
        }
      } else if (
        grant.type === 'armorProficiency'
        && (!grant.choices || grant.choices.count === 0)
      ) {
        if (grant.items.length > 0) {
          grants.push({
            title: GRANT_SECTION_LABELS.equipment,
            desc: grant.items.join(', '),
          });
        }
      } else if (
        grant.type === 'toolProficiency'
        && (!grant.choices || grant.choices.count === 0)
      ) {
        if (grant.items.length > 0) {
          grants.push({
            title: GRANT_SECTION_LABELS.tools,
            desc: grant.items.join(', '),
          });
        }
      }
    });

    return grants;
  });

  /**
   * Подвиды вида: особенности, у которых есть варианты на выбор (`choices`).
   * Каждая группа — это одна особенность-«развилка» (напр. «Наследие
   * драконорождённого») со списком своих вариантов-подвидов и тем, что они дают.
   */
  const subspeciesGroups = computed<
    Array<{ featureName: string; choices: SpeciesFeatureChoice[] }>
  >(() => {
    if (!props.speciesDefinition) {
      return [];
    }

    return props.speciesDefinition.features
      .filter((feature) => feature.choices && feature.choices.length > 0)
      .map((feature) => ({
        featureName: feature.name,
        choices: feature.choices ?? [],
      }));
  });

  const speciesCatalog = useSpeciesCatalog();
  const chatStore = useChatStore();

  /**
   * Подвиды отдельными записями (как на сайте TTG Club): из того же
   * компендиума, что и вид, и скопированные в мир. У самого подвида своих
   * подвидов нет.
   */
  const subspeciesRecords = computed<SpeciesDefinition[]>(() => {
    const definition = props.speciesDefinition;

    if (!definition || definition.parentKey) {
      return [];
    }

    return speciesCatalog.subspeciesOf({
      key: definition.key,
      packId: props.packId,
    });
  });

  const hasSubspecies = computed(
    () =>
      subspeciesGroups.value.length > 0 || subspeciesRecords.value.length > 0,
  );

  /**
   * Копирует один подвид в «Мастерскую»: копия остаётся подвидом этого вида и
   * помнит его компендиум.
   *
   * @param record - подвид показанного вида
   */
  function copySubspecies(record: SpeciesDefinition): void {
    copySpeciesToWorkshop(chatStore.getSocket(), record, props.packId);
  }

  /**
   * Краткие подписи защит подвида (сопротивления/иммунитеты/уязвимости и
   * иммунитеты к состояниям) — для бейджей в карточке варианта.
   *
   * @param choice - вариант (подвид)
   */
  function choiceDefenseBadges(choice: SpeciesFeatureChoice): string[] {
    const badges: string[] = [];

    for (const entry of choice.damageDefenses ?? []) {
      const damageLabel =
        DAMAGE_TYPE_LABELS[entry.damageType] ?? entry.damageType;

      badges.push(`${DAMAGE_DEFENSE_KIND_LABELS[entry.kind]}: ${damageLabel}`);
    }

    for (const conditionKey of choice.conditionImmunities ?? []) {
      const name = getConditionEntry(conditionKey)?.nameRu ?? conditionKey;

      badges.push(`${SPECIES_DETAIL_LABELS.immunityPrefix}${name}`);
    }

    return badges;
  }

  const hasFeatures = computed(
    () =>
      !!props.speciesDefinition?.features
      && props.speciesDefinition.features.length > 0,
  );

  /**
   * Эффекты вида и его умений одним списком.
   *
   * Вкладка появляется, только когда эффекты есть: у большинства видов их нет, и
   * пустая вкладка была бы шумом в каждом окне.
   */
  const effects = computed<ActiveEffect[]>(() => {
    const definition = props.speciesDefinition;

    if (!definition) {
      return [];
    }

    const collected = [...(definition.activeEffects ?? [])];

    for (const feature of definition.features ?? []) {
      collected.push(...(feature.activeEffects ?? []));
    }

    return collected;
  });

  const tabItems = computed(() => {
    const items: { label: string; slot: string }[] = [
      { label: SPECIES_DETAIL_LABELS.tabGeneral, slot: 'general' },
    ];

    if (hasFeatures.value) {
      items.push({ label: GRANT_SECTION_LABELS.features, slot: 'features' });
    }

    if (hasSubspecies.value) {
      items.push({
        label: SPECIES_DETAIL_LABELS.tabSubspecies,
        slot: 'subspecies',
      });
    }

    if (effects.value.length > 0) {
      items.push({ label: SPECIES_FORM_LABELS.tabEffects, slot: 'effects' });
    }

    return items;
  });

  /**
   * Значок уровня особенности. У доступной с первого уровня его нет: такие
   * особенности есть у вида сразу, и значок ничего не сообщал бы.
   *
   * @param level - уровень получения особенности
   * @returns подпись значка либо `undefined`
   */
  function getFeatureLevelBadge(level: number | undefined): string | undefined {
    return level && level > 1 ? formatLevelBadge(level) : undefined;
  }
</script>

<template>
  <DetailWindow
    :open="open"
    :title="speciesDefinition?.name ?? SPECIES_DETAIL_LABELS.fallbackTitle"
    :subtitle="speciesDefinition?.nameEn || undefined"
    :kind="kind"
    persist-key="SpeciesDetailModal"
    :source-key="speciesDefinition?.sourceKey"
    :source="speciesDefinition?.source"
    :is-srd="speciesDefinition?.isSRD !== false"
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
    </template>

    <template #default>
      <SystemTabs
        v-if="speciesDefinition"
        :items="tabItems"
        :class="DETAIL_COLUMN_CLASS"
        :ui="DETAIL_TABS_UI"
      >
        <!-- Основная часть -->
        <template #general>
          <div class="flex flex-col gap-4">
            <DetailStats>
              <DetailStat
                :label="SPECIES_DETAIL_LABELS.type"
                :value="displayType"
              />

              <DetailStat
                :label="SPECIES_DETAIL_LABELS.size"
                :value="displaySize"
              />

              <DetailStat
                :label="SPECIES_DETAIL_LABELS.speed"
                :value="speedDisplay"
              />

              <DetailStat
                v-for="(grant, index) in infoGrants"
                :key="index"
                :label="grant.title"
                :value="grant.desc"
              />
            </DetailStats>

            <DetailSection
              v-if="speciesDefinition.description"
              :title="FORM_FIELD_LABELS.description"
            >
              <ItemDescriptionRenderer
                :content="speciesDefinition.description"
              />
            </DetailSection>
          </div>
        </template>

        <!-- Особенности -->
        <template
          v-if="hasFeatures"
          #features
        >
          <div class="flex flex-col gap-2">
            <DetailCard
              v-for="feature in speciesDefinition.features"
              :key="feature.key"
              :title="feature.name"
              :level="getFeatureLevelBadge(feature.level)"
            >
              <ItemDescriptionRenderer :content="feature.description" />

              <div
                v-if="feature.choices && feature.choices.length > 0"
                class="mt-3 border-t border-default/50 pt-2 text-xs text-muted"
              >
                <span class="font-medium text-toned">
                  {{ SPECIES_DETAIL_LABELS.subspeciesPrefix }}
                </span>
                {{ feature.choices.map((option) => option.name).join(', ') }}
              </div>
            </DetailCard>
          </div>
        </template>

        <!-- Подвиды -->
        <template
          v-if="hasSubspecies"
          #subspecies
        >
          <div class="flex flex-col gap-5">
            <!-- Подвиды отдельными записями -->
            <div
              v-if="subspeciesRecords.length > 0"
              class="flex flex-col gap-2"
            >
              <DetailCard
                v-for="record in subspeciesRecords"
                :key="record.key"
                :title="record.name"
                :subtitle="record.nameEn"
              >
                <template #badges>
                  <SourceBadge
                    :source-key="record.sourceKey"
                    :source="record.source"
                  />
                </template>

                <template
                  v-if="showCopyButton"
                  #actions
                >
                  <UTooltip :text="SPECIES_DETAIL_LABELS.copySubspecies">
                    <UButton
                      icon="tabler:copy"
                      size="xs"
                      color="primary"
                      variant="ghost"
                      class="shrink-0"
                      :aria-label="SPECIES_DETAIL_LABELS.copySubspecies"
                      @click.left.exact.prevent="copySubspecies(record)"
                    />
                  </UTooltip>
                </template>

                <ItemDescriptionRenderer
                  v-if="record.description"
                  :content="record.description"
                />
              </DetailCard>
            </div>

            <DetailSection
              v-for="group in subspeciesGroups"
              :key="group.featureName"
              :title="group.featureName"
            >
              <DetailCard
                v-for="choice in group.choices"
                :key="choice.key"
                :title="choice.name"
              >
                <ItemDescriptionRenderer
                  v-if="choice.description"
                  :content="choice.description"
                />

                <!-- Защиты подвида (сопротивления/иммунитеты/уязвимости) -->
                <div
                  v-if="choiceDefenseBadges(choice).length > 0"
                  class="mt-2 flex flex-wrap gap-1.5"
                >
                  <UBadge
                    v-for="badge in choiceDefenseBadges(choice)"
                    :key="badge"
                    color="warning"
                    variant="subtle"
                    size="sm"
                  >
                    {{ badge }}
                  </UBadge>
                </div>

                <!-- Что даёт подвид -->
                <div
                  v-if="choice.features && choice.features.length > 0"
                  class="mt-3 flex flex-col gap-2 border-t border-default/50 pt-3"
                >
                  <DetailCard
                    v-for="subFeature in choice.features"
                    :key="subFeature.key"
                    :title="subFeature.name"
                    :level="formatLevelBadge(subFeature.level ?? 1)"
                  >
                    <ItemDescriptionRenderer
                      :content="subFeature.description"
                    />

                    <!-- Заклинания, выдаваемые подвидом -->
                    <div
                      v-if="
                        subFeature.grantedSpells
                        && subFeature.grantedSpells.length > 0
                      "
                      class="mt-2 flex flex-wrap gap-1.5"
                    >
                      <UBadge
                        v-for="grantedSpell in subFeature.grantedSpells"
                        :key="grantedSpell.name"
                        color="primary"
                        variant="subtle"
                        size="sm"
                        class="gap-1"
                      >
                        <UIcon
                          :name="DETAIL_KINDS.spell.icon"
                          class="size-3 opacity-60"
                        />
                        {{ grantedSpell.name }}
                      </UBadge>
                    </div>
                  </DetailCard>
                </div>
              </DetailCard>
            </DetailSection>
          </div>
        </template>

        <!-- Эффекты — только просмотр: их правит форма вида -->
        <template #effects>
          <ItemEffectsView
            :effects="effects"
            :owner-name="speciesDefinition?.name"
          />
        </template>
      </SystemTabs>
    </template>
  </DetailWindow>
</template>
