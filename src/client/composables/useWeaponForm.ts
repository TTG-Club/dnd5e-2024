import type { DistanceUnit, ItemRarity, SourceDefinition } from '@vtt/shared';
import type {
  AbilityType,
  ActiveEffect,
  AmmunitionType,
  CurrencyType,
  DamagePart,
  DnDCustomBonus,
  DnDGameItem,
  SaveDamageEffect,
  SpellSaveType,
  WeaponCategory,
  WeaponProficiencyMode,
  WeaponProperty,
  WeaponRangeType,
} from '@vtt/shared/system/dnd.js';

import { computed, ref, watch } from 'vue';

import {
  AMMUNITION_PROPERTY,
  damagePartIsHealing,
  DEFAULT_CURRENCY,
  FALLBACK_SOURCE_KEY,
  getDefaultWeaponAbility,
  isDnDEffect,
  parseCost,
  parseCustomBonuses,
  resolveRecordReach,
  RULES_DISTANCE_UNIT,
  SAVE_EFFECT_OPTIONS,
  SAVE_TYPE_OPTIONS,
  toStoredCustomBonus,
  VERSATILE_WEAPON_PROPERTY,
  WEAPON_MASTERIES,
} from '@vtt/shared/system/dnd.js';

import { useSystemDataStore } from '../stores/systemDataStore';
import { useItemUsesForm } from './useItemUsesForm';
import { useRecordDistanceGroup } from './worldDistance';

/**
 * Значение опции «не выбрано» в селектах базового типа/категории/приёма.
 * Не пустая строка: Nuxt UI `USelect` резервирует `''` под очистку выбора и
 * запрещает её как значение пункта.
 */
const NO_SELECTION = 'none';

/**
 * Значение селектора характеристики урона «как у атаки» — оно же значение по
 * умолчанию. В записи оружия ему соответствует пустое поле `damageAbility`:
 * так урон следует за характеристикой атаки, даже если её потом поменяют.
 */
export const DAMAGE_ABILITY_INHERIT = 'inherit';

/** Значение селектора характеристики урона «без характеристики» */
export const DAMAGE_ABILITY_NONE = 'none';

/** Выбор характеристики урона в форме */
export type DamageAbilityOption =
  AbilityType | typeof DAMAGE_ABILITY_INHERIT | typeof DAMAGE_ABILITY_NONE;

/**
 * Composable для логики формы оружия.
 *
 * Инкапсулирует все reactive-поля формы, computed-опции из systemDataStore,
 * методы заполнения формы и сборки GameItem для сохранения.
 *
 * @param getWeapon - функция получения текущего редактируемого оружия (null = создание)
 * @param getIsOpen - функция получения флага открытости модалки
 */
