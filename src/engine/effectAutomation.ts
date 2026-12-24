/**
 * Автоматизация наложения эффектов: чистые хелперы для применения эффекта при
 * попадании/приземлении с учётом собственного спасброска эффекта (`applySave`)
 * и иммунитета цели к состоянию. Заменяет прежний модуль «райдеров» — теперь
 * спас и урон живут на самом `ActiveEffect`, а не на отдельной обёртке.
 *
 * Рантайм-импорты — гейты `effectTriggers.ts` и справочник состояний
 * `conditionTemplates.ts`: у обоих нет зависимостей от пайплайна эффектов,
 * цикла не возникает.
 */

import type { ActiveEffect } from './activeEffectTypes.js';
import type { ConditionRef } from './conditionKeys.js';
import type { EffectTrigger } from './effectTriggerTypes.js';
import type { SkillType } from './types.js';

import { isPerSourceCondition } from './conditionTemplates.js';
import {
  listEffectEventTriggers,
  resolveEffectLandingGates,
  resolveGateScale,
  resolveTriggerActionGate,
} from './effectTriggers.js';
import {
  listTriggerBranches,
  mapTriggerBranches,
} from './effectTriggerTypes.js';

/**
 * Состоится ли срабатывание наверняка, когда придёт его событие: ни условия,
 * ни спасброска, ни шанса, ни цены, ни вопроса владельцу.
 *
 * @param trigger - срабатывание
 * @returns `true`, если помешать ему нечему
 */
function isUnconditionalTrigger(trigger: EffectTrigger): boolean {
  return (
    !trigger.condition?.trim()
    && trigger.save === undefined
    && trigger.chancePercent === undefined
    && trigger.cost === undefined
    && trigger.pay === undefined
    && trigger.ask === undefined
  );
}

/**
 * Состояния, без которых эффект не держится: «без сознания, пока отравлена».
 * В данных это срабатывание «состояние снялось» с названным состоянием, которое
 * наверняка снимает сам эффект. Может не состояться — эффект бывает и без
 * состояния.
 *
 * @param effect - эффект
 * @returns ключи состояний
 */
function listSustainingConditions(effect: ActiveEffect): ConditionRef[] {
  return listEffectEventTriggers(effect, 'conditionLost').flatMap((trigger) => {
    const removesEffect = trigger.actions.some(
      (action) =>
        action.type === 'removeSelf'
        && resolveTriggerActionGate(trigger, action) === 'always',
    );

    return trigger.conditionKey !== undefined
      && removesEffect
      && isUnconditionalTrigger(trigger)
      ? [trigger.conditionKey]
      : [];
  });
}

/**
 * Не пускает ли эффект иммунитет цели: к состоянию самого эффекта или к
 * состоянию, на котором он держится. Невосприимчивый к отравлению от яда дроу
 * не засыпает: сон длится, «пока цель отравлена», а отравить её нельзя.
 *
 * @param effect - эффект
 * @param conditionImmunities - ключи состояний, к которым цель иммунна
 * @returns `true`, если эффект на цель не ложится
 */
export function isEffectBlockedByImmunity(
  effect: ActiveEffect,
  conditionImmunities: readonly string[],
): boolean {
  if (conditionImmunities.length === 0) {
    return false;
  }

  const conditionKeys = [
    ...(effect.conditionKey === undefined ? [] : [effect.conditionKey]),
    ...listSustainingConditions(effect),
  ];

  return conditionKeys.some((conditionKey) =>
    conditionImmunities.includes(conditionKey),
  );
}

/**
 * Ключ идентичности статуса для дедупликации: один и тот же статус не
 * стакается. Отметка сравнивается по ключу, стандартное состояние — по
 * `conditionKey`, прочие эффекты — по имени (без регистра), чтобы «Замедление»
 * от разных источников считалось одним статусом.
 *
 * @param effect - эффект
 * @returns стабильный ключ идентичности
 */
