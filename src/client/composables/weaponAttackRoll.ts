/**
 * Атака оружием — один путь на вкладку снаряжения и горячую панель.
 *
 * Раньше вкладка снаряжения (`ActorEquipmentTab.vue`: `openRollModal`,
 * `handleWeaponRollParts`) и горячая панель (макрос атаки оружием в
 * `dnd5eMacros.ts`) держали по своей копии удара, и копии разошлись: лист не
 * проверял дистанцию до цели (удар на дальней дистанции шёл без помехи,
 * удар за пределом — без отказа), панель не передавала предмет броска в
 * условные бонусы («только этим предметом» с панели не срабатывало), а
 * полные хиты цели считала иначе, чем лист. Здесь один путь; порт у входов
 * один ({@link createWeaponAttackPort}), различается только отказ.
 */

import type {
  DnDGameItem,
  DnDSceneEntity,
  Spell,
} from '@vtt/shared/system/dnd.js';

import type { AttackChoiceView } from './attackKindChoice';
import type { TargetedAttackRoll } from './attackRollMode';
import type { AttackRollSnapshot } from './attackRollSnapshot';
import type { RollCommit } from './diceRollWindow';
import type { BonusPartsRollContext } from './useBonusDamageParts';
import type { RolledSpellDamagePart } from './useSpellResolution';

import { useChatStore } from '@/stores/chatStore';
import { useTargetStore } from '@/stores/targetStore';
import { useWorldStore } from '@/stores/worldStore';
import {
  buildWeaponRollContext,
  calculateWeaponAttackModifier,
  checkRange,
  evaluateConditionalBonuses,
  getAttackBonusKey,
  getAttackFlagCategory,
  getDamageBonusKey,
  getWeaponDamageParts,
  getWeaponPrimaryDamageType,
  isSaveAbility,
  isTargetAtFullHp,
  isUnarmedManeuver,
  isUnarmedStrikeWeapon,
  resolveDecidedStrikeBlock,
  resolveWeaponAttackAbility,
  resolveWeaponSaveDc,
  withLoadedAmmunition,
} from '@vtt/shared/system/dnd.js';

import {
  ACTOR_EQUIPMENT_TAB_LABELS,
  ACTOR_SPELLS_TAB_LABELS,
  DAMAGE_ONLY_ROLL_TITLE_PREFIX,
  SPELL_DAMAGE_ROLL_BUTTON,
} from '../ui/actor/constants';
import {
  recordEntityActionSpend,
  recordEntityFreeStrike,
  runWithWeaponAttackCost,
} from './actionSpend';
import { offerAfterHitSpells } from './afterHitSpellCast';
import { runWeaponAttackChoices, withAttackKindNote } from './attackKindChoice';
import {
  resolveTargetedAttackRoll,
  resolveTargetedCritThreshold,
} from './attackRollMode';
import { listAttackResolutionEntities } from './attackRollSnapshot';
import { buildAmmunitionPool } from './carriedAmmunition';
import { requestDamageTypeChoiceFor } from './damageTypeChoice';
import { buildRollSourceKey, openDiceRollWindow } from './diceRollWindow';
import {
  prepareAmmunitionShot,
  spendShotAmmunition,
} from './effectActivationUse';
import { isEntityInCombat, resolveCombatRound } from './encounterTurn';
import { refuseWhilePaused } from './pauseLock';
import { buildRollBonusEvaluator } from './rollBonusEvaluator';
import { runRollAction } from './serverRolls';
import { refuseWhileSheetEditing } from './sheetEditLock';
import { openUnarmedManeuverWindow } from './unarmedManeuverRoll';
import { resolveUnarmedStrikeChatIcon } from './unarmedStrikeIcon';
import { useBonusDamageParts } from './useBonusDamageParts';
import {
  buildEntityFormulaContext,
  collectEffectsWithAuras,
  listAmbientEffects,
  resolveEntityStats,
} from './useResolvedStats';
import {
  measureTokenDistanceOnScene,
  refuseOutOfReach,
} from './useSceneRangeCheck';
import { useSpellResolution } from './useSpellResolution';
import { useWorldEntities } from './useWorldEntities';

