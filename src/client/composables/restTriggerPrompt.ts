/**
 * Срабатывания «после отдыха» на столе: вопрос владельцу и сводка в чат.
 *
 * Отдых выполняет клиент — кнопкой листа, без сервера. Срабатывание отдыха с
 * галочкой «спрашивать» или ценой ресурсом идёт тем же порядком, что и на
 * остальных путях: разбор цены → отказ при нехватке → вопрос владельцу →
 * списание → действия. Вопрос задаёт плашка стола: отдыхает тот, кто нажал
 * кнопку на своём листе. Что срабатывания сделали и какие из них отменены
 * (отказ, цена не по карману) — уходит строкой в чат.
 *
 * Кости бросает сервер. Шанс срабатывания с вопросом клиент просит бросить до
 * вопроса, а сами срабатывания с костями сервер выполняет по событию «отдых
 * записан» — с ответами владельца.
 */

import type {
  DnDActor,
  DnDCreature,
  EffectPromptAsker,
  LongRestOptions,
  RestTriggerOptions,
  RestType,
  SelfTriggerAnswers,
  SelfTriggerReport,
  SystemClientEvent,
  TriggerChanceRoller,
} from '@vtt/shared/system/dnd.js';

import type { ServerFormulaRoll } from './serverDice';

import { useModalManager } from '@/shared_ui/composables/useModalManager';
import {
  askRestTriggers,
  buildRestEvent,
  listRestEndedCastIds,
  resolvePublicEntityName,
  REST_TRIGGER_SUMMARY_LABEL,
  restTriggersReachOthers,
  restTriggersRollDice,
  triggerChanceHolds,
} from '@vtt/shared/system/dnd.js';

import {
  EFFECT_QUESTION_PROMPT_MODAL,
  TRIGGER_CHANCE_CHAT_LABELS,
} from '../ui/effect/constants';
import { sendSelfTriggerReport } from './effectPayChoice';
import { isHeldByPause, refuseEventWhilePaused } from './pauseLock';
import { rollPaid } from './rollRepeatOffer';
import { resolveClientSceneSight } from './sceneSightFacts';
import { rollPercentOnServer } from './serverDice';
import { pickServerRollIds } from './serverRolls';
import { requestEndCasts, waitForCastsEnded } from './spellCasts';
import { emitSystemClientEvent } from './systemClientEvents';
import { listAmbientEffects } from './useResolvedStats';

/**
 * Вопрос срабатывания плашкой стола. Закрытая плашка — отказ.
 *
 * @param payload - вопрос и закрытый список вариантов
 * @returns ответ человека
 */
const askOnTable: EffectPromptAsker = (payload) =>
  new Promise((resolve) => {
    useModalManager().openModal(EFFECT_QUESTION_PROMPT_MODAL, {
      allowMultiple: true,
      question: payload.question,
      options: payload.options,
      sourceName: payload.sourceName,
      effectSummary: payload.effectSummary,
      onAnswer: (optionId: string) => {
        resolve({ optionId });
      },
      onCancel: () => {
        resolve({ optionId: null });
      },
    });
  });

/**
 * Отдых со срабатываниями «после отдыха»: сперва владельца спрашивают о тех из
 * них, что требуют согласия или цены, затем вызывающий применяет отдых с
 * ответами, и сводка срабатываний уходит в чат.
 *
 * Отдых заканчивает концентрацию отдыхающего (`listRestEndedCastIds`) — тем же
 * путём, что кнопка «Прервать концентрацию»: сервер снимает метку, эффекты
 * каста со всех существ и его зону. Отдых ждёт ответа сервера: лист сохраняет
 * сущность целиком и иначе вернул бы только что снятую метку. Кончается она
 * после вопросов и бросков на шанс: пока отдых не решён, терять нечего.
 *
 * На паузе отдых идёт. Срабатывания без костей выполняет клиент на самом
 * отдыхающем — до других им не дотянуться. Срабатывания с костями выполняет
 * сервер: если они могут задеть других (двигают карту, отвечают на урон
 * отдыхающего ударом по соседям), конца паузы ждёт весь отдых.
 *
 * Сущность перечитывает сам вызывающий: пока человек отвечал, лист мог
 * измениться, а цена списывается с того, что есть на момент применения.
 *
 * @param entity - отдыхающий на момент нажатия (с уже потраченными костями
 *   хитов короткого отдыха)
 * @param restType - тип отдыха
 * @param options - параметры долгого отдыха: от них зависит, что вернётся
 * @param apply - применение отдыха с ответами и сбором сводки; отвечает,
 *   записан ли отдых: лист могли закрыть, пока владелец отвечал
 */
export async function runRestWithTriggers(
  entity: DnDActor | DnDCreature,
  restType: RestType,
  options: LongRestOptions,
  apply: (triggerOptions: RestTriggerOptions) => boolean,
): Promise<void> {
  const rollsDice = restTriggersRollDice(entity, restType, options);

  /**
   * Событие «отдых записан»: на паузе — с обещанием, что срабатывания останутся
   * на отдохнувшем, если это правда так.
   *
   * @param answers - ответы владельца
   * @returns событие правил
   */
  const buildEvent = (answers: SelfTriggerAnswers): SystemClientEvent =>
    buildRestEvent(
      entity.id,
      restType,
      answers,
      isHeldByPause()
        && !restTriggersReachOthers(
          entity,
          restType,
          options,
          listAmbientEffects(entity.id),
        ),
    );

  // Срабатывания с костями выполняет сервер: не примет события — отдых ждёт,
  // иначе они молча пропали бы
  if (rollsDice && refuseEventWhilePaused(buildEvent(new Map()))) {
    return;
  }

  const triggerReport: SelfTriggerReport = { notes: [], results: [] };
  const chanceRolls: ServerFormulaRoll[] = [];

  /**
   * Бросок на шанс: исход пишется в сводку, каким бы он ни был.
   *
   * @param source - срабатывание с источником
   * @returns `true`, если срабатывание состоится
   */
  const rollChance: TriggerChanceRoller = async (source) => {
    const { name } = source.effect;

    // Кости хитов короткого отдыха уже брошены: отказ сервера не должен
    // бросить отдых на полпути
    const chance = await rollPaid(() => rollPercentOnServer(name), {
      worksOnPause: true,
    });

    const holds = triggerChanceHolds(source.trigger, chance.random);

    chanceRolls.push(chance);

    triggerReport.notes.push(
      `${name}${TRIGGER_CHANCE_CHAT_LABELS.prefix}${source.trigger.chancePercent ?? 0}${TRIGGER_CHANCE_CHAT_LABELS.middle}${chance.total}${holds ? TRIGGER_CHANCE_CHAT_LABELS.holds : TRIGGER_CHANCE_CHAT_LABELS.missed}`,
    );

    return holds;
  };

  const triggerAnswers = await askRestTriggers(
    entity,
    restType,
    askOnTable,
    options,
    rollChance,
  );

  const endedCastIds = listRestEndedCastIds(entity.activeEffects, restType);

  requestEndCasts(entity.id, endedCastIds, isHeldByPause());
  await waitForCastsEnded(entity.id, endedCastIds);

  const isApplied = apply({
    triggerAnswers,
    triggerReport,
    sight: resolveClientSceneSight(),
    deferTriggers: rollsDice,
  });

  sendSelfTriggerReport(
    resolvePublicEntityName(entity),
    triggerReport,
    REST_TRIGGER_SUMMARY_LABEL,
    pickServerRollIds(chanceRolls),
  );

  if (isApplied && rollsDice) {
    emitSystemClientEvent(buildEvent(triggerAnswers));
  }
}
