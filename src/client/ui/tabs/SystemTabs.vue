<script setup lang="ts" generic="TabItem extends TabsItem">
  /**
   * Вкладки окон системы: `UTabs` с общим стилем, который включается одним
   * пропом. `brand` — золотая капсула, как у вкладок приложения («Настроить
   * сцену»); без него — обычные вкладки Nuxt UI. Слоты и остальные пропы — как
   * у `UTabs`; `ui` дополняет классы стиля, а не заменяет их.
   *
   * Если вкладки не помещаются, ряд листается вбок, а у края, куда ещё можно
   * листать, появляется стрелка — так же, как у вкладок приложения.
   */
  import type { TabsItem, TabsSlots } from '@nuxt/ui';
  import type { ComponentPublicInstance, VNode } from 'vue';

  import type { SystemTabsUi } from './constants';

  import { useEventListener, useResizeObserver } from '@vueuse/core';
  import {
    computed,
    h,
    nextTick,
    onMounted,
    ref,
    resolveComponent,
    shallowRef,
    useAttrs,
    watch,
    withModifiers,
  } from 'vue';

  import {
    BRAND_TABS_UI,
    PLAIN_TABS_UI,
    SYSTEM_TABS_UI_SLOTS,
    TABS_ACTIVE_TAB_SELECTOR,
    TABS_SCROLL_EDGE_TOLERANCE,
    TABS_SCROLL_ICONS,
    TABS_SCROLL_LABELS,
    TABS_SCROLL_STEP,
    TABS_SCROLL_UI,
  } from './constants';

  defineOptions({ inheritAttrs: false });

  const props = withDefaults(
    defineProps<{
      items: TabItem[];
      /** Фирменный стиль приложения; `false` — обычные вкладки Nuxt UI */
      brand?: boolean;
      /** Дополнительные классы слотов поверх стиля */
      ui?: SystemTabsUi;
    }>(),
    {
      brand: true,
      ui: undefined,
    },
  );

  const attrs = useAttrs();
  const slots = defineSlots<TabsSlots<TabItem>>();

  /** Классы слотов: сначала стиль, затем классы вызывающего */
  const tabsUi = computed<SystemTabsUi>(() => {
    const base: SystemTabsUi = props.brand ? BRAND_TABS_UI : PLAIN_TABS_UI;

    return Object.fromEntries(
      SYSTEM_TABS_UI_SLOTS.map((slot) => [
        slot,
        [base[slot], props.ui?.[slot]].filter(Boolean).join(' '),
      ]).filter(([, classes]) => classes),
    );
  });

  /** Ряд вкладок (`role="tablist"`) — прокручиваемая капсула */
  const listElement = shallowRef<HTMLElement | null>(null);

  /** Есть ли скрытые вкладки слева */
  const canScrollStart = ref(false);

  /** Есть ли скрытые вкладки справа */
  const canScrollEnd = ref(false);

  /**
   * Запоминает ряд вкладок: это родитель левой обёртки стрелки, которая
   * всегда отрисована внутри ряда (слот `list-leading`).
   *
   * @param holder - элемент обёртки или `null` при размонтировании
   */
  function captureListElement(
    holder: Element | ComponentPublicInstance | null,
  ): void {
    listElement.value =
      holder instanceof HTMLElement ? holder.parentElement : null;
  }

  /** Пересчитывает, куда ещё можно листать ряд (с допуском на дробные размеры) */
  function updateScrollState(): void {
    const tabList = listElement.value;

    if (!tabList) {
      canScrollStart.value = false;
      canScrollEnd.value = false;

      return;
    }

    canScrollStart.value = tabList.scrollLeft > TABS_SCROLL_EDGE_TOLERANCE;

    canScrollEnd.value =
      tabList.scrollLeft + tabList.clientWidth
      < tabList.scrollWidth - TABS_SCROLL_EDGE_TOLERANCE;
  }

  /**
   * Листает ряд вкладок на часть видимой ширины.
   *
   * @param direction - `-1` влево, `1` вправо
   */
  function scrollList(direction: -1 | 1): void {
    const tabList = listElement.value;

    tabList?.scrollBy({
      left: direction * tabList.clientWidth * TABS_SCROLL_STEP,
      behavior: 'smooth',
    });
  }

  /**
   * Подкручивает ряд так, чтобы выбранная вкладка была видна целиком.
   *
   * @param behavior - `smooth` при выборе вкладки, `instant` при открытии
   */
  function scrollActiveTabIntoView(behavior: 'smooth' | 'instant'): void {
    listElement.value
      ?.querySelector<HTMLElement>(TABS_ACTIVE_TAB_SELECTOR)
      ?.scrollIntoView({
        block: 'nearest',
        inline: 'nearest',
        behavior,
      });
  }

  /** После выбора вкладки у края ряда показывает её целиком */
  function handleListClick(): void {
    nextTick(() => scrollActiveTabIntoView('smooth'));
  }

  useEventListener(listElement, 'scroll', updateScrollState, { passive: true });
  useEventListener(listElement, 'click', handleListClick);
  useResizeObserver(listElement, updateScrollState);

  // Состав вкладок меняет ширину содержимого ряда, а не его размер —
  // ResizeObserver этого не заметит.
  watch(() => props.items, updateScrollState, { flush: 'post' });

  onMounted(() => {
    // Выбранная вкладка помечается после первой отрисовки ряда — ждём тик.
    nextTick(() => {
      scrollActiveTabIntoView('instant');
      updateScrollState();
    });
  });

  /**
   * Рисует стрелку прокрутки у края ряда.
   *
   * @param side - край ряда
   * @returns липкая обёртка со стрелкой или пустая обёртка, когда листать некуда
   */
  function renderScrollArrow(side: 'start' | 'end'): VNode {
    const isStart = side === 'start';
    const isArrowVisible = isStart ? canScrollStart.value : canScrollEnd.value;

    return h(
      'div',
      isStart
        ? { class: TABS_SCROLL_UI.startHolder, ref: captureListElement }
        : { class: TABS_SCROLL_UI.endHolder },
      isArrowVisible
        ? [
            h(
              'div',
              {
                class: isStart
                  ? TABS_SCROLL_UI.startFade
                  : TABS_SCROLL_UI.endFade,
              },
              [
                h(
                  'button',
                  {
                    'type': 'button',
                    'class': TABS_SCROLL_UI.button,
                    'tabindex': -1,
                    'aria-label': TABS_SCROLL_LABELS[side],
                    'onClick': withModifiers(
                      () => scrollList(isStart ? -1 : 1),
                      ['left', 'exact', 'prevent', 'stop'],
                    ),
                  },
                  [
                    h(resolveComponent('UIcon'), {
                      name: TABS_SCROLL_ICONS[side],
                      class: TABS_SCROLL_UI.icon,
                    }),
                  ],
                ),
              ],
            ),
          ]
        : [],
    );
  }

  /*
   * Рендер-функция, а не шаблон: слоты `UTabs` динамические (`#<slot>` по
   * имени из вкладки), и поштучный проброс `<slot :name>` не сводится по
   * типам. `UTabs` берём из глобальной регистрации хоста — явный импорт
   * притащил бы в бандл вторую копию Nuxt UI.
   */
  function renderTabs(): VNode {
    return h(
      resolveComponent('UTabs'),
      { ...attrs, items: props.items, ui: tabsUi.value },
      // Слоты собираются заново на каждую отрисовку: набор слотов вызывающего
      // может меняться (`v-if` на `<template #…>`).
      {
        ...slots,
        'list-leading': () => [renderScrollArrow('start')],
        'list-trailing': () => [renderScrollArrow('end')],
      },
    );
  }
</script>

<template>
  <renderTabs />
</template>
