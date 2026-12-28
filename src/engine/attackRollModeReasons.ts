/**
 * Откуда у броска атаки преимущество или помеха.
 *
 * Режим атаки ставится сам: от состояний, эффектов, аур, доспеха без владения
 * и дистанции. Окно броска показывало только итог — «Помеха», и игрок видел
 * помеху «без причины». Здесь каждый флаг режима сводится к названию того, кто
 * его поставил. Флаги берутся из того же списка, что и в расчёте режима
 * (`listAttackRollModeFlags`), — поэтому объяснение и бросок не расходятся.
 *
 * @module system/dnd/attackRollModeReasons
 */

import type { ActiveEffect } from './activeEffectTypes.js';
import type {
  AttackFlagCategory,
  AttackRollMode,
  AttackRollModeKind,
} from './attackUtils.js';
import type {
  DndIncomingAttackContext,
  RollContext,
} from './effectPipeline.js';
import type { AttackSight } from './sceneSight.js';

import { describeEffectFlag } from './activeEffectDescribe.js';
import { isEffectDormant } from './activeEffectTypes.js';
import {
  listAttackRollModeFlags,
  resolveAttackRollMode,
} from './attackUtils.js';
import { HIDDEN_CONDITION_KEY } from './conditionKeys.js';
import {
  collectIncomingAttackFlags,
  collectRollConditionFlags,
  isRollOnlyEffect,
} from './effectPipeline.js';
import { UNSEEN_ATTACKER_ADVANTAGE_FLAG } from './sceneSight.js';
import { VISION_INVISIBLE_FLAG } from './visionUtils.js';

/** Причины режима броска атаки: что дало преимущество и что помеху */
export interface AttackRollModeReasons {
  /** Источники преимущества */
  advantage: string[];
  /** Источники помехи */
  disadvantage: string[];
}

/** Что нужно, чтобы назвать причины режима атаки */
export interface AttackRollModeReasonParams {
  /** Вид атаки */
  attackType: AttackFlagCategory;
  /** Итоговые флаги атакующего — те же, что ушли в расчёт режима */
  attackerFlags: ReadonlySet<string>;
  /** Эффекты атакующего вместе с аурами */
  attackerEffects: readonly ActiveEffect[];
  /** Контекст броска — по нему решаются эффекты «только в бросках» */
  rollContext: RollContext;
  /** Итоговые флаги цели — те же, что ушли в расчёт режима */
  targetFlags: ReadonlySet<string>;
  /** Эффекты цели вместе с аурами; пусто — цели нет */
  targetEffects: readonly ActiveEffect[];
  /** Входящая атака глазами цели; нет — цели нет */
  incomingAttack?: DndIncomingAttackContext;
  /** Цель дальше нормальной дистанции оружия */
  isBeyondNormalRange: boolean;
  /** Атакующий не видит цель (стена, темнота, невидимость) — помеха */
  isTargetUnseen?: boolean;
  /** Цель не видит атакующего — преимущество */
  isAttackerUnseen?: boolean;
}

/** Подписи причин, которые не являются эффектами */
const REASON_LABELS = {
  beyondNormalRange: 'дальше нормальной дистанции',
  targetUnseen: 'цель не видна',
  attackerUnseen: 'цель не видит атакующего',
  armorWithoutProficiency: 'доспех без владения',
  targetSuffix: ' (у цели)',
} as const;

/**
 * Флаги, которые эффект атакующего ставит в этом броске. Эффект «только в
 * бросках» («Тактика стаи») даёт флаги, лишь если его условие выполнено.
 *
 * @param effect - эффект атакующего
 * @param rollContext - контекст броска
 * @returns флаги эффекта в этом броске
 */
function attackerEffectFlags(
  effect: ActiveEffect,
  rollContext: RollContext,
): readonly string[] {
  if (isRollOnlyEffect(effect)) {
    return collectRollConditionFlags([effect], rollContext);
  }

  return isEffectDormant(effect) ? [] : effect.flags;
}

/**
 * Флаги, которые эффект цели ставит против этой атаки. Защитный эффект с
 * условием («Защита от добра и зла») действует лишь против подходящей атаки.
 *
 * @param effect - эффект цели
 * @param incomingAttack - входящая атака
 * @returns флаги эффекта против этой атаки
 */
