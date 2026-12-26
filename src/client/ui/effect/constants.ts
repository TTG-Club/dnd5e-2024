/**
 * Подписи и размеры окна активного эффекта и его библиотек подсказок.
 *
 * Общие с другими формами подписи (название, характеристика, сложность,
 * кнопки окна) живут в `ui/actor/constants.ts` и берутся оттуда.
 */

import type {
  AreaEffectTrigger,
  ConditionKey,
  CreatureCategory,
  EffectActivationCost,
  EffectActivationMode,
  EffectChangeModeChoice,
  EffectChangeStepPeriod,
  EffectDelivery,
  EffectFormContext,
  EffectLight,
  EffectLightAnimation,
  EffectSaveOverride,
  EffectSaveUnavailableReason,
  EffectSuccessOutcome,
  EffectTriggerEvent,
  EffectUseAreaShape,
  EffectVariantPick,
  InertEffectField,
  SaveOverridePeriod,
} from '@vtt/shared/system/dnd.js';

import {
  AREA_SHAPE_LABELS,
  EFFECT_ACTION_COST_LABELS,
  EFFECT_ACTIVATION_COSTS,
  EFFECT_USE_AREA_SHAPES,
  SNEAK_ATTACK_CUNNING_STRIKE_COUNT_KEY,
  SNEAK_ATTACK_CUNNING_STRIKE_KEY,
  SNEAK_ATTACK_MIN_DIE_KEY,
  SNEAK_ATTACK_RIDER_KEY,
  SUBTRACT_MODE_CHOICE,
} from '@vtt/shared/system/dnd.js';

import {
  ACTIVE_EFFECT_DEFAULTS,
  MODAL_BUTTON_LABELS,
} from '../actor/constants';

/** Размеры окна эффекта */
export const ACTIVE_EFFECT_FORM_MODAL_SIZE = {
  width: 860,
  /**
   * Высота задана явно: содержимое вкладки листается само, и без высоты окно
   * сжалось бы до шапки с рядом вкладок
   */
  height: 640,
  minWidth: 560,
  minHeight: 420,
} as const;

/** Подписи шапки, подвала и общих частей окна эффекта */
export const ACTIVE_EFFECT_FORM_LABELS = {
  /** Заголовок окна правки: название эффекта стоит в шапке окна */
  editTitle: 'Настройки эффекта',
  /** Заголовок окна создания: название нового эффекта стоит в шапке окна */
  createTitle: 'Новый эффект',
  icon: 'Иконка',
  iconPlaceholder: `Напр: ${ACTIVE_EFFECT_DEFAULTS.icon}`,
  /** Подсказка кружка со значком в шапке */
  iconPick: 'Сменить иконку',
  iconHelp: 'Имя значка из набора Tabler. Пусто — значок по умолчанию.',
  namePlaceholder: 'Название эффекта',
  statusActive: 'Работает',
  statusDisabled: 'Отключён',
} as const;

/**
 * Поля капсулы у вкладок окна эффекта. Вкладок шесть, и у части есть отметки:
 * с обычными полями ряд не помещался в окно и последняя вкладка уезжала под
 * стрелку прокрутки
 */
export const EFFECT_FORM_TABS_TRIGGER_CLASS = 'px-2.5 @lg:px-2.5 @3xl:px-2.5';

/** Внутренние поля блока вкладки — как у строки настройки */
export const EFFECT_FORM_BLOCK_PADDING_CLASS = 'px-4 py-3';

/** Высота поля описания эффекта в строках */
export const EFFECT_DESCRIPTION_ROWS = 5;

/** Отступы и шаг между группами на вкладке окна эффекта */
export const EFFECT_FORM_TAB_BODY_CLASS = 'flex flex-col gap-4 pt-4 pb-1';

/** Классы частей шапки окна эффекта */
export const EFFECT_FORM_HEADER_UI = {
  /** Название — крупной засечкой, как имя в шапке окна настроек существа */
  name: {
    // `md:text-xl` — поле Nuxt UI на широком экране само ставит `md:text-sm`
    base: 'font-serif text-xl font-semibold tracking-wide text-highlighted md:text-xl',
  },
} as const;

/** Подписи отметок на вкладках окна эффекта */
export const EFFECT_FORM_TAB_MARK_LABELS = {
  /** Раздел вкладки включён или заполнен */
  filled: 'Настроено',
  /** На вкладке есть настройка, которая в этом месте не работает */
  warning: 'Есть настройка, которая здесь не работает',
} as const;

/** Подписи главных выборов эффекта над вкладками */
export const EFFECT_DELIVERY_CHOICE_LABELS = {
  activation: 'Как действует',
  delivery: 'На кого ложится',
  trigger: 'В какой момент',
} as const;

/** Иконка шаблона состояния: у кнопки шага и у раздела в меню правил */
export const CONDITION_PRESET_ICON = 'tabler:template';

/** Состояние, которого нет в меню шаблонов: степень Истощения задаёт своя панель */
export const CONDITION_PRESET_EXCLUDED_KEY: ConditionKey = 'exhaustion';

/**
 * Пояснение над вкладкой «Что меняет» — кому достаются перемены. У эффекта на
 * носителе пояснять нечего: название вкладки говорит то же самое
 */
export const EFFECT_MODIFIERS_STEP_TITLES: Partial<
  Record<EffectDelivery, string>
> = {
  target: 'Что получает цель',
  aura: 'Что получают существа в ауре',
  zone: 'Что получает существо в зоне',
};

/** Иконки вариантов доставки */
export const EFFECT_DELIVERY_ICONS: Record<EffectDelivery, string> = {
  carrier: 'tabler:user-shield',
  target: 'tabler:crosshair',
  aura: 'tabler:circle-dashed',
  zone: 'tabler:hexagon',
};

/** Подпись варианта «на носителе» — по месту окна */
export const EFFECT_CARRIER_DELIVERY_LABELS: Record<EffectFormContext, string> =
  {
    ownEffects: 'На себе',
    feature: 'На персонаже',
    item: 'На владельце',
    weapon: 'На владельце',
    spell: 'На заклинателе',
    creatureAction: 'На существе',
    creatureTrait: 'На существе',
    zone: 'В зоне',
    condition: 'На носителе',
    generic: 'На носителе',
  };

/** Подпись варианта «на цели» — по месту окна */
export const EFFECT_TARGET_DELIVERY_LABELS: Record<EffectFormContext, string> =
  {
    ownEffects: 'На цели при попадании',
    feature: 'На цели при попадании',
    item: 'На цели при попадании',
    weapon: 'На цели при попадании',
    spell: 'На цели заклинания',
    creatureAction: 'На цели действия',
    creatureTrait: 'На цели при попадании',
    zone: 'На цели при попадании',
    condition: 'На цели при попадании',
    generic: 'На цели при попадании',
  };

/** Подписи доставок эффекта, который накладывается применением */
export const EFFECT_USE_DELIVERY_LABELS = {
  carrier: 'На применившем',
  target: 'На цели при применении',
} as const;

/** Пояснения доставок эффекта, который накладывается применением */
export const EFFECT_USE_DELIVERY_HINTS = {
  carrier: 'Копия ложится на того, кто применил, и живёт своей длительностью.',
  target:
    'Копия ложится на того, кого выберут щелчком по фишке, — на себя или на '
    + 'другого (зелье выпивают или вливают). Спасбросок и урон относятся к '
    + 'цели.',
} as const;

/** Подписи вариантов доставки, не зависящие от места окна */
export const EFFECT_DELIVERY_LABELS = {
  aura: 'Аурой вокруг',
  zone: 'В зоне',
  /** Зона, которую заклинание оставляет на месте своего шаблона */
  spellZone: 'Зоной на месте области',
} as const;

