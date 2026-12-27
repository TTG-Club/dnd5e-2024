import type {
  MeasurementTemplate,
  SceneEntity,
  Token,
  TypedWebSocketClient,
} from '@vtt/shared';
import type {
  AbilityType,
  ActiveEffect,
  CreatureCategory,
  DamageDefenseOutcome,
  DamagePartTarget,
  DamageTypeChoice,
  DieAdjustment,
  DnDSceneEntity,
  ForcedSaveOutcome,
  HpChangeDetail,
  LevelSceneInput,
  ProjectileOutcome,
  SaveDamageDefense,
  SneakAttackDoubleSave,
  Spell,
  TargetHpGate,
} from '@vtt/shared/system/dnd.js';

import type { AttackRollSnapshot } from './attackRollSnapshot';
import type { RollBonusEvaluator } from './rollBonusEvaluator';
import type { RollVisibilitySwitches } from './rollVisibility';
import type { ActionSaveCover } from './sceneCover';
import type { ServerRollCarrier } from './serverRolls';

import { useChatStore } from '@/stores/chatStore';
import { useSpellTemplateStore } from '@/stores/spellTemplateStore';
import { useTargetStore } from '@/stores/targetStore';
import { generateId } from '@vtt/shared';
import {
  CREATURE_TYPE_LABELS,
  DAMAGE_STATUS_PHRASE_PREFIXES,
  damageReachesTarget,
  FORCED_SAVE_SUMMARY_LABELS,
  formatDiceBreakdown,
  formatDieAdjustments,
  formatSavingThrowName,
  isDndSceneEntity,
  isMagicRoll,
  isSaveAbility,
  isSilentSpellCast,
  isSpellRoll,
  listIgnoredResistances,
  readDamageStatusName,
  removesItselfOnApply,
  resolveActorStats,
  resolveDamageTypeLabel,
  resolvePublicEntityName,
  SAVE_EFFECT_DOUBLE,
  SPELL_CHAT_ICON,
  stampAppliedEffect,
  withInitializedDuration,
} from '@vtt/shared/system/dnd.js';

import {
  SAVING_THROW_ROLL_LABELS,
  SPELL_SUMMARY_LABELS,
} from '../ui/actor/constants';
import {
  resolveSelectedAttackTarget,
  withAttackHeldEffects,
} from './attackRollSnapshot';
import { resolveActiveTurnActorId } from './encounterTurn';
import { sendRollText } from './rollChatText';
import { readRollVisibility } from './rollVisibility';
import { createActionSaveCover } from './sceneCover';
import { resolveEntityStats } from './useResolvedStats';
import { useWorldEntities } from './useWorldEntities';

// Выбор эффектов заклинания по доставке живёт в движке (его проверяют тесты
// правил), клиентские пути берут его отсюда же, как раньше
export {
  getCasterSpellEffects,
  getTargetSpellEffects,
  getZoneSpellEffects,
  isSaveAbility,
} from '@vtt/shared/system/dnd.js';

/** Результат спасброска одной цели */
export interface SpellTargetResult {
  /** Имя актора-цели */
  actorName: string;
  /** ID актора */
  actorId: string;
  /** Бросок спасброска (1к20 + modifier) */
  saveRoll?: number;
  /** Модификатор спасброска */
  saveModifier?: number;
  /** Успешен ли спасбросок */
  savePassed?: boolean;
  /** Итоговый урон, применённый к цели */
  damageApplied: number;
  /** Итоговое лечение, применённое к цели (до клампа максимумом HP) */
  healApplied?: number;
  /** HP до применения */
  hpBefore: number;
  /** HP после применения */
  hpAfter: number;
  /**
   * Хиты цели до и после вместе с временными — для подробностей строки
   * сводки в чате; нет — хиты цели не менялись
   */
  hpChange?: HpChangeDetail;
  /** Полученные временные ХП (прирост; 0 — если текущие временные были выше) */
  tempHpGained?: number;
  /** Сработавшая защита от урона (иммунитет/сопротивление/уязвимость) */
  defenseOutcome?: DamageDefenseOutcome;
  /** Названия наложенных эффектов */
  appliedEffects?: string[];
  /** Снаряды по этой цели (Волшебная стрела, Мистический заряд) — строкой каждый */
  projectiles?: ProjectileOutcome[];
  /** Отметки серверных бросков: карточка несёт их в чат (`serverRolls.ts`) */
  serverRollIds?: string[];
}