/**
 * Атакующий общего удара. Входы (вкладка снаряжения, горячая панель)
 * собирают его одной фабрикой {@link createWeaponAttackPort} и различаются
 * только отказом.
 */
export interface WeaponAttackPort {
  /**
   * Чей это удар. По id, а не по сущности мира: лист нового, ещё не
   * сохранённого персонажа в мире не найти, а проверка правки листа стоит до
   * чтения мира
   */
  attackerId: string;
  /** Атакующий сейчас */
  readAttacker: () => DnDSceneEntity | undefined;
  /** Тратит боеприпас выстрела, когда бросок пошёл */
  spendAmmunition: (ammunitionId: string) => void;
  /** Удар сейчас недоступен: лист — уведомлением, панель — в чат */
  refuse: (reason: string) => void;
}

/**
 * Атакующий мира: читается из мира в момент обращения, боеприпас пишется
 * помощником записи листа из свежей сущности.
 *
 * Не через `emit` и `props` вкладки: боеприпас тратит бросок окна, а окно
 * живёт в менеджере окон и переживает вкладку (`v-if`) и лист — `emit`
 * размонтированного компонента ничего не делает, и стрела оставалась в
 * колчане при потраченном действии.
 *
 * @param attackerId - атакующий
 * @param refuse - отказ входа: лист — уведомлением, панель — в чат
 * @returns порт удара
 */
export function createWeaponAttackPort(
  attackerId: string,
  refuse: WeaponAttackPort['refuse'],
): WeaponAttackPort {
  return {
    attackerId,
    readAttacker: () => useWorldEntities().findCurrentDndEntity(attackerId),
    spendAmmunition: (ammunitionId) =>
      spendShotAmmunition(attackerId, ammunitionId),
    refuse,
  };
}

/** Итог проверки дистанции удара по выбранной цели */
interface WeaponRangeCheck {
  allowed: boolean;
  disadvantage: boolean;
  distance: number;
  unitLabel: string;
}

/**
 * Дистанция между атакующим и выбранной целью на текущей сцене.
 *
 * @param weapon - оружие удара
 * @param attackerId - атакующий
 * @param targetTokenId - фишка цели
 * @returns проверка дистанции; нет фишек на сцене — `null`
 */
export function checkWeaponRangeOnScene(
  weapon: DnDGameItem,
  attackerId: string,
  targetTokenId: string,
): WeaponRangeCheck | null {
  const measurement = measureTokenDistanceOnScene(attackerId, targetTokenId);

  if (!measurement) {
    return null;
  }

  return {
    ...checkRange(weapon, measurement.distance, measurement.scene),
    distance: measurement.distance,
    unitLabel: measurement.unitLabel,
  };
}

/**
 * Свой значок карточек удара в чате: у безоружного удара — кулак (на старом
 * ядре — запасной меч, `resolveUnarmedStrikeChatIcon`), у оружия своего нет —
 * карточка берёт значок вида атаки, как раньше.
 *
 * @param weapon - оружие удара
 * @returns имя значка для `ChatBlock.icon` или `undefined`
 */
export function resolveWeaponChatIcon(weapon: DnDGameItem): string | undefined {
  return isUnarmedStrikeWeapon(weapon)
    ? resolveUnarmedStrikeChatIcon()
    : undefined;
}

/**
 * Наносит удар оружием: запрет трат хода и чем удар совершается, боеприпас,
 * вид атаки, дистанция до выбранной цели — и окно броска.
 *
 * @param sourceWeapon - оружие; вид атаки ещё не выбран
 * @param port - вход удара
 */