/** Пояснения под выбором доставки */
export const EFFECT_DELIVERY_HINTS: Record<EffectDelivery, string> = {
  carrier:
    'Действует на того, у кого эффект: пока надет предмет, есть черта или '
    + 'висит сам эффект.',
  target:
    'Ложится на цель, когда атака попала или заклинание её задело. '
    + 'Спасбросок и урон относятся к цели.',
  aura: 'Носитель излучает эффект на существ вокруг себя.',
  zone: 'Действует на существ в зоне.',
};

/**
 * Пояснение к зоне заклинания: где она появляется и когда пропадает. Урон и
 * эффекты при касте накладывает само заклинание, зона — то, что остаётся.
 */
export const EFFECT_SPELL_ZONE_DELIVERY_HINT =
  'После применения на месте шаблона остаётся зона: в бою она держится, пока '
  + 'длится заклинание, новая концентрация её снимает. Нужна область у '
  + 'заклинания.';

/** Подписи момента срабатывания зоны */
export const ZONE_TRIGGER_LABELS: Record<AreaEffectTrigger, string> = {
  stay: 'Пока в зоне',
  enter: 'При входе',
  exit: 'При выходе',
};

/** Подписи момента срабатывания ауры */
export const AURA_TRIGGER_LABELS: Record<AreaEffectTrigger, string> = {
  stay: 'Пока в ауре',
  enter: 'При входе в ауру',
  exit: 'При выходе из ауры',
};

/** Пояснения под выбором момента срабатывания */
export const EFFECT_TRIGGER_HINTS: Record<AreaEffectTrigger, string> = {
  stay:
    'Держится, пока существо внутри, и снимается на выходе. Спасброска и урона '
    + 'сразу у такого эффекта нет — только урон каждый ход.',
  enter:
    'Срабатывает один раз при каждом входе: спасбросок, урон и то, что '
    + 'останется на существе.',
  exit:
    'Срабатывает один раз при каждом выходе: спасбросок, урон и то, что '
    + 'останется на существе.',
};

/** Подписи настроек ауры */
export const EFFECT_AURA_LABELS = {
  radius: 'Радиус, фт',
  target: 'Кого задевает',
  targetAllies: 'Только союзников',
  targetEnemies: 'Только врагов',
  targetAll: 'Всех существ',
  applyToSelf: 'Действует и на носителя',
  visible: 'Круг на сцене',
  radiusFormula: 'Радиус формулой',
  radiusFormulaPlaceholder: '10 + 20 * floor(@classLevel / 18)',
  radiusFormulaHint: 'Считается от носителя и заменяет число радиуса',
  whileCapable: 'Гаснет, пока носитель недееспособен',
} as const;

/** Шаг новой растущей строки: правило, ради которого его заводят, — убывающее */
export const DEFAULT_CHANGE_STEP_BY = -1;

/** Период шага новой растущей строки: каждый ход носителя */
export const DEFAULT_CHANGE_STEP_PER: EffectChangeStepPeriod = 'turn';

/** Подписи периода шага строки модификатора */
export const EFFECT_CHANGE_STEP_PER_LABELS: Record<
  EffectChangeStepPeriod,
  string
> = {
  turn: 'Каждый ход носителя',
  round: 'Каждый раунд боя',
};

/** Подписи шага строки модификатора */
export const EFFECT_CHANGE_STEP_LABELS = {
  toggle: 'Меняется со временем',
  by: 'На сколько',
  per: 'Как часто',
  until: 'До',
  untilPlaceholder: 'Без предела',
  hint:
    'Значение строки двигается само: «−1 за каждый следующий ход, до −5». '
    + 'Работает только у обычного числа — формулу двигать нечем, её считают '
    + 'заново при каждом броске. Вне боя ни ход, ни раунд не наступают.',
  numberHint:
    'Шаг работает только у числа: у этой строки значение пустое или формула.',
} as const;

/** Приставка ключей модификаторов урона: у них значение может быть костями */
export const DAMAGE_CHANGE_KEY_PREFIX = 'damage.';

/** Шаг радиуса ауры, фт */
export const EFFECT_AURA_RADIUS_STEP = 5;

/** Шаг футов цены «Перемещение»: клетка сетки */
export const EFFECT_MOVE_COST_FEET_STEP = 5;

/** Подписи цены действия — у срабатывания и у «вырваться» одни */
export const EFFECT_ACTION_COST_FIELD_LABELS = {
  cost: 'Цена',
  moveCost: 'Футов',
} as const;

/** Подписи шага «Спасбросок» */
export const EFFECT_SAVE_STEP_LABELS = {
  toggle: 'Цель делает спасбросок',
  areaToggle: 'Существо делает спасбросок',
  toggleHint: 'Провал — эффект срабатывает полностью. Что даёт успех — ниже.',
  ownToggle: 'Отдельный спасбросок эффекта',
  ownToggleHint:
    'Обычно хватает спасброска самого заклинания или действия. Включите, если '
    + 'эффект требует свой — например, другой характеристики.',
  successTitle: 'Если спасбросок успешен',
  altAbilities: 'Или характеристика',
  altAbilitiesHint:
    '«Спасбросок Силы или Ловкости»: цель бросает лучшей из названных. Пусто — характеристика одна.',
  dcSkill: 'Сл — итог проверки навыка',
  dcSkillNone: 'Нет — обычная Сл',
  dcSkillHint:
    '«Совершите проверку Харизмы (Запугивание); спасбросок со Сл, равной результату проверки». Применивший бросает проверку при применении, её итог и есть Сл; число выше — запасное.',
  /** Согласная цель не бросает спасбросок */
  allowWilling: 'Согласная цель не бросает',
  /** Подсказка галочки: кто решает и что увидит */
  allowWillingHint:
    'В окне броска появится «Не сопротивляюсь»: решает владелец цели',
  /** Один бросок на несколько эффектов */
  shared: 'Общий спасбросок с другими эффектами',
  /** Подсказка галочки: чей бросок возьмёт эффект */
  sharedHint:
    'Цель бросает один раз за все эффекты с той же характеристикой и Сл. Если '
    + 'спасбросок есть у самого действия, берётся он.',
  /** Порог провала */
  failBy: 'Только при сильном провале',
  /** Подсказка порога: правило, ради которого он нужен */
  failByHint:
    '«Если цель проваливает спасбросок на 5 или больше»: при меньшем провале эффект не сработает.',
  /** Число порога */
  failByValue: 'Провал на столько или больше',
} as const;

/** Чья Сл подставляется в режиме «Авто», по месту окна */
export const EFFECT_SOURCE_DC_LABELS: Partial<
  Record<EffectFormContext, string>
> = {
  spell: 'Сл заклинателя',
  creatureAction: 'Сл действия',
  weapon: 'Сл оружия (8 + бонус атаки)',
  generic: 'Сл источника',
};

/**
 * Режим поля Сл: подставить Сл источника, задать своё число или формулу по
 * владельцу эффекта
 */
export type SaveDcFieldMode = 'auto' | 'manual' | 'formula';

/** Тип, с которого начинается новое условие броска о типе существа */
export const DEFAULT_CONDITION_CREATURE_TYPE: CreatureCategory = 'humanoid';

/** Подписи режимов поля Сл */
export const SAVE_DC_FIELD_MODE_LABELS: Record<SaveDcFieldMode, string> = {
  auto: 'Авто',
  manual: 'Вручную',
  formula: 'Формулой',
};

/** Подписи поля Сл формулой */
export const SAVE_DC_FORMULA_LABELS = {
  placeholder: '8 + @prof + @mod.str',
  /** Какие токены считаются и по кому */
  hint:
    'По владельцу эффекта: @prof, @mod.str … @mod.cha, @spellDc — Сл его '
    + 'заклинаний, @unarmedDc — Сл его захвата и толчка безоружным ударом. '
    + 'Кому эффект достаётся, числа не меняет.',
  /** Добавка подсказки у события урона */
  damageHint: ' @damage — урон события.',
} as const;

