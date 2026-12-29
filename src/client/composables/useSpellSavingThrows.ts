import type {
  RollRequestOptions,
  RollRequestOutcome,
  SceneEntity,
} from '@vtt/shared';
import type {
  AbilityType,
  ConditionRef,
  CreatureCategory,
  ForcedSaveOutcome,
  GrantedCover,
  RollAddressee,
  SaveSourceTraits,
  SavingThrowCircumstances,
  SavingThrowRequestPayload,
  SavingThrowResult,
} from '@vtt/shared/system/dnd.js';

import type { CheckRollResult } from '../ui/actor/diceRollTypes';
import type { RollVisibilitySwitches } from './rollVisibility';
import type { SaveRequestMissReason } from './saveRequestMiss';
import type { SaveWindowOrigin } from './saveWindowClose';
import type { ActorSaveInfo } from './spellResolutionShared';

import { getRollRequestService } from '@/core/api/rollRequestService';
import { useChatStore } from '@/stores/chatStore';
import { useWorldStore } from '@/stores/worldStore';
import { getEntityOwnerIds, isNeutralRollAnswer } from '@vtt/shared';
import {
  buildAttackFormula,
  buildForcedSavingThrowResult,
  formatCoverNote,
  formatSavingThrowName,
  formatSavingThrowRequestTitle,
  getCoverSaveBonus,
  getNaturalD20Roll,
  hasSaveSource,
  isDndSceneEntity,
  isSavingThrowDeclinedAnswer,
  listSavingThrowBonusKeys,
  NO_SOURCE_ADJUSTMENTS,
  parseNaturalD20Roll,
  parseSavingThrowResult,
  resolveActorStats,
  resolveAutoSaves,
  resolvePublicEntityName,
  resolveRollAddressee,
  resolveSaveSourceAdjustments,
  resolveSavingThrowModifier,
  resolveSavingThrowRollMode,
  SAVING_THROW_REQUEST_KIND,
  withExtraFlags,
} from '@vtt/shared/system/dnd.js';

import { SAVING_THROW_ROLL_LABELS } from '../ui/actor/constants';
import { buildSpeakerChatOptions } from './damageChatMessage';
import { openDiceRollWindow } from './diceRollWindow';
import { isGameMasterUser } from './gmApprovalRequest';
import { buildRollBonusEvaluator } from './rollBonusEvaluator';
import { offerRollRepeat } from './rollRepeatOffer';
import {
  buildTextVisibilityOptions,
  readRollVisibility,
  toRollVisibilityChoice,
  withRollVisibility,
} from './rollVisibility';
import { offerSaveOverride } from './saveOverrideOffer';
import {
  formatSaveMissLine,
  resolveSaveRequestOutcomeStep,
} from './saveRequestMiss';
import { resolveSaveWindowCloseMeaning } from './saveWindowClose';
import {
  reportRollFailure,
  retryRefusedRoll,
  rollOnServer,
} from './serverRolls';
import {
  determineRollMode,
  formatForcedSaveLine,
  formatSaveDeclineConfirmText,
  formatSaveDeclinedLine,
  formatSavingThrowRollLabel,
} from './spellResolutionShared';
import {
  buildEntityFormulaContext,
  collectEffectsWithAuras,
} from './useResolvedStats';
import { useWorldEntities } from './useWorldEntities';

/** Префикс сообщений композабла в консоли */
const SAVING_THROW_LOG_PREFIX = '[SavingThrow]';

/**
 * Цель спасброска и всё, что нужно, чтобы его разрешить, — своим броском или
 * запросом владельцу.
 */
