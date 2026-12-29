/**
 * Действие «вырваться» на столе: кто действует, каким навыком, бросок и исход.
 *
 * Вырываться может сам носитель, существо рядом с ним или любой из них
 * (`escape.by`). Помощник бросает СВОЙ навык со своими флагами — поэтому, когда
 * действовать могут несколько существ, сначала спрашивают «кто действует», а
 * при нескольких навыках («Атлетика или Акробатика») плашка «вырваться» пишет
 * Сл и даёт навыки кнопками. В той же плашке Сл называет бросающий, когда
 * взять её неоткуда: «Схваченный», повешенный рукой ведущего.
 *
 * Исход уходит боевым каналом: снять эффект с чужого носителя помощник вправе
 * только им, а урон «при провале» должен разбудить события урона на сервере.
 */

import type { Token } from '@vtt/shared';
import type {
  ActiveEffect,
  DnDSceneEntity,
  EffectEscapeRole,
  EscapeCheckOption,
  EscapeSkillChoice,
} from '@vtt/shared/system/dnd.js';

import type { CheckRollResult } from '../ui/actor/diceRollTypes';

import { useModalManager } from '@/shared_ui/composables/useModalManager';
import { useChatStore } from '@/stores/chatStore';
import { useWorldStore } from '@/stores/worldStore';
import {
  applyDamagePartsToCopy,
  buildEscapeAftermath,
  canEscapeEffect,
  canHelpEscapeEffect,
  DEFAULT_ESCAPE_LABEL,
  DEFAULT_REACH_FEET,
  describeEscapeChecks,
  describeEscapeUnavailable,
  escapeAllowsRole,
  escapeAsksDc,
  escapeNeedsOwnTurn,
  formatEffectEscapeLabel,
  isWithinSceneLimit,
  listEffectEscapeRemovals,
  listEscapeChecks,
  listEscapeSkillChoices,
  mergeAppliedEffects,
  resolveEscapeRollMode,
  resolvePublicEntityName,
  snapSceneDistanceToRulesFoot,
  stripDamageTypeTokens,
  toReachDistance,
  toSceneFeetLimit,
} from '@vtt/shared/system/dnd.js';

import { useSystemToastStore } from '../stores/systemToastStore';
import { formatSignedNumber } from '../ui/actor/utils/formatSignedNumber';
import {
  EFFECT_ESCAPE_LABELS,
  EFFECT_ESCAPE_MODAL_KEY_PREFIX,
  EFFECT_ESCAPE_PROMPT_MODAL,
} from '../ui/effect/constants';
import { EFFECT_ESCAPE_PROMPT_LABELS } from '../ui/effect/escapeLabels';
import { recordEntityActionSpend } from './actionSpend';
import { DAMAGE_CHAT_OPTIONS } from './damageChatMessage';
import { isEntityInCombat, isEntityOwnTurn } from './encounterTurn';
import { changeEntityCombatState } from './entityCombatWrite';
import { controlsEntityAsUser } from './gmApprovalRequest';
import { refuseWhilePaused } from './pauseLock';
import { chooseOne } from './questionChoice';
import { rollPaid } from './rollRepeatOffer';
import { formatRulesFeetOnScene } from './sceneDistanceLabel';
import { createSceneLevelMeasure } from './sceneLevelMeasure';
import { rollEngineFormula } from './serverDice';
import { pickServerRollIds, runRollAction } from './serverRolls';
import { refuseWhileSheetEditing } from './sheetEditLock';
import { openSkillCheckModal } from './skillCheckRoll';
import { resolveEntityStats } from './useResolvedStats';
import { useWorldEntities } from './useWorldEntities';

/** Кто действует, чтобы снять эффект */
export interface EscapeActor {
  /** Действующее существо */
  entity: DnDSceneEntity;
  /** Сам носитель или существо рядом с ним */
  role: EffectEscapeRole;
}

/**
 * Показывает, почему «вырваться» сейчас нельзя: причину не глотают — иначе
 * кнопка молча не работает.
 *
 * @param reason - причина словами
 */
function warnEscapeUnavailable(reason: string): void {
  useSystemToastStore().add({
    title: EFFECT_ESCAPE_LABELS.hint,
    description: `${EFFECT_ESCAPE_LABELS.unavailablePrefix}${reason}`,
    color: 'warning',
  });
}

