/**
 * Броски, которые эффект делает один раз — при наложении: срок формулой
 * («Замешательство», 1к4 раунда) и «Сохранённый бросок». Кости бросает сервер
 * раньше наложения, а движок получает готовые числа.
 *
 * @module client/composables/applyTimeRolls
 */

import type { ActiveEffect, Spell } from '@vtt/shared/system/dnd.js';

import type { ServerFormulaRoll } from './serverDice';
import type { FormulaRoller } from './serverRolls';

import { useChatStore } from '@/stores/chatStore';
import {
  formatDiceFormula,
  getCasterSpellEffects,
  listApplyTimeFormulas,
  stampApplyTimeFormulas,
} from '@vtt/shared/system/dnd.js';

import { rollPaid } from './rollRepeatOffer';
import {
  buildTextVisibilityOptions,
  readRollVisibility,
  withRollVisibility,
} from './rollVisibility';
import { rollEngineFormula, runWithServerDice } from './serverDice';
import { pickServerRollIds, ROLL_TOTAL_SEPARATOR } from './serverRolls';

/** Разделители строки чата: «Замешательство: 1к4 = 3» */
const APPLY_TIME_ROLL_LABELS = {
  nameSeparator: ': ',
  rollSeparator: ', ',
  effectSeparator: '\n',
} as const;

/** Приставка ключа: кости этого действия без окна уже летят */
const APPLY_TIME_ROLL_KEY = 'apply-time';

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
 * Бросает формулы, которые один эффект считает при наложении.
 *
 * @param effect - накладываемый эффект
 * @param roll - бросок формулы; нет — оплаченный бросок: к этому времени за
 *   действие уже заплачено, и отказанный бросок повторяется
 * @returns броски в порядке формул
 */
function rollEffectFormulas(
  effect: ActiveEffect,
  roll?: FormulaRoller,
): Promise<ApplyTimeRoll[]> {
  return Promise.all(
    listApplyTimeFormulas(effect).map(
      async (formula): Promise<ApplyTimeRoll> => ({
        effectName: effect.name,
        formula,
        ...(roll
          ? await rollEngineFormula(formula, effect.name, roll)
          : await rollPaid(() => rollEngineFormula(formula, effect.name))),
      }),
    ),
  );
}

/**
 * Подставляет в эффект выпавшее вместо формул наложения.
 *
 * @param effect - накладываемый эффект
 * @param rolls - его броски в порядке формул
 * @returns эффект с числами
 */
function stampRolledEffect(
  effect: ActiveEffect,
  rolls: readonly ApplyTimeRoll[],
): ActiveEffect {
  const totals = rolls.map((roll) => roll.total);

  return stampApplyTimeFormulas(effect, (formula) => {
    const total = totals.shift();

    if (total === undefined) {
      throw new Error(`Нет готового броска для формулы «${formula}»`);
    }

    return total;
  });
}

/**
 * Бросает на сервере формулы, которые эффекты считают при наложении. К этому
 * времени за действие уже заплачено — отказанный бросок повторяется.
 *
 * @param effects - накладываемые эффекты
 * @returns эффекты с числами вместо костей и броски; костей нет — эффекты как
 *   были
 */
export async function rollApplyTimeFormulas(
  effects: readonly ActiveEffect[],
): Promise<StampedEffects> {
  const rolled = await Promise.all(
    effects.map((effect) => rollEffectFormulas(effect)),
  );

  return {
    effects: effects.map((effect, index) =>
      stampRolledEffect(effect, rolled[index]),
    ),
    rolls: rolled.flat(),
  };
}

/** Брошенное заранее для эффектов на заклинателе: id эффекта → его броски */
export type CasterApplyRolls = ReadonlyMap<string, readonly ApplyTimeRoll[]>;

/** Эффекты на заклинателе костей не бросают */
const NO_CASTER_ROLLS: CasterApplyRolls = new Map();