export interface SavingThrowTarget extends SaveSourceTraits {
  /** Сущность, которая бросает */
  entity: SceneEntity;
  /** Характеристика спасброска */
  ability: AbilityType;
  /** Сложность (СЛ) */
  dc: number;
  /** Состояние, которого спасбросок позволяет избежать */
  againstCondition?: ConditionRef;
  /** Спасбросок концентрации: «Боевой заклинатель» даёт преимущество */
  againstConcentration?: boolean;
  /**
   * Спасбросок навязан магией — от этого зависят флаги вроде «Мантии
   * сопротивления заклинаниям». По умолчанию `true`: спасброски заклинаний и
   * действий существ навязаны магией. Поле явное, потому что оно едет в
   * нагрузке запроса — адресат обязан считать ТЕМ ЖЕ флагом, что и инициатор.
   */
  againstMagic?: boolean;
  /**
   * Спасбросок навязан именно заклинанием, а не ударом или действием
   * существа: «Кольцо отражения заклинаний». Едет в нагрузке запроса.
   */
  againstSpell?: boolean;
  /** Преимущество или помеха самого спасброска (срабатывание эффекта) */
  mode?: SavingThrowCircumstances['mode'];
  /**
   * Сущность, от чьего имени идёт действие (заклинатель, атакующий). По ней
   * сервер проверяет право игрока просить бросок; ГМу поле не требуется, но
   * без него запрос игрока сервер отклонит.
   */
  sourceEntityId?: string;
  /** Чем бьют («Огненный шар», «Укус») — в подпись запроса у адресата */
  sourceName?: string;
  /**
   * Тип того, кто вызвал спасбросок. Нет — берётся по `sourceEntityId`; у
   * запроса приезжает в нагрузке, адресат считает тем же числом
   */
  sourceCreatureType?: CreatureCategory;
  /**
   * Согласная цель вправе не бросать: в окне появится «Не сопротивляюсь».
   * Решает владелец цели — тот, кто накладывает, только разрешает.
   */
  allowWilling?: boolean;
  /**
   * Укрытие цели от источника: прибавка к спасброску Ловкости. Считает
   * инициатор — он знает точку, откуда бьют; в запросе едет готовым
   */
  cover?: GrantedCover;
  /**
   * Кому виден каст, навязавший спасбросок: свой бросок цели и строки о ней
   * видны тем же. Нет — как стоят переключатели чата
   */
  visibility?: RollVisibilitySwitches;
}

/**
 * Чем окно спасброска отличается у своего броска и у броска по чужому запросу.
 */
export interface SavingThrowModalOptions {
  /**
   * Ключ окна. У запроса — по его идентификатору: ядро может доставить один и
   * тот же запрос повторно (переподключение), и второе окно тогда не нужно.
   * Без ключа окна открываются независимо друг от друга.
   */
  modalKey?: string;
  /** Бросок ЗА адресата: ГМ или инициатор взял чужой запрос на себя */
  takeover?: boolean;
  /**
   * Можно ли засчитать исход без броска («Засчитать успех/провал»). Нет —
   * можно (свой бросок, законный адресат, мастер). Инициатору-игроку, взявшему
   * чужой запрос на себя, — нельзя (`mayDecideSaveWithoutRoll`)
   */
  allowForcedOutcome?: boolean;
  /** Бросок сделан */
  onResult: (result: SavingThrowResult) => void;
  /**
   * Окно закрыли, не бросив. У броска по чужому запросу (есть `onDecline`)
   * это не отказ: окно лишь спрятали, запрос ждёт дальше
   */
  onCancel: () => void;
  /**
   * Отказ от спасброска цели — кнопка «Отказаться» рядом с кнопкой броска
   */
  onDecline?: () => void;
  /**
   * Откуда окно: своё без запроса (закрыть — отказ, с подтверждением) или по
   * чужому запросу (закрыть — спрятать, запрос ждёт на карточке). Нет —
   * по запросу
   */
  origin?: SaveWindowOrigin;
}

/**
 * Собирает формулу спасброска: кость по режиму плюс модификатор.
 *
 * Одна на два применения — свой автобросок и `fallbackFormula` запроса (ею
 * ядро бросит само, если у адресата не окажется окна системы).
 *
 * @param info - модификатор и флаги преимущества/помехи цели
 * @returns формула для роллера
 */
function buildSavingThrowFormula(info: ActorSaveInfo): string {
  return buildAttackFormula(
    info.modifier,
    determineRollMode(info.hasAdvantage, info.hasDisadvantage),
    info.evaluateBonusRollFormulas({
      hasAdvantage: info.hasAdvantage,
      hasDisadvantage: info.hasDisadvantage,
    }),
  );
}

/**
 * Собирает результат спасброска по итогу броска.
 *
 * @param total - итог броска (кость, модификатор и бонусные кубики)
 * @param natural - оставленная натуральная кость d20
 * @param info - модификатор и флаги цели (нужен автопровал)
 * @param dc - сложность
 * @returns результат спасброска
 */