/** Контекст для обработки заклинания */
export interface SpellResolutionContext {
  /** Заклинание */
  spell: Spell;
  /** Итоговый урон от броска кастера */
  damageTotal: number;
  /** DC спасброска заклинателя */
  spellSaveDC: number;
  /** Массив сущностей мира (акторы + существа, для поиска по actorId) */
  actors: SceneEntity[];
  /** Сокет для отправки обновлений сущностей */
  socket: TypedWebSocketClient;
  /** Переопределённый тип урона (выбран игроком для заклинаний с damageType: 'choice') */
  overrideDamageType?: string;
  /**
   * Кто накладывает. Обязателен: по нему части «на себя» находят заклинателя,
   * а эффект на цели получает наложившего, каст с концентрацией и его круг.
   * Без него эффект заклинания не снимался концом концентрации и не
   * рассеивался, а срок «до хода наложившего» терял якорь
   */
  casterId: string;
  /**
   * Снимок броска атаки, если разбору предшествовал бросок попадания:
   * стороны удара считаются с эффектами, которые этот бросок израсходовал
   * (`attackRollSnapshot.ts`). Сущности в `actors` вызывающий собирает тем
   * же снимком (`listAttackResolutionEntities`)
   */
  attack?: AttackRollSnapshot;
  /**
   * Шаблон области каста: спасброски укрываются от его точки начала, а не от
   * заклинателя. Нет — область не ставили, бьёт сам заклинатель
   */
  areaTemplate?: MeasurementTemplate;
  /**
   * Ключ этого применения заклинания: удары по всем целям одного каста несут
   * его, и «носитель нанёс урон» срабатывает у заклинателя один раз на каст
   * (`DamageHit.actionId`). Нет — разбор заводит свой
   */
  actionId?: string;
  /**
   * Значок шапки отдельной карточки итога: кулак безоружного удара, уже
   * выбранный с оглядкой на ядро (`resolveSystemChatIcon`). Нет — шапка без
   * значка. Карточке броска атаки он не нужен: её шапку рисует бросок
   */
  chatIcon?: string;
  /**
   * Кому виден каст: итоги, спасброски и урон целей видны тем же. Нет — разбор
   * запоминает переключатели чата на входе: пока сервер бросает кубики, окно
   * возвращает их на место, и скрытый бросок мастера увидели бы игроки
   */
  visibility?: RollVisibilitySwitches;
  /**
   * Цель, по которой бросали (одиночное заклинание); `null` — её не было. Нет
   * поля — выбранная на входе разбора. Каст доводится через ожидание, и к
   * разбору выбранной может стать уже другая цель
   */
  targetId?: string | null;
}

/** По кому бросали и кому это видно: разбор целей идёт после ожиданий */
export type CastRollContext = Required<
  Pick<SpellResolutionContext, 'visibility' | 'targetId'>
>;

/**
 * Запоминает цель и видимость броска: цели разбираются после доведения каста, а
 * видимость окно держит на месте, только пока зовёт обработчик.
 *
 * @param targetId - цель, по которой бросало окно; нет — выбранная сейчас: у
 *   каста без окна ждать было нечего, а цели снарядов назначены отдельно
 * @returns цель и видимость броска
 */
export function rememberCastRoll(
  targetId: string | null = useTargetStore().targetActorId,
): CastRollContext {
  return {
    visibility: readRollVisibility(useChatStore()),
    targetId,
  };
}

/**
 * Одиночная цель каста — из сущностей разбора: с эффектами, которые
 * израсходовал бросок этой атаки.
 *
 * @param context - контекст разбора
 * @returns цель; `null` — цели нет
 */
export function resolveContextTarget(
  context: Pick<SpellResolutionContext, 'actors' | 'targetId'>,
): SceneEntity | null {
  const { actors, targetId } = context;

  return targetId === undefined
    ? resolveSelectedAttackTarget(actors)
    : (actors.find((entity) => entity.id === targetId) ?? null);
}

