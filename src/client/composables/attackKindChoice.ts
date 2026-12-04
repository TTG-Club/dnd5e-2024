/**
 * Выбор перед атакой, который делают в окне броска: вид атаки «рукопашная
 * или дальнобойная» и хват универсального оружия.
 *
 * Что считается возможным и как выглядит атака выбранным видом и хватом,
 * решает движок (`attackKind.ts`, `calculations.ts`); здесь — то, что требует
 * сцены и окна броска.
 *
 * Раньше оба выбора спрашивали отдельной плашкой до окна броска. Теперь окно
 * открывается сразу — с видом и хватом по умолчанию — и показывает
 * переключатели: формула видна до броска, передумавший не начинает атаку
 * заново. Переключение собирает атаку заново тем же продолжением, и открытое
 * окно получает новые свойства на месте (`inPlace` в `diceRollWindow.ts`):
 * бонус атаки, помеха дальней дистанции и кость урона считаются под новый
 * выбор тем же кодом, что и при открытии, а окно не закрывается и не прыгает.
 */

import type {
  AttackKind,
  CreatureAction,
  DnDGameItem,
  SceneDistanceScale,
  WeaponGrip,
} from '@vtt/shared/system/dnd.js';

import type { RollSwitch } from '../ui/actor/diceRollTypes';
import type { SceneTokenDistance } from './useSceneRangeCheck';

import { useTargetStore } from '@/stores/targetStore';
import {
  ATTACK_KINDS,
  getWeaponGrip,
  listCreatureActionAttackKinds,
  listReachableCreatureActionAttackKinds,
  listReachableWeaponAttackKinds,
  listWeaponAttackKinds,
  listWeaponGrips,
  setWeaponGrip,
  WEAPON_GRIPS,
  withCreatureActionAttackKind,
  withMeleeReachBonus,
  withWeaponAttackKind,
  withWeaponGrip,
} from '@vtt/shared/system/dnd.js';

import {
  WEAPON_ATTACK_KIND_CHAT_LABELS,
  WEAPON_ATTACK_KIND_LABELS,
  WEAPON_GRIP_LABELS,
} from '../ui/actor/constants';
import {
  CREATURE_ATTACK_KIND_CHAT_LABELS,
  CREATURE_ATTACK_KIND_LABELS,
} from '../ui/creature/constants';
import {
  ATTACK_KIND_PROMPT_LABELS,
  WEAPON_GRIP_PROMPT_LABELS,
} from '../ui/effect/constants';
import { runWithEffectVariants } from './effectVariantChoice';
import { changeEntityEquipment } from './entitySheetWrite';
import { measureTokenDistanceOnScene } from './useSceneRangeCheck';
import { useWorldEntities } from './useWorldEntities';

/** Что бросающий уже выбрал переключателями окна броска */
export interface AttackChoicePreset {
  /** Вид атаки; нет — по умолчанию (первый, которым цель достаётся) */
  kind?: AttackKind;
  /** Хват; нет — тот, что запомнен на оружии */
  grip?: WeaponGrip;
}

/** Что из выбора видит окно броска */
export interface AttackChoiceView {
  /** Выбранный вид атаки для подписи броска; нет — вид не выбирали */
  note?: string;
  /** Переключатели окна; пусто — выбирать не из чего */
  rollSwitches: RollSwitch[];
  /**
   * Выбор пришёл из окна броска: окно уже открыто, и новая атака обновляет
   * его на месте, а не закрывает и открывает заново
   */
  inPlace: boolean;
}

/** Переключатель окна без обработчика: что показать и что выбрано */
type RollSwitchState = Omit<RollSwitch, 'onSelect'>;

/** Как выбрать и применить вид атаки у конкретного источника */
interface AttackKindSetup<Source> {
  /** Какими видами источник вообще атакует */
  kinds: readonly AttackKind[];
  /** Какими видами цель достаётся с этого расстояния (в единицах сцены) */
  listReachable: (
    distance: number,
    scene: SceneDistanceScale,
  ) => readonly AttackKind[];
  /** Источник, атакующий выбранным видом */
  apply: (kind: AttackKind) => Source;
  /** Подписи переключателя */
  promptLabels: Record<AttackKind, string>;
  /** Выбранный вид в подписи броска */
  chatLabels: Record<AttackKind, string>;
}

