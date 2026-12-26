/**
 * Действие существа — один путь на лист существа и горячую панель.
 *
 * Раньше лист (`CreatureActionsBlock.vue`: `openRollModal`, `startActionRoll`,
 * `applyActionParts`) и горячая панель (`dnd5eMacros.ts`: макрос
 * `creature-action`, `openCreatureActionRoll`, `applyCreatureActionParts`)
 * держали почти дословные копии — запрет, вид атаки, дистанция, трата хода,
 * урон «или», шаблон, окно броска и применение частей. Здесь один путь;
 * входы различаются портом ({@link CreatureActionPort}): как отказать и как
 * показать запись, которой нечего бросать и накладывать.
 */

import type {
  CreatureAction,
  CreatureActionSectionKey,
  DnDCreature,
  Spell,
} from '@vtt/shared/system/dnd.js';

import type { AttackChoiceView } from './attackKindChoice';
import type { TargetedAttackRoll } from './attackRollMode';
import type { AttackRollSnapshot } from './attackRollSnapshot';
import type { CreatureDamageVariant } from './creatureDamageChoice';
import type { RollCommit } from './diceRollWindow';
import type { CreatureRollSetup } from './useBonusDamageParts';
import type { RolledSpellDamagePart } from './useSpellResolution';

import { useChatStore } from '@/stores/chatStore';
import { useSpellTemplateStore } from '@/stores/spellTemplateStore';
import { useTargetStore } from '@/stores/targetStore';
import { useWorldStore } from '@/stores/worldStore';
import {
  collectActiveEffects,
  findCreatureActionBlock,
  getAttackBonusKey,
  getAttackFlagCategory,
  hasCreatureActionRoll,
  isCreatureAttackAction,
  isDndCreature,
  isTargetAtFullHp,
  resolveCreatureActionAttackBonus,
  resolveCreatureActionSaveDc,
  resolveCreatureSectionCost,
  resolveEntityActionBlocks,
} from '@vtt/shared/system/dnd.js';

import {
  DAMAGE_ONLY_ROLL_TITLE_PREFIX,
  SPELL_DAMAGE_ROLL_BUTTON,
} from '../ui/actor/constants';
import { checkCreatureActionRangeOnScene } from '../ui/creature/composables/useCreatureRangeCheck';
import {
  CREATURE_ACTION_BLOCKED_TITLE,
  CREATURE_ACTION_MENU_LABELS,
  CREATURE_ACTION_MISSING_REASON,
  CREATURE_ACTIONS_BLOCK_LABELS,
} from '../ui/creature/constants';
import { recordEntityActionSpend, warnOpportunityAttack } from './actionSpend';
import {
  runCreatureActionChoices,
  withAttackKindNote,
} from './attackKindChoice';
import { resolveTargetedAttackRoll } from './attackRollMode';
import { listAttackResolutionEntities } from './attackRollSnapshot';
import {
  findActionLimitBlock,
  resolveActionLimitTarget,
  spendLimitedTarget,
} from './creatureActionLimit';
import {
  buildCreatureRollVariants,
  launchCreatureAction,
  runDamagelessCreatureAction,
  runWithCreatureDamageChoice,
} from './creatureDamageChoice';
import {
  buildRollSourceKey,
  closeRollWindow,
  commitRoll,
  openDiceRollWindow,
} from './diceRollWindow';
import {
  applyActionSelfEffects,
  applyActionUseEffects,
  hasActionUseEffects,
} from './effectActivationUse';
import { isEntityInCombat, isEntityOwnTurn } from './encounterTurn';
import { refuseWhilePaused } from './pauseLock';
import { buildRollBonusEvaluator } from './rollBonusEvaluator';
import { runRollAction } from './serverRolls';
import { refuseWhileSheetEditing } from './sheetEditLock';
import { discardSpellTemplate } from './spellResolutionShared';
import { useBonusDamageParts } from './useBonusDamageParts';
import { listAmbientEffects } from './useResolvedStats';
import { refuseOutOfReach } from './useSceneRangeCheck';
import { useSpellResolution } from './useSpellResolution';
import { useWorldEntities } from './useWorldEntities';