/**
 * Останавливает «вырваться» в чужой ход и говорит об этом: в идущем бою
 * существо вырывается только в свой ход. Вне боя и у существа, которого в
 * бою нет, хода нет — там действуют, когда хотят.
 *
 * @param effect - эффект с блоком «вырваться»
 * @param actor - кто действует
 * @returns `true`, если действие остановлено
 */
function refuseOutsideOwnTurn(
  effect: ActiveEffect,
  actor: EscapeActor,
): boolean {
  const { escape } = effect;

  if (
    !escape
    || !escapeNeedsOwnTurn(escape)
    || isEntityOwnTurn(actor.entity.id)
  ) {
    return false;
  }

  warnEscapeUnavailable(
    `${actor.entity.name}${EFFECT_ESCAPE_PROMPT_LABELS.notOwnTurnSuffix}`,
  );

  return true;
}

/**
 * Существа текущей сцены в пределах футов от существа — по краям фишек в 3D,
 * как считает дистанцию атака: с высотой полёта и без досягаемости сквозь
 * перекрытие и стену.
 *
 * @param entityId - от кого мерить
 * @param feet - предел в футах
 * @returns существа рядом без повторов; нет сцены или фишки — пусто
 */
export function listEntitiesNear(
  entityId: string,
  feet: number,
): DnDSceneEntity[] {
  const scene = useWorldStore().currentScene;

  if (!scene) {
    return [];
  }

  const tokens: Token[] = scene.tokens ?? [];
  const measure = createSceneLevelMeasure(scene);
  const origins = tokens.filter((token) => token.actorId === entityId);

  // Мера сцены — в её единицах, предел записан в футах; расстояние — тем же
  // допуском в полфута, что у досягаемости удара
  const limit = toSceneFeetLimit(feet, scene.gridSettings);

  const nearIds = new Set(
    tokens
      .filter(
        (token) =>
          token.actorId !== entityId
          && origins.some((origin) =>
            isWithinSceneLimit(
              snapSceneDistanceToRulesFoot(
                toReachDistance(measure(origin, token)),
                scene.gridSettings,
              ),
              limit,
            ),
          ),
      )
      .map((token) => token.actorId),
  );

  const { findCurrentDndEntity } = useWorldEntities();

  return [...nearIds].flatMap((nearId) => {
    const entity = findCurrentDndEntity(nearId);

    return entity ? [entity] : [];
  });
}

/**
 * Кто может действовать, чтобы снять эффект, из тех, кем управляет текущий
 * пользователь: сам носитель и существа рядом с ним — по настройке эффекта.
 * Наложивший эффект в помощники не идёт (`canHelpEscapeEffect`).
 *
 * @param carrier - носитель эффекта
 * @param effect - эффект с блоком «вырваться»
 * @returns кандидаты: носитель — первым
 */
export function listEscapeActors(
  carrier: DnDSceneEntity,
  effect: ActiveEffect,
): EscapeActor[] {
  const { escape } = effect;

  if (!escape) {
    return [];
  }

  const self: EscapeActor[] =
    canEscapeEffect(effect, 'self') && controlsEntityAsUser(carrier)
      ? [{ entity: carrier, role: 'self' }]
      : [];

  const helpers: EscapeActor[] = canEscapeEffect(effect, 'adjacent')
    ? listEntitiesNear(carrier.id, DEFAULT_REACH_FEET)
        .filter(
          (entity) =>
            canHelpEscapeEffect(effect, entity.id)
            && controlsEntityAsUser(entity),
        )
        .map((entity) => ({ entity, role: 'adjacent' }))
    : [];

  return [...self, ...helpers];
}

/**
 * Название действия с именем эффекта — заголовок плашки и кнопка над
 * хотбаром: «Вырваться — Схваченный». Имя эффекта обязательно: захватов от
 * разных существ может быть два.
 *
 * @param effect - эффект с блоком «вырваться»
 * @returns название действия
 */
export function formatEscapeTitle(effect: ActiveEffect): string {
  return `${effect.escape?.label ?? DEFAULT_ESCAPE_LABEL}${EFFECT_ESCAPE_LABELS.titleSeparator}${effect.name}`;
}

