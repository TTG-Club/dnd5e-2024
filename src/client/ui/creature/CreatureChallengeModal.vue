<script setup lang="ts">
  /**
   * Окно уровня опасности существа.
   *
   * Список выбора стоял прямо в шапке и в режиме правки подменял собой число;
   * теперь число остаётся на месте, а правится этим окном. Бонус мастерства
   * лист пересчитывает по выбранному уровню сам. Здесь же — дополнительный
   * опыт: статблок называет его рядом с обычным.
   */
  import type {
    CreatureExtraExperience,
    CreatureExtraExperienceKind,
  } from '@vtt/shared/system/dnd.js';

  import { computed, ref, watch } from 'vue';

  import UDraggableModal from '@/shared_ui/components/UDraggableModal.vue';
  import { Z_INDEX } from '@/shared_ui/consts';
  import {
    CR_OPTIONS,
    isExtraExperienceValue,
  } from '@vtt/shared/system/dnd.js';

  import { MODAL_BUTTON_LABELS } from '../actor/constants';
  import {
    CREATURE_CHALLENGE_LABELS,
    CREATURE_EXTRA_EXPERIENCE_OPTIONS,
    EXTRA_EXPERIENCE_FORMAT_OPTIONS,
    NO_EXTRA_EXPERIENCE,
  } from './constants';

  /** Опасность существа из окна — уходит на лист одной правкой */
  export interface CreatureChallengeResult {
    challengeRating: string;
    /** Опыт в логове или за мифическое столкновение; `null` — его нет */
    extraExperience: CreatureExtraExperience | null;
  }

  interface Props {
    open: boolean;
    /** Показатель опасности существа: «5», «1/2», «—» */
    challengeRating: string;
    /** Дополнительный опыт существа; `null` — его нет */
    extraExperience: CreatureExtraExperience | null;
  }

  const props = defineProps<Props>();

  const emit = defineEmits<{
    'update:open': [value: boolean];
    'apply': [result: CreatureChallengeResult];
  }>();

  const isOpen = computed({
    get: () => props.open,
    set: (value) => emit('update:open', value),
  });

  const draftChallengeRating = ref(props.challengeRating);

  const draftExtraKind = ref<
    CreatureExtraExperienceKind | typeof NO_EXTRA_EXPERIENCE
  >(NO_EXTRA_EXPERIENCE);

  /** Число дополнительного опыта; `null` — поле пустое */
  const draftExtraValue = ref<number | null>(null);

  const hasExtraExperience = computed(
    () => draftExtraKind.value !== NO_EXTRA_EXPERIENCE,
  );

  /**
   * Заводит черновик по данным листа. Окно живёт в шапке постоянно, поэтому
   * черновик собирается на каждом открытии — иначе оно показывало бы то
   * существо, с которым его открыли впервые.
   */
  watch(
    () => props.open,
    (opened) => {
      if (!opened) {
        return;
      }

      draftChallengeRating.value = props.challengeRating;
      draftExtraKind.value = props.extraExperience?.kind ?? NO_EXTRA_EXPERIENCE;
      draftExtraValue.value = props.extraExperience?.value ?? null;
    },
  );

  /**
   * Дополнительный опыт из черновика. Выбран, но без числа — его нет: нулевой
   * опыт в шапке листа ни о чём не говорит.
   *
   * @returns опыт либо `null`
   */
  function readDraftExtraExperience(): CreatureExtraExperience | null {
    const kind = draftExtraKind.value;
    const value = draftExtraValue.value;

    return kind !== NO_EXTRA_EXPERIENCE && isExtraExperienceValue(value)
      ? { kind, value }
      : null;
  }

  /** Отдаёт уровень опасности на лист и закрывает окно */
  function applyChallengeRating(): void {
    emit('apply', {
      challengeRating: draftChallengeRating.value,
      extraExperience: readDraftExtraExperience(),
    });

    isOpen.value = false;
  }
</script>

<template>
  <UDraggableModal
    v-model:open="isOpen"
    :draggable="false"
    :resizable="false"
    :blocking="true"
    :min-width="400"
    :min-height="300"
    :title="CREATURE_CHALLENGE_LABELS.title"
    :z-index="Z_INDEX.MODAL_ELEVATED"
  >
    <template #body>
      <div class="space-y-4">
        <UFormField :label="CREATURE_CHALLENGE_LABELS.title">
          <USelect
            v-model="draftChallengeRating"
            :items="CR_OPTIONS"
            value-key="value"
            label-key="label"
            size="sm"
            class="w-full"
          />
        </UFormField>

        <p class="text-xs leading-relaxed text-dimmed">
          {{ CREATURE_CHALLENGE_LABELS.hint }}
        </p>

        <UFormField :label="CREATURE_CHALLENGE_LABELS.extraExperience">
          <USelect
            v-model="draftExtraKind"
            :items="CREATURE_EXTRA_EXPERIENCE_OPTIONS"
            value-key="value"
            label-key="label"
            size="sm"
            class="w-full"
          />
        </UFormField>

        <UFormField
          v-if="hasExtraExperience"
          :label="CREATURE_CHALLENGE_LABELS.extraExperienceValue"
        >
          <UInputNumber
            v-model="draftExtraValue"
            :min="0"
            :format-options="EXTRA_EXPERIENCE_FORMAT_OPTIONS"
            size="sm"
            class="w-full"
          />
        </UFormField>

        <!-- Кнопки -->
        <div class="flex justify-end gap-2 pt-2">
          <UButton
            variant="ghost"
            color="neutral"
            size="sm"
            @click.left.exact.prevent="isOpen = false"
          >
            {{ MODAL_BUTTON_LABELS.cancel }}
          </UButton>

          <UButton
            color="primary"
            size="sm"
            @click.left.exact.prevent="applyChallengeRating"
          >
            {{ MODAL_BUTTON_LABELS.apply }}
          </UButton>
        </div>
      </div>
    </template>
  </UDraggableModal>
</template>
