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
    DETAIL_KINDS,
    DetailSection,
    DetailStat,
    DetailStats,
  } from '../detail';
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

  /** Сроки, у которых число не показывают: «Мгновенная», «Особая» */
  const VALUELESS_DURATION_UNITS: ReadonlySet<string> = new Set([
    'instantaneous',
    'special',
    'until-dispelled',
  ]);

  const { formatRecord } = useWorldDistance();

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

  /** Строка под названием: «Fireball · 3-й круг, Воплощение (ритуал)» */
  const subtitle = computed(() => {
    const spell = props.spell;

    if (!spell) {
      return undefined;
    }

    const school = SPELL_SCHOOL_LABELS[spell.school] ?? spell.school;

    const levelAndSchool =
      spell.level === 0
        ? `${school}, ${SPELL_DETAIL_LABELS.cantripSuffix}`
        : `${spell.level}${SPELL_LEVEL_SUFFIX}, ${school}`;

    const ritual = spell.ritual ? SPELL_DETAIL_LABELS.ritualSuffix : '';

    return [spell.nameEn, `${levelAndSchool}${ritual}`]
      .filter(Boolean)
      .join(SPELL_DETAIL_LABELS.subtitleSeparator);
  });

  /** Время сотворения: «1 действие», «10 минут» */
  const castingTimeLabel = computed(() => {
    const spell = props.spell;

    if (!spell) {
      return '';
    }

    const unit =
      CASTING_TIME_LABELS[spell.castingTimeUnit] ?? spell.castingTimeUnit;

    return spell.castingTimeValue > 1
      ? `${spell.castingTimeValue} ${unit}`
      : unit;
  });

  /** Дистанция: своя подпись, «Касание», «На себя» либо расстояние */
  const rangeLabel = computed(() => {
    const spell = props.spell;

    if (!spell) {
      return '';
    }

    if (spell.rangeSpecial) {
      return spell.rangeSpecial;
    }

    if (spell.deliveryType === 'touch') {
      return SPELL_DETAIL_LABELS.rangeTouch;
    }

    return isSelfRange.value
      ? SPELL_DETAIL_LABELS.rangeSelf
      : formatRecord(spell.range, spell.rangeUnit);
  });

  /** Срок действия без концентрации: «до 1 минута», «Мгновенная» */
  const durationLabel = computed(() => {
    const spell = props.spell;

    if (!spell) {
      return '';
    }

    const unit = DURATION_UNIT_LABELS[spell.durationUnit] ?? spell.durationUnit;

    return VALUELESS_DURATION_UNITS.has(spell.durationUnit)
      ? unit
      : `${SPELL_DETAIL_LABELS.durationUpToPrefix} ${spell.durationValue} ${unit}`;
  });

  /** Цель либо область заклинания; пусто — ни того, ни другого нет */
  const targetLabel = computed(() => {
    const spell = props.spell;

    if (!spell) {
      return '';
    }

    if (spell.areaOfEffect) {
      const size = formatRecord(
        spell.areaOfEffect.size,
        spell.areaOfEffect.unit,
      );

      const resizable = spell.areaOfEffect.resizable
        ? ` ${SPELL_DETAIL_LABELS.areaResizable}`
        : '';

      return `${SPELL_DETAIL_LABELS.areaPrefix}${size}${SPELL_DETAIL_LABELS.areaSuffix}${resizable}`;
    }

    if (spell.targetType === 'none') {
      return '';
    }

    const target = TARGET_TYPE_LABELS[spell.targetType] ?? spell.targetType;

    return spell.targetCount && spell.targetCount > 1
      ? `${target} (${spell.targetCount})`
      : target;
  });

  /** Вид атаки заклинанием; пусто — броска попадания нет */
  const attackTypeLabel = computed(() => {
    switch (props.spell?.deliveryType) {
      case 'melee':
        return SPELL_DETAIL_LABELS.attackMelee;
      case 'ranged':
        return SPELL_DETAIL_LABELS.attackRanged;
      default:
        return '';
    }
  });
</script>

<template>
  <ItemDetailModalShell
    :open="open"
    :kind="DETAIL_KINDS.spell"
    persist-key="SpellDetailModal"
    :image="spell?.image"
    :title="spell?.name ?? SPELL_DETAIL_LABELS.fallbackTitle"
    :subtitle="subtitle"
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
            <!-- Основные характеристики -->
            <DetailStats>
              <DetailStat
                :label="SPELL_DETAIL_LABELS.castingTime"
                :value="castingTimeLabel"
                :hint="spell.reactionTrigger"
              />

              <DetailStat
                :label="FORM_FIELD_LABELS.range"
                :value="rangeLabel"
              />

              <DetailStat :label="SPELL_DETAIL_LABELS.duration">
                <span
                  v-if="spell.concentration"
                  class="text-warning"
                  >{{ SPELL_DETAIL_LABELS.concentrationPrefix }}
                </span>
                {{ durationLabel }}
              </DetailStat>

              <DetailStat
                v-if="targetLabel"
                :label="SPELL_DETAIL_LABELS.targetOrArea"
                :value="targetLabel"
              />

              <DamagePartsSummary :parts="spellDamageParts" />

              <DetailStat
                v-if="attackTypeLabel"
                :label="SPELL_DETAIL_LABELS.deliveryType"
                :value="attackTypeLabel"
              />

              <DetailStat
                v-if="projectilesLabel"
                :label="SPELL_DETAIL_LABELS.projectiles"
                :value="projectilesLabel"
              />

              <DetailStat
                v-if="spell.saveType !== 'none'"
                :label="FORM_FIELD_LABELS.savingThrow"
                :value="SAVE_TYPE_LABELS[spell.saveType]"
                :hint="saveEffectLabel"
              />

              <DetailStat
                v-if="spell.ignoresCover"
                :label="SPELL_DETAIL_LABELS.cover"
                :value="SPELL_DETAIL_LABELS.ignoresCover"
              />

              <DetailStat
                v-if="componentsLabel"
                :label="SPELL_DETAIL_LABELS.components"
                :value="componentsLabel"
                wide
              />
            </DetailStats>

            <!-- Описание -->
            <DetailSection
              v-if="spell.description"
              :title="FORM_FIELD_LABELS.description"
            >
              <ItemDescriptionRenderer :content="spell.description" />
            </DetailSection>

            <!-- Описание на высших кругах -->
            <DetailSection
              v-if="spell.higherLevelDescription || spell.scaling"
              :title="SPELL_DETAIL_LABELS.higherLevels"
            >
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
            </DetailSection>

            <!-- Классы-владельцы -->
            <DetailSection
              v-if="spell.classKeys && spell.classKeys.length > 0"
              :title="SPELL_DETAIL_LABELS.classesTitle"
            >
              <div class="flex flex-wrap gap-1.5">
                <UBadge
                  v-for="classKey in spell.classKeys"
                  :key="classKey"
                  :label="CLASS_KEY_LABELS[classKey] ?? classKey"
                  color="primary"
                  variant="subtle"
                  size="md"
                />
              </div>
            </DetailSection>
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