/** Заголовок выбора «при успехе» спасброска самого заклинания или действия */
export const EFFECT_ACTION_SAVE_SUCCESS_TITLES: Partial<
  Record<EffectFormContext, string>
> = {
  spell: 'Если цель прошла спасбросок заклинания',
  creatureAction: 'Если цель прошла спасбросок действия',
};

/** Почему спасброска нет — пояснение вместо полей */
export const EFFECT_SAVE_UNAVAILABLE_HINTS: Record<
  EffectSaveUnavailableReason,
  string
> = {
  stayTrigger:
    'У эффекта «пока внутри» спасброска нет. Чтобы существо бросало '
    + 'спасбросок, выберите над вкладками вход или выход.',
  onCarrier:
    'Спасбросок бросает цель. Чтобы при попадании цель бросала спасбросок, '
    + 'выберите над вкладками вариант «на цели».',
};

/** Вариант выбора «при успехе»: подпись и пояснение */
export interface EffectSuccessOutcomeOption {
  /** Подпись варианта */
  label: string;
  /** Пояснение под подписью */
  description: string;
}

/** Варианты «при успехе» спасброска самого эффекта */
export const EFFECT_SUCCESS_OUTCOME_OPTIONS: Record<
  EffectSuccessOutcome,
  EffectSuccessOutcomeOption
> = {
  nothing: {
    label: 'Ничего',
    description: 'Ни урона, ни эффекта.',
  },
  halfDamage: {
    label: 'Половина урона',
    description: 'Эффект не накладывается.',
  },
  halfDamageWithEffect: {
    label: 'Половина урона и эффект',
    description: 'Эффект накладывается и на прошедшего спасбросок.',
  },
  effectWithoutDamage: {
    label: 'Эффект без урона',
    description: 'Урона нет, эффект накладывается.',
  },
  onlyOnSuccess: {
    label: 'Эффект только при успехе',
    description:
      'При провале — ничего. Для исходов «успех/провал» разными эффектами, '
      + 'как у «Луча слабости».',
  },
};

/** Варианты «при успехе» спасброска заклинания или действия */
export const EFFECT_ACTION_SAVE_OUTCOME_OPTIONS: Record<
  EffectSuccessOutcome,
  EffectSuccessOutcomeOption
> = {
  ...EFFECT_SUCCESS_OUTCOME_OPTIONS,
  nothing: {
    label: 'Эффект не накладывается',
    description: 'Прошедшая спасбросок цель эффект не получает.',
  },
  effectWithoutDamage: {
    label: 'Эффект всё равно',
    description: 'Эффект ложится и на прошедшую спасбросок цель.',
  },
};

/** Подписи шага «Урон» */
export const EFFECT_DAMAGE_STEP_LABELS = {
  triggerTitle: 'Урон при срабатывании',
  triggerHint:
    'Наносится сразу. Со спасброском: провал — полный, успех — по выбору '
    + '«Если спасбросок успешен».',
  addDamage: 'Добавить урон',
} as const;

/** Подписи шага «Что меняет» */
export const EFFECT_MODIFIERS_STEP_LABELS = {
  conditionPresetTitle: 'Готовое состояние',
  conditionPresetHint:
    'Отравленный, Ослеплённый и другие состояния: модификаторы и правила '
    + 'заполнятся сами. Спасбросок, урон и длительность останутся как есть.',
  conditionPresetPick: 'Выбрать состояние',
  conditionPresetChange: 'Сменить',
  conditionPresetChangeHint:
    'Заменить модификаторы и особые правила другим состоянием',
  /** Раздел состояний в меню «Готовые» у особых правил */
  flagMenuConditions: 'Состояния (Отравленный и др.)',
  flagMenuConditionsNote: 'Заменит модификаторы и правила эффекта',
  conditionRemove: 'Не считать состоянием',
  conditionRemoveHint:
    'Эффект перестанет считаться состоянием: иммунитет к нему не сработает. '
    + 'Модификаторы и особые правила останутся.',
  changesTitle: 'Модификаторы',
  changesEmpty: 'Модификаторов нет. Добавьте из списка «Готовые».',
  flagsTitle: 'Особые правила',
  flagsEmpty: 'Особых правил нет: помеха, преимущество, сопротивления…',
  presets: 'Готовые',
  changePresetHint:
    'Ключ, режим и значение подставятся сами — останется поправить число.',
  flagPresetHint: 'Выбрать правило из разделов',
  flagSearch: 'Поиск',
  add: 'Добавить',
  rollConditionTitle: 'Действует',
  rollConditionAlways: 'Всегда — в числах листа',
  rollConditionHint:
    'С условием эффект не входит в числа листа и работает только в бросках, '
    + 'где условие выполнено: в своей атаке («Тактика стаи» — союзник рядом с '
    + 'целью) или в атаке по носителю («Защита от добра и зла» — атакующий '
    + 'исчадие).',
  savedRollTitle: 'Сохранённый бросок',
  savedRollPlaceholder: 'Например, 2к6',
  savedRollHint:
    'Кость бросается ОДИН раз — когда эффект ложится. Результат подставляется '
    + 'вместо @roll во все формулы эффекта и дальше не меняется: урон каждый '
    + 'ход будет одним и тем же числом, а не новой костью при каждом тике.',
  creatureTypesTitle: 'Типы существ',
  creatureTypesHint:
    'Условие выполняется, если тип любой из выбранных: «Защита от зла и '
    + 'добра» — аберрация, небожитель, элементаль, фея, исчадие, нежить.',
  creatureTypesExcept: 'Кроме этих типов',
  creatureTypesChoice: 'или ключ выбора владельца',
  creatureTypesChoiceHint:
    'Типы берутся из выбора, сделанного на листе владельца эффекта: «существа '
    + 'из вашего Гримуара» — ключ выбора умения (monster-manual). Пока выбор '
    + 'не сделан, условие не выполняется.',
  /** Пункты списка «Действует»: тип существа выбирается вторым полем */
  creatureTypeConditionLabels: {
    'self.creatureType': 'Носитель — существо типа…',
    'target.creatureType': 'Цель — существо типа…',
    'incoming.attackerCreatureType': 'Защита: атакующий — существо типа…',
    'source.creatureType': 'Спасбросок вызвало существо типа…',
  },
  adjacentAllyTitle: 'Какой союзник',
  adjacentAllyHint:
    'По правилам 2024 «Тактика стаи» не считает недееспособного союзника: '
    + 'спящего, парализованного, оглушённого. «В любом состоянии» — хватит '
    + 'просто стоять рядом.',
  immunitiesTitle: 'Иммунитет к состояниям',
  immunitiesHint:
    'Пока эффект действует, носитель не подхватывает эти состояния.',
  suppressTitle: 'Подавляет состояния',
  suppressHint:
    'Состояние остаётся на носителе, но не действует, пока эффект жив: «Свобода перемещения» гасит Опутанного.',
  suppressPlaceholder: 'Выберите состояния',
  immunitiesPlaceholder: 'Состояния...',
} as const;

/** Значение «ход не тратится» в выборе траты хода применения */
export const NO_ACTIVATION_COST = 'none';

/** Трата хода применения в выборе: настоящая либо «ход не тратится» */
export type EffectActivationCostChoice =
  EffectActivationCost | typeof NO_ACTIVATION_COST;

/** Варианты траты хода на применение и включение */
export const EFFECT_ACTIVATION_COST_OPTIONS: Array<{
  value: EffectActivationCostChoice;
  label: string;
}> = [
  { value: NO_ACTIVATION_COST, label: 'Не тратит ход' },
  ...EFFECT_ACTIVATION_COSTS.map((value) => ({
    value,
    label: EFFECT_ACTION_COST_LABELS[value],
  })),
];

