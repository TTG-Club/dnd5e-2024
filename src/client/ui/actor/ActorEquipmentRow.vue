<script setup lang="ts">
  // Корневой вход `@nuxt/ui` — это Nuxt-модуль, типы компонентов он не отдаёт
  import type { DropdownMenuItem } from '@nuxt/ui/components/DropdownMenu.vue';

  import type {
    DnDGameItem,
    InventoryDropPosition,
  } from '@vtt/shared/system/dnd.js';

  import type { EquipmentAmmunitionBadge, SheetRowStat } from './sheetRowTypes';

  import { computed } from 'vue';

  import { ItemImage } from '@/shared_ui/components';
  import {
    canHoldInOffHand,
    isAwaitingAttunement,
    isItemDepleted,
    isOffHandWeapon,
    isVersatileWeapon,
  } from '@vtt/shared/system/dnd.js';

  import {
    EQUIPMENT_BADGE_HINTS,
    EQUIPMENT_BADGE_LABELS,
    EQUIPMENT_CONTAINER_LABELS,
    EQUIPMENT_CONTAINER_OPEN_BUTTON_CLASS,
    EQUIPMENT_CONTAINER_OPEN_ICON,
    EQUIPMENT_EQUIP_ACTION_LABELS,
    EQUIPMENT_ROW_MENU_UI,
    SHEET_ROW_ARIA_LABELS,
    SHEET_ROW_DAMAGE_STAT_KEY,
  } from './constants';
  import SheetRowStats from './SheetRowStats.vue';
  import { getItemIcon } from './utils/itemIcon';
  import WeaponIcon from './WeaponIcon.vue';

  interface Props {
    /** Предмет снаряжения */
    item: DnDGameItem;
    /** Подпись под названием: категория и вид предмета */
    subtitle?: string;
    /** Плитки параметров: атака и урон оружия, КД доспеха, цена, вес */
    stats?: SheetRowStat[];
    /** Пункты меню строки — общие для правой кнопки мыши и «⋮» */
    menuItems?: DropdownMenuItem[][];
    /** Надеть нельзя: на персонаже уже другой доспех */
    isEquipBlocked?: boolean;
    /** Лист в режиме правки: нажатие по строке описание не открывает */
    isEditMode?: boolean;
    /** Чем заряжено стрелковое оружие; нет — значка нет */
    ammunition?: EquipmentAmmunitionBadge;
    /** Предмет — мешок, и его можно открыть: показать кнопку «Открыть» */
    canOpenContainer?: boolean;
    /**
     * Тащат ли сейчас эту строку на новое место. Функцией — по той же причине,
     * что и `resolveDropPosition`
     */
    resolveIsDragged?: (itemId: string) => boolean;
    /**
     * С какой стороны строки показать черту вставки. Функцией, а не готовым
     * значением: значение читал бы список, и каждая смена места под курсором
     * перерисовывала бы все строки разом — жест шёл рывками. Так место читает
     * сама строка, и перерисовываются только две: откуда черта ушла и куда
     * пришла
     */
    resolveDropPosition?: (itemId: string) => InventoryDropPosition | undefined;
  }

  /**
   * Черта места вставки. Рисуется псевдоэлементом в промежутке между строками:
   * отдельный элемент сдвигал бы список под курсором, и цель убегала бы
   */
  const DROP_MARK_BASE_CLASS =
    'before:pointer-events-none before:absolute before:inset-x-0 before:h-0.5 before:rounded-full before:bg-primary';

  const DROP_MARK_POSITION_CLASSES: Record<InventoryDropPosition, string> = {
    before: 'before:-top-1.25',
    after: 'before:-bottom-1.25',
  };

  const props = withDefaults(defineProps<Props>(), {
    subtitle: '',
    stats: () => [],
    menuItems: () => [],
    isEquipBlocked: false,
    isEditMode: false,
    ammunition: undefined,
    canOpenContainer: false,
    resolveIsDragged: undefined,
    resolveDropPosition: undefined,
  });

  /** Строку сейчас тащат на новое место в списке */
  const isDragged = computed(
    () => props.resolveIsDragged?.(props.item.id) ?? false,
  );

  /** Сторона строки, с которой встанет перетаскиваемый предмет */
  const dropPosition = computed(() =>
    props.resolveDropPosition?.(props.item.id),
  );

  const emit = defineEmits<{
    /** Открыть описание предмета */
    'open': [];
    /** Надеть или снять предмет */
    'toggle-equip': [];
    /** Бросок атаки с плитки «Атака»: попадание, затем урон */
    'roll': [];
    /** Бросок только урона с плитки «Урон» */
    'roll-damage': [];
    /** Новое количество предмета */
    'update:quantity': [quantity: number];
    /** Начало перетаскивания строки (хотбар и передача предмета) */
    'dragstart': [event: DragEvent];
    /**
     * Над строкой что-то держат: верхняя половина — «перед», нижняя — «после».
     * Предмет строки едет в событии: списку хватает одного обработчика на все
     * строки, без замыкания на каждую
     */
    'dragover': [
      event: DragEvent,
      item: DnDGameItem,
      position: InventoryDropPosition,
    ];
    /** Перетаскивание строки закончилось — где бы её ни отпустили */
    'dragend': [];
    /** Открыть окно мешка */
    'open-container': [];
  }>();

  /** Значок предмета для не-оружия: у оружия его рисует `WeaponIcon` */
  const itemIcon = computed(() => getItemIcon(props.item));

  /** Универсальное оружие: хват меняется пунктом меню */
  const isVersatile = computed(() => isVersatileWeapon(props.item));

  const isTwoHanded = computed(
    () => isVersatile.value && Boolean(props.item.twoHandedGrip),
  );

  /** Оружие во второй руке: отметка ставится пунктом меню */
  const isOffHand = computed(() => isOffHandWeapon(props.item));

  /**
   * Надетое одноручное оружие вне второй руки — в основной. Значок парный ко
   * «Второй руке»: по двум строкам одинаковых кинжалов видно, какой где.
   * При двуручном хвате руку называет его значок.
   */
  const isMainHand = computed(
    () =>
      Boolean(props.item.equipped)
      && canHoldInOffHand(props.item)
      && !isOffHand.value
      && !isTwoHanded.value,
  );

  /**
   * Настройки ждёт предмет, который её требует, но ещё не получил: его свойства
   * не работают, и значок об этом предупреждает. У необязательной настройки
   * (`optional`) предупреждения нет — предмет работает и без неё.
   */
  const isAttunementRequired = computed(() => isAwaitingAttunement(props.item));

  const isAttuned = computed(
    () =>
      Boolean(props.item.isAttuned)
      && props.item.magicAttunement !== undefined
      && props.item.magicAttunement !== 'none',
  );

  const equipActionLabel = computed(() =>
    props.item.equipped
      ? EQUIPMENT_EQUIP_ACTION_LABELS.unequip
      : EQUIPMENT_EQUIP_ACTION_LABELS.equip,
  );

  /**
   * Заблокированная кнопка объясняет подсказкой, почему она не нажимается;
   * подпись для скринридера остаётся действием — недоступность он читает по
   * `aria-disabled`.
   */
  const equipTooltip = computed(() =>
    props.isEquipBlocked
      ? EQUIPMENT_EQUIP_ACTION_LABELS.blocked
      : equipActionLabel.value,
  );

  const equipButtonClass = computed(() => {
    if (props.isEquipBlocked) {
      return 'cursor-not-allowed border-default/40 bg-default/20 text-dimmed';
    }

    return props.item.equipped
      ? 'cursor-pointer border-primary/60 bg-primary/15 text-primary'
      : 'cursor-pointer border-default/50 bg-default/40 text-muted hover:border-primary/60';
  });

  /** Предмет закончился: строка остаётся, но тускнеет */
  const isDepleted = computed(() => isItemDepleted(props.item));

  /**
   * Закончившийся предмет виден по тусклой строке. Надетый строку не красит:
   * о нём говорят горящий значок и метка «Надет» — так же, как значок у
   * подготовленного заклинания, и списки обеих вкладок читаются одинаково.
   */
  const rowClass = computed(() => {
    const classes: string[] = [];

    // Строка в пути тускнеет сильнее закончившегося предмета: видно, что тащат
    if (isDragged.value) {
      classes.push('opacity-40');
    } else if (isDepleted.value) {
      classes.push('opacity-60');
    }

    if (dropPosition.value) {
      classes.push(
        DROP_MARK_BASE_CLASS,
        DROP_MARK_POSITION_CLASSES[dropPosition.value],
      );
    }

    return classes;
  });

  const quantity = computed(() => props.item.quantity ?? 1);

  const isDecreaseDisabled = computed(() => quantity.value <= 0);

  /** Нажатие по строке открывает описание — вне режима правки листа */
  function handleOpen(): void {
    if (props.isEditMode) {
      return;
    }

    emit('open');
  }

  function handleEquipToggle(): void {
    if (props.isEquipBlocked) {
      return;
    }

    emit('toggle-equip');
  }

  function handleDecrease(): void {
    emit('update:quantity', quantity.value - 1);
  }

  function handleIncrease(): void {
    emit('update:quantity', quantity.value + 1);
  }

  /**
   * Количество, вписанное от руки: у стопки в полсотни стрел «+» нажимают не
   * пятьдесят раз.
   *
   * @param event - событие изменения поля ввода
   */
  function handleQuantityInput(event: Event): void {
    if (!(event.target instanceof HTMLInputElement)) {
      return;
    }

    emit('update:quantity', Number(event.target.value));
  }

  function handleOpenContainer(): void {
    emit('open-container');
  }

  function handleDragStart(event: DragEvent): void {
    emit('dragstart', event);
  }

  /**
   * Сообщает, с какой стороны строки держат перетаскиваемое: граница — середина
   * строки. Принять ли жест, решает список — строка не знает, что тащат.
   *
   * @param event - событие dragover
   */
  function handleDragOver(event: DragEvent): void {
    const row = event.currentTarget;

    if (!(row instanceof HTMLElement)) {
      return;
    }

    const bounds = row.getBoundingClientRect();

    emit(
      'dragover',
      event,
      props.item,
      event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after',
    );
  }

  function handleDragEnd(): void {
    emit('dragend');
  }

  /**
   * Бросок с плитки: «Атака» ведёт обычным путём удара (попадание, затем
   * урон), «Урон» катит только урон — игроки бросают его и отдельно от атаки.
   *
   * @param stat - нажатая плитка
   */
  function handleRoll(stat: SheetRowStat): void {
    if (stat.key === SHEET_ROW_DAMAGE_STAT_KEY) {
      emit('roll-damage');

      return;
    }

    emit('roll');
  }
