/**
 * Чтение и запись срабатываний эффекта.
 *
 * Старые поля эффекта — урон каждый ход, повторный спасбросок, снятие после
 * атаки, спасбросок и урон срабатывания — читаются как срабатывания
 * `legacy.*`, явные `triggers` добавляются следом. Так весь код, которому нужно
 * «что эффект делает на событии», читает один список, а данные контента не
 * меняются.
 *
 * Запись идёт «сначала старые поля»: строка, которую выражает старое поле,
 * пишется в него — сайт и прежние версии VTTG читают такой контент как раньше.
 * В `triggers` уходит только то, чего старые поля не выражают (лимит, состояние
 * на ходу, ход источника, условие, второе однотипное срабатывание).
 */

import type { ActiveEffect, EffectSaveTiming } from './activeEffectTypes.js';
import type { SaveDcSource } from './effectSaveDc.js';
import type {
  EffectTrigger,
  EffectTriggerAction,
  EffectTriggerActionGate,
  EffectTriggerAreaShiftKind,
  EffectTriggerEvent,
  EffectTriggerSave,
  EffectTriggerVariant,
  LegacyTriggerKind,
} from './effectTriggerTypes.js';
import type { SaveDamageDefense } from './saveDamage.js';

import { generateId } from '@vtt/shared';

import { SNEAK_ATTACK_APPLIED_CONDITION } from './activeEffectTypes.js';
import {
  DEFAULT_TRIGGER_AREA_SHIFT_KIND,
  DEFAULT_TRIGGER_RECIPIENT,
  DEFAULT_TRIGGER_VARIANT_LABEL,
  EFFECT_TRIGGER_AREA_SHIFT_KINDS,
  isEffectTag,
  LEGACY_TRIGGER_ID_PREFIX,
  LEGACY_TRIGGER_IDS,
  listTriggerBranches,
  MOVEMENT_TRIGGER_EVENTS,
  PATH_AREA_SHIFT_KINDS,
  POINT_AREA_SHIFT_KINDS,
  PRESENCE_TRIGGER_EVENTS,
  triggerAsksPermission,
  triggerHasVariants,
  TURN_TRIGGER_EVENTS,
} from './effectTriggerTypes.js';
import { resolveHalfDamageScale } from './saveDamage.js';
import { triggerRollsDice } from './triggerDice.js';

/** Приставка id нового срабатывания */
const TRIGGER_ID_PREFIX = 'trigger';

/** Срабатывания эффекта уже прочитаны — эффект в окне не мутируется */
const collectedTriggers = new WeakMap<ActiveEffect, readonly EffectTrigger[]>();

/**
 * Id нового срабатывания списка.
 *
 * @returns id
 */
export function createEffectTriggerId(): string {
  return generateId(TRIGGER_ID_PREFIX);
}

/** Приставка id нового варианта срабатывания */
const TRIGGER_VARIANT_ID_PREFIX = 'variant';

/** Своё тело срабатывания: то, что у срабатывания с вариантами несут варианты */
export type EffectTriggerBranchFields = Pick<
  EffectTriggerVariant,
  'save' | 'actions' | 'pay'
>;

/**
 * Новый вариант срабатывания: подпись с номером, без действий.
 *
 * @param position - номер варианта в списке, с единицы
 * @param body - спасбросок, действия и цена; нет — пустой вариант
 * @returns вариант
 */
function createTriggerVariant(
  position: number,
  body: EffectTriggerBranchFields = { actions: [] },
): EffectTriggerVariant {
  return {
    id: generateId(TRIGGER_VARIANT_ID_PREFIX),
    label: `${DEFAULT_TRIGGER_VARIANT_LABEL} ${position}`,
    actions: body.actions,
    ...(body.save ? { save: body.save } : {}),
    ...(body.pay ? { pay: body.pay } : {}),
  };
}

/**
 * Срабатывание с ещё одним вариантом в конце списка. Первый вариант
 * забирает собственные спасбросок, действия и цену срабатывания: у
 * срабатывания с вариантами их быть не должно, а настроенное терять нельзя.
 *
 * @param trigger - срабатывание
 * @returns срабатывание с вариантами
 */