export function startWeaponAttack(
  sourceWeapon: DnDGameItem,
  port: WeaponAttackPort,
): void {
  // Лист атакующего в режиме правки — удар ждёт «Сохранить» или отмены. До
  // чтения мира: нового, ещё не сохранённого персонажа там нет, и удар с его
  // листа молчал, вместо того чтобы попросить сохранить лист
  if (refuseWhileSheetEditing(port.attackerId)) {
    return;
  }

  // Игра на паузе — действие не начинается
  if (refuseWhilePaused()) {
    return;
  }

  const attacker = port.readAttacker();

  if (!attacker) {
    return;
  }

  // Запрет трат хода («Замедление» после бонусного действия) — до окна; там
  // же решается, чем удар совершается
  runWithWeaponAttackCost(
    attacker,
    sourceWeapon.name,
    port.refuse,
    (attackCost, strike) => {
      // Удар из запаса «Шквала ударов»: хода не тратит, тратит единицу запаса
      const freeStrike = strike?.freeStrike === true;

      // Стрелковое оружие стреляет боеприпасом, если лист их ведёт: без него
      // атаки нет, его бонус и эффекты идут в бросок
      const shot = prepareAmmunitionShot(attacker, sourceWeapon);

      if (!shot) {
        return;
      }

      const ammunitionId = shot.ammunition?.id;

      runWeaponAttackChoices(
        shot.weapon,
        attacker.id,
        (weapon, attackChoice) => {
          if (!weapon.damageParts?.length) {
            return;
          }

          // Дистанция до выбранной цели (`checkRange`): за пределом — отказ, на
          // дальней дистанции — помеха
          const { targetTokenId } = useTargetStore();

          const rangeCheck = targetTokenId
            ? checkWeaponRangeOnScene(weapon, attacker.id, targetTokenId)
            : null;

          if (rangeCheck && !rangeCheck.allowed) {
            refuseOutOfReach(weapon.name, rangeCheck);

            return;
          }

          // Боеприпас и действие хода тратятся, когда кубики выпали, а не при
          // открытии окна. Окно могло простоять: бьющий стал недееспособным,
          // ход заняло другое действие, запас «Шквала» ушёл другим окном —
          // тогда отказ с причиной (ляжет и в само окно), и ничего не
          // тратится. Цена удара уже решена — перепроверяется она же
          /**
           * Можно ли ещё ударить.
           *
           * @returns `false`, если удара не будет: причина сказана
           */
          const checkStrike = (): boolean => {
            const current = port.readAttacker();

            const blocked = current
              ? resolveDecidedStrikeBlock(
                  current,
                  { cost: attackCost, freeStrike },
                  listAmbientEffects(current.id),
                  isEntityInCombat(current.id),
                )
              : null;

            if (blocked) {
              port.refuse(blocked);

              return false;
            }

            return true;
          };

          /** Удар состоялся: боеприпас и ход */
          const spendStrike = (): void => {
            if (ammunitionId) {
              port.spendAmmunition(ammunitionId);
            }

            if (freeStrike) {
              recordEntityFreeStrike(attacker.id);
            } else {
              recordEntityActionSpend(attacker.id, attackCost, true);
            }
          };

          const commit: RollCommit = {
            check: checkStrike,
            spend: spendStrike,
          };

          // Захват и толчок: броска атаки нет, цена хода та же, что у удара
          const { unarmedMode } = attackChoice;

          if (unarmedMode && isUnarmedManeuver(unarmedMode)) {
            openUnarmedManeuverWindow(weapon, attacker, port, {
              maneuver: unarmedMode,
              shoveOutcome: attackChoice.shoveOutcome,
              attackChoice,
              commit,
              // Эффект приёма ложится тем же разбором, что удар оружием
              apply: (spell, dc, targetId) =>
                applyWeaponAttackParts(attacker.id, spell, [], dc, {
                  chatIcon: resolveWeaponChatIcon(weapon),
                  targetId,
                }),
            });

            return;
          }

          openWeaponAttackRoll(weapon, attacker, port, {
            isDisadvantage: Boolean(rangeCheck?.disadvantage),
            attackChoice,
            commit,
            ...(freeStrike ? { flurryStrike: true } : {}),
          });
        },
        {},
        // Приёмы «Захват» и «Толчок» — у безоружного удара с броском атаки
        { maneuvers: true },
      );
    },
    // Безоружный удар носителя «Боевых искусств» идёт и бонусным действием
    { unarmed: isUnarmedStrikeWeapon(sourceWeapon) },
  );
}

