<script setup lang="ts">
  // Корневой вход `@nuxt/ui` — это Nuxt-модуль, типы компонентов он не отдаёт
  import type { DropdownMenuItem } from '@nuxt/ui/components/DropdownMenu.vue';

  import type { CompendiumEntry } from '@vtt/shared';
  import type {
    DnDCarryingCapacity,
    DnDCurrency,
    DnDGameItem,
    DnDSceneEntity,
    DnDUnarmedStrikeSettings,
    InventoryDropPosition,
    InventorySortMode,
    KitWeights,
    Spell,
  } from '@vtt/shared/system/dnd.js';

  import type { ItemTransferPayload } from '../../../composables/useItemTransfer';
  import type { ItemSection } from '../compendiumFilters';
  import type { PickedCompendiumEntry } from '../CompendiumRefPickerModal.vue';
  import type {
    EquipmentAmmunitionBadge,
    SheetRowStat,
  } from '../sheetRowTypes';

  import { useLocalStorage } from '@vueuse/core';
  import { computed, ref, shallowRef, toRef, watch } from 'vue';

  import { loadCompendiumManifests } from '@/core/compendiumDataClient';
  import { startHotbarDrag } from '@/core/utils/hotbarDrag';
  import { useModalManager } from '@/shared_ui/composables/useModalManager';
  import { useChatStore } from '@/stores/chatStore';
  import { useHotbarStore } from '@/stores/hotbarStore';
  import {
    buildEntityUnarmedStrike,
    calculateWeaponAttackModifier,
    calculateWeaponDamageModifier,
    canHoldInOffHand,
    canSpendItemUses,
    canUseItem,
    collectDamagePartKinds,
    createInventoryItem,
    CURRENCY_OPTIONS,
    DEFAULT_CREATURE_SIZE,
    describeWeaponAttack,
    describeWeaponDamage,
    describeWeaponDamageDisplay,
    findLoadedAmmunition,
    formatItemCost,
    formatWeight,
    getInventoryGroup,
    getWeaponDamageParts,
    hasItemUseEffects,
    INVENTORY_GROUPS,
    INVENTORY_SORT_MODES,
    isDnDGameItem,
    isItemDepleted,
    isKitItem,
    isOffHandWeapon,
    isThrowableMeleeWeapon,
    isVersatileWeapon,
    itemCostInCopper,
    listItemToggles,
    listLoadableAmmunition,
    listSourceDamageTypeChoices,
    loadWeaponAmmunition,
    measureKitContents,
    moveInventoryItem,
    normalizeItemQuantity,
    planKitFill,
    readKitContents,
    receiveIntoWallet,
    releaseOffHandWeapon,
    resolveHotbarIcon,
    resolveWeaponIcon,
    returnKitContentsToInventory,
    setItemUsesCurrent,
    sortInventoryItems,
    spendItemUses,
    STARTING_EQUIPMENT_ITEM_KINDS,
    takeWeaponInOffHand,
    TOOL_CATEGORIES,
    weaponUsesAmmunition,
    withLoadedAmmunition,
    withWeaponGrip,
  } from '@vtt/shared/system/dnd.js';

  import { refuseWeaponAttack } from '../../../composables/actionRefusal';
  import {
    buildAmmunitionPool,
    findAmmunitionBag,
  } from '../../../composables/carriedAmmunition';
  import {
    formatDamageBonusLines,
    formatDamageKindLabels,
    formatDamageTileFormula,
    resolveDamageStatIcon,
  } from '../../../composables/damageTypeChoice';
  import { applyEntityItemUse } from '../../../composables/effectActivationUse';
  import { toggleEntityItemEffect } from '../../../composables/itemEffectToggle';
  import { useCarryingCapacity } from '../../../composables/useCarryingCapacity';
  import { useCompendiumWarmup } from '../../../composables/useCompendiumWarmup';
  import {
    isContainerRow,
    useContainerItems,
  } from '../../../composables/useContainerItems';
  import { useResolvedStats } from '../../../composables/useResolvedStats';
  import { resolveStartingEquipment } from '../../../composables/useStartingEquipment';
  import {
    createWeaponAttackPort,
    startWeaponAttack,
    startWeaponDamageRoll,
  } from '../../../composables/weaponAttackRoll';
  import { useWorldDistance } from '../../../composables/worldDistance';
  import {
    DND_MACRO_TYPES,
    ITEM_USE_MACRO_ICON,
  } from '../../../macros/constants';
  import { useSystemDataStore } from '../../../stores/systemDataStore';
  import {
    EFFECT_USE_LABELS,
    ITEM_TOGGLE_ICONS,
    ITEM_TOGGLE_LABELS,
  } from '../../effect/constants';
  import ActorEquipmentRow from '../ActorEquipmentRow.vue';
  import CarryingCapacityModal from '../CarryingCapacityModal.vue';
  import {
    buildItemSectionFilterValue,
    collectItemSections,
    itemSectionFilterOrder,
  } from '../compendiumFilters';
  import CompendiumRefPickerModal from '../CompendiumRefPickerModal.vue';
  import {
    ACTOR_EQUIPMENT_TAB_LABELS,
    EQUIPMENT_AMMUNITION_BADGE,
    EQUIPMENT_CONTAINER_LABELS,
    EQUIPMENT_CONTAINER_OPEN_ICON,
    EQUIPMENT_EQUIP_ACTION_ICONS,
    EQUIPMENT_EQUIP_ACTION_LABELS,
    EQUIPMENT_MENU_LABELS,
    EQUIPMENT_PURCHASE_ICON,
    EQUIPMENT_STAT_HINTS,
    EQUIPMENT_STAT_LABELS,
    FILTER_ROW_CONTROL_SIZE,
    GAME_ITEM_TRANSFER_MIME,
    INVENTORY_GROUP_LABELS,
    INVENTORY_REORDER_MIME,
    INVENTORY_SORT_LABELS,
    INVENTORY_VIEW_ICONS,
    INVENTORY_VIEW_LABELS,
    SHEET_FILTER_LABELS,
    SHEET_ROW_DAMAGE_STAT_KEY,
    SHEET_ROW_MENU_LABELS,
    SHEET_ROW_TOOLTIP_LINE_BREAK,
    WEAPON_HAND_ICONS,
    WEAPON_RANGE_TYPE_LABELS,
    WEAPON_THROWN_RANGE_LABEL,
    WEIGHT_UNIT_LABEL,
  } from '../constants';
  import CurrencyModal from '../CurrencyModal.vue';
  import EquipmentPurchaseModal from '../EquipmentPurchaseModal.vue';
  import SheetFilterMenu from '../SheetFilterMenu.vue';
  import SheetSearchInput from '../SheetSearchInput.vue';
  import SheetStatTile from '../SheetStatTile.vue';
  import UnarmedStrikeModal from '../UnarmedStrikeModal.vue';
  import UnarmedStrikeRow from '../UnarmedStrikeRow.vue';
  import { extractSpellFromGameItem } from '../utils/extractSpellFromGameItem';
  import {
    formatMeleeOrRangedDistances,
    resolveRecordAttackDistances,
  } from '../utils/formatAttackDistances';
  import { formatSignedNumber } from '../utils/formatSignedNumber';
  import { formatWeaponModifierParts } from '../utils/formatWeaponModifierParts';
  import {
    DEFAULT_INVENTORY_SORT_MODE,
    INVENTORY_GROUPING_STORAGE_KEY,
    INVENTORY_SORT_STORAGE_KEY,
    parseInventorySortMode,
  } from '../utils/inventorySortStorage';
  import { getItemIcon } from '../utils/itemIcon';
  import { keepMenuOpen } from '../utils/keepMenuOpen';

  /** Заголовок группы предметов, над которым ничего нет */
  const GROUP_HEADING_FLUSH_CLASS = 'mt-0';

  /** Заголовок группы под другой группой или под строкой безоружного удара */
  const GROUP_HEADING_SPACED_CLASS = 'mt-5';

  /** Ключ единственной группы, когда список не поделён */
  const UNGROUPED_LIST_KEY = 'all';

  /**
   * Список без групп: до строки безоружного удара над ним — тот же промежуток,
   * что между строками предметов
   */
  const UNGROUPED_LIST_CLASS = 'mt-1';

  const props = defineProps<Props>();

  const { resolvedStats } = useResolvedStats(toRef(() => props.entity));

  /** Переносимый вес: сумма веса инвентаря и грузоподъёмность листа */
  const { weightLabel, isOverweight, capacitySettings, strength } =
    useCarryingCapacity(
      toRef(() => props.entity),
      resolvedStats,
    );

  // События точечные, а не одно «вот тебе кусок листа»: у актёра и существа
  // разные `system`, и общий тип обновления схлопнулся бы до полей, которые
  // есть у обоих. Панель отдаёт только то, что сама поменяла, а куда это
  // положить — знает хозяин листа
  const emit = defineEmits<{
    'update:equipment': [equipment: DnDGameItem[]];
    'update:currency': [currency: DnDCurrency];
    'update:carrying-capacity': [capacity: DnDCarryingCapacity];
    /** Настройка безоружного удара; `undefined` — удар по правилам */
    'update:unarmed-strike-settings': [
      settings: DnDUnarmedStrikeSettings | undefined,
    ];
    'immediate-save': [];
  }>();

  interface Props {
    /**
     * Лист-владелец инвентаря. И персонаж, и существо: механика снаряжения у
     * них общая — бросок атаки, урон и вес считаются одним кодом.
     */
    entity: DnDSceneEntity;
    isEditMode: boolean;
    isDragOver?: boolean;
    /** Показывать кошелёк. Есть у обоих листов, но не везде уместен */
    showCurrency?: boolean;
    /** Показывать плитку переносимого веса и её настройку */
    showCarryingCapacity?: boolean;
    /**
     * Разрешать перетаскивание оружия на панель быстрого доступа. У существа
     * выключено: макрос атаки ищет владельца среди актёров, и кнопка вышла бы
     * мёртвой — это хуже, чем её отсутствие
     */
    allowHotbarDrag?: boolean;
    /**
     * Лист только для чтения: инвентарь показывается, но не правится. Так лист
     * существа закрывает мешок чужого монстра от игрока без контроля над ним —
     * у листа персонажа для этого своя проверка владельца выше по дереву
     */
    isReadOnly?: boolean;
    /**
     * Показывать кнопку «Добавить» — выбор предметов из компендиума. Там, где
     * инвентарь пополняют только перетаскиванием (быстрое окно), её нет
     */
    showAddButton?: boolean;
    /**
     * Показывать строку безоружного удара над оружием. Только у листа
     * персонажа: у существа удары — его действия статблока, а быстрое окно
     * снаряжения про инвентарь, не про бой
     */
    showUnarmedStrike?: boolean;
  }

  /**
   * Инвентарь листа. Читается со страховкой: у существа поле необязательное, а
   * в быстром окне лист приезжает из стора хоста без нормализации
   */
  const inventory = computed<DnDGameItem[]>(() => props.entity.equipment ?? []);

  /**
   * Чем можно стрелять: инвентарь и всё из мешков персонажа (стрелы в
   * колчане). Только для поиска боеприпаса — в лист пишется `inventory`
   */
  const ammunitionPool = computed<DnDGameItem[]>(() =>
    buildAmmunitionPool(props.entity.id, inventory.value),
  );

  /**
   * Подпись боеприпаса в меню: остаток, а у лежащего в мешке — и мешок, чтобы
   * стрелы из колчана и из инвентаря не путались.
   *
   * @param ammunition - боеприпас
   * @returns подпись под названием
   */
  function describeAmmunitionOption(ammunition: DnDGameItem): string {
    const quantity = `${EQUIPMENT_MENU_LABELS.ammunitionQuantity}${ammunition.quantity}`;

    const bag = findAmmunitionBag(
      props.entity.id,
      inventory.value,
      ammunition.id,
    );

    return bag
      ? `${quantity}${EQUIPMENT_MENU_LABELS.ammunitionBagSeparator}${bag.name}`
      : quantity;
  }

  /**
   * Текущий кошелёк актёра. Нули подставляются намеренно: во вкладку попадает и
   * актёр из `QuickEquipmentModal`, который берёт его из стора хоста без
   * `normalizeActor`, — у записи из старого мира поля кошелька может не быть.
   */
  const currency = computed<DnDCurrency>(() => {
    const wallet = props.entity.system.currency;

    return {
      cp: wallet?.cp ?? 0,
      sp: wallet?.sp ?? 0,
      ep: wallet?.ep ?? 0,
      gp: wallet?.gp ?? 0,
      pp: wallet?.pp ?? 0,
    };
  });

  /** Видна ли кнопка «Добавить»: чужой мешок только для чтения не пополняют */
  const canAddItems = computed(
    () => Boolean(props.showAddButton) && !props.isReadOnly,
  );

  /**
   * Запрашивает у хозяина вкладки немедленное сохранение актёра — только вне
   * режима редактирования. В режиме редактирования изменения копятся в
   * локальной копии до «Сохранить»: немедленный push рассинхронизировал бы
   * снапшот отката (последующая «Отмена» затирала бы уже сохранённое).
   */
  function triggerSaveIfNotEdit(): void {
    if (!props.isEditMode) {
      emit('immediate-save');
    }
  }

  /**
   * Отдаёт новый инвентарь хозяину листа и просит сохранить.
   *
   * Единственный выход правки наружу — поэтому здесь же стоит и проверка режима
   * только для чтения: разложи её по девяти операциям, и следующая десятая
   * приехала бы без неё.
   *
   * @param equipment - новый инвентарь листа
   */
  function commitEquipment(equipment: DnDGameItem[]): void {
    if (props.isReadOnly) {
      return;
    }

    emit('update:equipment', equipment);

    triggerSaveIfNotEdit();
  }

  const { measure } = useWorldDistance();

  const systemDataStore = useSystemDataStore();
  const hotbarStore = useHotbarStore();
  const chatStore = useChatStore();

  // Записи для окна «Добавить» грузятся, пока игрок смотрит на вкладку
  useCompendiumWarmup(
    () => chatStore.getSocket(),
    STARTING_EQUIPMENT_ITEM_KINDS,
    () => canAddItems.value,
  );

  /**
   * Карта key → name для локализации типов урона
   */
  const damageTypeMap = computed(() => {
    const map = new Map<string, string>();

    for (const dt of systemDataStore.damageTypes) {
      map.set(dt.key, dt.name);
    }

    return map;
  });

  /**
   * Карта key → name для локализации категорий доспехов
   */
  const armorCategoryMap = computed(() => {
    const map = new Map<string, string>();

    for (const cat of systemDataStore.armorCategories) {
      map.set(cat.key, cat.name);
    }

    return map;
  });

  /**
   * Карта key → name для категорий инструментов
   */
  const toolCategoryMap = computed(() => {
    const map = new Map<string, string>();

    for (const [key, name] of Object.entries(TOOL_CATEGORIES)) {
      map.set(key, name);
    }

    return map;
  });

  /** Лейблы категорий оружия */
  const WEAPON_CATEGORY_LABELS: Record<string, string> = {
    simple: ACTOR_EQUIPMENT_TAB_LABELS.weaponsSimple,
    martial: ACTOR_EQUIPMENT_TAB_LABELS.weaponsMartial,
  };

  /**
   * Получает лейбл категории оружия по baseType (через weaponBaseTypes)
   * @param baseType - ключ базового типа оружия
   */
  function getWeaponCategoryLabel(baseType: string | undefined): string {
    if (!baseType) {
      return '';
    }

    const found = systemDataStore.weaponBaseTypes.find(
      (bt) => bt.key === baseType,
    );

    return found ? (WEAPON_CATEGORY_LABELS[found.category] ?? '') : '';
  }

  /**
   * Порядок показа предметов. Это вид списка у игрока, а не данные персонажа,
   * поэтому он живёт в браузере и общий для всех листов
   */
  const sortMode = useLocalStorage<InventorySortMode>(
    INVENTORY_SORT_STORAGE_KEY,
    DEFAULT_INVENTORY_SORT_MODE,
    {
      serializer: {
        read: parseInventorySortMode,
        write: (mode) => mode,
      },
    },
  );

  /** Делить ли список на группы. Живёт там же, где порядок показа */
  const isGroupingEnabled = useLocalStorage<boolean>(
    INVENTORY_GROUPING_STORAGE_KEY,
    true,
  );

  /** Строка поиска по названию предмета */
  const searchQuery = ref('');

  /**
   * Показывать ли поиск и меню вида: искать и упорядочивать нечего, пока
   * предметов меньше двух. Начатый поиск поле держит — иначе последний предмет
   * остался бы скрыт без возможности снять отбор
   */
  const hasListControls = computed(
    () => inventory.value.length > 1 || searchQuery.value.length > 0,
  );

  /** Список показан не как по умолчанию: отсортирован либо без групп */
  const isViewCustomized = computed(
    () =>
      sortMode.value !== DEFAULT_INVENTORY_SORT_MODE
      || !isGroupingEnabled.value,
  );

  /** Меню вида: раздел сортировки и переключатель групп */
  const viewMenuItems = computed<DropdownMenuItem[]>(() => [
    {
      label: INVENTORY_VIEW_LABELS.sorting,
      icon: INVENTORY_VIEW_ICONS.sorting,
      children: INVENTORY_SORT_MODES.map((mode): DropdownMenuItem => ({
        label: INVENTORY_SORT_LABELS[mode],
        type: 'checkbox',
        checked: sortMode.value === mode,
        onSelect: keepMenuOpen,
        onUpdateChecked: () => {
          sortMode.value = mode;
        },
      })),
    },
    {
      label: INVENTORY_VIEW_LABELS.grouping,
      icon: INVENTORY_VIEW_ICONS.grouping,
      type: 'checkbox',
      checked: isGroupingEnabled.value,
      onSelect: keepMenuOpen,
      onUpdateChecked: (isChecked: boolean) => {
        isGroupingEnabled.value = isChecked;
      },
    },
  ]);

  /** Предметы, прошедшие поиск, в выбранном порядке */
  const shownItems = computed(() => {
    const query = searchQuery.value.toLowerCase().trim();

    return sortInventoryItems(
      inventory.value.filter((item) => item.name.toLowerCase().includes(query)),
      sortMode.value,
      getShownWeight,
    );
  });

  /** Группа списка: без заголовка — список, показанный одним куском */
  interface EquipmentGroup {
    /** Ключ группы в списке */
    key: string;
    /** Заголовок над строками */
    label?: string;
    /** Предметы группы в порядке показа */
    items: DnDGameItem[];
  }

  /**
   * Предметы по группам либо одним списком, если деление выключено. При
   * ручной сортировке порядок — как в инвентаре, его и меняет перетаскивание.
   */
  const equipmentGroups = computed<EquipmentGroup[]>(() => {
    const groups: EquipmentGroup[] = isGroupingEnabled.value
      ? INVENTORY_GROUPS.map((group) => ({
          key: group,
          label: INVENTORY_GROUP_LABELS[group],
          items: shownItems.value.filter(
            (item) => getInventoryGroup(item) === group,
          ),
        }))
      : [{ key: UNGROUPED_LIST_KEY, items: shownItems.value }];

    return groups.filter((group) => group.items.length > 0);
  });

  /** Категории, являющиеся настоящей бронёй (нельзя носить 2 одновременно) */
  const ARMOR_CATEGORIES = new Set(['light', 'medium', 'heavy']);

  /**
   * Есть ли уже экипированная броня (не щит).
   * По правилам D&D можно носить только один доспех.
   */
  const equippedArmorId = computed(() => {
    const found = inventory.value.find(
      (item) =>
        item.type === 'equipment'
        && item.equipped
        && ARMOR_CATEGORIES.has(item.equipmentCategory ?? ''),
    );

    return found?.id ?? null;
  });

  /**
   * Проверяет, заблокирована ли кнопка экипировки для предмета.
   * Блокирует экипировку второй брони (не щита), если одна уже надета.
   *
   * @param item - предмет для проверки
   * @returns true если кнопка должна быть заблокирована
   */
  function isEquipDisabled(item: DnDGameItem): boolean {
    // Если предмет уже экипирован — всегда можно снять
    if (item.equipped) {
      return false;
    }

    // Блокировка только для настоящей брони (light/medium/heavy)
    if (
      item.type !== 'equipment'
      || !ARMOR_CATEGORIES.has(item.equipmentCategory ?? '')
    ) {
      return false;
    }

    // Блокируем, если уже есть экипированная броня
    return equippedArmorId.value !== null;
  }

  // --- Удар оружием ---

  /**
   * Наносит удар оружием — общим путём удара, тем же, что у горячей панели:
   * атакующий и боеприпас — из мира (окно переживает вкладку), отказ —
   * уведомлением.
   *
   * @param sourceWeapon - оружие с формулой урона; эффекты — до выбора варианта
   */
  function openRollModal(sourceWeapon: DnDGameItem): void {
    startWeaponAttack(
      sourceWeapon,
      createWeaponAttackPort(props.entity.id, refuseWeaponAttack),
    );
  }

  /**
   * Бросает только урон оружия — плитка «Урон»: без броска попадания, ход и
   * боеприпас не тратятся.
   *
   * @param sourceWeapon - оружие с формулой урона
   */
  function rollWeaponDamage(sourceWeapon: DnDGameItem): void {
    startWeaponDamageRoll(
      sourceWeapon,
      createWeaponAttackPort(props.entity.id, refuseWeaponAttack),
    );
  }

  /**
   * Предмет этого списка, который сейчас тащат. Живёт в самой вкладке, а не в
   * нагрузке события: во время `dragover` браузер нагрузку не показывает. Тем
   * же отличается свой предмет от пришедшего с другого листа — тот приезжает
   * из другого экземпляра вкладки, и здесь поле пусто.
   */
  const draggedItemId = ref<string | null>(null);

  /** Строка, у которой показана черта вставки, и сторона этой строки */
  const reorderTarget = ref<{
    itemId: string;
    position: InventoryDropPosition;
  } | null>(null);

  /**
   * Обработчик dragstart для перетаскивания оружия на hotbar.
   * @param event - событие dragstart
   * @param weapon - оружие
   */
  function handleWeaponDragStart(event: DragEvent, weapon: DnDGameItem): void {
    if (!weapon.damageParts?.length || !props.allowHotbarDrag) {
      return;
    }

    const hotbarIcon = resolveHotbarIcon(weapon, resolveWeaponIcon(weapon));

    startHotbarDrag(event, {
      id: weapon.id,
      type: DND_MACRO_TYPES.weaponAttack,
      label: `${ACTOR_EQUIPMENT_TAB_LABELS.attackRollPrefix}${weapon.name}`,
      icon: hotbarIcon,
      ref: weapon.id,
      actorId: props.entity.id,
    });
  }

  /**
   * Кладёт на панель быстрого доступа кнопку применения предмета — зелья,
   * яда, свитка. Кончился предмет — кнопка гаснет, но остаётся.
   * @param event - событие dragstart
   * @param item - предмет с эффектами применения
   */
  function handleItemUseDragStart(event: DragEvent, item: DnDGameItem): void {
    if (!props.allowHotbarDrag) {
      return;
    }

    startHotbarDrag(event, {
      id: item.id,
      type: DND_MACRO_TYPES.itemUse,
      label: `${EFFECT_USE_LABELS.hotbarPrefix}${item.name}`,
      // Картинка или значок самого предмета, как в инвентаре, а не общий
      // значок применения
      icon: resolveHotbarIcon(item, getItemIcon(item)),
      ref: item.id,
      actorId: props.entity.id,
    });
  }

  /**
   * Обработчик dragstart для передачи любого предмета между токенами через DnD на сцену.
   * Добавляет MIME `application/game-item-transfer` с данными предмета и ID актора.
   * @param event - событие dragstart
   * @param item - передаваемый предмет
   */
  function handleItemDragStart(event: DragEvent, item: DnDGameItem): void {
    if (!event.dataTransfer || props.isReadOnly) {
      return;
    }

    // Перестановка внутри списка доступна и в режиме правки: она меняет только
    // черновик листа, как любая другая правка инвентаря
    draggedItemId.value = item.id;
    reorderTarget.value = null;
    event.dataTransfer.setData(INVENTORY_REORDER_MIME, item.id);

    // Из листа в режиме правки предмет наружу не вынимается: у получателя он
    // появится сразу, а здесь правка ещё не сохранена, и предмет бы размножился
    if (props.isEditMode) {
      return;
    }

    // Для любого предмета — MIME передачи между листами и токенами. Нагрузка
    // собирается по объявленному типу, а не безымянным литералом: иначе
    // переименование поля не поймал бы никто, а перенос просто перестал бы
    // срабатывать — молча, без ошибки
    const payload: ItemTransferPayload = {
      item,
      sourceActorId: props.entity.id,
    };

    const transferPayload = JSON.stringify(payload);

    event.dataTransfer.setData(GAME_ITEM_TRANSFER_MIME, transferPayload);
    event.dataTransfer.effectAllowed = 'copyMove';

    // Оружие с уроном ложится на панель атакой, предмет с эффектами
    // применения — кнопкой «Использовать»
    if (item.type === 'weapon' && item.damageParts?.length) {
      handleWeaponDragStart(event, item);
    } else if (hasItemUseEffects(item)) {
      handleItemUseDragStart(event, item);
    }
  }

  // --- Порядок предметов ---

  /**
   * Можно ли поставить перетаскиваемый предмет к этой строке: свой предмет,
   * другая строка, та же группа списка (если он поделён на группы). Только при ручном порядке: в
   * отсортированном списке предмет встал бы не туда, куда показала черта.
   *
   * @param target - предмет строки под курсором
   * @returns `true`, если строка принимает перестановку
   */
  function canReorderOnto(target: DnDGameItem): boolean {
    const dragged = inventory.value.find(
      (item) => item.id === draggedItemId.value,
    );

    return (
      dragged !== undefined
      && sortMode.value === 'manual'
      && !props.isReadOnly
      && dragged.id !== target.id
      && (!isGroupingEnabled.value
        || getInventoryGroup(dragged) === getInventoryGroup(target))
    );
  }

  /**
   * Показывает, куда встанет перетаскиваемый предмет. Чужую нагрузку и строку
   * другой группы не трогает — событие идёт дальше, к листу.
   *
   * @param event - событие dragover строки
   * @param target - предмет строки под курсором
   * @param position - сторона строки, над которой курсор
   */
  function handleRowDragOver(
    event: DragEvent,
    target: DnDGameItem,
    position: InventoryDropPosition,
  ): void {
    if (!canReorderOnto(target)) {
      reorderTarget.value = null;

      return;
    }

    // Событие гасим: лист не должен подсвечивать приём предмета, пока его
    // двигают внутри собственного списка
    event.preventDefault();
    event.stopPropagation();

    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'move';
    }

    // `dragover` идёт десятки раз в секунду — пишем только смену места
    if (
      reorderTarget.value?.itemId !== target.id
      || reorderTarget.value.position !== position
    ) {
      reorderTarget.value = { itemId: target.id, position };
    }
  }

  /**
   * Сторона строки, с которой показать черту вставки.
   *
   * @param itemId - предмет строки
   * @returns сторона либо `undefined`, если черты у строки нет
   */
  function getRowDropPosition(
    itemId: string,
  ): InventoryDropPosition | undefined {
    return reorderTarget.value?.itemId === itemId
      ? reorderTarget.value.position
      : undefined;
  }

  /**
   * Тащат ли сейчас эту строку.
   *
   * @param itemId - предмет строки
   * @returns `true` у строки в пути
   */
  function isRowDragged(itemId: string): boolean {
    return draggedItemId.value === itemId;
  }

  /** Убирает следы жеста: строка отпущена, где бы это ни случилось */
  function resetItemReorder(): void {
    draggedItemId.value = null;
    reorderTarget.value = null;
  }

  /**
   * Курсор ушёл со списка — черта вставки гаснет. Переход между элементами
   * внутри списка тоже шлёт `dragleave`, поэтому смотрим, куда курсор пришёл.
   *
   * @param event - событие dragleave списка
   */
  function handleListDragLeave(event: DragEvent): void {
    const list = event.currentTarget;
    const next = event.relatedTarget;

    if (
      list instanceof HTMLElement
      && next instanceof Node
      && list.contains(next)
    ) {
      return;
    }

    reorderTarget.value = null;
  }

  /**
   * Предмет отпустили над списком. Свой предмет дальше не идёт в любом случае:
   * лист принял бы его как передачу самому себе. Если есть черта вставки —
   * предмет встаёт туда; отпущен мимо строк — остаётся на месте.
   *
   * @param event - событие drop списка
   */
  function handleListDrop(event: DragEvent): void {
    const itemId = draggedItemId.value;
    const target = reorderTarget.value;

    if (!itemId) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    resetItemReorder();

    if (!target) {
      return;
    }

    const reordered = moveInventoryItem(
      inventory.value,
      itemId,
      target.itemId,
      target.position,
    );

    if (reordered) {
      commitEquipment(reordered);
    }
  }

  const { openModal, closeModal } = useModalManager();

  /**
   * Открывает модалку просмотра предмета через глобальный ModalContainer.
   * Модалки независимы от листа персонажа и остаются при его закрытии.
   * @param item - предмет снаряжения
   */
  function openDetailModal(item: DnDGameItem): void {
    if (item.type === 'equipment') {
      openModal('EquipmentDetailModal', { item, open: true });
    } else if (item.type === 'tool') {
      openModal('ToolDetailModal', { item, open: true });
    } else if (item.type === 'spell') {
      const spell = extractSpellFromGameItem(item);

      if (spell) {
        openModal('SpellDetailModal', { spell });
      }
    } else {
      openModal('WeaponDetailModal', { item, open: true, actor: props.entity });
    }
  }

  /**
   * Открывает модалку редактирования предмета в зависимости от типа
   * @param item - предмет снаряжения
   */
  function openEditModal(item: DnDGameItem): void {
    const modalMap: Record<string, string> = {
      equipment: 'EquipmentFormModal',
      tool: 'ToolFormModal',
      spell: 'SpellFormModal',
      weapon: 'WeaponFormModal',
    };

    const modalName = modalMap[item.type] ?? 'WeaponFormModal';
    const formId = `${modalName}-${item.id}`;

    if (item.type === 'spell') {
      openModal(modalName, {
        item,
        onSave: (updatedSpell: Spell) =>
          saveSpellEdit(updatedSpell, formId, item),
        onClose: () => closeModal(formId),
      });
    } else {
      openModal(modalName, {
        item,
        // Владелец нужен только форме оружия — для предпросмотра атаки и
        // урона. Остальным формам его не передаём: необъявленный проп осел бы
        // атрибутом на корне и дал ворнинг
        ...(item.type === 'weapon' ? { actor: props.entity } : {}),
        onSave: (updated: DnDGameItem) => saveEquipmentEdit(updated, formId),
        onClose: () => closeModal(formId),
      });
    }
  }

  /**
   * Сохраняет редактированный предмет (оружие, доспех, инструмент) в equipment.
   *
   * @param updatedItem - обновлённый предмет
   * @param formId - ID модалки для закрытия
   */
  function saveEquipmentEdit(updatedItem: DnDGameItem, formId: string): void {
    // Надет ли предмет, чем заряжено оружие и где лежит содержимое мешка —
    // состояние листа, а не записи: форма его не знает, и правка его не
    // сбрасывает
    const equipment = inventory.value.map((item) =>
      item.id === updatedItem.id
        ? {
            ...updatedItem,
            equipped: item.equipped,
            ...(item.loadedAmmunitionId
              ? { loadedAmmunitionId: item.loadedAmmunitionId }
              : {}),
            ...(item.storageId ? { storageId: item.storageId } : {}),
          }
        : item,
    );

    commitEquipment(equipment);
    closeModal(formId);
  }

  /** Сохраняет редактированное заклинание-предмет в equipment */
  function saveSpellEdit(
    updatedSpell: Spell,
    formId: string,
    originalItem: DnDGameItem,
  ): void {
    const updatedSpellItem: DnDGameItem = {
      ...originalItem,
      name: updatedSpell.name,
      nameEn: updatedSpell.nameEn,
      image: updatedSpell.image,
      description: updatedSpell.description,
      spellData: updatedSpell,
    };

    const equipment = inventory.value.map((item) =>
      item.id === originalItem.id ? updatedSpellItem : item,
    );

    commitEquipment(equipment);
    closeModal(formId);
  }

  // --- Действия ---

  // TODO: Подумать над правилами для больших (Large+) существ:
  // - Большие существа могут держать двуручное оружие одной рукой
  // - Влияние размера на урон (oversized weapons)
  // TODO: Вернуть блокировку экипировки при нехватке рук (canEquip / freeHands)

  /**
   * Переключает экипировку предмета.
   *
   * Хват универсального оружия снятие не трогает: это выбор игрока, как оружием
   * пользуются, а не состояние рук. Сбрасывая его, лист забывал бы двуручный
   * хват при каждом снятии — и после надевания урон молча падал бы до меньшей
   * кости.
   *
   * Отметка второй руки, наоборот, уходит вместе со снятием: это и есть
   * состояние рук, и у снятого оружия она бы молча резала урон. Снятое из
   * второй руки оружие возвращается в стопку такого же — `releaseOffHandWeapon`.
   *
   * @param itemId - ID предмета
   */
  function toggleEquipped(itemId: string): void {
    const toggled = inventory.value.find((item) => item.id === itemId);

    if (toggled?.equipped && toggled.offHand) {
      commitEquipment(releaseOffHandWeapon(inventory.value, itemId, true));

      return;
    }

    const equipment = inventory.value.map((item) =>
      item.id === itemId ? { ...item, equipped: !item.equipped } : item,
    );

    commitEquipment(equipment);
  }

  /**
   * Переключает хват универсального оружия (одноручный ↔ двуручный).
   *
   * Хват — свойство самого оружия, а не рук: он остаётся выбранным и у снятого
   * оружия, и после следующего надевания. Поэтому пункт меню виден всегда, а
   * `toggleEquipped` его не трогает.
   *
   * @param itemId - ID предмета
   */
  function toggleTwoHandedGrip(itemId: string): void {
    // Через `withWeaponGrip`: двуручный хват снимает отметку второй руки
    const equipment = inventory.value.map((item) =>
      item.id === itemId
        ? withWeaponGrip(item, item.twoHandedGrip ? 'oneHanded' : 'twoHanded')
        : item,
    );

    commitEquipment(equipment);
  }

  /**
   * Берёт оружие во вторую руку. Вторая рука одна, взятое оружие сразу надето,
   * из стопки берётся один предмет отдельной строкой — правила в
   * `takeWeaponInOffHand`.
   *
   * @param itemId - ID оружия
   */
  function takeInOffHand(itemId: string): void {
    commitEquipment(takeWeaponInOffHand(inventory.value, itemId));
  }

  /**
   * Перекладывает оружие из второй руки в основную; с таким же оружием в
   * основной руке оно снова становится одной стопкой.
   *
   * @param itemId - ID оружия
   */
  function moveToMainHand(itemId: string): void {
    commitEquipment(releaseOffHandWeapon(inventory.value, itemId, false));
  }

  /**
   * Пункты меню о руках оружия: надеть сразу в нужную руку, снять, переложить.
   * Одной кнопки «Надеть» оружию мало — ей не сказать, в какую руку.
   *
   * @param item - оружие, которое можно держать во второй руке
   * @returns пункты меню
   */
  function buildWeaponHandMenu(item: DnDGameItem): DropdownMenuItem[] {
    const mainHand: DropdownMenuItem = {
      label: item.equipped
        ? EQUIPMENT_MENU_LABELS.moveToMainHand
        : EQUIPMENT_MENU_LABELS.equipMainHand,
      icon: WEAPON_HAND_ICONS.mainHand,
      onSelect: () =>
        item.equipped ? moveToMainHand(item.id) : toggleEquipped(item.id),
    };

    const offHand: DropdownMenuItem = {
      label: item.equipped
        ? EQUIPMENT_MENU_LABELS.moveToOffHand
        : EQUIPMENT_MENU_LABELS.equipOffHand,
      icon: WEAPON_HAND_ICONS.offHand,
      onSelect: () => takeInOffHand(item.id),
    };

    const unequip: DropdownMenuItem = {
      label: EQUIPMENT_EQUIP_ACTION_LABELS.unequip,
      icon: EQUIPMENT_EQUIP_ACTION_ICONS.unequip,
      onSelect: () => toggleEquipped(item.id),
    };

    if (!item.equipped) {
      return [mainHand, offHand];
    }

    return isOffHandWeapon(item) ? [unequip, mainHand] : [unequip, offHand];
  }

  /**
   * Обновляет количество предмета; ноль оставляет предмет закончившимся
   * @param itemId - ID предмета
   * @param newQuantity - новое количество
   */
  function updateItemQuantity(itemId: string, newQuantity: number): void {
    const quantity = normalizeItemQuantity(newQuantity);

    if (quantity === undefined) {
      return;
    }

    const equipment = inventory.value.map((item) =>
      item.id === itemId ? { ...item, quantity } : item,
    );

    commitEquipment(equipment);
  }

  /**
   * Заряжает оружие боеприпасом; повторный выбор заряженного снимает выбор —
   * боеприпас снова подбирается по типу.
   *
   * @param weapon - оружие
   * @param ammunitionId - выбранный боеприпас
   */
  function toggleLoadedAmmunition(
    weapon: DnDGameItem,
    ammunitionId: string,
  ): void {
    const next =
      weapon.loadedAmmunitionId === ammunitionId ? undefined : ammunitionId;

    commitEquipment(loadWeaponAmmunition(inventory.value, weapon.id, next));
  }

  /**
   * Подменю «Боеприпасы» стрелкового оружия: расходуемые предметы инвентаря
   * и мешков персонажа, отмечен тот, которым оружие выстрелит.
   *
   * @param weapon - оружие со свойством «Боеприпасы»
   * @returns пункт меню с подменю
   */
  function buildAmmunitionMenu(weapon: DnDGameItem): DropdownMenuItem {
    const loadable = listLoadableAmmunition(ammunitionPool.value, weapon);
    const current = findLoadedAmmunition(ammunitionPool.value, weapon);

    return {
      label: EQUIPMENT_MENU_LABELS.ammunition,
      icon: 'tabler:archery-arrow',
      children:
        loadable.length > 0
          ? loadable.map((ammunition): DropdownMenuItem => {
              const isLoaded = ammunition.id === current?.id;

              // Заряженный боеприпас — основным цветом: одна галочка в
              // длинном списке стрел и болтов теряется
              return {
                label: ammunition.name,
                description: describeAmmunitionOption(ammunition),
                type: 'checkbox',
                checked: isLoaded,
                ...(isLoaded ? { color: 'primary' } : {}),
                onUpdateChecked: () =>
                  toggleLoadedAmmunition(weapon, ammunition.id),
              };
            })
          : [{ label: EQUIPMENT_MENU_LABELS.ammunitionEmpty, disabled: true }],
    };
  }

  /**
   * Значок боеприпаса стрелкового оружия: чем заряжено и сколько осталось,
   * «Не заряжено», если зарядить есть чем, иначе значка нет.
   *
   * @param item - предмет снаряжения
   * @returns значок либо `undefined`
   */
  function getAmmunitionBadge(
    item: DnDGameItem,
  ): EquipmentAmmunitionBadge | undefined {
    if (!weaponUsesAmmunition(item)) {
      return undefined;
    }

    const current = findLoadedAmmunition(ammunitionPool.value, item);

    if (current) {
      return {
        label: `${current.name} · ${current.quantity}`,
        hint: EQUIPMENT_AMMUNITION_BADGE.loadedHint,
        color: isItemDepleted(current) ? 'error' : 'neutral',
      };
    }

    if (listLoadableAmmunition(ammunitionPool.value, item).length === 0) {
      return undefined;
    }

    return {
      label: EQUIPMENT_AMMUNITION_BADGE.unloaded,
      hint: EQUIPMENT_AMMUNITION_BADGE.unloadedHint,
      color: 'warning',
    };
  }

  /**
   * Переключает настройку (attunement) предмета
   * @param itemId - ID предмета
   */
  function toggleAttuned(itemId: string): void {
    const equipment = inventory.value.map((item) =>
      item.id === itemId ? { ...item, isAttuned: !item.isAttuned } : item,
    );

    commitEquipment(equipment);
  }

  /**
   * Списывает заряд предмета — правило расхода живёт в движке
   * ({@link spendItemUses}), здесь только запись результата в лист.
   *
   * @param itemId - ID предмета
   */
  function spendItemCharge(itemId: string): void {
    const equipment = inventory.value.map((item) =>
      item.id === itemId ? spendItemUses(item) : item,
    );

    commitEquipment(equipment);
  }

  /**
   * Возвращает один заряд вручную — отмена ошибочной траты. Восстановление
   * отдыхом идёт своим путём, через движок отдыха.
   *
   * @param itemId - ID предмета
   */
  function restoreItemCharge(itemId: string): void {
    const equipment = inventory.value.map((item) =>
      item.id === itemId && item.uses
        ? setItemUsesCurrent(item, item.uses.current + 1)
        : item,
    );

    commitEquipment(equipment);
  }

  /**
   * Применяет предмет: эффекты применения ложатся на персонажа или цель,
   * предмет теряет заряд или единицу количества.
   *
   * Тем же путём мира, что кнопка горячей панели (`applyEntityItemUse`):
   * заряд списывается после выбора цели и вопроса о цене, а вкладка к этому
   * времени может быть размонтирована — её `emit` ничего бы не списал.
   *
   * @param item - предмет
   */
  function applyItemUse(item: DnDGameItem): void {
    if (props.isReadOnly) {
      return;
    }

    applyEntityItemUse(props.entity.id, item.id);
  }

  /**
   * Удаляет предмет из инвентаря
   * @param itemId - ID предмета
   */
  function removeItem(itemId: string): void {
    if (props.isReadOnly) {
      return;
    }

    const equipment = inventory.value.filter((item) => item.id !== itemId);

    commitEquipment(equipment);

    // Кнопка удалённого предмета на панели быстрого доступа снимается ТОЛЬКО
    // вместе с успешной правкой: иначе лист в режиме просмотра чистил бы чужой
    // хотбар, ничего при этом не удалив
    hotbarStore.removeByRef(itemId);
  }

  /**
   * Продаёт предмет: он уходит из инвентаря, его цена ложится в кошелёк. Обе
   * правки уходят до сохранения — иначе лист на миг сохранился бы без
   * предмета, но при прежних деньгах.
   *
   * @param item - продаваемый предмет
   */
  function sellItem(item: DnDGameItem): void {
    if (props.isReadOnly) {
      return;
    }

    emit(
      'update:equipment',
      inventory.value.filter((owned) => owned.id !== item.id),
    );

    emit(
      'update:currency',
      receiveIntoWallet(currency.value, itemCostInCopper(item.cost)),
    );

    triggerSaveIfNotEdit();

    // Кнопка проданного предмета на панели быстрого доступа — как при удалении
    hotbarStore.removeByRef(item.id);
  }

  /** Типы записей, у которых на листе есть своя форма правки */
  const EDITABLE_ITEM_TYPES = new Set(['weapon', 'equipment', 'spell', 'tool']);

  // --- Мешки ---

  const { getContainerFillLabel, openContainer, openFilledContainer } =
    useContainerItems();

  /**
   * Можно ли открыть мешок с этого листа. В режиме правки и у листа только
   * для чтения — нет: открытие мешка без хранилища переписывает инвентарь на
   * сервере, и сохранение черновика затёрло бы это.
   *
   * @param item - предмет инвентаря
   * @returns `true`, если показывать «Открыть»
   */
  function canOpenContainer(item: DnDGameItem): boolean {
    return !props.isReadOnly && !props.isEditMode && isContainerRow(item);
  }

  /**
   * Открывает окно мешка из строки снаряжения.
   *
   * @param item - предмет-мешок
   */
  function openContainerRow(item: DnDGameItem): void {
    if (isKitItem(item)) {
      void openKitRow(item);

      return;
    }

    void openContainer(props.entity.id, item.id);
  }

  /**
   * Снимок строк снаряжения и плитки веса, пока набор наполняется при первом
   * открытии.
   *
   * Открытие идёт в два шага: набор на листе становится мешком (вес падает до
   * веса рюкзака), потом ядро заводит его хранилище с вещами. Между шагами вес
   * и счётчик «внутри» показали бы промежуточные числа. Вкладка поэтому
   * показывает то, что было до щелчка, и обновляется один раз — когда набор
   * уже наполнен.
   */
  const heldEquipmentView = shallowRef<HeldEquipmentView | null>(null);

  /**
   * Наборы, которые прямо сейчас наполняются. Повторный щелчок «Открыть», пока
   * грузится компендиум, иначе положил бы состав дважды.
   */
  const fillingKitIds = new Set<string>();

  /**
   * Открывает набор снаряжения как мешок: при первом открытии его состав
   * собирается из компендиума и ложится внутрь, дальше набор — обычный мешок.
   *
   * Состав уходит ядру в запросе открытия, и мешок заводится уже наполненным:
   * в инвентаре предметы не появляются. Шагов всё равно два — набор сначала
   * становится мешком на листе, потом заводится хранилище, — поэтому вкладка
   * на это время показывает снимок (`heldEquipmentView`) и обновляется один
   * раз. Ядро состав не приняло — вещи возвращаются в инвентарь, чтобы не
   * пропасть. Инвентарь читается заново после ожидания компендиума — пока
   * записи грузились, лист мог измениться.
   *
   * @param item - набор
   */
  async function openKitRow(item: DnDGameItem): Promise<void> {
    if (fillingKitIds.has(item.id)) {
      return;
    }

    fillingKitIds.add(item.id);

    try {
      const unpacked = await resolveStartingEquipment(
        chatStore.getSocket(),
        readKitContents(item),
      );

      const plan = planKitFill(inventory.value, item.id, unpacked);

      if (!plan) {
        await openContainer(props.entity.id, item.id);

        return;
      }

      holdEquipmentView();

      commitEquipment(plan.equipment);

      const isFilled = await openFilledContainer(
        props.entity.id,
        plan.kitItemId,
        plan.contentItems,
      );

      if (!isFilled) {
        commitEquipment(
          returnKitContentsToInventory(
            plan.equipment,
            plan.kitItemId,
            plan.contentItems,
          ),
        );
      }
    } finally {
      heldEquipmentView.value = null;
      fillingKitIds.delete(item.id);
    }
  }

  /**
   * Пункты меню строки предмета. Меню одно на правую кнопку мыши и на «⋮» в
   * конце строки: два набора действий у одной строки расходились бы.
   *
   * Группы разделяются чертой: сверху игровые действия предметом, ниже —
   * действия над записью листа, последним — удаление.
   *
   * @param item - предмет снаряжения
   * @returns группы пунктов для `UContextMenu` и `UDropdownMenu`
   */
  function getItemMenuItems(item: DnDGameItem): DropdownMenuItem[][] {
    const gameActions: DropdownMenuItem[] = [];

    if (canOpenContainer(item)) {
      gameActions.push({
        label: EQUIPMENT_CONTAINER_LABELS.open,
        icon: EQUIPMENT_CONTAINER_OPEN_ICON,
        onSelect: () => openContainerRow(item),
      });
    }

    // Надевание стоит первым и повторяет кнопку со значком слева: по одному
    // значку не всякий поймёт, что предмет им и берут в руки. Значок —
    // человечек: надевают тут и оружие, и кольцо, а рубашка обещала одежду,
    // щит же — доспех.
    // Оружию, которое можно держать во второй руке, руку называют сразу
    if (canHoldInOffHand(item)) {
      gameActions.push(...buildWeaponHandMenu(item));
    } else {
      gameActions.push({
        label: item.equipped
          ? EQUIPMENT_EQUIP_ACTION_LABELS.unequip
          : EQUIPMENT_EQUIP_ACTION_LABELS.equip,
        icon: item.equipped
          ? EQUIPMENT_EQUIP_ACTION_ICONS.unequip
          : EQUIPMENT_EQUIP_ACTION_ICONS.equip,
        disabled: isEquipDisabled(item),
        onSelect: () => toggleEquipped(item.id),
      });
    }

    // Применение — пункт предмета с эффектами «при применении»: зелье,
    // свиток, масло. Режим правки пункт не гасит: погашенный пункт молчит, а
    // щелчок доходит до общей проверки листа и объясняет отказ
    if (hasItemUseEffects(item) && !props.isReadOnly) {
      gameActions.push({
        label: EFFECT_USE_LABELS.use,
        icon: ITEM_USE_MACRO_ICON,
        disabled: !canUseItem(item),
        onSelect: () => applyItemUse(item),
      });
    }

    // Переключатели предмета: «Язык пламени» зажигают и гасят командным
    // словом. В режиме правки отказ объясняет вход переключателя — как и у
    // применения
    if (!props.isReadOnly) {
      for (const toggle of listItemToggles(item)) {
        gameActions.push({
          label: `${toggle.on ? ITEM_TOGGLE_LABELS.switchOff : ITEM_TOGGLE_LABELS.switchOn}${toggle.effect.name}`,
          icon: toggle.on ? ITEM_TOGGLE_ICONS.on : ITEM_TOGGLE_ICONS.off,
          onSelect: () =>
            toggleEntityItemEffect(props.entity.id, item.id, toggle.effect.id),
        });
      }
    }

    if (item.type === 'weapon' && item.damageParts?.length) {
      gameActions.push({
        label: EQUIPMENT_MENU_LABELS.attack,
        icon: 'tabler:sword',
        onSelect: () => openRollModal(item),
      });
    }

    if (weaponUsesAmmunition(item) && !props.isReadOnly) {
      gameActions.push(buildAmmunitionMenu(item));
    }

    // Хват — не разовое действие, а способ пользоваться оружием: отметка в
    // меню показывает, каким хватом оружие идёт в бой сейчас.
    if (isVersatileWeapon(item)) {
      gameActions.push({
        label: EQUIPMENT_MENU_LABELS.twoHandedGrip,
        icon: 'tabler:hand-grab',
        type: 'checkbox',
        checked: Boolean(item.twoHandedGrip),
        onUpdateChecked: () => toggleTwoHandedGrip(item.id),
      });
    }

    if (item.magicAttunement && item.magicAttunement !== 'none') {
      gameActions.push({
        label: item.isAttuned
          ? EQUIPMENT_MENU_LABELS.unattune
          : EQUIPMENT_MENU_LABELS.attune,
        icon: 'tabler:sparkles',
        onSelect: () => toggleAttuned(item.id),
      });
    }

    if (item.uses) {
      gameActions.push({
        label: EQUIPMENT_MENU_LABELS.spendCharge,
        icon: 'tabler:battery-vertical-3',
        disabled: !canSpendItemUses(item),
        onSelect: () => spendItemCharge(item.id),
      });

      if (item.uses.current < item.uses.max) {
        gameActions.push({
          label: EQUIPMENT_MENU_LABELS.restoreCharge,
          icon: 'tabler:battery-vertical-charging',
          onSelect: () => restoreItemCharge(item.id),
        });
      }
    }

    const sheetActions: DropdownMenuItem[] = [];

    if (EDITABLE_ITEM_TYPES.has(item.type)) {
      sheetActions.push({
        label: SHEET_ROW_MENU_LABELS.edit,
        icon: 'tabler:edit',
        onSelect: () => openEditModal(item),
      });
    }

    sheetActions.push({
      label: SHEET_ROW_MENU_LABELS.share,
      icon: 'tabler:message-share',
      onSelect: () => shareItemToChat(item),
    });

    // Продажа — только там, где показан кошелёк, и только у предмета с ценой:
    // выручку больше некуда класть, а «Продать за 0» — это то же «Удалить»
    if (
      props.showCurrency
      && !props.isReadOnly
      && itemCostInCopper(item.cost)
    ) {
      sheetActions.push({
        label: `${EQUIPMENT_MENU_LABELS.sellPrefix}${formatItemCost(item.cost)}`,
        icon: EQUIPMENT_PURCHASE_ICON,
        onSelect: () => sellItem(item),
      });
    }

    const removeAction: DropdownMenuItem[] = [
      {
        label: SHEET_ROW_MENU_LABELS.remove,
        icon: 'tabler:trash',
        color: 'error',
        onSelect: () => removeItem(item.id),
      },
    ];

    return [gameActions, sheetActions, removeAction];
  }

  /**
   * Отправляет карточку предмета в чат.
   * @param item - предмет для публикации
   */
  function shareItemToChat(item: DnDGameItem): void {
    chatStore.sendItemCard({
      cardType: 'equipment',
      title: item.name,
      payload: JSON.stringify(item),
    });
  }

  /**
   * Вычисляет и форматирует бонус к броску атаки текущим оружием
   */
  function getWeaponAttackBonusLabel(weapon: DnDGameItem): string {
    return formatSignedNumber(
      calculateWeaponAttackModifier(props.entity, weapon, resolvedStats.value),
    );
  }

  /**
   * Расшифровка бонуса атаки для подсказки плитки: из чего сложилось число.
   * Строка мастерства остаётся в разборе и без владения — по ней видно, почему
   * бонуса мастерства в атаке нет.
   *
   * @param weapon - оружие
   * @returns строка вида «Ловкость +3 · Мастерство +2»
   */
  function weaponAttackHint(weapon: DnDGameItem): string {
    return formatWeaponModifierParts(
      describeWeaponAttack(props.entity, weapon, resolvedStats.value),
    );
  }

  /**
   * Подсказка плитки урона: вид урона и расшифровка статической прибавки.
   *
   * @param weapon - оружие
   * @returns строка вида «Колющий · Ловкость +3 · Магия +1»
   */
  function weaponDamageHint(weapon: DnDGameItem): string {
    return [
      weaponKindLabel(weapon),
      formatWeaponModifierParts(
        describeWeaponDamage(props.entity, weapon, resolvedStats.value),
      ),
    ]
      .filter(Boolean)
      .join(' · ');
  }

  /**
   * Подсказка и значок плитки урона оружия. Добавки по условию («+1к8, если
   * атакующий окровавлен») идут строками после основной подсказки; значок
   * говорит, что у урона есть ещё что-то — тип на выбор либо такая добавка.
   *
   * @param weapon - оружие
   * @returns подсказка и значок плитки урона
   */
  function weaponDamageStatExtras(
    weapon: DnDGameItem,
  ): Pick<SheetRowStat, 'tooltip' | 'icon'> {
    const bonusLines = formatDamageBonusLines(
      describeWeaponDamageDisplay(weapon, resolvedStats.value)
        .conditionalFormulas,
    );

    return {
      tooltip: [weaponDamageHint(weapon), ...bonusLines].join(
        SHEET_ROW_TOOLTIP_LINE_BREAK,
      ),
      // Тип на выбор назван в подсказке, в плитке — только значок
      icon: resolveDamageStatIcon(
        listSourceDamageTypeChoices(weapon).length > 0,
        bonusLines.length > 0,
      ),
    };
  }

  /**
   * Формула урона оружия для бейджа — симметрично заклинаниям: кости без
   * инлайн-токенов + вложенный модификатор характеристики/магии (как «4к6+4»).
   *
   * @param weapon - оружие
   * @returns строка вида «4к6+4» / «1к8 + 1к6»
   */
  function weaponDamageFormulaLabel(weapon: DnDGameItem): string {
    // Добавки по условию в плитку не идут — они в подсказке
    const base = describeWeaponDamageDisplay(
      weapon,
      resolvedStats.value,
    ).baseFormula;

    // Магический бонус входит в расчёт прибавки — отдельно его не добавляем
    const mod = calculateWeaponDamageModifier(
      props.entity,
      weapon,
      resolvedStats.value,
    );

    return formatDamageTileFormula(base, mod);
  }

  /**
   * Подпись вида урона оружия для строки листа: локализованные типы (несколько —
   * через « + ») и «Лечение», если у оружия есть лечащая часть.
   *
   * @param weapon - оружие
   * @returns подпись вида «Гром» / «Рубящий + Огонь» / «Лечение»
   */
  function weaponKindLabel(weapon: DnDGameItem): string {
    const getTypeLabel = (type: string): string =>
      damageTypeMap.value.get(type) ?? type;

    return formatDamageKindLabels(
      collectDamagePartKinds(getWeaponDamageParts(weapon, resolvedStats.value)),
      getTypeLabel,
      ACTOR_EQUIPMENT_TAB_LABELS.healing,
    ).join(' + ');
  }

  /**
   * Подпись под названием предмета: категория записи, у оружия — ещё и вид
   * дальности. Собирается здесь, а не в строке: названия категорий приходят из
   * справочников хоста.
   *
   * @param item - предмет снаряжения
   * @returns подпись вида «Воинское оружие, Рукопашное оружие»
   */
  function getItemSubtitle(item: DnDGameItem): string {
    // Метательное рукопашное: им и бьют, и бросают — видны обе дальности
    if (item.type === 'weapon' && isThrowableMeleeWeapon(item)) {
      const distances = formatMeleeOrRangedDistances(
        resolveRecordAttackDistances(item, measure.value),
      );

      return [
        getWeaponCategoryLabel(item.baseType),
        `${WEAPON_THROWN_RANGE_LABEL}, ${distances}`,
      ]
        .filter(Boolean)
        .join(', ');
    }

    if (item.type === 'weapon') {
      const parts = [
        getWeaponCategoryLabel(item.baseType),
        item.rangeType ? WEAPON_RANGE_TYPE_LABELS[item.rangeType] : '',
      ];

      return parts.filter(Boolean).join(', ');
    }

    if (item.type === 'equipment') {
      const category = item.equipmentCategory ?? '';

      return armorCategoryMap.value.get(category) ?? category;
    }

    if (item.type === 'tool') {
      const category = item.toolCategory ?? '';

      return toolCategoryMap.value.get(category) ?? category;
    }

    return item.typeLabel ?? '';
  }

  /**
   * Плитки атаки и урона оружия — общие у строки предмета и строки
   * безоружного удара: обе катятся по нажатию.
   *
   * @param weapon - оружие (уже с заряженным боеприпасом)
   * @returns плитки атаки и урона
   */
  function getWeaponCombatStats(weapon: DnDGameItem): SheetRowStat[] {
    return [
      {
        key: 'attack',
        label: EQUIPMENT_STAT_LABELS.attack,
        value: getWeaponAttackBonusLabel(weapon),
        tooltip: weaponAttackHint(weapon),
        accent: true,
        rollable: true,
      },
      {
        key: SHEET_ROW_DAMAGE_STAT_KEY,
        label: EQUIPMENT_STAT_LABELS.damage,
        value: weaponDamageFormulaLabel(weapon),
        accent: true,
        rollable: true,
        ...weaponDamageStatExtras(weapon),
      },
    ];
  }

  // --- Безоружный удар ---

  /**
   * Безоружный удар листа — тем же входом движка, что у полки действий: с
   * настройкой из черновика листа, поэтому правка видна до «Сохранить»
   */
  const unarmedStrike = computed(() => buildEntityUnarmedStrike(props.entity));

  /** Плитки атаки и урона строки удара */
  const unarmedStrikeStats = computed(() =>
    getWeaponCombatStats(unarmedStrike.value),
  );

  const isUnarmedStrikeModalOpen = ref(false);

  /**
   * Отступ заголовка группы предметов. Первая группа прижата к верху списка,
   * только когда над ней ничего нет: под строкой безоружного удара ей нужен
   * тот же отступ, что и между группами, иначе заголовок липнет к строке.
   *
   * @param index - место группы в списке
   * @returns класс отступа сверху
   */
  function getGroupHeadingClass(index: number): string {
    return index === 0 && !props.showUnarmedStrike
      ? GROUP_HEADING_FLUSH_CLASS
      : GROUP_HEADING_SPACED_CLASS;
  }

  function openUnarmedStrikeModal(): void {
    isUnarmedStrikeModalOpen.value = true;
  }

  /** Удар с плитки «Атака» — тем же путём, что удар оружием листа */
  function rollUnarmedStrike(): void {
    openRollModal(unarmedStrike.value);
  }

  /** Только урон удара — плитка «Урон» */
  function rollUnarmedStrikeDamage(): void {
    rollWeaponDamage(unarmedStrike.value);
  }

  /**
   * Отдаёт настройку удара хозяину листа — так же, как грузоподъёмность: в
   * режиме правки она копится в черновике до «Сохранить», вне его пишется
   * сразу.
   *
   * @param settings - настройка из окна; `undefined` — удар по правилам
   */
  function applyUnarmedStrikeSettings(
    settings: DnDUnarmedStrikeSettings | undefined,
  ): void {
    if (props.isReadOnly) {
      return;
    }

    emit('update:unarmed-strike-settings', settings);

    triggerSaveIfNotEdit();
  }

  // --- Вес набора до первого открытия ---

  /**
   * Вес неоткрытых наборов по их составу: id набора → вес мешка и вещей.
   *
   * У набора, пока его не открыли, записан книжный вес целиком, а внутри
   * пусто. После открытия вес делится на рюкзак и содержимое — и числа в
   * строке менялись бы на глазах. Поэтому состав взвешивается заранее, и
   * строка сразу показывает то, что будет после открытия.
   */
  const kitWeights = ref<ReadonlyMap<string, KitWeights>>(new Map());

  /**
   * Наборы, чей состав прямо сейчас взвешивается. Каждый взвешенный набор
   * меняет `kitWeights` и заново будит наблюдатель — без этой отметки он
   * запросил бы компендиум по второму разу для тех, что ещё в пути.
   */
  const measuringKitIds = new Set<string>();

  /** Неоткрытые наборы инвентаря, которые ещё не взвешены */
  const unmeasuredKits = computed(() =>
    inventory.value.filter(
      (item) => isKitItem(item) && !kitWeights.value.has(item.id),
    ),
  );

  /**
   * Взвешивает состав набора по записям компендиума и запоминает итог.
   *
   * @param kit - неоткрытый набор
   */
  async function measureKit(kit: DnDGameItem): Promise<void> {
    if (measuringKitIds.has(kit.id)) {
      return;
    }

    measuringKitIds.add(kit.id);

    try {
      const unpacked = await resolveStartingEquipment(
        chatStore.getSocket(),
        readKitContents(kit),
      );

      // Состав не собрался (нет связи с миром) — взвешивать нечего: нули
      // вместо книжного веса обманули бы игрока
      if (unpacked.length === 0) {
        return;
      }

      kitWeights.value = new Map(kitWeights.value).set(
        kit.id,
        measureKitContents(unpacked),
      );
    } finally {
      measuringKitIds.delete(kit.id);
    }
  }

  // Каждый взвешенный набор уходит из `unmeasuredKits`, поэтому наблюдатель,
  // сам же меняющий `kitWeights`, останавливается: взвешивать больше некого.
  // Сбой загрузки компендиума набор не помечает — строка покажет книжный вес
  watch(
    unmeasuredKits,
    (kits) => {
      for (const kit of kits) {
        measureKit(kit).catch(() => {
          // Компендиум не ответил: строка остаётся с книжным весом
        });
      }
    },
    { immediate: true },
  );

  /**
   * Взвешенный состав предмета — только пока он неоткрытый набор: у открытого
   * вес уже записан в самом предмете и в хранилище, и старый замер ему не указ.
   *
   * @param item - предмет снаряжения
   * @returns вес мешка и вещей либо `undefined`
   */
  function findKitWeights(item: DnDGameItem): KitWeights | undefined {
    return isKitItem(item) ? kitWeights.value.get(item.id) : undefined;
  }

  /**
   * Вес в строке предмета: у неоткрытого набора — вес его рюкзака, как будет
   * после открытия; у остальных — записанный.
   *
   * @param item - предмет снаряжения
   * @returns вес для плитки
   */
  function getShownWeight(item: DnDGameItem): number {
    return findKitWeights(item)?.bagWeight ?? item.weight;
  }

  /**
   * Подпись «внутри» в строке мешка: у неоткрытого набора — вес его состава,
   * у остальных — вес того, что лежит в хранилище.
   *
   * @param item - предмет-мешок
   * @returns подпись заполненности
   */
  function getShownContainerFill(item: DnDGameItem): string {
    const measured = findKitWeights(item);

    return measured
      ? formatWeight(measured.contentsWeight)
      : getContainerFillLabel(item);
  }

  /**
   * Плитки параметров строки: боевой параметр предмета (атака и урон оружия,
   * КД доспеха, бонус инструмента), затем цена и вес.
   *
   * Цена уступает место боевым плиткам: в бою нужны они, а ряд не растёт.
   *
   * @param item - предмет снаряжения
   * @returns плитки в порядке показа
   */
  function getItemStats(item: DnDGameItem): SheetRowStat[] {
    const stats: SheetRowStat[] = [];

    if (item.type === 'weapon' && item.damageParts?.length) {
      // Числа — как у выстрела: бонус заряженного боеприпаса в счёте
      stats.push(
        ...getWeaponCombatStats(
          withLoadedAmmunition(ammunitionPool.value, item),
        ),
      );
    } else if (item.type === 'equipment' && item.baseArmorAC) {
      // Щит прибавляет к классу доспеха, а не задаёт его — и показан прибавкой
      const isShield = item.equipmentCategory === 'shield';
      const armorClass = item.baseArmorAC + (item.magicBonus ?? 0);

      stats.push({
        key: 'armorClass',
        label: EQUIPMENT_STAT_LABELS.armorClass,
        value: isShield ? formatSignedNumber(armorClass) : String(armorClass),
        tooltip: isShield
          ? EQUIPMENT_STAT_HINTS.shieldClass
          : EQUIPMENT_STAT_HINTS.armorClass,
        accent: true,
      });
    } else if (item.type === 'tool' && item.toolBonus) {
      stats.push({
        key: 'toolBonus',
        label: EQUIPMENT_STAT_LABELS.toolBonus,
        value: formatSignedNumber(item.toolBonus),
        tooltip: EQUIPMENT_STAT_HINTS.toolBonus,
        accent: true,
      });
    }

    // Заряды идут сразу за боевой плиткой: у предмета с зарядами это главное
    // число строки — по нему видно, работает предмет ещё или уже пуст
    if (item.uses) {
      stats.push({
        key: 'uses',
        label: EQUIPMENT_STAT_LABELS.uses,
        value: `${item.uses.current}/${item.uses.max}`,
        tooltip: EQUIPMENT_STAT_HINTS.uses,
        accent: item.uses.current > 0,
      });
    }

    const cost = formatItemCost(item.cost);

    if (cost && stats.length < 2) {
      stats.push({
        key: 'cost',
        label: EQUIPMENT_STAT_LABELS.cost,
        value: cost,
        tooltip: EQUIPMENT_STAT_HINTS.cost,
      });
    }

    const shownWeight = getShownWeight(item);

    if (shownWeight > 0) {
      stats.push({
        key: 'weight',
        label: WEIGHT_UNIT_LABEL,
        value: String(shownWeight),
        tooltip: EQUIPMENT_STAT_HINTS.weight,
      });
    }

    if (isContainerRow(item)) {
      stats.push({
        key: 'containerFill',
        label: EQUIPMENT_CONTAINER_LABELS.fill,
        value: getShownContainerFill(item),
        tooltip: EQUIPMENT_CONTAINER_LABELS.fillHint,
      });
    }

    return stats;
  }

  /**
   * Разделы снаряжения со строками, уже собранными для показа.
   *
   * Собираются вычислимым, а не вызовами из шаблона: бонус атаки и формула
   * урона считаются по характеристикам персонажа, и из шаблона они шли бы на
   * каждую перерисовку списка.
   */
  const equipmentRowGroups = computed(() =>
    equipmentGroups.value.map((group) => ({
      key: group.key,
      label: group.label,
      listClass: group.label ? undefined : UNGROUPED_LIST_CLASS,
      rows: group.items.map((item) => ({
        item,
        subtitle: getItemSubtitle(item),
        stats: getItemStats(item),
        menuItems: getItemMenuItems(item),
        isEquipBlocked: isEquipDisabled(item),
        ammunition: getAmmunitionBadge(item),
        canOpenContainer: canOpenContainer(item),
      })),
    })),
  );

  // --- Переносимый вес ---

  /** Открыта ли модалка настройки грузоподъёмности */
  const isCapacityModalOpen = ref(false);

  /** Ячейка плитки переносимого веса */
  const carryingCapacityCells = computed(() => [
    {
      label: ACTOR_EQUIPMENT_TAB_LABELS.carriedWeight,
      value: weightLabel.value,
    },
  ]);

  // --- Вид вкладки на время наполнения набора ---

  /** Снимок того, что вкладка показывает: строки снаряжения и плитка веса */
  interface HeldEquipmentView {
    rowGroups: typeof equipmentRowGroups.value;
    capacityCells: typeof carryingCapacityCells.value;
  }

  /**
   * Запоминает нынешний вид вкладки — до того, как набор начнёт наполняться.
   */
  function holdEquipmentView(): void {
    heldEquipmentView.value = {
      rowGroups: equipmentRowGroups.value,
      capacityCells: carryingCapacityCells.value,
    };
  }

  /** Строки снаряжения для показа: живые либо снимок на время наполнения */
  const shownEquipmentRowGroups = computed(
    () => heldEquipmentView.value?.rowGroups ?? equipmentRowGroups.value,
  );

  /** Плитка веса для показа: живая либо снимок на время наполнения */
  const shownCarryingCapacityCells = computed(
    () => heldEquipmentView.value?.capacityCells ?? carryingCapacityCells.value,
  );

  /** Размер листа для расчёта грузоподъёмности */
  const actorSize = computed(
    () => props.entity.system?.size ?? DEFAULT_CREATURE_SIZE,
  );

  /**
   * Сохраняет настройку предела переносимого веса.
   *
   * Настройка живёт в блоке `system` листа персонажа, поэтому окно и не
   * показывается существу: предел у него считается по правилам от Силы и
   * размера, и менять там нечего
   */
  function applyCarryingCapacity(updated: DnDCarryingCapacity): void {
    if (props.isReadOnly) {
      return;
    }

    emit('update:carrying-capacity', updated);

    triggerSaveIfNotEdit();
  }

  // --- Добавление из компендиума ---

  /** Открыто ли окно выбора предметов компендиума */
  const isItemPickerOpen = ref(false);

  /** Разделы предметов из манифестов компендиумов — для фильтра окна */
  const itemSections = ref<ItemSection[]>([]);

  /** Значение фильтра «Раздел» у записи окна */
  const itemSectionFilterValue = computed(() =>
    buildItemSectionFilterValue(itemSections.value),
  );

  /** Порядок разделов в фильтре окна — как в дереве компендиума */
  const itemSectionOrder = computed(() =>
    itemSectionFilterOrder(itemSections.value),
  );

  /**
   * Открывает окно выбора предметов. Разделы подтягиваются следом: окно
   * показывается сразу, а фильтр по разделам появляется, как только приедут
   * манифесты (сервер держит их в памяти, так что ждать почти не приходится).
   */
  function openItemPicker(): void {
    if (props.isReadOnly) {
      return;
    }

    isItemPickerOpen.value = true;

    const socket = chatStore.getSocket();

    if (socket && itemSections.value.length === 0) {
      void loadCompendiumManifests(socket).then((manifests) => {
        itemSections.value = collectItemSections(manifests);
      });
    }
  }

  /**
   * Кладёт выбранные в окне предметы в инвентарь — так же, как при
   * перетаскивании из компендиума: каждая запись становится своей копией.
   *
   * @param picked - отмеченные записи
   */
  function addPickedItems(picked: PickedCompendiumEntry[]): void {
    const added = picked
      .map((pickedEntry) => pickedEntry.entry)
      .filter(isDnDGameItem)
      .map(createInventoryItem);

    if (added.length === 0) {
      return;
    }

    commitEquipment([...inventory.value, ...added]);
  }

  /**
   * Цена записи для строки окна. Запись читается со страховкой: окно отдаёт
   * её как есть из компендиума, и цены у неё может не быть вовсе.
   *
   * @param entry - запись компендиума
   * @returns цена вида «15 зм» либо прочерк
   */
  function formatEntryCost(entry: CompendiumEntry): string {
    const cost = isDnDGameItem(entry) ? formatItemCost(entry.cost) : '';

    return cost || ACTOR_EQUIPMENT_TAB_LABELS.noCost;
  }

  /**
   * Открывает карточку записи из окна выбора — ту же, что у предмета в
   * инвентаре.
   *
   * @param entry - запись компендиума
   */
  function openPickedEntry(entry: CompendiumEntry): void {
    if (isDnDGameItem(entry)) {
      openDetailModal(entry);
    }
  }

  // --- Покупка из компендиума ---

  /**
   * Подпись кнопки «Купить» в окне выбора; пусто — кнопки нет. Покупают
   * только там, где показан кошелёк: списывать больше неоткуда.
   */
  const buyActionLabel = computed(() =>
    props.showCurrency ? ACTOR_EQUIPMENT_TAB_LABELS.buy : '',
  );

  /** Открыто ли окно покупки */
  const isPurchaseOpen = ref(false);

  /** Предметы, отмеченные к покупке в окне выбора */
  const purchaseItems = ref<DnDGameItem[]>([]);

  /**
   * Открывает окно покупки поверх окна выбора. Окно выбора остаётся открытым:
   * отказ от покупки возвращает к списку с теми же отметками.
   *
   * @param picked - отмеченные записи
   */
  function openPurchase(picked: PickedCompendiumEntry[]): void {
    const items = picked
      .map((pickedEntry) => pickedEntry.entry)
      .filter(isDnDGameItem);

    if (items.length === 0 || props.isReadOnly) {
      return;
    }

    purchaseItems.value = items;
    isPurchaseOpen.value = true;
  }

  /**
   * Завершает покупку: предметы ложатся в инвентарь, кошелёк худеет на их
   * цену. Обе правки уходят до сохранения — иначе лист на миг сохранился бы с
   * предметами, но при прежних деньгах.
   *
   * @param bought - купленные предметы
   * @param walletAfter - кошелёк после оплаты
   */
  function completePurchase(
    bought: DnDGameItem[],
    walletAfter: DnDCurrency,
  ): void {
    if (props.isReadOnly) {
      return;
    }

    emit('update:equipment', [
      ...inventory.value,
      ...bought.map(createInventoryItem),
    ]);

    emit('update:currency', walletAfter);

    triggerSaveIfNotEdit();

    isItemPickerOpen.value = false;
  }

  // --- Кошелёк ---

  /** Открыта ли модалка редактирования валюты */
  const isCurrencyModalOpen = ref(false);

  /** Ячейки строки валюты: количество, сокращение и полное название монеты */
  const currencyCells = computed(() =>
    CURRENCY_OPTIONS.map((option) => ({
      key: option.value,
      amount: currency.value[option.value],
      labelShort: option.labelShort,
      labelFull: option.labelFull,
    })),
  );

  /**
   * Открывает окно правки кошелька. В режиме чтения не открывается вовсе:
   * иначе игрок «поменял» бы монеты чужого монстра, сервер молча отверг бы
   * запись, и лист врал бы до следующей синхронизации.
   */
  function openCurrencyModal(): void {
    if (props.isReadOnly) {
      return;
    }

    isCurrencyModalOpen.value = true;
  }

  /**
   * Сохраняет кошелёк после подтверждения в модалке
   */
  function applyCurrency(updated: DnDCurrency): void {
    if (props.isReadOnly) {
      return;
    }

    emit('update:currency', updated);

    triggerSaveIfNotEdit();
  }