/**
 * Сл проверки словами для плашки: одна на все навыки — «Сложность, чтобы
 * вырваться: 12», разная — «Сложность: Ловкость рук Сл 20 или Атлетика Сл 25».
 *
 * @param checks - навыки с известной Сл
 * @returns строка плашки либо `null`, если известной Сл нет
 */
export function describeEscapeDifficulty(
  checks: readonly EscapeCheckOption[],
): string | null {
  const [first] = checks;

  if (!first) {
    return null;
  }

  return checks.every((check) => check.dc === first.dc)
    ? `${EFFECT_ESCAPE_PROMPT_LABELS.difficultyPrefix}${first.dc}`
    : `${EFFECT_ESCAPE_PROMPT_LABELS.difficultyMixedPrefix}${describeEscapeChecks(checks)}`;
}

/**
 * Сл, названные при броске, по эффектам: вторая попытка вырваться из того же
 * захвата не спрашивает число заново. Память окна, не данные мира — после
 * перезагрузки страницы Сл назовут ещё раз.
 */
const askedEscapeDcs = new Map<string, number>();

/**
 * Записывает исход «вырваться» носителю боевым каналом: успех снимает эффект
 * (и кладёт состояние «после освобождения»), провал наносит урон «при
 * провале». Носитель перечитывается — пока бросали, лист мог измениться.
 *
 * @param carrierId - носитель
 * @param effect - эффект, из которого вырывались
 * @param succeeded - удалась ли проверка
 */
function settleEscape(
  carrierId: string,
  effect: ActiveEffect,
  succeeded: boolean,
): void {
  if (succeeded) {
    changeEntityCombatState(carrierId, (carrier) => {
      const removed = new Set(
        listEffectEscapeRemovals(effect, carrier.activeEffects ?? []),
      );

      const aftermath = buildEscapeAftermath(effect);

      const kept = (carrier.activeEffects ?? []).filter(
        (entry) => !removed.has(entry.id),
      );

      return {
        ...carrier,
        activeEffects: aftermath
          ? mergeAppliedEffects(kept, [aftermath])
          : kept,
      };
    });

    return;
  }

  if ((effect.escape?.onFailDamage ?? []).length > 0) {
    runRollAction(dealEscapeFailDamage(carrierId, effect));
  }
}

/**
 * Наносит носителю урон «при провале»: сперва все кости на сервере, затем
 * запись одним шагом.
 *
 * @param carrierId - носитель
 * @param effect - эффект, из которого не вырвались
 */
export async function dealEscapeFailDamage(
  carrierId: string,
  effect: ActiveEffect,
): Promise<void> {
  // Носителя уже нет — и бросать незачем
  if (!useWorldEntities().findCurrentDndEntity(carrierId)) {
    return;
  }

  // Провал уже показан: отказ сервера не должен избавить от урона
  const rolls = await Promise.all(
    (effect.escape?.onFailDamage ?? []).map(async (part) => ({
      ...(await rollPaid(() =>
        rollEngineFormula(
          stripDamageTypeTokens(part.formula),
          formatEffectEscapeLabel(effect),
        ),
      )),
      type: part.type,
    })),
  );

  let dealt = 0;

  // Урон «при провале» пишется ударами в копию: боевой снимок увезёт их на
  // сервер, и там сработают события урона. В чат идёт снятое на деле — после
  // защит цели и вместе с временными хитами
  const hurt = changeEntityCombatState(carrierId, (carrier) => {
    const result = applyDamagePartsToCopy(carrier, rolls);

    dealt = result.dealt;

    return result.entity;
  });

  if (!hurt) {
    return;
  }

  useChatStore().sendMessage(
    `${effect.name}${EFFECT_ESCAPE_PROMPT_LABELS.failDamageMiddle}${resolvePublicEntityName(hurt)}${EFFECT_ESCAPE_PROMPT_LABELS.failDamageSuffix}${dealt}`,
    'text',
    undefined,
    undefined,
    { ...DAMAGE_CHAT_OPTIONS, ...pickServerRollIds(rolls) },
  );
}

/**
 * Бросает проверку «вырваться» выбранным навыком за действующего и записывает
 * исход носителю.
 *
 * @param carrier - носитель эффекта
 * @param effect - эффект с блоком «вырваться»
 * @param actor - кто действует
 * @param check - навык и его сложность
 */