/** Значение «одна цель» в выборе области применения */
export const NO_USE_AREA = 'none';

/** Форма области применения в выборе: настоящая либо «одна цель» */
export type EffectUseAreaChoice = EffectUseAreaShape | typeof NO_USE_AREA;

/** Формы области применения пунктами выбора — подписи общие с заклинаниями */
const USE_AREA_SHAPE_OPTIONS: ReadonlyArray<{
  value: EffectUseAreaChoice;
  label: string;
}> = EFFECT_USE_AREA_SHAPES.map((value) => ({
  value,
  label: AREA_SHAPE_LABELS[value],
}));

/** Варианты области применения */
export const EFFECT_USE_AREA_OPTIONS: Array<{
  value: EffectUseAreaChoice;
  label: string;
}> = [
  { value: NO_USE_AREA, label: 'Нет — одна цель' },
  ...USE_AREA_SHAPE_OPTIONS,
];

/** Варианты области получателей у кнопки «При действии» */
export const EFFECT_TRIGGER_TEMPLATE_OPTIONS: Array<{
  value: EffectUseAreaChoice;
  label: string;
}> = [
  { value: NO_USE_AREA, label: 'Радиус от носителя' },
  ...USE_AREA_SHAPE_OPTIONS,
];

/** Значение «обычная Сл» в выборе навыка для Сл от проверки */
export const NO_DC_SKILL = 'none';

/** Значки пунктов меню предмета с переключателем: включён и выключен */
export const ITEM_TOGGLE_ICONS = {
  on: 'tabler:toggle-right',
  off: 'tabler:toggle-left',
} as const;

/** Размер новой области применения, фт */
export const DEFAULT_USE_AREA_SIZE = 15;

/** Подписи полей траты хода и области применения */
export const EFFECT_ACTIVATION_EXTRA_LABELS = {
  cost: 'Трата хода',
  costHint:
    '«Бонусным действием произнесите командное слово». Запрещённая трата '
    + '(«нет бонусных действий») кнопку не пускает; сделанная идёт в счёт хода.',
  area: 'Область',
  areaHint:
    'Шаблон на карте вместо выбора одной цели: эффекты «на цели» получают '
    + 'все, кого он накрыл, эффект «в зону» остаётся зоной на его месте.',
  areaSize: 'Размер, фт',
  areaWidth: 'Ширина, фт',
  concentration: 'Требует концентрации',
  concentrationHint:
    'Как у заклинания: применивший получает метку концентрации, прежняя '
    + 'концентрация кончается, а с концом этой снимается всё наложенное.',
} as const;

/** Подписи предупреждения об ударе вне своего хода */
export const OPPORTUNITY_ATTACK_WARNING_LABELS = {
  title: 'Удар вне своего хода',
  suffix: '. Если это не провоцированная атака — продолжайте.',
} as const;

/** Подписи вопроса «чем совершается удар» под «одной атакой за ход» */
export const WEAPON_ATTACK_COST_PROMPT_LABELS = {
  /** Конец вопроса — после причины запрета второй атаки */
  questionSuffix: '. Чем совершается этот удар?',
  /** Ответ: удар — бонусное действие */
  bonus: 'Бонусным действием',
  /** Строка чата: «Кинжал: удар бонусным действием» */
  chatSuffix: ': удар бонусным действием',
  /** Вопрос безоружного удара с флагом «бонусным действием» */
  unarmedQuestion: 'Чем совершается безоружный удар?',
  /** Ответ: удар — действие «Атака» */
  action: 'Действием',
} as const;

/** Подписи пунктов меню предмета с переключателем */
export const ITEM_TOGGLE_LABELS = {
  switchOn: 'Включить: ',
  switchOff: 'Выключить: ',
  blockedTitle: 'Нельзя включить',
} as const;

/** Подписи строки модификатора */
export const EFFECT_CHANGE_ROW_LABELS = {
  /**
   * Пояснение к значению скорости или прыжка в мире не в футах: формулу
   * движок считает в футах правил, подпись показывает её в единице мира
   */
  distanceInFeetHint:
    'Значение — в футах правил (5 фт — одна клетка); в подписи — в единице мира.',
  keyPlaceholder: 'Что меняется',
  keyLibrary: 'Выбрать, что меняется',
  value: 'Значение',
  /** Подсказка поля значения с несколькими пунктами */
  multiValue:
    'Одно значение — замена. Несколько: характеристика — лучшая из выбранных и своей, тип урона — на выбор при броске',
  valuePlaceholder: '+2, 1к4',
  valueLibrary: 'Библиотека значений',
  mode: 'Режим',
  condition: 'Условие',
  conditionPlaceholder: 'roll.hasAdvantage',
  conditionLibrary: 'Шаблоны условий',
  conditionOnlyPrefix: 'Только: ',
  valueReadablePrefix: 'Значение: ',
  priority: 'Приоритет',
  priorityHint: `Меньше — раньше (по умолчанию ${ACTIVE_EFFECT_DEFAULTS.changePriority})`,
  remove: 'Удалить модификатор',
  noOpHint:
    'Прибавка 0 и множитель 1 ничего не меняют. Преимущество и помеха — '
    + 'в «Особых правилах» ниже.',
  damageFormulaHint:
    'Кроме числа (+2) можно указать кости — они бросаются отдельной частью '
    + 'урона: «2к6», тип — «2к6@dmg.fire», только по цели с полным HP — '
    + '«2к6@dmg.fire@target.full», только по раненой — «@target.notFull».',
  rollDiceHint: 'Кость бросается заново при каждом броске.',
  alternativesIgnoredWarning:
    '«Или» в условии считается только в броске, а этот ключ — число листа: '
    + 'строка не подействует нигде. Разбейте её на строки без «||».',
  sneakAttackDamageHint:
    'Кости Скрытой атаки: тип урона — как у оружия, раз в ход, в окне атаки '
    + 'их можно не добавлять. Из нескольких источников берётся наибольший.',
  sneakAttackDiceHint:
    'Число костей, прибавляемых к Скрытой атаке, когда она идёт: «1» — +1к6.',
  cunningStrikeHint:
    'Цена приёма в костях Скрытой атаки: «1» — минус 1к6 до броска. Строка '
    + 'ставится на кнопку «Применить» с эффектом на цель (спасбросок, '
    + 'состояние); в окне атаки приём выбирают, когда идёт Скрытая атака. '
    + 'Условие строки — когда приём доступен.',
  cunningStrikeCountHint:
    'Сколько приёмов Хитрого удара прибавить к одному за удар: «1» — два.',
  sneakAttackRiderHint:
    'Эффект кнопки по выбору при уроне Скрытой атаки, не приём Хитрого удара: '
    + 'значение — цена в костях (обычно «0»), ресурс — счётчик кнопки.',
  sneakAttackMinDieHint:
    'Наименьшее значение кости Скрытой атаки: «3» — 1 и 2 считаются за 3.',
} as const;

/** Пояснения к значениям строк Хитрого удара и прочих ключей Скрытой атаки */
export const SNEAK_ATTACK_KEY_HINTS: Readonly<Record<string, string>> = {
  [SNEAK_ATTACK_CUNNING_STRIKE_KEY]: EFFECT_CHANGE_ROW_LABELS.cunningStrikeHint,
  [SNEAK_ATTACK_CUNNING_STRIKE_COUNT_KEY]:
    EFFECT_CHANGE_ROW_LABELS.cunningStrikeCountHint,
  [SNEAK_ATTACK_RIDER_KEY]: EFFECT_CHANGE_ROW_LABELS.sneakAttackRiderHint,
  [SNEAK_ATTACK_MIN_DIE_KEY]: EFFECT_CHANGE_ROW_LABELS.sneakAttackMinDieHint,
};