/**
 * Укрытие целей каста на спасбросках: от точки области, а без неё — от
 * заклинателя.
 *
 * @param context - контекст разбора
 * @returns укрытие цели по её id
 */
export function createSpellSaveCover(
  context: Pick<SpellResolutionContext, 'spell' | 'casterId' | 'areaTemplate'>,
): ActionSaveCover {
  return createActionSaveCover({
    casterId: context.casterId,
    againstSpell: isSpellRoll(context.spell),
    ignoresCover: context.spell.ignoresCover,
    area: context.areaTemplate,
  });
}

/**
 * Приставка ключа применения заклинания (`SpellResolutionContext.actionId`)
 */
const SPELL_ACTION_ID_PREFIX = 'spell-action';

/**
 * Контекст разбора с тем, что принесли сами части урона Скрытой атаки:
 * - эффекты «на цель» (приёмы Хитрого удара) идут к цели вместе с эффектами
 *   оружия — тем же спасброском, условием наложения и защитами;
 * - спасбросок «провал — урон атаки удвоен» («Смертельный удар») становится
 *   спасброском источника удара: его берут до записи урона, провал удваивает
 *   все части. У источника со своим спасброском он не ставится — окно атаки
 *   такому оружию Скрытую атаку и не даёт.
 *
 * @param context - контекст разбора
 * @param parts - брошенные части урона
 * @returns контекст с эффектами и спасброском частей
 */
export function withPartTargetPayload(
  context: SpellResolutionContext,
  parts: readonly {
    targetEffects?: ActiveEffect[];
    attackSave?: SneakAttackDoubleSave;
  }[],
): SpellResolutionContext {
  const extra = parts.flatMap((part) => part.targetEffects ?? []);
  const attackSave = parts.find((part) => part.attackSave)?.attackSave;

  const withSave =
    attackSave && !isSaveAbility(context.spell.saveType)
      ? {
          ...context,
          spellSaveDC: attackSave.dc,
          spell: {
            ...context.spell,
            saveType: attackSave.ability,
            saveEffect: SAVE_EFFECT_DOUBLE,
          },
        }
      : context;

  return extra.length === 0
    ? withSave
    : {
        ...withSave,
        spell: {
          ...withSave.spell,
          activeEffects: [...(withSave.spell.activeEffects ?? []), ...extra],
        },
      };
}

/**
 * Контекст разбора с ключом применения: один на все цели этого разбора.
 *
 * @param context - контекст разбора
 * @returns тот же контекст, но с ключом применения
 */
export function withSpellActionId(
  context: SpellResolutionContext,
): SpellResolutionContext {
  return context.actionId
    ? context
    : { ...context, actionId: generateId(SPELL_ACTION_ID_PREFIX) };
}

/**
 * Часть урона/лечения с уже разрешённой формулой (вход для броска в модалке).
 */
export interface SpellDamagePartInput {
  /** Формула с подставленными @-переменными (готова для роллера) */
  formula: string;
  /** Основной тип урона (для лечения не используется) */
  type?: string;
  /** Все типы урона части, если их несколько (напр. рубящий+огонь) */
  types?: string[];
  /**
   * Тип урона на выбор (`@dmg.choice(…)`): окно броска спрашивает его и
   * ставит выбранный тип в `type`
   */
  typeChoice?: DamageTypeChoice;
  /** Является ли часть лечением */
  isHealing: boolean;
  /** Лечение временными ХП (`@heal.temp`): с текущими временными — большее */
  healTemp?: boolean;
  /** Цель части */
  target: DamagePartTarget;
  /** Применять только если по заклинанию был нанесён урон */
  requiresDamage: boolean;
  /** Гейт по состоянию HP цели (per-target ветка @target.full/@target.notFull) */
  targetGate?: TargetHpGate;
  /** Гейт по типу существа цели (per-target ветка @target.type.<тип>) */
  targetTypeGate?: CreatureCategory;
  /** Гейт по состоянию цели (per-target ветка @target.status.<ключ>) */
  targetStatusGate?: string;
  /** Часть получает усиление высших кругов (слот-скейлинг) при броске */
  applySlotScaling?: boolean;
  /** Своя подпись части в окне и чате: «Скрытая атака» */
  label?: string;
  /** Кости Скрытой атаки: их бросок тратит её лимит хода */
  sneakAttack?: true;
  /**
   * Эффекты «на цель», которые идут с этой частью: приёмы Хитрого удара,
   * выбранные в окне атаки. Ложатся после попадания тем же путём, что
   * эффекты оружия, — со спасброском и условием наложения
   */
  targetEffects?: ActiveEffect[];
  /**
   * Наименьшее значение кости части: «1 или 2 считайте за 3». Роллер такой
   * записи не знает — окно поднимает кости после броска
   */
  minDie?: number;
  /**
   * Порог переброса костей части: кость не выше него перебрасывается один
   * раз, новое значение обязательно («Драчун в таверне»). Окно перебрасывает
   * после броска
   */
  rerollAtMost?: number;
  /**
   * Спасбросок цели, провал которого удваивает урон всей атаки («Смертельный
   * удар»): едет с частью Скрытой атаки и ставится источнику удара
   */
  attackSave?: SneakAttackDoubleSave;
}