export function effectIdentityKey(effect: ActiveEffect): string {
  // Концентрация у заклинателя одна: новая метка заменяет прежнюю
  if (effect.concentration) {
    return 'concentration';
  }

  // «Складывается с одноимёнными»: каждое наложение — само по себе
  if (effect.stackable) {
    return `instance:${effect.id}`;
  }

  if (effect.tag) {
    // Отметка «от наложившего» у каждого наложившего своя: «невосприимчив к
    // Ужасающему облику ЭТОГО привидения» не должна стирать такую же отметку
    // от другого. Счётчик ступеней и отметка без наложившего — общие
    return effect.sourceActorId && effect.tagStacks === undefined
      ? `tag:${effect.tag}:${effect.sourceActorId}`
      : `tag:${effect.tag}`;
  }

  if (!effect.conditionKey) {
    return `name:${effect.name.trim().toLowerCase()}`;
  }

  // «Схвачен» держит наложивший: захват волка и захват монаха — два разных
  // состояния, а повторный захват тем же держащим обновляет своё. Без
  // наложившего (повешено рукой) — одно общее, как у прочих состояний
  return effect.sourceActorId && isPerSourceCondition(effect.conditionKey)
    ? `condition:${effect.conditionKey}:${effect.sourceActorId}`
    : `condition:${effect.conditionKey}`;
}

/**
 * Сильнее ли лежащий на цели одноимённый эффект нового — тогда новое наложение
 * не ложится. Правило 2024 «Combining Game Effects»: из одноимённых действует
 * самый сильный, при равной силе — самый недавний.
 *
 * Сила меряется кругом каста: другой меры, общей для всех эффектов, нет.
 * Эффект своего же наложившего всегда обновляется — повтор своего каста
 * меньшим кругом заменяет прежний, а не теряется (прежний каст и так кончается).
 *
 * @param existing - эффект, уже лежащий на цели
 * @param incoming - накладываемый эффект с той же идентичностью
 * @returns `true`, если лежащий сильнее и новый надо отбросить
 */
function outranksIncoming(
  existing: ActiveEffect,
  incoming: ActiveEffect,
): boolean {
  if (
    existing.sourceActorId === undefined
    || incoming.sourceActorId === undefined
    || existing.sourceActorId === incoming.sourceActorId
  ) {
    return false;
  }

  if (existing.castLevel === undefined || incoming.castLevel === undefined) {
    return false;
  }

  return existing.castLevel > incoming.castLevel;
}

/**
 * Сливает накладываемые эффекты в список цели по правилу D&D 5e 2024
 * «Combining Game Effects»: РАЗНЫЕ эффекты складываются (стакаются), а эффекты
 * с тем же именем/`conditionKey` НЕ дублируются. Действует самый сильный:
 * одноимённый эффект другого наложившего, сотворённый БОЛЕЕ ВЫСОКИМ кругом,
 * остаётся, а новое наложение не ложится. При равной силе (или когда силу не
 * сравнить) новое ЗАМЕНЯЕТ прежнее — «применяется самый недавний». Дубли
 * внутри самой пачки тоже схлопываются (побеждает последний). Отключённые
 * эффекты на цели не трогаются.
 *
 * @param current - активные эффекты цели (не мутируется)
 * @param incoming - накладываемые эффекты (уже инстанцированные, со своими id)
 * @returns новый массив активных эффектов цели
 */