/** Подписи режимов модификатора */
export const EFFECT_CHANGE_MODE_OPTIONS: ReadonlyArray<{
  value: EffectChangeModeChoice;
  label: string;
}> = [
  { value: 'add', label: 'Добавить (+)' },
  // Только в форме: в данных это «Добавить» со знаком минус
  { value: SUBTRACT_MODE_CHOICE, label: 'Вычесть (−)' },
  { value: 'multiply', label: 'Умножить (×)' },
  { value: 'override', label: 'Заменить (=)' },
  { value: 'upgrade', label: 'Не меньше (max)' },
  { value: 'downgrade', label: 'Не больше (min)' },
  { value: 'custom', label: 'Особый' },
];

/** Подписи строки флага */
export const EFFECT_FLAG_ROW_LABELS = {
  remove: 'Убрать правило',
} as const;

/** Подписи шага «Длительность» */
export const EFFECT_DURATION_STEP_LABELS = {
  stackable: 'Складывается с одноимёнными',
  stackableHint:
    'Обычно из одноимённых эффектов действует один: более высокого круга, а при равном — последний. Включите — и каждое наложение ляжет рядом («урон кумулятивный»).',
  turnCurrent: 'До конца текущего хода',
  turnCurrentHint:
    'Эффект, наложенный в ход того, по чьему ходу считается срок, обычно живёт до конца его СЛЕДУЮЩЕГО хода. Включите — и он кончится с концом этого же хода («скорость 0 до конца текущего хода»).',
  durationTitle: 'Сколько держится',
  turnTiming: 'Когда спадает',
  turnAnchor: 'По чьему ходу',
  valuePlaceholder: 'Сколько',
  formulaToggle: 'Формулой',
  formulaToggleHint:
    'Срок бросается один раз, при наложении: «1к4» раунда у «Замешательства», '
    + '«1 + @mod.con» у умения.',
  formulaPlaceholder: 'Например, 1к4',
  permanentHint: 'Пока не снимут вручную.',
  roundsHint:
    'Раунд — 6 игровых секунд: в бою срок идёт раундами, вне боя — по игровым '
    + 'часам мира.',
  turnHint:
    'Спадает точно на ходу носителя или источника — «до конца следующего '
    + 'хода». Работает в бою.',
  specialHint: 'Особое условие: снимает мастер.',
  timeHint:
    'Срок идёт по игровым часам мира: вне боя — вместе с реальным временем '
    + '(с коэффициентом мира), в бою — раундами по 6 секунд.',
} as const;

/** Подписи плашки неработающих настроек */
export const EFFECT_INERT_FIELDS_LABELS = {
  title: 'Не работает в этом месте',
  titleHint:
    'Настройки остались от прежнего редактора или от другого места эффекта. '
    + 'При срабатывании они пропускаются. «Убрать» стирает только их — '
    + 'остальное в эффекте не меняется.',
  clear: 'Убрать',
  clearAll: 'Убрать всё',
  triggerName: 'Срабатывание',
  /** Между названием настройки и тем, что именно задано */
  detailSeparator: ': ',
  actionsUnavailablePrefix: 'Здесь нет действий: ',
  actionsJoiner: ', ',
  /** Перед переключателями, которые включают момент срабатывания */
  switchesPrefix: ' Выберите над вкладками: ',
  switchesJoiner: ' или ',
  switchQuoteOpen: '«',
  switchQuoteClose: '»',
} as const;

/** Названия неработающих настроек — заголовки строк плашки */
export const EFFECT_INERT_FIELD_NAMES: Record<InertEffectField, string> = {
  charges: 'Заряды',
  saveOverride: 'Провал в успех',
  activation: 'Применение или включение',
  landingCondition: 'Условие наложения',
  variant: 'Вариант',
  effectTarget: 'На кого накладывается',
  aura: 'Аура',
  areaTrigger: 'Момент входа или выхода',
  applySave: 'Спасбросок',
  successOutcome: 'Исход при успехе',
  damageParts: 'Урон при срабатывании',
  recurringDamage: 'Урон каждый ход',
  recurringSave: 'Повторный спасбросок',
  consumeOn: 'Снятие после атаки',
  duration: 'Длительность',
  conditionImmunities: 'Иммунитет к состояниям',
  pay: 'Цена ресурсом',
  triggers: 'Срабатывания',
};

/**
 * Почему настройка не работает. Причины сверены с раскладкой окна
 * (`resolveEffectFormLayout`): поле работает там же, где окно его показывает.
 */
export const EFFECT_INERT_FIELD_REASONS: Record<InertEffectField, string> = {
  charges: 'Заряды тратят срабатывания, а здесь эффект их не выполняет.',
  saveOverride:
    'Провал превращает в успех носитель эффекта, а здесь эффект на носителе '
    + 'не лежит.',
  activation: 'Такого способа включения здесь нет.',
  landingCondition:
    'Условие проверяется, когда эффект накладывают, а отсюда его не '
    + 'накладывают.',
  variant: 'Выбор варианта здесь не предлагается.',
  effectTarget:
    'Отсюда эффект так не накладывается: на цель — только ударом или '
    + 'заклинанием, в зону — только заклинанием с областью.',
  aura: 'Аурой эффект отсюда не работает.',
  areaTrigger: 'Вход и выход бывают только у зоны и ауры.',
  applySave:
    'Спасбросок кидает тот, на кого эффект ложится, а здесь эффект просто '
    + 'лежит на носителе.',
  successOutcome: 'Исход при успехе бывает только у спасброска.',
  damageParts:
    'Урон получает тот, на кого эффект ложится, а здесь эффект ни на кого не '
    + 'ложится.',
  recurringDamage:
    'Каждый ход тикает только эффект, который лежит на существе сам.',
  recurringSave:
    'Повторный спасбросок бывает только у эффекта, который лежит на существе '
    + 'сам.',
  consumeOn:
    'Снимается после атаки только эффект, который лежит на существе сам.',
  pay:
    'Цену платит тот, кто применяет, включает или колдует, а этот эффект '
    + 'действует постоянно — платить некому.',
  duration:
    'Здесь эффект действует, пока есть источник: срок не отсчитывается.',
  conditionImmunities: 'Иммунитет отсюда не действует.',
  triggers: 'Такой момент здесь не наступает.',
};

/**
 * Почему момент срабатывания не наступает. Что переключить, дописывает
 * плашка — только то, что в этом месте есть. Нет в списке — общая причина.
 */
export const EFFECT_TRIGGER_EVENT_UNAVAILABLE_REASONS: Partial<
  Record<EffectTriggerEvent, string>
> = {
  applied: '«При наложении» бывает, только когда эффект накладывают.',
  activate:
    '«При действии или включении» бывает, только когда эффект включают.',
};

/** Значение выбора «Действует» для эффекта без применения */
export const EFFECT_PERMANENT_ACTIVATION = 'permanent';

/** Условию по отметке в «Ложится, если» подсказывать нечего */
export const EFFECT_NO_KNOWN_TAGS: readonly string[] = [];

/** Значение выбора «Действует» у модификаторов без условия броска */
export const EFFECT_ROLL_CONDITION_ALWAYS = 'always';

/** Выбор «Действует»: постоянно, при применении или переключателем */
export type EffectActivationChoice =
  EffectActivationMode | typeof EFFECT_PERMANENT_ACTIVATION;

/** Подписи выбора «Действует» */
export const EFFECT_ACTIVATION_CHOICE_LABELS: Record<
  EffectActivationChoice,
  string
> = {
  permanent: 'Постоянно',
  use: 'При применении',
  toggle: 'Переключателем',
};

/** Пояснения под выбором «Действует» */
export const EFFECT_ACTIVATION_CHOICE_HINTS: Record<
  EffectActivationChoice,
  string