export function addTriggerVariant(trigger: EffectTrigger): EffectTrigger {
  const variants = trigger.variants ?? [];

  if (variants.length > 0) {
    return {
      ...trigger,
      variants: [...variants, createTriggerVariant(variants.length + 1)],
    };
  }

  const { save, pay, actions, ...common } = trigger;

  const hasOwnBody =
    actions.length > 0 || save !== undefined || pay !== undefined;

  const own = hasOwnBody
    ? [createTriggerVariant(1, { save, actions, pay })]
    : [];

  return {
    ...common,
    actions: [],
    variants: [...own, createTriggerVariant(own.length + 1)],
  };
}

/**
 * Срабатывание без варианта. Убран последний — его спасбросок, действия и
 * цена возвращаются самому срабатыванию: оно снова обычное.
 *
 * @param trigger - срабатывание с вариантами
 * @param index - номер варианта
 * @returns срабатывание
 */
export function removeTriggerVariant(
  trigger: EffectTrigger,
  index: number,
): EffectTrigger {
  const variants = trigger.variants ?? [];
  const kept = variants.filter((_variant, entryIndex) => entryIndex !== index);

  if (kept.length > 0) {
    return { ...trigger, variants: kept };
  }

  const { variants: _variants, ...common } = trigger;
  const last = variants[index];

  return last
    ? {
        ...common,
        actions: last.actions,
        ...(last.save ? { save: last.save } : {}),
        ...(last.pay ? { pay: last.pay } : {}),
      }
    : common;
}

/**
 * Срабатывание с вариантом, переставленным на соседнее место: порядок
 * вариантов — порядок в вопросе владельцу.
 *
 * @param trigger - срабатывание с вариантами
 * @param index - номер варианта
 * @param offset - куда: -1 — выше, 1 — ниже
 * @returns срабатывание; за край списка — как было
 */
export function moveTriggerVariant(
  trigger: EffectTrigger,
  index: number,
  offset: -1 | 1,
): EffectTrigger {
  const variants = [...(trigger.variants ?? [])];
  const target = index + offset;
  const moved = variants[index];
  const swapped = variants[target];

  if (!moved || !swapped) {
    return trigger;
  }

  variants[index] = swapped;
  variants[target] = moved;

  return { ...trigger, variants };
}

/**
 * Срабатывание с изменённым вариантом.
 *
 * @param trigger - срабатывание с вариантами
 * @param index - номер варианта
 * @param variant - новый вариант
 * @returns срабатывание
 */
export function replaceTriggerVariant(
  trigger: EffectTrigger,
  index: number,
  variant: EffectTriggerVariant,
): EffectTrigger {
  return {
    ...trigger,
    variants: (trigger.variants ?? []).map((entry, entryIndex) =>
      entryIndex === index ? variant : entry,
    ),
  };
}

/**
 * Выведено ли срабатывание из старого поля эффекта.
 *
 * @param trigger - срабатывание
 * @returns `true` для id `legacy.*`
 */
export function isLegacyTrigger(trigger: Pick<EffectTrigger, 'id'>): boolean {
  return trigger.id.startsWith(LEGACY_TRIGGER_ID_PREFIX);
}

/**
 * Гейт действия, если он не задан: при спасброске — провал, без него — всегда.
 * Урон «половина при успехе» по смыслу бьёт при любом исходе.
 *
 * @param trigger - срабатывание
 * @param action - действие
 * @returns гейт
 */
export function resolveTriggerActionGate(
  trigger: Pick<EffectTrigger, 'save'>,
  action: EffectTriggerAction,
): EffectTriggerActionGate {
  if (action.on) {
    return action.on;
  }

  const halvesOnSave = action.type === 'damage' && action.halfOnSave === true;

  return trigger.save && !halvesOnSave ? 'failed' : 'always';
}

/**
 * Доля действия по гейту и исходу спасброска: 0 — не выполняется, 0.5 —
 * половина урона, 1 — полностью.
 *
 * @param gate - гейт действия
 * @param passed - пройден ли спасбросок (без спасброска — нет)
 * @param halfOnSave - урон «половина при успехе»
 * @param defense - защиты бросившего («Увёртливость»)
 * @returns доля
 */
export function resolveGateScale(
  gate: EffectTriggerActionGate,
  passed: boolean,
  halfOnSave: boolean,
  defense?: SaveDamageDefense,
): number {
  switch (gate) {
    case 'failed':
      return passed ? 0 : 1;
    case 'saved':
      return passed ? 1 : 0;
    default:
      return halfOnSave ? resolveHalfDamageScale(passed, defense) : 1;
  }
}

