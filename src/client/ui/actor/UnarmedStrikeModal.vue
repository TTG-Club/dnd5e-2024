<script setup lang="ts">
  /**
   * Настройка безоружного удара: итог атаки и урона, разбор «что откуда» и
   * свои бонусы к атаке и к урону.
   *
   * Разбор и итог считает движок по черновику — тем же оружием удара
   * (`buildUnarmedStrikeWeapon`), каким бьёт полка и лист, поэтому окно не
   * расходится с броском и пересчитывается сразу, до «Применить».
   *
   * Окно ничего не пишет само: настройку оно отдаёт событием `apply`, а куда
   * её положить, решает хозяин — лист кладёт в свой черновик, вход вне листа
   * пишет в мир (`changeEntitySheet`).
   */
  import type {
    DnDCustomBonusContext,
    DnDSceneEntity,
    DnDUnarmedStrikeSettings,
    ResolvedActorStats,
    WeaponModifierPart,
  } from '@vtt/shared/system/dnd.js';

  import { computed, reactive, watch } from 'vue';

  import UDraggableModal from '@/shared_ui/components/UDraggableModal.vue';
  import { Z_INDEX } from '@/shared_ui/consts';
  import {
    buildUnarmedStrikeWeapon,
    buildWeaponCustomBonusContext,
    describeWeaponAttack,
    describeWeaponDamage,
    parseUnarmedStrikeSettings,
    toStoredUnarmedStrikeSettings,
    UNARMED_STRIKE_NAME,
  } from '@vtt/shared/system/dnd.js';

  import { summarizeUnarmedStrike } from '../../composables/unarmedStrikeAction';
  import { resolveUnarmedStrikeIcon } from '../../composables/unarmedStrikeIcon';
  import { useCustomBonusSaveError } from '../../composables/useCustomBonusSaveError';
  import {
    SETTINGS_FRAME_CLASS,
    SettingsGroup,
    SettingsRow,
  } from '../entity-settings';
  import {
    MODAL_BUTTON_LABELS,
    UNARMED_STRIKE_LABELS,
    UNARMED_STRIKE_MODAL_SIZE,
  } from './constants';
  import CustomBonusRows from './CustomBonusRows.vue';
  import CustomBonusSaveError from './CustomBonusSaveError.vue';
  import FieldHint from './FieldHint.vue';
  import { formatSignedNumber } from './utils/formatSignedNumber';
  import { formatWeaponModifierPartLabel } from './utils/formatWeaponModifierParts';

  interface Props {
    open: boolean;
    /** Кто бьёт: лист (его черновик) либо сущность мира */
    entity: DnDSceneEntity;
    /** Итоговые статы сущности — характеристики и бонусы эффектов */
    stats?: ResolvedActorStats;
  }

  const props = withDefaults(defineProps<Props>(), { stats: undefined });

  const emit = defineEmits<{
    'update:open': [value: boolean];
    /** Настройка для записи; `undefined` — удар по правилам, поле убрать */
    'apply': [settings: DnDUnarmedStrikeSettings | undefined];
  }>();

  /** Список своих бонусов черновика — ключ раздела окна */
  type BonusListKey = keyof DnDUnarmedStrikeSettings;

  /** Строка разбора: подпись источника и вклад со знаком */
  interface BreakdownLine {
    key: string;
    label: string;
    value: string;
  }

  /** Раздел окна: атака либо урон — устройство у них одно */
  interface StrikeSection {
    key: BonusListKey;
    title: string;
    hint: string;
    lines: BreakdownLine[];
    total: string;
    bonusesTitle: string;
  }

  const isOpen = computed({
    get: () => props.open,
    set: (value) => emit('update:open', value),
  });

  /** Значок кулака — тот же, что у полки и строки листа */
  const icon = resolveUnarmedStrikeIcon();

  /**
   * Правка идёт по копии: до «Применить» запись сущности не меняется — окно
   * закрывают и «Отменой».
   */
  const draft = reactive<DnDUnarmedStrikeSettings>({
    attackBonuses: [],
    damageBonuses: [],
  });

  /**
   * Черновик заводится на каждом открытии: окно живёт во вкладке постоянно, и
   * без этого показывало бы ту настройку, с которой его открыли впервые.
   */
  watch(
    () => props.open,
    (opened) => {
      if (!opened) {
        return;
      }

      const stored = parseUnarmedStrikeSettings(
        props.entity.system.unarmedStrikeSettings,
      );

      // Копии, а не сами бонусы сущности: правки окна не должны менять её
      // раньше «Применить»
      draft.attackBonuses = (stored?.attackBonuses ?? []).map((bonus) => ({
        ...bonus,
      }));

      draft.damageBonuses = (stored?.damageBonuses ?? []).map((bonus) => ({
        ...bonus,
      }));
    },
    { immediate: true },
  );

  /**
   * Числа сущности, от которых считается вклад своих бонусов, — те же, что у
   * разбора удара на листе, в подсказке полки и в броске
   */
  const bonusContext = computed<DnDCustomBonusContext>(() =>
    buildWeaponCustomBonusContext(props.entity, props.stats),
  );

  /** Удар с бонусами черновика — по нему считается всё окно */
  const draftWeapon = computed(() =>
    buildUnarmedStrikeWeapon({
      attackBonuses: draft.attackBonuses,
      damageBonuses: draft.damageBonuses,
    }),
  );

  const attackParts = computed(() =>
    describeWeaponAttack(props.entity, draftWeapon.value, props.stats),
  );

  const damageParts = computed(() =>
    describeWeaponDamage(props.entity, draftWeapon.value, props.stats),
  );

  /** Итог удара подписями — тем же счётом, что подсказка полки */
  const summary = computed(() =>
    summarizeUnarmedStrike(props.entity, draftWeapon.value, props.stats),
  );

  /** Итог урона: формула плитки и тип урона */
  const damageTotal = computed(() =>
    [summary.value.damage, summary.value.damageType].filter(Boolean).join(' '),
  );

  /** Итог шапки: «Атака +5 · Урон 1+3 дробящий урон · Захват и толчок Сл 13» */
  const headerSummary = computed(
    () =>
      UNARMED_STRIKE_LABELS.attackSummaryPrefix
      + summary.value.attack
      + UNARMED_STRIKE_LABELS.summarySeparator
      + UNARMED_STRIKE_LABELS.damageSummaryPrefix
      + damageTotal.value
      + UNARMED_STRIKE_LABELS.summarySeparator
      + UNARMED_STRIKE_LABELS.maneuverSummaryPrefix
      + summary.value.maneuverDc,
  );

  /**
   * Строки разбора: подпись источника отдельно от числа — число стоит
   * колонкой справа.
   *
   * @param parts - слагаемые из движка
   * @returns строки разбора
   */
  function toBreakdownLines(parts: WeaponModifierPart[]): BreakdownLine[] {
    return parts.map((part) => ({
      key: part.key,
      label: formatWeaponModifierPartLabel(part),
      value: formatSignedNumber(part.value),
    }));
  }

  const sections = computed<StrikeSection[]>(() => [
    {
      key: 'attackBonuses',
      title: UNARMED_STRIKE_LABELS.attackTitle,
      hint: UNARMED_STRIKE_LABELS.attackHint,
      lines: toBreakdownLines(attackParts.value),
      total: summary.value.attack,
      bonusesTitle: UNARMED_STRIKE_LABELS.attackBonusesTitle,
    },
    {
      key: 'damageBonuses',
      title: UNARMED_STRIKE_LABELS.damageTitle,
      hint: UNARMED_STRIKE_LABELS.damageHint,
      lines: toBreakdownLines(damageParts.value),
      total: damageTotal.value,
      bonusesTitle: UNARMED_STRIKE_LABELS.damageBonusesTitle,
    },
  ]);

  /** Запрет «Применить», пока формула своего бонуса не разбирается */
  const { saveError, isSaveBlocked } = useCustomBonusSaveError(() => [
    draft.attackBonuses,
    draft.damageBonuses,
  ]);

  /** Отдаёт настройку хозяину окна и закрывает окно */
  function applySettings(): void {
    if (isSaveBlocked.value) {
      return;
    }

    emit(
      'apply',
      toStoredUnarmedStrikeSettings({
        attackBonuses: draft.attackBonuses,
        damageBonuses: draft.damageBonuses,
      }),
    );

    isOpen.value = false;
  }

  function closeModal(): void {
    isOpen.value = false;
  }