/** Разделитель раздела статблока и названия в ключе источника действия */
const ACTION_SOURCE_SEPARATOR = '/';

/** Чем входы действия существа различаются */
export interface CreatureActionPort {
  /** Существо */
  creatureId: string;
  /** Раздел статблока: по нему — трата хода и «одна атака за ход» */
  section: CreatureActionSectionKey | undefined;
  /**
   * Действие не совершить сейчас: лист — уведомлением, панель — в чат
   *
   * @param title - заголовок отказа
   * @param reason - почему
   */
  refuse: (title: string, reason: string) => void;
  /**
   * Запись без броска и без эффектов («Ловкий побег»): показать, что существо
   * сделало, — лист отправляет карточку, панель — описание строкой
   */
  announce: (action: CreatureAction) => void;
}

/**
 * Существо мира с данными системы — в момент обращения.
 *
 * @param creatureId - существо
 * @returns существо либо `undefined`
 */
function readCreature(creatureId: string): DnDCreature | undefined {
  const entity = useWorldEntities().findCurrentDndEntity(creatureId);

  return entity && isDndCreature(entity) ? entity : undefined;
}

/**
 * Ключ источника действия для окна броска: раздел статблока и название
 * записи (своего id у действия нет). Один на бросок действия и на бросок
 * только урона — окно одного встаёт на место окна другого.
 *
 * @param creature - существо
 * @param port - вход действия
 * @param sourceAction - запись статблока
 * @returns ключ источника
 */
function buildActionSourceKey(
  creature: DnDCreature,
  port: CreatureActionPort,
  sourceAction: CreatureAction,
): string {
  return buildRollSourceKey(
    creature.id,
    'action',
    `${port.section ?? ''}${ACTION_SOURCE_SEPARATOR}${sourceAction.name}`,
  );
}

/**
 * Трата хода раздела («Замедление») и самого действия (перезарядка, «раз в
 * N ходов») — когда действие точно идёт: отказ по дистанции их не тратит.
 * Удар вне своего хода при запрете провоцированных атак предупреждается здесь
 * же, до окна броска.
 *
 * @param port - вход действия
 * @param sourceAction - запись статблока
 * @param action - действие с броском; нет — действие без броска
 */
function spendCreatureActionTurn(
  port: CreatureActionPort,
  sourceAction: CreatureAction,
  action?: CreatureAction,
): void {
  // Перезарядка и «раз в N ходов» — у записи статблока, а не у выбранного
  // вида атаки: ключ журнала держится за запись
  spendLimitedTarget(port.creatureId, resolveActionLimitTarget(sourceAction));

  const isAttack =
    action !== undefined && isCreatureAttackAction(port.section, action);

  if (port.section) {
    recordEntityActionSpend(
      port.creatureId,
      resolveCreatureSectionCost(port.section),
      isAttack,
    );
  }

  if (isAttack) {
    warnOpportunityAttack(port.creatureId);
  }
}

/**
 * Почему записи сейчас не совершить: запрет траты хода, вторая атака под
 * «одной атакой за ход» либо потраченная перезарядка.
 *
 * @param creature - существо
 * @param port - вход действия
 * @param sourceAction - запись статблока
 * @returns причина либо `null`
 */
function findStartBlock(
  creature: DnDCreature,
  port: CreatureActionPort,
  sourceAction: CreatureAction,
): string | null {
  const turnBlock = port.section
    ? findCreatureActionBlock(
        resolveEntityActionBlocks(
          creature,
          listAmbientEffects(creature.id),
          isEntityInCombat(creature.id),
        ),
        port.section,
        sourceAction,
        isEntityOwnTurn(creature.id),
      )
    : null;

  return turnBlock ?? findActionLimitBlock(creature, sourceAction);
}

/**
 * Совершает действие существа: запрет трат хода, вид атаки, затем либо
 * эффекты без броска, либо дистанция, трата хода, урон «или», шаблон и окно.
 *
 * @param sourceAction - действие; вид атаки и эффекты ещё не выбраны
 * @param port - вход действия
 */
