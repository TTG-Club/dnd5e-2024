/**
 * Броски, которые эффект делает один раз — при наложении: срок формулой
 * («Замешательство», 1к4 раунда) и «Сохранённый бросок». Кости бросает сервер
 * раньше наложения, а движок получает готовые числа.
 *
 * @module client/composables/applyTimeRolls
 */

import type { ActiveEffect, Spell } from '@vtt/shared/system/dnd.js';

import type { ServerFormulaRoll } from './serverDice';

import { useChatStore } from '@/stores/chatStore';
import {
  formatDiceFormula,
  getCasterSpellEffects,
  listApplyTimeFormulas,
  stampApplyTimeFormulas,
} from '@vtt/shared/system/dnd.js';

import {
  buildTextVisibilityOptions,
  readRollVisibility,
  withRollVisibility,
} from './rollVisibility';
import { rollEngineFormula } from './serverDice';
import {
  pickServerRollIds,
  retryRefusedRoll,
  ROLL_TOTAL_SEPARATOR,
} from './serverRolls';

/** Разделители строки чата: «Замешательство: 1к4 = 3» */
const APPLY_TIME_ROLL_LABELS = {
  nameSeparator: ': ',
  rollSeparator: ', ',
  effectSeparator: '\n',
} as const;

/** Брошенная формула эффекта */
interface ApplyTimeRoll extends ServerFormulaRoll {
  effectName: string;
  formula: string;
}

/** Эффекты с посчитанными числами и сами броски — для карточки */
export interface StampedEffects {
  effects: ActiveEffect[];
  rolls: ApplyTimeRoll[];
}

/**
 * Бросает ли эффект кости при наложении.
 *
 * @param effect - накладываемый эффект
 * @returns `true`, если наложению нужен сервер
 */
export function rollsOnApply(effect: ActiveEffect): boolean {
  return listApplyTimeFormulas(effect).length > 0;
}

/**
 * Бросает на сервере формулы, которые эффекты считают при наложении. К этому
 * времени за действие уже заплачено — отказанный бросок повторяется сам.
 *
 * @param effects - накладываемые эффекты
 * @returns эффекты с числами вместо костей и броски; костей нет — эффекты как
 *   были
 */
export async function rollApplyTimeFormulas(
  effects: readonly ActiveEffect[],
): Promise<StampedEffects> {
  const rolled = await Promise.all(
    effects.map((effect) =>
      Promise.all(
        listApplyTimeFormulas(effect).map(
          async (formula): Promise<ApplyTimeRoll> => ({
            effectName: effect.name,
            formula,
            ...(await retryRefusedRoll(() =>
              rollEngineFormula(formula, effect.name),
            )),
          }),
        ),
      ),
    ),
  );

  return {
    effects: effects.map((effect, index) => {
      const totals = rolled[index].map((roll) => roll.total);

      return stampApplyTimeFormulas(effect, (formula) => {
        const total = totals.shift();

        if (total === undefined) {
          throw new Error(`Нет готового броска для формулы «${formula}»`);
        }

        return total;
      });
    }),
    rolls: rolled.flat(),
  };
}

/**
 * Роллер наложения, которому бросать уже нечего: кости брошены сервером
 * ({@link rollApplyTimeFormulas}). Доставшаяся ему формула — ошибка пути
 * наложения, а не повод бросить в браузере.
 *
 * @param formula - формула, которую забыли бросить
 */
export function refuseBrowserRoll(formula: string): never {
  throw new Error(`Формулу наложения «${formula}» должен бросить сервер`);
}

/**
 * Пишет в чат, что выпало при наложении. Нужна там, где у наложения нет своей
 * карточки с отметками: иначе мастер увидел бы бросок как не показанный.
 * Видимость — та, что у броска сейчас.
 *
 * @param rolls - броски наложения; пусто — писать нечего
 */
export function announceApplyTimeRolls(rolls: readonly ApplyTimeRoll[]): void {
  if (rolls.length === 0) {
    return;
  }

  const chatStore = useChatStore();
  const labels = APPLY_TIME_ROLL_LABELS;
  const byEffect = new Map<string, string[]>();

  for (const { effectName, formula, total } of rolls) {
    byEffect.set(effectName, [
      ...(byEffect.get(effectName) ?? []),
      `${formatDiceFormula(formula)}${ROLL_TOTAL_SEPARATOR}${total}`,
    ]);
  }

  chatStore.sendMessage(
    [...byEffect]
      .map(
        ([effectName, lines]) =>
          `${effectName}${labels.nameSeparator}${lines.join(labels.rollSeparator)}`,
      )
      .join(labels.effectSeparator),
    'text',
    undefined,
    undefined,
    {
      ...buildTextVisibilityOptions(readRollVisibility(chatStore)),
      ...pickServerRollIds(rolls),
    },
  );
}

/**
 * Доводит каст, чьи эффекты на заклинателе бросают кости при наложении: кости
 * — на сервере, затем каст — с готовыми числами. Костей нет — каст доводится
 * сразу. Видимость броска возвращается на время доведения: строку о
 * наложенном пишет уже оно.
 *
 * @param spell - заклинание
 * @param complete - доведение каста
 * @returns выполняется вместе с доведением
 */
export async function completeWithApplyTimeRolls(
  spell: Spell,
  complete: (rolledSpell: Spell) => Promise<void>,
): Promise<void> {
  const casterEffects = getCasterSpellEffects(spell);

  if (!casterEffects.some(rollsOnApply)) {
    return complete(spell);
  }

  const chatStore = useChatStore();
  const visibility = readRollVisibility(chatStore);
  const { effects, rolls } = await rollApplyTimeFormulas(casterEffects);

  const effectsById = new Map(effects.map((effect) => [effect.id, effect]));

  return withRollVisibility(chatStore, visibility, () => {
    announceApplyTimeRolls(rolls);

    return complete({
      ...spell,
      activeEffects: (spell.activeEffects ?? []).map(
        (effect) => effectsById.get(effect.id) ?? effect,
      ),
    });
  });
}