/** Источник выбранного вида, пометка вида и переключатель окна */
interface AttackKindResolution<Source> {
  chosen: Source;
  note?: string;
  rollSwitch?: RollSwitchState;
}

/** Оружие выбранного хвата, сам хват и переключатель окна */
interface WeaponGripResolution {
  chosen: DnDGameItem;
  grip?: WeaponGrip;
  rollSwitch?: RollSwitchState;
}

/** Ключи переключателей окна: по ним выбор возвращается в {@link AttackChoicePreset} */
const ATTACK_KIND_SWITCH_KEY = 'kind';
const WEAPON_GRIP_SWITCH_KEY = 'grip';

/**
 * Расстояние от атакующего до выбранной цели на сцене.
 *
 * @param attackerId - id атакующего (персонажа или существа)
 * @returns расстояние и единицы сцены либо `undefined` — цели или сцены нет
 */
function measureDistanceToTarget(
  attackerId: string | undefined,
): SceneTokenDistance | undefined {
  const targetTokenId = useTargetStore().targetTokenId;

  if (!attackerId || !targetTokenId) {
    return undefined;
  }

  return measureTokenDistanceOnScene(attackerId, targetTokenId) ?? undefined;
}

/**
 * Решает, каким видом идёт атака. Источник с одним видом идёт как есть. С
 * двумя берётся выбранный в окне вид; пока его не выбирали — первый, которым
 * цель достаётся: за досягаемостью это дальнобойная атака, вплотную и без
 * цели — рукопашная. Вид, которым цель не достать, в переключателе погашен.
 * Цель вне обеих дальностей — атака идёт дальнобойной без переключателя, и
 * обычная проверка расстояния скажет «вне досягаемости».
 *
 * Выбранный вид отдаётся пометкой для подписи броска: иначе по итогу броска
 * не понять, ударил гоблин копьём или бросил его. Отдельной строкой чата он не
 * пишется: выбор — ещё не атака, окно броска могут закрыть.
 *
 * @param source - оружие или действие существа
 * @param setup - виды источника, подписи и применение вида
 * @param attackerId - id атакующего, от чьих токенов меряется расстояние
 * @param presetKind - вид, выбранный в окне броска
 * @returns источник выбранного вида, пометка и переключатель; пометки и
 *   переключателя нет, когда выбирать не из чего
 */
function resolveAttackKind<Source>(
  source: Source,
  setup: AttackKindSetup<Source>,
  attackerId: string | undefined,
  presetKind: AttackKind | undefined,
): AttackKindResolution<Source> {
  const lastKind = setup.kinds.at(-1);

  if (setup.kinds.length < 2 || !lastKind) {
    return { chosen: source };
  }

  const measurement = measureDistanceToTarget(attackerId);

  const reachable = measurement
    ? setup.listReachable(measurement.distance, measurement.scene)
    : setup.kinds;

  const kind =
    reachable.find((candidate) => candidate === presetKind) ?? reachable[0];

  // Цель не достаётся ни одним видом: выбирать не из чего — дальнобойная
  // проверка расстояния сама остановит атаку сообщением в чат
  if (!kind) {
    return { chosen: setup.apply(lastKind) };
  }

  const byDistance = reachable.length === 1;

  return {
    chosen: setup.apply(kind),
    note: `${setup.chatLabels[kind]}${byDistance ? ATTACK_KIND_PROMPT_LABELS.byDistanceSuffix : ''}`,
    rollSwitch: {
      key: ATTACK_KIND_SWITCH_KEY,
      label: ATTACK_KIND_PROMPT_LABELS.group,
      value: kind,
      options: setup.kinds.map((candidate) => ({
        value: candidate,
        label: setup.promptLabels[candidate],
        disabled: !reachable.includes(candidate),
      })),
      ...(byDistance ? { hint: ATTACK_KIND_PROMPT_LABELS.byDistanceHint } : {}),
    },
  };
}