/**
 * Бросает кости наложения эффектов на заклинателе — до оплаты каста.
 *
 * @param spell - заклинание
 * @param roll - бросок формулы; нет — с повтором после отказа
 * @returns броски по эффектам; костей нет — пусто
 */
export async function rollCasterApplyFormulas(
  spell: Pick<Spell, 'activeEffects'>,
  roll?: FormulaRoller,
): Promise<CasterApplyRolls> {
  const effects = getCasterSpellEffects(spell).filter(rollsOnApply);

  const rolled = await Promise.all(
    effects.map((effect) => rollEffectFormulas(effect, roll)),
  );

  return new Map(
    effects.map((effect, index): [string, ApplyTimeRoll[]] => [
      effect.id,
      rolled[index],
    ]),
  );
}

/** Как бросать кости действия без окна — до его оплаты */
export interface UnpaidDiceRun {
  /** Чем действие отличается от других: повторный щелчок второго не даёт */
  key: string;
  /** Действия не будет: человек отказался от броска или такой уже идёт */
  onAbandon?: () => void;
}

/**
 * Действие без окна броска: сначала кости, потом продолжение — оно и платит.
 * Отказ человека повторять бросок ничего не тратит.
 *
 * @param run - ключ действия и что убрать, если его не будет
 * @param roll - бросок с повтором после отказа сервера
 * @param proceed - продолжение с выпавшим; видимость броска — как при нажатии
 */
export function runWithUnpaidDice<Dice>(
  run: UnpaidDiceRun,
  roll: () => Promise<Dice>,
  proceed: (dice: Dice) => void,
): void {
  runWithServerDice(
    `${APPLY_TIME_ROLL_KEY}|${run.key}`,
    roll,
    proceed,
    run.onAbandon,
  );
}

/**
 * Бросает кости наложения на самом применившем и продолжает действие, которое
 * платит ({@link runWithUnpaidDice}). Костей нет — продолжает сразу и синхронно.
 *
 * @param spell - заклинание или псевдо-заклинание применения
 * @param run - ключ действия и что убрать, если его не будет
 * @param proceed - продолжение с выпавшим
 */
export function runWithApplyTimeRolls(
  spell: Pick<Spell, 'activeEffects'>,
  run: UnpaidDiceRun,
  proceed: (rolls: CasterApplyRolls) => void,
): void {
  if (!getCasterSpellEffects(spell).some(rollsOnApply)) {
    proceed(NO_CASTER_ROLLS);

    return;
  }

  runWithUnpaidDice(run, () => rollCasterApplyFormulas(spell), proceed);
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
 * Доводит каст, чьи эффекты на заклинателе бросают кости при наложении. Кости
 * брошены до оплаты каста — каст доводится сразу, с готовыми числами; не
 * брошены (их формулы считаются от уже уплаченной цены) — бросает их здесь.
 * Видимость броска возвращается на время доведения: строку о наложенном пишет
 * уже оно.
 *
 * @param spell - заклинание
 * @param complete - доведение каста
 * @param casterRolls - брошенное до оплаты
 * @returns выполняется вместе с доведением
 */
export async function completeWithApplyTimeRolls(
  spell: Spell,
  complete: (rolledSpell: Spell) => Promise<void>,
  casterRolls?: CasterApplyRolls,
): Promise<void> {
  if (!getCasterSpellEffects(spell).some(rollsOnApply)) {
    return complete(spell);
  }

  const chatStore = useChatStore();
  const visibility = readRollVisibility(chatStore);
  const rolls = casterRolls ?? (await rollCasterApplyFormulas(spell));

  return withRollVisibility(chatStore, visibility, () => {
    announceApplyTimeRolls([...rolls.values()].flat());

    return complete({
      ...spell,
      activeEffects: (spell.activeEffects ?? []).map((effect) => {
        const effectRolls = rolls.get(effect.id);

        return effectRolls ? stampRolledEffect(effect, effectRolls) : effect;
      }),
    });
  });
}
