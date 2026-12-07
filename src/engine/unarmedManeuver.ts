/**
 * Захват и толчок — варианты безоружного удара (правила 2024).
 *
 * Безоружный удар бьёт на выбор: «Урон», «Захват» или «Толчок». У захвата и
 * толчка броска атаки нет: цель совершает спасбросок Силы или Ловкости (на
 * свой выбор — система берёт лучший, `saveAbilityChoice.ts`) против Сл 8 +
 * модификатор характеристики удара + бонус мастерства. Провал захвата —
 * состояние «Схвачен», чей источник — бьющий (выход из него — тем же блоком
 * «вырваться», что у состояния, и против той же Сл). Провал толчка — на выбор
 * бьющего «Ничком» либо толчок на 5 футов действием «Переместить» (фишку
 * ставит ядро).
 *
 * Своего пути у приёма нет: эффект на цель со спасброском идёт тем же
 * оркестратором, что эффект оружия или заклинания. Кода под класс тоже нет —
 * характеристику удара выбирают замены оружия («Боевые искусства» дают
 * лучшую из Силы и Ловкости, и она же идёт в Сл).
 *
 * @module system/dnd/unarmedManeuver
 */

import type {
  ActiveEffect,
  EffectEscape,
  EffectSave,
  ResolvedActorStats,
} from './activeEffectTypes.js';
import type { DnDGameItem, DnDSceneEntity } from './dndEntities.js';
import type { EffectTrigger } from './effectTriggerTypes.js';
import type { CreatureSize } from './types.js';

import { generateId } from '@vtt/shared';

import {
  calculateAbilityModifier,
  getEntityProficiencyBonus,
  resolveWeaponAttackAbility,
} from './calculations.js';
import {
  GRAPPLED_CONDITION_KEY,
  PRONE_CONDITION_KEY,
} from './conditionKeys.js';
import { buildConditionActiveEffect } from './conditionTemplates.js';
import {
  CREATURE_SIZE_LABELS,
  CREATURE_SIZES,
  isCreatureSize,
  SPELL_SAVE_DC_BASE,
} from './consts.js';
import { cloneEntityData } from './dataClone.js';
import { SOURCE_SAVE_DC } from './effectSchemaParts.js';

/** Варианты безоружного удара по порядку кнопок */
export const UNARMED_STRIKE_MODES = ['damage', 'grapple', 'shove'] as const;

/** Вариант безоружного удара: урон, захват или толчок */
export type UnarmedStrikeMode = (typeof UNARMED_STRIKE_MODES)[number];

/** Вариант удара, пока бьющий не выбрал другой: урон */
export const DEFAULT_UNARMED_STRIKE_MODE: UnarmedStrikeMode = 'damage';

/** Приём безоружного удара: вариант без броска атаки и урона */
export type UnarmedManeuver = Exclude<UnarmedStrikeMode, 'damage'>;

/** Исходы толчка на выбор бьющего */
export const SHOVE_OUTCOMES = ['prone', 'push'] as const;

/** Исход толчка: сбить с ног или отодвинуть */
export type ShoveOutcome = (typeof SHOVE_OUTCOMES)[number];

/** Исход толчка, пока бьющий не выбрал другой: «Ничком» */
export const DEFAULT_SHOVE_OUTCOME: ShoveOutcome = 'prone';

/** На сколько футов отталкивает толчок */
export const SHOVE_PUSH_FEET = 5;

/**
 * На сколько размеров цель может быть крупнее бьющего: «не более чем на один
 * размер больше вас»
 */
export const UNARMED_MANEUVER_MAX_SIZE_GAP = 1;

/** Названия вариантов удара: кнопки окна броска и запись в чате */
export const UNARMED_STRIKE_MODE_LABELS: Record<UnarmedStrikeMode, string> = {
  damage: 'Урон',
  grapple: 'Захват',
  shove: 'Толчок',
};

/** Исходы толчка подписями */
export const SHOVE_OUTCOME_LABELS: Record<ShoveOutcome, string> = {
  prone: 'Сбить с ног',
  push: 'Оттолкнуть на 5 фт',
};

/** Варианты удара строками — для сверки с выбором окна */
const UNARMED_STRIKE_MODE_VALUES: readonly string[] = UNARMED_STRIKE_MODES;

/** Исходы толчка строками — для сверки с выбором окна */
const SHOVE_OUTCOME_VALUES: readonly string[] = SHOVE_OUTCOMES;

/**
 * Спасбросок приёма: Сила или Ловкость на выбор цели. Сл 0 — Сл источника:
 * её подставляет путь наложения из {@link resolveUnarmedManeuverDc}, и та же
 * Сл ложится в «вырваться» у захвата.
 */
const UNARMED_MANEUVER_SAVE: EffectSave = {
  ability: 'strength',
  altAbilities: ['dexterity'],
  dc: SOURCE_SAVE_DC,
  onSuccess: 'negate',
};

/** Источник эффекта приёма: умение бьющего, а не состояние с листа */
const MANEUVER_EFFECT_ORIGIN = 'feature';