/** Гейты разового срабатывания по выбору «при успехе» */
export interface EffectLandingGates {
  /** Когда бьёт урон эффекта */
  damage: EffectTriggerActionGate;
  /** Урон при успехе — половина */
  halfOnSave: boolean;
  /** Когда ложится сам эффект */
  effect: EffectTriggerActionGate;
}

/**
 * Гейты разового срабатывания эффекта: пять исходов «при успехе» старых полей
 * (`applySave.onSuccess`, `applyOnSuccess`, `applyOnSuccessOnly`).
 *
 * @param effect - эффект
 * @returns гейты урона и наложения
 */
export function resolveEffectLandingGates(
  effect: ActiveEffect,
): EffectLandingGates {
  if (effect.applyOnSuccessOnly) {
    return { damage: 'saved', halfOnSave: false, effect: 'saved' };
  }

  const halfDamage = effect.applySave?.onSuccess === 'half';

  return {
    damage: halfDamage ? 'always' : 'failed',
    halfOnSave: halfDamage,
    effect: effect.applyOnSuccess ? 'always' : 'failed',
  };
}

/**
 * Событие хода по отметке времени хода.
 *
 * @param timing - начало или конец хода
 * @returns событие
 */
export function turnTriggerEventOf(
  timing: EffectSaveTiming,
): EffectTriggerEvent {
  return timing === 'startOfTurn' ? 'turnStart' : 'turnEnd';
}

/**
 * Разовое срабатывание эффекта: спасбросок и урон при наложении на цель или при
 * входе и выходе.
 *
 * Гейты — {@link resolveEffectLandingGates}, общие с
 * `resolveEffectApplication` (`effectAutomation.ts`): без своего спасброска
 * «провал» — это непройденная защита действия или заклинания, а у зоны — любое
 * срабатывание (промаха у зоны нет).
 *
 * @param effect - эффект
 * @param event - событие срабатывания
 * @returns срабатывание: урон (если есть) и длящаяся копия эффекта
 */
export function readEffectLandingTrigger(
  effect: ActiveEffect,
  event: EffectTriggerEvent,
): EffectTrigger {
  const gates = resolveEffectLandingGates(effect);
  const actions: EffectTriggerAction[] = [];

  if (effect.damageParts && effect.damageParts.length > 0) {
    actions.push({
      type: 'damage',
      parts: effect.damageParts,
      on: gates.damage,
      ...(gates.halfOnSave ? { halfOnSave: true as const } : {}),
    });
  }

  actions.push({ type: 'applySelf', on: gates.effect });

  return {
    id: LEGACY_TRIGGER_IDS.landing,
    event,
    ...(effect.applySave
      ? {
          save: {
            ability: effect.applySave.ability,
            dc: effect.applySave.dc,
            ...pickSaveDcFormula(effect.applySave),
          },
        }
      : {}),
    actions,
  };
}

/**
 * Формула Сл старого поля для срабатывания — только если она есть: пустое
 * поле в данных не пишется.
 *
 * @param save - Сл старого поля
 * @returns поле формулы либо ничего
 */
function pickSaveDcFormula(
  save: SaveDcSource,
): Pick<SaveDcSource, 'dcFormula'> {
  return save.dcFormula ? { dcFormula: save.dcFormula } : {};
}

/**
 * Переводит старый эффект зоны или ауры «пока внутри» со спасброском в «при
 * входе». Прежнее окно позволяло собрать такую пару, но у «пока внутри»
 * спасброска нет: эффект ложился на каждого вошедшего без броска. Автор явно
 * хотел «спасбросок — и эффект при провале», а это и есть вход.
 *
 * Вызывать только для эффектов зоны или ауры: у эффекта «на цели» спасбросок
 * законный и момента срабатывания нет.
 *
 * @param effect - эффект зоны или ауры
 * @returns эффект с моментом «при входе» либо тот же эффект
 */
export function upgradeStaySaveEffect(effect: ActiveEffect): ActiveEffect {
  if (!effect.applySave || (effect.areaTrigger ?? 'stay') !== 'stay') {
    return effect;
  }

  return { ...effect, areaTrigger: 'enter' };
}