function targetEffectFlags(
  effect: ActiveEffect,
  incomingAttack: DndIncomingAttackContext | undefined,
): readonly string[] {
  if (isRollOnlyEffect(effect)) {
    return incomingAttack
      ? collectIncomingAttackFlags([effect], incomingAttack)
      : [];
  }

  return isEffectDormant(effect) ? [] : effect.flags;
}

/**
 * Названия эффектов, которые поставили флаг. Флаг есть, а эффекта нет — его
 * поставил движок сам, и причина берётся из запасной подписи.
 *
 * @param flag - флаг режима
 * @param effectFlags - эффекты и их флаги в этом броске
 * @param fallback - подпись, если ни один эффект флаг не ставит
 * @returns названия источников
 */
function namesForFlag(
  flag: string,
  effectFlags: ReadonlyArray<{ name: string; flags: readonly string[] }>,
  fallback: string,
): string[] {
  const names = effectFlags
    .filter((entry) => entry.flags.includes(flag))
    .map((entry) => entry.name);

  return names.length > 0 ? names : [fallback];
}

/**
 * Подпись флага атакующего, который не ставит ни один эффект. Общую помеху
 * атак без эффекта движок ставит только за доспех без владения.
 *
 * @param flag - флаг режима
 * @returns подпись причины
 */
function describeAttackerFlagWithoutEffect(flag: string): string {
  return flag === 'attack.disadvantage'
    ? REASON_LABELS.armorWithoutProficiency
    : describeEffectFlag(flag);
}

/**
 * Прячет ли эффект сторону от глаз: невидимость или засада. Засада флага
 * невидимости не несёт — иначе ядро спрятало бы фишку от союзников, — но
 * «не видит атакующего» при ней — та же причина, что «В засаде».
 *
 * @param effect - эффект стороны
 * @param flags - его флаги в этом броске
 * @returns `true`, если эффект прячет сторону
 */
function hidesSide(effect: ActiveEffect, flags: readonly string[]): boolean {
  return (
    flags.includes(VISION_INVISIBLE_FLAG)
    || effect.conditionKey === HIDDEN_CONDITION_KEY
  );
}

/** Флаги и эффекты одной стороны атаки */
interface AttackSideFlags {
  /** Итоговые флаги стороны */
  flags: ReadonlySet<string>;
  /** Её эффекты вместе с аурами */
  effects: readonly ActiveEffect[];
}

/**
 * Снимает со стороны выгоду, которую дают прячущие её эффекты. Тот же флаг от
 * другого эффекта («Безрассудная атака») остаётся: прятаться ему незачем.
 *
 * @param side - флаги и эффекты стороны
 * @param benefitFlags - флаги выгоды в этой атаке
 * @param readFlags - флаги эффекта в этом броске
 * @returns сторона без выгоды от укрывающих эффектов
 */
function withoutHidingBenefit(
  side: AttackSideFlags,
  benefitFlags: readonly string[],
  readFlags: (effect: ActiveEffect) => readonly string[],
): AttackSideFlags {
  const effects = side.effects.map((effect) =>
    hidesSide(effect, readFlags(effect))
      ? {
          ...effect,
          flags: effect.flags.filter((flag) => !benefitFlags.includes(flag)),
        }
      : effect,
  );

  // Флаг уходит, только если его ставил прячущий эффект и больше никто
  const listGranted = (entries: readonly ActiveEffect[]): Set<string> =>
    new Set(entries.flatMap(readFlags));

  const grantedBefore = listGranted(side.effects);
  const grantedAfter = listGranted(effects);

  return {
    effects,
    flags: new Set(
      [...side.flags].filter(
        (flag) => !grantedBefore.has(flag) || grantedAfter.has(flag),
      ),
    ),
  };
}

/**
 * Убирает из броска атаки выгоду невидимости и засады против того, кто сквозь
 * них видит (слепое и истинное зрение, «Видение невидимого»): преимущество
 * спрятанного атакующего и помеху атакам по спрятанной цели.
 *
 * Режим и его причины обязаны считаться по ответу этой функции — тогда окно
 * броска не назовёт причиной то, что бросок не учёл.
 *
 * @param params - флаги и эффекты атакующего и цели
 * @param sight - что видимость значит для этого броска
 * @returns те же параметры без снятой выгоды
 */