function buildSavingThrowResult(
  total: number,
  natural: number,
  info: ActorSaveInfo,
  dc: number,
): SavingThrowResult {
  return {
    roll: natural,
    modifier: total - natural,
    total,
    passed: !info.autoFail && total >= dc,
  };
}

/**
 * Рассчитывает модификатор спасброска актора с учётом Active Effects.
 *
 * @param entity - сущность-цель
 * @param saveAbility - характеристика спасброска
 * @param options - контекст спасброска для флагов преимущества/помехи
 * @param options.againstMagic - спасбросок навязан магией
 * @param options.againstSpell - спасбросок навязан заклинанием
 * @param options.againstCondition - состояние, которого он позволяет избежать
 * @param options.againstConcentration - спасбросок концентрации
 * @param options.mode - преимущество или помеха самого спасброска
 * @param options.cover - укрытие цели от источника
 * @returns модификатор спасброска и флаги (преимущество/помеха/автопровал)
 */
function getActorSaveInfo(
  entity: SceneEntity,
  saveAbility: AbilityType,
  options: SavingThrowCircumstances,
): ActorSaveInfo {
  // Ядро видит entity как Base*; D&D-форму подтверждает гвард. Без данных
  // системы считать нечего: спасбросок идёт «голым» кубиком, а не роняет каст
  if (!isDndSceneEntity(entity)) {
    return {
      modifier: 0,
      evaluateBonusRollFormulas: () => [],
      hasAdvantage: false,
      hasDisadvantage: false,
      autoFail: false,
    };
  }

  const stats = resolveActorStats(entity);

  // «Защита от зла и добра»: эффекты с условием об источнике спасброска
  // Эффекты с аурами собираются только по нужде — тип источника известен
  const sourceAdjustments = hasSaveSource(options)
    ? resolveSaveSourceAdjustments(
        collectEffectsWithAuras(entity),
        saveAbility,
        options,
        buildEntityFormulaContext(entity),
      )
    : NO_SOURCE_ADJUSTMENTS;

  const modifier =
    resolveSavingThrowModifier(stats, saveAbility, options)
    + sourceAdjustments.bonus;

  // `againstMagic` приходит от вызывающего: Мантия сопротивления заклинаниям
  // должна сработать на спасброске от заклинания и промолчать на спасброске
  // от яда. Через сеть флаг едет в нагрузке запроса — у адресата тот же счёт.
  const rollMode = resolveSavingThrowRollMode({
    flags: withExtraFlags(stats.activeFlags, sourceAdjustments.flags),
    ability: saveAbility,
    againstMagic: options.againstMagic,
    againstSpell: options.againstSpell,
    againstCondition: options.againstCondition,
    againstConcentration: options.againstConcentration,
    mode: options.mode,
  });

  const hasAdvantage = rollMode === 'advantage';
  const hasDisadvantage = rollMode === 'disadvantage';

  const autoFail = stats.activeFlags.has(`save.autoFail.${saveAbility}`);

  const { findCurrentDndEntity } = useWorldEntities();

  return {
    modifier,
    evaluateBonusRollFormulas: buildRollBonusEvaluator(
      // Окно могло остаться открытым после замены сущности новым снимком мира
      () => findCurrentDndEntity(entity.id),
      listSavingThrowBonusKeys(saveAbility, options),
    ),
    hasAdvantage,
    hasDisadvantage,
    autoFail,
  };
}

/**
 * Тип того, кто вызвал спасбросок: задан — он, иначе по сущности-источнику.
 *
 * @param target - цель спасброска
 * @returns тип либо `undefined`, если источник неизвестен
 */
function resolveTargetSourceType(
  target: SavingThrowTarget,
): CreatureCategory | undefined {
  if (target.sourceCreatureType) {
    return target.sourceCreatureType;
  }

  return useWorldEntities().findEntityCreatureType(target.sourceEntityId);
}

/**
 * Считает данные спасброска цели по её контексту.
 *
 * @param target - цель спасброска
 * @returns модификатор и флаги цели
 */