/**
 * Часть урона/лечения с уже брошенным значением (результат броска в модалке).
 */
export interface RolledSpellDamagePart {
  /** Брошенное значение части (сумма) */
  amount: number;
  /** Брошенная формула (после масштабирования/крита), напр. "2к8" */
  formula: string;
  /** Значения отдельных кубиков (для разбивки в чате) */
  values: number[];
  /** Основной тип урона */
  type?: string;
  /** Все типы урона части, если их несколько (напр. рубящий+огонь) */
  types?: string[];
  /** Является ли часть лечением */
  isHealing: boolean;
  /** Лечение временными ХП (`@heal.temp`): с текущими временными — большее */
  healTemp?: boolean;
  /** Цель части */
  target: DamagePartTarget;
  /** Применять только если по заклинанию был нанесён урон */
  requiresDamage: boolean;
  /** Гейт по состоянию HP цели (per-target ветка @target.full/@target.notFull) */
  targetGate?: TargetHpGate;
  /** Гейт по типу существа цели (per-target ветка @target.type.<тип>) */
  targetTypeGate?: CreatureCategory;
  /** Гейт по состоянию цели (per-target ветка @target.status.<ключ>) */
  targetStatusGate?: string;
  /** Часть брошена критом: событиям урона цели нужен крит */
  critical?: boolean;
  /** Своя подпись части в чате: «Скрытая атака» */
  label?: string;
  /** Кости Скрытой атаки */
  sneakAttack?: true;
  /** Эффекты «на цель», которые идут с этой частью (приёмы Хитрого удара) */
  targetEffects?: ActiveEffect[];
  /** Наименьшее значение кости части — запоминается для переброса из чата */
  minDie?: number;
  /**
   * Пометка о костях, которые окно поменяло после броска: «(переброс: 1 → 3)».
   * Идёт в запись броска в чате после итога части; нет — кости как выпали
   */
  diceNote?: string;
  /** Спасбросок «провал — урон атаки удвоен», который едет с этой частью */
  attackSave?: SneakAttackDoubleSave;
  /** Отметки серверных бросков: карточка несёт их в чат (`serverRolls.ts`) */
  serverRollIds?: string[];
}

/** Контекст AoE шаблона */
export interface AoeContext {
  /** Шаблон измерения на сцене */
  template: MeasurementTemplate;
  /** Токены сцены */
  tokens: readonly Token[];
  /** Размер клетки в пикселях */
  gridSize: number;
  /** Сцена шаблона: этажи и высота делают шаблон объёмом */
  scene?: LevelSceneInput;
}

/** Результат информации о спасброске актора */
export interface ActorSaveInfo {
  modifier: number;
  evaluateBonusRollFormulas: RollBonusEvaluator;
  hasAdvantage: boolean;
  hasDisadvantage: boolean;
  autoFail: boolean;
}

/**
 * Строка в чат об исходе, засчитанном без броска: «Спасбросок Ловкость —
 * Арт — успех засчитан без броска — Мастер».
 *
 * @param rollLabel - подпись броска (с публичным именем цели)
 * @param forced - какой исход засчитан
 * @param forcedBy - кто засчитал; нет — без имени
 * @returns строка для чата
 */
