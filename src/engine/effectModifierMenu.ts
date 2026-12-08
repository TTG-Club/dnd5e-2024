/**
 * Меню «Добавить модификатор» формы активного эффекта.
 *
 * Форма эффекта заполняется ключами (`armorClass`, `movement.fly`), и вписывать
 * их руками автор не обязан: меню предлагает те же понятные строки, что и
 * вкладка «Автоматизация» черты, а ключ, режим и значение подставляет само.
 *
 * Свой список ключей здесь НЕ заводится: разделы и режимы выводятся из того же
 * {@link EFFECT_TARGET_SUGGESTIONS}, которым живут библиотека ключей формы,
 * проверка `isEffectTargetKey` и авто-описание эффекта. Второй список рано или
 * поздно разошёлся бы с первым, и меню предлагало бы ключи, которых движок не
 * знает.
 *
 * @module system/dnd/effectModifierMenu
 */

import type {
  EffectChangeKey,
  EffectChangeMode,
  EffectLibrarySuggestion,
  EffectTargetKey,
} from './activeEffectTypes.js';

import {
  ABILITY_CHECK_KEY,
  ATTACK_ABILITY_CONDITION_PREFIX,
  CARRIER_ARMOR_CONDITION_PREFIX,
  CARRIER_TOOL_CONDITION_PREFIX,
  CARRIER_TYPE_CONDITION_PREFIX,
  COMBAT_ROUND_CONDITION_PREFIX,
  CONDITION_AND_SEPARATOR,
  DAMAGE_DICE_MIN_DIE_KEY,
  DAMAGE_DICE_REROLL_KEY,
  EFFECT_CONDITION_SECTIONS,
  EFFECT_CONDITION_SUGGESTIONS,
  EFFECT_TARGET_SUGGESTIONS,
  EMPOWERED_STRIKES_DAMAGE_TYPES,
  FLURRY_OF_BLOWS_STRIKES_FORMULA,
  isEffectTargetKey,
  JUMP_COST_KEY,
  MARTIAL_ARTS_DICE_FORMULA,
  MARTIAL_ARTS_WEAPON_CONDITION,
  MONK_MARTIAL_LIGHT_WEAPON_CONDITION,
  MONK_SIMPLE_WEAPON_CONDITION,
  NO_ARMOR_NO_SHIELD_CONDITION,
  POISONERS_KIT_TOOL,
  RAGE_DAMAGE_BONUS_FORMULA,
  SHILLELAGH_DAMAGE_TYPE,
  SHILLELAGH_WEAPON_CONDITION,
  SNEAK_ATTACK_APPLIED_CONDITION,
  SNEAK_ATTACK_CONDITION,
  SNEAK_ATTACK_CREATURE_CONDITION,
  SNEAK_ATTACK_CUNNING_STRIKE_COUNT_KEY,
  SNEAK_ATTACK_CUNNING_STRIKE_KEY,
  SNEAK_ATTACK_DAMAGE_KEY,
  SNEAK_ATTACK_DICE_FORMULA,
  SNEAK_ATTACK_DICE_KEY,
  SNEAK_ATTACK_MIN_DIE_KEY,
  SNEAK_ATTACK_RIDER_KEY,
  SNEAK_ATTACK_SAVE_DOUBLE_KEY,
  SPELL_DAMAGE_TYPE_KEY,
  STRENGTH_OR_DEXTERITY_VALUE,
  TARGET_TYPE_CONDITION_PREFIX,
  TAVERN_BRAWLER_DICE,
  THROWN_WEAPON_CONDITION,
  UNARMED_ATTACK_CONDITION,
  UNARMED_FIGHTING_DICE,
  UNARMED_FIGHTING_FREE_HANDS_CONDITION,
  UNARMED_FREE_STRIKES_KEY,
  UNARMED_STRIKE_WEAPON_CONDITION,
  WEAPON_ATTACK_ABILITY_KEY,
  WEAPON_DAMAGE_DICE_KEY,
  WEAPON_DAMAGE_TYPE_KEY,
  WEAPON_SPELL_ABILITY_VALUE,
} from './activeEffectTypes.js';

/** Подписи двух строк оружия монаха в меню: простое и воинское лёгкое */
const MONK_WEAPON_PRESET_LABELS = ['простое', 'воинское лёгкое'] as const;