> = {
  permanent: 'Действует всё время, пока есть источник.',
  use:
    'Сам не действует: копия ложится, когда источник применяют — пунктом '
    + '«Использовать» у предмета, выстрелом боеприпасом, кнопкой «Применить» '
    + 'на листе. Расходуемый предмет теряет единицу, предмет с зарядами — '
    + 'заряд.',
  toggle:
    'Лежит на листе выключенным и включается переключателем. Включение '
    + 'запускает срабатывания «При включении»; по истечении длительности '
    + 'эффект выключается.',
};

/** Подписи раздела «Свет» */
export const EFFECT_LIGHT_LABELS = {
  toggle: 'Носитель излучает свет',
  toggleHint:
    'Пока эффект действует: «Корона света», светящееся оружие. Несколько '
    + 'эффектов света не складываются — светит сильнейший.',
  bright: 'Яркий, фт',
  dim: 'Тусклый ещё, фт',
  dimHint:
    'Тусклый свет за ярким — как в тексте правил: «и тусклый ещё на 20 фт».',
  color: 'Цвет',
  animation: 'Анимация',
  sceneHint:
    'Свет фишки, который поставил ведущий, не меняется: эффект светит поверх, '
    + 'если он сильнее. Сцена рисует его с VTTG 0.9.580.',
} as const;

/** Свет нового эффекта: яркий 20 фт и тусклый ещё 20 — как у факела */
export const DEFAULT_EFFECT_LIGHT: EffectLight = { bright: 20, dim: 20 };

/** Подписи анимаций света эффекта */
export const EFFECT_LIGHT_ANIMATION_LABELS: Record<
  EffectLightAnimation,
  string
> = {
  none: 'Ровный',
  pulse: 'Пульсирует',
  flicker: 'Мерцает',
  torch: 'Как факел',
  strobe: 'Вспышки',
};

/**
 * Новый блок «провал в успех»: три раза до долгого отдыха — как у
 * «Легендарного сопротивления»
 */
export const DEFAULT_SAVE_OVERRIDE: EffectSaveOverride = {
  limit: { max: 3, per: 'longRest' },
};

/** Подписи раздела «Провал в успех» */
export const EFFECT_SAVE_OVERRIDE_LABELS = {
  toggle: 'Провал спасброска — вместо этого успех',
  toggleHint:
    'После проваленного спасброска владельцу носителя предлагают преуспеть '
    + '(«Легендарное сопротивление»), пока есть чем заплатить.',
  times: 'Раз',
  per: 'До',
  counter: 'Или тратит ресурс',
  counterPlaceholder: 'Ключ ресурса листа',
  counterHint:
    'Ключ ресурса листа персонажа, например luck. Задан — тратится он по '
    + 'единице, а счёт «раз до отдыха» не ведётся.',
} as const;

/** Подписи периода своего счётчика «провал в успех» */
export const SAVE_OVERRIDE_PERIOD_LABELS: Record<SaveOverridePeriod, string> = {
  shortRest: 'короткого отдыха',
  longRest: 'долгого отдыха (день)',
};

/** Подписи ресурса применения */
export const EFFECT_ACTIVATION_COUNTER_LABELS = {
  counter: 'Тратит ресурс',
  counterPlaceholder: 'Ключ ресурса, например rage',
  amount: 'Сколько',
  hint:
    'Ключ ресурса — поле «Ключ» у ресурса класса, умения, черты, вида или у '
    + 'своего ресурса в листе персонажа, например rage у «Ярости». Пусто — '
    + 'ничего не тратит.',
  exclusive: 'Одно включение',
  exclusivePlaceholder: 'Имя, например Ярость',
  exclusiveHint:
    'Переключатели персонажа с одним ресурсом и одним именем здесь — одно '
    + 'включение: «Ярость» класса и её копии в умениях подклассов. Горит '
    + 'только один: включение другого гасит прежний и ресурс не тратит. '
    + 'Пусто — переключатель сам по себе, как «Гнев моря» рядом с Дикой '
    + 'формой. Варианты одной группы — одно включение и без имени.',
} as const;

/** Подписи дальности применения */
export const EFFECT_ACTIVATION_RANGE_LABELS = {
  range: 'Дальность, фт',
  placeholder: 'Касание',
  /**
   * Подсказка поля.
   *
   * @param touchReach - досягаемость касания подписью в единице мира: «5 фт»
   *   либо «1,5 м»
   * @returns текст подсказки
   */
  hint: (touchReach: string): string =>
    'На каком расстоянии можно выбрать цель применения. Пусто — касание: '
    + `цель дальше ${touchReach} игрок берёт только с разрешения ведущего.`,
} as const;

/** Подписи условия наложения */
export const EFFECT_LANDING_CONDITION_LABELS = {
  title: 'Ложится, если',
  always: 'Без условия — ложится всегда.',
  hint:
    'Условие считается до урона этого удара. Нужны хиты после урона — '
    + 'срабатывание «При наложении».',
} as const;

/** Подписи варианта эффекта */
export const EFFECT_VARIANT_LABELS = {
  toggle: 'Один из вариантов',
  toggleHint:
    'Из эффектов одной группы ложится один: его выбирают при броске или '
    + 'включении либо бросают случайно.',
  group: 'Группа',
  label: 'Вариант',
  pick: 'Выбор',
  defaultGroup: 'вариант',
} as const;

/** Приставка ключа плашки выбора варианта */
export const EFFECT_VARIANT_MODAL_KEY_PREFIX = 'effect-variant';

/**
 * Имя плашки выбора варианта в реестре модалок. Плашку открывают и варианты
 * эффектов, и урон «или» существа.
 */
export const EFFECT_VARIANT_PROMPT_MODAL = 'EffectVariantPromptModal';

/** Имя плашки вопроса человеку с закрытым списком ответов */
export const EFFECT_QUESTION_PROMPT_MODAL = 'EffectQuestionPromptModal';

/**
 * Имя плашки выбора цели: получатели срабатывания «по выбору» и цели области
 * «на выбор из тех, кто в области»
 */
export const EFFECT_TARGET_PROMPT_MODAL = 'EffectTargetPromptModal';

/** Подписи плашки выбора варианта и строки чата */
export const EFFECT_VARIANT_PROMPT_LABELS = {
  titlePrefix: '«',
  titleSuffix: '»: какой вариант?',
  confirm: MODAL_BUTTON_LABELS.apply,
  cancel: MODAL_BUTTON_LABELS.cancel,
  chatSeparator: ': ',
  chatJoiner: ', ',
} as const;

/** Строка чата о броске на шанс срабатывания, о котором спрашивают владельца */
export const TRIGGER_CHANCE_CHAT_LABELS = {
  prefix: ': шанс ',
  middle: ' %, выпало ',
  holds: ' — сработало',
  missed: ' — не сработало',
} as const;

/** Приставка ключа плашки выбора типа урона (`@dmg.choice(…)`) */
export const DAMAGE_TYPE_CHOICE_MODAL_KEY_PREFIX = 'damage-type-choice';

/** Подписи выбора типа урона перед броском и строки чата */
export const DAMAGE_TYPE_CHOICE_PROMPT_LABELS = {
  /** Группа вопроса; при нескольких списках дописывается номер */
  group: 'Тип урона',
  groupNumberSeparator: ' ',
  /** Строка чата: «Цветной шарик: тип урона — Огненный» */
  chatSeparator: ': тип урона — ',
  chatJoiner: ', ',
  /** Пометка выпавшего случайно типа */
  randomSuffix: ' (случайно)',
} as const;

/** Подписи выбора вида атаки в окне броска и подписи броска */
export const ATTACK_KIND_PROMPT_LABELS = {
  /** Подпись переключателя */
  group: 'Вид атаки',
  /** Пояснение под переключателем, когда второй вид погашен */
  byDistanceHint: 'Другим видом цель не достать',
  /** Подпись броска в чате: «Метательное копьё: бросок (дальнобойная атака)» */
  chatSeparator: ': ',
  /** Пометка вида, выбранного расстоянием — другим цель не достать */
  byDistanceSuffix: ' — по расстоянию до цели',
} as const;