export function dropSeenThroughHiding<
  Params extends AttackRollModeReasonParams,
>(
  params: Params,
  sight: Pick<
    AttackSight,
    'isAttackerSeenThroughHiding' | 'isTargetSeenThroughHiding'
  >,
): Params {
  const { attackType, rollContext, incomingAttack } = params;

  const attacker: AttackSideFlags = {
    flags: params.attackerFlags,
    effects: params.attackerEffects,
  };

  const target: AttackSideFlags = {
    flags: params.targetFlags,
    effects: params.targetEffects,
  };

  const seenAttacker = sight.isAttackerSeenThroughHiding
    ? withoutHidingBenefit(
        attacker,
        listAttackRollModeFlags('advantage', attackType).attacker,
        (effect) => attackerEffectFlags(effect, rollContext),
      )
    : attacker;

  const seenTarget = sight.isTargetSeenThroughHiding
    ? withoutHidingBenefit(
        target,
        listAttackRollModeFlags('disadvantage', attackType).target,
        (effect) => targetEffectFlags(effect, incomingAttack),
      )
    : target;

  return {
    ...params,
    attackerFlags: seenAttacker.flags,
    attackerEffects: seenAttacker.effects,
    targetFlags: seenTarget.flags,
    targetEffects: seenTarget.effects,
  };
}

/**
 * Объясняет ли невидимость или засада стороны режим уже эффектом: у стороны
 * есть эффект-причина этого режима и эффект, который её прячет. Тогда строка
 * «цель не видна» или «цель не видит атакующего» повторила бы его.
 *
 * @param effectReasonCount - сколько причин этой стороны дали эффекты
 * @param entries - эффекты стороны: прячет ли каждый её
 * @returns `true`, если строку о зрении показывать не нужно
 */
function explainsBySightFlag(
  effectReasonCount: number,
  entries: ReadonlyArray<{ hides: boolean }>,
): boolean {
  return effectReasonCount > 0 && entries.some((entry) => entry.hides);
}

/**
 * Причины одной стороны режима: преимущества или помехи.
 *
 * @param kind - преимущество или помеха
 * @param params - флаги и эффекты сторон
 * @returns названия источников без повторов
 */
function listReasonsOfKind(
  kind: AttackRollModeKind,
  params: AttackRollModeReasonParams,
): string[] {
  const keys = listAttackRollModeFlags(kind, params.attackType);

  const attackerEntries = params.attackerEffects.map((effect) => {
    const flags = attackerEffectFlags(effect, params.rollContext);

    return { name: effect.name, flags, hides: hidesSide(effect, flags) };
  });

  const targetEntries = params.targetEffects.map((effect) => {
    const flags = targetEffectFlags(effect, params.incomingAttack);

    return { name: effect.name, flags, hides: hidesSide(effect, flags) };
  });

  const fromAttacker = keys.attacker
    .filter((flag) => params.attackerFlags.has(flag))
    .flatMap((flag) =>
      namesForFlag(
        flag,
        attackerEntries,
        describeAttackerFlagWithoutEffect(flag),
      ),
    );

  const fromTarget = keys.target
    .filter((flag) => params.targetFlags.has(flag))
    .flatMap((flag) =>
      namesForFlag(flag, targetEntries, describeEffectFlag(flag)),
    )
    .map((name) => `${name}${REASON_LABELS.targetSuffix}`);

  const fromRange =
    kind === 'disadvantage' && params.isBeyondNormalRange
      ? [REASON_LABELS.beyondNormalRange]
      : [];

  // Невидимость стороны — уже названная причина («Невидимый»): сцена не
  // видит её по той же невидимости, и вторая строка о том же только путала
  const fromSight = [
    ...(kind === 'disadvantage'
    && params.isTargetUnseen === true
    && !explainsBySightFlag(fromTarget.length, targetEntries)
      ? [REASON_LABELS.targetUnseen]
      : []),
    ...(kind === 'advantage'
    && params.isAttackerUnseen === true
    && !explainsBySightFlag(fromAttacker.length, attackerEntries)
      ? [REASON_LABELS.attackerUnseen]
      : []),
  ];

  return [
    ...new Set([...fromRange, ...fromSight, ...fromAttacker, ...fromTarget]),
  ];
}