export function startCreatureAction(
  sourceAction: CreatureAction,
  port: CreatureActionPort,
): void {
  // Лист существа в режиме правки — действие ждёт «Сохранить» или отмены
  if (refuseWhileSheetEditing(port.creatureId)) {
    return;
  }

  // Игра на паузе — действие не начинается
  if (refuseWhilePaused()) {
    return;
  }

  const creature = readCreature(port.creatureId);

  if (!creature) {
    port.refuse(CREATURE_ACTION_BLOCKED_TITLE, CREATURE_ACTION_MISSING_REASON);

    return;
  }

  // Запрет трат хода («Электрошок» — нет реакций), вторая атака действием
  // под «одной атакой за ход» и потраченная перезарядка
  const blocked = findStartBlock(creature, port, sourceAction);

  if (blocked) {
    port.refuse(CREATURE_ACTION_BLOCKED_TITLE, blocked);

    return;
  }

  runCreatureActionChoices(
    sourceAction,
    creature.id,
    (action, attackChoice) => {
      // Действие без броска только накладывает эффекты — на само существо или
      // на выбранную цель; окна броска нет — тип урона на выбор спрашивает
      // плашка, получателя «на цель» выбирают на карте
      if (!hasCreatureActionRoll(action)) {
        spendCreatureActionTurn(port, sourceAction);

        // Записи без броска и эффектов накладывать нечего: что существо
        // сделало, показывает запись в чате
        if (!hasActionUseEffects(action)) {
          port.announce(action);

          return;
        }

        applyActionUseEffects(action, creature.id);

        return;
      }

      // Дистанция — только у прямых атак (область выбирается шаблоном)
      let isDisadvantage = false;

      const { targetTokenId } = useTargetStore();

      if (!action.areaOfEffect && targetTokenId) {
        const rangeCheck = checkCreatureActionRangeOnScene(
          action,
          creature.id,
          targetTokenId,
        );

        if (rangeCheck && !rangeCheck.allowed) {
          refuseOutOfReach(action.name, rangeCheck);

          return;
        }

        isDisadvantage = Boolean(rangeCheck?.disadvantage);
      }

      // Урон «или» решается после проверки дистанции: состояние и случай —
      // сразу, выбор человека — полем «Урон» в окне броска
      runWithCreatureDamageChoice(
        action,
        creature,
        (chosen, variants, announceChoice) =>
          launchCreatureAction(chosen, creature.id, (templateId) => {
            // Повторное действие заменяет своё прежнее окно: то закрывается
            // как отменённое (шаблон убирает само) и хода не потратило
            const sourceKey = buildActionSourceKey(
              creature,
              port,
              sourceAction,
            );

            // Выбор вида атаки из самого окна обновляет его на месте
            if (!attackChoice.inPlace) {
              closeRollWindow(sourceKey);
            }

            /**
             * Можно ли ещё действовать. Окно могло простоять, пока ход заняло
             * другое действие, — тогда отказ с причиной.
             *
             * @returns `false`, если действия не будет
             */
            const checkAction = (): boolean => {
              const actor = readCreature(port.creatureId);

              const actionBlock = actor
                ? findStartBlock(actor, port, sourceAction)
                : null;

              if (actionBlock) {
                port.refuse(CREATURE_ACTION_BLOCKED_TITLE, actionBlock);

                return false;
              }

              return true;
            };

            /** Действие состоялось: трата хода */
            const commitAction: RollCommit = {
              check: checkAction,
              spend: () => spendCreatureActionTurn(port, sourceAction, action),
            };

            // Ход тратит бросок окна: отказ по дистанции, неоткрывшееся и
            // закрытое без броска окно хода не тратят, шаблон убирается
            if (
              openCreatureActionRoll(chosen, creature, {
                isDisadvantage,
                ...(templateId === undefined ? {} : { templateId }),
                variants,
                sourceKey,
                commitAction,
                attackChoice,
              })
            ) {
              announceChoice();
            } else if (templateId) {
              discardSpellTemplate(templateId);
            }
          }),
      );
    },
  );
}