/**
 * Разовое срабатывание в списке срабатываний эффекта. Событие — по доставке; у
 * эффекта «на носителе» и «пока внутри» разового срабатывания нет (поля там не
 * работают).
 *
 * @param effect - эффект
 * @returns срабатывание либо `null`
 */
function readLandingTrigger(effect: ActiveEffect): EffectTrigger | null {
  const hasLanding =
    effect.applySave !== undefined
    || (effect.damageParts?.length ?? 0) > 0
    || effect.applyOnSuccess === true
    || effect.applyOnSuccessOnly === true;

  let event: EffectTriggerEvent | null = null;

  if (effect.effectTarget === 'target') {
    event = 'applied';
  } else if (effect.areaTrigger === 'enter' || effect.areaTrigger === 'exit') {
    event = effect.areaTrigger;
  }

  return hasLanding && event ? readEffectLandingTrigger(effect, event) : null;
}

/**
 * Срабатывания из старых полей хода и атаки.
 *
 * @param effect - эффект
 * @returns срабатывания в порядке полей
 */
function readLegacyListTriggers(effect: ActiveEffect): EffectTrigger[] {
  const triggers: EffectTrigger[] = [];
  const { recurringDamage, recurringSave, consumeOn } = effect;

  if (recurringDamage) {
    const { save } = recurringDamage;
    const half = save?.onSuccess === 'half';

    triggers.push({
      id: LEGACY_TRIGGER_IDS.recurringDamage,
      event: turnTriggerEventOf(recurringDamage.timing),
      ...(save
        ? {
            save: {
              ability: save.ability,
              dc: save.dc,
              ...pickSaveDcFormula(save),
            },
          }
        : {}),
      actions: [
        {
          type: 'damage',
          parts: recurringDamage.damageParts,
          on: save && !half ? 'failed' : 'always',
          ...(half ? { halfOnSave: true as const } : {}),
        },
      ],
    });
  }

  if (recurringSave) {
    triggers.push({
      id: LEGACY_TRIGGER_IDS.recurringSave,
      event: turnTriggerEventOf(recurringSave.timing),
      save: {
        ability: recurringSave.ability,
        dc: recurringSave.dc,
        ...pickSaveDcFormula(recurringSave),
      },
      actions: [{ type: 'removeSelf', on: 'saved' }],
    });
  }

  if (consumeOn) {
    triggers.push({
      id: LEGACY_TRIGGER_IDS.consumeOn,
      event: 'attackRoll',
      role: consumeOn === 'carrierAttack' ? 'attacker' : 'target',
      actions: [{ type: 'removeSelf', on: 'always' }],
    });
  }

  return triggers;
}

/**
 * Все срабатывания эффекта: разовое при наложении или входе, старые поля хода и
 * атаки, затем явные `triggers`.
 *
 * Результат кэшируется по объекту эффекта и не должен мутироваться.
 *
 * @param effect - эффект
 * @returns срабатывания
 */
export function collectEffectTriggers(
  effect: ActiveEffect,
): readonly EffectTrigger[] {
  const cached = collectedTriggers.get(effect);

  if (cached) {
    return cached;
  }

  const landing = readLandingTrigger(effect);

  const triggers = [
    ...(landing ? [landing] : []),
    ...readLegacyListTriggers(effect),
    ...(effect.triggers ?? []),
  ];

  collectedTriggers.set(effect, triggers);

  return triggers;
}

/**
 * Срабатывания списка «Срабатывания» — всё, кроме разового при наложении или
 * входе: его настраивают главные выборы окна эффекта и вкладка «Спасбросок».
 *
 * @param effect - эффект
 * @returns срабатывания списка
 */
export function listEffectListTriggers(
  effect: ActiveEffect,
): readonly EffectTrigger[] {
  return collectEffectTriggers(effect).filter(
    (trigger) => trigger.id !== LEGACY_TRIGGER_IDS.landing,
  );
}

/**
 * Срабатывания списка на одно событие.
 *
 * @param effect - эффект
 * @param event - событие
 * @returns срабатывания события
 */
export function listEffectEventTriggers(
  effect: ActiveEffect,
  event: EffectTriggerEvent,
): EffectTrigger[] {
  return listEffectListTriggers(effect).filter(
    (trigger) => trigger.event === event,
  );
}