export function formatForcedSaveLine(
  rollLabel: string,
  forced: ForcedSaveOutcome,
  forcedBy?: string,
): string {
  const separator = SAVING_THROW_ROLL_LABELS.forcedSeparator;
  const line = `${rollLabel}${separator}${FORCED_SAVE_SUMMARY_LABELS[forced]}`;

  return forcedBy ? `${line}${separator}${forcedBy}` : line;
}

/**
 * Пояснение подтверждения отказа при закрытии своего окна спасброска: что
 * именно не случится с целью.
 *
 * @param entityName - имя цели (окно видит только бросающий)
 * @returns пояснение
 */
export function formatSaveDeclineConfirmText(entityName: string): string {
  return `${entityName}${SAVING_THROW_ROLL_LABELS.declineConfirmSuffix}`;
}

/**
 * Строка в чат об отказе от спасброска цели: «Неизвестный: спасбросок
 * отклонён — эффект не применён». Одна на цель.
 *
 * @param publicName - имя цели для всех (`resolvePublicEntityName`)
 * @returns строка для чата
 */
export function formatSaveDeclinedLine(publicName: string): string {
  return `${publicName}${SAVING_THROW_ROLL_LABELS.declinedSuffix}`;
}

/**
 * Подпись броска спасброска для чата: «Спасбросок Ловкости — Арт».
 *
 * @param ability - характеристика спасброска
 * @param entityName - имя цели для общего текста (`resolvePublicEntityName`):
 *   подпись читают все
 * @returns подпись броска
 */
export function formatSavingThrowRollLabel(
  ability: AbilityType,
  entityName: string,
): string {
  return `${formatSavingThrowName(ability)}${SAVING_THROW_ROLL_LABELS.nameSeparator}${entityName}`;
}

/**
 * Определяет режим атаки из флагов преимущества/помехи.
 *
 * @param hasAdvantage - есть ли преимущество
 * @param hasDisadvantage - есть ли помеха
 * @returns строковый режим для DiceRollModal
 */
export function determineRollMode(
  hasAdvantage: boolean,
  hasDisadvantage: boolean,
): 'normal' | 'advantage' | 'disadvantage' {
  if (hasAdvantage && !hasDisadvantage) {
    return 'advantage';
  }

  if (hasDisadvantage && !hasAdvantage) {
    return 'disadvantage';
  }

  return 'normal';
}

/**
 * Проверяет, проходит ли часть гейт состояния HP цели.
 *
 * Части без гейта применяются всегда. Гейт `full` пропускает часть только
 * к целям с полным HP, `notFull` — только к раненым, `halfOrLess` — только
 * к целям с HP ≤ половины (отложенное условие «Окровавлен»). Состояние цели
 * оценивается в момент применения, отдельно для каждой цели.
 *
 * @param part - брошенная часть
 * @param entity - сущность-цель
 * @returns true если часть применяется к этой цели
 */
export function partPassesTargetGate(
  part: RolledSpellDamagePart,
  entity: SceneEntity,
): boolean {
  if (!part.targetGate && !part.targetTypeGate && !part.targetStatusGate) {
    return true;
  }

  // Чужая запись ни хитов, ни типа в D&D-форме не несёт — условная ветка ей не
  // достаётся вовсе, а не «проходит по умолчанию»
  return isDndSceneEntity(entity) && damageReachesTarget(part, entity);
}

/** Подписи гейт-веток состояния HP цели (для чата и описаний выбора цели). */
export const TARGET_GATE_LABELS: Record<TargetHpGate, string> = {
  full: 'при полном HP',
  notFull: 'при неполном HP',
  halfOrLess: 'при HP ≤ половины',
};

/**
 * Формирует суффикс гейт-ветки для строки части в чате.
 *
 * Гейты складываются: часть может быть и «по нежити», и «при полном HP».
 *
 * @param targetGate - гейт по состоянию HP (если есть)
 * @param targetTypeGate - гейт по типу существа (если есть)
 * @param targetStatusGate - гейт по состоянию цели (если есть)
 * @returns суффикс вида « (по нежити, при полном HP)» или пустая строка
 */