/** Раздел меню модификаторов. */
export type EffectModifierGroup =
  | 'core'
  | 'senses'
  | 'movement'
  | 'terrain'
  | 'abilities'
  | 'saves'
  | 'skills'
  | 'attack'
  | 'damage'
  | 'weapon'
  | 'rollCondition'
  | 'carrierType'
  | 'carrierArmor'
  | 'targetType';

/** Приставка ключей замены свойств оружия */
const WEAPON_KEY_PREFIX = 'weapon.';

/** Подписи разделов меню. */
const EFFECT_MODIFIER_GROUP_LABELS: Record<EffectModifierGroup, string> = {
  core: 'Основное',
  senses: 'Чувства',
  movement: 'Скорости',
  terrain: 'Местность (только для зоны сцены)',
  abilities: 'Характеристики',
  saves: 'Спасброски',
  skills: 'Проверки и навыки',
  attack: 'Атака',
  damage: 'Урон',
  weapon: 'Оружие: замены',
  rollCondition: 'Условие: бросок, атака, цель',
  carrierType: 'Условие: тип носителя',
  carrierArmor: 'Условие: доспех носителя',
  targetType: 'Условие: тип цели',
};

/** Порядок разделов в меню — от самого частого к редкому. */
const GROUP_ORDER: readonly EffectModifierGroup[] = [
  'core',
  'senses',
  'movement',
  'terrain',
  'abilities',
  'saves',
  'skills',
  'attack',
  'damage',
  'weapon',
  'rollCondition',
  'carrierType',
  'carrierArmor',
  'targetType',
];

/** Готовая строка модификатора: что подставится в новую строку формы. */
export interface EffectModifierPreset {
  /**
   * Ключ изменения. Пусто — пункт задаёт только условие: что менять, автор
   * назовёт сам (см. разделы «Условие: …»).
   */
  key: EffectChangeKey;
  /** Подпись пункта меню */
  label: string;
  /** Режим применения */
  mode: EffectChangeMode;
  /**
   * Значение строки. Не задано — форма подставит своё значение по умолчанию:
   * у большинства ключей осмысленного числа нет, его называет автор.
   */
  value?: string;
  /**
   * Условие строки. Задано — остальные поля пункт намеренно оставляет пустыми:
   * условие выбрано, а что оно ограничивает, автор заполняет сам.
   */
  condition?: string;
}

/**
 * Подменю одного «что меняется» с готовыми «как»: у навыка — число, кость к
 * броску или бонус мастерства. Преимущество и помеха сюда не входят: это
 * особые правила, и у них своё меню — второй вход к тому же вёл бы к путанице.
 */
export interface EffectModifierSubmenu {
  /** Ключ того, что меняется */
  key: EffectTargetKey;
  /** Подпись подменю — что меняется */
  label: string;
  /** Готовые варианты */
  options: EffectModifierPreset[];
}

/** Пункт раздела меню: готовая строка либо подменю вариантов. */
export type EffectModifierMenuItem =
  EffectModifierPreset | EffectModifierSubmenu;

/** Раздел меню со своими пунктами. */
export interface EffectModifierMenuGroup {
  group: EffectModifierGroup;
  label: string;
  items: EffectModifierMenuItem[];
}

/**
 * Пункт меню — подменю вариантов, а не готовая строка.
 *
 * @param item - пункт раздела меню
 * @returns `true` для подменю
 */
export function isEffectModifierSubmenu(
  item: EffectModifierMenuItem,
): item is EffectModifierSubmenu {
  return 'options' in item;
}

/**
 * Раздел, к которому относится ключ. Определяется приставкой — так новый ключ
 * попадает в меню сам, без правки этого файла.
 *
 * @param key - ключ изменения эффекта
 */
