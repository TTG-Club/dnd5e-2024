<script setup lang="ts">
  import type { CreatureSpellRef } from '@vtt/shared/system/dnd.js';

  import { computed, reactive, watch } from 'vue';

  import { Z_INDEX } from '@/shared_ui/consts';
  import {
    MAX_SPELL_SLOT_LEVEL,
    MIN_SPELL_SLOT_LEVEL,
  } from '@vtt/shared/system/dnd.js';

  import { MODAL_BUTTON_LABELS } from '../actor/constants';
  import { DETAIL_KINDS, DETAIL_SCROLL_CLASS, DetailWindow } from '../detail';
  import { CREATURE_SPELL_REF_FORM_LABELS } from './constants';

  interface Props {
    open: boolean;
    /** Правимая ссылка на заклинание группы */
    spellRef?: CreatureSpellRef;
    /** Название заклинания — заголовок окна без него ничего не говорит */
    spellName?: string;
  }

  const props = withDefaults(defineProps<Props>(), {
    spellRef: undefined,
    spellName: '',
  });

  const emit = defineEmits<{
    'update:open': [value: boolean];
    'apply': [spellRef: CreatureSpellRef];
  }>();

  const isOpen = computed({
    get: () => props.open,
    set: (value) => emit('update:open', value),
  });

  /** Правка идёт по копии: до «Применить» запись существа не меняется */
  const form = reactive<{ castLevel: number | null; note: string }>({
    castLevel: null,
    note: '',
  });

  watch(
    () => [props.open, props.spellRef] as const,
    ([opened, spellRef]) => {
      if (!opened || !spellRef) {
        return;
      }

      form.castLevel = spellRef.castLevel ?? null;
      form.note = spellRef.note ?? '';
    },
    { immediate: true },
  );

  function applyRef(): void {
    if (!props.spellRef) {
      return;
    }

    const note = form.note.trim();

    emit('apply', {
      ...props.spellRef,
      castLevel: form.castLevel ?? undefined,
      note: note || undefined,
    });

    isOpen.value = false;
  }
</script>

<template>
  <DetailWindow
    v-model:open="isOpen"
    :kind="DETAIL_KINDS.spell"
    :kind-label="CREATURE_SPELL_REF_FORM_LABELS.title"
    :title="spellName"
    persist-key="CreatureSpellRefModal"
    blocking
    :min-width="420"
    :min-height="260"
    :z-index="Z_INDEX.MODAL_ELEVATED"
  >
    <template #default>
      <div
        class="space-y-3"
        :class="DETAIL_SCROLL_CLASS"
      >
        <p class="text-xs leading-relaxed text-dimmed">
          {{ CREATURE_SPELL_REF_FORM_LABELS.hint }}
        </p>

        <div class="space-y-1">
          <div class="flex items-center justify-between gap-4">
            <span class="text-sm text-toned">
              {{ CREATURE_SPELL_REF_FORM_LABELS.castLevel }}
            </span>

            <UInputNumber
              v-model="form.castLevel"
              :min="MIN_SPELL_SLOT_LEVEL"
              :max="MAX_SPELL_SLOT_LEVEL"
              size="sm"
              class="w-56 shrink-0"
            />
          </div>

          <p class="text-xs leading-relaxed text-dimmed">
            {{ CREATURE_SPELL_REF_FORM_LABELS.castLevelOwn }}
          </p>
        </div>

        <div class="border-t border-muted" />

        <div class="space-y-1">
          <div class="flex items-center justify-between gap-4">
            <span class="text-sm text-toned">
              {{ CREATURE_SPELL_REF_FORM_LABELS.note }}
            </span>

            <UInput
              v-model="form.note"
              :placeholder="CREATURE_SPELL_REF_FORM_LABELS.notePlaceholder"
              size="sm"
              class="w-56 shrink-0"
            />
          </div>

          <p class="text-xs leading-relaxed text-dimmed">
            {{ CREATURE_SPELL_REF_FORM_LABELS.noteHint }}
          </p>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex justify-end gap-2">
        <UButton
          variant="ghost"
          color="neutral"
          @click.left.exact.prevent="isOpen = false"
        >
          {{ MODAL_BUTTON_LABELS.cancel }}
        </UButton>

        <UButton
          color="primary"
          @click.left.exact.prevent="applyRef"
        >
          {{ MODAL_BUTTON_LABELS.apply }}
        </UButton>
      </div>
    </template>
  </DetailWindow>
</template>