/** Подписи выбора хвата универсального оружия в окне броска */
export const WEAPON_GRIP_PROMPT_LABELS = {
  /** Подпись переключателя */
  group: 'Хват',
} as const;

/** Подписи выбора варианта безоружного удара в окне броска */
export const UNARMED_STRIKE_MODE_PROMPT_LABELS = {
  /** Подпись переключателя варианта */
  group: 'Вариант удара',
  /** Подпись переключателя исхода толчка */
  shoveGroup: 'При провале',
  /** Пояснение под переключателем: что делает выбранный вариант */
  hints: {
    damage: 'Бросок атаки и урон',
    grapple:
      'Без броска атаки: цель — спасбросок Силы или Ловкости, провал — «Схвачен»',
    shove:
      'Без броска атаки: цель — спасбросок Силы или Ловкости, провал — исход ниже',
  },
} as const;

/** Приставка ключа плашки выбора цели */
export const EFFECT_TARGET_MODAL_KEY_PREFIX = 'effect-target';

/** С какого числа кандидатов плашка выбора цели показывает поиск */
export const CHOICE_SEARCH_THRESHOLD = 8;

/** Вид кнопки кандидата в плашке выбора: отмеченный и нет */
export const TARGET_CANDIDATE_BUTTON = {
  chosen: { color: 'primary', variant: 'solid', icon: 'tabler:check' },
  idle: { color: 'neutral', variant: 'ghost', icon: 'tabler:point' },
} as const;

/** Подписи плашки выбора цели */
export const EFFECT_TARGET_PROMPT_LABELS = {
  titleFallback: 'Выберите цель',
  titleSeparator: ': ',
  countPrefix: 'Выбрано ',
  countJoiner: ' из ',
  confirm: MODAL_BUTTON_LABELS.apply,
  decline: 'Отказаться',
  cancel: MODAL_BUTTON_LABELS.cancel,
  hpPrefix: ' (',
  hpJoiner: '/',
  hpSuffix: ')',
  search: 'Поиск',
  searchEmpty: 'Никто не подходит',
} as const;

/** Как выбирается вариант группы */
export const EFFECT_VARIANT_PICK_LABELS: Record<EffectVariantPick, string> = {
  choose: 'Выбирает бросающий',
  random: 'Случайно',
  multi: 'Бросающий выбирает один или несколько',
};

/** Подписи сворачиваемого раздела «Описание» */
export const EFFECT_DESCRIPTION_LABELS = {
  title: 'Описание',
  placeholder: 'Коротко для подсказки и списка эффектов',
  fillFromSummary: 'Взять из сводки',
  fillFromSummaryHint: 'Заменить описание фразой из сводки сверху',
} as const;

/** Подписи настройки приоритета модификаторов */
export const EFFECT_ADVANCED_LABELS = {
  priorityField: 'Приоритет у модификаторов',
  priorityFieldHint:
    'Порядок, в котором применяются модификаторы. Строки, где приоритет уже '
    + 'задан, показывают его всегда.',
} as const;

/** Размеры окна библиотеки подсказок эффекта */
export const EFFECT_TEMPLATES_MODAL_SIZE = {
  width: 460,
  height: 560,
  minWidth: 300,
  minHeight: 400,
} as const;

/** Вид кнопки раздела в библиотеке подсказок: выбранный и нет */
export const SUGGESTION_SECTION_BUTTON = {
  active: { color: 'primary', variant: 'soft' },
  idle: { color: 'neutral', variant: 'ghost' },
} as const;

/** Ключи окон библиотек подсказок в менеджере окон хоста */
export const EFFECT_TEMPLATES_MODAL_IDS = {
  key: 'effect-key-templates-modal',
  value: 'effect-value-templates-modal',
  flag: 'effect-flag-templates-modal',
  condition: 'effect-condition-templates-modal',
} as const;

/**
 * Подписи библиотек шаблонов активного эффекта. Окно у всех четырёх одно:
 * поиск сверху, список подсказок под ним — расходиться должны только слова,
 * которыми оно называет своё содержимое.
 *
 * Заголовки берутся у кнопок формы, которые эти окна открывают: одна и та же
 * библиотека не может называться по-разному в кнопке и в шапке.
 */
export const ACTIVE_EFFECT_TEMPLATES_LABELS = {
  keyTitle: EFFECT_CHANGE_ROW_LABELS.keyLibrary,
  keySearchPlaceholder: 'Поиск по атрибутам...',
  keyEmpty: 'Атрибуты не найдены',
  valueTitle: EFFECT_CHANGE_ROW_LABELS.valueLibrary,
  valueSearchPlaceholder: 'Поиск по значениям...',
  valueEmpty: 'Значения не найдены',
  flagTitle: 'Поиск особых правил',
  flagSearchPlaceholder: 'Поиск по правилам...',
  flagEmpty: 'Правила не найдены',
  conditionTitle: EFFECT_CHANGE_ROW_LABELS.conditionLibrary,
  conditionSearchPlaceholder: 'Поиск по шаблонам...',
  conditionEmpty: 'Шаблоны не найдены',
  /** Кнопка «все разделы» над списком */
  allSections: 'Все',
} as const;

/** Подписи применения эффектов, предметов и боеприпасов */
export const EFFECT_USE_LABELS = {
  use: 'Использовать',
  apply: 'Применить',
  applyHint: 'Наложить эффект: на себя или на выбранную цель',
  noUsesTitle: 'Нечего применить',
  noUsesText: 'Заряды или количество кончились.',
  noCounterTitle: 'Не хватает ресурса',
  /** Заголовок отказа: трата хода под запретом */
  blockedTitle: 'Нельзя применить',
  /** Разделитель названия эффекта и навыка в окне проверки для Сл */
  skillDcTitleSeparator: ' — проверка для Сл: ',
  /** Кнопка броска проверки, итог которой станет Сл */
  skillDcRollButton: 'Бросить проверку',
  noCounterPrefix: 'Ресурс «',
  noCounterSuffix: '» исчерпан.',
  /** Отказ удара: у оружия с боеприпасами их нет */
  noAmmunition: 'Нет боеприпасов.',
  /** Отказ удара: заряды или количество оружия кончились */
  depleted: 'Закончились.',
  /** Подпись кнопки применения на панели быстрого доступа */
  hotbarPrefix: 'Использовать: ',
} as const;

/** Приставка ключа плашки «На кого применить» */
export const EFFECT_USE_TARGET_MODAL_KEY_PREFIX = 'effect-use-target';

/** Иконки плашки «На кого применить»: шапка и предупреждение «далеко» */
export const EFFECT_USE_TARGET_ICONS = {
  header: 'tabler:hand-finger',
  far: 'tabler:alert-triangle',
} as const;

/** Подписи выбора получателя при применении предмета или эффекта */
export const EFFECT_USE_TARGET_LABELS = {
  prompt: 'На кого применить?',
  titleSeparator: EFFECT_TARGET_PROMPT_LABELS.titleSeparator,
  mapHint: 'Щёлкните по фишке на карте. Правая кнопка снимает выбор.',
  pickHint: 'Никто не выбран',
  distancePrefix: ' — ',
  farTitle: 'Далеко',
  farText: 'Дальше касания применить можно только с разрешения ведущего.',
  apply: MODAL_BUTTON_LABELS.apply,
  askGm: 'Спросить ведущего',
  cancel: MODAL_BUTTON_LABELS.cancel,
  noTargetTitle: 'Нет цели',
  noTargetText: 'Эффект ложится на цель — сначала выберите её.',
  movedAwayTitle: 'Цель пропала',
  movedAwayText: 'Выбранной фишки больше нет на сцене.',
} as const;