export function mergeAppliedEffects(
  current: readonly ActiveEffect[],
  incoming: readonly ActiveEffect[],
): ActiveEffect[] {
  // Схлопываем дубли внутри пачки: при равной идентичности побеждает последний
  const dedupedIncoming: ActiveEffect[] = [];
  const seenIncoming = new Set<string>();

  for (let index = incoming.length - 1; index >= 0; index--) {
    const effect = incoming[index];
    const key = effectIdentityKey(effect);

    if (seenIncoming.has(key)) {
      continue;
    }

    seenIncoming.add(key);
    dedupedIncoming.unshift(effect);
  }

  // Новый не ложится, если на цели уже лежит одноимённый сильнее него
  const activeByKey = new Map<string, ActiveEffect>();

  for (const effect of current) {
    if (!effect.disabled) {
      activeByKey.set(effectIdentityKey(effect), effect);
    }
  }

  const landing = dedupedIncoming.filter((effect) => {
    const existing = activeByKey.get(effectIdentityKey(effect));

    return existing === undefined || !outranksIncoming(existing, effect);
  });

  // Из текущих убираем активные, которые заменяются новыми; отключённые не трогаем
  const replacedKeys = new Set(
    landing.map((effect) => effectIdentityKey(effect)),
  );

  const kept = current.filter(
    (effect) => effect.disabled || !replacedKeys.has(effectIdentityKey(effect)),
  );

  return [...kept, ...landing];
}

/**
 * Какие из накладываемых эффектов действительно легли после
 * {@link mergeAppliedEffects}: одноимённый слабее лежащего отбрасывается, и
 * карточка в чате не должна называть его наложенным.
 *
 * @param merged - список эффектов цели после слияния
 * @param incoming - эффекты, которые пытались наложить
 * @returns легшие эффекты в порядке `incoming`
 */
export function pickLandedEffects(
  merged: readonly ActiveEffect[],
  incoming: readonly ActiveEffect[],
): ActiveEffect[] {
  const mergedIds = new Set(merged.map((effect) => effect.id));

  return incoming.filter((effect) => mergedIds.has(effect.id));
}

/**
 * Остаётся ли эффект висеть на цели после наложения.
 *
 * Эффект только с уроном срабатывания лишь бьёт и не оставляет следа. Состояние,
 * модификаторы, флаги, периодика (урон каждый ход, повторный спасбросок),
 * срабатывания и отметка — это длящаяся нагрузка: ради неё эффект и кладётся в
 * `activeEffects` цели. Эффект, у которого есть только срабатывание «урон
 * снимает эффект», без этого на цель не попал бы вовсе.
 *
 * Нагрузка — любое поле, которое действует, пока эффект лежит: правило каста
 * («ячейки 7-го круга и выше недоступны»), «вырваться», иммунитет к
 * состояниям и их подавление, свет, подмена спасброска, ступени, степень
 * истощения. Эффект с одним таким полем раньше молча отбрасывался при
 * наложении. Цена (`pay`), применение (`activation`) и аура сюда не входят:
 * сами по себе они ничего не делают — им нужна строка, флаг или срабатывание.
 *
 * @param effect - накладываемый эффект
 * @returns `true`, если у эффекта есть длящаяся нагрузка
 */
export function hasLastingEffectPayload(effect: ActiveEffect): boolean {
  return (
    effect.conditionKey !== undefined
    || effect.changes.length > 0
    || effect.flags.length > 0
    || effect.recurringDamage !== undefined
    || effect.recurringSave !== undefined
    || (effect.triggers?.length ?? 0) > 0
    || effect.tag !== undefined
    || effect.castRule !== undefined
    || effect.escape !== undefined
    || (effect.conditionImmunities?.length ?? 0) > 0
    || (effect.suppressConditions?.length ?? 0) > 0
    || effect.light !== undefined
    || effect.saveOverride !== undefined
    || (effect.stages?.length ?? 0) > 0
    || effect.exhaustionLevel !== undefined
  );
}

/**
 * Сложность спасброска эффекта с учётом источника.
 *
 * Соглашение редактора: Сл 0 значит «Сл того, кто наложил» — заклинателя или
 * действия. У заклинания персонажа она зависит от билда, и фиксированным числом
 * в эффекте её не записать. Без подстановки такой спасбросок бросался бы против
 * нуля и проходил всегда.
 *
 * @param dc - сложность, записанная в эффекте
 * @param sourceDc - сложность источника (Сл заклинаний кастера, Сл действия)
 * @returns сложность для броска
 */
