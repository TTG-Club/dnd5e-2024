<script setup lang="ts">
  import type {
    CreatureAction,
    CreatureDamageAlternative,
  } from '@vtt/shared/system/dnd.js';

  import { computed } from 'vue';

  import ItemDescriptionRenderer from '@/shared_ui/components/ItemDescriptionRenderer.vue';
  import {
    AREA_SHAPE_LABELS,
    creatureActionHasSave,
    describeCreatureDamageCondition,
    getActionDescriptionMarkdown,
    listCreatureDamageAlternatives,
    readAlternativeShownParts,
    resolveActionLimit,
    resolveAreaShape,
    resolveCreatureActionAttackBonus,
    SAVE_EFFECT_OPTIONS,
    SAVE_TYPE_LABELS,
  } from '@vtt/shared/system/dnd.js';

  import { useWorldDistance } from '../../composables/worldDistance';
  import { FORM_FIELD_LABELS, SPELL_DETAIL_LABELS } from '../actor/constants';
  import DamagePartsSummary from '../actor/DamagePartsSummary.vue';
  import ItemDetailModalShell from '../actor/ItemDetailModalShell.vue';
  import ItemDetailTabs from '../actor/ItemDetailTabs.vue';
  import ItemEffectsView from '../actor/ItemEffectsView.vue';
  import { resolveRecordAttackDistances } from '../actor/utils/formatAttackDistances';
  import {
    DETAIL_KINDS,
    DetailSection,
    DetailStat,
    DetailStats,
  } from '../detail';
  import { WindowHeaderButton } from '../window';
  import {
    CREATURE_ACTION_DETAIL_LABELS,
    CREATURE_ACTION_MENU_LABELS,
    CREATURE_DAMAGE_CHOICE_LABELS,
    describeActionLimitBadge,
  } from './constants';

  type ActionMode = 'trait' | 'action';

  const props = defineProps<{
    /** Открыто ли модальное окно */
    open: boolean;
    /** Действие/черта существа для отображения */
    action: CreatureAction | null;
    /** Режим: черта или действие (влияет на подпись карточки в чат) */
    mode?: ActionMode;
    /** Z-index модалки (управляется родителем) */
    zIndex?: number;
    /** Смещение позиции для каскадного расположения */
    positionOffset?: number;
    /** Показывать кнопку «Атаковать» (только когда действие можно применить) */
    showAttackButton?: boolean;
    /**
     * Подпись кнопки применения: «Атаковать» у атаки, «Использовать» у
     * спасброска и действия без броска («Ловкий побег»)
     */
    attackButtonLabel?: string;
  }>();

  const attackTooltip = computed(
    () => props.attackButtonLabel ?? CREATURE_ACTION_MENU_LABELS.attack,
  );

  const emit = defineEmits<{
    'update:open': [value: boolean];
    /** Запросить применение действия (бросок) */
    'attack': [];
    /** Поднять модалку наверх */
    'bring-to-front': [];
  }>();

  const { measure, formatRecord } = useWorldDistance();

  /**
   * Размер области подписью в единице мира — в единице самой области (она
   * может быть крупной, когда дальность в мелкой): «9 м», «1 км»
   */
  const areaSizeText = computed(() =>
    props.action?.areaOfEffect
      ? formatRecord(
          props.action.areaOfEffect.size,
          props.action.areaOfEffect.unit,
        )
      : '',
  );

  /**
   * Досягаемость (по умолчанию — стандартная), дистанция и единица действия
   * в единице мира
   */
  const actionDistances = computed(() =>
    resolveRecordAttackDistances(props.action ?? {}, measure.value),
  );

  /** Единица расстояния действия в коротком виде — единица мира */
  const distanceUnitLabel = computed(() => actionDistances.value.unitLabel);

  /** Досягаемость ближнего боя действия в единице мира */
  const reachValue = computed(() => actionDistances.value.reach);

  /** Части урона/лечения действия (для общего DamagePartsSummary) */
  const damageParts = computed(() => props.action?.damageParts ?? []);

  /** Перезарядка или «раз в N ходов» — расшифровкой */
  const limitBadge = computed(() =>
    props.action
      ? describeActionLimitBadge(resolveActionLimit(props.action))
      : null,
  );

  /**
   * Подпись над вариантом урона: «или, если у атакующего: Окровавленный». Своя
   * подпись варианта встаёт перед условием.
   *
   * @param alternative - вариант урона
   * @returns подпись варианта
   */
  function formatAlternativeCaption(
    alternative: CreatureDamageAlternative,
  ): string {
    const head = CREATURE_DAMAGE_CHOICE_LABELS.orPrefix.trim();

    const ownLabel = alternative.label
      ? `${CREATURE_DAMAGE_CHOICE_LABELS.labelOpen}${alternative.label}${CREATURE_DAMAGE_CHOICE_LABELS.labelClose}`
      : '';

    return `${head}${ownLabel}${CREATURE_DAMAGE_CHOICE_LABELS.conditionSeparator}${describeCreatureDamageCondition(
      alternative,
    )}`;
  }

  /**
   * Урон «или» для показа: подпись с условием и части без состояний — условие
   * уже названо в подписи.
   */
  const damageAlternatives = computed(() =>
    (props.action ? listCreatureDamageAlternatives(props.action) : []).map(
      (alternative) => ({
        caption: formatAlternativeCaption(alternative),
        shownParts: readAlternativeShownParts(alternative),
      }),
    ),
  );

  /** Подпись типа броска (ближний, дальний или любой из двух) */
  const attackTypeLabel = computed(() => {
    const rangeType = props.action?.rangeType;

    if (rangeType === 'meleeOrRanged') {
      return CREATURE_ACTION_DETAIL_LABELS.attackMeleeOrRanged;
    }

    return rangeType === 'ranged'
      ? SPELL_DETAIL_LABELS.attackRanged
      : SPELL_DETAIL_LABELS.attackMelee;
  });

  /** Показывать досягаемость: рукопашная и «рукопашная или дальнобойная» */
  const showReach = computed(
    () =>
      props.action?.rangeType === 'melee'
      || props.action?.rangeType === 'meleeOrRanged',
  );

  /**
   * Дистанция: у дальнобойной, «рукопашной или дальнобойной» и у области,
   * которую ставят в точку на расстоянии
   */
  const shownRange = computed(() =>
    props.action?.rangeType === 'ranged'
    || props.action?.rangeType === 'meleeOrRanged'
    || props.action?.areaOfEffect
      ? actionDistances.value.range
      : undefined,
  );

  /**
   * Бонус к попаданию: записанный либо +0, если бонуса в данных нет;
   * `undefined` — у действия нет броска попадания
   */
  const attackBonus = computed(() =>
    props.action ? resolveCreatureActionAttackBonus(props.action) : undefined,
  );

  /** Бонус к попаданию со знаком (напр. «+5», «−1»), пусто без броска */
  const attackBonusLabel = computed(() => {
    const bonus = attackBonus.value;

    if (bonus === undefined) {
      return '';
    }

    return bonus >= 0 ? `+${bonus}` : String(bonus);
  });

  /** Есть ли у действия спасбросок (заменяет бросок попадания) */
  const hasSave = computed(
    () => !!props.action && creatureActionHasSave(props.action),
  );

  /** Локализованная подпись характеристики спасброска */
  const saveTypeLabel = computed(() => {
    const saveType = props.action?.saveType;

    return saveType ? SAVE_TYPE_LABELS[saveType] : '';
  });

  /** Локализованная подпись эффекта при успешном спасброске */
  const saveEffectLabel = computed(() => {
    if (!props.action?.saveEffect) {
      return '';
    }

    return (
      SAVE_EFFECT_OPTIONS.find((opt) => opt.value === props.action?.saveEffect)
        ?.label ?? props.action.saveEffect
    );
  });

  /** Эффекты действия — показываются все, отключённый помечен в самой строке */
  const actionEffects = computed(() => props.action?.activeEffects ?? []);

  /** Markdown-описание действия */
  const descriptionMarkdown = computed(() =>
    props.action ? getActionDescriptionMarkdown(props.action) : '',
  );

  /** JSON-payload карточки «Поделиться в чат» */
  const chatPayload = computed(() => {
    if (!props.action) {
      return '';
    }

    return JSON.stringify({
      name: props.action.name,
      description: descriptionMarkdown.value,
      featureType: props.mode === 'trait' ? 'feat' : 'feature',
    });
  });

  /** Подпись вида записи: черта существа или действие */
  const kind = computed(() =>
    props.mode === 'trait'
      ? DETAIL_KINDS.creatureTrait
      : DETAIL_KINDS.creatureAction,
  );

  /** Подпись плитки ограничения: бросок перезарядки или «раз в N ходов» */
  const limitLabel = computed(() =>
    props.action?.recharge
      ? CREATURE_ACTION_DETAIL_LABELS.recharge
      : CREATURE_ACTION_DETAIL_LABELS.limit,
  );

  /** Область действия словами: «Конус 30 фт» */
  const areaLabel = computed(() => {
    const area = props.action?.areaOfEffect;

    return area
      ? `${AREA_SHAPE_LABELS[resolveAreaShape(area)] ?? area.shape} ${areaSizeText.value}`
      : '';
  });

  /** Спасбросок со сложностью; сложность не записана — «?» */
  const saveLabel = computed(
    () => `${saveTypeLabel.value} ${props.action?.saveDC ?? '?'}`,
  );

  /** Дальность действия: «20/60 фт» */
  const rangeLabel = computed(() => {
    const range = shownRange.value;

    if (!range) {
      return '';
    }

    const distances = range.long
      ? `${range.normal}/${range.long}`
      : String(range.normal);

    return `${distances} ${distanceUnitLabel.value}`;
  });
