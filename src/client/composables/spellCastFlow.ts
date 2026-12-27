/**
 * Разбор каста заклинания персонажа — один на лист и горячую панель.
 *
 * Раньше лист (`ActorSpellsTab.vue`) и горячая панель (`dnd5eMacros.ts`)
 * держали по своей копии всего каста — проверки, выбор целей и снарядов,
 * сборку окна броска, обработчики подтверждения, списание ячейки, — и копии
 * разошлись: панель открывала окно броска у заклинания со спасброском без
 * урона, не тратила заряд врождённого заклинания, списывала ячейку со старой
 * копии листа, считала полные хиты цели без эффектов на максимум иначе, чем
 * лист. Здесь один путь; входы различаются только портом заклинателя
 * ({@link SpellCasterPort}): откуда читать лист, как записать ячейку и заряд,
 * как сказать «нельзя».
 *
 * Функции — верхнего уровня, а не замыкания внутри компонента: их проверяют
 * тесты с подменённым окружением.
 */

import type { MeasurementTemplate } from '@vtt/shared';
import type {
  DnDActor,
  DnDSceneEntity,
  EffectPaid,
  RollContext,
  Spell,
  SpellCastPlan,
  SpellFreeCast,
} from '@vtt/shared/system/dnd.js';

import type { RollWindowPrice } from '../ui/actor/diceRollTypes';
import type { AttackRollSnapshot } from './attackRollSnapshot';
import type { CastDice, CastDicePlan } from './castDice';
import type { DeferredPay } from './deferredPay';
import type { RollCommit, RollSlotChoice } from './diceRollWindow';
import type { ProjectileAttackSetup } from './projectileVolley';
import type { SpellCasterSource } from './spellCastCompletion';
import type {
  SpellEffectTargets,
  SpellTargetEffectsSource,
} from './spellEffectTargeting';
import type { CastRollContext } from './spellResolutionShared';
import type {
  RolledSpellDamagePart,
  SpellDamagePartInput,
} from './useSpellResolution';

import { useModalManager } from '@/shared_ui/composables/useModalManager';
import { useActionPromptStore } from '@/stores/actionPromptStore';
import { useChatStore } from '@/stores/chatStore';
import { useProjectileStore } from '@/stores/projectileStore';
import { useSpellTemplateStore } from '@/stores/spellTemplateStore';
import { useTargetStore } from '@/stores/targetStore';
import { useWorldStore } from '@/stores/worldStore';
import { generateId } from '@vtt/shared';
import {
  areaOriginatesFromCaster,
  bindSourcePaid,
  calculateSpellAttackModifier,
  fillPendingPaid,
  findCastLevelBlock,
  findSpellCastBlock,
  formatConditionalDamageDisplay,
  getAvailableSpellLevels,
  getCastProjectileCount,
  getDamageTemplateColor,
  getEffectiveSpellDamageParts,
  getPactSlotInfo,
  getSpellPrimaryDamageType,
  getTotalLevel,
  hasTargetToken,
  isAfterHitSpell,
  isDndActor,
  isDndSceneEntity,
  isSpellAreaPlacedAtRange,
  isTargetAtFullHp,
  isVerbalSpellCast,
  limitCastLevels,
  maskPendingPaid,
  MAX_SPELL_SLOT_LEVEL,
  needsSpellEffectTargets,
  resolveCastSlot,
  resolveDamagePartsForCast,
  resolveEntityActionBlocks,
  resolveEntityCreatureType,
  resolvePlannedDamageTotal,
  resolveSpellAreaAtLevel,
  resolveSpellCastCost,
  resolveSpellcastingAbility,
  resolveSpellCastPlan,
  resolveSpellDamageFormula,
  resolveSpellFreeCast,
  resolveSpellSaveDC,
  retypeCasterSpellDamage,
  SPELL_ATTACK_KEY,
  spellIsHealing,
  withFlatDamageBonus,
  withFlatFormulaBonus,
  withLiveSpellUses,
  withSpentFreeCast,
  withSpentSpellSlot,
  withSpentSpellUse,
} from '@vtt/shared/system/dnd.js';

import {
  ACTOR_SPELLS_TAB_LABELS,
  AFTER_HIT_SPELL_LABELS,
  DAMAGE_ONLY_ROLL_TITLE_PREFIX,
  SPELL_CAST_PROMPT_ID_PREFIX,
  SPELL_FREE_CAST_LABELS,
  SPELL_MENU_LABELS,
  SPELL_ROLL_BUTTON_LABELS,
} from '../ui/actor/constants';
import { EFFECT_QUESTION_PROMPT_MODAL } from '../ui/effect/constants';
import { recordEntityActionSpend } from './actionSpend';
import {
  completeWithApplyTimeRolls,
  runWithApplyTimeRolls,
  runWithUnpaidDice,
} from './applyTimeRolls';
import { chooseAreaCastLevel } from './areaCastLevelChoice';
import { resolveTargetedAttackRoll } from './attackRollMode';
import { listAttackResolutionEntities } from './attackRollSnapshot';
import { planCastDice } from './castDice';
import { runWithCastFailureAndPay } from './castFailure';
import {
  requestDamageTypeChoiceFor,
  runWithDamageTypeChoices,
} from './damageTypeChoice';
import {
  buildRollSourceKey,
  closeRollWindow,
  commitRoll,
  openDiceRollWindow,
} from './diceRollWindow';
import { runWithEffectVariants } from './effectVariantChoice';
import { isEntityInCombat } from './encounterTurn';
import { changeEntitySheet } from './entitySheetWrite';
import { refuseWhilePaused } from './pauseLock';
import { planProjectileVolley } from './projectileVolley';
import {
  buildRollBonusEvaluator,
  collectProjectileRollBonuses,
} from './rollBonusEvaluator';
import { rollPaid } from './rollRepeatOffer';
import { runRollAction } from './serverRolls';
import { refuseWhileSheetEditing } from './sheetEditLock';
import {
  afterSpellCast,
  completeSpellCast,
  SPELL_CAST_KEY_PREFIX,
} from './spellCastCompletion';
import { beginSpellCast, setSpellCastLevel } from './spellCasts';
import {
  applySpellTargetEffects,
  createChosenEffectTargets,
  createProjectileCastValidator,
  requestProjectileTargets,
  requestSpellEffectTargets,
  settleNoRollSpellTargets,
  validateProjectileTargets,
} from './spellEffectTargeting';
import { announceSilentCast, rememberCastRoll } from './spellResolutionShared';
import {
  useBonusDamageParts,
  withFlatDamageBonusPart,
} from './useBonusDamageParts';
import { dispatchSpellCastTriggers } from './useEffectTriggerEvents';
import {
  collectEffectsWithAuras,
  listAmbientEffects,
  resolveEntityStats,
} from './useResolvedStats';
import {
  getSpellMaxRangeOnScene,
  isSpellCastBlockedByRange,
  isSpellTargetBlockedByRange,
} from './useSceneRangeCheck';
import { useSpellResolution } from './useSpellResolution';
import { useWorldEntities } from './useWorldEntities';
import { applyWeaponAttackParts } from './weaponAttackRoll';

/** Событие ухода со страницы: недоведённый каст убирается и по нему */
const PAGE_UNLOAD_EVENT = 'beforeunload';

/** Свойства окна броска для выбора круга и списания ячейки */
interface SpellSlotWindowProps {
  /** Круг по умолчанию; у заговора круга нет */
  spellLevel: number | undefined;
  availableSpellLevels: number[];
  spellLevelLocked: boolean;
  /** Круг ячеек договора; 0 — ячеек договора нет */
  pactSlotLevel: number;
  /** Списание ячейки; у заклинания с зарядами ячейка не тратится */
  onSpellSlotConsume:
    | ((castLevel: number, consumeSlot: boolean, isPactSlot: boolean) => void)
    | undefined;
}

/** Почему каст не начался: заголовок и пояснение */
export interface SpellCastRefusal {
  title: string;
  description: string;
}

/**
 * Заклинатель общего разбора каста. Входы (лист, горячая панель) собирают его
 * одной фабрикой {@link createSpellCasterPort} и различаются только отказом:
 * лист — уведомлением, панель — строкой в чат.
 */
export interface SpellCasterPort {
  /** Заклинатель */
  casterId: string;
  /** Лист заклинателя сейчас; нет — заклинатель ушёл из мира */
  readCaster: () => DnDActor | undefined;
  /** Списывает ячейку выбранного круга (зовётся только при `consumeSlot`) */
  spendSlot: (castLevel: number, isPactSlot: boolean) => void;
  /** Списывает заряд заклинания с зарядами (врождённого) */
  spendUse: (spell: Spell) => void;
  /** Списывает единицу ресурса листа за наложение без ячейки */
  spendFreeCast: (counterKey: string) => void;
  /** Каст не начался: говорит почему */
  refuse: (spell: Spell, refusal: SpellCastRefusal) => void;
}

/**
 * Заклинатель мира: лист читается из мира в момент обращения, ячейка и заряд
 * пишутся помощником записи листа из свежей сущности.
 *
 * Не через `emit` и `props` компонента: ячейку списывает бросок окна, а окно
 * живёт в менеджере окон и переживает вкладку и лист — `emit`
 * размонтированного компонента ничего не делает, и каст проходил бы даром.
 * Черновик листа в режиме правки — правка владельцем; каст идёт от мира.
 *
 * @param actorId - заклинатель
 * @param refuse - отказ входа: лист — уведомлением, панель — в чат
 * @returns порт заклинателя
 */