/**
 * Слушает ли эффект своё наложение: срабатывание «при наложении» выполняет
 * сервер, когда эффект приходит боевым снимком. Простое сохранение листа
 * событием наложения не считается — такой эффект обязан идти снимком.
 *
 * @param effect - эффект
 * @returns `true`, если у эффекта есть срабатывание «при наложении»
 */
export function hasLandingTrigger(effect: ActiveEffect): boolean {
  return listEffectEventTriggers(effect, 'applied').length > 0;
}

/**
 * Мгновенный эффект: при наложении без условий снимает сам себя — лечение
 * зелья, взрыв. На носителе он не остаётся, и в списке наложенного его не
 * показывают: что он сделал, пишет исход срабатывания.
 *
 * @param effect - эффект
 * @returns `true`, если эффект снимается сразу после наложения
 */
export function removesItselfOnApply(effect: ActiveEffect): boolean {
  return listEffectEventTriggers(effect, 'applied').some(
    (trigger) =>
      !trigger.condition?.trim()
      && trigger.actions.some(
        (action) => action.type === 'removeSelf' && action.on === undefined,
      ),
  );
}

/**
 * Выбирается ли у события отдых: «после долгого», «после короткого».
 *
 * @param event - событие срабатывания
 * @returns `true` для события отдыха
 */
export function triggerEventHasRestType(event: EffectTriggerEvent): boolean {
  return event === 'rest';
}

/**
 * Выбирается ли у события состояние: «когда состояние снимается» слушает одно
 * состояние или любое.
 *
 * @param event - событие срабатывания
 * @returns `true` для события снятия состояния
 */
export function triggerEventHasConditionKey(
  event: EffectTriggerEvent,
): boolean {
  return event === 'conditionLost';
}

/**
 * Событие перемещения: у него выбирается шаг пути — «за каждые N футов».
 *
 * @param event - событие срабатывания
 * @returns `true` для события перемещения
 */
export function triggerEventHasPathFeet(event: EffectTriggerEvent): boolean {
  return MOVEMENT_TRIGGER_EVENTS.includes(event);
}

/**
 * Какие виды сдвига зоны возможны на событии. «За носителем» — только на
 * событии пути: смещение берётся у фишки носителя, на других событиях его нет.
 * «В выбранную точку» — только на событии «При действии»: точку показывает
 * нажавший кнопку.
 *
 * @param event - событие срабатывания; нет — событие неизвестно
 * @returns виды сдвига в порядке показа
 */
export function listAreaShiftKinds(
  event: EffectTriggerEvent | undefined,
): EffectTriggerAreaShiftKind[] {
  return EFFECT_TRIGGER_AREA_SHIFT_KINDS.filter((kind) => {
    if (PATH_AREA_SHIFT_KINDS.includes(kind)) {
      return event !== undefined && triggerEventHasPathFeet(event);
    }

    return !POINT_AREA_SHIFT_KINDS.includes(kind) || event === 'activate';
  });
}

/**
 * Действие для другого события: сдвиг зоны, которого на нём не бывает,
 * возвращается к виду по умолчанию — иначе он остался бы в записи невидимым и
 * молчал бы при срабатывании.
 *
 * @param action - действие
 * @param event - новое событие
 * @returns действие, возможное на событии
 */
export function fitActionToEvent(
  action: EffectTriggerAction,
  event: EffectTriggerEvent,
): EffectTriggerAction {
  return action.type === 'moveArea'
    && !listAreaShiftKinds(event).includes(action.kind)
    ? { ...action, kind: DEFAULT_TRIGGER_AREA_SHIFT_KIND }
    : action;
}

/**
 * Событие начала или конца хода: у него выбирается, чей это ход.
 *
 * @param event - событие срабатывания
 * @returns `true` для событий хода
 */
export function isTurnTriggerEvent(event: EffectTriggerEvent): boolean {
  return TURN_TRIGGER_EVENTS.includes(event);
}

/**
 * Действия, которые выполняет только сервер.
 *
 * Урон и конец каста — потому что их порядок важен для снимков сущности.
 * Часть меняет лист за пределами боевого снимка (`DndCombatState`: хиты,
 * эффекты, счётчики лимитов): с клиента такая правка до сервера не доедет и
 * молча пропала бы. Перемещение и сообщение нужны сцене и сводке чата, а их
 * даёт ядро только серверу.
 */