export function useWeaponForm(
  getWeapon: () => DnDGameItem | null,
  getIsOpen: () => boolean,
) {
  // --- Reactive-поля формы ---
  const name = ref('');
  const nameEn = ref('');
  /** Своя картинка записи; пусто — рисуется значок */
  const image = ref('');
  const description = ref('');
  const baseType = ref<string>(NO_SELECTION);
  const weaponCategory = ref<WeaponCategory | typeof NO_SELECTION>('simple');
  const rangeType = ref<WeaponRangeType>('melee');

  const damageParts = ref<DamagePart[]>([
    { formula: '1к6', type: 'slashing', target: 'selected' },
  ]);

  const saveType = ref<SpellSaveType>('none');
  const saveEffect = ref<SaveDamageEffect>('none');
  const selectedProperties = ref<WeaponProperty[]>([]);
  const weight = ref(0);
  const costValue = ref(0);
  const costCurrency = ref<CurrencyType>(DEFAULT_CURRENCY);
  const reach = ref(5);
  const rangeNormal = ref(0);
  const rangeLong = ref(0);
  const attackAbility = ref<AbilityType>('strength');
  const proficiencyMode = ref<WeaponProficiencyMode>('auto');
  const attackBonus = ref(0);
  const damageAbility = ref<DamageAbilityOption>(DAMAGE_ABILITY_INHERIT);
  const damageBonus = ref(0);
  const attackCustomBonuses = ref<DnDCustomBonus[]>([]);
  const damageCustomBonuses = ref<DnDCustomBonus[]>([]);
  const special = ref('');
  const ammunitionType = ref<AmmunitionType | ''>('');
  const consumable = ref(false);
  const mastery = ref<string>(NO_SELECTION);
  const distanceUnit = ref<DistanceUnit>(RULES_DISTANCE_UNIT);

  /** Досягаемость и дистанции оружия: одна единица записи на всех */
  const weaponDistances = useRecordDistanceGroup(distanceUnit, [
    reach,
    rangeNormal,
    rangeLong,
  ]);

  /** Досягаемость в единице мира */
  const reachInWorld = weaponDistances.field(reach);

  /** Нормальная дистанция в единице мира */
  const rangeNormalInWorld = weaponDistances.field(rangeNormal);

  /** Максимальная дистанция в единице мира */
  const rangeLongInWorld = weaponDistances.field(rangeLong);

  /** Единица расстояний оружия из пары мира: смена не меняет показанные числа */
  const distanceUnitInWorld = weaponDistances.unitField;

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

  /** Универсальное: у первой части урона есть формула двуручного хвата */
  const hasVersatile = computed(() =>
    selectedProperties.value.includes(VERSATILE_WEAPON_PROPERTY),
  );

  /**
   * Адамантиновое — вычисляемое на основе selectedProperties
   */
  const isAdamantine = computed(() =>
    selectedProperties.value.includes('adamantine'),
  );

  /**
   * Магическое — вычисляемое на основе selectedProperties
   */
  const isMagical = computed(() =>
    selectedProperties.value.includes('magical'),
  );

  /**
   * Фокусирующее: магический посох или жезл-оружие годится заклинательной
   * фокусировкой. У снаряжения это свойство есть в справочнике, а среди свойств
   * оружия его нет — поэтому здесь оно отдельной галочкой.
   */
  const isFocus = ref(false);

  const systemDataStore = useSystemDataStore();

  // --- Computed-опции из systemDataStore ---

  /** Опции категории оружия (с пунктом «Не выбрано») */
  const categoryOptions = computed(() => [
    { label: 'Не выбрано', value: NO_SELECTION },
    ...systemDataStore.weaponCategories.map((cat) => ({
      label: cat.name,
      value: cat.key,
    })),
  ]);

  /** Опции типа урона */
  const damageTypeOptions = computed(() =>
    systemDataStore.damageTypes.map((dt) => ({
      label: dt.name,
      value: dt.key,
    })),
  );

  /** Опции свойств оружия */
  const propertyOptions = computed(() =>
    systemDataStore.weaponProperties.map((prop) => ({
      label: prop.name,
      value: prop.key,
      description: prop.description,
    })),
  );

  /** Опции базовых типов оружия (с пунктом «Не выбрано») */
  const baseTypeOptions = computed(() => [
    { label: 'Не выбрано', value: NO_SELECTION },
    ...systemDataStore.weaponBaseTypes.map((bt) => ({
      label: bt.name,
      value: bt.key,
    })),
  ]);

  /** Опции типов боеприпасов */
  const ammunitionTypeOptions = computed(() =>
    systemDataStore.ammunitionTypes.map((at) => ({
      label: at.name,
      value: at.key,
    })),
  );

  /** Стреляет ли оружие боеприпасами */
  const firesAmmunition = computed(() =>
    selectedProperties.value.includes(AMMUNITION_PROPERTY),
  );

  /** Опции режима владения */
  const proficiencyModeOptions = [
    { label: 'Автоматически', value: 'auto' as const },
    { label: 'Учитывать', value: 'always' as const },
    { label: 'Не учитывать', value: 'never' as const },
  ];

  /** Опции оружейных приёмов (с пунктом «Без приёма») */
  const masteryOptions = computed(() => [
    { label: 'Без приёма', value: NO_SELECTION, description: '' },
    ...WEAPON_MASTERIES.map((masteryEntry) => ({
      label: `${masteryEntry.name.ru} (${masteryEntry.name.en})`,
      value: masteryEntry.key,
      description: masteryEntry.description.ru,
    })),
  ]);

  // --- Заполнение формы при открытии ---
  watch(
    getIsOpen,
    (open) => {
      if (!open) {
        return;
      }

      const weapon = getWeapon();

      if (weapon) {
        name.value = weapon.name;
        nameEn.value = weapon.nameEn ?? '';
        image.value = weapon.image ?? '';
        description.value = weapon.description;
        baseType.value = weapon.baseType ?? NO_SELECTION;
        weaponCategory.value = weapon.weaponCategory ?? NO_SELECTION;
        rangeType.value = weapon.rangeType ?? 'melee';

        damageParts.value =
          weapon.damageParts && weapon.damageParts.length > 0
            ? weapon.damageParts.map((part) => ({ ...part }))
            : [{ formula: '1к6', type: 'slashing', target: 'selected' }];

        saveType.value = weapon.saveType ?? 'none';
        saveEffect.value = weapon.saveEffect ?? 'none';
        selectedProperties.value = [...(weapon.weaponProperties ?? [])];
        weight.value = weapon.weight;

        const parsed = parseCost(weapon.cost);

        costValue.value = parsed.value;
        costCurrency.value = parsed.currency;

        weaponDistances.load(weapon.distanceUnit, [
          [reach, resolveRecordReach(weapon)],
          [rangeNormal, weapon.range?.normal ?? 0],
          [rangeLong, weapon.range?.long ?? 0],
        ]);

        attackAbility.value =
          weapon.attackAbility ?? getDefaultWeaponAbility(weapon.rangeType);

        proficiencyMode.value = weapon.proficiencyMode ?? 'auto';
        attackBonus.value = weapon.attackBonus ?? 0;
        damageAbility.value = weapon.damageAbility ?? DAMAGE_ABILITY_INHERIT;
        damageBonus.value = weapon.damageBonus ?? 0;

        // Копии, а не сами бонусы предмета: форма живёт до сохранения, и её
        // правки не должны менять запись раньше времени
        attackCustomBonuses.value = parseCustomBonuses(
          weapon.attackCustomBonuses,
        ).map((bonus) => ({ ...bonus }));

        damageCustomBonuses.value = parseCustomBonuses(
          weapon.damageCustomBonuses,
        ).map((bonus) => ({ ...bonus }));

        special.value = weapon.special ?? '';
        ammunitionType.value = weapon.ammunitionType ?? '';
        consumable.value = weapon.consumable ?? false;
        mastery.value = weapon.mastery ?? NO_SELECTION;
        sourceKey.value = weapon.sourceKey ?? FALLBACK_SOURCE_KEY;
        source.value = weapon.source;
        isSRD.value = weapon.isSRD ?? false;
        rarity.value = weapon.rarity ?? 'none';

        // Синхронизируем adamantine/magical в selectedProperties
        if (
          weapon.isAdamantine
          && !selectedProperties.value.includes('adamantine')
        ) {
          selectedProperties.value.push('adamantine');
        }

        if (weapon.isMagical && !selectedProperties.value.includes('magical')) {
          selectedProperties.value.push('magical');
        }

        magicAttunement.value = weapon.magicAttunement ?? 'none';
        isAttuned.value = weapon.isAttuned ?? false;
        activeWhenCarried.value = weapon.activeWhenCarried ?? false;
        magicBonus.value = weapon.magicBonus ?? 0;
        isFocus.value = weapon.isFocus ?? false;

        activeEffects.value = [...(weapon.activeEffects ?? [])].filter(
          isDnDEffect,
        );

        itemUses.loadItemUses(weapon.uses);
      } else {
        // Дефолты для создания
        name.value = '';
        nameEn.value = '';
        image.value = '';
        description.value = '';
        baseType.value = NO_SELECTION;
        weaponCategory.value = 'simple';
        rangeType.value = 'melee';

        damageParts.value = [
          { formula: '1к6', type: 'slashing', target: 'selected' },
        ];

        saveType.value = 'none';
        saveEffect.value = 'none';
        selectedProperties.value = [];
        weight.value = 0;
        costValue.value = 0;
        costCurrency.value = DEFAULT_CURRENCY;
        reach.value = 5;
        rangeNormal.value = 0;
        rangeLong.value = 0;
        attackAbility.value = getDefaultWeaponAbility(rangeType.value);
        proficiencyMode.value = 'auto';
        attackBonus.value = 0;
        damageAbility.value = DAMAGE_ABILITY_INHERIT;
        damageBonus.value = 0;
        attackCustomBonuses.value = [];
        damageCustomBonuses.value = [];
        special.value = '';
        ammunitionType.value = '';
        consumable.value = false;
        mastery.value = NO_SELECTION;
        distanceUnit.value = RULES_DISTANCE_UNIT;
        sourceKey.value = FALLBACK_SOURCE_KEY;
        source.value = undefined;
        isSRD.value = false;
        magicAttunement.value = 'none';
        isAttuned.value = false;
        activeWhenCarried.value = false;
        magicBonus.value = 0;
        isFocus.value = false;
        rarity.value = 'none';
        activeEffects.value = [];
        itemUses.resetItemUses();
      }
    },
    { immediate: true },
  );

  // --- Синхронизация range <-> rangeType ---
  watch(rangeType, (newType) => {
    const hasRange = selectedProperties.value.includes('range');

    if (newType === 'ranged' && !hasRange) {
      selectedProperties.value.push('range');
    } else if (newType === 'melee' && hasRange) {
      const index = selectedProperties.value.indexOf('range');

      if (index !== -1) {
        selectedProperties.value.splice(index, 1);
      }
    }

    // Характеристика по умолчанию: дальнобойное — Ловкость, рукопашное — Сила.
    // Вне ветки со свойством «Дальнобойное», иначе у оружия, у которого свойство
    // уже стоит, характеристика осталась бы от прежнего типа.
    attackAbility.value = getDefaultWeaponAbility(newType);
  });

  /**
   * Переключает свойство оружия
   * @param prop - свойство для переключения
   */
  function toggleProperty(prop: WeaponProperty): void {
    const index = selectedProperties.value.indexOf(prop);

    // Свойство «Боеприпасы» меняет смысл типа боеприпаса: «чем стреляет»
    // против «что это за боеприпас» — старое значение не переносится
    if (prop === AMMUNITION_PROPERTY) {
      ammunitionType.value = '';
    }

    if (index === -1) {
      selectedProperties.value.push(prop);

      // При включении range → автоматически переключаем тип боя на дальнобойное
      if (prop === 'range') {
        rangeType.value = 'ranged';
      }

      // При включении reach → увеличиваем досягаемость до 10
      if (prop === 'reach') {
        reach.value = 10;
      }

      // При включении versatile → подставляем альтернативную формулу первой
      // части урона по умолчанию (двуручный хват), если ещё не задана
      if (
        prop === VERSATILE_WEAPON_PROPERTY
        && damageParts.value[0]
        && !damageParts.value[0].versatileFormula
      ) {
        damageParts.value[0] = {
          ...damageParts.value[0],
          versatileFormula: damageParts.value[0].formula,
        };
      }
    } else {
      selectedProperties.value.splice(index, 1);

      // При выключении range → автоматически переключаем тип боя на ближний
      if (prop === 'range') {
        rangeType.value = 'melee';
      }

      // При выключении reach → возвращаем досягаемость на 5
      if (prop === 'reach') {
        reach.value = 5;
      }
    }
  }

  /**
   * Собирает части урона оружия из формы: пустые части отбрасываются, тип у
   * лечащих частей не пишется, versatile-формула хранится только на первой
   * части и только при выбранном свойстве versatile.
   *
   * @returns очищенные части урона (или `undefined`, если урон не задан)
   */
  function buildDamageParts(): DamagePart[] | undefined {
    const parts = damageParts.value
      .filter((part) => part.formula.trim().length > 0)
      .map((part, index) => {
        const cleaned: DamagePart = {
          formula: part.formula.trim(),
          type: damagePartIsHealing(part) ? undefined : part.type,
          target: part.target ?? 'selected',
          requiresDamage: part.requiresDamage || undefined,
        };

        const versatile = part.versatileFormula?.trim();

        if (hasVersatile.value && index === 0 && versatile) {
          cleaned.versatileFormula = versatile;
        }

        return cleaned;
      });

    return parts.length > 0 ? parts : undefined;
  }

  /**
   * Собирает объект GameItem из текущих полей формы
   * @returns объект GameItem для отправки на сервер
   */
  function buildWeapon(): DnDGameItem {
    const weapon = getWeapon();

    return {
      id: weapon?.id ?? '',
      name: name.value,
      nameEn: nameEn.value.trim() || undefined,
      image: image.value.trim() || undefined,
      description: description.value,
      type: 'weapon',
      // Стопка стрел и метательного оружия не сбрасывается правкой записи
      quantity: weapon?.quantity ?? 1,
      weight: weight.value,
      cost:
        costValue.value > 0
          ? { value: costValue.value, currency: costCurrency.value }
          : '',
      rarity: rarity.value,
      equipped: weapon?.equipped ?? false,
      weaponCategory:
        weaponCategory.value !== NO_SELECTION
          ? weaponCategory.value
          : undefined,
      rangeType: rangeType.value,
      baseType: baseType.value !== NO_SELECTION ? baseType.value : undefined,
      reach: reach.value !== 5 ? reach.value : undefined,
      mastery: mastery.value !== NO_SELECTION ? mastery.value : undefined,
      damageParts: buildDamageParts(),
      weaponProperties: selectedProperties.value,
      range:
        rangeNormal.value > 0
          ? { normal: rangeNormal.value, long: rangeLong.value || undefined }
          : undefined,
      saveType: saveType.value !== 'none' ? saveType.value : undefined,
      saveEffect:
        saveType.value !== 'none' && saveEffect.value !== 'none'
          ? saveEffect.value
          : undefined,
      attackAbility: attackAbility.value,
      proficiencyMode: proficiencyMode.value,
      attackBonus: attackBonus.value || undefined,
      // «Как у атаки» — это отсутствие поля, а не значение: урон обязан
      // следовать за характеристикой атаки при её смене
      damageAbility:
        damageAbility.value === DAMAGE_ABILITY_INHERIT
          ? undefined
          : damageAbility.value,
      damageBonus: damageBonus.value || undefined,
      attackCustomBonuses: attackCustomBonuses.value.length
        ? attackCustomBonuses.value.map(toStoredCustomBonus)
        : undefined,
      damageCustomBonuses: damageCustomBonuses.value.length
        ? damageCustomBonuses.value.map(toStoredCustomBonus)
        : undefined,
      special: special.value.trim() || undefined,
      ammunitionType: ammunitionType.value || undefined,
      consumable: consumable.value || undefined,
      sourceKey: sourceKey.value || undefined,
      source: source.value,
      isSRD: isSRD.value || undefined,
      isReadOnly: false,
      distanceUnit:
        distanceUnit.value !== RULES_DISTANCE_UNIT
          ? distanceUnit.value
          : undefined,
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
      activeEffects: activeEffects.value,
    };
  }

  return {
    // Поля формы
    name,
    nameEn,
    image,
    description,
    baseType,
    weaponCategory,
    rangeType,
    damageParts,
    saveType,
    saveEffect,
    selectedProperties,
    hasVersatile,
    weight,
    costValue,
    costCurrency,
    reach,
    rangeNormal,
    rangeLong,
    reachInWorld,
    rangeNormalInWorld,
    rangeLongInWorld,
    attackAbility,
    proficiencyMode,
    attackBonus,
    damageAbility,
    damageBonus,
    attackCustomBonuses,
    damageCustomBonuses,
    special,
    ammunitionType,
    consumable,
    firesAmmunition,
    mastery,
    distanceUnit,
    distanceUnitInWorld,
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
    ...itemUses,

    // Computed опции
    categoryOptions,
    damageTypeOptions,
    propertyOptions,
    baseTypeOptions,
    ammunitionTypeOptions,
    proficiencyModeOptions,
    masteryOptions,
    saveTypeOptions: SAVE_TYPE_OPTIONS,
    saveEffectOptions: SAVE_EFFECT_OPTIONS,

    // Методы
    toggleProperty,
    buildWeapon,
  };
}
