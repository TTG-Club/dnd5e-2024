/**
 * Константы системы заклинаний D&D 5.5e (PHB 2024)
 *
 * Содержит локализованные лейблы школ магии, времени сотворения,
 * длительности, форм областей и утилиты маппинга.
 */

import type { DistanceUnit, MeasurementTemplateType } from '@vtt/shared';

// ── Понятия заклинаний D&D ───────────────────────────────────
// Свои объявления системы. Форма совпадает с прежней формой ядра: область
// заклинания система отдаёт ядру для шаблона на сцене, и она должна проходить
// проверку типов ядра.

/** Способ доставки заклинания: дальнобойное, рукопашное, на себя, касанием, в пределах видимости или никак */
export type SpellDeliveryType =
  'ranged' | 'melee' | 'self' | 'touch' | 'sight' | 'none';

/** Тип цели заклинания */
export type SpellTargetType =
  'creature' | 'object' | 'point' | 'self' | 'area' | 'none';

/** Форма области заклинания (совпадает с формой шаблона ядра на 2D-сцене) */
export type SpellAreaShape = MeasurementTemplateType;

/** Школа магии D&D 5.5e */
export type SpellSchool =
  | 'abjuration'
  | 'conjuration'
  | 'divination'
  | 'enchantment'
  | 'evocation'
  | 'illusion'
  | 'necromancy'
  | 'transmutation';

/** Время сотворения */
export type SpellCastingTimeUnit =
  | 'action'
  | 'bonus-action'
  | 'bonus-action-after-hit'
  | 'reaction'
  | 'minute'
  | 'hour';

/** Единица длительности заклинания */
export type SpellDurationUnit =
  | 'instantaneous'
  | 'round'
  | 'minute'
  | 'hour'
  | 'day'
  | 'special'
  | 'until-dispelled';

/** Тип спасброска */
export type SpellSaveType =
  | 'none'
  | 'strength'
  | 'dexterity'
  | 'constitution'
  | 'intelligence'
  | 'wisdom'
  | 'charisma';

/** Компоненты заклинания */
export interface SpellComponents {
  /** Вербальный (V) */
  verbal: boolean;
  /** Соматический (S) */
  somatic: boolean;
  /** Материальный (M) */
  material: boolean;
  /** Описание материального компонента (если material === true) */
  materialDescription?: string;
  /** Стоимость материального компонента (в зм, 0 = бесплатный) */
  materialCost?: number;
  /** Расходуется ли материальный компонент */
  materialConsumed?: boolean;
}

/** Компонент заклинания: вербальный, соматический, материальный */
export type SpellComponentKey = 'verbal' | 'somatic' | 'material';

/** Компоненты в порядке показа — как в книге: В, С, М */
export const SPELL_COMPONENT_KEYS: readonly SpellComponentKey[] = [
  'verbal',
  'somatic',
  'material',
];

/** Компоненты одной буквой — для значков строки листа и карточки чата */
export const SPELL_COMPONENT_SHORT_LABELS: Record<SpellComponentKey, string> = {
  verbal: 'В',
  somatic: 'С',
  material: 'М',
};

/**
 * Что за фигура стоит за кругом. Сайт отдаёт кругом и сферу, и цилиндр, и
 * эманацию: другой круглой формы старый VTTG не рисует.
 */
export type SpellAreaFigure = 'sphere' | 'cylinder' | 'emanation';

/** Область воздействия заклинания */
export interface SpellAreaOfEffect {
  /** Форма области (совпадает с формой шаблона ядра) */
  shape: SpellAreaShape;
  /** Фигура у формы `circle`; нет — неизвестна (запись до этого поля) */
  figure?: SpellAreaFigure;
  /** Размер (радиус для circle/sphere, длина для cone/ray/line) */
  size: number;
  /** Ширина (для ray/line) */
  width?: number;
  /**
   * Высота: у цилиндра, у стены (`ray`) и у куба, если она не равна стороне
   * (`0` — только по земле). Нет — у куба это его сторона, у прочих неизвестна
   */
  height?: number;
  /** Единица измерения */
  unit: DistanceUnit;
  /** Можно ли менять размер при размещении шаблона */
  resizable?: boolean;
}