export function createSpellCasterPort(
  actorId: string,
  refuse: SpellCasterPort['refuse'],
): SpellCasterPort {
  return {
    casterId: actorId,
    readCaster: () => {
      const caster = useWorldEntities().findCurrentDndEntity(actorId);

      return caster && isDndActor(caster) ? caster : undefined;
    },
    spendSlot: (castLevel, isPactSlot) => {
      changeEntitySheet(actorId, (caster) => {
        const slot = isDndActor(caster)
          ? findCastSlot(caster, castLevel, isPactSlot)
          : null;

        return slot && isDndActor(caster)
          ? {
              ...caster,
              system: withSpentSpellSlot(
                caster.system,
                castLevel,
                slot.isPactSlot,
              ),
            }
          : null;
      });
    },
    spendUse: (spell) => {
      changeEntitySheet(actorId, (caster) => ({
        ...caster,
        spells: withSpentSpellUse(caster.spells ?? [], spell.id),
      }));
    },
    spendFreeCast: (counterKey) => {
      changeEntitySheet(actorId, (caster) =>
        isDndActor(caster)
          ? {
              ...caster,
              system: withSpentFreeCast(caster.system, counterKey),
            }
          : null,
      );
    },
    refuse,
  };
}

/**
 * Какой ячейкой заклинатель оплатит каст ({@link resolveCastSlot}). Свои бонусы
 * к ячейкам считаются от итоговых чисел листа — как на вкладке.
 *
 * @param caster - заклинатель сейчас
 * @param castLevel - круг
 * @param isPactSlot - просят потратить ячейку договора
 * @returns ячейка либо `null`
 */
function findCastSlot(
  caster: DnDActor,
  castLevel: number,
  isPactSlot: boolean,
): ReturnType<typeof resolveCastSlot> {
  return resolveCastSlot(
    caster,
    castLevel,
    isPactSlot,
    resolveEntityStats(caster).abilityBonusContext,
  );
}

/** Где шаблон области каста */
export interface SpellCastTemplate {
  /** Размещённый шаблон: читается и снимается в момент применения */
  id: string;
}

/**
 * Каст «сразу после попадания» (`afterHitSpellCast.ts`): заклинание идёт по
 * цели удара, а его урон — урон этой атаки
 */
export interface AfterHitCast {
  /** Цель удара: каст ложится только на неё */
  targetId: string;
  /** Удар был критическим: кости урона заклинания удваиваются */
  critical: boolean;
  /**
   * Сообщение чата с броском удара. Урон заклинания — урон этой атаки: он
   * дописывается в карточку удара своим дополнением с записью урона, и под ним
   * работают те же «Отменить», «Половина» и «Не крит», что под уроном удара.
   * Нет — итог заклинания идёт отдельной карточкой
   */
  attackMessageId?: string;
}

/** Что известно о касте, когда открывается окно */
export interface SpellCastWindowOptions {
  /** Шаблон области */
  template?: SpellCastTemplate;
  /** Круг, выбранный до окна */
  lockedLevel?: number;
  /** Цели эффекта, выбранные до окна */
  effectTargets?: SpellEffectTargets;
  /** Каст сразу после попадания; нет — обычный каст */
  afterHit?: AfterHitCast;
  /** Наложение без ячейки за счёт ресурса листа; нет — ячейкой */
  freeCast?: SpellFreeCast;
  /** Цена сверх ячейки: списывается вместе с ходом и ячейкой; нет — её нет */
  pay?: DeferredPay;
}

/** Чем каст отличается от обычного: «после попадания», «без ячейки», цена */
export type SpellCastExtras = Pick<
  SpellCastWindowOptions,
  'afterHit' | 'freeCast' | 'pay'
>;

/**
 * Каст, окно которого открыто: числа заклинателя, план, собранные формулы и
 * изменяемое состояние (заклинание после выбора типа урона, попадание,
 * применён ли). Его получают обработчики окна.
 */
export interface SpellCastSession {
  port: SpellCasterPort;
  /** Ключ каста: применение окна доводит каст один раз */
  castKey: string;
  plan: SpellCastPlan;
  /** Каст идёт снарядами */
  hasProjectiles: boolean;
  /** Назначенные сейчас цели снарядов — этого каста; без снарядов — `false` */
  isCurrentProjectileCast: () => boolean;
  /** Формула одной части с подставленными числами (одиночный путь, снаряды) */
  resolvedDamageFormula: string;
  /** Плоский бонус эффектов к урону заклинаниями */
  flatSpellDamageBonus: number;
  /** Сборщик бонус-частей урона на момент броска */
  evaluateSpellBonusParts?: (rollContext: {
    hasAdvantage: boolean;
    hasDisadvantage: boolean;
  }) => SpellDamagePartInput[];
  template?: SpellCastTemplate;
  effectTargets?: SpellEffectTargets;
  /** Каст сразу после попадания; нет — обычный каст */
  afterHit?: AfterHitCast;
  /** Изменяемое по ходу каста */
  state: {
    /** Заклинание — после выбора типа урона окном */
    spell: Spell;
    /** Атака заклинанием-эффектом попала: эффекты на цель ложатся после каста */
    attackLanded: boolean;
    /** Окно применило каст — закрытие уже ничего не убирает */
    applied: boolean;
    /**
     * Потраченное вместе с выпавшей суммой Костей Хитов; нет — кости цены ещё
     * не брошены или сумма каста не касается
     */
    paid?: EffectPaid;
    /**
     * Кубики каста, выпавшие до оплаты: залп снарядов, кости наложения. Нет —
     * бросать было нечего
     */
    dice?: CastDice;
  };
}

/**
 * Круги, которыми заклинатель может наложить заклинание: у заклинания с
 * зарядами — его круг (ячейка не тратится), у уровневого — круги, на которые
 * остались ячейки, без запрещённых эффектами, у заговора — 0.
 *
 * @param caster - заклинатель
 * @param spell - заклинание
 * @returns доступные круги; пусто — наложить нечем
 */
export function resolveCastableSpellLevels(
  caster: DnDActor,
  spell: Spell,
): number[] {
  if (spell.uses) {
    return [spell.level];
  }

  if (spell.level <= 0) {
    return [0];
  }

  // «Не может использовать ячейки 7-го круга и выше» сужает выбор круга
  return limitCastLevels(
    resolveEntityActionBlocks(
      caster,
      listAmbientEffects(caster.id),
      isEntityInCombat(caster.id),
    ),
    spell,
    listSlotSpellLevels(caster, spell),
  );
}

/**
 * Круги, на которые у заклинателя остались ячейки, — до запретов эффектов.
 * Свои бонусы к ячейкам считаются от итоговых чисел листа — как на вкладке.
 *
 * @param caster - заклинатель
 * @param spell - заклинание
 * @returns круги не ниже круга заклинания
 */
function listSlotSpellLevels(caster: DnDActor, spell: Spell): number[] {
  const stats = resolveEntityStats(caster);

  return getAvailableSpellLevels(caster, spell.level, MAX_SPELL_SLOT_LEVEL, {
    abilityMods: stats.abilityMods,
    proficiencyBonus: stats.proficiencyBonus,
  });
}

/**
 * Почему каст не начнётся: запрет трат хода, нет зарядов, все круги под
 * запретом, нет ячеек.
 *
 * @param caster - заклинатель
 * @param spell - заклинание (после выбора варианта)
 * @param availableLevels - доступные круги
 * @returns причина либо `null`
 */
export function findSpellCastRefusal(
  caster: DnDActor,
  spell: Spell,
  availableLevels: readonly number[],
): SpellCastRefusal | null {
  // Заклинания с зарядами не тратят ячейки: проверяются только заряды
  if (
    spell.uses
    && spell.uses.recovery !== 'atWill'
    && spell.uses.current <= 0
  ) {
    return {
      title: ACTOR_SPELLS_TAB_LABELS.noUsesTitle,
      description: ACTOR_SPELLS_TAB_LABELS.noUsesText,
    };
  }

  if (spell.uses || spell.level <= 0 || availableLevels.length > 0) {
    return null;
  }

  // Ячейки есть, но все под запретом круга — причина словами
  const levelBlock = findCastLevelBlock(
    resolveEntityActionBlocks(
      caster,
      listAmbientEffects(caster.id),
      isEntityInCombat(caster.id),
    ),
    spell,
    listSlotSpellLevels(caster, spell),
  );

  return levelBlock
    ? {
        title: ACTOR_SPELLS_TAB_LABELS.castBlockedTitle,
        description: levelBlock,
      }
    : {
        title: ACTOR_SPELLS_TAB_LABELS.noSlotsTitle,
        description: `${ACTOR_SPELLS_TAB_LABELS.noSlotsTextPrefix}${spell.level}${ACTOR_SPELLS_TAB_LABELS.noSlotsTextSuffix}`,
      };
}

/**
 * Почему заклинатель не может потратить на каст ход прямо сейчас: запрет
 * траты или колдовства (`findSpellCastBlock`) либо, у заклинания «сразу после
 * попадания», уже потраченное в этом ходу бонусное действие. Траты хода
 * считаются только в бою: вне боя отметка прошлого боя каст не держит.
 *
 * @param caster - заклинатель
 * @param spell - заклинание
 * @returns причина либо `null`
 */