function rollEscapeCheck(
  carrier: DnDSceneEntity,
  effect: ActiveEffect,
  actor: EscapeActor,
  check: Pick<EscapeCheckOption, 'dc' | 'skill'>,
): void {
  const { entity } = actor;
  const { skill, dc } = check;

  // Флаг того, кто держит («из вашего захвата высвобождаются с помехой»),
  // читается с наложившего эффект — если он ещё в мире
  const holder = useWorldEntities().findCurrentDndEntity(effect.sourceActorId);

  openSkillCheckModal(entity, skill, {
    modalKey: `${EFFECT_ESCAPE_MODAL_KEY_PREFIX}${effect.id}`,
    title: formatEffectEscapeLabel(effect),
    rollButtonText: EFFECT_ESCAPE_LABELS.rollButton,
    targetDc: dc,
    resolveMode: (checkMode, flags) =>
      resolveEscapeRollMode({
        checkMode,
        effect,
        flags,
        ...(holder
          ? { holderFlags: resolveEntityStats(holder).activeFlags }
          : {}),
      }),
    onRoll: (result: CheckRollResult) => {
      settleEscape(carrier.id, effect, result.total >= dc);
    },
  });
}

/**
 * Запускает действие «вырваться» за выбранное существо: запрет цены, трата
 * хода, выбор навыка и бросок. Действие без проверки снимает эффект сразу.
 *
 * @param carrier - носитель эффекта
 * @param effect - эффект с блоком «вырваться»
 * @param actor - кто действует
 * @returns `true`, если действие пошло
 */
export function runEscapeAs(
  carrier: DnDSceneEntity,
  effect: ActiveEffect,
  actor: EscapeActor,
): boolean {
  // Лист носителя или действующего в режиме правки — действие ждёт
  // «Сохранить» или отмены
  if (
    refuseWhileSheetEditing(carrier.id)
    || refuseWhileSheetEditing(actor.entity.id)
  ) {
    return false;
  }

  // Игра на паузе — действие не начинается
  if (refuseWhilePaused()) {
    return false;
  }

  const { escape } = effect;

  if (!escape || !escapeAllowsRole(escape, actor.role)) {
    return false;
  }

  // Причину отказа показывают, а не глотают: иначе кнопка молча не работает
  const unavailable = describeEscapeUnavailable(
    effect,
    actor.entity,
    isEntityInCombat(actor.entity.id),
  );

  if (unavailable !== null) {
    warnEscapeUnavailable(unavailable);

    return false;
  }

  if (refuseOutsideOwnTurn(effect, actor)) {
    return false;
  }

  if (!escape.check) {
    // «Замедление»: вырваться действием — значит бонусного в этот ход уже нет
    recordEntityActionSpend(actor.entity.id, escape.cost);
    settleEscape(carrier.id, effect, true);

    return true;
  }

  const asksDc = escapeAsksDc(escape, actor.role);

  // Навык без Сл остаётся в списке, только если Сл назовёт бросающий
  const choices = listEscapeSkillChoices(escape, actor.role).filter(
    (choice) => asksDc || choice.dc !== null,
  );

  const [only] = choices;

  if (!only) {
    return false;
  }

  /**
   * Тратит цену действия и бросает проверку выбранным навыком.
   *
   * @param choice - выбранный навык
   * @param askedDc - Сл, названная в плашке
   */
  const rollWith = (choice: EscapeSkillChoice, askedDc?: number): void => {
    const dc = choice.dc ?? askedDc;

    // Плашка могла провисеть через конец хода — ход сверяется и на ответе
    if (dc === undefined || refuseOutsideOwnTurn(effect, actor)) {
      return;
    }

    if (choice.dc === null) {
      askedEscapeDcs.set(effect.id, dc);
    }

    recordEntityActionSpend(actor.entity.id, escape.cost);
    rollEscapeCheck(carrier, effect, actor, { skill: choice.skill, dc });
  };

  // Один навык с известной Сл спрашивать не о чем: Сл покажет окно броска
  if (choices.length === 1 && only.dc !== null) {
    rollWith(only);

    return true;
  }

  const stats = resolveEntityStats(actor.entity);

  useModalManager().openModal(EFFECT_ESCAPE_PROMPT_MODAL, {
    // Повторное нажатие кнопки вторую плашку того же действия не плодит
    _modalKey: `${effect.id}:${actor.entity.id}`,
    title: formatEscapeTitle(effect),
    actorName: actor.entity.name,
    difficulty: describeEscapeDifficulty(listEscapeChecks(escape, actor.role)),
    asksDc,
    initialDc: askedEscapeDcs.get(effect.id),
    options: choices.map((choice, index) => ({
      id: String(index),
      label: `${choice.name}${EFFECT_ESCAPE_PROMPT_LABELS.modifierPrefix}${formatSignedNumber(stats.skills[choice.skill])}${EFFECT_ESCAPE_PROMPT_LABELS.modifierSuffix}`,
      needsDc: choice.dc === null,
    })),
    onAnswer: (optionId: string, askedDc?: number) => {
      const chosen = choices[Number(optionId)];

      if (chosen) {
        rollWith(chosen, askedDc);
      }
    },
  });

  return true;
}