function groupOfKey(key: string): EffectModifierGroup {
  if (key.startsWith('ability.')) {
    return 'abilities';
  }

  if (key.startsWith('save.')) {
    return 'saves';
  }

  // Все проверки характеристик — рядом с навыками: навык тоже проверка
  if (key.startsWith('skill.') || key === ABILITY_CHECK_KEY) {
    return 'skills';
  }

  if (key.startsWith('attack.')) {
    return 'attack';
  }

  if (key.startsWith('damage.')) {
    return 'damage';
  }

  if (key.startsWith(WEAPON_KEY_PREFIX)) {
    return 'weapon';
  }

  // Прыжок ищут рядом со скоростями: он тоже тратит ход
  if (key.startsWith('movement.') || key.startsWith('jump.')) {
    return 'movement';
  }

  // Своим разделом, а не среди скоростей: это правило ЗОНЫ, а не носителя.
  // На листе такая строка не считается вовсе, и путать её со Скоростью нельзя.
  if (key.startsWith('terrain.')) {
    return 'terrain';
  }

  if (key.startsWith('sense.')) {
    return 'senses';
  }

  return 'core';
}

/**
 * Режим по умолчанию для ключа.
 *
 * Чувства и новые виды движения не складываются: два источника слепого зрения
 * дают не сумму, а большую дальность — это режим «Повысить до». Прибавка к
 * скорости ходьбы остаётся прибавкой, как и всё остальное.
 *
 * @param key - ключ изменения эффекта
 */
function defaultModeOfKey(key: string): EffectChangeMode {
  if (key.startsWith('sense.')) {
    return 'upgrade';
  }

  // Цена клетки — не прибавка к чему-то, а само значение: «здесь клетка стоит
  // вдвое». Прибавка тут читалась бы как «+2 к обычной цене», то есть ×3.
  if (key.startsWith('terrain.')) {
    return 'override';
  }

  if (key.startsWith('movement.') && key !== 'movement.walk') {
    return 'upgrade';
  }

  // Цена прыжка — само значение («прыжок стоит 10 фт хода»), с нуля его не
  // прибавить: своей цены по правилам нет
  if (key === JUMP_COST_KEY) {
    return 'override';
  }

  // Кость, характеристику и тип урона оружия не прибавить — только заменить;
  // тип урона заклинаний — тоже слово из списка, а не число
  if (key.startsWith(WEAPON_KEY_PREFIX) || key === SPELL_DAMAGE_TYPE_KEY) {
    return 'override';
  }

  return 'add';
}

/**
 * Значение по умолчанию для раздела: только там, где единица выглядела бы
 * ошибкой — чувство «1 фут», скорость полёта «1 фут» или цена клетки «×1»
 * (то есть «зона ничего не меняет»).
 *
 * @param group - раздел меню
 */
function defaultValueOfGroup(group: EffectModifierGroup): string | undefined {
  if (group === 'terrain') {
    return '2';
  }

  if (group === 'senses') {
    return '60';
  }

  if (group === 'movement') {
    return '10';
  }

  return undefined;
}

/** Тип урона по умолчанию у строки «тип урона заклинаний на выбор» */
const SPELL_DAMAGE_TYPE_DEFAULT = 'psychic';

/**
 * Значение по умолчанию у ключей, чьё значение — кость или слово из списка
 * (замены оружия, тип урона заклинаний): единица, которую форма подставляет
 * прочим ключам, здесь не значит ничего.
 */
const OPTION_KEY_DEFAULT_VALUES: Readonly<Record<string, string>> = {
  [WEAPON_DAMAGE_DICE_KEY]: '1к8',
  [WEAPON_ATTACK_ABILITY_KEY]: WEAPON_SPELL_ABILITY_VALUE,
  [WEAPON_DAMAGE_TYPE_KEY]: SHILLELAGH_DAMAGE_TYPE,
  [SPELL_DAMAGE_TYPE_KEY]: SPELL_DAMAGE_TYPE_DEFAULT,
};

/**
 * Комбинации, где важен не только ключ, но и значение: одним ключом их не
 * выразить, а руками автор писал бы формулу.
 *
 * Своего раздела у них нет — каждая встаёт в конец того же раздела, что и её
 * ключ: «полёт равен скорости ходьбы» ищут среди скоростей, а не в отдельном
 * списке «готовых».
 */
