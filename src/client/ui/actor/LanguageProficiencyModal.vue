<script setup lang="ts">
  import { computed, ref, watch } from 'vue';

  import UDraggableModal from '@/shared_ui/components/UDraggableModal.vue';
  import { Z_INDEX } from '@/shared_ui/consts';
  import {
    findReferenceLanguage,
    getLanguageLabel,
    LANGUAGE_TYPES,
    RARE_LANGUAGES,
    STANDARD_LANGUAGES,
  } from '@vtt/shared/system/dnd.js';

  import { MODAL_BUTTON_LABELS, PROFICIENCY_MODAL_LABELS } from './constants';

  /** Блокирующий модал — фиксированный z-index поверх остальных */
  const MODAL_Z_INDEX = Z_INDEX.MODAL_ELEVATED;

  interface Props {
    open: boolean;
    /** Текущие владения языками */
    selected: string[];
    /**
     * Примечание к языкам — только у существа: статблок пишет часть языков
     * текстом («плюс пять других языков», телепатия). Не передано — поля нет
     */
    note?: string;
  }

  const props = defineProps<Props>();

  const emit = defineEmits<{
    'update:open': [value: boolean];
    'apply': [selected: string[], note: string];
  }>();

  /** Показывать ли поле примечания — его передаёт только лист существа */
  const hasNote = computed(() => props.note !== undefined);

  /** Локальная копия примечания */
  const localNote = ref('');

  const isOpen = computed({
    get: () => props.open,
    set: (value) => emit('update:open', value),
  });

  /** Локальная копия владений */
  const localSelected = ref<Set<string>>(new Set());

  /** Поле ввода своего языка */
  const customLanguage = ref('');

  watch(
    () => props.open,
    (opened) => {
      if (opened) {
        localSelected.value = new Set(props.selected);
        customLanguage.value = '';
        localNote.value = props.note ?? '';
      }
    },
  );

  /** Конфигурация панелей */
  const panels = computed(() => [
    {
      key: 'standard' as const,
      title: PROFICIENCY_MODAL_LABELS.languagesStandard,
      color: 'text-primary',
      items: STANDARD_LANGUAGES,
    },
    {
      key: 'rare' as const,
      title: PROFICIENCY_MODAL_LABELS.languagesRare,
      color: 'text-primary',
      items: RARE_LANGUAGES,
    },
  ]);

  /**
   * Переключает владение конкретным языком
   */
  function toggleItem(key: string): void {
    const set = new Set(localSelected.value);

    if (set.has(key)) {
      set.delete(key);
    } else {
      set.add(key);
    }

    localSelected.value = set;
  }

  /**
   * Переключает «Все» в категории
   */
  function toggleAllCategory(category: string): void {
    const panel = panels.value.find((playlist) => playlist.key === category);

    if (!panel) {
      return;
    }

    const allKeys = panel.items;
    const set = new Set(localSelected.value);
    const allSelected = allKeys.every((key) => set.has(key));

    if (allSelected) {
      for (const key of allKeys) {
        set.delete(key);
      }
    } else {
      for (const key of allKeys) {
        set.add(key);
      }
    }

    localSelected.value = set;
  }

  /**
   * Проверяет, выбраны ли все элементы категории
   */
  function isAllCategorySelected(category: string): boolean {
    const panel = panels.value.find((playlist) => playlist.key === category);

    if (!panel || panel.items.length === 0) {
      return false;
    }

    return panel.items.every((item) => localSelected.value.has(item));
  }

  /**
   * {{ PROFICIENCY_MODAL_LABELS.languagesCustomTitle }}: всё отмеченное, чего нет в списках. Порядок — тот, в котором их
   * заводили: `Set` держит порядок вставки, и записи не прыгают при правке.
   */
  const customLanguages = computed(() =>
    [...localSelected.value].filter(
      (language) => !LANGUAGE_TYPES.includes(language),
    ),
  );

  /** В поле только пробелы — заводить нечего */
  const canAddCustom = computed(() => customLanguage.value.trim().length > 0);

  /**
   * Заводит язык из поля ввода. Название, совпавшее со списочным языком (с
   * точностью до регистра; подходит и прежнее название), не удваивает запись — вместо своего языка встаёт
   * галочка в списке.
   */
  function addCustomLanguage(): void {
    const name = customLanguage.value.trim();

    if (!name) {
      return;
    }

    const sameName =
      findReferenceLanguage(name)
      ?? [...localSelected.value].find(
        (language) => language.toLowerCase() === name.toLowerCase(),
      );

    const set = new Set(localSelected.value);

    set.add(sameName ?? name);
    localSelected.value = set;
    customLanguage.value = '';
  }

  /**
   * Убирает свой язык. Списочные языки снимают галочкой, поэтому отдельной
   * кнопки удаления у них нет — а свой язык вне списков снять больше нечем.
   *
   * @param language - название своего языка
   */
  function removeCustomLanguage(language: string): void {
    const set = new Set(localSelected.value);

    set.delete(language);
    localSelected.value = set;
  }

  /**
   * Применяет выбранные владения
   */
  function applySelection(): void {
    emit('apply', [...localSelected.value], localNote.value.trim());
    isOpen.value = false;
  }
</script>