export function formatTargetGateSuffix(
  targetGate: TargetHpGate | undefined,
  targetTypeGate?: CreatureCategory,
  targetStatusGate?: string,
): string {
  const parts: string[] = [];

  if (targetTypeGate) {
    parts.push(`по цели: ${CREATURE_TYPE_LABELS[targetTypeGate]}`);
  }

  if (targetStatusGate) {
    parts.push(
      `${DAMAGE_STATUS_PHRASE_PREFIXES.target}${readDamageStatusName(targetStatusGate)}`,
    );
  }

  if (targetGate) {
    parts.push(TARGET_GATE_LABELS[targetGate]);
  }

  return parts.length > 0 ? ` (${parts.join(', ')})` : '';
}

/**
 * Сопротивления, которые игнорирует урон атакующего («Сила могилы»).
 *
 * Атакующий берётся с эффектами, которые израсходовал бросок этой атаки:
 * «следующая атака игнорирует сопротивление» действует на этот удар, даже
 * когда ответ сервера эффект из мира уже убрал.
 *
 * @param attackerId - атакующий; без него — ничего
 * @param attack - снимок броска атаки; нет — удар без броска попадания
 * @returns типы урона
 */
export function resolveAttackerIgnoredResistances(
  attackerId: string | undefined,
  attack?: AttackRollSnapshot,
): string[] {
  if (!attackerId) {
    return [];
  }

  const attacker = useWorldEntities().findCurrentDndEntity(attackerId);

  return attacker
    ? listIgnoredResistances(
        resolveEntityStats(withAttackHeldEffects(attacker, attack)).activeFlags,
      )
    : [];
}

/**
 * Защиты цели от урона «половина при успехе» спасброска заклинания, оружия
 * или действия: «Увёртливость» и «успех против магии — без урона».
 *
 * @param entity - цель
 * @param spell - заклинание или псевдо-заклинание броска
 * @returns защиты либо `undefined`, если спасброска или данных системы нет
 */
export function buildSaveDamageDefense(
  entity: SceneEntity,
  spell: Spell,
): SaveDamageDefense | undefined {
  if (!isSaveAbility(spell.saveType) || !isDndSceneEntity(entity)) {
    return undefined;
  }

  return {
    flags: resolveActorStats(entity).activeFlags,
    ability: spell.saveType,
    againstMagic: isMagicRoll(spell),
  };
}

/**
 * Эффект в момент наложения по текущему ходу боя: наложивший запоминается
 * всегда, точная turn-длительность привязывается к ходу. Одна точка для всех
 * путей наложения заклинания — иначе путь без неё терял «ход наложившего» и
 * «до конца хода заклинателя».
 *
 * @param effect - накладываемый эффект
 * @param parties - носитель, наложивший и каст
 * @param parties.carrierId - сущность, на которую ложится эффект
 * @param parties.sourceId - наложивший, если известен
 * @param parties.castId - каст с концентрацией: его конец снимет эффект
 * @param parties.castLevel - круг каста: по нему «Рассеивание магии» решает,
 *   снимать ли эффект
 * @returns эффект, готовый лечь на носителя
 */
export function stampEffectOnApply(
  effect: ActiveEffect,
  parties: {
    carrierId: string;
    sourceId?: string;
    castId?: string;
    castLevel?: number;
  },
): ActiveEffect {
  const { castId, castLevel, ...stampParties } = parties;

  // Тип наложившего едет вместе с ним: по нему спасбросок против эффекта
  // включает «Защиту от зла и добра», даже когда бросает сервер
  const sourceCreatureType = useWorldEntities().findEntityCreatureType(
    parties.sourceId,
  );

  const stamped = stampAppliedEffect(
    sourceCreatureType ? { ...effect, sourceCreatureType } : effect,
    {
      ...stampParties,
      activeTurnActorId: resolveActiveTurnActorId(),
    },
  );

  if (!castId) {
    return stamped;
  }

  return {
    ...stamped,
    castId,
    ...(castLevel === undefined ? {} : { castLevel }),
  };
}

