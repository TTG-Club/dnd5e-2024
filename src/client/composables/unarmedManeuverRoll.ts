/**
 * Захват и толчок безоружного удара: окно без броска атаки и урона.
 *
 * Вариант выбирают в окне удара (`attackKindChoice.ts`), цена хода и
 * дистанция — те же, что у удара (`startWeaponAttack`). Окно здесь только
 * подтверждает приём: бросает цель — спасбросок Силы или Ловкости против Сл
 * приёма, — а эффект приёма (`buildUnarmedManeuverEffect`) ложится тем же
 * разбором удара оружием (`applyWeaponAttackParts`), что эффект оружия:
 * спасбросок цели окном или запросом владельцу, состояние с источником-бьющим,
 * толчок ядром.
 */

import type {
  DnDGameItem,
  DnDSceneEntity,
  ShoveOutcome,
  Spell,
  UnarmedManeuver,
} from '@vtt/shared/system/dnd.js';

import type { AttackChoiceView } from './attackKindChoice';
import type { AttackRollSnapshot } from './attackRollSnapshot';
import type { RollCommit } from './diceRollWindow';
import type { WeaponAttackPort } from './weaponAttackRoll';

import { useTargetStore } from '@/stores/targetStore';
import {
  buildPseudoSpell,
  buildUnarmedManeuverEffect,
  findUnarmedManeuverSizeRefusal,
  resolveUnarmedManeuverDc,
  UNARMED_MANEUVER_REFUSALS,
  UNARMED_STRIKE_ITEM_ID,
  UNARMED_STRIKE_MODE_LABELS,
  UNARMED_STRIKE_NAME,
} from '@vtt/shared/system/dnd.js';

import { UNARMED_MANEUVER_WINDOW_LABELS } from '../ui/actor/constants';
import { buildRollSourceKey, openDiceRollWindow } from './diceRollWindow';
import { resolveEntityStats } from './useResolvedStats';
import { useWorldEntities } from './useWorldEntities';

/** Как открыть окно приёма */
export interface UnarmedManeuverWindowOptions {
  /** Приём: захват или толчок */
  maneuver: UnarmedManeuver;
  /** Исход толчка; у захвата не читается */
  shoveOutcome?: ShoveOutcome;
  /** Выбор в окне удара: переключатели варианта и обновление на месте */
  attackChoice: AttackChoiceView;
  /** Расход хода, когда приём подтверждён; нет — ничего не тратится */
  commit?: RollCommit;
  /**
   * Разбор приёма по цели тем же путём, что удар оружием: псевдо-заклинание
   * с эффектом приёма, Сл приёма и цель окна
   */
  apply: (spell: Spell, dc: number, targetId?: string | null) => void;
}

/**
 * Цель приёма: выбранная цель сущностью системы.
 *
 * @returns цель либо `undefined`, если её нет
 */
function readManeuverTarget(): DnDSceneEntity | undefined {
  return useWorldEntities().findCurrentDndEntity(
    useTargetStore().targetActorId ?? undefined,
  );
}

/**
 * Можно ли совершить приём сейчас: цель выбрана и не слишком велика. Отказ
 * объясняет порт удара.
 *
 * @param maneuver - приём
 * @param attacker - кто бьёт
 * @param port - вход удара
 * @returns `true`, если приём состоится
 */
function canPerformManeuver(
  maneuver: UnarmedManeuver,
  attacker: DnDSceneEntity,
  port: WeaponAttackPort,
): boolean {
  const target = readManeuverTarget();

  if (!target) {
    port.refuse(
      UNARMED_MANEUVER_REFUSALS.noTarget(UNARMED_STRIKE_MODE_LABELS[maneuver]),
    );

    return false;
  }

  const refusal = findUnarmedManeuverSizeRefusal(maneuver, attacker, target);

  if (refusal) {
    port.refuse(refusal);

    return false;
  }

  return true;
}

/**
 * Псевдо-заклинание приёма: эффект на цель со спасброском и ничего больше —
 * ни броска атаки, ни урона.
 *
 * @param options - приём и исход толчка
 * @returns псевдо-заклинание для разбора удара
 */
function buildManeuverSpell(options: UnarmedManeuverWindowOptions): Spell {
  const effect = buildUnarmedManeuverEffect(
    options.maneuver,
    options.shoveOutcome,
  );

  return buildPseudoSpell({
    id: `${UNARMED_STRIKE_ITEM_ID}-${options.maneuver}`,
    name: effect.name,
    rollSource: 'weapon',
    deliveryType: 'melee',
    activeEffects: [effect],
  });
}

/**
 * Окно приёма безоружного удара: переключатели варианта, Сл в заголовке и
 * кнопка приёма. Бросать нечего — кнопка подтверждает приём, и цель
 * совершает спасбросок.
 *
 * @param weapon - оружие безоружного удара (с заменами вида атаки)
 * @param attacker - кто бьёт
 * @param port - вход удара
 * @param options - приём, исход толчка, выбор окна, расход хода и разбор
 */
export function openUnarmedManeuverWindow(
  weapon: DnDGameItem,
  attacker: DnDSceneEntity,
  port: WeaponAttackPort,
  options: UnarmedManeuverWindowOptions,
): void {
  const dc = resolveUnarmedManeuverDc(
    attacker,
    weapon,
    resolveEntityStats(attacker),
  );

  const label = UNARMED_STRIKE_MODE_LABELS[options.maneuver];

  openDiceRollWindow(
    {
      title: UNARMED_MANEUVER_WINDOW_LABELS.title(
        UNARMED_STRIKE_NAME,
        label,
        dc,
      ),
      rollLabel: UNARMED_MANEUVER_WINDOW_LABELS.rollLabel(
        UNARMED_STRIKE_NAME,
        label,
      ),
      rollSwitches: options.attackChoice.rollSwitches,
      actorName: attacker.name,
      rollButtonText: UNARMED_MANEUVER_WINDOW_LABELS.button[options.maneuver],
      skipRoll: true,
      onRoll: (
        _total: number,
        _damageType?: string,
        _attack?: AttackRollSnapshot,
        targetId?: string | null,
      ) => options.apply(buildManeuverSpell(options), dc, targetId),
    },
    {
      // Тот же источник, что у окна удара: повторный удар заменяет окно
      sourceKey: buildRollSourceKey(attacker.id, 'weapon', weapon.id),
      // Цель могли сменить при открытом окне: проверка — в момент приёма
      validateRoll: () =>
        canPerformManeuver(
          options.maneuver,
          port.readAttacker() ?? attacker,
          port,
        ),
      ...(options.commit ? { commit: options.commit } : {}),
      ...(options.attackChoice.inPlace ? { inPlace: true } : {}),
    },
  );
}