/**
 * Решает, каким хватом идёт удар универсальным оружием: одной рукой или двумя
 * — от него зависит кость урона. Берётся выбранный в окне хват; пока его не
 * выбирали — тот, что запомнен на оружии. Брошенное оружие летит из одной руки
 * без переключателя; у прочего оружия хват не при чём.
 *
 * @param weapon - оружие выбранного вида атаки
 * @param presetGrip - хват, выбранный в окне броска
 * @returns оружие выбранного хвата и переключатель; его нет, когда выбирать
 *   не из чего
 */
function resolveWeaponGrip(
  weapon: DnDGameItem,
  presetGrip: WeaponGrip | undefined,
): WeaponGripResolution {
  const grips = listWeaponGrips(weapon);
  const [onlyGrip] = grips;

  if (!onlyGrip) {
    return { chosen: weapon };
  }

  if (grips.length === 1) {
    return { chosen: withWeaponGrip(weapon, onlyGrip) };
  }

  const grip =
    grips.find((candidate) => candidate === presetGrip)
    ?? getWeaponGrip(weapon);

  return {
    chosen: withWeaponGrip(weapon, grip),
    grip,
    rollSwitch: {
      key: WEAPON_GRIP_SWITCH_KEY,
      label: WEAPON_GRIP_PROMPT_LABELS.group,
      value: grip,
      options: grips.map((candidate) => ({
        value: candidate,
        label: WEAPON_GRIP_LABELS[candidate],
        disabled: false,
      })),
    },
  };
}

/**
 * Выбор бросающего после щелчка по переключателю окна. Незнакомое значение
 * выбор не меняет.
 *
 * @param preset - что выбрано до щелчка
 * @param switchKey - ключ переключателя
 * @param value - значение выбранного пункта
 * @returns новый выбор
 */
function withSwitchValue(
  preset: AttackChoicePreset,
  switchKey: string,
  value: string,
): AttackChoicePreset {
  if (switchKey === ATTACK_KIND_SWITCH_KEY) {
    const kind = ATTACK_KINDS.find((candidate) => candidate === value);

    return kind ? { ...preset, kind } : preset;
  }

  const grip = WEAPON_GRIPS.find((candidate) => candidate === value);

  return grip ? { ...preset, grip } : preset;
}

/**
 * Что из выбора отдать окну броска: пометка вида и переключатели, щелчок по
 * которым собирает атаку заново с новым выбором.
 *
 * @param note - пометка вида атаки
 * @param states - переключатели без обработчиков; пустые места пропускаются
 * @param preset - что выбрано сейчас
 * @param reopen - собрать атаку заново с новым выбором
 * @returns выбор для окна броска
 */
function buildAttackChoiceView(
  note: string | undefined,
  states: readonly (RollSwitchState | undefined)[],
  preset: AttackChoicePreset,
  reopen: (next: AttackChoicePreset) => void,
): AttackChoiceView {
  return {
    ...(note ? { note } : {}),
    // Выбор руками бывает только из окна броска: первое открытие идёт без него
    inPlace: preset.kind !== undefined || preset.grip !== undefined,
    rollSwitches: states.flatMap((state) =>
      state
        ? [
            {
              ...state,
              onSelect: (value: string) =>
                reopen(withSwitchValue(preset, state.key, value)),
            },
          ]
        : [],
    ),
  };
}

/**
 * Подпись броска с выбранным видом атаки: «Кинжал: бросок (дальнобойная
 * атака)». С подписью вид попадает в запись броска в чате.
 *
 * @param rollLabel - подпись броска: название оружия или действия
 * @param attackKindNote - пометка вида; нет — вид не выбирали
 * @returns подпись с пометкой либо как была
 */
export function withAttackKindNote(
  rollLabel: string,
  attackKindNote: string | undefined,
): string {
  return attackKindNote
    ? `${rollLabel}${ATTACK_KIND_PROMPT_LABELS.chatSeparator}${attackKindNote}`
    : rollLabel;
}

/**
 * Оружие или действие с досягаемостью атакующего («досягаемость +10 футов»):
 * дальше её читают и выбор вида атаки, и проверка расстояния.
 *
 * @param source - оружие или действие существа
 * @param attackerId - кто атакует
 * @returns источник с досягаемостью атакующего
 */
function withAttackerReach<Source extends { reach?: number }>(
  source: Source,
  attackerId: string | undefined,
): Source {
  const attacker = attackerId
    ? useWorldEntities().findCurrentDndEntity(attackerId)
    : undefined;

  return attacker ? withMeleeReachBonus(source, attacker) : source;
}