/**
 * Вопрос ведущему о применении дальше касания:
 * «Эльф хочет применить «Зелье лечения» к Гоблину: до цели 15 фт, касанием —
 * 5 фт.»
 */
export const EFFECT_USE_GM_QUESTION_PARTS = {
  wantsToApply: ' хочет применить «',
  toTarget: '» к ',
  distancePrefix: ': до цели ',
  reachPrefix: ', касанием — ',
  end: '.',
  unitSeparator: ' ',
} as const;

/** Что видит просящий, когда ведущий не разрешил */
export const EFFECT_USE_GM_VERDICT_TOASTS = {
  denied: {
    title: 'Ведущий не разрешил',
    description: 'Предмет не потрачен.',
  },
  noGameMaster: {
    title: 'Ведущего нет в сети',
    description: 'Спросить некого — подойдите ближе.',
  },
  unanswered: {
    title: 'Ведущий не ответил',
    description: 'Предмет не потрачен — попробуйте ещё раз.',
  },
} as const;

/** Сколько получателей у применения предмета или эффекта: один */
export const EFFECT_USE_TARGET_COUNT = 1;

/** Приставка ключа окна броска «вырваться»: дальше идёт идентификатор эффекта */
export const EFFECT_ESCAPE_MODAL_KEY_PREFIX = 'effect-escape:';

/** Имя плашки «вырваться»: Сл словами и навыки кнопками в одну строку */
export const EFFECT_ESCAPE_PROMPT_MODAL = 'EffectEscapePromptModal';

/** Подписи действия «вырваться» на вкладке «Эффекты» */
export const EFFECT_ESCAPE_LABELS = {
  /** Разделитель подписи и имени носителя */
  titleSeparator: ' — ',
  /** Подпись кнопки броска в окне костей */
  rollButton: 'Бросить проверку',
  /** Подсказка кнопки на строке эффекта */
  hint: 'Действие, снимающее эффект',
  /** Приставка причины, по которой кнопка не действует */
  unavailablePrefix: 'Нельзя вырваться: ',
} as const;

/** Подписи ступеней эффекта на вкладке «Эффекты» */
export const EFFECT_STAGE_LABELS = {
  /** Подсказка кнопки перевода на следующую ступень */
  advanceHint: 'Перевести эффект на следующую ступень',
} as const;

/** Подписи зарядов эффекта в списке эффектов листа */
export const EFFECT_CHARGES_LABELS = {
  /** Приставка перед «осталось/всего» */
  title: 'Заряды:',
  /** Разделитель «осталось» и «всего» */
  separator: '/',
} as const;

/** Подписи действия при действующем заклинании */
export const EFFECT_ACTIVE_ACTION_LABELS = {
  /** Подпись кнопки */
  run: 'Действие',
  /** Подсказка кнопки */
  hint: 'Выполнить действие действующего заклинания',
  /** Разделитель подписи и цены: «Действие · Бонусное действие» */
  costSeparator: ' · ',
} as const;

/** Подпись числа отметок-счётчика у имени эффекта: «Лихорадка: провал ×2» */
export const EFFECT_TAG_STACKS_LABELS = {
  /** Между именем и числом ступеней */
  separator: ' ×',
  /** С какого числа ступеней число показывается: одна отметка — просто имя */
  minShown: 2,
} as const;

/** Подписи плашки вопроса человеку */
export const EFFECT_QUESTION_PROMPT_LABELS = {
  /** Заголовок без названия источника */
  titleFallback: 'Вопрос',
  /** Разделитель источника и заголовка */
  titleSeparator: ' — ',
  /** Приставка строки «что случится по согласию» */
  summaryPrefix: 'По согласию: ',
  /** Подсказка кнопки закрытия */
  cancel: 'Закрыть без ответа',
} as const;

/**
 * Ответ на вопрос по чужому запросу — строкой в чат: «Разрешение:
 * продолжительный отдых — Разрешить». Видят ответивший, просивший и мастер
 * (`ChatSendOptions.audienceUserIds`, VTTG 0.9.745).
 */
export const REQUEST_ANSWER_CHAT = {
  /** Подпись запроса, когда просивший не дал свою */
  untitled: 'Запрос',
  /** Между подписью запроса и ответом */
  answerSeparator: ' — ',
  /** Между именами выбранных целей */
  namesSeparator: ', ',
  /** Цель выбрать отказались */
  noTargets: 'без цели',
} as const;

/**
 * Карточки центра запросов ядра (VTTG 0.9.744): вопрос и выбор целей по ЧУЖОМУ
 * запросу система не рисует сама, а отдаёт ядру данными через `reply.present`.
 */
export const REQUEST_CARD = {
  /** Иконка вопроса: согласие ведущего, срабатывание, «провал в успех» */
  questionIcon: 'tabler:help-circle',
  /** Иконка выбора целей */
  targetIcon: 'tabler:target',
  /** Ключ кнопки подтверждения выбора целей */
  confirmActionId: 'confirm',
  /** Ключ кнопки добровольного отказа от выбора */
  declineActionId: 'decline',
  /** Подпись подтверждения выбора */
  confirmLabel: 'Подтвердить',
  /** Подпись добровольного отказа (выбор необязателен) */
  declineLabel: EFFECT_TARGET_PROMPT_LABELS.decline,
  /** Вопрос карточки выбора целей: «Выберите целей: до 2» */
  targetTextPrefix: 'Выберите целей: до ',
  /** Пояснение кандидата с хитами: «Хиты 7/12» */
  hpHintPrefix: 'Хиты ',
  hpHintJoiner: '/',
} as const;

/**
 * Карточка спасброска по чужому запросу в центре запросов: одна на цель,
 * «Бросить» и «Отказаться», а при нескольких целях — ещё «бросить за всех».
 * Сам запрос сразу открывает окно броска; карточка — на случай, если окно
 * спрятали
 */
export const SAVE_REQUEST_CARD = {
  /** Иконка карточки спасброска */
  icon: 'tabler:shield-half',
  /** Ключ кнопки «бросить» (открывает окно броска) */
  rollActionId: 'roll',
  /** Ключ «отказаться» */
  declineActionId: 'decline',
  /** Ключ «бросить за всех оставшихся» */
  rollAllActionId: 'rollAll',
  /** Подпись «бросить» */
  rollLabel: 'Бросить',
  /** Подпись «отказаться» */
  declineLabel: 'Отказаться',
  /** Подпись «бросить за всех» — дальше число целей */
  rollAllLabelPrefix: 'Бросить за всех: ',
  /** Пояснения кнопок */
  rollHint: 'Открыть окно спасброска',
  declineHint: 'Спасбросок не делается: с этой целью ничего не происходит',
  rollAllHint: 'Бросить автоматически за все цели, что ещё ждут',
} as const;

/** Подписи раздела «Ступени» окна эффекта */
export const EFFECT_STAGES_SECTION_LABELS = {
  title: 'Ступени',
  hint:
    'Каждая ступень несёт свои модификаторы и флаги. Переводит на следующую '
    + 'человек — кнопкой на листе или действием срабатывания.',
  /** Приставка номера ступени — и в заголовке, и в подписи новой ступени */
  stagePrefix: 'Ступень ',
  add: 'Ступень',
  remove: 'Убрать ступень',
} as const;

/** Подписи раздела «Действие, снимающее эффект» */
export const EFFECT_ESCAPE_SECTION_LABELS = {
  toggle: 'Из эффекта можно вырваться',
  hint: 'На листе у эффекта появится кнопка действия',
  actor: 'Кто действует',
  outcome: 'Успех',
  checkToggle: 'С проверкой',
  skill: 'Навык',
  dc: 'Сл',
} as const;