function resolveTargetSaveInfo(target: SavingThrowTarget): ActorSaveInfo {
  return getActorSaveInfo(target.entity, target.ability, {
    againstMagic: target.againstMagic ?? true,
    againstSpell: target.againstSpell,
    againstCondition: target.againstCondition,
    againstConcentration: target.againstConcentration,
    mode: target.mode,
    sourceCreatureType: resolveTargetSourceType(target),
    sourceSpellSchool: target.sourceSpellSchool,
    sourceDamageTypes: target.sourceDamageTypes,
    cover: target.cover,
  });
}

/**
 * Пометка об укрытии, прибавка которого вошла в спасбросок.
 *
 * @param target - цель спасброска
 * @returns пометка; `undefined` — укрытие спасброску не помогает
 */
function formatTargetCoverNote(target: SavingThrowTarget): string | undefined {
  return target.cover && getCoverSaveBonus(target.ability, target.cover) > 0
    ? formatCoverNote(target.cover)
    : undefined;
}

/**
 * Подпись броска спасброска: что, чей и с каким укрытием — без пометки +2 и +5
 * к спасброску взялись бы ниоткуда. Подпись получают все, имя — публичное.
 *
 * @param target - цель спасброска
 * @returns подпись
 */
function formatTargetRollLabel(target: SavingThrowTarget): string {
  const label = formatSavingThrowRollLabel(
    target.ability,
    resolvePublicEntityName(target.entity),
  );

  const coverNote = formatTargetCoverNote(target);

  return coverNote
    ? `${label}${SAVING_THROW_ROLL_LABELS.coverSeparator}${coverNote}`
    : label;
}

/**
 * Собирает запрос броска для ядра: адрес, подпись, нагрузка и формула
 * нейтрального броска на случай, если у адресата не окажется окна системы.
 *
 * Запрос мастеру (существо без владельцев, нажал игрок) идёт с
 * `serverFallback`: мастера нет в сети или он не ответил — бросает сервер, а
 * не клиент игрока.
 *
 * @param target - цель спасброска
 * @param addressee - кто бросает: владельцы цели или мастер
 * @returns параметры запроса для `rollRequests`
 */
function buildRollRequestOptions(
  target: SavingThrowTarget,
  addressee: Exclude<RollAddressee, 'self'>,
): RollRequestOptions {
  const payload: SavingThrowRequestPayload = {
    kind: SAVING_THROW_REQUEST_KIND,
    ability: target.ability,
    dc: target.dc,
    againstMagic: target.againstMagic ?? true,
    ...(target.againstSpell ? { againstSpell: true } : {}),
    againstCondition: target.againstCondition,
    ...(target.againstConcentration ? { againstConcentration: true } : {}),
    // Режим самого спасброска едет к адресату: у него тот же счёт флагов
    ...(target.mode ? { mode: target.mode } : {}),
    ...(target.allowWilling ? { allowWilling: true } : {}),
    sourceName: target.sourceName,
    sourceCreatureType: resolveTargetSourceType(target),
    // Школа и типы урона источника едут к адресату: счёт у него тот же
    ...(target.sourceSpellSchool
      ? { sourceSpellSchool: target.sourceSpellSchool }
      : {}),
    ...(target.sourceDamageTypes
      ? { sourceDamageTypes: target.sourceDamageTypes }
      : {}),
    ...(target.cover ? { cover: target.cover } : {}),
  };

  return {
    entityId: target.entity.id,
    sourceEntityId: target.sourceEntityId,
    ...(addressee === 'gm' ? { recipient: 'gm', serverFallback: true } : {}),
    title: formatSavingThrowRequestTitle(
      target.ability,
      target.dc,
      target.sourceName,
    ),
    fallbackFormula: buildSavingThrowFormula(resolveTargetSaveInfo(target)),
    payload,
  };
}

/**
 * Разбирает ответ на запрос: свой результат или бросок нейтрального окна ядра.
 *
 * @param target - цель спасброска
 * @param answer - непрозрачный `result` из исхода запроса
 * @returns результат спасброска либо `null`, если форма ответа незнакома
 */
function readSavingThrowAnswer(
  target: SavingThrowTarget,
  answer: unknown,
): SavingThrowResult | null {
  const parsed = parseSavingThrowResult(answer);

  if (parsed) {
    return parsed;
  }

  // Нейтральное окно ядра: у адресата не сработал наш слот, и он бросил
  // нашу же `fallbackFormula` — модификатор в итоге уже сидит.
  if (isNeutralRollAnswer(answer)) {
    // Бросок пришёл с чужого клиента: без оставленной d20 форма ответа
    // незнакома, и падать на ней нельзя — вызывающий честно сообщит об этом
    const natural = parseNaturalD20Roll(answer.rollData);

    if (natural === undefined) {
      return null;
    }

    return buildSavingThrowResult(
      answer.total,
      natural,
      resolveTargetSaveInfo(target),
      target.dc,
    );
  }

  return null;
}