/**
 * Кнопка «вырваться» у эффекта носителя: если действовать могут несколько
 * существ, которыми управляет пользователь, — сначала вопрос «кто действует».
 *
 * @param carrierId - носитель эффекта
 * @param effectId - эффект с блоком «вырваться»
 * @returns `true`, если действие пошло или задан вопрос
 */
export function runEffectEscape(carrierId: string, effectId: string): boolean {
  // Лист носителя в режиме правки — до вопроса «кто действует»
  if (refuseWhileSheetEditing(carrierId)) {
    return false;
  }

  // Игра на паузе — действие не начинается
  if (refuseWhilePaused()) {
    return false;
  }

  const carrier = useWorldEntities().findCurrentDndEntity(carrierId);
  const effect = carrier?.activeEffects?.find((entry) => entry.id === effectId);

  if (!carrier || !effect?.escape) {
    return false;
  }

  const actors = listEscapeActors(carrier, effect);

  if (actors.length === 0) {
    const reason =
      describeEscapeUnavailable(effect)
      ?? (escapeAllowsRole(effect.escape, 'self')
        ? EFFECT_ESCAPE_PROMPT_LABELS.noActor
        : EFFECT_ESCAPE_PROMPT_LABELS.noHelper(
            formatRulesFeetOnScene(DEFAULT_REACH_FEET),
          ));

    warnEscapeUnavailable(reason);

    return false;
  }

  chooseOne(
    EFFECT_ESCAPE_PROMPT_LABELS.actorQuestion,
    effect.name,
    actors.map((actor) => ({
      label:
        actor.role === 'self'
          ? `${actor.entity.name}${EFFECT_ESCAPE_PROMPT_LABELS.selfSuffix}`
          : `${actor.entity.name}${EFFECT_ESCAPE_PROMPT_LABELS.helperSuffix}`,
      value: actor,
    })),
    (actor) => {
      runEscapeAs(carrier, effect, actor);
    },
  );

  return true;
}

/** Эффект соседа, из которого существо может помочь вырваться */
export interface EscapeHelpOffer {
  /** Носитель эффекта */
  carrier: DnDSceneEntity;
  /** Эффект с блоком «вырваться» */
  effect: ActiveEffect;
  /** Подпись кнопки: «Гримли — Вырваться: Атлетика Сл 10» */
  label: string;
}

/**
 * Чем существо может помочь тем, кто рядом: эффекты соседей, из которых
 * вправе вырывать «существо рядом». Так помощник действует со своего листа, не
 * открывая чужой. Эффекты, которые существо наложило само, не предлагаются.
 *
 * @param helperId - помощник
 * @returns предложения помощи; нет сцены или соседей — пусто
 */
export function listEscapeHelpOffers(helperId: string): EscapeHelpOffer[] {
  return listEntitiesNear(helperId, DEFAULT_REACH_FEET).flatMap((carrier) =>
    (carrier.activeEffects ?? [])
      .filter((effect) => canHelpEscapeEffect(effect, helperId))
      .map((effect) => ({
        carrier,
        effect,
        label: `${carrier.name}${EFFECT_ESCAPE_LABELS.titleSeparator}${formatEffectEscapeLabel(effect)}`,
      })),
  );
}
