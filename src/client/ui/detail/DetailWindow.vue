<script setup lang="ts">
  /**
   * Окно записи: общая шапка всех карточек просмотра и форм правки системы.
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
    DETAIL_UNTITLED,
    DETAIL_WINDOW_UI,
    HEADER_CONTROLS_SELECTOR,
  } from './constants';

  interface Props {
    /** Открыто ли окно */
    open: boolean;
    /** Название записи; у новой записи оно пустое — шапка пишет «Без названия» */
    title: string;
    /** Английское название или другая строка под названием */
    subtitle?: string;
    /** Вид записи: подпись над названием и значок, когда картинки нет */
    kind?: DetailKind;
    /** Подпись вместо названия вида: у форм правки — «Редактировать оружие» */
    kindLabel?: string;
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
    /** Место окна, которое помнит менеджер окон; главнее смещения */
    savedPosition?: { x: number; y: number };
    /** Размер окна, который помнит менеджер окон */
    savedSize?: { width: number; height: number };
    /**
     * Окно требует ответа: затемняет фон, стоит по центру, не двигается и не
     * сворачивается
     */
    blocking?: boolean;
    /**
     * Имя окна, под которым хост помнит его место и размер. Обязательно:
     * без него все карточки, открытые на месте, делили бы одну память — хост
     * взял бы имя этого общего компонента.
     */
    persistKey: string;
  }

  const props = withDefaults(defineProps<Props>(), {
    subtitle: undefined,
    kind: undefined,
    kindLabel: undefined,
    image: undefined,
    icon: undefined,
    sourceKey: undefined,
    source: undefined,
    positionOffset: undefined,
    savedPosition: undefined,
    savedSize: undefined,
  });

  const emit = defineEmits<{
    'update:open': [value: boolean];
    'bring-to-front': [];
  }>();

  const slots = defineSlots<{
    /** Содержимое окна под шапкой */
    default?: () => unknown;
    /** Дополнительные бейджи верхнего ряда */
    badges?: () => unknown;
    /** Круглые кнопки левее «свернуть» и «закрыть» */
    actions?: () => unknown;
    /** Своё содержимое рамки слева от названия вместо картинки или значка */
    image?: () => unknown;
    /** Своя строка вместо картинки с названием: у эффекта она правится */
    heading?: () => unknown;
    /** Кнопки под содержимым: у форм правки — «Отмена» и «Сохранить» */
    footer?: () => unknown;
  }>();

  const windowRef = ref<InstanceType<typeof UDraggableModal> | null>(null);

  /**
   * Начальная позиция каскадного расположения. Computed не пересоздаёт объект
   * на каждую отрисовку — иначе окно прыгало бы к ней снова и снова.
   */
  const initialPosition = computed(() => {
    if (props.savedPosition) {
      return props.savedPosition;
    }

    return props.positionOffset
      ? { x: props.positionOffset, y: props.positionOffset }
      : undefined;
  });

  /** Подпись верхнего ряда: своя или название вида записи */
  const headerLabel = computed(() => props.kindLabel ?? props.kind?.label);

  /** Название в шапке; пустое бывает у новой записи, пока его не ввели */
  const headerTitle = computed(() => props.title.trim() || DETAIL_UNTITLED);

  /** Незаполненное название приглушено, чтобы не читалось как настоящее */
  const titleColorClass = computed(() =>
    props.title.trim() ? 'text-highlighted' : 'text-dimmed',
  );

  /**
   * Значок в рамке, когда картинки нет или она не загрузилась. Стёртый в форме
   * значок — пустая строка — тоже уступает значку вида записи.
   */
  const fallbackIcon = computed(
    () => props.icon?.trim() || props.kind?.icon || '',
  );

  /** Рамка слева от названия нужна, только когда в неё есть что поставить */
  const hasImageFrame = computed(() =>
    Boolean(fallbackIcon.value || props.image || slots.image),
  );

  /** Блокирующее окно не двигается — и курсор перетаскивания не обещает */
  const headerCursorClass = computed(() =>
    props.blocking ? 'cursor-default' : 'cursor-move',
  );

  /** Сворачивает окно в шторку: содержимое и вкладка дожидаются разворота */
  function minimize(): void {
    if (props.blocking) {
      return;
    }

    windowRef.value?.setMinimized(true);
  }

  /**
   * Двойной клик по шапке сворачивает окно, как и штатную шапку приложения.
   * Кнопки и поля шапки не в счёт: в поле двойной клик выделяет слово.
   *
   * @param event - двойной клик
   */
  function handleHeaderDoubleClick(event: MouseEvent): void {
    if (
      event.target instanceof Element
      && event.target.closest(HEADER_CONTROLS_SELECTOR)
    ) {
      return;
    }

    minimize();
  }
</script>

<template>
  <UDraggableModal
    ref="windowRef"
    :open="open"
    :title="headerTitle"
    :saved-position="initialPosition"
    :saved-size="savedSize"
    :persist-key="persistKey"
    :ui="DETAIL_WINDOW_UI"
    :blocking="blocking"
    :draggable="!blocking"
    :resizable="!blocking"
    hide-header
    @update:open="emit('update:open', $event)"
    @bring-to-front="emit('bring-to-front')"
  >
    <template #body>
      <header
        class="shrink-0 px-4 pt-3 select-none"
        :class="headerCursorClass"
        @dblclick="handleHeaderDoubleClick"
      >
        <div class="flex items-start gap-3">
          <div
            class="flex min-h-8 min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1"
          >
            <span
              v-if="headerLabel"
              class="font-serif text-sm tracking-wider text-primary"
            >
              {{ headerLabel }}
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
              v-if="!blocking"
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

        <slot name="heading">
          <div class="mt-1.5 flex items-center gap-3">
            <div
              v-if="hasImageFrame"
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
                class="font-serif text-xl leading-tight font-semibold tracking-wide wrap-break-word"
                :class="titleColorClass"
              >
                {{ headerTitle }}
              </h2>

              <p
                v-if="subtitle"
                class="mt-0.5 text-sm wrap-break-word text-muted"
              >
                {{ subtitle }}
              </p>
            </div>
          </div>
        </slot>
      </header>

      <div class="flex min-h-0 flex-1 flex-col px-4 pt-3 pb-4">
        <slot />
      </div>

      <!-- Кнопки стоят в теле окна, а не в его подвале: подвал приложения
        отчёркнут линией, а в окнах записей разделительных линий нет -->
      <div
        v-if="$slots.footer"
        class="shrink-0 px-4 pb-4"
      >
        <slot name="footer" />
      </div>
    </template>
  </UDraggableModal>
</template>