const READY_PRESETS: readonly EffectModifierPreset[] = [
  {
    key: 'initiative',
    label: 'Инициатива: + бонус мастерства',
    mode: 'add',
    value: '@prof',
  },
  {
    key: 'hitPoints.max',
    label: 'Максимум хитов: за каждый уровень',
    mode: 'add',
    value: '@level',
  },
  {
    key: 'movement.fly',
    label: 'Полёт: равен скорости ходьбы',
    mode: 'upgrade',
    value: '@speed.walk',
  },
  {
    key: 'movement.climb',
    label: 'Лазание: равно скорости ходьбы',
    mode: 'upgrade',
    value: '@speed.walk',
  },
  {
    key: 'movement.swim',
    label: 'Плавание: равно скорости ходьбы',
    mode: 'upgrade',
    value: '@speed.walk',
  },
  {
    key: 'movement.fly',
    label: 'Полёт: равен скорости плавания',
    mode: 'upgrade',
    value: '@speed.swim',
  },
  {
    key: 'hitPoints.max',
    label: 'Максимум хитов: за каждый уровень класса',
    mode: 'add',
    value: '@classLevel',
  },
  {
    key: 'armorClass',
    label: 'КД: +1 в доспехе (Оборона)',
    mode: 'add',
    value: '1',
    condition: `${CARRIER_ARMOR_CONDITION_PREFIX}"any"`,
  },
  // Только брошенное метательное оружие: лук и арбалет свойства «Метательное»
  // не имеют, и голый `damage.ranged` дал бы прибавку и им
  {
    key: 'damage.ranged',
    label: 'Урон: +2 метательным оружием (Сражение метательным оружием)',
    mode: 'add',
    value: '2',
    condition: THROWN_WEAPON_CONDITION,
  },
  // Ярость 2024: +2, с 9-го уровня варвара +3, с 16-го +4 — только удары Силой
  {
    key: 'damage.melee',
    label: 'Урон Ярости: +2 → +4 по уровню класса, удары Силой',
    mode: 'add',
    value: RAGE_DAMAGE_BONUS_FORMULA,
    condition: `${ATTACK_ABILITY_CONDITION_PREFIX}"strength"`,
  },
  {
    key: 'damage.ranged',
    label: 'Урон Ярости: то же для метательного оружия Силой',
    mode: 'add',
    value: RAGE_DAMAGE_BONUS_FORMULA,
    condition: `${ATTACK_ABILITY_CONDITION_PREFIX}"strength"`,
  },
  {
    key: 'damage.weapon',
    label: 'Урон предмета: +1к6 огнём',
    mode: 'add',
    value: '1к6@dmg.fire',
  },
  {
    key: 'damage.all',
    label: 'Урон: +2к6 только по нежити',
    mode: 'add',
    value: '2к6@target.type.undead',
  },
  // Скрытая атака 2024: 1к6 на 1-м уровне плута и ещё 1к6 каждые два уровня
  {
    key: SNEAK_ATTACK_DAMAGE_KEY,
    label: 'Скрытая атака: 1к6 → 10к6 по уровню плута',
    mode: 'add',
    value: SNEAK_ATTACK_DICE_FORMULA,
    condition: SNEAK_ATTACK_CONDITION,
  },
  {
    key: SNEAK_ATTACK_DAMAGE_KEY,
    label: 'Скрытая атака существа: кости, без условия про оружие',
    mode: 'add',
    value: '2к6',
    condition: SNEAK_ATTACK_CREATURE_CONDITION,
  },
  {
    key: SNEAK_ATTACK_DICE_KEY,
    label: 'Скрытая атака: +1к6 к её костям',
    mode: 'add',
    value: '1',
  },
  {
    key: 'damage.weapon',
    label: 'Урон предмета: +1к6, если идёт Скрытая атака',
    mode: 'add',
    value: '1к6',
    condition: SNEAK_ATTACK_APPLIED_CONDITION,
  },
  // Хитрый удар: строка на кнопке приёма — цена в костях Скрытой атаки
  {
    key: SNEAK_ATTACK_CUNNING_STRIKE_KEY,
    label: 'Хитрый удар: приём ценой 1к6',
    mode: 'add',
    value: '1',
  },
  {
    key: SNEAK_ATTACK_CUNNING_STRIKE_KEY,
    label: 'Хитрый удар: «Отравить» — с набором отравителя',
    mode: 'add',
    value: '1',
    condition: `${CARRIER_TOOL_CONDITION_PREFIX}"${POISONERS_KIT_TOOL}"`,
  },
  {
    key: SNEAK_ATTACK_CUNNING_STRIKE_COUNT_KEY,
    label: 'Улучшенный хитрый удар: +1 приём за удар',
    mode: 'add',
    value: '1',
  },
  {
    key: SNEAK_ATTACK_RIDER_KEY,
    label: 'Скрытая атака: эффект по выбору при её уроне',
    mode: 'add',
    value: '0',
  },
  {
    key: SNEAK_ATTACK_MIN_DIE_KEY,
    label: 'Скрытая атака: 1 и 2 на костях считаются за 3',
    mode: 'add',
    value: '3',
  },
  {
    key: SNEAK_ATTACK_SAVE_DOUBLE_KEY,
    label:
      'Смертельный удар: спасбросок Телосложения в первом раунде, провал — урон ×2',
    mode: 'add',
    value: 'constitution',
    condition: `${COMBAT_ROUND_CONDITION_PREFIX}1`,
  },
  // «Дубинка»: кость растёт по уровню заклинателя — к8, к10, к12, 2к6
  {
    key: WEAPON_DAMAGE_DICE_KEY,
    label: 'Дубинка: кость к8 → 2к6 по уровню',
    mode: 'override',
    value:
      '(1 + steps(@level, 17))к(8 + 2 * steps(@level, 5, 11) - 6 * steps(@level, 17))',
    condition: SHILLELAGH_WEAPON_CONDITION,
  },
  {
    key: WEAPON_ATTACK_ABILITY_KEY,
    label: 'Дубинка: заклинательная характеристика',
    mode: 'override',
    value: WEAPON_SPELL_ABILITY_VALUE,
    condition: SHILLELAGH_WEAPON_CONDITION,
  },
  {
    key: WEAPON_DAMAGE_TYPE_KEY,
    label: 'Дубинка: силовой урон',
    mode: 'override',
    value: SHILLELAGH_DAMAGE_TYPE,
    condition: SHILLELAGH_WEAPON_CONDITION,
  },
  // Безоружный удар: кость «Повысить до» — из нескольких источников
  // («Боевые искусства» и «Драчун в таверне») берётся большая
  {
    key: WEAPON_DAMAGE_DICE_KEY,
    label: 'Безоружный удар: кость Боевых искусств к6 → к12 по уровню монаха',
    mode: 'upgrade',
    value: MARTIAL_ARTS_DICE_FORMULA,
    condition: MARTIAL_ARTS_WEAPON_CONDITION,
  },
  {
    key: WEAPON_DAMAGE_DICE_KEY,
    label: 'Безоружный удар: кость не меньше к4 (Драчун в таверне)',
    mode: 'upgrade',
    value: TAVERN_BRAWLER_DICE,
    condition: UNARMED_STRIKE_WEAPON_CONDITION,
  },
  {
    key: WEAPON_ATTACK_ABILITY_KEY,
    label: 'Безоружный удар: лучшая из Силы и Ловкости',
    mode: 'override',
    value: STRENGTH_OR_DEXTERITY_VALUE,
    condition: MARTIAL_ARTS_WEAPON_CONDITION,
  },
  {
    key: WEAPON_DAMAGE_TYPE_KEY,
    label:
      'Безоружный удар: силовой урон или свой — на выбор (Усиленные удары)',
    mode: 'override',
    value: EMPOWERED_STRIKES_DAMAGE_TYPES,
    condition: UNARMED_STRIKE_WEAPON_CONDITION,
  },
  // Оружие монаха 2024: простое рукопашное и воинское лёгкое получают кость
  // и характеристику Боевых искусств — две строки на ключ, «или» замене не
  // подходит
  ...[
    MONK_SIMPLE_WEAPON_CONDITION,
    MONK_MARTIAL_LIGHT_WEAPON_CONDITION,
  ].flatMap((weaponCondition, index): EffectModifierPreset[] => [
    {
      key: WEAPON_DAMAGE_DICE_KEY,
      label: `Оружие монаха (${MONK_WEAPON_PRESET_LABELS[index]}): кость Боевых искусств`,
      mode: 'upgrade',
      value: MARTIAL_ARTS_DICE_FORMULA,
      condition: `${weaponCondition} ${CONDITION_AND_SEPARATOR} ${NO_ARMOR_NO_SHIELD_CONDITION}`,
    },
    {
      key: WEAPON_ATTACK_ABILITY_KEY,
      label: `Оружие монаха (${MONK_WEAPON_PRESET_LABELS[index]}): лучшая из Силы и Ловкости`,
      mode: 'override',
      value: STRENGTH_OR_DEXTERITY_VALUE,
      condition: `${weaponCondition} ${CONDITION_AND_SEPARATOR} ${NO_ARMOR_NO_SHIELD_CONDITION}`,
    },
  ]),
  // Стиль «Безоружный бой»: к6, а без оружия и щита в руках — к8
  {
    key: WEAPON_DAMAGE_DICE_KEY,
    label: 'Безоружный бой: кость к6',
    mode: 'upgrade',
    value: UNARMED_FIGHTING_DICE.armed,
    condition: UNARMED_STRIKE_WEAPON_CONDITION,
  },
  {
    key: WEAPON_DAMAGE_DICE_KEY,
    label: 'Безоружный бой: кость к8, если в руках нет оружия и щита',
    mode: 'upgrade',
    value: UNARMED_FIGHTING_DICE.freeHands,
    condition: UNARMED_FIGHTING_FREE_HANDS_CONDITION,
  },
  // Кости урона оружия: переброс и наименьшее значение
  {
    key: DAMAGE_DICE_REROLL_KEY,
    label:
      'Безоружный удар: переброс единиц на костях урона (Драчун в таверне)',
    mode: 'add',
    value: '1',
    condition: UNARMED_ATTACK_CONDITION,
  },
  {
    key: DAMAGE_DICE_MIN_DIE_KEY,
    label: 'Кости урона оружия: 1 и 2 считаются за 3',
    mode: 'add',
    value: '3',
  },
  // Запас бесплатных ударов: строка эффекта, который кнопка «Шквала ударов»
  // кладёт на носителя до конца хода
  {
    key: UNARMED_FREE_STRIKES_KEY,
    label: 'Шквал ударов: 2 бесплатных удара, 3 с 10-го уровня монаха',
    mode: 'add',
    value: FLURRY_OF_BLOWS_STRIKES_FORMULA,
  },
];