/**
 * Бросает только урон действия существа — без броска попадания, шаблона
 * области и траты хода: мастер кидает урон и отдельно от самого действия.
 * Без цели урон уходит в чат; по выбранной цели он ложится как попадание
 * (спасбросок действия цель бросает как обычно).
 *
 * Перезарядка и «раз в N ходов» не тратятся, эффекты действия на самом
 * существе не накладываются: это бросок костей урона, а не действие.
 *
 * @param sourceAction - действие; вид атаки ещё не выбран
 * @param port - вход действия
 */
export function startCreatureActionDamageRoll(
  sourceAction: CreatureAction,
  port: CreatureActionPort,
): void {
  // Лист существа в режиме правки — числа урона ещё не сохранены
  if (refuseWhileSheetEditing(port.creatureId)) {
    return;
  }

  // Игра на паузе: урон по выбранной цели меняет её хиты
  if (refuseWhilePaused()) {
    return;
  }

  const creature = readCreature(port.creatureId);

  if (!creature) {
    port.refuse(CREATURE_ACTION_BLOCKED_TITLE, CREATURE_ACTION_MISSING_REASON);

    return;
  }

  runCreatureActionChoices(
    sourceAction,
    creature.id,
    (action, attackChoice) => {
      runWithCreatureDamageChoice(
        action,
        creature,
        (chosen, variants, announceChoice) => {
          // Окно урона встаёт на место открытого окна того же действия
          const sourceKey = buildActionSourceKey(creature, port, sourceAction);

          if (
            openCreatureActionRoll(chosen, creature, {
              variants,
              sourceKey,
              damageOnly: true,
              attackChoice,
            })
          ) {
            announceChoice();
          }
        },
      );
    },
  );
}

/** Условия броска действия существа: всё, кроме самого действия и существа */
export interface CreatureActionRollOptions {
  /** Стартовать с помехой (проверка дистанции) */
  isDisadvantage?: boolean;
  /** Размещённый шаблон области */
  templateId?: string;
  /** Наборы урона «или» на выбор в окне; пусто — набор один */
  variants?: readonly CreatureDamageVariant[];
  /** Источник действия: окно встаёт на место прежнего окна того же действия */
  sourceKey?: string;
  /**
   * Действие состоялось: вызывающий тратит ход; `false` — действия не будет.
   * У действия с окном зовётся броском окна, у действия без урона — сразу
   */
  commitAction?: RollCommit;
  /**
   * Только урон: броска попадания и эффектов на самом существе нет, урон по
   * выбранной цели ложится как попадание
   */
  damageOnly?: boolean;
  /**
   * Выбор перед атакой: вид атаки для подписи броска и переключатель вида в
   * окне; нет — выбирать не из чего
   */
  attackChoice?: AttackChoiceView;
}

/**
 * Окно броска действия существа — многочастный путь, общий с заклинаниями и
 * оружием. Атаки — с броском попадания (пустой бонус — +0); спасброски,
 * область и автопопадание — без него, спасброски и эффекты разбирает
 * оркестратор по каждой задетой цели.
 *
 * @param action - действие существа
 * @param creature - существо-источник
 * @param options - условия броска; без них — обычный бросок действия
 * @returns `true` — окно открылось или действие без урона применено сразу
 */
