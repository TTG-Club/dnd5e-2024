<script setup lang="ts">
  import type { Spell } from '@vtt/shared/system/dnd.js';

  import { computed } from 'vue';

  import ItemDescriptionRenderer from '@/shared_ui/components/ItemDescriptionRenderer.vue';
  import {
    CASTING_TIME_LABELS,
    CLASS_KEY_LABELS,
    DURATION_UNIT_LABELS,
    getSpellDamageParts,
    getSpellProjectiles,
    RULES_DISTANCE_UNIT,
    SAVE_EFFECT_OPTIONS,
    SAVE_TYPE_LABELS,
    SPELL_SCHOOL_LABELS,
    TARGET_TYPE_LABELS,
  } from '@vtt/shared/system/dnd.js';

  import { useWorldDistance } from '../../composables/worldDistance';
  import {
    FORM_FIELD_LABELS,
    SPELL_DETAIL_LABELS,
    SPELL_LEVEL_SUFFIX,
  } from './constants';
  import DamagePartsSummary from './DamagePartsSummary.vue';
  import ItemDetailModalShell from './ItemDetailModalShell.vue';
  import ItemDetailTabs from './ItemDetailTabs.vue';
  import ItemEffectsView from './ItemEffectsView.vue';

  const props = defineProps<{
    open: boolean;
    spell: Spell | null;
    zIndex?: number;
    positionOffset?: number;
    showCopyButton?: boolean;
    showCastButton?: boolean;
  }>();

  const emit = defineEmits<{
    'update:open': [value: boolean];
    'copy': [];
    'cast': [];
    'bring-to-front': [];
  }>();

  const { formatRecord, recordValue, recordUnitShort } = useWorldDistance();

  /** JSON-payload заклинания для кнопки «Поделиться в чат» */
  const chatPayload = computed(() =>
    props.spell ? JSON.stringify(props.spell) : '',
  );

  /** Дистанция «на себя»: ноль в футах правил */
  const isSelfRange = computed(
    () =>
      props.spell?.range === 0 && props.spell.rangeUnit === RULES_DISTANCE_UNIT,
  );

  /** Части урона/лечения заклинания (для общего DamagePartsSummary) */
  const spellDamageParts = computed(() =>
    props.spell ? getSpellDamageParts(props.spell) : [],
  );

  /**
   * Подпись снарядного режима: базовое число + масштабирование
   * («3 (+1 за круг)» или «1 (2/3/4 с 5/11/17 ур.)»).
   */
  const projectilesLabel = computed(() => {
    if (!props.spell) {
      return null;
    }

    const projectiles = getSpellProjectiles(props.spell);

    if (!projectiles) {
      return null;
    }

    let label = String(projectiles.count);

    if (projectiles.perSlotLevel) {
      label += `${SPELL_DETAIL_LABELS.projectilesPerSlotPrefix}${projectiles.perSlotLevel}${SPELL_DETAIL_LABELS.projectilesPerSlotSuffix}`;
    }

    const tiers = [...(projectiles.countByCharacterLevel ?? [])].sort(
      (tierA, tierB) => tierA.level - tierB.level,
    );

    if (tiers.length > 0) {
      const counts = tiers.map((tier) => tier.count).join('/');
      const levels = tiers.map((tier) => tier.level).join('/');

      label += `${SPELL_DETAIL_LABELS.projectilesTiersPrefix}${counts}${SPELL_DETAIL_LABELS.projectilesTiersFrom}${levels}${SPELL_DETAIL_LABELS.projectilesTiersSuffix}`;
    }

    if (projectiles.targetDistribution === 'single') {
      label += SPELL_DETAIL_LABELS.projectilesSingleTarget;
    } else if (projectiles.targetDistribution === 'distinct') {
      label += SPELL_DETAIL_LABELS.projectilesDistinctTargets;
    }

    return label;
  });

  const componentsLabel = computed(() => {
    if (!props.spell) {
      return '';
    }

    const list: string[] = [];

    if (props.spell.components.verbal) {
      list.push('V');
    }

    if (props.spell.components.somatic) {
      list.push('S');
    }

    if (props.spell.components.material) {
      let materialComponent = 'M';

      if (props.spell.components.materialDescription) {
        materialComponent += ` (${props.spell.components.materialDescription}`;

        if (props.spell.components.materialCost) {
          materialComponent += `, ${props.spell.components.materialCost}${SPELL_DETAIL_LABELS.materialCostSuffix}`;
        }

        if (props.spell.components.materialConsumed) {
          materialComponent += SPELL_DETAIL_LABELS.materialConsumed;
        }

        materialComponent += ')';
      } else if (props.spell.components.materialCost) {
        materialComponent += ` (${props.spell.components.materialCost}${SPELL_DETAIL_LABELS.materialCostSuffix}${
          props.spell.components.materialConsumed
            ? SPELL_DETAIL_LABELS.materialConsumed
            : ''
        })`;
      }

      list.push(materialComponent);
    }

    return list.join(', ');
  });

  const saveEffectLabel = computed(() => {
    if (!props.spell || !props.spell.saveEffect) {
      return '';
    }

    return (
      SAVE_EFFECT_OPTIONS.find((opt) => opt.value === props.spell?.saveEffect)
        ?.label ?? props.spell.saveEffect
    );
  });