/**
 * Бросает только урон оружия — без броска попадания: игроки кидают урон и
 * отдельно от атаки (атаку бросили настоящими костями, мастер попросил
 * перебросить урон). Без цели урон уходит в чат; по выбранной цели он
 * ложится как попадание.
 *
 * Действие хода и боеприпас не тратятся: их тратит атака, а бросок костей
 * урона — не удар. Числа при этом те же, что у выстрела: бонус заряженного
 * боеприпаса в счёте.
 *
 * @param sourceWeapon - оружие; вид атаки ещё не выбран
 * @param port - вход удара
 */
export function startWeaponDamageRoll(
  sourceWeapon: DnDGameItem,
  port: WeaponAttackPort,
): void {
  // Лист в режиме правки — числа урона ещё не сохранены
  if (refuseWhileSheetEditing(port.attackerId)) {
    return;
  }

  // Игра на паузе: урон по выбранной цели меняет её хиты
  if (refuseWhilePaused()) {
    return;
  }

  const attacker = port.readAttacker();

  if (!attacker) {
    return;
  }

  runWeaponAttackChoices(
    withLoadedAmmunition(
      buildAmmunitionPool(attacker.id, attacker.equipment ?? []),
      sourceWeapon,
    ),
    attacker.id,
    (weapon, attackChoice) => {
      if (!weapon.damageParts?.length) {
        return;
      }

      openWeaponAttackRoll(weapon, attacker, port, {
        isDisadvantage: false,
        damageOnly: true,
        attackChoice,
      });
    },
  );
}

/**
 * Окно броска удара — многочастный путь, общий с заклинаниями: части урона
 * оружия и бонус-части эффектов. Оружие со спасброском броска попадания не
 * делает — цель кидает спасбросок.
 *
 * @param weapon - оружие (вид атаки выбран, боеприпас учтён)
 * @param attacker - атакующий
 * @param port - вход удара
 * @param options - помеха по дистанции и расход перед броском
 * @param options.isDisadvantage - стартовать с помехой
 * @param options.commit - расход боеприпаса и хода, когда бросок пошёл; нет —
 *   бросок ничего не тратит
 * @param options.damageOnly - только урон: броска попадания нет, урон по
 *   выбранной цели ложится как попадание
 * @param options.attackChoice - выбор перед атакой: вид атаки для подписи
 *   броска и переключатели вида и хвата в окне; нет — выбирать не из чего
 * @param options.flurryStrike - удар из запаса бесплатных ударов («Шквал
 *   ударов»): условие «удар из запаса» у бонусов и срабатываний
 */