function findSpellTurnRefusal(
  caster: DnDActor,
  spell: Spell,
): SpellCastRefusal | null {
  const blocks = resolveEntityActionBlocks(
    caster,
    listAmbientEffects(caster.id),
    isEntityInCombat(caster.id),
  );

  const blocked = findSpellCastBlock(blocks, spell);

  if (blocked) {
    return {
      title: ACTOR_SPELLS_TAB_LABELS.castBlockedTitle,
      description: blocked,
    };
  }

  // Бонусное действие хода уже ушло (кара этого хода, другое бонусное
  // действие): второго нет
  return isAfterHitSpell(spell) && blocks.bonusActionSpent
    ? {
        title: ACTOR_SPELLS_TAB_LABELS.castBlockedTitle,
        description: AFTER_HIT_SPELL_LABELS.bonusSpentText,
      }
    : null;
}

/**
 * Начинает каст: запрет трат хода, замена типа урона заклинания, заряды и
 * ячейки, затем выбор целей эффекта, снарядов, круга области или
 * подтверждение — и дальше оплата и окно. Ход и заряд тратятся, когда каст
 * состоялся (окно открылось, каст применён сразу или сорвался).
 *
 * @param sourceSpell - заклинание; варианты эффектов ещё не выбраны
 * @param port - заклинатель
 */
export function startSpellCast(
  sourceSpell: Spell,
  port: SpellCasterPort,
): void {
  // Лист заклинателя в режиме правки — каст ждёт «Сохранить» или отмены
  if (refuseWhileSheetEditing(port.casterId)) {
    return;
  }

  // Игра на паузе — действие не начинается
  if (refuseWhilePaused()) {
    return;
  }

  const caster = port.readCaster();

  if (!caster) {
    return;
  }

  // Запрет трат хода («Электрошок» — нет реакций, бонусное действие уже
  // ушло) — до выбора варианта: окно, которое всё равно откажет, не
  // открывается
  const turnRefusal = findSpellTurnRefusal(caster, sourceSpell);

  if (turnRefusal) {
    port.refuse(sourceSpell, turnRefusal);

    return;
  }

  // «Можете изменить тип урона заклинания» — тип становится выбором
  runWithEffectVariants(
    retypeCasterSpellDamage(sourceSpell, caster),
    (chosenSpell) => {
      // Заряды — по листу мира в этот момент: строка листа и ссылка панели
      // несут заклинание, каким оно было при отрисовке
      const spell = withLiveSpellUses(caster.spells, chosenSpell);
      const availableLevels = resolveCastableSpellLevels(caster, spell);
      const refusal = findSpellCastRefusal(caster, spell, availableLevels);
      const freeCast = resolveSpellFreeCast(caster, spell);

      // Нет ячеек, но есть ресурс «без ячейки» — каст идёт без ячейки
      if (refusal && !freeCast) {
        port.refuse(spell, refusal);

        return;
      }

      if (!freeCast) {
        chooseSpellCastTargets(spell, caster, port, availableLevels);

        return;
      }

      chooseSpellCastPayment(spell, freeCast, refusal === null, (useFree) => {
        if (useFree) {
          chooseSpellCastTargets(spell, caster, port, [spell.level], {
            freeCast,
          });

          return;
        }

        chooseSpellCastTargets(spell, caster, port, availableLevels);
      });
    },
    caster.id,
  );
}

/**
 * Чем платить за каст, когда у заклинания есть ресурс «без ячейки»: плашка
 * вопроса «Ячейкой» / «Без ячейки: <ресурс> 1/1». Ячеек нет — вопроса нет,
 * каст идёт без ячейки. Закрытая плашка — отказ от каста.
 *
 * @param spell - заклинание
 * @param freeCast - ресурс с остатком
 * @param hasSlots - есть ячейки, которыми заклинание можно наложить
 * @param proceed - продолжение: `true` — без ячейки
 */
function chooseSpellCastPayment(
  spell: Spell,
  freeCast: SpellFreeCast,
  hasSlots: boolean,
  proceed: (useFree: boolean) => void,
): void {
  if (!hasSlots) {
    proceed(true);

    return;
  }

  useModalManager().openModal(EFFECT_QUESTION_PROMPT_MODAL, {
    allowMultiple: true,
    question: SPELL_FREE_CAST_LABELS.question,
    options: [
      {
        id: SPELL_FREE_CAST_LABELS.slotOptionId,
        label: SPELL_FREE_CAST_LABELS.slotOption,
      },
      {
        id: SPELL_FREE_CAST_LABELS.freeOptionId,
        label: formatSpellFreeCastOption(freeCast),
      },
    ],
    sourceName: spell.name,
    onAnswer: (optionId: string) =>
      proceed(optionId === SPELL_FREE_CAST_LABELS.freeOptionId),
    onCancel: () => {},
  });
}

/**
 * Подпись варианта «без ячейки» — одна на вопрос каста и вопрос после
 * попадания: «без ячейки: Удар паладина 1/1».
 *
 * @param freeCast - ресурс с остатком
 * @returns подпись варианта
 */
export function formatSpellFreeCastOption(freeCast: SpellFreeCast): string {
  return `${SPELL_FREE_CAST_LABELS.optionPrefix}${freeCast.name} ${freeCast.current}/${freeCast.max}`;
}

/**
 * Свойства окна броска «только урон» заклинания, общие для персонажа и
 * существа: заголовок, подпись кнопки и лечение.
 *
 * @param spell - заклинание
 * @param casterName - кто бросает
 * @returns свойства окна
 */
export function buildSpellDamageWindowProps(
  spell: Spell,
  casterName: string,
): Record<string, unknown> {
  const isHealing = spellIsHealing(spell);

  return {
    // «Урон — Лечение ран» читалось бы ошибкой: у лечения заголовок каста
    title: `${isHealing ? ACTOR_SPELLS_TAB_LABELS.rollTitlePrefix : DAMAGE_ONLY_ROLL_TITLE_PREFIX}${spell.name}`,
    rollLabel: spell.name,
    actorName: casterName,
    rollButtonText: SPELL_ROLL_BUTTON_LABELS[isHealing ? 'healing' : 'damage'],
    isHealing,
  };
}

/**
 * Бросает только урон заклинания — плитка «Урон» в строке листа. Каст тратит
 * ячейку, заряд и ход, ставит шаблон и доводит концентрацию; игрокам же нужно
 * и просто бросить кости урона (атаку бросили настоящими костями, мастер
 * попросил перебросить урон). Здесь только это: окно урона без броска
 * попадания, ничего не тратится. Без цели урон уходит в чат; по выбранной
 * цели он ложится как попадание — спасбросок заклинания цель бросает как
 * обычно. Горячая панель этим путём не ходит: там каст целиком.
 *
 * Круг выбирается в окне — усиление высшими кругами меняет кости урона; раз
 * ячейка не тратится, круги не сужаются оставшимися ячейками.
 *
 * @param sourceSpell - заклинание; замена типа урона ещё не выбрана
 * @param port - заклинатель
 */
export function startSpellDamageRoll(
  sourceSpell: Spell,
  port: SpellCasterPort,
): void {
  // Лист в режиме правки — числа урона ещё не сохранены
  if (refuseWhileSheetEditing(port.casterId)) {
    return;
  }

  // Игра на паузе: урон по выбранной цели меняет её хиты
  if (refuseWhilePaused()) {
    return;
  }

  const caster = port.readCaster();

  if (!caster) {
    return;
  }

  // «Можете изменить тип урона заклинания» — тип становится выбором
  runWithEffectVariants(
    retypeCasterSpellDamage(sourceSpell, caster),
    (spell) => {
      const stats = resolveEntityStats(caster);

      // Ступень заговора целиком заменяет базовые части урона
      const spellDamageParts = getEffectiveSpellDamageParts(
        spell,
        getTotalLevel(caster.system?.classes),
      );

      if (spellDamageParts.length === 0) {
        return;
      }

      const { buildSpellBonusEvaluator, buildTargetTypeContext } =
        useBonusDamageParts();

      // Выбранная цель — для веток урона по хитам и типу цели
      const damageParts = withFlatDamageBonus(
        resolveDamagePartsForCast(
          spell,
          caster,
          spellDamageParts,
          stats,
          isTargetAtFullHp(useTargetStore().getTargetActor()),
          buildTargetTypeContext(),
        ),
        stats.damageBonuses.spell,
      );

      // Тип урона на выбор спрашивает окно: части решает оно само, а
      // эффекты заклинания на цель получают тот же тип здесь
      let rolledSpell = spell;

      // У заклинания с зарядами круг закреплён; без усиления выбирать
      // нечего. Список кругов окно строит само — от круга заклинания
      const scalingDice =
        spell.level > 0 && !spell.uses
          ? spell.scaling?.additionalDice
          : undefined;

      openDiceRollWindow(
        {
          ...buildSpellDamageWindowProps(spell, caster.name),
          formula: damageParts[0]?.formula ?? '',
          damageType: getSpellPrimaryDamageType(spell),
          damageParts,
          evaluateBonusDamageParts: buildSpellBonusEvaluator({
            spell,
            actor: caster,
            effects: collectEffectsWithAuras(caster),
            resolvedStats: stats,
            multiTarget: false,
          }),
          damageTypeChoice: requestDamageTypeChoiceFor(
            spell,
            spell,
            (chosen) => {
              rolledSpell = chosen;
            },
          ),
          ...(scalingDice
            ? { spellLevel: spell.level, spellScalingDice: scalingDice }
            : {}),
          attackerId: caster.id,
          // Тем же разбором, что урон оружия: защиты по типу, спасбросок
          // заклинания, одна запись хитов; каст при этом не доводится
          onRollParts: (
            parts: RolledSpellDamagePart[],
            _attack?: AttackRollSnapshot,
            targetId?: string | null,
          ) =>
            applyWeaponAttackParts(
              caster.id,
              rolledSpell,
              parts,
              resolveSpellCasterSource(caster, rolledSpell).saveDc,
              { targetId },
            ),
        },
        // Окно урона встаёт на место открытого окна того же заклинания
        { sourceKey: buildRollSourceKey(caster.id, 'spell', spell.id) },
      );
    },
    caster.id,
  );
}