</script>

<template>
  <ItemDetailModalShell
    :open="open"
    :kind="kind"
    persist-key="CreatureActionDetailModal"
    :title="action?.name ?? CREATURE_ACTION_DETAIL_LABELS.fallbackTitle"
    :subtitle="action?.nameEn || undefined"
    card-type="feature"
    :chat-payload="chatPayload"
    :z-index="zIndex"
    :position-offset="positionOffset"
    :show-cast-button="false"
    @update:open="emit('update:open', $event)"
    @bring-to-front="emit('bring-to-front')"
  >
    <template #header-extra>
      <WindowHeaderButton
        v-if="showAttackButton"
        icon="tabler:swords"
        :label="attackTooltip"
        @click="emit('attack')"
      />
    </template>

    <template #body>
      <ItemDetailTabs v-if="action">
        <!-- Вкладка «Основное» — боевые параметры, дистанция и описание -->
        <template #general>
          <div class="flex flex-col gap-4">
            <!-- Боевые параметры, перезарядка и дистанция -->
            <DetailStats>
              <DetailStat
                v-if="attackBonus !== undefined"
                :label="attackTypeLabel"
              >
                <span class="font-mono text-base font-semibold">{{
                  attackBonusLabel
                }}</span>
              </DetailStat>

              <DetailStat
                v-if="hasSave"
                :label="FORM_FIELD_LABELS.savingThrow"
                :value="saveLabel"
                :hint="saveEffectLabel"
              />

              <DamagePartsSummary :parts="damageParts" />

              <!-- Область заменяет досягаемость и дальность -->
              <DetailStat
                v-if="areaLabel"
                :label="CREATURE_ACTION_DETAIL_LABELS.area"
                :value="areaLabel"
              />

              <template v-else>
                <DetailStat
                  v-if="showReach"
                  :label="CREATURE_ACTION_DETAIL_LABELS.reach"
                  :value="`${reachValue} ${distanceUnitLabel}`"
                />

                <DetailStat
                  v-if="rangeLabel"
                  :label="CREATURE_ACTION_DETAIL_LABELS.range"
                  :value="rangeLabel"
                />
              </template>

              <DetailStat
                v-if="limitBadge"
                :label="limitLabel"
                :value="limitBadge.hint"
              />
            </DetailStats>

            <!-- Урон «или»: каждый вариант со своим условием -->
            <DetailSection
              v-for="(alternative, alternativeIndex) in damageAlternatives"
              :key="alternativeIndex"
              :title="alternative.caption"
            >
              <DetailStats>
                <DamagePartsSummary :parts="alternative.shownParts" />
              </DetailStats>
            </DetailSection>

            <!-- Описание -->
            <DetailSection
              v-if="descriptionMarkdown"
              :title="FORM_FIELD_LABELS.description"
            >
              <ItemDescriptionRenderer :content="descriptionMarkdown" />
            </DetailSection>
          </div>
        </template>

        <!-- Вкладка «Эффекты» — только просмотр. Вкладка стоит всегда, даже
          пустая: действие эффекты носит, и по отсутствию вкладки нельзя было бы
          понять, их нет или их тут не показывают. Строка эффекта открывает
          карточку с разбором -->
        <template #effects>
          <ItemEffectsView
            :effects="actionEffects"
            :owner-name="action.name"
          />
        </template>
      </ItemDetailTabs>
    </template>
  </ItemDetailModalShell>
</template>