/**
 * Собирает строку чата о наложенных эффектах заклинания. Одна форма на
 * заклинателя, выбранную цель и несколько целей эффекта — чтобы касты из
 * листа и с хотбара выглядели в чате одинаково.
 *
 * @param spellName - название заклинания
 * @param targetNames - имена получивших эффекты для общего текста
 *   (`resolvePublicEntityName`): строку читают все
 * @param effects - наложенные эффекты
 * @returns готовая строка сообщения
 */
export function formatSpellEffectsMessage(
  spellName: string,
  targetNames: readonly string[],
  effects: readonly ActiveEffect[],
): string {
  const effectNames = effects.map((effect) => effect.name).join(', ');

  return `${spellName}\n→ ${targetNames.join(', ')}: [${effectNames}]`;
}

/**
 * Пишет в чат, что наложено, — с видимостью нынешнего броска. Мгновенные
 * эффекты (зелье лечит и снимает себя) в список не входят — их итог пишет исход
 * срабатывания; не осталось ничего — строки нет.
 *
 * @param spellName - название заклинания или источника
 * @param targetNames - имена получивших эффекты для общего текста
 *   (`resolvePublicEntityName`): строку читают все
 * @param effects - наложенные эффекты
 * @param rolls - броски наложения (срок формулой): их отметки несёт эта строка
 */
export function postSpellEffectsMessage(
  spellName: string,
  targetNames: readonly string[],
  effects: readonly ActiveEffect[],
  rolls: readonly ServerRollCarrier[] = [],
): void {
  const lasting = effects.filter((effect) => !removesItselfOnApply(effect));

  if (lasting.length === 0) {
    return;
  }

  sendRollText(formatSpellEffectsMessage(spellName, targetNames, lasting), {
    rolls,
  });
}

/**
 * Пишет в чат о касте, у которого нет ни урона, ни эффектов: «Маг накладывает
 * «Опознание»». Каст с итогом говорит о себе сам — здесь он молчит.
 *
 * @param spell - заклинание
 * @param caster - заклинатель
 * @param visibility - кому виден каст; нет — как стоят переключатели чата
 */
export function announceSilentCast(
  spell: Spell,
  caster: DnDSceneEntity,
  visibility?: RollVisibilitySwitches,
): void {
  if (!isSilentSpellCast(spell)) {
    return;
  }

  // Строку читают все: скрытое имя существа в неё не идёт
  const content = `${resolvePublicEntityName(caster)}${SPELL_SUMMARY_LABELS.castPrefix}${spell.name}${SPELL_SUMMARY_LABELS.castSuffix}`;

  sendRollText(content, {
    visibility,
    speakerEntityId: caster.id,
    blocks: [{ icon: SPELL_CHAT_ICON, title: content }],
  });
}

/**
 * Создаёт независимые копии эффектов для наложения на сущность: новый уникальный
 * `id` (чтобы повторные касты не конфликтовали) и `origin: 'spell'`. Применяется
 * к эффектам, накладываемым на заклинателя (target-эффекты идут через
 * `targetStore.applyEffectsToTarget`, у которого свой инстанцирующий хелпер).
 * Кости срока и сохранённого броска к этому времени уже брошены сервером
 * (`completeWithApplyTimeRolls`): здесь заводится только счётчик.
 *
 * @param effects - исходные эффекты заклинания
 * @returns новые эффекты, готовые к добавлению в `activeEffects`
 */
export function instantiateSpellEffects(
  effects: ActiveEffect[],
): ActiveEffect[] {
  return effects.map((effect) =>
    withInitializedDuration({
      ...effect,
      id: generateId('effect'),
      origin: 'spell',
    }),
  );
}

/**
 * Возвращает локализованное название типа урона или исходную строку.
 *
 * @param type - тип урона
 * @returns русское название или исходная строка; `undefined` — типа нет либо
 * у него нет названия (служебный `choice`)
 */
export function getDamageTypeLabel(
  type: string | undefined,
): string | undefined {
  return type ? resolveDamageTypeLabel(type) : undefined;
}

/**
 * Лейбл вида части: «Лечение» / «Временные ХП» / локализованный тип урона.
 * У части со своей подписью — подпись и вид: «Скрытая атака (Колющий)».
 *
 * @param part - часть урона/лечения (брошенная или входная)
 * @param part.isHealing - является ли часть лечением
 * @param part.healTemp - лечение временными ХП (`@heal.temp`)
 * @param part.type - тип урона (для лечения не используется)
 * @param part.types - все типы урона части, если их несколько (рубящий+огонь)
 * @param part.label - своя подпись части
 * @returns подпись вида для чата и описаний
 */