export function resolveEffectSaveDc(dc: number, sourceDc: number): number {
  return dc > 0 ? dc : sourceDc;
}

/**
 * Есть ли у срабатываний эффекта спасбросок со Сл 0.
 *
 * @param effect - эффект
 * @returns `true`, если хоть одно срабатывание ждёт Сл источника
 */
function hasSourceTriggerSaveDc(effect: ActiveEffect): boolean {
  return (effect.triggers ?? []).flatMap(listTriggerBranches).some(
    (trigger) =>
      trigger.save?.dc === 0
      || trigger.actions.some(
        (action) =>
          action.type === 'applyCondition'
          && (action.recurringSave?.dc === 0
            // «Вырваться» наложенного состояния ждёт ту же Сл источника
            || action.escape?.check?.dc === 0),
      ),
  );
}

/**
 * Срабатывание со Сл источника: в спасброске, в повторном спасброске
 * наложенного состояния и в его проверке «вырваться».
 *
 * @param trigger - срабатывание
 * @param sourceDc - Сл источника
 * @returns срабатывание с проставленной Сл
 */
function stampTriggerSaveDc(
  trigger: EffectTrigger,
  sourceDc: number,
): EffectTrigger {
  return {
    ...trigger,
    ...(trigger.save
      ? {
          save: {
            ...trigger.save,
            dc: resolveEffectSaveDc(trigger.save.dc, sourceDc),
          },
        }
      : {}),
    actions: trigger.actions.map((action) => {
      if (action.type !== 'applyCondition') {
        return action;
      }

      const { recurringSave, escape } = action;

      return {
        ...action,
        ...(recurringSave
          ? {
              recurringSave: {
                ...recurringSave,
                dc: resolveEffectSaveDc(recurringSave.dc, sourceDc),
              },
            }
          : {}),
        ...(escape?.check
          ? {
              escape: {
                ...escape,
                check: {
                  ...escape.check,
                  dc: resolveEffectSaveDc(escape.check.dc, sourceDc),
                },
              },
            }
          : {}),
      };
    }),
  };
}

/**
 * Есть ли у эффекта отложенный спасбросок со Сл 0 — «Сл того, кто наложил»:
 * повторный спасбросок хода, спасбросок против урона каждый ход или спасбросок
 * срабатывания. Такую Сл надо проставить при наложении: на ходу и на событии
 * урона сервер источника уже не знает.
 *
 * @param effect - накладываемый эффект
 * @returns `true`, если Сл источника нужно проставить
 */
export function hasSourceTurnSaveDc(effect: ActiveEffect): boolean {
  return (
    effect.recurringSave?.dc === 0
    || effect.recurringDamage?.save?.dc === 0
    // Проверка действия «вырваться» ждёт того же: кнопку нажмут потом, когда
    // источника уже не спросишь
    || effect.escape?.check?.dc === 0
    // Спасбросок при попытке каста бросят позже — тоже без источника под рукой
    || effect.castRule?.failSave?.dc === 0
    || hasSourceTriggerSaveDc(effect)
  );
}

/**
 * Проставляет Сл источника в отложенные спасброски эффекта со Сл 0: повторный
 * спасбросок хода, спасбросок против урона каждый ход и спасбросок
 * срабатывания.
 *
 * @param effect - накладываемый эффект
 * @param sourceDc - Сл спасброска источника (кастера, действия)
 * @returns исходный эффект либо копия с проставленной Сл
 */
export function stampSourceTurnSaveDc(
  effect: ActiveEffect,
  sourceDc: number,
): ActiveEffect {
  if (!hasSourceTurnSaveDc(effect)) {
    return effect;
  }

  const { recurringSave, recurringDamage, triggers } = effect;

  return {
    ...stampCastRuleDc(stampEscapeDc(effect, sourceDc), sourceDc),
    recurringSave: recurringSave
      ? {
          ...recurringSave,
          dc: resolveEffectSaveDc(recurringSave.dc, sourceDc),
        }
      : undefined,
    recurringDamage: recurringDamage?.save
      ? {
          ...recurringDamage,
          save: {
            ...recurringDamage.save,
            dc: resolveEffectSaveDc(recurringDamage.save.dc, sourceDc),
          },
        }
      : recurringDamage,
    // Варианты срабатывания «на выбор» несут свои спасброски — Сл источника
    // проставляется и им
    triggers: triggers?.map((trigger) =>
      mapTriggerBranches(trigger, (branch) =>
        stampTriggerSaveDc(branch, sourceDc),
      ),
    ),
  };
}