const SERVER_TRIGGER_ACTIONS: ReadonlySet<EffectTriggerAction['type']> =
  new Set([
    'damage',
    'endCast',
    'restore',
    'grantInspiration',
    'dropHeld',
    'dispel',
    'revive',
    'move',
    'moveArea',
    'notify',
  ]);

/**
 * Простое срабатывание поступка носителя (бросок атаки, каст): без спасброска,
 * вопроса человеку, урона, конца каста и действий другой стороне — только
 * снятие и наложения на субъекте, и условие не про Скрытую атаку.
 *
 * @param trigger - срабатывание
 * @returns `true`, если это только снятие и наложения на субъекте
 */
export function isPlainCarrierTrigger(trigger: EffectTrigger): boolean {
  return (
    !trigger.save
    // «Нанёс урон Скрытой атакой» известно только после урона — сервер
    && !trigger.condition?.includes(SNEAK_ATTACK_APPLIED_CONDITION)
    // Вопрос человеку (согласие, реакция, цена ресурсом) задаёт сервер
    && !triggerAsksPermission(trigger)
    && (trigger.recipient ?? DEFAULT_TRIGGER_RECIPIENT) === 'subject'
    && trigger.actions.every(
      (action) => !SERVER_TRIGGER_ACTIONS.has(action.type),
    )
  );
}

/**
 * Выполняется ли срабатывание броска атаки на клиенте до броска: простое
 * ({@link isPlainCarrierTrigger}) и без случайности. Такое снятие должно
 * опередить урон атаки, иначе два снимка сущности гонятся. Остальное — и
 * шанс, и кости — выполняет сервер после броска (`settleAttackRollTriggers`).
 *
 * @param trigger - срабатывание броска атаки
 * @param effect - эффект, который его несёт
 * @returns `true`, если срабатывание выполняет клиент
 */
export function isClientAttackRollTrigger(
  trigger: EffectTrigger,
  effect: ActiveEffect,
): boolean {
  return isPlainCarrierTrigger(trigger) && !triggerRollsDice(trigger, effect);
}

/**
 * Ключи отметок, которые ставят срабатывания: их предлагает условие «на
 * носителе отметка» того же эффекта.
 *
 * @param triggers - срабатывания эффекта
 * @returns годные ключи без повторов в порядке появления
 */
export function listTriggerTags(triggers: readonly EffectTrigger[]): string[] {
  const tags = triggers
    .flatMap(listTriggerBranches)
    .flatMap((trigger) =>
      trigger.actions.flatMap((action) =>
        action.type === 'applyTag' && isEffectTag(action.tag)
          ? [action.tag]
          : [],
      ),
    );

  return [...new Set(tags)];
}

/**
 * Есть ли у эффекта явные срабатывания входа или выхода — у ауры они будят
 * вход и выход так же, как у зоны.
 *
 * @param effect - эффект
 * @returns `true`, если срабатывание входа или выхода есть
 */
export function hasPresenceTriggers(effect: ActiveEffect): boolean {
  return listEffectListTriggers(effect).some(
    (trigger) =>
      !isLegacyTrigger(trigger)
      && PRESENCE_TRIGGER_EVENTS.includes(trigger.event),
  );
}

/**
 * Простое срабатывание: без роли, условия и лимита, ход — субъекта.
 *
 * Список закрытый и обязан расти вместе с полями срабатывания: то, чего старые
 * поля не выражают, нельзя в них записывать — настройка молча пропала бы при
 * сохранении, а окно после переоткрытия показало бы её пустой.
 *
 * @param trigger - срабатывание
 * @returns `true`, если ничего сверх события, спасброска и действий нет
 */
function isPlainTrigger(trigger: EffectTrigger): boolean {
  return (
    trigger.condition === undefined
    // Вариантов на выбор старые поля не знают
    && !triggerHasVariants(trigger)
    && trigger.limit === undefined
    // Получателя старые поля не знают: урон каждый ход всегда про носителя
    && trigger.recipient === undefined
    && (trigger.turnOf === undefined || trigger.turnOf === 'subject')
    // Цены, вопроса человеку и шанса срабатывания у старых полей нет
    && trigger.cost === undefined
    && trigger.ask === undefined
    && trigger.pay === undefined
    && trigger.chancePercent === undefined
    && isPlainTriggerSave(trigger.save)
  );
}

