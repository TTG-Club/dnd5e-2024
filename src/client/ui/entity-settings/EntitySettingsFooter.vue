<script setup lang="ts">
  /** Подвал окна настроек: ID сущности, удаление, отмена и сохранение */
  import { MODAL_BUTTON_LABELS } from '../actor/constants';

  defineProps<{
    /** ID сущности мира; у сущности не из мира его нет — и удалять нечего */
    entityId?: string;
    /** Править может мастер или владелец */
    canEdit: boolean;
    isSaving: boolean;
    hasChanges: boolean;
  }>();

  const emit = defineEmits<{
    remove: [];
    cancel: [];
    save: [];
  }>();
</script>

<template>
  <div class="flex w-full items-center justify-between gap-3">
    <div class="flex min-w-0 items-center gap-3">
      <span
        v-if="entityId"
        class="truncate text-xs text-dimmed"
      >
        ID: {{ entityId }}
      </span>

      <UButton
        v-if="canEdit && entityId"
        color="error"
        variant="ghost"
        size="xs"
        icon="tabler:trash"
        @click.left.exact.prevent="emit('remove')"
      >
        {{ MODAL_BUTTON_LABELS.remove }}
      </UButton>
    </div>

    <div class="flex shrink-0 gap-2">
      <UButton
        color="neutral"
        variant="soft"
        @click.left.exact.prevent="emit('cancel')"
      >
        {{ MODAL_BUTTON_LABELS.cancel }}
      </UButton>

      <UButton
        v-if="canEdit"
        color="primary"
        :loading="isSaving"
        :disabled="!hasChanges"
        @click.left.exact.prevent="emit('save')"
      >
        {{ MODAL_BUTTON_LABELS.save }}
      </UButton>
    </div>
  </div>
</template>