</script>

<template>
  <ItemDetailModalShell
    :open="open"
    :title="spell?.name ?? SPELL_DETAIL_LABELS.fallbackTitle"
    :subtitle="spell?.nameEn || undefined"
    :source-key="spell?.sourceKey"
    :source="spell?.source"
    :is-srd="spell?.isSRD"
    card-type="spell"
    :chat-payload="chatPayload"
    :z-index="zIndex"
    :position-offset="positionOffset"
    :show-copy-button="showCopyButton"
    :show-cast-button="showCastButton"
    @update:open="emit('update:open', $event)"
    @copy="emit('copy')"
    @cast="emit('cast')"
    @bring-to-front="emit('bring-to-front')"
  >
    <template #body>
      <ItemDetailTabs v-if="spell">
        <!-- Вкладка «Основное» — характеристики и описание -->
        <template #general>
          <div class="flex flex-col gap-4">
            <!-- Subtitle: Level & School -->
            <div class="text-sm text-muted italic">
              <span v-if="spell.level === 0">
                {{ SPELL_SCHOOL_LABELS[spell.school] ?? spell.school }},
                {{ SPELL_DETAIL_LABELS.cantripSuffix }}
              </span>

              <span v-else>
                {{ spell.level }}{{ SPELL_LEVEL_SUFFIX }},
                {{ SPELL_SCHOOL_LABELS[spell.school] ?? spell.school }}
              </span>

              <span v-if="spell.ritual">{{
                SPELL_DETAIL_LABELS.ritualSuffix
              }}</span>
            </div>

            <!-- Основные характеристики -->
            <div class="rounded-lg border border-default/50 bg-elevated/30 p-3">
              <div class="grid grid-cols-2 gap-3 text-sm">
                <!-- Время -->
                <div>
                  <span class="text-xs text-dimmed">
                    {{ SPELL_DETAIL_LABELS.castingTime }}
                  </span>

                  <p class="text-highlighted">
                    <span v-if="spell.castingTimeValue > 1"
                      >{{ spell.castingTimeValue }}
                    </span>
                    {{
                      CASTING_TIME_LABELS[spell.castingTimeUnit]
                      ?? spell.castingTimeUnit
                    }}
                    <span
                      v-if="spell.reactionTrigger"
                      class="block text-xs text-muted"
                      >({{ spell.reactionTrigger }})</span
                    >
                  </p>
                </div>

                <!-- Дистанция -->
                <div>
                  <span class="text-xs text-dimmed">
                    {{ FORM_FIELD_LABELS.range }}
                  </span>

                  <p class="text-highlighted">
                    <template v-if="spell.rangeSpecial">
                      {{ spell.rangeSpecial }}
                    </template>

                    <template v-else-if="spell.deliveryType === 'touch'">
                      {{ SPELL_DETAIL_LABELS.rangeTouch }}
                    </template>

                    <template v-else-if="isSelfRange">
                      {{ SPELL_DETAIL_LABELS.rangeSelf }}
                    </template>

                    <template v-else>
                      {{ formatRecord(spell.range, spell.rangeUnit) }}
                    </template>
                  </p>
                </div>

                <!-- Компоненты -->
                <div class="col-span-2">
                  <span class="text-xs text-dimmed">
                    {{ SPELL_DETAIL_LABELS.components }}
                  </span>

                  <p class="text-highlighted">{{ componentsLabel }}</p>
                </div>

                <!-- Длительность -->
                <div class="col-span-2">
                  <span class="text-xs text-dimmed">
                    {{ SPELL_DETAIL_LABELS.duration }}
                  </span>

                  <p class="text-highlighted">
                    <span
                      v-if="spell.concentration"
                      class="font-semibold text-warning"
                    >
                      {{ SPELL_DETAIL_LABELS.concentrationPrefix }}
                    </span>

                    <template
                      v-if="
                        ![
                          'instantaneous',
                          'special',
                          'until-dispelled',
                        ].includes(spell.durationUnit)
                      "
                    >
                      {{ SPELL_DETAIL_LABELS.durationUpToPrefix }}
                      {{ spell.durationValue }}
                    </template>
                    {{
                      DURATION_UNIT_LABELS[spell.durationUnit]
                      ?? spell.durationUnit
                    }}
                  </p>
                </div>

                <!-- Цель / Область -->
                <div class="col-span-2 mt-1 border-t border-default/50 pt-2">
                  <span class="text-xs text-dimmed">
                    {{ SPELL_DETAIL_LABELS.targetOrArea }}
                  </span>

                  <p class="text-highlighted">
                    <template v-if="spell.areaOfEffect">
                      {{ SPELL_DETAIL_LABELS.areaPrefix
                      }}{{
                        recordValue(
                          spell.areaOfEffect.size,
                          spell.areaOfEffect.unit,
                        )
                      }}{{ recordUnitShort(spell.areaOfEffect.unit)
                      }}{{ SPELL_DETAIL_LABELS.areaSuffix
                      }}<span
                        v-if="spell.areaOfEffect.resizable"
                        class="ml-1 text-xs text-dimmed"
                      >
                        {{ SPELL_DETAIL_LABELS.areaResizable }}
                      </span>
                    </template>

                    <template v-else-if="spell.targetType !== 'none'">
                      {{
                        TARGET_TYPE_LABELS[spell.targetType]
                        ?? spell.targetType
                      }}<span v-if="spell.targetCount && spell.targetCount > 1">
                        ({{ spell.targetCount }})</span
                      >
                    </template>
                  </p>
                </div>

                <!-- Урон / Спасбросок / Атака / Снаряды -->
                <template
                  v-if="
                    spellDamageParts.length > 0
                    || spell.saveType !== 'none'
                    || ['melee', 'ranged'].includes(spell.deliveryType)
                    || projectilesLabel
                  "
                >
                  <div
                    class="col-span-2 mt-1 flex flex-wrap gap-x-6 gap-y-2 border-t border-default/50 pt-2"
                  >
                    <div
                      v-if="['melee', 'ranged'].includes(spell.deliveryType)"
                    >
                      <span class="block text-xs text-dimmed">
                        {{ SPELL_DETAIL_LABELS.deliveryType }}
                      </span>

                      <p class="text-highlighted">
                        {{
                          spell.deliveryType === 'melee'
                            ? SPELL_DETAIL_LABELS.attackMelee
                            : SPELL_DETAIL_LABELS.attackRanged
                        }}
                      </p>
                    </div>

                    <div v-if="projectilesLabel">
                      <span class="block text-xs text-dimmed">
                        {{ SPELL_DETAIL_LABELS.projectiles }}
                      </span>

                      <p class="text-highlighted">
                        {{ projectilesLabel }}
                      </p>
                    </div>

                    <div v-if="spell.saveType !== 'none'">
                      <span class="block text-xs text-dimmed">
                        {{ FORM_FIELD_LABELS.savingThrow }}
                      </span>

                      <p
                        class="mt-0.5 text-xs font-semibold tracking-wider text-highlighted uppercase"
                      >
                        {{ SAVE_TYPE_LABELS[spell.saveType]
                        }}<span
                          v-if="spell.saveEffect"
                          class="ml-1 font-normal tracking-normal text-muted normal-case"
                          >({{ saveEffectLabel }})</span
                        >
                      </p>
                    </div>

                    <DamagePartsSummary :parts="spellDamageParts" />
                  </div>
                </template>
              </div>
            </div>

            <!-- Описание -->
            <div v-if="spell.description">
              <ItemDescriptionRenderer :content="spell.description" />
            </div>

            <!-- Описание на высших кругах -->
            <div
              v-if="spell.higherLevelDescription || spell.scaling"
              class="border-t border-default/50 pt-3"
            >
              <span
                class="mb-1.5 block text-xs font-semibold tracking-wider text-dimmed uppercase"
              >
                {{ SPELL_DETAIL_LABELS.higherLevels }}
              </span>

              <ItemDescriptionRenderer
                v-if="spell.higherLevelDescription"
                :content="spell.higherLevelDescription"
              />

              <p
                v-else-if="spell.scaling"
                class="text-sm text-toned"
              >
                <span v-if="spell.scaling.additionalDice">
                  <strong>{{ SPELL_DETAIL_LABELS.scalingDamagePrefix }}</strong>
                  +{{ spell.scaling.additionalDice }}
                </span>

                <span v-if="spell.scaling.additionalTargets">
                  <strong>{{
                    SPELL_DETAIL_LABELS.scalingTargetsPrefix
                  }}</strong>
                  +{{ spell.scaling.additionalTargets }}
                </span>

                <span v-if="spell.scaling.additionalAreaSize">
                  <strong>{{
                    SPELL_DETAIL_LABELS.scalingAreaSizePrefix
                  }}</strong>
                  +{{ spell.scaling.additionalAreaSize }}
                </span>

                <span v-if="spell.scaling.description">
                  ({{ spell.scaling.description }})
                </span>
              </p>
            </div>

            <!-- Классы-владельцы -->
            <div
              v-if="spell.classKeys && spell.classKeys.length > 0"
              class="flex flex-wrap items-center gap-1.5 border-t border-default/50 pt-3"
            >
              <span class="text-xs text-dimmed">
                {{ SPELL_DETAIL_LABELS.classesPrefix }}
              </span>

              <UBadge
                v-for="classKey in spell.classKeys"
                :key="classKey"
                :label="CLASS_KEY_LABELS[classKey] ?? classKey"
                color="primary"
                variant="subtle"
                size="xs"
              />
            </div>
          </div>
        </template>

        <!-- Вкладка «Эффекты» — только просмотр -->
        <template #effects>
          <ItemEffectsView
            :effects="spell.activeEffects ?? []"
            :owner-name="spell.name"
          />
        </template>
      </ItemDetailTabs>
    </template>
  </ItemDetailModalShell>
</template>
