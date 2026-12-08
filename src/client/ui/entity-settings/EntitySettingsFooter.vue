<script setup lang="ts">
  /** Подвал окна настроек: удаление, отмена и сохранение */
  import { MODAL_BUTTON_LABELS } from '../actor/constants';

  defineProps<{
    /** Сущность есть в мире: у той, что ещё не из мира, удалять нечего */
    canDelete: boolean;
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
    <div class="flex min-w-0 items-center">
      <UButton
        v-if="canEdit && canDelete"
        color="error"
        variant="ghost"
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