/** Описания эффектов приёмов в листе цели */
const UNARMED_MANEUVER_DESCRIPTIONS = {
  grapple:
    'Схвачен безоружным ударом. Вырваться — действием, проверкой Силы '
    + '(Атлетика) или Ловкости (Акробатика) против Сл захвата.',
  prone: 'Сбит с ног толчком безоружного удара.',
  push: 'Оттолкнут толчком безоружного удара.',
} as const;

/**
 * Вариант ли это безоружного удара.
 *
 * @param value - строка из выбора в окне
 * @returns `true` для известного варианта
 */
export function isUnarmedStrikeMode(value: string): value is UnarmedStrikeMode {
  return UNARMED_STRIKE_MODE_VALUES.includes(value);
}

/**
 * Исход ли это толчка.
 *
 * @param value - строка из выбора в окне
 * @returns `true` для известного исхода
 */
export function isShoveOutcome(value: string): value is ShoveOutcome {
  return SHOVE_OUTCOME_VALUES.includes(value);
}

/**
 * Приём ли это — вариант без броска атаки.
 *
 * @param mode - вариант удара
 * @returns `true` у захвата и толчка
 */
export function isUnarmedManeuver(
  mode: UnarmedStrikeMode,
): mode is UnarmedManeuver {
  return mode !== 'damage';
}

/**
 * Сл спасброска захвата и толчка: 8 + модификатор характеристики удара +
 * бонус мастерства.
 *
 * Характеристика — та же, которой идёт атака удара: замены оружия («лучшая из
 * Силы и Ловкости» у «Боевых искусств») меняют и её. Свои бонусы атаки и
 * бонусы эффектов к атаке в Сл не входят — правило называет только
 * характеристику и мастерство.
 *
 * @param entity - кто бьёт
 * @param weapon - оружие безоружного удара сущности
 * @param stats - итоговые статы сущности (нет — по записи листа)
 * @returns сложность спасброска
 */
export function resolveUnarmedManeuverDc(
  entity: DnDSceneEntity,
  weapon: DnDGameItem,
  stats?: ResolvedActorStats,
): number {
  const ability = resolveWeaponAttackAbility(entity, weapon, stats);
  const score = stats?.abilities[ability] ?? entity.system.abilities[ability];

  const proficiency =
    stats?.proficiencyBonus ?? getEntityProficiencyBonus(entity);

  return SPELL_SAVE_DC_BASE + calculateAbilityModifier(score) + proficiency;
}

/**
 * Размер сущности, если он записан. Запись без размера или с незнакомым —
 * размер неизвестен: проверку размера тогда не делают, а не считают
 * существо Средним.
 *
 * @param entity - сущность
 * @returns размер либо `undefined`
 */
function readKnownSize(entity: DnDSceneEntity): CreatureSize | undefined {
  const raw: unknown = entity.system.size;

  if (typeof raw !== 'string') {
    return undefined;
  }

  const normalized = raw.trim().toLowerCase();

  return isCreatureSize(normalized) ? normalized : undefined;
}

/** Причины отказа приёма */
export const UNARMED_MANEUVER_REFUSALS = {
  tooLarge: (maneuver: string, targetSize: string): string =>
    `${maneuver}: цель слишком велика (${targetSize.toLowerCase()}) — можно `
    + 'схватить или толкнуть существо не более чем на один размер крупнее вас',
  noTarget: (maneuver: string): string =>
    `${maneuver}: выберите цель — приём совершают против одного существа`,
} as const;

/**
 * Почему приём нельзя совершить против этой цели: она больше бьющего более
 * чем на один размер. Размер хоть одной стороны не записан — не проверяется.
 *
 * @param maneuver - приём
 * @param attacker - кто бьёт
 * @param target - цель
 * @returns причина отказа либо `undefined`, если приём возможен
 */
export function findUnarmedManeuverSizeRefusal(
  maneuver: UnarmedManeuver,
  attacker: DnDSceneEntity,
  target: DnDSceneEntity,
): string | undefined {
  const attackerSize = readKnownSize(attacker);
  const targetSize = readKnownSize(target);

  if (!attackerSize || !targetSize) {
    return undefined;
  }

  const gap =
    CREATURE_SIZES.indexOf(targetSize) - CREATURE_SIZES.indexOf(attackerSize);

  return gap > UNARMED_MANEUVER_MAX_SIZE_GAP
    ? UNARMED_MANEUVER_REFUSALS.tooLarge(
        UNARMED_STRIKE_MODE_LABELS[maneuver],
        CREATURE_SIZE_LABELS[targetSize],
      )
    : undefined;
}

/**
 * Срабатывание толчка: при наложении отодвинуть цель от бьющего и снять сам
 * эффект — на цели после толчка ничего не висит.
 *
 * @returns срабатывание «При наложении»
 */
function buildShovePushTrigger(): EffectTrigger {
  return {
    id: generateId('trigger'),
    event: 'applied',
    actions: [
      {
        type: 'move',
        kind: 'push',
        distance: SHOVE_PUSH_FEET,
        on: 'always',
      },
      { type: 'removeSelf', on: 'always' },
    ],
  };
}