export function openCreatureActionRoll(
  action: CreatureAction,
  creature: DnDCreature,
  options: CreatureActionRollOptions = {},
): boolean {
  const {
    isDisadvantage = false,
    templateId,
    variants = [],
    sourceKey,
    commitAction,
    damageOnly = false,
    attackChoice,
  } = options;

  const { buildCreatureRollSetup, buildTargetHpContext } =
    useBonusDamageParts();

  // Нет бонуса — бросок попадания всё равно идёт с +0; без броска только
  // спасбросок, область и автопопадание
  const attackModifier = damageOnly
    ? undefined
    : resolveCreatureActionAttackBonus(action);

  const hasAttackRoll = attackModifier !== undefined;
  const effects = collectActiveEffects(creature);

  // Хиты цели для @target.* — только у одиночной цели (не у области)
  const targetHp = action.areaOfEffect ? undefined : buildTargetHpContext();

  // Полные хиты — тем же правилом, что у заклинаний и оружия (с эффектами на
  // максимум)
  const targetIsFull = action.areaOfEffect
    ? undefined
    : isTargetAtFullHp(useTargetStore().getTargetActor());

  /**
   * Части и псевдо-заклинание броска по действию.
   *
   * @param variantAction - действие набора урона
   * @returns данные броска
   */
  const buildSetup = (variantAction: CreatureAction): CreatureRollSetup =>
    buildCreatureRollSetup({
      action: variantAction,
      creature,
      effects,
      targetIsFull,
      targetType: targetHp?.creatureType,
    });

  /**
   * Применение брошенных частей набора.
   *
   * @param chosenAction - действие с решённым типом урона
   * @param actionSpell - его псевдо-заклинание
   * @param parts - брошенные части; у действия без урона — пусто
   * @param attack - снимок броска атаки, если бросок попадания был
   * @param targetId - цель, по которой бросало окно
   */
  const applyParts = (
    chosenAction: CreatureAction,
    actionSpell: Spell,
    parts: RolledSpellDamagePart[],
    attack?: AttackRollSnapshot,
    targetId?: string | null,
  ): void =>
    applyCreatureActionParts(
      creature.id,
      chosenAction,
      actionSpell,
      parts,
      templateId,
      attack,
      !damageOnly,
      targetId,
    );

  // У каждого набора урона «или» свои части, тип урона на выбор и применение
  const rollVariants = buildCreatureRollVariants(
    action,
    variants,
    buildSetup,
    applyParts,
  );

  const [primary] = rollVariants;

  if (!primary) {
    return false;
  }

  // «Только урон» у записи без урона бросать нечего
  if (damageOnly && primary.damageParts.length === 0) {
    return false;
  }

  /** Действия не будет: шаблон с карты убирается */
  const discardTemplate = (): void => {
    if (templateId) {
      discardSpellTemplate(templateId);
    }
  };

  // Спасбросок или область без урона: бросать существу нечего — цели
  // спасаются сами, эффекты ложатся по исходу
  if (
    runDamagelessCreatureAction(
      action,
      rollVariants,
      (chosenAction) => buildSetup(chosenAction).pseudoSpell,
      (chosenAction, actionSpell, parts) => {
        // Окна нет: ход тратится вместе с применением. Тип урона мог бросать
        // сервер — за это время ход заняло бы другое действие
        if (commitAction && !commitRoll(commitAction)) {
          discardTemplate();

          return;
        }

        applyParts(chosenAction, actionSpell, parts);
      },
      { actorId: creature.id, onAbandon: discardTemplate },
    )
  ) {
    return true;
  }

  const actionAttackRoll = hasAttackRoll
    ? resolveTargetedAttackRoll(
        creature,
        getAttackFlagCategory(action.rangeType),
        { forceDisadvantage: isDisadvantage },
      )
    : undefined;

  // Цель сменили при открытом окне: режим и помеха дистанции — по новой цели
  const resolveRollMode = (): TargetedAttackRoll => {
    const current = readCreature(creature.id) ?? creature;
    const { targetTokenId } = useTargetStore();

    const rangeCheck =
      !action.areaOfEffect && targetTokenId
        ? checkCreatureActionRangeOnScene(action, current.id, targetTokenId)
        : null;

    return resolveTargetedAttackRoll(
      current,
      getAttackFlagCategory(action.rangeType),
      { forceDisadvantage: Boolean(rangeCheck?.disadvantage) },
    );
  };

  // Вид атаки — в подписи броска: с ней он попадает в запись броска в чате.
  // В заголовке окна его нет: там он виден переключателем
  const rollLabel = withAttackKindNote(action.name, attackChoice?.note);

  // Заголовок действия: «Атака — …» у атаки, иначе название записи
  const actionTitle = hasAttackRoll
    ? `${CREATURE_ACTIONS_BLOCK_LABELS.attackRollPrefix}${action.name}`
    : action.name;

  const opened = openDiceRollWindow(
    {
      title: damageOnly
        ? `${DAMAGE_ONLY_ROLL_TITLE_PREFIX}${action.name}`
        : actionTitle,
      rollLabel,
      rollSwitches: attackChoice?.rollSwitches,
      actorName: creature.name,
      rollButtonText: hasAttackRoll
        ? CREATURE_ACTION_MENU_LABELS.attack
        : SPELL_DAMAGE_ROLL_BUTTON,
      formula: primary.formula,
      attackModifier,
      evaluateBonusRollFormulas: hasAttackRoll
        ? buildRollBonusEvaluator(
            () => readCreature(creature.id),
            getAttackBonusKey(action.rangeType),
          )
        : undefined,
      initialRollMode: actionAttackRoll?.mode ?? 'normal',
      rollModeReasons: actionAttackRoll?.reasons,
      resolveRollMode: hasAttackRoll ? resolveRollMode : undefined,
      sneakAttack: hasAttackRoll ? buildSetup(action).sneakAttack : undefined,
      incomingAttackType: getAttackFlagCategory(action.rangeType),
      damageType: primary.damageType,
      damageParts: primary.damageParts,
      evaluateBonusDamageParts: primary.evaluateBonusDamageParts,
      onRollParts: primary.onRollParts,
      damageTypeChoice: primary.damageTypeChoice,
      damageVariants: variants.length > 0 ? rollVariants : undefined,
      // Отмена окна обязана убрать шаблон: он размещается ДО броска
      onCancel: templateId ? () => discardSpellTemplate(templateId) : undefined,
      // Расход одноразовых эффектов «следующей атаки» на броске атаки существа
      attackerId: creature.id,
    },
    {
      ...(sourceKey === undefined ? {} : { sourceKey }),
      ...(commitAction ? { commit: commitAction } : {}),
      ...(attackChoice?.inPlace ? { inPlace: true } : {}),
    },
  );

  return opened !== null;
}

