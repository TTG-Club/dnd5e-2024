import type { ItemRarity, SourceDefinition } from '@vtt/shared';
import type {
  ActiveEffect,
  AmmunitionType,
  CurrencyType,
  DnDEquipmentCategory,
  DnDGameItem,
  EquipmentCategoryDefinition,
  ItemContainer,
} from '@vtt/shared/system/dnd.js';

import { computed, ref, watch } from 'vue';

import {
  DEFAULT_CURRENCY,
  FALLBACK_SOURCE_KEY,
  isDnDEffect,
  parseCost,
} from '@vtt/shared/system/dnd.js';

import { useSystemDataStore } from '../stores/systemDataStore';
import { useItemUsesForm } from './useItemUsesForm';

/**
 * Тип экипировки, с которым открывается форма создания, если вызвавший не
 * попросил другой. Лёгкая броня — самый частый случай.
 */
const DEFAULT_CREATE_CATEGORY: DnDEquipmentCategory = 'light';

/**
 * Собирает поле контейнера из флажков формы.
 *
 * Пустое или испорченное поле вместимости (`v-model.number` отдаёт `''` после
 * очистки) значит «без ограничения», а не ноль.
 *
 * @param isContainer - отмечено ли «Это контейнер»
 * @param capacity - вместимость в фунтах из поля формы
 * @param weightless - отмечено ли «Содержимое не весит»
 * @returns поле `container` предмета либо `undefined`, если это не контейнер
 */
function buildContainer(
  isContainer: boolean,
  capacity: number | null,
  weightless: boolean,
): ItemContainer | undefined {
  if (!isContainer) {
    return undefined;
  }

  const hasCapacity =
    typeof capacity === 'number' && Number.isFinite(capacity) && capacity >= 0;

  return {
    capacityWeight: hasCapacity ? capacity : undefined,
    weightless: weightless || undefined,
  };
}

/**
 * Composable для логики формы доспеха.
 *
 * Инкапсулирует все reactive-поля формы, computed-опции из systemDataStore,
 * методы заполнения формы и сборки GameItem для сохранения.
 *
 * @param getArmor - функция получения текущего редактируемого доспеха (null = создание)
 * @param getIsOpen - функция получения флага открытости модалки
 * @param getCreateCategory - тип экипировки для формы СОЗДАНИЯ (правка берёт тип
 *   из самой записи). Через него меню «Мастерской» открывает форму сразу
 *   безделушкой, а не снаряжением, у которого тип меняют руками.
 * @param getCreateMagical - отметить запись магической при СОЗДАНИИ. Тем же
 *   меню «Мастерской» открывается пункт «Магический предмет».
 */
