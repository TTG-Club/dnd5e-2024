import type { ChatSendOptions } from '@vtt/shared';
import type {
  ActiveEffect,
  EffectVariantChoices,
} from '@vtt/shared/system/dnd.js';

import { useModalManager } from '@/shared_ui/composables/useModalManager';
import { useChatStore } from '@/stores/chatStore';
import { generateId } from '@vtt/shared';
import {
  listEffectVariantGroups,
  listMoveChoices,
  MOVE_CHOICE_PROMPT_LABELS,
  pickEffectVariants,
  rollRandomEffectVariants,
  stampMoveChoice,
} from '@vtt/shared/system/dnd.js';

import {
  EFFECT_QUESTION_PROMPT_MODAL,
  EFFECT_VARIANT_MODAL_KEY_PREFIX,
  EFFECT_VARIANT_PROMPT_LABELS,
  EFFECT_VARIANT_PROMPT_MODAL,
} from '../ui/effect/constants';
import {
  buildTextVisibilityOptions,
  readRollVisibility,
} from './rollVisibility';
import { formatRulesFeetOnScene } from './sceneDistanceLabel';
import { rollDiceGroupsOnServer, runWithServerDice } from './serverDice';
import { pickServerRollIds } from './serverRolls';

/** Что бросают: заклинание, действие существа, оружие, предмет */
export interface EffectVariantSource {
  name: string;
  activeEffects?: ActiveEffect[];
}

/**
 * Строка чата о выпавших вариантах: «Лучи глаз: Усыпляющий луч».
 *
 * @param sourceName - что бросают
 * @param choices - варианты
 * @returns строка либо `null`, если выпадать было нечему
 */
function formatVariantChoices(
  sourceName: string,
  choices: EffectVariantChoices,
): string | null {
  const labels = Object.values(choices);

  return labels.length > 0
    ? `${sourceName}${EFFECT_VARIANT_PROMPT_LABELS.chatSeparator}${labels.join(EFFECT_VARIANT_PROMPT_LABELS.chatJoiner)}`
    : null;
}

/**
 * Спрашивает применившего о перемещении цели — расстоянии «до N» и
 * направлении «к себе или от себя» — и продолжает с эффектами, где действие
 * «Переместить» уже обычное. Вопросы идут по одному; закрытая плашка отменяет
 * действие. Без таких действий продолжение идёт сразу и синхронно.
 *
 * @param source - заклинание, действие, оружие или предмет
 * @param proceed - продолжение с записанным выбором
 */
function runWithMoveChoices<Source extends EffectVariantSource>(
  source: Source,
  proceed: (chosen: Source) => void,
): void {
  // Варианты описывают перемещение по карте — расстояния в единицах сцены
  const [request] = listMoveChoices(
    source.activeEffects ?? [],
    formatRulesFeetOnScene,
  );

  if (!request) {
    proceed(source);

    return;
  }

  useModalManager().openModal(EFFECT_QUESTION_PROMPT_MODAL, {
    allowMultiple: true,
    question: MOVE_CHOICE_PROMPT_LABELS.question,
    options: request.options.map((option) => ({
      id: option.id,
      label: option.label,
    })),
    sourceName: request.effectName,
    onAnswer: (optionId: string) => {
      const option = request.options.find((entry) => entry.id === optionId);

      if (!option) {
        return;
      }

      // Следующий вопрос — у следующего действия с выбором
      runWithMoveChoices(
        {
          ...source,
          activeEffects: stampMoveChoice(
            source.activeEffects ?? [],
            request,
            option,
          ),
        },
        proceed,
      );
    },
    onCancel: () => {},
  });
}

/**
 * Выполняет действие с выбранными вариантами эффектов: из каждой группы
 * альтернатив остаётся один эффект. В обычных группах выбирает бросающий
 * плашкой, случайные следом решает кость сервера. Без групп действие идёт сразу
 * и синхронно; закрытая без выбора плашка отменяет действие — и кость не
 * бросается.
 *
 * В чат уходит только выпавшее случайно: без строки не понять, что выпало.
 * Выбор человека чат не повторяет — у варианта своё имя эффекта, и итог
 * действия его уже называет; вторая строка была бы дублем.
 *
 * Тип урона на выбор (`@dmg.choice(…)`) решается позже, по выбранным
 * эффектам: в окне броска (`requestDamageTypeChoice`), а где окна нет —
 * плашкой (`runWithDamageTypeChoices`).
 *
 * @param source - заклинание, действие, оружие или предмет
 * @param proceedWithVariants - продолжение с выбранными эффектами
 * @param actorId - кто действует; нет — действующий неизвестен (новый лист)
 */
export function runWithEffectVariants<Source extends EffectVariantSource>(
  source: Source,
  proceedWithVariants: (chosen: Source) => void,
  actorId: string | undefined,
): void {
  const effects = source.activeEffects ?? [];
  const groups = listEffectVariantGroups(effects);

  /**
   * Продолжение с выбранными вариантами: дальше — выбор перемещения цели.
   *
   * @param chosen - источник с эффектами выбранных вариантов
   */
  const proceed = (chosen: Source): void => {
    runWithMoveChoices(chosen, proceedWithVariants);
  };

  if (groups.length === 0) {
    proceed(source);

    return;
  }

  const chooseGroups = groups.filter((group) => group.pick !== 'random');

  // Скрытое действие и строку о выпавшем игрокам не показывает; пока сервер
  // бросает, переключатели могли бы смениться
  const visibility = readRollVisibility(useChatStore());

  const randomGroups = groups.filter(
    (group) => group.pick === 'random' && group.labels.length > 0,
  );

  /**
   * Продолжает со всеми вариантами: выбранными человеком и выпавшими.
   *
   * @param choices - выбор человека
   * @param random - источник случайности для случайных групп
   * @param rollMarks - отметки брошенных костей
   */
  const applyVariants = (
    choices: EffectVariantChoices,
    random: () => number,
    rollMarks: Pick<ChatSendOptions, 'serverRollIds'>,
  ): void => {
    const rolled = rollRandomEffectVariants(randomGroups, random);
    const rolledMessage = formatVariantChoices(source.name, rolled);

    if (rolledMessage) {
      useChatStore().sendMessage(rolledMessage, 'text', undefined, undefined, {
        ...buildTextVisibilityOptions(visibility),
        ...rollMarks,
      });
    }

    proceed({
      ...source,
      activeEffects: pickEffectVariants(effects, { ...rolled, ...choices }),
    });
  };

  const finish = (choices: EffectVariantChoices): void => {
    // Из одного варианта выпадать нечему — кость не нужна
    if (randomGroups.every((group) => group.labels.length === 1)) {
      applyVariants(choices, () => 0, {});

      return;
    }

    runWithServerDice(
      `${EFFECT_VARIANT_MODAL_KEY_PREFIX}|${actorId ?? ''}|${source.name}`,
      () =>
        rollDiceGroupsOnServer(
          randomGroups.map((group) => ({
            count: 1,
            sides: group.labels.length,
          })),
          source.name,
        ),
      (dice) => {
        applyVariants(choices, dice.createRandom(), pickServerRollIds([dice]));
      },
    );
  };

  if (chooseGroups.length === 0) {
    finish({});

    return;
  }

  useModalManager().openModal(EFFECT_VARIANT_PROMPT_MODAL, {
    _modalKey: generateId(EFFECT_VARIANT_MODAL_KEY_PREFIX),
    sourceName: source.name,
    groups: chooseGroups,
    onConfirm: finish,
  });
}