/**
 * Прибавки к проверке, из которых выбирает автор. Кость — одним пунктом:
 * вычитается она той же строкой со знаком минус, и второй пункт «−1к4» был бы
 * тем же самым, только с другим числом.
 */
const CHECK_BONUS_OPTIONS: ReadonlyArray<{ label: string; value: string }> = [
  { label: 'Число', value: '1' },
  { label: 'Кость к броску', value: '1к4' },
  { label: 'Бонус мастерства', value: '@prof' },
];

/**
 * Подменю одной проверки: готовые прибавки.
 *
 * @param key - ключ проверки
 * @param label - подпись проверки из библиотеки ключей
 * @returns подменю вариантов
 */
function checkSubmenu(
  key: EffectTargetKey,
  label: string,
): EffectModifierSubmenu {
  return {
    key,
    label,
    options: CHECK_BONUS_OPTIONS.map((option) => ({
      key,
      label: option.label,
      mode: 'add',
      value: option.value,
    })),
  };
}

/**
 * Разделы библиотеки условий, из которых собран раздел меню «Условие: бросок,
 * атака, цель». Союзники рядом и защита в меню не идут: их три десятка, и
 * подменю перестало бы помещаться на экран, — они остаются в библиотеке.
 */
const ROLL_CONDITION_SECTIONS: ReadonlySet<string> = new Set([
  EFFECT_CONDITION_SECTIONS.roll,
  EFFECT_CONDITION_SECTIONS.targetHp,
  EFFECT_CONDITION_SECTIONS.targetMark,
]);