/**
 * Выбор, который каст делает до оплаты: цели эффекта, снаряды, круг области
 * либо подтверждение «Применить заклинание?».
 *
 * @param spell - заклинание
 * @param caster - заклинатель
 * @param port - заклинатель-порт
 * @param availableLevels - доступные круги
 * @param extras - каст без ячейки; нет — обычный
 */
function chooseSpellCastTargets(
  spell: Spell,
  caster: DnDActor,
  port: SpellCasterPort,
  availableLevels: number[],
  extras: SpellCastExtras = {},
): void {
  if (
    needsSpellEffectTargets(spell, Math.max(spell.level, ...availableLevels))
  ) {
    requestSpellEffectTargets(
      spell,
      caster.id,
      availableLevels,
      (level, targets) => {
        proceedWithSpellCast(spell, port, level, targets, extras);
      },
    );

    return;
  }

  // Снарядный режим: число снарядов зависит от контекста каста
  // (заговоры — от уровня персонажа, уровневые — от круга ячейки)
  const casterLevel = getTotalLevel(caster.system?.classes);

  const baseProjectileCount = getCastProjectileCount(spell, {
    slotLevel: availableLevels[0] ?? spell.level,
    casterLevel,
  });

  const hasProjectiles = baseProjectileCount > 0;

  // Проверка дистанции каста до выбранной цели (только одиночная цель:
  // у области и снарядов собственные механики выбора)
  if (
    !spell.areaOfEffect
    && !hasProjectiles
    && isSpellCastBlockedByRange(spell, caster.id)
  ) {
    return;
  }

  // Область: круг до шаблона (область растёт от круга), затем шаблон
  if (spell.areaOfEffect) {
    chooseAreaCastLevel(spell, availableLevels, (castLevel) => {
      proceedWithSpellCast(spell, port, castLevel, undefined, extras);
    });

    return;
  }

  if (hasProjectiles) {
    requestProjectileTargets(spell, caster.id, baseProjectileCount, {
      casterLevel,
      availableSpellLevels: availableLevels,
      onConfirm: (selectedLevel) => {
        proceedWithSpellCast(spell, port, selectedLevel, undefined, extras);
      },
    });

    return;
  }

  // Обычное заклинание — подтверждение плашкой
  const promptStore = useActionPromptStore();
  const promptId = `${SPELL_CAST_PROMPT_ID_PREFIX}${spell.id}`;

  promptStore.addPrompt({
    id: promptId,
    icon: 'tabler:wand',
    title: `${ACTOR_SPELLS_TAB_LABELS.castConfirmPrefix}${spell.name}${ACTOR_SPELLS_TAB_LABELS.castConfirmSuffix}`,
    color: 'neutral',
    actions: [
      {
        icon: 'tabler:check',
        color: 'primary',
        onClick: () => {
          promptStore.removePrompt(promptId);

          proceedWithSpellCast(
            spell,
            port,
            extras.freeCast ? spell.level : undefined,
            undefined,
            extras,
          );
        },
      },
      {
        icon: 'tabler:x',
        color: 'neutral',
        variant: 'ghost',
        onClick: () => {
          promptStore.removePrompt(promptId);
        },
      },
    ],
  });
}

/**
 * Продолжает подтверждённый каст: проверка провала каста, затем цена сверх
 * ячейки («потратьте две Кости Хитов, иначе заклинание провалится»), затем
 * сам каст — уже с потраченным в формулах заклинания и его эффектов. Списывает
 * цену бросок окна, вместе с ячейкой: закрытое окно её не берёт.
 *
 * @param sourceSpell - заклинание; цена ещё не оплачена
 * @param port - заклинатель
 * @param lockedLevel - круг, выбранный до окна
 * @param effectTargets - цели эффекта, выбранные до окна
 * @param extras - каст сразу после попадания (цель и крит удара) и без
 *   ячейки (ресурс листа)
 */
export function proceedWithSpellCast(
  sourceSpell: Spell,
  port: SpellCasterPort,
  lockedLevel?: number,
  effectTargets?: SpellEffectTargets,
  extras: SpellCastExtras = {},
): void {
  const caster = port.readCaster();

  if (!caster) {
    return;
  }

  runWithCastFailureAndPay(
    sourceSpell,
    caster,
    {
      ...(lockedLevel === undefined ? {} : { lockedLevel }),
      // Без ячейки — только базовый круг заклинания
      availableLevels: extras.freeCast
        ? [sourceSpell.level]
        : resolveCastableSpellLevels(caster, sourceSpell),
      spendTurn: () => spendSpellCastTurn(sourceSpell, port),
    },
    (spell, castLevel, pay) => {
      proceedWithPaidSpellCast(spell, port, castLevel, effectTargets, {
        ...extras,
        ...(pay ? { pay } : {}),
      });
    },
  );
}

/**
 * Трата хода кастом. «Замедление»: после действия бонусное в этот ход
 * недоступно; отказ по зарядам и ячейкам, отменённый выбор целей и шаблона
 * ход не тратят.
 *
 * @param spell - заклинание
 * @param port - заклинатель
 */
function spendSpellCastTurn(spell: Spell, port: SpellCasterPort): void {
  recordEntityActionSpend(port.casterId, resolveSpellCastCost(spell));
}

/** Чем каст платит кроме хода, заряда и ячейки */
type SpellCastPrice = Pick<SpellCastExtras, 'freeCast' | 'pay'>;

/**
 * Есть ли у каста ещё чем платить: ход, заряд заклинания с откатом
 * (врождённого), цена сверх ячейки и сама ячейка. Ничего не тратит — тратит
 * {@link spendSpellCastStart}.
 *
 * Окно могло простоять долго, а платить к броску уже нечем — заряд или ячейка
 * ушли другим окном, ход занят другим действием: тогда отказ с причиной.
 *
 * @param spell - заклинание
 * @param port - заклинатель
 * @param price - ресурс «без ячейки» и цена сверх ячейки
 * @param slot - ячейка, выбранная в окне; окна нет — её и не тратят
 * @returns `false`, если каста не будет
 */
function canStartSpellCast(
  spell: Spell,
  port: SpellCasterPort,
  price: SpellCastPrice,
  slot?: RollSlotChoice,
): boolean {
  const { freeCast, pay } = price;
  const live = port.readCaster();

  if (!live) {
    return false;
  }

  // Ценой бывает и ячейка: остальное должно найтись в том, что останется
  const caster = pay ? pay.preview() : live;

  if (!caster || !isDndActor(caster)) {
    return false;
  }

  // Ход мог уйти, пока окно стояло: бонусное действие — на кару другого
  // окна того же хода
  const turnRefusal = findSpellTurnRefusal(caster, spell);

  if (turnRefusal) {
    port.refuse(spell, turnRefusal);

    return false;
  }

  const liveUses = withLiveSpellUses(caster.spells, spell).uses;

  if (liveUses && liveUses.recovery !== 'atWill' && liveUses.current <= 0) {
    port.refuse(spell, {
      title: ACTOR_SPELLS_TAB_LABELS.noUsesTitle,
      description: ACTOR_SPELLS_TAB_LABELS.noUsesText,
    });

    return false;
  }

  // Ресурс «без ячейки» мог уйти другим окном, пока это стояло
  if (freeCast && !resolveSpellFreeCast(caster, spell)) {
    port.refuse(spell, {
      title: ACTOR_SPELLS_TAB_LABELS.noUsesTitle,
      description: SPELL_FREE_CAST_LABELS.exhaustedText,
    });

    return false;
  }

  // Последнюю ячейку могло забрать другое окно, пока летели кубики
  if (
    slot?.consumeSlot
    && slot.castLevel > 0
    && !spell.uses
    && !freeCast
    && !findCastSlot(caster, slot.castLevel, slot.isPactSlot)
  ) {
    port.refuse(spell, {
      title: ACTOR_SPELLS_TAB_LABELS.noSlotsTitle,
      description: `${ACTOR_SPELLS_TAB_LABELS.noSlotsTextPrefix}${slot.castLevel}${ACTOR_SPELLS_TAB_LABELS.noSlotsTextSuffix}`,
    });

    return false;
  }

  return true;
}

/**
 * Каст состоялся: цена сверх ячейки, ход, заряд заклинания или ресурс «без
 * ячейки». Саму ячейку следом списывает окно.
 *
 * @param spell - заклинание
 * @param port - заклинатель
 * @param price - ресурс «без ячейки» и цена сверх ячейки
 */