export function openWeaponAttackRoll(
  weapon: DnDGameItem,
  attacker: DnDSceneEntity,
  port: WeaponAttackPort,
  options: {
    isDisadvantage: boolean;
    commit?: RollCommit;
    damageOnly?: boolean;
    attackChoice?: AttackChoiceView;
    flurryStrike?: boolean;
  },
): void {
  const resolvedStats = resolveEntityStats(attacker);

  const combinedEffects = collectEffectsWithAuras(attacker);
  const attackKey = getAttackBonusKey(weapon.rangeType);
  const damageKey = getDamageBonusKey(weapon.rangeType);

  const baseMod = calculateWeaponAttackModifier(
    attacker,
    weapon,
    resolvedStats,
  );

  // Оружие со спасброском: цель кидает спас, броска попадания нет
  const hasSave = isSaveAbility(weapon.saveType);

  // Бросок попадания: его нет у оружия со спасброском и у «только урона»
  const rollsAttack = !hasSave && !options.damageOnly;
  const weaponSaveDC = resolveWeaponSaveDc(baseMod);
  const incomingAttackType = getAttackFlagCategory(weapon.rangeType);

  const weaponAttackRoll = resolveTargetedAttackRoll(
    attacker,
    incomingAttackType,
    { forceDisadvantage: options.isDisadvantage },
  );

  // Цель сменили при открытом окне: режим считается по новой цели, и помеха
  // дистанции — тоже по ней. Атакующий перечитывается: окно живёт дольше
  // момента открытия
  const resolveRollMode = (): TargetedAttackRoll => {
    const current = port.readAttacker() ?? attacker;
    const { targetTokenId } = useTargetStore();

    const rangeCheck = targetTokenId
      ? checkWeaponRangeOnScene(weapon, current.id, targetTokenId)
      : null;

    return resolveTargetedAttackRoll(current, incomingAttackType, {
      forceDisadvantage: Boolean(rangeCheck?.disadvantage),
    });
  };

  const { buildWeaponRollSetup, buildTargetHpContext, buildTargetTypeContext } =
    useBonusDamageParts();

  // Хиты цели — для условных веток @target.full / @target.notFull: тем же
  // правилом, что у заклинаний (с эффектами на максимум)
  const weaponPartsSetup = buildWeaponRollSetup({
    weapon,
    actor: attacker,
    effects: combinedEffects,
    resolvedStats,
    targetIsFull: isTargetAtFullHp(useTargetStore().getTargetActor()),
    targetType: buildTargetTypeContext(),
  });

  // Тип урона на выбор спрашивает окно броска: части урона решает оно само,
  // а эффекты оружия на цель получают тот же тип здесь. Вопрос — по частям
  // урона с заменами эффектов: тип на выбор «Усиленных ударов» лежит в них
  let weaponSpell = weaponPartsSetup.pseudoSpell;

  const damageTypeChoice = requestDamageTypeChoiceFor(
    { ...weapon, damageParts: getWeaponDamageParts(weapon, resolvedStats) },
    weaponPartsSetup.pseudoSpell,
    (chosen) => {
      weaponSpell = chosen;
    },
  );

  // Вид атаки — в подписи броска: с ней он попадает в запись броска в чате.
  // В заголовке окна его нет: там он виден переключателем
  const rollLabel = withAttackKindNote(weapon.name, options.attackChoice?.note);

  // Значок карточек этого удара: шапка броска атаки и отдельная карточка
  // урона («только урон», урон без карточки атаки)
  const chatIcon = resolveWeaponChatIcon(weapon);

  openDiceRollWindow(
    {
      title: `${options.damageOnly ? DAMAGE_ONLY_ROLL_TITLE_PREFIX : ACTOR_EQUIPMENT_TAB_LABELS.attackRollPrefix}${weapon.name}`,
      rollLabel,
      rollSwitches: options.attackChoice?.rollSwitches,
      actorName: attacker.name,
      rollButtonText: rollsAttack
        ? ACTOR_SPELLS_TAB_LABELS.attackRoll
        : SPELL_DAMAGE_ROLL_BUTTON,
      // Формула для показа: бросок идёт многочастным путём по частям
      formula: weaponPartsSetup.baseParts[0]?.formula ?? '',
      attackModifier: rollsAttack ? baseMod : undefined,
      evaluateBonusRollFormulas: rollsAttack
        ? buildRollBonusEvaluator(
            () =>
              useWorldEntities().findCurrentDndEntity(attacker.id)
              ?? port.readAttacker(),
            attackKey,
            {
              ...buildWeaponRollContext(weapon),
              ...(options.flurryStrike ? { flurryStrike: true } : {}),
            },
          )
        : undefined,
      initialRollMode: weaponAttackRoll.mode,
      rollModeReasons: weaponAttackRoll.reasons,
      resolveRollMode,
      sneakAttack: rollsAttack ? weaponPartsSetup.sneakAttack : undefined,
      critThreshold: resolveTargetedCritThreshold(
        attacker,
        resolvedStats.critThreshold,
      ),
      incomingAttackType,
      // Безоружный удар — не оружие: срабатывания видят вид «безоружная»
      unarmedAttack: isUnarmedStrikeWeapon(weapon),
      chatIcon,
      // Удар из запаса «Шквала ударов» — для условия «удар из запаса»
      flurryStrike: options.flurryStrike === true,
      // Характеристика атаки — для условия срабатываний «атака Силой»
      attackAbility: resolveWeaponAttackAbility(
        attacker,
        weapon,
        resolvedStats,
      ),
      evaluateConditionalBonuses: (modalContext: BonusPartsRollContext) => {
        // Хиты цели читаются в момент броска — для условий target.hp.*
        // («Убийца»); предмет броска — для «только этим предметом»
        const rollContext = {
          ...modalContext,
          target: buildTargetHpContext(undefined, attacker.id),
          combatRound: resolveCombatRound(),
          // Предмет, свойства и дальность оружия, признак безоружного удара —
          // для «метательным оружием», «дальнобойного» и «безоружной атаки»
          ...buildWeaponRollContext(weapon),
          ...(options.flurryStrike ? { flurryStrike: true } : {}),
        };

        // Условный бонус может быть формулой (`@prof`, `@mod.dex`) — от
        // итоговых чисел атакующего
        const formulaContext = buildEntityFormulaContext(
          attacker,
          resolvedStats,
        );

        return {
          attackBonus: evaluateConditionalBonuses(
            combinedEffects,
            attackKey,
            rollContext,
            formulaContext,
          ),
          damageBonus: evaluateConditionalBonuses(
            combinedEffects,
            damageKey,
            rollContext,
            formulaContext,
          ),
        };
      },
      damageType: getWeaponPrimaryDamageType(weapon, resolvedStats),
      damageParts: weaponPartsSetup.baseParts,
      evaluateBonusDamageParts: weaponPartsSetup.evaluateBonusDamageParts,
      // Эффекты «на цель» гейтит оркестратор (по спасброску и попаданию);
      // прямого `onHit` нет — он вешал эффект на каждое попадание мимо спасброска
      onRollParts: (
        parts: RolledSpellDamagePart[],
        attack?: AttackRollSnapshot,
        targetId?: string | null,
      ) => {
        applyWeaponAttackParts(attacker.id, weaponSpell, parts, weaponSaveDC, {
          attack,
          chatIcon,
          targetId,
        });

        // Урон удара брошен — после попадания можно наложить заклинание
        // «сразу после попадания» (кары): его урон — урон этой атаки
        offerAfterHitSpells(attacker.id, {
          attack,
          critical: parts.some((part) => part.critical === true),
          attackType: incomingAttackType,
        });
      },
      damageTypeChoice,
      // Расход одноразовых эффектов «следующей атаки» (Злая насмешка и т.п.)
      attackerId: attacker.id,
    },
    // Повторный удар тем же оружием заменяет своё прежнее окно. Ход и
    // боеприпас тратит бросок — замена ничего не тратит
    {
      sourceKey: buildRollSourceKey(attacker.id, 'weapon', weapon.id),
      ...(options.commit ? { commit: options.commit } : {}),
      // Выбор из самого окна (вид атаки, хват) обновляет его на месте
      ...(options.attackChoice?.inPlace ? { inPlace: true } : {}),
    },
  );
}