/**
 * Композабл для обработки спасбросков от заклинаний.
 *
 * Кто бросает, решает общее правило `resolveRollAddressee`: свою цель —
 * нажавший у себя; цель под чужим владением — её владелец по запросу
 * (`api.rollRequests`); существо без владельцев — мастер: у себя, если нажал
 * он, иначе по запросу мастеру.
 */
export function useSpellSavingThrows() {
  const chatStore = useChatStore();
  const worldStore = useWorldStore();

  /**
   * Открывает окно спасброска — одно на оба применения: свой бросок и бросок
   * по чужому запросу. Подписи, модификатор и режим считаются здесь же, чтобы
   * две стороны канала не разъезжались.
   *
   * @param target - цель спасброска
   * @param options - ключ окна, режим «за адресата» и коллбэки
   * @returns идентификатор окна либо `null`, если окно с этим ключом уже открыто
   */
  function openSavingThrowModal(
    target: SavingThrowTarget,
    options: SavingThrowModalOptions,
  ): string | null {
    const info = resolveTargetSaveInfo(target);

    const title = formatSavingThrowName(target.ability);

    const rollLabel = formatTargetRollLabel(target);

    return openDiceRollWindow(
      {
        title: options.takeover
          ? `${SAVING_THROW_ROLL_LABELS.takeoverPrefix}${title}`
          : title,
        // Подпись уходит в чат, который читают все: скрытое имя существа в
        // неё не попадает. Окно видит только бросающий — в нём имя настоящее
        rollLabel,
        rollButtonText: SAVING_THROW_ROLL_LABELS.button,
        // Исход без броска — и мастеру, и игроку-владельцу: доверие за столом.
        // Инициатору-игроку, взявшему чужой запрос, — нет: только бросок
        allowForcedOutcome: options.allowForcedOutcome ?? true,
        forcedChatLine: (forced: ForcedSaveOutcome) =>
          formatForcedSaveLine(
            rollLabel,
            forced,
            worldStore.currentUser?.username,
          ),
        actorName: target.entity.name,
        // Карточку подписывает бросающий, а не тот, чья фишка выделена
        attackerId: target.entity.id,
        modifier: info.modifier,
        modifierNote: formatTargetCoverNote(target),
        initialRollMode: determineRollMode(
          info.hasAdvantage,
          info.hasDisadvantage,
        ),
        autoFail: info.autoFail,
        allowWilling: target.allowWilling === true,
        targetDc: target.dc,
        ...(target.visibility
          ? { initialRollVisibility: toRollVisibilityChoice(target.visibility) }
          : {}),
        evaluateBonusRollFormulas: info.evaluateBonusRollFormulas,
        onCheckRoll: (result: CheckRollResult) => {
          if (result.forced) {
            options.onResult(buildForcedSavingThrowResult(result.forced));

            return;
          }

          const outcome = buildSavingThrowResult(
            result.total,
            result.natural,
            info,
            target.dc,
          );

          // Согласие — провал при любой Сл: при Сл 1 условная единица иначе
          // «прошла» бы спасбросок
          options.onResult(
            result.willing ? { ...outcome, passed: false } : outcome,
          );
        },
        onCancel: options.onCancel,
        ...(options.onDecline ? { onDecline: options.onDecline } : {}),
        // Закрыть своё окно — отказ по цели: сначала подтверждение
        ...(resolveSaveWindowCloseMeaning(options.origin ?? 'request')
        === 'declineAfterConfirm'
          ? {
              confirmCancelText: formatSaveDeclineConfirmText(
                target.entity.name,
              ),
            }
          : {}),
      },
      options.modalKey === undefined ? {} : { modalKey: options.modalKey },
    );
  }

  /**
   * Бросает спасбросок за цель автоматически и пишет бросок в чат. Видимость —
   * как у каста, навязавшего спасбросок, а без неё та, что была при вызове:
   * кубики бросает сервер, и за это время переключатели чата могли вернуться
   * на место. Отказанный бросок повторяется сам: за действие уже заплачено.
   *
   * @param target - цель спасброска
   * @returns результат спасброска
   * @throws RollRefusedError - сервер отказал и после повторов
   */
  async function rollSavingThrow(
    target: SavingThrowTarget,
  ): Promise<SavingThrowResult> {
    const info = resolveTargetSaveInfo(target);
    const visibility = target.visibility ?? readRollVisibility(chatStore);

    if (info.autoFail) {
      return {
        roll: 1,
        modifier: info.modifier,
        total: 1 + info.modifier,
        passed: false,
      };
    }

    const formula = buildSavingThrowFormula(info);

    const rollData = await retryRefusedRoll(() =>
      rollOnServer(formula, formatTargetRollLabel(target)),
    );

    const total = rollData.total;

    const result = buildSavingThrowResult(
      total,
      getNaturalD20Roll(rollData),
      info,
      target.dc,
    );

    rollData.label = `${formatTargetRollLabel(target)}${
      result.passed
        ? SAVING_THROW_ROLL_LABELS.successSuffix
        : SAVING_THROW_ROLL_LABELS.failureSuffix
    }`;

    withRollVisibility(chatStore, visibility, () =>
      chatStore.sendMessage(
        formula,
        'roll',
        rollData,
        undefined,
        buildSpeakerChatOptions(target.entity.id),
      ),
    );

    return result;
  }

  /**
   * То же, но за действие уже заплачено: после отказа сервера бросок можно
   * повторить с плашки стола. Сбой или отказ повторять — исход одной цели, а
   * не всей пачки: цель выпадает из урона и эффектов, и чат говорит почему.
   *
   * @param target - цель спасброска
   * @returns результат либо `null`, если бросить не вышло
   */
  async function rollSavingThrowOrMiss(
    target: SavingThrowTarget,
  ): Promise<SavingThrowResult | null> {
    try {
      return await offerRollRepeat(() => rollSavingThrow(target));
    } catch (error) {
      reportRollFailure(error, SAVING_THROW_LOG_PREFIX);
      postSaveMissed(target, 'rejected');

      return null;
    }
  }

  /**
   * Запрашивает ручной бросок спасброска через DiceRollModal У СЕБЯ.
   *
   * Окно можно закрыть, не бросив, — тогда промис отдаёт `null`. Это НЕ провал
   * спасброска и не успех: вызывающий обязан свернуть начатое действие целиком
   * (без такого ответа оно повисало навсегда — молча, без урона и без чата).
   *
   * @param target - цель спасброска
   * @returns промис с результатом спасброска или `null`, если окно закрыли
   */
  function requestManualSavingThrow(
    target: SavingThrowTarget,
  ): Promise<SavingThrowResult | null> {
    return new Promise((resolve) => {
      /** Отказ от спасброска этой цели: строка в чат, цепочка по ней — нет */
      const decline = (): void => {
        postSaveDeclined(target);
        resolve(null);
      };

      openSavingThrowModal(target, {
        origin: 'own',
        onResult: resolve,
        onCancel: decline,
        onDecline: decline,
      });
    });
  }

  /**
   * Пишет в чат строку об отказе от спасброска цели — одну на цель. Имя —
   * публичное: скрытое имя существа в чат не уходит.
   *
   * @param target - цель, от спасброска которой отказались
   */
  function postSaveDeclined(target: SavingThrowTarget): void {
    postTargetLine(
      target,
      formatSaveDeclinedLine(resolvePublicEntityName(target.entity)),
    );
  }

  /**
   * Пишет в чат строку о цели — тем, кому виден сам каст.
   *
   * @param target - цель спасброска
   * @param line - строка
   */
  function postTargetLine(target: SavingThrowTarget, line: string): void {
    chatStore.sendMessage(
      line,
      'text',
      undefined,
      undefined,
      target.visibility ? buildTextVisibilityOptions(target.visibility) : {},
    );
  }

  /**
   * Разрешает спасбросок СВОЕЙ цели: авто-бросок или окно по `autoSaves`.
   *
   * @param target - цель спасброска
   * @returns промис с результатом или `null`, если окно закрыли
   */
  async function resolveSavingThrowLocally(
    target: SavingThrowTarget,
  ): Promise<SavingThrowResult | null> {
    const result = resolveAutoSaves(target.entity)
      ? await rollSavingThrowOrMiss(target)
      : await requestManualSavingThrow(target);

    // Провал можно превратить в успех («Легендарное сопротивление») — до того,
    // как по итогу лягут урон и эффекты. Засчитанный без броска исход —
    // решение человека, ресурс на него не предлагается (`needsSaveOverrideOffer`)
    return result ? offerSaveOverride(target, result) : null;
  }

  /**
   * Кто бросает за цель: нажавший у себя, владельцы цели или мастер.
   *
   * В сети ли адресат, не проверяем: ядро само ответит `noRecipient` — у
   * владельцев мы тогда бросим сами, а за мастера ответит сервер.
   *
   * @param entity - сущность-цель
   * @returns кто бросает
   */
  function resolveTargetAddressee(entity: SceneEntity): RollAddressee {
    // Владельцы-мастера — то же существо мастера: запрос мастеру с ответом
    // сервера, а не «владельцам», за которых без мастера бросил бы игрок
    return resolveRollAddressee(
      getEntityOwnerIds(entity),
      worldStore.connectionState.loggedAsUserId ?? null,
      worldStore.isGM,
      isGameMasterUser,
    );
  }

  /**
   * Бросает ли за цель кто-то другой — владелец или мастер по запросу.
   *
   * @param entity - сущность-цель
   * @returns true, если спасбросок надо просить у другого пользователя
   */
  function isRemoteRollTarget(entity: SceneEntity): boolean {
    return resolveTargetAddressee(entity) !== 'self';
  }

  /**
   * Пишет в чат строку о цели без результата спасброска по запросу — одну на
   * цель, с публичным именем. Цепочка по цели прерывается (ни урона, ни
   * эффектов), и чат говорит почему.
   *
   * @param target - цель
   * @param reason - почему результата нет
   */
  function postSaveMissed(
    target: SavingThrowTarget,
    reason: SaveRequestMissReason,
  ): void {
    postTargetLine(
      target,
      formatSaveMissLine(resolvePublicEntityName(target.entity), reason),
    );
  }

  /**
   * Приводит исход запроса к результату спасброска.
   *
   * Исходы разобраны явно (`resolveSaveRequestOutcomeStep`): ответ даёт
   * результат; явный отказ адресата, снятый запрос, истёкший срок,
   * незнакомый ответ, «некому ответить» за мастера и отказ сервера за
   * мастера — результата нет (`null`), цель выпадает из урона и эффектов, и
   * в чат уходит строка о причине (у явного отказа — своя). Отсутствие
   * адресата и отказ сервера у владельцев откатывают на СВОЙ бросок — ровно
   * то поведение, что было до появления канала. За мастера свой бросок
   * запрещён: без мастера отвечает сервер (`takenOver`).
   *
   * @param target - цель спасброска
   * @param outcome - исход запроса от ядра
   * @param addressee - кому ушёл запрос
   * @returns результат спасброска или `null`, если результата по цели нет
   */
  function resolveRequestOutcome(
    target: SavingThrowTarget,
    outcome: RollRequestOutcome,
    addressee: Exclude<RollAddressee, 'self'>,
  ): Promise<SavingThrowResult | null> {
    if (outcome.status === 'rejected') {
      console.warn(
        `${SAVING_THROW_LOG_PREFIX} Запрос спасброска не принят: ${outcome.reason}`,
      );
    }

    const next = resolveSaveRequestOutcomeStep(outcome, addressee);

    if (next.step === 'rollLocally') {
      // Владельца нет в сети либо сервер запрос не принял — бросаем сами,
      // ровно как до появления канала
      return resolveSavingThrowLocally(target);
    }

    if (next.step === 'miss') {
      postSaveMissed(target, next.reason);

      return Promise.resolve(null);
    }

    // Адресат отказался от спасброска этой цели: с ней ничего не
    // происходит, строка об отказе — своя; остальные цели — своим чередом
    if (isSavingThrowDeclinedAnswer(next.answer)) {
      postSaveDeclined(target);

      return Promise.resolve(null);
    }

    const result = readSavingThrowAnswer(target, next.answer);

    if (!result) {
      // Ответ чужой формы — бросать второй раз нельзя (адресат уже написал
      // свой бросок в чат): цель выпадает, чат говорит почему
      console.warn(
        `${SAVING_THROW_LOG_PREFIX} Незнакомая форма ответа на спасбросок «${target.entity.name}»`,
        next.answer,
      );

      postSaveMissed(target, 'unreadable');
    }

    return Promise.resolve(result);
  }

  /**
   * Разрешает спасбросок одной цели: запросом её владельцу или своим броском.
   *
   * @param target - цель спасброска
   * @returns промис с результатом или `null`, если бросок отменили
   */
  async function resolveSavingThrowForTarget(
    target: SavingThrowTarget,
  ): Promise<SavingThrowResult | null> {
    const addressee = resolveTargetAddressee(target.entity);

    if (addressee === 'self') {
      return resolveSavingThrowLocally(target);
    }

    const outcome = await getRollRequestService().request(
      buildRollRequestOptions(target, addressee),
    );

    return resolveRequestOutcome(target, outcome, addressee);
  }

  /**
   * Разрешает спасброски сразу нескольких целей.
   *
   * Запросы чужим владельцам уходят ОДНОЙ пачкой и ждут параллельно: пятеро
   * задетых площадью игроков бросают одновременно, а не в очередь. Пока они
   * бросают, свои цели разбираются здесь — авто-броски первыми (их результат
   * уходит в чат сразу), затем окна по одному.
   *
   * @param targets - цели спасброска (по одной записи на сущность)
   * @returns карта «id сущности → результат»; `null` — бросок отменили или
   *   сервер его не бросил: у каждой цели свой исход
   */
  async function resolveSavingThrowsForTargets(
    targets: readonly SavingThrowTarget[],
  ): Promise<Map<string, SavingThrowResult | null>> {
    const results = new Map<string, SavingThrowResult | null>();

    const foreignTargets: Array<{
      target: SavingThrowTarget;
      addressee: Exclude<RollAddressee, 'self'>;
    }> = [];

    const autoTargets: SavingThrowTarget[] = [];
    const manualTargets: SavingThrowTarget[] = [];

    // Одна сущность — один спасбросок, даже если её токен попал в область
    // дважды: иначе владельцу прилетело бы два окна на одно и то же.
    const uniqueTargets = new Map<string, SavingThrowTarget>();

    for (const target of targets) {
      if (!uniqueTargets.has(target.entity.id)) {
        uniqueTargets.set(target.entity.id, target);
      }
    }

    for (const target of uniqueTargets.values()) {
      const addressee = resolveTargetAddressee(target.entity);

      if (addressee !== 'self') {
        foreignTargets.push({ target, addressee });
      } else if (resolveAutoSaves(target.entity)) {
        autoTargets.push(target);
      } else {
        manualTargets.push(target);
      }
    }

    // Пачка уходит ДО своих бросков: адресаты получают окна сразу и бросают,
    // пока инициатор занят своими.
    const foreignOutcomes =
      foreignTargets.length > 0
        ? getRollRequestService().requestMany(
            foreignTargets.map((entry) =>
              buildRollRequestOptions(entry.target, entry.addressee),
            ),
          )
        : null;

    // Авто-броски уходят на сервер одной просьбой; вопросы о «Легендарном
    // сопротивлении» после них — по одному
    const autoResults = await Promise.all(
      autoTargets.map((target) => rollSavingThrowOrMiss(target)),
    );

    for (const [index, target] of autoTargets.entries()) {
      const result = autoResults[index];

      results.set(
        target.entity.id,
        result ? await offerSaveOverride(target, result) : null,
      );
    }

    for (const target of manualTargets) {
      results.set(target.entity.id, await resolveSavingThrowLocally(target));
    }

    if (foreignOutcomes) {
      const outcomes = await foreignOutcomes;

      for (const [index, outcome] of outcomes.entries()) {
        const { target, addressee } = foreignTargets[index];

        results.set(
          target.entity.id,
          await resolveRequestOutcome(target, outcome, addressee),
        );
      }
    }

    return results;
  }

  return {
    isRemoteRollTarget,
    postSaveDeclined,
    openSavingThrowModal,
    rollSavingThrow,
    rollSavingThrowOrMiss,
    resolveSavingThrowForTarget,
    resolveSavingThrowsForTargets,
  };
}