function spendSpellCastStart(
  spell: Spell,
  port: SpellCasterPort,
  price: SpellCastPrice,
): void {
  const { freeCast, pay } = price;

  pay?.spend();
  spendSpellCastTurn(spell, port);

  if (spell.uses && spell.uses.recovery !== 'atWill') {
    port.spendUse(spell);
  }

  if (freeCast) {
    port.spendFreeCast(freeCast.counterKey);
  }

  // Каст состоялся: засада кончается заклинанием с вербальным компонентом,
  // «Невидимость» — любым
  dispatchSpellCastTriggers(port.casterId, isVerbalSpellCast(spell));
}

/**
 * Начало каста для окна броска: проверка до кубиков, расход — после.
 *
 * @param spell - заклинание
 * @param port - заклинатель
 * @param price - ресурс «без ячейки» и цена сверх ячейки
 * @returns проверка и расход
 */
function buildSpellCastCommit(
  spell: Spell,
  port: SpellCasterPort,
  price: SpellCastPrice,
): RollCommit {
  return {
    check: (slot) => canStartSpellCast(spell, port, price, slot),
    spend: () => spendSpellCastStart(spell, port, price),
  };
}

/**
 * Каст с выбранной ценой: шаблон области — и окно; ход, заряд и цену тратит
 * бросок окна.
 *
 * @param spell - заклинание с потраченным в формулах
 * @param port - заклинатель
 * @param lockedLevel - круг, выбранный до окна
 * @param effectTargets - цели эффекта, выбранные до окна
 * @param extras - каст после попадания, без ячейки, цена сверх неё
 */
function proceedWithPaidSpellCast(
  spell: Spell,
  port: SpellCasterPort,
  lockedLevel?: number,
  effectTargets?: SpellEffectTargets,
  extras: SpellCastExtras = {},
): void {
  if (!spell.areaOfEffect) {
    openSpellCastWindow(spell, port, { lockedLevel, effectTargets, ...extras });

    return;
  }

  // Шаблон каста живёт до применения и снимается сам, поэтому размер ему
  // задаёт запись, а не игрок: без явного `false` он оставался бы
  // растягиваемым, и один и тот же конус вёл себя по-разному с листа и с
  // горячей панели
  useSpellTemplateStore().requestPlacement(
    {
      ...(resolveSpellAreaAtLevel(spell, lockedLevel) ?? spell.areaOfEffect),
      resizable: spell.areaOfEffect.resizable ?? false,
    },
    getDamageTemplateColor(getSpellPrimaryDamageType(spell)),
    port.casterId,
    (templateId) =>
      openSpellCastWindow(spell, port, {
        template: { id: templateId },
        lockedLevel,
        ...extras,
      }),
    getSpellMaxRangeOnScene(spell),
    isSpellAreaPlacedAtRange(spell),
    areaOriginatesFromCaster(spell),
  );
}

/**
 * Числа заклинателя для эффектов этого заклинания: Сл и модификатор его
 * заклинательной характеристики.
 *
 * @param caster - заклинатель
 * @param spell - заклинание
 * @returns Сл и модификатор
 */
export function resolveSpellCasterSource(
  caster: DnDActor,
  spell: Spell,
): SpellCasterSource {
  // С аурами карты, как на листе и у применения умений: аура, поднявшая
  // заклинательную характеристику, поднимает и Сл
  const stats = resolveEntityStats(caster);

  return {
    saveDc: resolveSpellSaveDC(caster, spell, stats),
    spellMod: stats.abilityMods[resolveSpellcastingAbility(caster, spell)],
  };
}

/**
 * Кто накладывает эффекты на цель: Сл 0 эффекта и его спасбросок считаются от
 * заклинателя.
 *
 * @param session - каст
 * @param roll - цель и видимость броска ({@link rememberCastRoll})
 * @returns заклинатель, Сл, цель и видимость
 */
function targetEffectsSourceOf(
  session: SpellCastSession,
  roll: CastRollContext,
): SpellTargetEffectsSource {
  const caster = session.port.readCaster();

  return {
    ...roll,
    casterId: session.port.casterId,
    spellSaveDC: caster
      ? resolveSpellCasterSource(caster, session.state.spell).saveDc
      : 0,
  };
}

/**
 * Доводит каст: конец прежней концентрации, эффекты на заклинателе, зона на
 * месте шаблона. Заклинатель читается в момент доведения; ключ отсекает
 * повторное применение того же каста.
 *
 * @param session - каст
 * @param template - размещённый шаблон
 * @returns выполняется, когда эффекты прежнего каста сняты
 */
function finishSpellCast(
  session: SpellCastSession,
  template: MeasurementTemplate | null,
): Promise<void> {
  const caster = session.port.readCaster();

  if (!caster) {
    return Promise.resolve();
  }

  return completeWithApplyTimeRolls(
    session.state.spell,
    (spell) =>
      completeSpellCast({
        spell,
        caster,
        source: resolveSpellCasterSource(caster, spell),
        template,
        castKey: session.castKey,
      }),
    session.state.dice?.casterRolls,
  );
}

/**
 * Заклинание каста сейчас: сумма костей цены выпала — она в формулах эффектов
 * и урона.
 *
 * @param session - каст
 * @returns заклинание
 */
function readCastSpell(session: SpellCastSession): Spell {
  const { spell, paid } = session.state;

  return paid ? bindSourcePaid(spell, paid) : spell;
}

/**
 * Кости цены для окна каста: бросаются по нажатию, первыми, и сумма ложится в
 * формулы окна и самого заклинания.
 *
 * @param session - каст
 * @param pay - цена сверх ячейки
 * @returns свойство окна; костей у цены нет — пусто
 */
function buildPriceDiceProp(
  session: SpellCastSession,
  pay: DeferredPay | undefined,
): { priceDice?: RollWindowPrice } {
  const dice = pay?.dice;

  if (!dice) {
    return {};
  }

  return {
    priceDice: {
      label: dice.label,
      roll: async () => {
        const paid = await dice.roll();

        session.state.paid = paid;

        return (formula) => fillPendingPaid(formula, paid.hitDiceRoll ?? 0);
      },
    },
  };
}

/**
 * Кубики каста на момент нажатия «Бросить»: залп снарядов по назначенным целям
 * и кости наложения эффектов на заклинателе. Окно бросает их до оплаты.
 *
 * @param session - каст
 * @param setup - модификатор атаки, режим, бонусы и укрытие из окна
 * @returns план бросков
 */
export function planSpellCastDice(
  session: SpellCastSession,
  setup: ProjectileAttackSetup,
): CastDicePlan {
  const { spell } = session.state;
  const { attackType } = session.plan;

  /**
   * Залп: бонус-части собираются в момент нажатия. У снарядов без броска атаки
   * преимущества и помехи нет.
   *
   * @returns план залпа; целей не назначено — `null`
   */
  const planVolley = (): ReturnType<typeof planProjectileVolley> =>
    planProjectileVolley({
      spell,
      casterId: session.port.casterId,
      damageFormula: session.resolvedDamageFormula,
      // Каждый луч — СВОЙ бросок атаки и урона, поэтому плоский бонус получает
      // каждый. У автопопаданий («Волшебная стрела») он один на каст
      bonusDamageParts: withFlatDamageBonusPart(
        session.evaluateSpellBonusParts?.({
          hasAdvantage: Boolean(attackType) && setup.rollMode === 'advantage',
          hasDisadvantage:
            Boolean(attackType) && setup.rollMode === 'disadvantage',
        }) ?? [],
        spellIsHealing(spell) ? 0 : session.flatSpellDamageBonus,
      ),
      ...(attackType ? { attack: { ...setup, attackType } } : {}),
    });

  return planCastDice(
    () => readCastSpell(session),
    session.hasProjectiles ? planVolley() : null,
    (dice) => {
      session.state.dice = dice;
    },
  );
}

/**
 * Забирает шаблон каста в момент применения: данные шаблона нужны целям и
 * зоне, сам он с карты убирается.
 *
 * @param session - каст
 * @returns размещённый шаблон либо `null`
 */
function claimCastTemplate(
  session: SpellCastSession,
): MeasurementTemplate | null {
  if (!session.template) {
    return null;
  }

  const templateStore = useSpellTemplateStore();
  const placed = templateStore.getPlacedTemplate(session.template.id) ?? null;

  templateStore.removePlacedTemplate(session.template.id);
  templateStore.deleteTemplate(session.template.id);

  return placed;
}

/**
 * Помечает каст применённым: закрытие окна шаблон и снаряды уже не убирает.
 * Назначенные снарядам цели отпускаются сразу — залп помнит их сам. Дальше каст
 * идёт заклинанием с выпавшей суммой цены.
 *
 * @param session - каст
 */
function markSpellCastApplied(session: SpellCastSession): void {
  session.state.applied = true;
  session.state.spell = readCastSpell(session);

  if (session.isCurrentProjectileCast()) {
    useProjectileStore().stopTargeting();
  }
}

/**
 * Убирает недоведённый каст: шаблон с карты и выбор снарядов. Зовётся при
 * закрытии окна и при уходе со страницы.
 *
 * @param session - каст
 */
export function abandonSpellCast(session: SpellCastSession): void {
  if (session.state.applied) {
    return;
  }

  if (session.template) {
    useSpellTemplateStore().deleteTemplate(session.template.id);
  }

  if (session.isCurrentProjectileCast()) {
    useProjectileStore().stopTargeting();
  }
}