/** Масштабирование заклинания при усилении */
export interface SpellScaling {
  /** Формула дополнительного урона за круг усиления (напр. "1к6") */
  additionalDice?: string;
  /** Дополнительное количество целей/снарядов за круг усиления (напр. 1 для Волшебной стрелы) */
  additionalTargets?: number;
  /**
   * На сколько растёт размер области (`SpellAreaOfEffect.size`, в её единицах —
   * обычно футы) за каждый круг ячейки выше базового: «Туманное облако» —
   * радиус +20 фт за круг. Размер шаблона при касте считает система; нет
   * поля — область от круга не растёт.
   */
  additionalAreaSize?: number;
  /** Описание усиления (текстовое, для описания в UI) */
  description?: string;
}

// ── Школы магии ──────────────────────────────────────────────

/** Локализованные названия школ магии */
export const SPELL_SCHOOL_LABELS: Record<SpellSchool, string> = {
  abjuration: 'Ограждение',
  conjuration: 'Вызов',
  divination: 'Прорицание',
  enchantment: 'Очарование',
  evocation: 'Воплощение',
  illusion: 'Иллюзия',
  necromancy: 'Некромантия',
  transmutation: 'Преобразование',
};

/** Школы магии в порядке показа */
export const SPELL_SCHOOL_KEYS: readonly SpellSchool[] = [
  'abjuration',
  'conjuration',
  'divination',
  'enchantment',
  'evocation',
  'illusion',
  'necromancy',
  'transmutation',
];

/** Школы магии для UI-селектов */
export const SPELL_SCHOOL_OPTIONS: ReadonlyArray<{
  value: SpellSchool;
  label: string;
}> = SPELL_SCHOOL_KEYS.map((value) => ({
  value,
  label: SPELL_SCHOOL_LABELS[value],
}));

// ── Время сотворения ─────────────────────────────────────────

/** Локализованные названия единиц времени сотворения */
export const CASTING_TIME_LABELS: Record<SpellCastingTimeUnit, string> = {
  'action': 'Действие',
  'bonus-action': 'Бонусное действие',
  'bonus-action-after-hit':
    'Бонусное действие, которое вы совершаете сразу после попадания по существу рукопашным оружием или безоружным ударом.',
  'reaction': 'Реакция',
  'minute': 'Минута',
  'hour': 'Час',
};

/** Единицы времени сотворения в порядке показа */
const CASTING_TIME_KEYS: readonly SpellCastingTimeUnit[] = [
  'action',
  'bonus-action',
  'bonus-action-after-hit',
  'reaction',
  'minute',
  'hour',
];

/**
 * «Ритуал» в фильтре времени накладывания у выбора заклинания черты.
 *
 * Не единица времени, а признак самого заклинания ({@link Spell.ritual}): «Ритуальный
 * заклинатель» берёт только ритуалы. Ключ живёт рядом с единицами времени, потому что
 * стоит в том же поле фильтра и разбирается вместе с ними.
 */
export const RITUAL_CASTING_TIME = 'ritual';

/** Единицы времени сотворения для UI-селектов */
export const CASTING_TIME_OPTIONS: ReadonlyArray<{
  value: SpellCastingTimeUnit;
  label: string;
}> = CASTING_TIME_KEYS.map((value) => ({
  value,
  label: CASTING_TIME_LABELS[value],
}));

/** Время «бонусное действие» — то, под которым отбирают все бонусные заклинания */
const BONUS_ACTION_CASTING_TIME: Extract<SpellCastingTimeUnit, 'bonus-action'> =
  'bonus-action';

/**
 * Единицы времени, которые оплачиваются бонусным действием. «Сразу после
 * попадания» (кары паладина) — то же бонусное действие, только с условием,
 * поэтому стоит здесь же.
 */
const BONUS_ACTION_CASTING_TIMES: ReadonlySet<string> =
  new Set<SpellCastingTimeUnit>([
    BONUS_ACTION_CASTING_TIME,
    'bonus-action-after-hit',
  ]);

/**
 * Накладывается ли заклинание бонусным действием — обычным или «сразу после
 * попадания». Обратное неверно: обычное бонусное действие «после попадания» не
 * считается (это решает `isAfterHitSpell`).
 *
 * @param unit - единица времени накладывания; нет — `false`
 * @returns `true` для бонусного действия любого вида
 */
export function isBonusActionCastingTime(unit: string | undefined): boolean {
  return unit !== undefined && BONUS_ACTION_CASTING_TIMES.has(unit);
}

/**
 * Подходит ли время накладывания заклинания под искомое при отборе: совпадает
 * точно, а под «бонусное действие» подходит и «сразу после попадания» — его
 * оплачивают тем же бонусным действием. Искомое «после попадания» остаётся
 * точным и обычных бонусных заклинаний не берёт.
 *
 * @param unit - время накладывания заклинания
 * @param wanted - искомое время (ключ фильтра)
 * @returns `true`, если заклинание проходит отбор по времени
 */