/**
 * Пункты-условия по типу существа: выбор заполняет ТОЛЬКО поле условия, а ключ
 * и значение остаются пустыми — что именно ограничивает условие, автор
 * называет сам.
 *
 * Строки условий берутся из того же {@link EFFECT_CONDITION_SUGGESTIONS}, что и
 * библиотека условий формы: движок обязан уметь вычислить каждое предложенное
 * условие, и второй список разошёлся бы с первым.
 *
 * @param matches - подходит ли условие в раздел
 * @returns пункты-условия
 */
function conditionPresets(
  matches: (suggestion: EffectLibrarySuggestion) => boolean,
): EffectModifierPreset[] {
  return EFFECT_CONDITION_SUGGESTIONS.filter(matches).map((suggestion) => ({
    key: '',
    label: suggestion.label,
    mode: 'add',
    condition: suggestion.value,
  }));
}

/**
 * Порядок раздела проверок: «Все проверки» первыми, навыки — по алфавиту их
 * русских названий. Навык ищут по имени, а порядок ключей движка следует
 * английским названиям.
 *
 * @param items - пункты раздела проверок
 * @returns пункты в порядке показа
 */
function sortCheckItems(
  items: readonly EffectModifierMenuItem[],
): EffectModifierMenuItem[] {
  return [...items].sort((left, right) => {
    const leftFirst = left.key === ABILITY_CHECK_KEY;

    if (leftFirst !== (right.key === ABILITY_CHECK_KEY)) {
      return leftFirst ? -1 : 1;
    }

    return left.label.localeCompare(right.label, 'ru');
  });
}