/**
 * Подтверждение окна: доводит каст и разбирает цели, когда эффекты прежнего
 * каста сняты. Итог окна идёт в разбор как урон, только если у каста есть
 * части урона: окно без формулы катит проверку.
 *
 * @param session - каст
 * @param rolledTotal - итог окна
 * @param chosenDamageType - тип урона, выбранный в окне
 * @param attack - снимок броска атаки, если бросок попадания был
 * @param targetId - цель, по которой бросало окно
 */
export function settleSpellRoll(
  session: SpellCastSession,
  rolledTotal: number,
  chosenDamageType?: string,
  attack?: AttackRollSnapshot,
  targetId?: string | null,
): void {
  markSpellCastApplied(session);

  const roll = rememberCastRoll(targetId);
  const damageTotal = resolvePlannedDamageTotal(session.plan, rolledTotal);
  const template = claimCastTemplate(session);

  afterSpellCast(finishSpellCast(session, template), () => {
    const { spell } = session.state;
    const { plan } = session;

    // Цели, выбранные окном до каста, забираются один раз: их получают и
    // разбор урона со спасбросками, и эффекты на цель
    const chosenTargets = claimChosenTargets(session);

    if (chosenTargets === null) {
      return;
    }

    // Спасброски, автопопадание, снаряды — разбор оркестратором. Эффекты на
    // цель без урона тоже его требуют: спасбросок и наложение при провале.
    // Урон снарядов — в выпавшем залпе, итога окна у них нет
    if (
      plan.needsTargetResolution
      && (damageTotal > 0 || session.hasProjectiles || plan.hasTargetEffects)
    ) {
      resolveSpellTargets(session, damageTotal, template, {
        chosenDamageType,
        roll,
        attack,
        targetEntities: chosenTargets,
      });
    }

    // Эффекты на цель без спасброска: без броска атаки — сразу (бафф союзника
    // касанием), у атаки — по попаданию
    if (
      plan.hasTargetEffects
      && !plan.needsSave
      && (!plan.attackType || session.state.attackLanded)
    ) {
      applySpellTargetEffects(
        spell,
        targetEffectsSourceOf(session, roll),
        chosenTargets
          ? createChosenEffectTargets(chosenTargets.map((entity) => entity.id))
          : undefined,
        attack,
      );
    }
  });
}

/**
 * Забирает цели, выбранные окном до каста. У атаки их нет: цель атаки —
 * выбранная.
 *
 * @param session - каст
 * @returns сущности целей; `undefined` — окна выбора не было; `null` — выбор
 *   уже не действует, разбирать нечего
 */
function claimChosenTargets(
  session: SpellCastSession,
): DnDSceneEntity[] | null | undefined {
  if (!session.effectTargets || session.plan.attackType) {
    return undefined;
  }

  return session.effectTargets.claimEntities();
}

/**
 * Разбор целей одной суммой окна: спасброски, автопопадание, снаряды.
 *
 * @param session - каст
 * @param damageTotal - урон окна
 * @param template - шаблон области
 * @param options - что окно знает о броске
 * @param options.chosenDamageType - тип урона, выбранный в окне
 * @param options.roll - цель и видимость броска
 * @param options.attack - снимок броска атаки, если бросок попадания был
 * @param options.targetEntities - цели, выбранные окном до каста
 */
function resolveSpellTargets(
  session: SpellCastSession,
  damageTotal: number,
  template: MeasurementTemplate | null,
  options: {
    chosenDamageType?: string;
    roll: CastRollContext;
    attack?: AttackRollSnapshot;
    targetEntities?: readonly DnDSceneEntity[];
  },
): void {
  const { spell } = session.state;
  const { chosenDamageType, roll, attack, targetEntities } = options;
  const socket = useChatStore().getSocket();

  // Цели читаются после ожидания: эффекты прежнего каста уже сняты, а
  // израсходованные броском этой атаки — на месте
  const actors = listAttackResolutionEntities(attack);

  if (actors.length === 0 || !socket) {
    return;
  }

  const volley = session.state.dice?.volley ?? undefined;

  // Снаряды без целей ни в кого не летят: выбранная цель — не их цель
  if (session.hasProjectiles && !volley) {
    return;
  }

  runRollAction(
    useSpellResolution().resolveSpellDamage(
      {
        ...targetEffectsSourceOf(session, roll),
        spell,
        damageTotal,
        actors,
        socket,
        overrideDamageType: chosenDamageType,
        attack,
      },
      {
        ...(volley ? { volley } : {}),
        scene: useWorldStore().currentScene,
        cachedTemplate: template,
        targetEntities,
      },
    ),
  );
}

/**
 * Снимок удара, после которого наложено заклинание «сразу после попадания»:
 * по нему итог заклинания дописывается в карточку удара тем же путём, каким
 * туда ложится урон самого удара, — дополнением с записью урона.
 *
 * Эффектов, израсходованных броском удара, в снимке нет: их уже учёл урон
 * удара, а Скрытая атака и её приёмы остаются за записью удара — отмена урона
 * заклинания их не возвращает.
 *
 * @param session - каст
 * @returns снимок; не «после попадания» или карточки удара нет — `undefined`
 */
function afterHitStrikeSnapshot(
  session: SpellCastSession,
): AttackRollSnapshot | undefined {
  const { afterHit } = session;

  if (!afterHit?.attackMessageId) {
    return undefined;
  }

  return {
    attackerId: session.port.casterId,
    targetIds: [afterHit.targetId],
    held: new Map(),
    chatMessageId: afterHit.attackMessageId,
  };
}

/**
 * Многочастный бросок: доводит каст и применяет части оркестратором.
 *
 * @param session - каст
 * @param parts - брошенные части
 * @param attack - снимок броска атаки, если бросок попадания был
 * @param targetId - цель, по которой бросало окно
 */
export function settleSpellRollParts(
  session: SpellCastSession,
  parts: RolledSpellDamagePart[],
  attack?: AttackRollSnapshot,
  targetId?: string | null,
): void {
  markSpellCastApplied(session);

  const roll = rememberCastRoll(targetId);
  const template = claimCastTemplate(session);

  // Урон «после попадания» — урон удара: без своего броска атаки он идёт в
  // карточку удара (запись урона и кнопки под ним)
  const strike = attack ?? afterHitStrikeSnapshot(session);

  // Многочастный бросок тоже доводит каст: окно зовёт только его
  afterSpellCast(finishSpellCast(session, template), () => {
    const socket = useChatStore().getSocket();
    const actors = listAttackResolutionEntities(strike);

    if (actors.length === 0 || !socket) {
      return;
    }

    const chosenTargets = claimChosenTargets(session);

    if (chosenTargets === null) {
      return;
    }

    runRollAction(
      useSpellResolution().resolveSpellDamageWithParts(
        {
          ...targetEffectsSourceOf(session, roll),
          spell: session.state.spell,
          damageTotal: 0,
          actors,
          socket,
          attack: strike,
        },
        parts,
        {
          scene: useWorldStore().currentScene,
          cachedTemplate: template,
          targetEntities: chosenTargets,
        },
      ),
    );
  });
}

/**
 * Серия атак снарядов (Мистический заряд, Палящий луч): попадания и урон уже
 * выпали до оплаты ({@link planSpellCastDice}) — здесь каст доводится и залп
 * применяется.
 *
 * @param session - каст
 * @param attack - снимок броска атаки серии
 */
export function settleSpellProjectileAttack(
  session: SpellCastSession,
  attack?: AttackRollSnapshot,
): void {
  markSpellCastApplied(session);

  const roll = rememberCastRoll();

  // Серия снарядов тоже доводит каст: окно зовёт только этот обработчик
  afterSpellCast(finishSpellCast(session, null), () => {
    resolveSpellTargets(session, 0, null, { roll, attack });
  });
}

/**
 * Каст без окна броска (план `effectsOnly`): доводит каст и разбирает цели —
 * спасбросок без урона бросает цель, без спасброска эффекты ложатся сразу.
 *
 * @param session - каст
 * @param targetId - цель окна подтверждения; нет — окна не было, и берётся
 *   выбранная сейчас
 */
export function settleNoRollSpellCast(
  session: SpellCastSession,
  targetId?: string | null,
): void {
  markSpellCastApplied(session);

  const roll = rememberCastRoll(targetId);
  const template = claimCastTemplate(session);

  afterSpellCast(finishSpellCast(session, template), () => {
    const caster = session.port.readCaster();

    if (caster) {
      announceSilentCast(session.state.spell, caster, roll.visibility);
    }

    settleNoRollSpellTargets(
      session.state.spell,
      targetEffectsSourceOf(session, roll),
      { effectTargets: session.effectTargets, template },
    );
  });
}

/**
 * Итог открытия окна каста: не открылось — каст убирается, как при закрытии
 * окна (шаблон, выбор снарядов). Ход и заряд открытое окно не тратит: их
 * тратит бросок (`commit` окна).
 *
 * @param modalId - id окна; `null` — не открылось
 * @param closeWindow - обработчик закрытия окна
 */
function settleSpellCastWindowOpen(
  modalId: string | null,
  closeWindow: (isOpen: boolean) => void,
): void {
  if (!modalId) {
    closeWindow(false);
  }
}