export function matchesCastingTimeUnit(
  unit: SpellCastingTimeUnit,
  wanted: string,
): boolean {
  if (unit === wanted) {
    return true;
  }

  return wanted === BONUS_ACTION_CASTING_TIME && isBonusActionCastingTime(unit);
}

// ── Длительность ─────────────────────────────────────────────

/** Локализованные названия единиц длительности */
export const DURATION_UNIT_LABELS: Record<SpellDurationUnit, string> = {
  'instantaneous': 'Мгновенное',
  'round': 'Раунд',
  'minute': 'Минута',
  'hour': 'Час',
  'day': 'День',
  'special': 'Особая',
  'until-dispelled': 'Пока не рассеется',
};

/** Единицы длительности в порядке показа */
const DURATION_UNIT_KEYS: readonly SpellDurationUnit[] = [
  'instantaneous',
  'round',
  'minute',
  'hour',
  'day',
  'special',
  'until-dispelled',
];

/** Единицы длительности для UI-селектов */
export const DURATION_UNIT_OPTIONS: ReadonlyArray<{
  value: SpellDurationUnit;
  label: string;
}> = DURATION_UNIT_KEYS.map((value) => ({
  value,
  label: DURATION_UNIT_LABELS[value],
}));

// ── Тип цели ─────────────────────────────────────────────────

/** Локализованные названия типов целей */
export const TARGET_TYPE_LABELS: Record<SpellTargetType, string> = {
  creature: 'Существо',
  object: 'Предмет',
  point: 'Точка',
  self: 'На себя',
  area: 'Область',
  none: 'Нет цели',
};

/** Типы целей в порядке показа */
const TARGET_TYPE_KEYS: readonly SpellTargetType[] = [
  'creature',
  'object',
  'point',
  'self',
  'area',
  'none',
];

/** Типы целей для UI-селектов */
export const TARGET_TYPE_OPTIONS: ReadonlyArray<{
  value: SpellTargetType;
  label: string;
}> = TARGET_TYPE_KEYS.map((value) => ({
  value,
  label: TARGET_TYPE_LABELS[value],
}));

// ── Распределение снарядов по целям ──────────────────────────

/**
 * Режимы распределения снарядов для UI-радио. Значение `'any'` — форменный
 * дефолт «свободно», в `Spell.projectiles.targetDistribution` НЕ пишется
 * (поле остаётся пустым).
 */
export const PROJECTILE_DISTRIBUTION_OPTIONS = [
  {
    value: 'any' as const,
    label: 'Свободно',
    description: 'В одну цель или в несколько — решается при касте',
  },
  {
    value: 'single' as const,
    label: 'Только одна цель',
    description: 'Выбирается одна цель, все снаряды летят в неё',
  },
  {
    value: 'distinct' as const,
    label: 'Каждый снаряд в свою цель',
    description: 'Нельзя направить два снаряда в одну цель',
  },
] as const;

// ── Форма области ────────────────────────────────────────────

/** Локализованные названия форм областей */
export const AREA_SHAPE_LABELS: Record<SpellAreaShape, string> = {
  cone: 'Конус',
  circle: 'Сфера',
  ray: 'Линия',
  rect: 'Куб',
  cylinder: 'Цилиндр',
};

/** Формы областей в порядке показа */
const AREA_SHAPE_KEYS: readonly SpellAreaShape[] = [
  'cone',
  'circle',
  'ray',
  'rect',
  'cylinder',
];

/** Формы областей для UI-селектов */
export const AREA_SHAPE_OPTIONS: ReadonlyArray<{
  value: SpellAreaShape;
  label: string;
}> = AREA_SHAPE_KEYS.map((value) => ({
  value,
  label: AREA_SHAPE_LABELS[value],
}));

/** Формы области, размер которых задаётся радиусом (круг, цилиндр) */
const RADIUS_AREA_SHAPES: ReadonlySet<SpellAreaShape> = new Set([
  'circle',
  'cylinder',
]);

/** Формы области, у которых бывает своя высота: цилиндр, стена, куб */
const HEIGHT_AREA_SHAPES: ReadonlySet<SpellAreaShape> = new Set([
  'cylinder',
  'ray',
  'rect',
]);

/** Формы области, требующие отдельного указания ширины (линия, прямоугольник) */
const WIDTH_AREA_SHAPES: ReadonlySet<SpellAreaShape> = new Set(['ray', 'rect']);

/**
 * Использует ли форма области радиус вместо линейного размера стороны.
 *
 * @param shape - форма области
 * @returns `true` для круга и цилиндра
 */