export function getPartKindLabel(part: {
  isHealing: boolean;
  healTemp?: boolean;
  type?: string;
  types?: string[];
  label?: string;
}): string {
  const kind = getPartKindOnlyLabel(part);

  return part.label ? `${part.label} (${kind})` : kind;
}

/**
 * Вид части без своей подписи: «Лечение», «Временные ХП» или тип урона.
 *
 * @param part - часть урона/лечения
 * @param part.isHealing - является ли часть лечением
 * @param part.healTemp - лечение временными ХП
 * @param part.type - тип урона
 * @param part.types - все типы урона части
 * @returns подпись вида
 */
function getPartKindOnlyLabel(part: {
  isHealing: boolean;
  healTemp?: boolean;
  type?: string;
  types?: string[];
}): string {
  if (part.isHealing) {
    return part.healTemp ? 'Временные ХП' : 'Лечение';
  }

  // Несколько типов (напр. рубящий+огонь) — показываем через « и »
  if (part.types && part.types.length > 1) {
    const labels = part.types.flatMap((type) => getDamageTypeLabel(type) ?? []);

    if (labels.length > 0) {
      return labels.join(' и ');
    }
  }

  return getDamageTypeLabel(part.type) ?? 'Урон';
}

/**
 * Пометка части о костях, которые окно поменяло после броска: переброс и
 * подъём до наименьшего значения. Идёт в запись броска в чате после итога.
 *
 * @param adjustments - поменянные кости
 * @returns поле пометки либо пусто, если кости остались как выпали
 */
export function buildDiceNote(
  adjustments: readonly DieAdjustment[],
): Pick<RolledSpellDamagePart, 'diceNote'> {
  const diceNote = formatDieAdjustments(adjustments);

  return diceNote ? { diceNote } : {};
}

/**
 * Формирует строку разбивки брошенной части для чата: формула, лейбл
 * (тип урона/«Лечение»), гейт-ветка, выпавшие кубики, сумма и маркер защиты.
 *
 * @param rolledPart - брошенная часть
 * @param defenseSuffix - суффикс защиты цели (уязв./сопр./иммун.), если есть
 * @returns строка вида «1к8 Огонь (при полном HP): [5] = 5»
 */
export function formatRolledPartLine(
  rolledPart: RolledSpellDamagePart,
  defenseSuffix = '',
): string {
  const label = getPartKindLabel(rolledPart);

  const gateSuffix = formatTargetGateSuffix(
    rolledPart.targetGate,
    rolledPart.targetTypeGate,
    rolledPart.targetStatusGate,
  );

  const breakdown =
    rolledPart.values.length > 0 ? formatDiceBreakdown(rolledPart.values) : '';

  return `${rolledPart.formula} ${label}${gateSuffix}: ${breakdown}${rolledPart.amount}${rolledPart.diceNote ?? ''}${defenseSuffix}`;
}

/**
 * Снимает размещённый AoE-шаблон отменённого каста: чистит кэш его данных и
 * убирает шаблон со сцены.
 *
 * Шаблон встаёт на карту ДО окна броска, поэтому закрытое без броска окно
 * обязано его убрать — иначе отменённая область висит на сцене до её
 * перезагрузки. Доведённый до применения каст снимает шаблон сам: там его
 * данные сперва забирают в кэш, по нему считаются задетые цели.
 *
 * @param templateId - id размещённого шаблона
 */
export function discardSpellTemplate(templateId: string): void {
  const templateStore = useSpellTemplateStore();

  templateStore.removePlacedTemplate(templateId);
  templateStore.deleteTemplate(templateId);
}

/**
 * Уборка шаблона для действия, которого не будет ({@link discardSpellTemplate}).
 *
 * @param templateId - id размещённого шаблона; нет — убирать нечего
 * @returns уборка
 */
export function createTemplateDiscard(
  templateId: string | undefined,
): () => void {
  return () => {
    if (templateId) {
      discardSpellTemplate(templateId);
    }
  };
}