/**
 * Каст без окна броска: тип урона на выбор, кости цены и наложения, затем
 * оплата и применение. Ничего не потрачено, пока кости не выпали.
 *
 * @param session - каст
 * @param sourceSpell - заклинание; тип урона на выбор ещё не решён
 * @param sourceKey - источник действия: повторный щелчок второго каста не даёт
 * @param price - ресурс «без ячейки» и цена сверх ячейки
 */
function castWithoutWindow(
  session: SpellCastSession,
  sourceSpell: Spell,
  sourceKey: string,
  price: SpellCastPrice,
): void {
  const { port } = session;

  /** Каста не будет: шаблон и выбор снарядов убираются */
  const onAbandon = (): void => abandonSpellCast(session);

  const diceRun = { key: sourceKey, onAbandon };

  /**
   * Кости наложения, оплата и применение.
   *
   * @param castSpell - заклинание с выпавшей суммой цены
   * @param targetId - цель на момент выбора: пока сервер бросает кости,
   *   выбрать могли другую
   */
  const settleCast = (castSpell: Spell, targetId: string | null): void =>
    // Кости наложения — до расхода: сервер их не бросил, и тратить нечего
    runWithApplyTimeRolls(castSpell, diceRun, (casterRolls) => {
      // Ход и заряд — когда выбор сделан: закрытая плашка ничего не тратит
      if (!commitRoll(buildSpellCastCommit(sourceSpell, port, price))) {
        onAbandon();

        return;
      }

      session.state.spell = castSpell;
      session.state.dice = { volley: null, casterRolls };
      settleNoRollSpellCast(session, targetId);
    });

  runWithDamageTypeChoices(
    sourceSpell,
    (chosen) => {
      const targetId = useTargetStore().targetActorId;
      const priceDice = price.pay?.dice;

      if (!priceDice) {
        settleCast(chosen, targetId);

        return;
      }

      // Кости цены — раньше всех: их сумма стоит в формулах эффектов
      runWithUnpaidDice(
        diceRun,
        () => rollPaid(priceDice.roll),
        (paid) => {
          settleCast(bindSourcePaid(chosen, paid), targetId);
        },
      );
    },
    { actorId: port.casterId, onAbandon },
  );
}

/**
 * Окно каста — единственное место, где для заклинания персонажа собираются
 * свойства `DiceRollModal`: план решает, открыть ли окно броска, окно выбора
 * круга или применить каст сразу.
 *
 * @param sourceSpell - заклинание; тип урона на выбор ещё не решён
 * @param port - заклинатель
 * @param options - шаблон, круг и цели, выбранные до окна
 * @returns каст; заклинателя нет — `null`
 */
