<script setup lang="ts">
  /**
   * Окно просмотра записи: общая шапка всех карточек системы.
   *
   * Шапку окно рисует само (`hide-header`): в штатной шапке приложения
   * название стоит в одном ряду с бейджами и кнопками и длинное в них
   * упирается. Здесь бейджи и кнопки — верхним рядом, а название под ними во
   * всю ширину окна. Перетаскивание хост вешает на первый `header` внутри
   * окна, то есть на эту шапку; свёрнутое окно показывает шторку хоста.
   */
  import type { SourceDefinition } from '@vtt/shared';

  import type { DetailKind } from './constants';

  import { computed, ref } from 'vue';

  import { ItemImage } from '@/shared_ui/components';
  import UDraggableModal from '@/shared_ui/components/UDraggableModal.vue';

  import { MODAL_BUTTON_LABELS } from '../actor/constants';
  import SourceBadge from '../actor/SourceBadge.vue';
  import { WindowHeaderButton } from '../window';
  import {
    DETAIL_IMAGE_FRAME_CLASS,
    DETAIL_SRD_LABEL,
    DETAIL_WINDOW_UI,
  } from './constants';

  const props = defineProps<{
    /** Открыто ли окно */
    open: boolean;
    /** Название записи */
    title: string;
    /** Английское название или другая строка под названием */
    subtitle?: string;
    /** Вид записи: подпись над названием и значок, когда картинки нет */
    kind?: DetailKind;
    /** Своя картинка записи */
    image?: string;
    /** Значок без картинки, если он точнее значка вида записи */
    icon?: string;
    /** Ключ источника для бейджа (PHB, DMG…) */
    sourceKey?: string;
    /** Определение источника, вписанное вместе с записью (авторская книга) */
    source?: SourceDefinition;
    /** Показывать бейдж «SRD» */
    isSrd?: boolean;
    /** Смещение окна для каскадного расположения */
    positionOffset?: number;
    /**
     * Имя окна, под которым хост помнит его место и размер. Обязательно:
     * без него все карточки, открытые на месте, делили бы одну память — хост
     * взял бы имя этого общего компонента.
     */
    persistKey: string;
  }>();

  const emit = defineEmits<{
    'update:open': [value: boolean];
    'bring-to-front': [];
  }>();

  defineSlots<{
    /** Содержимое окна под шапкой */
    default?: () => unknown;
    /** Дополнительные бейджи верхнего ряда */
    badges?: () => unknown;
    /** Круглые кнопки левее «свернуть» и «закрыть» */
    actions?: () => unknown;
    /** Своё содержимое рамки слева от названия вместо картинки или значка */
    image?: () => unknown;
  }>();

  const windowRef = ref<InstanceType<typeof UDraggableModal> | null>(null);

  /**
   * Начальная позиция каскадного расположения. Computed не пересоздаёт объект
   * на каждую отрисовку — иначе окно прыгало бы к ней снова и снова.
   */
  const initialPosition = computed(() =>
    props.positionOffset
      ? { x: props.positionOffset, y: props.positionOffset }
      : undefined,
  );

  /** Значок в рамке, когда картинки нет или она не загрузилась */
  const fallbackIcon = computed(() => props.icon ?? props.kind?.icon ?? '');

  /** Сворачивает окно в шторку: содержимое и вкладка дожидаются разворота */
  function minimize(): void {
    windowRef.value?.setMinimized(true);
  }

  /**
   * Двойной клик по шапке сворачивает окно, как и штатную шапку приложения.
   *
   * @param event - двойной клик
   */
  function handleHeaderDoubleClick(event: MouseEvent): void {
    if (event.target instanceof Element && event.target.closest('button')) {
      return;
    }

    minimize();
  }
</script>

<template>
  <UDraggableModal
    ref="windowRef"
    :open="open"
    :title="title"
    :saved-position="initialPosition"
    :persist-key="persistKey"
    :ui="DETAIL_WINDOW_UI"
    resizable
    hide-header
    @update:open="emit('update:open', $event)"
    @bring-to-front="emit('bring-to-front')"
  >
    <template #body>
      <header
        class="shrink-0 cursor-move px-4 pt-3 select-none"
        @dblclick="handleHeaderDoubleClick"
      >
        <div class="flex items-start gap-3">
          <div
            class="flex min-h-8 min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1"
          >
            <span
              v-if="kind"
              class="font-serif text-sm tracking-wider text-primary"
            >
              {{ kind.label }}
            </span>

            <SourceBadge
              :source-key="sourceKey"
              :source="source"
            />

            <UBadge
              v-if="isSrd"
              :label="DETAIL_SRD_LABEL"
              color="primary"
              variant="subtle"
              size="sm"
            />

            <slot name="badges" />
          </div>

          <div class="flex shrink-0 items-center gap-2">
            <slot name="actions" />

            <WindowHeaderButton
              icon="tabler:chevron-up"
              :label="MODAL_BUTTON_LABELS.minimize"
              @click="minimize"
            />

            <WindowHeaderButton
              icon="tabler:x"
              :label="MODAL_BUTTON_LABELS.close"
              @click="emit('update:open', false)"
            />
          </div>
        </div>

        <div class="mt-1.5 flex items-center gap-3">
          <div
            v-if="fallbackIcon || image || $slots.image"
            :class="DETAIL_IMAGE_FRAME_CLASS"
          >
            <slot name="image">
              <ItemImage
                :image="image"
                :icon="fallbackIcon"
                class="size-full"
              >
                <UIcon
                  :name="fallbackIcon"
                  class="size-7"
                />
              </ItemImage>
            </slot>
          </div>

          <div class="min-w-0 flex-1">
            <h2
              class="font-serif text-xl leading-tight font-semibold tracking-wide wrap-break-word text-highlighted"
            >
              {{ title }}
            </h2>

            <p
              v-if="subtitle"
              class="mt-0.5 text-sm wrap-break-word text-muted"
            >
              {{ subtitle }}
            </p>
          </div>
        </div>
      </header>

      <div class="flex min-h-0 flex-1 flex-col px-4 pt-3 pb-4">
        <slot />
      </div>
    </template>
  </UDraggableModal>
</template>