/**
 * Готовит атаку оружием: вид атаки метательного рукопашного («Удар /
 * Бросок») и хват универсального — по умолчанию либо выбранные в окне броска,
 * затем варианты эффектов (`runWithEffectVariants`).
 *
 * Хват, выбранный в окне, запоминается на оружии: следующая атака начнётся с
 * него, и метка «Двуручный хват» в списке снаряжения ему отвечает.
 *
 * @param sourceWeapon - оружие (после подготовки выстрела)
 * @param attackerId - id владельца оружия
 * @param proceed - продолжение с оружием выбранного вида и хвата и выбором для
 *   окна броска; переключатель окна зовёт его снова — с новым выбором
 * @param preset - что уже выбрано в окне броска
 */
export function runWeaponAttackChoices(
  sourceWeapon: DnDGameItem,
  attackerId: string | undefined,
  proceed: (chosen: DnDGameItem, attackChoice: AttackChoiceView) => void,
  preset: AttackChoicePreset = {},
): void {
  const weapon = withAttackerReach(sourceWeapon, attackerId);

  const kindResolution = resolveAttackKind(
    weapon,
    {
      kinds: listWeaponAttackKinds(weapon),
      listReachable: (distance, scene) =>
        listReachableWeaponAttackKinds(weapon, distance, scene),
      apply: (kind) => withWeaponAttackKind(weapon, kind),
      promptLabels: WEAPON_ATTACK_KIND_LABELS,
      chatLabels: WEAPON_ATTACK_KIND_CHAT_LABELS,
    },
    attackerId,
    preset.kind,
  );

  const gripResolution = resolveWeaponGrip(kindResolution.chosen, preset.grip);
  const { grip } = gripResolution;

  // Запоминается только выбор руками: хват по умолчанию и так взят с оружия.
  // Запись того же хвата инвентарь не меняет, и на сервер ничего не уходит
  if (attackerId && preset.grip && grip) {
    changeEntityEquipment(attackerId, (equipment) =>
      setWeaponGrip(equipment, weapon.id, grip),
    );
  }

  const attackChoice = buildAttackChoiceView(
    kindResolution.note,
    [kindResolution.rollSwitch, gripResolution.rollSwitch],
    preset,
    (next) => runWeaponAttackChoices(sourceWeapon, attackerId, proceed, next),
  );

  runWithEffectVariants(gripResolution.chosen, (ready) =>
    proceed(ready, attackChoice),
  );
}

/**
 * Готовит действие существа: вид атаки «рукопашная или дальнобойная» — по
 * умолчанию либо выбранный в окне броска, затем варианты эффектов
 * (`runWithEffectVariants`).
 *
 * @param sourceAction - действие существа
 * @param creatureId - id существа
 * @param proceed - продолжение с действием выбранного вида и выбором для окна
 *   броска; переключатель окна зовёт его снова — с новым выбором
 * @param preset - что уже выбрано в окне броска
 */
export function runCreatureActionChoices(
  sourceAction: CreatureAction,
  creatureId: string | undefined,
  proceed: (chosen: CreatureAction, attackChoice: AttackChoiceView) => void,
  preset: AttackChoicePreset = {},
): void {
  const action = withAttackerReach(sourceAction, creatureId);

  const kindResolution = resolveAttackKind(
    action,
    {
      kinds: listCreatureActionAttackKinds(action),
      listReachable: (distance, scene) =>
        listReachableCreatureActionAttackKinds(action, distance, scene),
      apply: (kind) => withCreatureActionAttackKind(action, kind),
      promptLabels: CREATURE_ATTACK_KIND_LABELS,
      chatLabels: CREATURE_ATTACK_KIND_CHAT_LABELS,
    },
    creatureId,
    preset.kind,
  );

  const attackChoice = buildAttackChoiceView(
    kindResolution.note,
    [kindResolution.rollSwitch],
    preset,
    (next) => runCreatureActionChoices(sourceAction, creatureId, proceed, next),
  );

  runWithEffectVariants(kindResolution.chosen, (ready) =>
    proceed(ready, attackChoice),
  );
}