/** Чем отличаются эффекты приёмов */
interface ManeuverEffectPayload {
  name: string;
  description: string;
  conditionKey?: string;
  triggers?: EffectTrigger[];
}

/**
 * Что кладёт приём на цель при провале спасброска.
 *
 * @param maneuver - приём
 * @param shoveOutcome - исход толчка
 * @returns название, описание и нагрузка эффекта
 */
function describeManeuverPayload(
  maneuver: UnarmedManeuver,
  shoveOutcome: ShoveOutcome,
): ManeuverEffectPayload {
  if (maneuver === 'grapple') {
    return {
      name: UNARMED_STRIKE_MODE_LABELS.grapple,
      description: UNARMED_MANEUVER_DESCRIPTIONS.grapple,
      conditionKey: GRAPPLED_CONDITION_KEY,
    };
  }

  const name = `${UNARMED_STRIKE_MODE_LABELS.shove}: ${SHOVE_OUTCOME_LABELS[shoveOutcome].toLowerCase()}`;

  return shoveOutcome === 'prone'
    ? {
        name,
        description: UNARMED_MANEUVER_DESCRIPTIONS.prone,
        conditionKey: PRONE_CONDITION_KEY,
      }
    : {
        name,
        description: UNARMED_MANEUVER_DESCRIPTIONS.push,
        triggers: [buildShovePushTrigger()],
      };
}

/**
 * Основа эффекта приёма: действующее состояние с этим ключом — канон или его
 * правка из мира — со всей механикой шаблона («Схвачен» обнуляет скорость,
 * «Ничком» даёт помеху своим атакам и преимущество рукопашным по цели).
 * Собирается тем же путём, что состояние с листа и от срабатывания, чтобы
 * правка шаблона доходила до приёма сама. Толчка без состояния и неизвестного
 * ключа — пустая основа.
 *
 * @param conditionKey - ключ состояния приёма
 * @returns эффект состояния либо `null`
 */
function buildManeuverConditionBase(
  conditionKey: string | undefined,
): ActiveEffect | null {
  return conditionKey
    ? buildConditionActiveEffect(conditionKey, {
        origin: MANEUVER_EFFECT_ORIGIN,
        effectTarget: 'target',
      })
    : null;
}

/**
 * Выход из состояния своим блоком, а не общим блоком шаблона: свой блок
 * получает Сл приёма при наложении, у блока состояния Сл спрашивают.
 *
 * @param escape - выход, который несёт состояние
 * @returns копия выхода либо `undefined`, если состояние его не несёт
 */
function cloneManeuverEscape(
  escape: EffectEscape | undefined,
): EffectEscape | undefined {
  return escape ? cloneEntityData(escape) : undefined;
}

/**
 * Эффект приёма на цель: спасбросок Силы или Ловкости со Сл источника, при
 * провале — состояние («Схвачен», «Ничком») либо толчок на 5 футов.
 *
 * Состояние собирается из действующего шаблона ({@link buildManeuverConditionBase})
 * и несёт его механику; от приёма — только название, описание, источник,
 * спасброс и свой блок «вырваться».
 *
 * Захват держится, пока цель не вырвется (блок «вырваться» состояние несёт
 * само) или его не снимут руками: окончание захвата по расстоянию и
 * недееспособности держащего система не отслеживает.
 *
 * @param maneuver - приём
 * @param shoveOutcome - исход толчка; у захвата не читается
 * @returns эффект на цель; каждый раз с новым id
 */
export function buildUnarmedManeuverEffect(
  maneuver: UnarmedManeuver,
  shoveOutcome: ShoveOutcome = DEFAULT_SHOVE_OUTCOME,
): ActiveEffect {
  const payload = describeManeuverPayload(maneuver, shoveOutcome);
  const conditionBase = buildManeuverConditionBase(payload.conditionKey);
  const escape = cloneManeuverEscape(conditionBase?.escape);

  return {
    ...conditionBase,
    id: conditionBase?.id ?? generateId('effect'),
    name: payload.name,
    description: payload.description,
    disabled: false,
    origin: MANEUVER_EFFECT_ORIGIN,
    transfer: false,
    duration: { type: payload.triggers ? 'special' : 'permanent' },
    changes: conditionBase?.changes ?? [],
    flags: conditionBase?.flags ?? [],
    effectTarget: 'target',
    applySave: {
      ...UNARMED_MANEUVER_SAVE,
      altAbilities: [...(UNARMED_MANEUVER_SAVE.altAbilities ?? [])],
    },
    // Метка состояния — от приёма, а не только от шаблона: без шаблона
    // иммунитет цели и опознание «Схвачен» по держащему иначе потеряются
    ...(payload.conditionKey ? { conditionKey: payload.conditionKey } : {}),
    ...(escape ? { escape } : {}),
    ...(payload.triggers ? { triggers: payload.triggers } : {}),
  };
}
