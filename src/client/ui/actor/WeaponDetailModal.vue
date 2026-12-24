<script setup lang="ts">
  import type { DnDGameItem, DnDSceneEntity } from '@vtt/shared/system/dnd.js';

  import type { ItemPropertyBadge } from './ItemPropertyBadges.vue';

  import { computed, toRef } from 'vue';

  import ItemDescriptionRenderer from '@/shared_ui/components/ItemDescriptionRenderer.vue';
  import {
    describeWeaponAttack,
    describeWeaponDamage,
    formatDiceLetters,
    getWeaponDamageParts,
    resolveWeaponIcon,
    stripDamageTypeTokens,
    sumWeaponModifierParts,
    WEAPON_MASTERY_MAP,
    withLoadedAmmunition,
  } from '@vtt/shared/system/dnd.js';

  import { buildAmmunitionPool } from '../../composables/carriedAmmunition';
  import { useResolvedStats } from '../../composables/useResolvedStats';
  import { useWorldDistance } from '../../composables/worldDistance';
  import { useSystemDataStore } from '../../stores/systemDataStore';
  import {
    DETAIL_KINDS,
    DetailSection,
    DetailStat,
    DetailStats,
  } from '../detail';
  import {
    COPY_TO_ITEMS_LABEL,
    FORM_FIELD_LABELS,
    WEAPON_DETAIL_LABELS,
    WEAPON_FORM_LABELS,
  } from './constants';
  import DamagePartsSummary from './DamagePartsSummary.vue';
  import ItemCostWeightRarity from './ItemCostWeightRarity.vue';
  import ItemDetailModalShell from './ItemDetailModalShell.vue';
  import ItemDetailTabs from './ItemDetailTabs.vue';
  import ItemEffectsView from './ItemEffectsView.vue';
  import ItemPropertyBadges from './ItemPropertyBadges.vue';
  import {
    formatAttackRange,
    resolveRecordAttackDistances,
  } from './utils/formatAttackDistances';
  import { formatSignedNumber } from './utils/formatSignedNumber';
  import { formatWeaponModifierParts } from './utils/formatWeaponModifierParts';

  const props = defineProps<{
    /** Открыто ли модальное окно */
    open: boolean;
    /** Оружие для отображения */
    item: DnDGameItem | null;
    /**
     * Владелец оружия: с ним карточка показывает итоговые атаку и урон с
     * разбором слагаемых. Без владельца (компендиум) — только бонус самого
     * оружия: считать итог не от кого.
     */
    /** Владелец оружия: и персонаж, и существо — разбор атаки у них общий */
    actor?: DnDSceneEntity;
    /** Z-index модалки (управляется родителем) */
    zIndex?: number;
    /** Смещение позиции для каскадного расположения */
    positionOffset?: number;
    /** Показывать кнопку «Скопировать в предметы» (только для компендиума) */
    showCopyButton?: boolean;
  }>();

  const emit = defineEmits<{
    'update:open': [value: boolean];
    /** Копировать в предметы */
    'copy': [];
    /** Поднять модалку наверх */
    'bring-to-front': [];
  }>();

  const systemDataStore = useSystemDataStore();

  /** JSON-payload текущего оружия для кнопки «Поделиться в чат» */
  const chatPayload = computed(() =>
    props.item ? JSON.stringify(props.item) : '',
  );

  const { resolvedStats } = useResolvedStats(toRef(() => props.actor));

  const { measure } = useWorldDistance();

  /** Дистанция оружия в единице мира: «20/60 фт» либо «6/18 м» */
  const rangeLabel = computed(() => {
    const distances = resolveRecordAttackDistances(
      props.item ?? {},
      measure.value,
    );

    return distances.range
      ? formatAttackRange(distances.range, distances.unitLabel)
      : '';
  });

  /**
   * Части урона оружия (read-only сводка через общий DamagePartsSummary). У
   * владельца — с заменами от эффектов («Дубинка»: к8 вместо к6).
   */
  const weaponDamageParts = computed(() =>
    props.item ? getWeaponDamageParts(props.item, resolvedStats.value) : [],
  );

  /**
   * Versatile-формула первой части (двуручный хват) для показа: кости
   * по-русски и без служебной метки типа («1d10@dmg.slashing» → «1к10»). Пустая строка — хват не задан или кость
   * заменена эффектом, которому хват не важен.
   */
  const versatileLabel = computed(() => {
    const formula = weaponDamageParts.value[0]?.versatileFormula;

    return formula ? formatDiceLetters(stripDamageTypeTokens(formula)) : '';
  });

  /**
   * Разбор атаки и урона для владельца: итог со знаком и слагаемые строкой —
   * как у выстрела, с бонусом заряженного боеприпаса. Без владельца — `null`,
   * и карточка показывает бонус самого оружия.
   */
  const ownerModifiers = computed(() => {
    const actor = props.actor;

    if (!actor || !props.item) {
      return null;
    }

    const weapon = withLoadedAmmunition(
      buildAmmunitionPool(actor.id, actor.equipment ?? []),
      props.item,
    );

    const attackParts = describeWeaponAttack(
      actor,
      weapon,
      resolvedStats.value,
    );

    // Не `damageParts`: так в этом окне называются части урона оружия (кости),
    // а здесь — слагаемые статической прибавки
    const damageModifierParts = describeWeaponDamage(
      actor,
      weapon,
      resolvedStats.value,
    );

    return {
      attackTotal: formatSignedNumber(sumWeaponModifierParts(attackParts)),
      attackDetails: formatWeaponModifierParts(attackParts),
      damageTotal: formatSignedNumber(
        sumWeaponModifierParts(damageModifierParts),
      ),
      damageDetails: formatWeaponModifierParts(damageModifierParts),
    };
  });

  /** Карта key → definition для названия и описания свойства оружия */
  const propertyMap = computed(() => {
    const map = new Map<string, { name: string; description: string }>();

    for (const property of systemDataStore.weaponProperties) {
      map.set(property.key, {
        name: property.name,
        description: property.description,
      });
    }

    return map;
  });

  /** Свойства оружия в формате общего компонента бейджей */
  const weaponPropertyBadges = computed<ItemPropertyBadge[]>(() =>
    (props.item?.weaponProperties ?? []).map((property) => ({
      key: property,
      label: propertyMap.value.get(property)?.name ?? property,
      color: 'primary',
      description: propertyMap.value.get(property)?.description ?? '',
    })),
  );

  /** Карта key → name для категорий оружия */
  const weaponCategoryMap = computed(() => {
    const map = new Map<string, string>();

    for (const category of systemDataStore.weaponCategories) {
      map.set(category.key, category.name);
    }

    return map;
  });

  /** Карта key → name для базовых типов оружия */
  const baseTypeMap = computed(() => {
    const map = new Map<string, string>();

    for (const baseType of systemDataStore.weaponBaseTypes) {
      map.set(baseType.key, baseType.name);
    }

    return map;
  });

  /** Карта key → name для типов боеприпасов */
  const ammunitionTypeMap = computed(() => {
    const map = new Map<string, string>();

    for (const ammunition of systemDataStore.ammunitionTypes) {
      map.set(ammunition.key, ammunition.name);
    }

    return map;
  });

  /** Категория оружия словами; незнакомая — ключом */
  const categoryLabel = computed(() => {
    const category = props.item?.weaponCategory ?? 'simple';

    return weaponCategoryMap.value.get(category) ?? category;
  });

  /** Детали оружейного приёма текущего оружия */
  const masteryDetail = computed(() => {
    const key = props.item?.mastery;

    if (!key) {
      return undefined;
    }

    return WEAPON_MASTERY_MAP.get(key);
  });

  /** Значок на месте картинки: меч для ближнего боя, лук для дальнего */
  const fallbackIcon = computed(() =>
    props.item ? resolveWeaponIcon(props.item) : undefined,
  );