/**
 * Собирает меню: сперва простые ключи раздела, следом готовые комбинации того
 * же раздела.
 */
function buildMenu(): EffectModifierMenuGroup[] {
  const byGroup = new Map<EffectModifierGroup, EffectModifierMenuItem[]>();

  for (const suggestion of EFFECT_TARGET_SUGGESTIONS) {
    // Подсказки — свободные строки, а строка формы типизирована ключом:
    // неизвестный ключ в меню не попадает
    if (!isEffectTargetKey(suggestion.value)) {
      continue;
    }

    const group = groupOfKey(suggestion.value);
    const items = byGroup.get(group) ?? [];

    // Проверки — подменю: «как именно лучше» у навыка несколько, и ни одно
    // не угадать за автора
    items.push(
      group === 'skills'
        ? checkSubmenu(suggestion.value, suggestion.label)
        : {
            key: suggestion.value,
            label: suggestion.label,
            mode: defaultModeOfKey(suggestion.value),
            value:
              defaultValueOfGroup(group)
              ?? OPTION_KEY_DEFAULT_VALUES[suggestion.value],
          },
    );

    byGroup.set(group, items);
  }

  byGroup.set('skills', sortCheckItems(byGroup.get('skills') ?? []));

  for (const preset of READY_PRESETS) {
    const group = groupOfKey(preset.key);
    const items = byGroup.get(group) ?? [];

    items.push(preset);
    byGroup.set(group, items);
  }

  byGroup.set(
    'rollCondition',
    conditionPresets((suggestion) =>
      ROLL_CONDITION_SECTIONS.has(suggestion.section),
    ),
  );

  byGroup.set(
    'carrierType',
    conditionPresets((suggestion) =>
      suggestion.value.startsWith(CARRIER_TYPE_CONDITION_PREFIX),
    ),
  );

  byGroup.set(
    'carrierArmor',
    conditionPresets((suggestion) =>
      suggestion.value.startsWith(CARRIER_ARMOR_CONDITION_PREFIX),
    ),
  );

  byGroup.set(
    'targetType',
    conditionPresets((suggestion) =>
      suggestion.value.startsWith(TARGET_TYPE_CONDITION_PREFIX),
    ),
  );

  return GROUP_ORDER.filter(
    (group) => (byGroup.get(group) ?? []).length > 0,
  ).map((group) => ({
    group,
    label: EFFECT_MODIFIER_GROUP_LABELS[group],
    items: byGroup.get(group) ?? [],
  }));
}

/**
 * Меню модификаторов разделами — готово к показу выпадающим списком.
 * Считается один раз: списки ключей статичны.
 */
export const EFFECT_MODIFIER_MENU: readonly EffectModifierMenuGroup[] =
  buildMenu();

/**
 * Библиотека ключей «что меняется» по разделам меню «Готовые»: в окне поиска
 * ключи лежат теми же группами, что и в меню, — искать их в двух местах по
 * разной раскладке было бы вдвое труднее.
 */
export const EFFECT_TARGET_LIBRARY: readonly EffectLibrarySuggestion[] =
  GROUP_ORDER.flatMap((group) =>
    EFFECT_TARGET_SUGGESTIONS.filter(
      (suggestion) => groupOfKey(suggestion.value) === group,
    ).map((suggestion) => ({
      ...suggestion,
      section: EFFECT_MODIFIER_GROUP_LABELS[group],
    })),
  );