/**
 * Простой спасбросок срабатывания: без режима по условию и без
 * автоматического исхода — их старые поля тоже не выражают.
 *
 * @param save - спасбросок срабатывания
 * @returns `true`, если спасброска нет или он простой
 */
function isPlainTriggerSave(save: EffectTriggerSave | undefined): boolean {
  return (
    save === undefined
    || (save.modeIf === undefined
      && save.autoSuccessIf === undefined
      && save.autoFailIf === undefined)
  );
}

/**
 * Какое старое поле выражает срабатывание без потерь.
 *
 * @param trigger - срабатывание
 * @returns вид старого поля либо `null`
 */
export function classifyLegacyTrigger(
  trigger: EffectTrigger,
): LegacyTriggerKind | null {
  if (!isPlainTrigger(trigger) || trigger.actions.length !== 1) {
    return null;
  }

  const [action] = trigger.actions;
  const isTurn = isTurnTriggerEvent(trigger.event);
  const gate = resolveTriggerActionGate(trigger, action);

  if (isTurn && trigger.role === undefined && action.type === 'damage') {
    if (!trigger.save) {
      return gate === 'always' && !action.halfOnSave ? 'recurringDamage' : null;
    }

    const negate = gate === 'failed' && !action.halfOnSave;
    const half = gate === 'always' && action.halfOnSave === true;

    return negate || half ? 'recurringDamage' : null;
  }

  if (
    isTurn
    && trigger.role === undefined
    && trigger.save
    && action.type === 'removeSelf'
    && gate === 'saved'
  ) {
    return 'recurringSave';
  }

  if (
    trigger.event === 'attackRoll'
    && trigger.role !== undefined
    && trigger.turnOf === undefined
    && !trigger.save
    && action.type === 'removeSelf'
    && gate === 'always'
  ) {
    return 'consumeOn';
  }

  return null;
}

/**
 * Старое поле по срабатыванию, которое оно выражает.
 *
 * @param kind - вид старого поля
 * @param trigger - срабатывание того же вида
 * @returns поля эффекта
 */
function toLegacyFields(
  kind: LegacyTriggerKind,
  trigger: EffectTrigger,
): Pick<ActiveEffect, 'recurringDamage' | 'recurringSave' | 'consumeOn'> {
  const [action] = trigger.actions;
  const timing = trigger.event === 'turnStart' ? 'startOfTurn' : 'endOfTurn';

  if (kind === 'recurringDamage' && action.type === 'damage') {
    return {
      recurringDamage: {
        damageParts: action.parts,
        timing,
        ...(trigger.save
          ? {
              save: {
                ...trigger.save,
                onSuccess: action.halfOnSave ? 'half' : 'negate',
              },
            }
          : {}),
      },
    };
  }

  if (kind === 'recurringSave' && trigger.save) {
    return { recurringSave: { ...trigger.save, timing } };
  }

  return {
    consumeOn: trigger.role === 'target' ? 'attackOnCarrier' : 'carrierAttack',
  };
}

/**
 * Записывает список «Срабатывания» в эффект: выражаемое старым полем — в него,
 * остальное — в `triggers`. Разовое срабатывание при наложении или входе список
 * не трогает. Старые поля, которых в списке больше нет, снимаются.
 *
 * @param effect - эффект
 * @param triggers - строки списка
 * @returns новый эффект
 */
export function writeEffectTriggers(
  effect: ActiveEffect,
  triggers: readonly EffectTrigger[],
): ActiveEffect {
  const legacy: Pick<
    ActiveEffect,
    'recurringDamage' | 'recurringSave' | 'consumeOn'
  > = {};

  const explicit: EffectTrigger[] = [];

  for (const trigger of triggers) {
    if (trigger.id === LEGACY_TRIGGER_IDS.landing) {
      continue;
    }

    const kind = classifyLegacyTrigger(trigger);

    if (kind && legacy[kind] === undefined) {
      Object.assign(legacy, toLegacyFields(kind, trigger));

      continue;
    }

    explicit.push(
      isLegacyTrigger(trigger)
        ? { ...trigger, id: createEffectTriggerId() }
        : trigger,
    );
  }

  return {
    ...effect,
    recurringDamage: legacy.recurringDamage,
    recurringSave: legacy.recurringSave,
    consumeOn: legacy.consumeOn,
    triggers: explicit.length > 0 ? explicit : undefined,
  };
}