<template>
  <UDraggableModal
    v-model:open="isOpen"
    :draggable="false"
    :resizable="false"
    :blocking="true"
    :min-width="600"
    :min-height="350"
    :title="PROFICIENCY_MODAL_LABELS.languagesTitle"
    :z-index="MODAL_Z_INDEX"
  >
    <template #body>
      <div class="flex flex-col gap-3">
        <!-- 2 панели: 2 столбца -->
        <div class="grid grid-cols-2 gap-4">
          <div
            v-for="panel in panels"
            :key="panel.key"
            class="rounded-lg border border-default/50 bg-elevated/30 p-2"
          >
            <div
              class="mb-2 border-b border-default/50 pb-2 text-center text-xs font-bold tracking-wider uppercase"
              :class="panel.color"
            >
              {{ panel.title }}
            </div>

            <!-- Заголовок столбца -->
            <div
              class="mb-1 grid items-center px-1"
              style="grid-template-columns: 1fr 16px; gap: 4px"
            >
              <span />

              <UTooltip :text="PROFICIENCY_MODAL_LABELS.proficient">
                <UIcon
                  name="tabler:circle-dot"
                  class="mx-auto block h-3.5 w-3.5 text-healing"
                />
              </UTooltip>
            </div>

            <!-- Все категории -->
            <div
              class="flex items-center gap-2 rounded px-1 py-0.5 transition-colors hover:bg-accented/30"
            >
              <span class="flex-1 text-sm font-semibold text-highlighted">
                {{ PROFICIENCY_MODAL_LABELS.allPrefix }}{{ panel.title }}
              </span>

              <UCheckbox
                :model-value="isAllCategorySelected(panel.key)"
                @update:model-value="toggleAllCategory(panel.key)"
              />
            </div>

            <!-- Список -->
            <div
              v-for="item in panel.items"
              :key="item"
              class="flex items-center gap-2 rounded px-1 py-0.5 transition-colors hover:bg-accented/30"
            >
              <span class="flex-1 truncate text-sm text-toned">
                {{ getLanguageLabel(item) }}
              </span>

              <UCheckbox
                :model-value="localSelected.has(item)"
                @update:model-value="toggleItem(item)"
              />
            </div>
          </div>
        </div>

        <!-- {{ PROFICIENCY_MODAL_LABELS.languagesCustomTitle }}: списками мир не исчерпывается — тайное наречие стола,
          язык из домашнего сеттинга. Заводят их прямо здесь и хранят наравне со
          списочными, поэтому в лист они попадают обычными языками -->
        <div class="rounded-lg border border-default/50 bg-elevated/30 p-2">
          <div
            class="mb-2 border-b border-default/50 pb-2 text-center text-xs font-bold tracking-wider text-primary uppercase"
          >
            {{ PROFICIENCY_MODAL_LABELS.languagesCustomTitle }}
          </div>

          <div class="flex items-center gap-2">
            <UInput
              v-model="customLanguage"
              :placeholder="PROFICIENCY_MODAL_LABELS.languagesCustomPlaceholder"
              size="sm"
              class="flex-1"
              @keydown.enter.prevent="addCustomLanguage"
            />

            <UButton
              icon="tabler:plus"
              color="primary"
              variant="soft"
              size="sm"
              :disabled="!canAddCustom"
              @click.left.exact.prevent="addCustomLanguage"
            >
              {{ MODAL_BUTTON_LABELS.add }}
            </UButton>
          </div>

          <div
            v-if="customLanguages.length > 0"
            class="mt-2 grid grid-cols-3 gap-x-4"
          >
            <div
              v-for="language in customLanguages"
              :key="language"
              class="flex items-center gap-2 rounded px-1 py-0.5 transition-colors hover:bg-accented/30"
            >
              <span class="flex-1 truncate text-sm text-toned">
                {{ language }}
              </span>

              <UButton
                icon="tabler:trash"
                color="error"
                variant="ghost"
                size="xs"
                :aria-label="`${PROFICIENCY_MODAL_LABELS.languageRemovePrefix}${language}${PROFICIENCY_MODAL_LABELS.languageRemoveSuffix}`"
                @click.left.exact.prevent="removeCustomLanguage(language)"
              />
            </div>
          </div>

          <div
            v-else
            class="px-1 py-0.5 text-xs text-dimmed italic"
          >
            {{ PROFICIENCY_MODAL_LABELS.languagesCustomEmpty }}
          </div>
        </div>

        <div
          v-if="hasNote"
          class="rounded-lg border border-default/50 bg-elevated/30 p-2"
        >
          <div
            class="mb-2 border-b border-default/50 pb-2 text-center text-xs font-bold tracking-wider text-primary uppercase"
          >
            {{ PROFICIENCY_MODAL_LABELS.languagesNoteTitle }}
          </div>

          <UInput
            v-model="localNote"
            :placeholder="PROFICIENCY_MODAL_LABELS.languagesNotePlaceholder"
            size="sm"
            class="w-full"
          />
        </div>

        <!-- Кнопки -->
        <div class="flex justify-end gap-2 pt-1">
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
            @click.left.exact.prevent="applySelection"
          >
            {{ MODAL_BUTTON_LABELS.apply }}
          </UButton>
        </div>
      </div>
    </template>
  </UDraggableModal>
</template>