export function useEquipmentForm(
  getArmor: () => DnDGameItem | null,
  getIsOpen: () => boolean,
  getCreateCategory: () => DnDEquipmentCategory | undefined = () => undefined,
  getCreateMagical: () => boolean | undefined = () => undefined,
) {
  // --- Reactive-поля формы ---
  const name = ref('');
  const nameEn = ref('');
  /** Своя картинка записи; пусто — рисуется значок */
  const image = ref('');
  const description = ref('');
  const baseType = ref('');
  const equipmentCategory = ref<DnDEquipmentCategory>('light');
  const baseArmorAC = ref(10);
  const maxDexBonus = ref<number | null>(null);
  const selectedEquipmentProperties = ref<string[]>([]);
  const strengthRequirement = ref(0);
  const weight = ref(0);
  const costValue = ref(0);
  const costCurrency = ref<CurrencyType>(DEFAULT_CURRENCY);
  const sourceKey = ref<string | undefined>(FALLBACK_SOURCE_KEY);
  const source = ref<SourceDefinition | undefined>(undefined);
  const isSRD = ref(false);
  const magicAttunement = ref<'none' | 'required' | 'optional'>('none');
  const isAttuned = ref(false);
  const activeWhenCarried = ref(false);
  const magicBonus = ref(0);
  const rarity = ref<ItemRarity>('none');
  const activeEffects = ref<ActiveEffect[]>([]);
  const itemUses = useItemUsesForm();
  const consumable = ref(false);
  const isContainer = ref(false);
  // `null` — вместимость не ограничена: пустое поле, а не ноль, иначе мешок
  // без указанной вместимости не вмещал бы ничего
  const containerCapacity = ref<number | null>(null);
  const containerWeightless = ref(false);

  // Тип боеприпаса формой не правится: он нужен лишь автоподбору стрел из
  // компендиума и сохраняется как пришёл
  const ammunitionType = ref<AmmunitionType | undefined>(undefined);

  /**
   * Помеха скрытности — вычисляемое на основе selectedEquipmentProperties
   */
  const stealthDisadvantage = computed(() =>
    selectedEquipmentProperties.value.includes('stealth-disadvantage'),
  );

  /**
   * Адамантиновое — вычисляемое на основе selectedEquipmentProperties
   */
  const isAdamantine = computed(() =>
    selectedEquipmentProperties.value.includes('adamantine'),
  );

  /**
   * Магическое — вычисляемое на основе selectedEquipmentProperties
   */
  const isMagical = computed(() =>
    selectedEquipmentProperties.value.includes('magical'),
  );

  /**
   * Фокусирующее — вычисляемое на основе selectedEquipmentProperties
   */
  const isFocus = computed(() =>
    selectedEquipmentProperties.value.includes('focus'),
  );

  const systemDataStore = useSystemDataStore();

  // --- Computed-опции из systemDataStore ---

  /** Категории, скрытые из выбора */
  const HIDDEN_CATEGORIES = new Set(['vehicle-equipment']);

  /** Опции типа экипировки (с группировкой «Броня») */
  const categoryOptions = computed(() => {
    const categories = systemDataStore.armorCategories.filter(
      (cat: EquipmentCategoryDefinition) => !HIDDEN_CATEGORIES.has(cat.key),
    );

    const nonArmor = categories.filter(
      (cat: EquipmentCategoryDefinition) => !cat.isArmor,
    );

    const armor = categories.filter(
      (cat: EquipmentCategoryDefinition) => cat.isArmor,
    );

    const items: Array<{ label: string; value?: string; type?: string }> = [];

    for (const cat of nonArmor) {
      items.push({ label: cat.name, value: cat.key });
    }

    if (armor.length > 0) {
      items.push({ label: '', type: 'separator' });
      items.push({ label: 'Снаряжение', type: 'label' });

      for (const cat of armor) {
        items.push({ label: cat.name, value: cat.key });
      }
    }

    return items;
  });

  /** Опции базовых типов доспеха */
  const baseTypeOptions = computed(() =>
    systemDataStore.armorBaseTypes.map((bt) => ({
      label: bt.name,
      value: bt.key,
    })),
  );

  /** Опции свойств экипировки */
  const equipmentPropertyOptions = computed(() =>
    systemDataStore.equipmentProperties.map((prop) => ({
      label: prop.name,
      value: prop.key,
      description: prop.description,
    })),
  );

  /**
   * Является ли выбранная категория щитом
   */
  const isShield = computed(() => equipmentCategory.value === 'shield');

  /** Категории, являющиеся настоящей бронёй */
  const ARMOR_KEYS = new Set(['light', 'medium', 'heavy', 'shield']);

  /**
   * Является ли выбранная категория настоящей бронёй (с КД, владением и т.д.)
   */
  const isActualArmor = computed(() => ARMOR_KEYS.has(equipmentCategory.value));

  /**
   * Удаляет свойство из массива selectedEquipmentProperties
   * @param prop - ключ свойства
   */
  function removeEquipmentProperty(prop: string): void {
    const index = selectedEquipmentProperties.value.indexOf(prop);

    if (index !== -1) {
      selectedEquipmentProperties.value.splice(index, 1);
    }
  }

  /**
   * Переключает свойство экипировки (добавляет/убирает из массива)
   * @param prop - ключ свойства
   */
  function toggleEquipmentProperty(prop: string): void {
    const index = selectedEquipmentProperties.value.indexOf(prop);

    if (index === -1) {
      selectedEquipmentProperties.value.push(prop);
    } else {
      selectedEquipmentProperties.value.splice(index, 1);
    }
  }

  // --- Автоматическая синхронизация при смене категории ---
  watch(equipmentCategory, (newCategory) => {
    if (!ARMOR_KEYS.has(newCategory)) {
      // Не-бронный тип: сбрасываем защитные поля
      baseArmorAC.value = 0;
      maxDexBonus.value = null;
      strengthRequirement.value = 0;
      baseType.value = '';

      // Убираем stealth-disadvantage из свойств
      removeEquipmentProperty('stealth-disadvantage');
    } else if (newCategory === 'shield') {
      // Щит: базовый КД +2, нет бонуса Ловкости, без требования Силы
      baseArmorAC.value = 2;
      maxDexBonus.value = null;
      strengthRequirement.value = 0;
      removeEquipmentProperty('stealth-disadvantage');
    } else if (newCategory === 'light') {
      // Лёгкая: неограниченный бонус Ловкости
      maxDexBonus.value = null;
      strengthRequirement.value = 0;
      removeEquipmentProperty('stealth-disadvantage');
    } else if (newCategory === 'medium') {
      // Средняя: максимальный бонус Ловкости +2
      maxDexBonus.value = 2;
    } else if (newCategory === 'heavy') {
      // Тяжёлая: нет бонуса Ловкости
      maxDexBonus.value = 0;
    }
  });

  // --- Заполнение формы при открытии ---
  watch(
    getIsOpen,
    (open) => {
      if (!open) {
        return;
      }

      const armor = getArmor();

      if (armor) {
        name.value = armor.name;
        nameEn.value = armor.nameEn ?? '';
        image.value = armor.image ?? '';
        description.value = armor.description;
        baseType.value = armor.baseType ?? '';

        equipmentCategory.value = armor.equipmentCategory ?? 'light';

        baseArmorAC.value = armor.baseArmorAC ?? 10;
        maxDexBonus.value = armor.maxDexBonus ?? null;
        strengthRequirement.value = armor.strengthRequirement ?? 0;
        weight.value = armor.weight;

        const parsed = parseCost(armor.cost);

        costValue.value = parsed.value;
        costCurrency.value = parsed.currency;
        sourceKey.value = armor.sourceKey ?? FALLBACK_SOURCE_KEY;
        source.value = armor.source;
        isSRD.value = armor.isSRD ?? false;

        // Синхронизируем свойства в selectedEquipmentProperties
        const props: string[] = [];

        if (armor.stealthDisadvantage) {
          props.push('stealth-disadvantage');
        }

        if (armor.isAdamantine) {
          props.push('adamantine');
        }

        if (armor.isMagical) {
          props.push('magical');
        }

        if (armor.isFocus) {
          props.push('focus');
        }

        selectedEquipmentProperties.value = props;

        magicAttunement.value = armor.magicAttunement ?? 'none';
        isAttuned.value = armor.isAttuned ?? false;
        activeWhenCarried.value = armor.activeWhenCarried ?? false;
        magicBonus.value = armor.magicBonus ?? 0;
        rarity.value = armor.rarity ?? 'none';

        activeEffects.value = [...(armor.activeEffects || [])].filter(
          isDnDEffect,
        );

        itemUses.loadItemUses(armor.uses);
        consumable.value = armor.consumable ?? false;
        isContainer.value = armor.container !== undefined;
        containerCapacity.value = armor.container?.capacityWeight ?? null;
        containerWeightless.value = armor.container?.weightless ?? false;
        ammunitionType.value = armor.ammunitionType;
      } else {
        // Дефолты для создания
        name.value = '';
        nameEn.value = '';
        image.value = '';
        description.value = '';
        baseType.value = '';

        const createCategory = getCreateCategory() ?? DEFAULT_CREATE_CATEGORY;

        equipmentCategory.value = createCategory;

        // КД по умолчанию есть только у настоящей брони: у прочей экипировки
        // поле скрыто, и 11 ушло бы в сохранённую запись незамеченным.
        baseArmorAC.value = ARMOR_KEYS.has(createCategory) ? 11 : 0;
        maxDexBonus.value = null;
        strengthRequirement.value = 0;
        weight.value = 0;
        costValue.value = 0;
        costCurrency.value = DEFAULT_CURRENCY;
        sourceKey.value = FALLBACK_SOURCE_KEY;
        source.value = undefined;
        isSRD.value = false;

        // Свойство «магическое» — единственное, что форма проставляет сама:
        // им пункт меню «Магический предмет» и отличается от «Снаряжения».
        selectedEquipmentProperties.value = getCreateMagical()
          ? ['magical']
          : [];

        magicAttunement.value = 'none';
        isAttuned.value = false;
        activeWhenCarried.value = false;
        magicBonus.value = 0;
        rarity.value = 'none';
        activeEffects.value = [];
        itemUses.resetItemUses();
        consumable.value = false;
        isContainer.value = false;
        containerCapacity.value = null;
        containerWeightless.value = false;
        ammunitionType.value = undefined;
      }
    },
    { immediate: true },
  );

  /**
   * Собирает объект GameItem из текущих полей формы
   * @returns объект GameItem для отправки на сервер
   */
  function buildArmor(): DnDGameItem {
    const armor = getArmor();

    return {
      id: armor?.id ?? '',
      name: name.value,
      nameEn: nameEn.value.trim() || undefined,
      image: image.value.trim() || undefined,
      description: description.value,
      type: 'equipment',
      // Стопка зелий и стрел не должна сбрасываться правкой записи
      quantity: armor?.quantity ?? 1,
      weight: weight.value,
      cost:
        costValue.value > 0
          ? { value: costValue.value, currency: costCurrency.value }
          : '',
      rarity: rarity.value,
      equipped: armor?.equipped ?? false,
      baseType: baseType.value || undefined,
      equipmentCategory: equipmentCategory.value,
      baseArmorAC: baseArmorAC.value,
      maxDexBonus: maxDexBonus.value,
      stealthDisadvantage: stealthDisadvantage.value,
      strengthRequirement:
        strengthRequirement.value > 0 ? strengthRequirement.value : undefined,
      sourceKey: sourceKey.value || undefined,
      source: source.value,
      isSRD: isSRD.value || undefined,
      isReadOnly: false,
      isAdamantine: isAdamantine.value || undefined,
      isMagical: isMagical.value || undefined,
      isFocus: isFocus.value || undefined,
      magicAttunement:
        isMagical.value && magicAttunement.value !== 'none'
          ? magicAttunement.value
          : undefined,
      isAttuned: isMagical.value && isAttuned.value ? true : undefined,
      activeWhenCarried:
        isMagical.value && activeWhenCarried.value ? true : undefined,
      magicBonus:
        isMagical.value && magicBonus.value > 0 ? magicBonus.value : undefined,
      uses: itemUses.buildItemUses(),
      consumable: consumable.value || undefined,
      container: buildContainer(
        isContainer.value,
        containerCapacity.value,
        containerWeightless.value,
      ),
      ammunitionType: ammunitionType.value,
      activeEffects:
        activeEffects.value.length > 0 ? activeEffects.value : undefined,
    };
  }

  return {
    // Поля формы
    name,
    nameEn,
    image,
    description,
    baseType,
    equipmentCategory,
    baseArmorAC,
    maxDexBonus,
    stealthDisadvantage,
    strengthRequirement,
    weight,
    costValue,
    costCurrency,
    sourceKey,
    source,
    isSRD,
    isAdamantine,
    isMagical,
    isFocus,
    magicAttunement,
    isAttuned,
    activeWhenCarried,
    magicBonus,
    rarity,
    activeEffects,
    consumable,
    isContainer,
    containerCapacity,
    containerWeightless,
    ...itemUses,

    // Computed
    isShield,
    isActualArmor,
    categoryOptions,
    baseTypeOptions,
    equipmentPropertyOptions,
    selectedEquipmentProperties,

    // Методы
    toggleEquipmentProperty,
    buildArmor,
  };
}