export function isRadiusAreaShape(shape: SpellAreaShape): boolean {
  return RADIUS_AREA_SHAPES.has(shape);
}

/**
 * Подпись поля основного размера области (радиус либо размер стороны).
 *
 * @param shape - форма области
 * @returns локализованная подпись поля
 */
export function getAreaSizeLabel(shape: SpellAreaShape): string {
  return isRadiusAreaShape(shape) ? 'Радиус' : 'Размер';
}

/**
 * Требует ли форма области отдельного указания ширины.
 *
 * @param shape - форма области
 * @returns `true` для линии и прямоугольника
 */
export function areaShapeUsesWidth(shape: SpellAreaShape): boolean {
  return WIDTH_AREA_SHAPES.has(shape);
}

/**
 * Бывает ли у формы области своя высота.
 *
 * @param shape - форма области
 * @returns `true` для цилиндра, линии (стены) и куба
 */
export function areaShapeUsesHeight(shape: SpellAreaShape): boolean {
  return HEIGHT_AREA_SHAPES.has(shape);
}

/**
 * Форма области для показа и правки: цилиндр, пришедший с сайта кругом, —
 * цилиндр.
 *
 * @param area - область записи
 * @returns форма области
 */
export function resolveAreaShape(
  area: Pick<SpellAreaOfEffect, 'shape' | 'figure' | 'height'>,
): SpellAreaShape {
  const isRoundCylinder =
    area.shape === 'circle'
    && (area.figure === 'cylinder' || area.height !== undefined);

  return isRoundCylinder ? 'cylinder' : area.shape;
}

/** Поля области из формы правки */
export interface SpellAreaDraft {
  shape: SpellAreaShape;
  size: number;
  width: number;
  /** Высота; `undefined` — поле пустое */
  height: number | undefined;
  unit: DistanceUnit;
  resizable?: boolean;
}

/**
 * Высота области к сохранению. Ноль что-то значит только у куба — «только по
 * земле»; у цилиндра и стены это незаполненное поле.
 *
 * @param draft - поля формы
 * @returns высота либо `undefined`
 */
function resolveDraftHeight(draft: SpellAreaDraft): number | undefined {
  if (!areaShapeUsesHeight(draft.shape)) {
    return undefined;
  }

  return draft.shape === 'rect' ? draft.height : draft.height || undefined;
}

/**
 * Фигура круга к сохранению. Круг, выбранный в форме, — сфера: так он там и
 * подписан. Запись, у которой фигура неизвестна, остаётся неизвестной, пока
 * форму не сменили: молча назвать её сферой значило бы укоротить цилиндр.
 *
 * @param shape - форма из окна правки
 * @param previous - область записи до правки; нет — запись новая
 * @returns фигура либо `undefined`
 */
function resolveDraftFigure(
  shape: SpellAreaShape,
  previous: SpellAreaOfEffect | undefined,
): SpellAreaFigure | undefined {
  if (shape !== 'circle') {
    return undefined;
  }

  return previous && resolveAreaShape(previous) === 'circle'
    ? previous.figure
    : 'sphere';
}

/**
 * Собирает область из полей формы — одинаково у заклинания и у действия
 * существа: у формы остаются только её поля.
 *
 * @param draft - поля формы
 * @param previous - область записи до правки; нет — запись новая
 * @returns область к сохранению
 */
export function buildAreaOfEffect(
  draft: SpellAreaDraft,
  previous?: SpellAreaOfEffect,
): SpellAreaOfEffect {
  const { shape, size, unit, resizable } = draft;

  const width = areaShapeUsesWidth(shape)
    ? draft.width || undefined
    : undefined;

  const height = resolveDraftHeight(draft);
  const figure = resolveDraftFigure(shape, previous);

  return {
    shape,
    size,
    ...(figure === undefined ? {} : { figure }),
    ...(width === undefined ? {} : { width }),
    ...(height === undefined ? {} : { height }),
    unit,
    ...(resizable === undefined ? {} : { resizable }),
  };
}

// ── Спасбросок ───────────────────────────────────────────────

/** Локализованные названия типов спасбросков */
export const SAVE_TYPE_LABELS: Record<SpellSaveType, string> = {
  none: 'Нет',
  strength: 'Сила',
  dexterity: 'Ловкость',
  constitution: 'Телосложение',
  intelligence: 'Интеллект',
  wisdom: 'Мудрость',
  charisma: 'Харизма',
};