/**
 * Называет, откуда у броска атаки преимущество и помеха.
 *
 * @param params - флаги и эффекты атакующего и цели, дистанция
 * @returns источники преимущества и помехи; пусто — бросок обычный
 */
export function explainAttackRollMode(
  params: AttackRollModeReasonParams,
): AttackRollModeReasons {
  return {
    advantage: listReasonsOfKind('advantage', params),
    disadvantage: listReasonsOfKind('disadvantage', params),
  };
}

/** Вид строки объяснения: сторона режима либо пометка, что стороны гасятся */
export type AttackRollModeReasonLineKind = AttackRollModeKind | 'cancelled';

/** Строка объяснения режима в окне броска */
export interface AttackRollModeReasonLine {
  /** Вид строки — по нему окно выбирает значок и цвет */
  kind: AttackRollModeReasonLineKind;
  /** Заголовок: «Преимущество», «Помеха», «Бросок обычный» */
  title: string;
  /** Источники через запятую либо пояснение */
  text: string;
}

/** Подписи строк объяснения в окне броска */
const REASON_LINE_LABELS = {
  advantage: 'Преимущество',
  disadvantage: 'Помеха',
  cancelledTitle: 'Бросок обычный',
  cancelledText: 'преимущество и помеха гасят друг друга',
  separator: ', ',
} as const;

/** Стороны режима в том порядке, в каком идут строки объяснения */
const REASON_LINE_KINDS: readonly AttackRollModeKind[] = [
  'advantage',
  'disadvantage',
];

/**
 * Строки объяснения для окна броска: «Помеха: отравлен, доспех без владения».
 * Есть и то и другое — отдельная строка о том, что они гасятся.
 *
 * @param reasons - источники преимущества и помехи
 * @returns строки; пусто — объяснять нечего
 */
export function formatAttackRollModeReasons(
  reasons: AttackRollModeReasons,
): AttackRollModeReasonLine[] {
  const lines: AttackRollModeReasonLine[] = REASON_LINE_KINDS.filter(
    (kind) => reasons[kind].length > 0,
  ).map((kind) => ({
    kind,
    title: REASON_LINE_LABELS[kind],
    text: reasons[kind].join(REASON_LINE_LABELS.separator),
  }));

  return lines.length > 1
    ? [
        ...lines,
        {
          kind: 'cancelled',
          title: REASON_LINE_LABELS.cancelledTitle,
          text: REASON_LINE_LABELS.cancelledText,
        },
      ]
    : lines;
}

/** Режим броска атаки вместе с его причинами */
export interface SightedAttackRoll {
  /** Режим броска */
  mode: AttackRollMode;
  /** Источники преимущества и помехи — их показывает окно броска */
  reasons: AttackRollModeReasons;
}

/**
 * Режим броска атаки с учётом видимости и его причины. Режим и причины
 * считаются по одним и тем же флагам: выгода невидимости и засады снимается до
 * того и другого, если вторая сторона видит сквозь них.
 *
 * @param params - флаги и эффекты сторон, дистанция
 * @param sight - что видимость значит для этого броска
 * @returns режим и причины
 */
export function resolveSightedAttackRoll(
  params: Omit<
    AttackRollModeReasonParams,
    'isTargetUnseen' | 'isAttackerUnseen'
  >,
  sight: AttackSight,
): SightedAttackRoll {
  const { isTargetUnseen, isAttackerUnseen } = sight;

  const seenParams = dropSeenThroughHiding(
    { ...params, isTargetUnseen, isAttackerUnseen },
    sight,
  );

  return {
    mode: resolveAttackRollMode({
      // Причины считаются по флагам БЕЗ этой добавки: у неё своя подпись, а не
      // название эффекта
      attackerFlags: isAttackerUnseen
        ? new Set([...seenParams.attackerFlags, UNSEEN_ATTACKER_ADVANTAGE_FLAG])
        : seenParams.attackerFlags,
      attackType: params.attackType,
      targetFlags: seenParams.targetFlags,
      forceDisadvantage: params.isBeyondNormalRange || isTargetUnseen,
    }),
    reasons: explainAttackRollMode(seenParams),
  };
}