</script>

<template>
  <ItemDetailModalShell
    :open="open"
    :kind="DETAIL_KINDS.weapon"
    persist-key="WeaponDetailModal"
    :image="item?.image"
    :icon="fallbackIcon"
    :title="item?.name ?? WEAPON_DETAIL_LABELS.fallbackTitle"
    :subtitle="item?.nameEn || undefined"
    :source-key="item?.sourceKey"
    :source="item?.source"
    :is-srd="item?.isSRD"
    card-type="equipment"
    :chat-payload="chatPayload"
    :z-index="zIndex"
    :position-offset="positionOffset"
    :show-copy-button="showCopyButton"
    :copy-tooltip="COPY_TO_ITEMS_LABEL"
    @update:open="emit('update:open', $event)"
    @copy="emit('copy')"
    @bring-to-front="emit('bring-to-front')"
  >
    <template #body>
      <ItemDetailTabs v-if="item">
        <!-- Вкладка «Основное» — характеристики, свойства и описание -->
        <template #general>
          <div class="flex flex-col gap-4">
            <!-- Основные характеристики -->
            <DetailStats>
              <DamagePartsSummary :parts="weaponDamageParts" />

              <DetailStat
                v-if="versatileLabel"
                :label="WEAPON_DETAIL_LABELS.versatile"
                tone="danger"
              >
                <span class="font-mono text-base font-semibold">{{
                  versatileLabel
                }}</span>
              </DetailStat>

              <!-- У владельца — итог с разбором, иначе бонус самого оружия -->
              <template v-if="ownerModifiers">
                <DetailStat
                  :label="WEAPON_DETAIL_LABELS.attack"
                  :value="ownerModifiers.attackTotal"
                  :hint="ownerModifiers.attackDetails"
                />

                <DetailStat
                  :label="WEAPON_DETAIL_LABELS.damageModifier"
                  :value="ownerModifiers.damageTotal"
                  :hint="ownerModifiers.damageDetails"
                />
              </template>

              <DetailStat
                v-else
                :label="WEAPON_DETAIL_LABELS.attackBonus"
                :value="`+${item.attackBonus ?? 0}`"
              />

              <DetailStat
                v-if="item.range"
                :label="WEAPON_DETAIL_LABELS.range"
                :value="rangeLabel"
              />

              <DetailStat
                :label="WEAPON_DETAIL_LABELS.category"
                :value="categoryLabel"
              />

              <DetailStat
                v-if="item.baseType"
                :label="WEAPON_DETAIL_LABELS.weaponType"
                :value="baseTypeMap.get(item.baseType) ?? item.baseType"
              />

              <DetailStat
                v-if="item.ammunitionType"
                :label="WEAPON_DETAIL_LABELS.ammunition"
                :value="
                  ammunitionTypeMap.get(item.ammunitionType)
                  ?? item.ammunitionType
                "
              />

              <DetailStat
                v-if="masteryDetail"
                :label="WEAPON_FORM_LABELS.mastery"
              >
                <UPopover
                  mode="hover"
                  :ui="{ content: 'max-w-xs p-3' }"
                >
                  <span
                    class="cursor-help text-warning underline decoration-dotted underline-offset-4"
                  >
                    {{ masteryDetail.name.ru }} ({{ masteryDetail.name.en }})
                  </span>

                  <template #content>
                    <p class="text-xs leading-relaxed text-toned">
                      {{ masteryDetail.description.ru }}
                    </p>
                  </template>
                </UPopover>
              </DetailStat>

              <ItemCostWeightRarity
                :cost="item.cost"
                :weight="item.weight"
                :rarity="item.rarity"
              />
            </DetailStats>

            <!-- Свойства оружия -->
            <ItemPropertyBadges :properties="weaponPropertyBadges" />

            <!-- Особые правила оружия -->
            <DetailSection
              v-if="item.special"
              :title="WEAPON_DETAIL_LABELS.special"
            >
              <p class="text-sm leading-relaxed text-toned">
                {{ item.special }}
              </p>
            </DetailSection>

            <!-- Описание -->
            <DetailSection
              v-if="item.description"
              :title="FORM_FIELD_LABELS.description"
            >
              <ItemDescriptionRenderer :content="item.description" />
            </DetailSection>
          </div>
        </template>

        <!-- Вкладка «Эффекты» — только просмотр -->
        <template #effects>
          <ItemEffectsView
            :effects="item.activeEffects ?? []"
            :owner-name="item.name"
          />
        </template>
      </ItemDetailTabs>
    </template>
  </ItemDetailModalShell>
</template>