/**
 * Проставляет Сл источника во ВСЕ спасброски эффекта со Сл 0: при наложении,
 * повторный хода и против урона каждый ход.
 *
 * Нужна там, где спасбросок эффекта бросают без заклинателя под рукой: зона
 * заклинания на сцене и аура на заклинателе живут отдельно от каста, и Сл 0 в
 * них бросалась бы против нуля. Цель атаки или заклинания получает Сл
 * источника прямо в момент броска и в этом не нуждается.
 *
 * @param effect - эффект заклинания или действия
 * @param sourceDc - Сл спасброска источника
 * @returns исходный эффект либо копия с проставленной Сл
 */
export function stampSourceSaveDcs(
  effect: ActiveEffect,
  sourceDc: number,
): ActiveEffect {
  const turnStamped = stampSourceTurnSaveDc(effect, sourceDc);
  const { applySave } = turnStamped;

  if (applySave?.dc !== 0) {
    return turnStamped;
  }

  return {
    ...turnStamped,
    applySave: {
      ...applySave,
      dc: resolveEffectSaveDc(applySave.dc, sourceDc),
    },
  };
}

/**
 * Проставляет Сл источника в проверку действия «вырваться».
 *
 * Без неё кнопка на листе бросала бы проверку против нуля — её прошёл бы кто
 * угодно, и эффект снимался бы всегда (`resolveEffectEscapeDc`).
 *
 * @param effect - эффект заклинания или действия
 * @param sourceDc - Сл спасброска источника
 * @returns исходный эффект либо копия с проставленной Сл
 */
function stampEscapeDc(effect: ActiveEffect, sourceDc: number): ActiveEffect {
  const check = effect.escape?.check;

  if (!effect.escape || check?.dc !== 0) {
    return effect;
  }

  return {
    ...effect,
    escape: {
      ...effect.escape,
      check: { ...check, dc: resolveEffectSaveDc(check.dc, sourceDc) },
    },
  };
}

/**
 * Проставляет Сл источника в спасбросок правила каста («Слово силы: Боль»:
 * спасбросок Телосложения против Сл наложившего при попытке колдовать).
 *
 * @param effect - эффект заклинания или действия
 * @param sourceDc - Сл спасброска источника
 * @returns исходный эффект либо копия с проставленной Сл
 */
function stampCastRuleDc(effect: ActiveEffect, sourceDc: number): ActiveEffect {
  const { castRule } = effect;
  const failSave = castRule?.failSave;

  if (!castRule || failSave?.dc !== 0) {
    return effect;
  }

  return {
    ...effect,
    castRule: {
      ...castRule,
      failSave: { ...failSave, dc: resolveEffectSaveDc(failSave.dc, sourceDc) },
    },
  };
}

/** Наименьшая Сл из проверки навыка: Сл 0 значила бы «Сл источника» */
const MIN_SKILL_CHECK_DC = 1;

/** Результат вычисления применимости эффекта к цели */
export interface EffectApplication {
  /** Вешать ли эффект-состояние на цель */
  applyEffect: boolean;
  /** Множитель урона эффекта (1 = полный, 0.5 = половина, 0 = нет) */
  damageMultiplier: number;
}