</script>

<template>
  <UDraggableModal
    v-model:open="isOpen"
    :draggable="false"
    :resizable="false"
    :blocking="true"
    :min-width="UNARMED_STRIKE_MODAL_SIZE.minWidth"
    :min-height="UNARMED_STRIKE_MODAL_SIZE.minHeight"
    :title="UNARMED_STRIKE_NAME"
    :z-index="Z_INDEX.MODAL_ELEVATED"
  >
    <template #body>
      <div class="flex flex-col gap-4">
        <!-- Шапка: значок, название и итог по черновику -->
        <div class="flex items-center gap-4 pt-1">
          <div
            class="flex size-14 shrink-0 items-center justify-center rounded-full border border-primary/40 bg-primary/10 text-primary"
          >
            <UIcon
              :name="icon"
              class="size-7"
            />
          </div>

          <div class="min-w-0 flex-1">
            <p class="text-lg font-semibold text-highlighted">
              {{ UNARMED_STRIKE_NAME }}
            </p>

            <p class="mt-0.5 text-sm text-muted tabular-nums">
              {{ headerSummary }}
            </p>
          </div>
        </div>

        <!-- Атака и урон: разбор, итог и свои бонусы — устройство одно -->
        <section
          v-for="section in sections"
          :key="section.key"
          class="flex flex-col gap-2"
        >
          <div class="flex items-center gap-1.5">
            <span
              class="text-[10px] font-bold tracking-wider text-muted uppercase"
            >
              {{ section.title }}
            </span>

            <FieldHint :text="section.hint" />
          </div>

          <SettingsGroup>
            <SettingsRow
              v-for="line in section.lines"
              :key="line.key"
              :label="line.label"
            >
              <span class="text-sm text-toned tabular-nums">
                {{ line.value }}
              </span>
            </SettingsRow>

            <SettingsRow
              v-if="section.lines.length === 0"
              :label="UNARMED_STRIKE_LABELS.noParts"
            />

            <SettingsRow :label="UNARMED_STRIKE_LABELS.total">
              <span class="text-sm font-bold text-highlighted tabular-nums">
                {{ section.total }}
              </span>
            </SettingsRow>
          </SettingsGroup>

          <div :class="[SETTINGS_FRAME_CLASS, 'flex flex-col gap-2 p-3']">
            <span class="text-sm text-toned">
              {{ section.bonusesTitle }}
            </span>

            <CustomBonusRows
              v-model="draft[section.key]"
              scope="weapon"
              :context="bonusContext"
            />
          </div>
        </section>

        <!-- Захват и толчок: Сл спасброска цели — от той же характеристики,
          что атака удара; свои бонусы атаки в неё не входят -->
        <section class="flex flex-col gap-2">
          <div class="flex items-center gap-1.5">
            <span
              class="text-[10px] font-bold tracking-wider text-muted uppercase"
            >
              {{ UNARMED_STRIKE_LABELS.maneuverTitle }}
            </span>

            <FieldHint :text="UNARMED_STRIKE_LABELS.maneuverHint" />
          </div>

          <SettingsGroup>
            <SettingsRow :label="UNARMED_STRIKE_LABELS.maneuverDc">
              <span class="text-sm font-bold text-highlighted tabular-nums">
                {{ summary.maneuverDc }}
              </span>
            </SettingsRow>
          </SettingsGroup>
        </section>

        <p class="text-xs leading-relaxed text-dimmed">
          {{ UNARMED_STRIKE_LABELS.bonusesHint }}
        </p>

        <CustomBonusSaveError :error="saveError" />

        <!-- Кнопки -->
        <div class="flex justify-end gap-2 pt-1">
          <UButton
            variant="ghost"
            color="neutral"
            size="sm"
            @click.left.exact.prevent="closeModal"
          >
            {{ MODAL_BUTTON_LABELS.cancel }}
          </UButton>

          <UButton
            color="primary"
            size="sm"
            :disabled="isSaveBlocked"
            @click.left.exact.prevent="applySettings"
          >
            {{ MODAL_BUTTON_LABELS.apply }}
          </UButton>
        </div>
      </div>
    </template>
  </UDraggableModal>
</template>