/**
 * Применяет брошенные части действия через многочастный оркестратор
 * (спасброски целей, защиты по типу, шаблон области, единая запись хитов),
 * затем эффекты действия на самом существе.
 *
 * @param creatureId - существо-источник
 * @param action - действие (источник Сл спасброска)
 * @param pseudoSpell - псевдо-заклинание действия
 * @param parts - брошенные части урона
 * @param templateId - размещённый шаблон области
 * @param attack - снимок броска атаки: стороны удара считаются с эффектами,
 *   которые бросок израсходовал
 * @param withSelfEffects - накладывать эффекты действия на самом существе;
 *   у броска «только урон» их нет — действие не совершалось
 * @param targetId - цель, по которой бросало окно; нет — окна не было, и
 *   берётся выбранная сейчас
 */
export function applyCreatureActionParts(
  creatureId: string,
  action: CreatureAction,
  pseudoSpell: Spell,
  parts: RolledSpellDamagePart[],
  templateId: string | undefined,
  attack?: AttackRollSnapshot,
  withSelfEffects = true,
  targetId?: string | null,
): void {
  const socket = useChatStore().getSocket();
  const actors = listAttackResolutionEntities(attack);
  const templateStore = useSpellTemplateStore();

  const cachedTemplate = templateId
    ? (templateStore.getPlacedTemplate(templateId) ?? null)
    : null;

  if (templateId) {
    templateStore.removePlacedTemplate(templateId);
  }

  if (actors.length > 0 && socket) {
    runRollAction(
      useSpellResolution().resolveSpellDamageWithParts(
        {
          spell: pseudoSpell,
          damageTotal: 0,
          spellSaveDC: resolveCreatureActionSaveDc(action),
          actors,
          socket,
          casterId: creatureId,
          attack,
          targetId,
        },
        parts,
        { scene: useWorldStore().currentScene, cachedTemplate },
      ),
    );
  }

  if (templateId) {
    templateStore.deleteTemplate(templateId);
  }

  if (withSelfEffects) {
    applyActionSelfEffects(action, creatureId);
  }
}