/** Типы спасбросков в порядке показа */
const SAVE_TYPE_KEYS: readonly SpellSaveType[] = [
  'none',
  'strength',
  'dexterity',
  'constitution',
  'intelligence',
  'wisdom',
  'charisma',
];

/** Типы спасбросков для UI-селектов */
export const SAVE_TYPE_OPTIONS: ReadonlyArray<{
  value: SpellSaveType;
  label: string;
}> = SAVE_TYPE_KEYS.map((value) => ({
  value,
  label: SAVE_TYPE_LABELS[value],
}));

// ── Тип совершения ───────────────────────────────────────────

/** Типы совершения для UI-селектов */
export const DELIVERY_TYPE_OPTIONS = [
  { value: 'ranged' as const, label: 'Дальнобойная атака' },
  { value: 'melee' as const, label: 'Рукопашная атака' },
  { value: 'self' as const, label: 'На себя' },
  { value: 'touch' as const, label: 'Касание' },
  { value: 'sight' as const, label: 'Зрение' },
  { value: 'none' as const, label: 'Нет' },
] as const;

// ── Круги заклинаний ─────────────────────────────────────────

/**
 * Круг заговора. Заговоры не занимают ячеек и не требуют подготовки — проверка
 * «это заговор» встречается всюду, где считаются ячейки и подготовка.
 */
export const CANTRIP_SPELL_LEVEL = 0;

/** Круги заклинаний для UI-селектов */
export const SPELL_LEVEL_OPTIONS = [
  { value: 0, label: 'Заговор' },
  { value: 1, label: '1-й круг' },
  { value: 2, label: '2-й круг' },
  { value: 3, label: '3-й круг' },
  { value: 4, label: '4-й круг' },
  { value: 5, label: '5-й круг' },
  { value: 6, label: '6-й круг' },
  { value: 7, label: '7-й круг' },
  { value: 8, label: '8-й круг' },
  { value: 9, label: '9-й круг' },
] as const;

/** Локализованные названия кругов заклинаний (производные от SPELL_LEVEL_OPTIONS) */
export const SPELL_LEVEL_LABELS: Record<number, string> = Object.fromEntries(
  SPELL_LEVEL_OPTIONS.map((option) => [option.value, option.label]),
);

/**
 * Что спасбросок цели делает с уроном источника:
 * - `half` — успех вдвое уменьшает урон;
 * - `none` — успех снимает урон целиком;
 * - `special` — урон полный, исход разбирает ведущий;
 * - `double` — успех ничего не меняет, ПРОВАЛ удваивает урон («Смертельный
 *   удар» Убийцы: спасбросок до записи урона атаки).
 */
export type SaveDamageEffect = 'half' | 'none' | 'special' | 'double';

/** Исход спасброска «провал удваивает урон» */
export const SAVE_EFFECT_DOUBLE: Extract<SaveDamageEffect, 'double'> = 'double';

/** Эффект спасброска для UI */
export const SAVE_EFFECT_OPTIONS = [
  { value: 'half' as const, label: 'Половина урона' },
  { value: 'none' as const, label: 'Нет урона' },
  { value: 'special' as const, label: 'Особый' },
  { value: SAVE_EFFECT_DOUBLE, label: 'Провал — урон удвоен' },
] as const;

// ── Маппинг форм на шаблоны ─────────────────────────────────

/** Цвета шаблонов по типу урона заклинания */
export const SPELL_DAMAGE_TEMPLATE_COLORS: Record<string, number> = {
  fire: 0xff4400,
  cold: 0x44aaff,
  lightning: 0xffff44,
  thunder: 0x8844ff,
  poison: 0x44ff44,
  acid: 0x88ff00,
  necrotic: 0x884488,
  radiant: 0xffffaa,
  force: 0xbb44ff,
  psychic: 0xff44aa,
  slashing: 0xcccccc,
  piercing: 0xcccccc,
  bludgeoning: 0xcccccc,
};

/** Цвет шаблона по умолчанию (если тип урона неизвестен) */
export const SPELL_TEMPLATE_DEFAULT_COLOR = 0x6644ff;

/**
 * Цвет шаблона области по типу урона; для неизвестного или отсутствующего
 * типа — {@link SPELL_TEMPLATE_DEFAULT_COLOR}.
 *
 * @param damageType - ключ типа урона
 * @returns цвет шаблона (0xRRGGBB)
 */
export function getDamageTemplateColor(damageType: string | undefined): number {
  return (
    SPELL_DAMAGE_TEMPLATE_COLORS[damageType ?? '']
    ?? SPELL_TEMPLATE_DEFAULT_COLOR
  );
}