/**
 * Определяет, что применяет эффект к цели, по релевантному спасброску.
 *
 * Чистая функция без бросков и IO: броски выполняет оркестратор и передаёт сюда
 * готовые результаты.
 *
 * Релевантный спас:
 * - есть собственный `applySave` → его результат (`applySaveSucceeded`);
 * - иначе → спасбросок уровня действия. `context.landed` уже сворачивает это:
 *   `landed === false` означает «цель прошла спас области», а НЕ «промах»
 *   (промахнувшиеся атаки до этой функции не доходят — оркестратор их не зовёт).
 *
 * Провал спаса → эффект и полный урон. Успех → урон по `onSuccess`
 * (нет/половина), а статус накладывается ТОЛЬКО при `applyOnSuccess`
 * (кейс «по области прокинул, но статус всё равно висит»).
 *
 * @param effect - эффект, накладываемый на цель
 * @param context - результат приземления и (если был) спасброска эффекта
 * @param context.landed - провалена ли защита уровня действия (см. выше)
 * @param context.applySaveSucceeded - прошла ли цель `applySave` (если кидался)
 * @param context.targetFlags - флаги цели: «Увёртливость» на спасброске эффекта
 * @param context.againstMagic - спасбросок эффекта навязан магией
 * @param context.failThresholdMissed - провал не дотянул до порога эффекта
 *   («на 5 или больше»): эффект не срабатывает вовсе
 * @returns применимость эффекта и множитель его урона
 */
export function resolveEffectApplication(
  effect: ActiveEffect,
  context: {
    landed: boolean;
    applySaveSucceeded?: boolean;
    targetFlags?: ReadonlySet<string>;
    againstMagic?: boolean;
    failThresholdMissed?: boolean;
  },
): EffectApplication {
  if (context.failThresholdMissed) {
    return { applyEffect: false, damageMultiplier: 0 };
  }

  // Прошла ли цель релевантный спасбросок?
  const saved = effect.applySave
    ? context.applySaveSucceeded === true
    : !context.landed;

  // Гейты те же, что у разового срабатывания эффекта на сервере: «только при
  // успехе» на провале не бьёт и не ложится, «половина» бьёт при любом исходе
  const gates = resolveEffectLandingGates(effect);

  const defense =
    effect.applySave && context.targetFlags
      ? {
          flags: context.targetFlags,
          ability: effect.applySave.ability,
          againstMagic: context.againstMagic,
        }
      : undefined;

  return {
    applyEffect: resolveGateScale(gates.effect, saved, false) > 0,
    damageMultiplier: resolveGateScale(
      gates.damage,
      saved,
      gates.halfOnSave,
      defense,
    ),
  };
}

/**
 * Навыки, итог проверки которых служит Сл спасброска эффектов источника
 * (`applySave.dcSkill`): «спасбросок Мудрости со Сл, равной результату вашей
 * проверки Запугивания».
 *
 * @param effects - эффекты, которые источник накладывает на цель
 * @returns навыки без повторов; пусто — Сл обычная
 */
export function listSaveDcSkills(
  effects: readonly ActiveEffect[],
): SkillType[] {
  return [
    ...new Set(
      effects.flatMap((effect) =>
        effect.applySave?.dcSkill ? [effect.applySave.dcSkill] : [],
      ),
    ),
  ];
}

/**
 * Записывает итог проверки навыка Сл спасброска эффектов, которые её ждут.
 * Сл не меньше единицы: отрицательный итог проверки спасбросок не отменяет.
 *
 * @param effect - эффект источника
 * @param skill - навык проверки
 * @param total - итог проверки применившего
 * @returns исходный эффект либо копия с Сл из проверки
 */
export function stampSkillCheckDc(
  effect: ActiveEffect,
  skill: SkillType,
  total: number,
): ActiveEffect {
  const { applySave } = effect;

  if (applySave?.dcSkill !== skill) {
    return effect;
  }

  return {
    ...effect,
    applySave: {
      ...applySave,
      dc: Math.max(MIN_SKILL_CHECK_DC, Math.trunc(total)),
      // Формула уступает проверке: Сл уже число
      dcFormula: undefined,
      dcSkill: undefined,
    },
  };
}