</script>

<template>
  <div
    class="flex min-h-50 flex-1 flex-col space-y-1"
    @dragleave="handleListDragLeave"
    @drop="handleListDrop"
  >
    <!-- Переносимый вес + деньги / валюта (Вплотную к табам) -->
    <div
      v-if="
        showCarryingCapacity || showCurrency || canAddItems || hasListControls
      "
      class="mb-5 flex flex-col gap-2"
    >
      <!-- Обёртка-flex: плитка занимает ширину по содержимому, а не всю
        строку. Поиск, меню вида и «Добавить» стоят в правом краю того же
        ряда; поле и значок — те же, что в отборе заклинаний -->
      <div
        v-if="showCarryingCapacity || canAddItems || hasListControls"
        class="flex flex-wrap items-center gap-2"
      >
        <SheetStatTile
          v-if="showCarryingCapacity"
          :cells="shownCarryingCapacityCells"
          :tooltip="ACTOR_EQUIPMENT_TAB_LABELS.carriedWeightHint"
          :aria-label="ACTOR_EQUIPMENT_TAB_LABELS.carryingCapacitySettings"
          clickable
          :danger="isOverweight"
          @click="isCapacityModalOpen = true"
        />

        <div class="ml-auto flex shrink-0 items-center gap-1.5">
          <template v-if="hasListControls">
            <SheetSearchInput v-model="searchQuery" />

            <SheetFilterMenu
              :items="viewMenuItems"
              :label="INVENTORY_VIEW_LABELS.menu"
              :tooltip="INVENTORY_VIEW_LABELS.menuHint"
              :active="isViewCustomized"
            />
          </template>

          <UButton
            v-if="canAddItems"
            icon="tabler:plus"
            color="primary"
            variant="soft"
            :size="FILTER_ROW_CONTROL_SIZE"
            @click.left.exact.prevent="openItemPicker"
          >
            {{ ACTOR_EQUIPMENT_TAB_LABELS.add }}
          </UButton>
        </div>
      </div>

      <!-- Высота строки та же, что у ряда отбора на других вкладках (28px,
        ступень `sm` компонентов кита) — задана `min-h`, а не отступами: на
        узком листе монеты переносятся, и строке нужно вырасти -->
      <div
        v-if="showCurrency"
        :role="isReadOnly ? undefined : 'button'"
        :tabindex="isReadOnly ? undefined : 0"
        :aria-label="ACTOR_EQUIPMENT_TAB_LABELS.editCurrency"
        class="flex min-h-7 cursor-pointer flex-wrap items-center justify-between gap-2 rounded-lg border border-default/50 bg-elevated/20 px-4 py-0.5 transition-colors hover:border-default hover:bg-elevated/40"
        @click.left.exact.prevent="openCurrencyModal"
        @keydown.enter.prevent="openCurrencyModal"
        @keydown.space.prevent="openCurrencyModal"
      >
        <UTooltip
          v-for="cell in currencyCells"
          :key="cell.key"
          :text="cell.labelFull"
        >
          <span class="flex items-baseline gap-1.5">
            <span class="text-sm font-bold text-highlighted tabular-nums">{{
              cell.amount
            }}</span>

            <span
              class="text-[10px] font-bold tracking-wider text-muted uppercase"
              >{{ cell.labelShort }}</span
            >
          </span>
        </UTooltip>
      </div>
    </div>

    <!--
      Приписка листа под кошельком: у существа сюда встаёт свободная строка
      снаряжения из статблока. Слотом, а не полем: у листа персонажа такой
      строки нет, и панель не должна знать, чем именно её заполнили.
    -->
    <slot name="note" />

    <!-- Безоружный удар — над оружием и при пустом инвентаре тоже: он есть
      у каждого персонажа, в инвентаре его нет -->
    <UnarmedStrikeRow
      v-if="showUnarmedStrike"
      :stats="unarmedStrikeStats"
      :can-configure="!isReadOnly"
      @roll="rollUnarmedStrike"
      @roll-damage="rollUnarmedStrikeDamage"
      @configure="openUnarmedStrikeModal"
    />

    <!-- Индикатор пустого списка -->
    <div
      v-if="inventory.length === 0"
      class="flex flex-1 items-center justify-center rounded-lg border-2 border-dashed px-3 py-8 text-xs transition-colors"
      :class="
        isDragOver
          ? 'border-primary/50 bg-primary/5 text-primary'
          : 'border-default/30 text-dimmed'
      "
    >
      {{ ACTOR_EQUIPMENT_TAB_LABELS.dropHere }}
    </div>

    <!-- Поиск ничего не нашёл: пустое место объясняет, почему список пуст -->
    <div
      v-else-if="shownEquipmentRowGroups.length === 0"
      class="flex items-center justify-center rounded-lg border border-dashed border-default p-8 text-center text-sm text-dimmed"
    >
      {{ SHEET_FILTER_LABELS.empty }}
    </div>

    <!-- Список предметов с разделителями -->
    <template v-if="inventory.length > 0">
      <div
        v-for="(group, index) in shownEquipmentRowGroups"
        :key="group.key"
        class="flex flex-col"
        :class="group.listClass"
      >
        <!-- Разделитель; у списка без групп его нет -->
        <h4
          v-if="group.label"
          class="mb-1 text-xs font-semibold tracking-wider text-muted uppercase"
          :class="getGroupHeadingClass(index)"
        >
          {{ group.label }}
        </h4>

        <div class="flex flex-col gap-2">
          <ActorEquipmentRow
            v-for="row in group.rows"
            :key="row.item.id"
            :item="row.item"
            :subtitle="row.subtitle"
            :stats="row.stats"
            :menu-items="row.menuItems"
            :is-equip-blocked="row.isEquipBlocked"
            :ammunition="row.ammunition"
            :can-open-container="row.canOpenContainer"
            :is-edit-mode="isEditMode"
            :resolve-is-dragged="isRowDragged"
            :resolve-drop-position="getRowDropPosition"
            @open="openDetailModal(row.item)"
            @toggle-equip="toggleEquipped(row.item.id)"
            @roll="openRollModal(row.item)"
            @roll-damage="rollWeaponDamage(row.item)"
            @update:quantity="updateItemQuantity(row.item.id, $event)"
            @dragstart="handleItemDragStart($event, row.item)"
            @dragover="handleRowDragOver"
            @dragend="resetItemReorder"
            @open-container="openContainerRow(row.item)"
          />
        </div>
      </div>
    </template>
  </div>

  <!-- Предметы компендиума: слева компендиумы и разделы, справа записи с
    поиском. Предметы мира окно показывает отдельным компендиумом -->
  <CompendiumRefPickerModal
    v-if="isItemPickerOpen"
    v-model:open="isItemPickerOpen"
    :socket="chatStore.getSocket()"
    :kind="STARTING_EQUIPMENT_ITEM_KINDS"
    :title="ACTOR_EQUIPMENT_TAB_LABELS.addTitle"
    :filter-value="itemSectionFilterValue"
    :filter-label="ACTOR_EQUIPMENT_TAB_LABELS.sectionFilter"
    :filter-order="itemSectionOrder"
    :entry-note="formatEntryCost"
    show-entry-info
    :extra-action-label="buyActionLabel"
    :extra-action-icon="EQUIPMENT_PURCHASE_ICON"
    @select-entries="addPickedItems"
    @open-entry="openPickedEntry"
    @extra-action="openPurchase"
  />

  <!-- Покупка отмеченного: поверх окна выбора, со своим подтверждением -->
  <EquipmentPurchaseModal
    v-if="showCurrency"
    v-model:open="isPurchaseOpen"
    :currency="currency"
    :items="purchaseItems"
    @confirm="completePurchase"
  />

  <!-- Модалка настройки грузоподъёмности -->
  <CarryingCapacityModal
    v-if="showCarryingCapacity"
    v-model:open="isCapacityModalOpen"
    :capacity="capacitySettings"
    :strength="strength"
    :actor-size="actorSize"
    @apply="applyCarryingCapacity"
  />

  <!-- Настройка безоружного удара: разбор и свои бонусы -->
  <UnarmedStrikeModal
    v-if="showUnarmedStrike"
    v-model:open="isUnarmedStrikeModalOpen"
    :entity="entity"
    :stats="resolvedStats"
    @apply="applyUnarmedStrikeSettings"
  />

  <!-- Модалка редактирования кошелька -->
  <CurrencyModal
    v-if="showCurrency"
    v-model:open="isCurrencyModalOpen"
    :currency="currency"
    @apply="applyCurrency"
  />
</template>