</script>

<template>
  <UContextMenu
    :items="menuItems"
    :ui="EQUIPMENT_ROW_MENU_UI"
  >
    <!-- Свой @container: строка перестраивается по ширине самого списка, а не
      окна — лист персонажа бывает узким и на широком экране -->
    <div
      class="@container relative flex flex-col rounded-lg border border-default/50 bg-elevated/20 transition-colors hover:border-primary/60"
      :class="rowClass"
      :draggable="true"
      @dragstart="handleDragStart"
      @dragover="handleDragOver"
      @dragend="handleDragEnd"
    >
      <!-- Перестроение по ступени контейнера, а не по факту переполнения: до
        @xl (36rem) значок с названием занимают всю первую строку, а плитки,
        количество и меню уходят на вторую. Иначе раскладка зависела бы от длины
        названия и соседние строки выглядели бы по-разному -->
      <div class="relative flex flex-wrap items-center gap-x-3 gap-y-2 p-3">
        <div
          class="flex w-full min-w-0 items-center gap-3 @xl:w-auto @xl:flex-1"
        >
          <UTooltip :text="equipTooltip">
            <button
              type="button"
              class="relative z-10 flex size-10 shrink-0 items-center justify-center rounded-lg border transition-colors"
              :class="equipButtonClass"
              :aria-disabled="isEquipBlocked"
              :aria-pressed="item.equipped"
              :aria-label="`${equipActionLabel}: ${item.name}`"
              @click.left.exact.prevent.stop="handleEquipToggle"
            >
              <!-- Картинка меньше кнопки: по её рамке и фону видно, надет ли
                предмет -->
              <ItemImage
                :image="item.image"
                :icon="itemIcon"
                class="size-8"
              >
                <WeaponIcon
                  v-if="item.type === 'weapon'"
                  :base-type="item.baseType"
                  :range-type="item.rangeType"
                  class="size-5"
                />

                <UIcon
                  v-else
                  :name="itemIcon"
                  class="size-5"
                />
              </ItemImage>
            </button>
          </UTooltip>

          <!-- Подложка `after:inset-0` делает нажимаемой всю строку, а не одно
            название: попасть в неё мышью проще, а порядок обхода с клавиатуры
            остаётся прежним -->
          <button
            type="button"
            class="flex min-w-0 grow cursor-pointer flex-col gap-1 text-left after:absolute after:inset-0 after:cursor-pointer"
            :aria-label="`${SHEET_ROW_ARIA_LABELS.openItem}: ${item.name}`"
            @click.left.exact.prevent="handleOpen"
          >
            <!-- Значки переносятся под название на узкой строке; на широкой
              стоят рядом с ним, а длинное название обрезается -->
            <span
              class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 @xl:flex-nowrap"
            >
              <span
                class="text-sm font-medium wrap-break-word text-highlighted @xl:truncate"
              >
                {{ item.name }}
              </span>

              <UBadge
                v-if="item.equipped"
                color="primary"
                variant="subtle"
                size="sm"
                class="shrink-0"
              >
                {{ EQUIPMENT_BADGE_LABELS.equipped }}
              </UBadge>

              <!-- Хват стоит рядом с «Надет»: своего значка у оружия нет, а без
                него выросшая кость урона выглядела бы ошибкой листа -->
              <UTooltip
                v-if="isTwoHanded"
                :text="EQUIPMENT_BADGE_HINTS.twoHanded"
              >
                <UBadge
                  color="primary"
                  variant="subtle"
                  size="sm"
                  class="relative z-10 shrink-0"
                >
                  {{ EQUIPMENT_BADGE_LABELS.twoHanded }}
                </UBadge>
              </UTooltip>

              <UBadge
                v-if="isMainHand"
                color="primary"
                variant="subtle"
                size="sm"
                class="shrink-0"
              >
                {{ EQUIPMENT_BADGE_LABELS.mainHand }}
              </UBadge>

              <!-- Без значка урон без плюса характеристики выглядел бы ошибкой -->
              <UTooltip
                v-if="isOffHand"
                :text="EQUIPMENT_BADGE_HINTS.offHand"
              >
                <UBadge
                  color="primary"
                  variant="subtle"
                  size="sm"
                  class="relative z-10 shrink-0"
                >
                  {{ EQUIPMENT_BADGE_LABELS.offHand }}
                </UBadge>
              </UTooltip>

              <UTooltip
                v-if="isAttuned"
                :text="EQUIPMENT_BADGE_HINTS.attuned"
              >
                <UBadge
                  color="primary"
                  variant="subtle"
                  size="sm"
                  class="relative z-10 shrink-0"
                >
                  {{ EQUIPMENT_BADGE_LABELS.attuned }}
                </UBadge>
              </UTooltip>

              <UTooltip
                v-else-if="isAttunementRequired"
                :text="EQUIPMENT_BADGE_HINTS.attunementRequired"
              >
                <UBadge
                  color="warning"
                  variant="subtle"
                  size="sm"
                  class="relative z-10 shrink-0"
                >
                  {{ EQUIPMENT_BADGE_LABELS.attunementRequired }}
                </UBadge>
              </UTooltip>

              <UTooltip
                v-if="isDepleted"
                :text="EQUIPMENT_BADGE_HINTS.depleted"
              >
                <UBadge
                  color="error"
                  variant="subtle"
                  size="sm"
                  class="relative z-10 shrink-0"
                >
                  {{ EQUIPMENT_BADGE_LABELS.depleted }}
                </UBadge>
              </UTooltip>
            </span>

            <!-- Вторая строка: вид предмета и, у стрелкового оружия, чем оно
              заряжено — название оружия в первой строке не теснится -->
            <span
              v-if="subtitle || ammunition"
              class="flex min-w-0 items-center gap-2"
            >
              <span
                v-if="subtitle"
                class="min-w-0 text-xs wrap-break-word text-dimmed @xl:truncate"
              >
                {{ subtitle }}
              </span>

              <UTooltip
                v-if="ammunition"
                :text="ammunition.hint"
              >
                <UBadge
                  :color="ammunition.color"
                  variant="subtle"
                  size="xs"
                  icon="tabler:archery-arrow"
                  :label="ammunition.label"
                  :ui="{ label: 'truncate' }"
                  class="relative z-10 max-w-40 shrink-0"
                />
              </UTooltip>
            </span>
          </button>
        </div>

        <!-- Плитки параметров — общий кирпич со строкой заклинаний: атака и
          урон оружия катятся по нажатию, цена и вес просто показаны -->
        <SheetRowStats
          :stats="stats"
          :roll-aria-label="`${SHEET_ROW_ARIA_LABELS.roll}: ${item.name}`"
          @roll="handleRoll"
        />

        <!-- Количество и меню держатся вместе и прижимаются вправо. Слой z-10
          поднимает их над подложкой названия, накрывающей всю строку -->
        <div class="relative z-10 ml-auto flex shrink-0 items-center gap-1">
          <UTooltip
            v-if="canOpenContainer"
            :text="EQUIPMENT_CONTAINER_LABELS.open"
          >
            <UButton
              :icon="EQUIPMENT_CONTAINER_OPEN_ICON"
              color="neutral"
              variant="ghost"
              size="sm"
              square
              :class="EQUIPMENT_CONTAINER_OPEN_BUTTON_CLASS"
              :aria-label="`${EQUIPMENT_CONTAINER_LABELS.open}: ${item.name}`"
              @click.left.exact.prevent.stop="handleOpenContainer"
            />
          </UTooltip>

          <UButton
            icon="tabler:minus"
            color="neutral"
            variant="ghost"
            size="xs"
            square
            :disabled="isDecreaseDisabled"
            :aria-label="`${SHEET_ROW_ARIA_LABELS.decreaseQuantity}: ${item.name}`"
            @click.left.exact.prevent.stop="handleDecrease"
          />

          <!-- Поле без рамки читается тем же числом, что и подпись рядом, но
            принимает количество, вписанное от руки -->
          <input
            type="number"
            :value="quantity"
            min="0"
            :aria-label="`${SHEET_ROW_ARIA_LABELS.quantity}: ${item.name}`"
            class="w-8 [appearance:textfield] rounded border border-transparent bg-transparent text-center text-sm font-medium text-default focus:border-primary focus:outline-none [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            @change="handleQuantityInput"
            @click.stop
          />

          <UButton
            icon="tabler:plus"
            color="neutral"
            variant="ghost"
            size="xs"
            square
            :aria-label="`${SHEET_ROW_ARIA_LABELS.increaseQuantity}: ${item.name}`"
            @click.left.exact.prevent.stop="handleIncrease"
          />

          <!-- Правка, настройка и удаление живут под «⋮»: строка и без них
            плотная, а отдельные кнопки ломали бы её ритм -->
          <UDropdownMenu
            :items="menuItems"
            :content="{ align: 'end' }"
            :ui="EQUIPMENT_ROW_MENU_UI"
          >
            <UButton
              icon="tabler:dots-vertical"
              color="neutral"
              variant="ghost"
              size="xs"
              square
              :aria-label="`${SHEET_ROW_ARIA_LABELS.itemActions}: ${item.name}`"
            />
          </UDropdownMenu>
        </div>
      </div>
    </div>
  </UContextMenu>
</template>