export function openSpellCastWindow(
  sourceSpell: Spell,
  port: SpellCasterPort,
  options: SpellCastWindowOptions = {},
): SpellCastSession | null {
  const caster = port.readCaster();

  if (!caster) {
    return null;
  }

  const { template, lockedLevel, effectTargets, afterHit, freeCast, pay } =
    options;

  // Повторный каст того же заклинания заменяет своё прежнее окно. Закрыть
  // его надо до сборки нового: выбор снарядов один на приложение, и прежнее
  // окно обязано отпустить его раньше, чем его займёт новый каст
  const sourceKey = buildRollSourceKey(caster.id, 'spell', sourceSpell.id);

  closeRollWindow(sourceKey);

  const stats = resolveEntityStats(caster);
  const isInnate = Boolean(sourceSpell.uses);
  const castKey = generateId(SPELL_CAST_KEY_PREFIX);

  beginSpellCast(caster.id, sourceSpell, castKey);

  // Снарядный режим: число снарядов зависит от круга ячейки (уровневые) или
  // уровня персонажа (заговоры); у области и шаблона снарядов нет
  const casterLevel = getTotalLevel(caster.system?.classes);

  const projectileCount = getCastProjectileCount(sourceSpell, {
    slotLevel: lockedLevel ?? sourceSpell.level,
    casterLevel,
  });

  const hasProjectiles = projectileCount > 0 && !template;

  // Ступень заговора целиком заменяет базовые части урона. Суммы костей цены
  // ещё нет — в формулах окна вместо неё метка
  const spellDamageParts = getEffectiveSpellDamageParts(
    sourceSpell,
    casterLevel,
  ).map((part) =>
    pay?.dice ? { ...part, formula: maskPendingPaid(part.formula) } : part,
  );

  // Кость-бонусы урона заклинаний с эффектов (и аур на карте) катаются
  // отдельными частями — каст идёт многочастным путём
  const { hasSpellBonusDamage, buildSpellBonusEvaluator } =
    useBonusDamageParts();

  const spellEffects = collectEffectsWithAuras(caster);
  const hasBonusDamage = hasSpellBonusDamage(spellEffects);

  const plan = resolveSpellCastPlan({
    spell: sourceSpell,
    damageParts: spellDamageParts,
    hasProjectiles,
    hasBonusDamage,
    isInnate,
    hasTemplate: template !== undefined,
    // Урон «после попадания» — урон этой атаки: записью с частями, у
    // которой под уроном работают «Половина» и «Не крит»
    forceMultiPart: afterHit !== undefined,
  });

  // Выбранная цель — для @target-токенов одиночной цели; у области ветки
  // по хитам и типу решаются на каждой цели
  const targetEntity = sourceSpell.areaOfEffect
    ? null
    : useTargetStore().getTargetActor();

  const targetIsFull = isTargetAtFullHp(targetEntity);

  const targetType =
    targetEntity && isDndSceneEntity(targetEntity)
      ? resolveEntityCreatureType(targetEntity)
      : undefined;

  /** Плоский бонус эффектов к урону заклинаниями (`damage.spell`) */
  const flatSpellDamageBonus = stats.damageBonuses.spell;
  const firstPartFormula = spellDamageParts[0]?.formula ?? '';

  // Снарядам бонус в формулу не вливается — она катается на каждый снаряд
  const resolvedDamageFormula = withFlatFormulaBonus(
    resolveSpellDamageFormula(
      sourceSpell,
      caster,
      firstPartFormula,
      stats,
      targetIsFull,
      targetType,
    ),
    hasProjectiles || spellIsHealing(sourceSpell) ? 0 : flatSpellDamageBonus,
  );

  const useMultiPart = plan.flow === 'multiPart';

  const evaluateSpellBonusParts =
    useMultiPart || (hasProjectiles && hasBonusDamage)
      ? buildSpellBonusEvaluator({
          spell: sourceSpell,
          actor: caster,
          effects: spellEffects,
          resolvedStats: stats,
          multiTarget: plan.multiTarget,
        })
      : undefined;

  const projectileStore = useProjectileStore();

  if (hasProjectiles && !projectileStore.isActive) {
    projectileStore.startTargeting(
      sourceSpell.projectiles?.targetDistribution ?? null,
      projectileCount,
      (tokenId) =>
        !isSpellTargetBlockedByRange(sourceSpell, caster.id, tokenId),
    );
  }

  const isCurrentProjectileCast = createProjectileCastValidator(hasProjectiles);

  const session: SpellCastSession = {
    port,
    castKey,
    plan,
    hasProjectiles,
    isCurrentProjectileCast: () => hasProjectiles && isCurrentProjectileCast(),
    resolvedDamageFormula,
    flatSpellDamageBonus,
    evaluateSpellBonusParts,
    template,
    effectTargets,
    ...(afterHit ? { afterHit } : {}),
    state: { spell: sourceSpell, attackLanded: false, applied: false },
  };

  // Тип урона на выбор спрашивает окно: в начале броска заклинание
  // заменяется выбранным, и всё, что ложится после, идёт одним типом
  const damageTypeChoice = requestDamageTypeChoiceFor(
    sourceSpell,
    sourceSpell,
    (chosen) => {
      session.state.spell = chosen;
    },
  );

  /** Снаряды каста: выбор ещё его и цели назначены; без снарядов — можно */
  const validateProjectiles = (): boolean =>
    !hasProjectiles
    || validateProjectileTargets(sourceSpell, isCurrentProjectileCast);

  // Каст «после попадания» ложится только на цель удара: сменили цель, пока
  // окно стояло, — бросок не идёт и объясняет почему
  const validateCastRoll = afterHit
    ? (): boolean => {
        if (useTargetStore().getTargetActor()?.id === afterHit.targetId) {
          return validateProjectiles();
        }

        port.refuse(sourceSpell, {
          title: AFTER_HIT_SPELL_LABELS.targetChangedTitle,
          description: AFTER_HIT_SPELL_LABELS.targetChangedText,
        });

        return false;
      }
    : validateProjectiles;

  // Заголовок окна; у крита «после попадания» — с пометкой: кости удвоятся;
  // без ячейки — с названием ресурса
  const criticalNote = afterHit?.critical
    ? AFTER_HIT_SPELL_LABELS.criticalTitleSuffix
    : '';

  const freeCastNote = freeCast
    ? `${SPELL_FREE_CAST_LABELS.titleSuffixPrefix}${freeCast.name}${SPELL_FREE_CAST_LABELS.titleSuffixEnd}`
    : '';

  const castTitle = `${ACTOR_SPELLS_TAB_LABELS.rollTitlePrefix}${sourceSpell.name}${criticalNote}${freeCastNote}`;

  // Цели эффекта, выбранные до окна, сверяют ячейку круга; без ячейки
  // сверять нечего — ресурс проверяет расход
  const validateEffectTargets =
    effectTargets && freeCast
      ? (castLevel: number): boolean =>
          effectTargets.validate(castLevel, false, false)
      : effectTargets?.validate;

  // Каст без окна броска: заговор и врождённое — сразу, уровневое — окном
  // выбора круга
  if (plan.window === 'none') {
    castWithoutWindow(session, sourceSpell, sourceKey, { freeCast, pay });

    return session;
  }

  /** Уход со страницы: недоведённый каст убирается */
  const handleUnload = (): void => abandonSpellCast(session);

  window.addEventListener(PAGE_UNLOAD_EVENT, handleUnload);

  /** Закрытие окна: недоведённый каст убирается */
  const handleModalClose = (isOpen: boolean): void => {
    if (!isOpen) {
      window.removeEventListener(PAGE_UNLOAD_EVENT, handleUnload);
      handleUnload();
    }
  };

  /** Применение снимает слежение за уходом со страницы */
  const releaseUnload = (): void =>
    window.removeEventListener(PAGE_UNLOAD_EVENT, handleUnload);

  const slotProps = buildSpellSlotProps(session, caster, lockedLevel, freeCast);

  // Кубики каста окно бросает вместе со своими — до расхода ячейки
  const planCastDiceProp = {
    planCastDice: (setup: ProjectileAttackSetup): CastDicePlan =>
      planSpellCastDice(session, setup),
  };

  const priceDiceProp = buildPriceDiceProp(session, pay);

  /** Бросок окна состоялся: ход и заряд заклинания */
  const commitCast = buildSpellCastCommit(sourceSpell, port, {
    freeCast,
    pay,
  });

  if (plan.window === 'confirm') {
    const confirmOpened = openDiceRollWindow(
      {
        title: castTitle,
        rollLabel: sourceSpell.name,
        actorName: caster.name,
        rollButtonText: SPELL_MENU_LABELS.cast,
        skipRoll: true,
        damageTypeChoice,
        ...planCastDiceProp,
        ...priceDiceProp,
        ...slotProps,
        onRoll: (
          _total: number,
          _damageType?: string,
          _attack?: AttackRollSnapshot,
          targetId?: string | null,
        ) => {
          releaseUnload();
          settleNoRollSpellCast(session, targetId);
        },
      },
      {
        sourceKey,
        onClose: handleModalClose,
        validateRoll: validateEffectTargets ?? validateCastRoll,
        commit: commitCast,
      },
    );

    settleSpellCastWindowOpen(confirmOpened, handleModalClose);

    return session;
  }

  const attackType = plan.attackType;

  const evaluateAttackBonusRollFormulas = attackType
    ? buildRollBonusEvaluator(
        () =>
          useWorldEntities().findCurrentDndEntity(caster.id)
          ?? port.readCaster(),
        SPELL_ATTACK_KEY,
      )
    : undefined;

  const spellAttackRoll = attackType
    ? resolveTargetedAttackRoll(caster, 'spell')
    : undefined;

  const resolvedParts: SpellDamagePartInput[] = useMultiPart
    ? withFlatDamageBonus(
        resolveDamagePartsForCast(
          sourceSpell,
          caster,
          spellDamageParts,
          stats,
          targetIsFull,
          targetType,
        ),
        flatSpellDamageBonus,
      )
    : [];

  const rollOpened = openDiceRollWindow(
    {
      title: castTitle,
      rollLabel: sourceSpell.name,
      actorName: caster.name,
      rollButtonText: SPELL_ROLL_BUTTON_LABELS[plan.rollKind ?? 'damage'],
      formula: resolvedDamageFormula,
      // Без известной цели ветки «полные / не полные хиты» показываются через
      // «или», а не суммой
      formulaDisplay:
        targetIsFull === undefined && hasTargetToken(firstPartFormula)
          ? formatConditionalDamageDisplay(firstPartFormula, (subFormula) =>
              resolveSpellDamageFormula(sourceSpell, caster, subFormula, stats),
            )
          : undefined,
      attackModifier: attackType
        ? calculateSpellAttackModifier(caster, sourceSpell, stats)
        : undefined,
      initialRollMode: spellAttackRoll?.mode ?? 'normal',
      rollModeReasons: spellAttackRoll?.reasons,
      // Расход одноразовых эффектов «следующей атаки» на броске атаки
      attackerId: caster.id,
      evaluateBonusRollFormulas: hasProjectiles
        ? undefined
        : evaluateAttackBonusRollFormulas,
      evaluateProjectileBonusRollFormulas:
        hasProjectiles && evaluateAttackBonusRollFormulas
          ? (context: RollContext) =>
              collectProjectileRollBonuses(
                context,
                evaluateAttackBonusRollFormulas,
              )
          : undefined,
      incomingAttackType: attackType,
      spellAttack: attackType !== undefined,
      ignoresCover: sourceSpell.ignoresCover,
      isHealing: spellIsHealing(sourceSpell),
      damageType: getSpellPrimaryDamageType(sourceSpell),
      skipDamageApplication: plan.needsTargetResolution,
      skipChatMessage: hasProjectiles,
      ...planCastDiceProp,
      ...priceDiceProp,
      // Атакующие снаряды: попадания выпали в залпе, окно отдаёт снимок броска
      onProjectileAttack:
        hasProjectiles && attackType
          ? (attack?: AttackRollSnapshot) => {
              releaseUnload();
              settleSpellProjectileAttack(session, attack);
            }
          : undefined,
      damageTypeChoice,
      // Атакующее заклинание-эффект (без многочастного пути): попадание
      // запоминается, эффекты на цель ложатся после доведения каста.
      // Многочастные накладывают их сами
      onHit:
        attackType && plan.hasTargetEffects && !useMultiPart
          ? () => {
              session.state.attackLanded = true;
            }
          : undefined,
      damageParts: useMultiPart ? resolvedParts : undefined,
      onRollParts: useMultiPart
        ? (
            parts: RolledSpellDamagePart[],
            attack?: AttackRollSnapshot,
            targetId?: string | null,
          ) => {
            releaseUnload();
            settleSpellRollParts(session, parts, attack, targetId);
          }
        : undefined,
      // Снарядам бонус-части катает разбор, а не окно
      evaluateBonusDamageParts: useMultiPart
        ? evaluateSpellBonusParts
        : undefined,
      ...slotProps,
      spellScalingDice: sourceSpell.scaling?.additionalDice,
      // Урон «после попадания» по критическому удару: кости удваиваются тем же
      // правилом, что кости оружия
      ...(afterHit?.critical ? { criticalDamage: true } : {}),
      onRoll: (
        rolledTotal: number,
        chosenDamageType?: string,
        attack?: AttackRollSnapshot,
        targetId?: string | null,
      ) => {
        releaseUnload();

        settleSpellRoll(
          session,
          rolledTotal,
          chosenDamageType,
          attack,
          targetId,
        );
      },
    },
    {
      sourceKey,
      onClose: handleModalClose,
      validateRoll: validateCastRoll,
      commit: commitCast,
    },
  );

  settleSpellCastWindowOpen(rollOpened, handleModalClose);

  return session;
}

/**
 * Свойства окна для выбора круга и списания ячейки. У заклинания с зарядами
 * круг закреплён и ячейка не тратится.
 *
 * @param session - каст
 * @param caster - заклинатель
 * @param lockedLevel - круг, выбранный до окна
 * @param freeCast - каст без ячейки: круг базовый, ячейка не тратится
 * @returns свойства окна
 */
function buildSpellSlotProps(
  session: SpellCastSession,
  caster: DnDActor,
  lockedLevel: number | undefined,
  freeCast?: SpellFreeCast,
): SpellSlotWindowProps {
  const spell = session.state.spell;
  const isInnate = Boolean(spell.uses);
  const pactSlotInfo = getPactSlotInfo(caster.system?.classes ?? []);

  // Без ячейки — базовый круг, закреплён; ячейку списывать некому
  if (freeCast) {
    return {
      spellLevel: spell.level > 0 ? spell.level : undefined,
      availableSpellLevels: [spell.level],
      spellLevelLocked: true,
      pactSlotLevel: 0,
      onSpellSlotConsume: undefined,
    };
  }

  let availableLevels = [0];

  if (lockedLevel !== undefined) {
    availableLevels = [lockedLevel];
  } else if (isInnate) {
    availableLevels = [spell.level];
  } else if (spell.level > 0) {
    availableLevels = resolveCastableSpellLevels(caster, spell);
  }

  return {
    // Круг самого заклинания, а не закреплённый: от него окно считает
    // усиление костей урона. С закреплённым кругом база совпадала с выбором,
    // и «Огненный шар» 4-м кругом через плашку круга бросал кости 3-го
    spellLevel: spell.level > 0 ? spell.level : undefined,
    availableSpellLevels: availableLevels,
    spellLevelLocked: lockedLevel !== undefined,
    pactSlotLevel: pactSlotInfo.max > 0 ? pactSlotInfo.level : 0,
    onSpellSlotConsume: isInnate
      ? undefined
      : (castLevel: number, consumeSlot: boolean, isPactSlot: boolean) => {
          // Круг каста: эффекты ложатся позже, а по кругу «Рассеивание
          // магии» решает, снимается ли каст
          setSpellCastLevel(session.port.casterId, spell, castLevel);

          if (consumeSlot && castLevel > 0) {
            session.port.spendSlot(castLevel, isPactSlot);
          }
        },
  };
}