/**
 * Применяет брошенные части удара многочастным оркестратором: защиты по типу
 * на каждую часть, гейты @target.*, спасбросок оружия, единая запись хитов.
 *
 * @param attackerId - атакующий
 * @param pseudoSpell - псевдо-заклинание оружия (со спасброском оружия)
 * @param parts - брошенные части урона
 * @param spellSaveDC - Сл спасброска оружия
 * @param options - снимок броска и значок карточки
 * @param options.attack - снимок броска атаки: стороны удара считаются с
 *   эффектами, которые бросок израсходовал
 * @param options.chatIcon - значок шапки отдельной карточки итога
 *   ({@link resolveWeaponChatIcon}); нет — шапка без значка
 * @param options.targetId - цель, по которой бросало окно; `null` — цели не
 *   было
 */
export function applyWeaponAttackParts(
  attackerId: string,
  pseudoSpell: Spell,
  parts: RolledSpellDamagePart[],
  spellSaveDC: number,
  options: {
    attack?: AttackRollSnapshot;
    chatIcon?: string;
    targetId?: string | null;
  } = {},
): void {
  const { attack, chatIcon, targetId } = options;

  const socket = useChatStore().getSocket();
  const actors = listAttackResolutionEntities(attack);

  if (actors.length === 0 || !socket) {
    return;
  }

  // Видимость разбор запоминает сам, на входе: окно ещё держит её на месте
  runRollAction(
    useSpellResolution().resolveSpellDamageWithParts(
      {
        spell: pseudoSpell,
        damageTotal: 0,
        spellSaveDC,
        actors,
        socket,
        casterId: attackerId,
        attack,
        targetId,
        ...(chatIcon ? { chatIcon } : {}),
      },
      parts,
      { scene: useWorldStore().currentScene },
    ),
  );
}
