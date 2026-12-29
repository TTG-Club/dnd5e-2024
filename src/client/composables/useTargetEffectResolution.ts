import type { MeasurementTemplate, SceneEntity } from '@vtt/shared';
import type {
  AbilityType,
  ActiveEffect,
  DamageDefenseOutcome,
  DamagePart,
  DnDSceneEntity,
  EffectLandingContext,
  SavingThrowResult,
  Spell,
} from '@vtt/shared/system/dnd.js';

import type { RollVisibilitySwitches } from './rollVisibility';
import type { SavingThrowTarget } from './useSpellSavingThrows';

import {
  describeSpellSaveSource,
  findUnresolvedApplySaveDc,
  getEntityConditionImmunities,
  groupEffectsBySharedSave,
  hasLastingEffectPayload,
  isDndSceneEntity,
  isEffectBlockedByImmunity,
  isMagicalEffect,
  isMagicRoll,
  isSpellRoll,
  listEffectDamageSegments,
  listPartDamageTypeChoices,
  missesSaveFailThreshold,
  passesLandingCondition,
  pickSaveAbility,
  resolveActorStats,
  resolveEffectApplication,
  resolveEffectSaveDc,
  settleDamageTypeChoices,
  settleEffectDamage,
  stampSourceTurnSaveDc,
  UNRESOLVED_SAVE_DC_LABELS,
} from '@vtt/shared/system/dnd.js';

import { rollApplyTimeFormulas } from './applyTimeRolls';
import { rollPaidDamageTypeChoices } from './damageTypeChoice';
import { resolveCombatRound } from './encounterTurn';
import { rollPaid } from './rollRepeatOffer';
import { resolveClientSceneSight } from './sceneSightFacts';
import {
  pickServerRollIds,
  reportRollFailure,
  rollOnServer,
} from './serverRolls';
import { resolveSpellCastId, resolveSpellCastLevel } from './spellCasts';
import {
  createSpellSaveCover,
  getPartKindLabel,
  getTargetSpellEffects,
  stampEffectOnApply,
} from './spellResolutionShared';
import { bindTargetEffectsToCaster } from './targetEffectSourceBinding';
import { warnUnresolvedSaveDc } from './unresolvedSaveDc';
import { useSpellSavingThrows } from './useSpellSavingThrows';
import { useWorldEntities } from './useWorldEntities';

/** Строка чата для одной части урона наложенного эффекта */
export interface EffectDamageLine {
  /** Локализованный тип урона (для заголовка) */
  typeLabel: string;
  /** Формула броска */
  formula: string;
  /** Выпавшие значения кубиков */
  values: number[];
  /** Итог урона после множителя спаса и защит */
  applied: number;
  /** Сработавшая защита (уязв./сопр./иммун.) */
  outcome: DamageDefenseOutcome;
  /** Отметки серверных бросков: карточка несёт их в чат (`serverRolls.ts`) */
  serverRollIds?: string[];
}

/** Что даёт цели разбор её target-эффектов: наложить, добавить урон, показать */
export interface TargetEffectsResult {
  /** Эффекты, которые ложатся на цель */
  effects: ActiveEffect[];
  /** Доп. урон от эффектов (уже с множителем спаса и защитами) */
  bonusDamage: number;
  /** Сработавшая защита цели на этом доп. уроне */
  defenseOutcome: DamageDefenseOutcome;
  /** Строки разбивки доп. урона для чата */
  damageLines: EffectDamageLine[];
  /**
   * Отметки бросков, которых нет в строках урона: срок формулой и сохранённый
   * бросок эффекта
   */
  serverRollIds?: string[];
}

/** Лог-префикс разбора эффектов цели */
const TARGET_EFFECTS_LOG_PREFIX = '[TargetEffects] эффекты цели не легли:';

/** Цель и заклинание, чьи target-эффекты разбираются */
export interface TargetEffectsInput {
  /** Заклинание (или псевдо-заклинание оружия/действия) с эффектами */
  spell: Spell;
  /** Цель */
  entity: SceneEntity;
  /** Сл спасброска источника — ею заменяется Сл 0 в эффекте */
  spellSaveDC: number;
  /**
   * Кто накладывает: якорь точной длительности, каст с концентрацией и его
   * круг, числа наложившего в формулах эффекта, источник спасброска.
   * Обязателен — без него эффект лёг бы «ничьим»
   */
  casterId: string;
  /**
   * Нанёс ли сам источник урон: гейт `requiresDamage` у частей урона эффекта.
   * Без него добивающая часть («боеприпас убийства») не катается.
   */
  damageDealt?: boolean;
  /** Шаблон области каста: от его точки начала укрывается цель */
  areaTemplate?: MeasurementTemplate;
  /** Кому виден каст: спасброски его эффектов видны тем же */
  visibility?: RollVisibilitySwitches;
}

/** Спасброски эффектов цели по идентификатору эффекта */
export type EffectSaveResults = ReadonlyMap<string, SavingThrowResult>;

/**
 * Эффекты заклинания, у которых свой спасбросок при наложении.
 *
 * @param spell - заклинание
 * @returns target-эффекты с `applySave`
 */
export function listEffectsWithOwnSave(spell: Spell): ActiveEffect[] {
  return getTargetSpellEffects(spell).filter(
    (effect) => effect.applySave !== undefined,
  );
}

/**
 * Наложивший эффект сущностью системы: условие наложения читает его тип.
 *
 * @param casterId - наложивший
 * @returns сущность либо `undefined`
 */
function resolveLandingSource(
  casterId: string | undefined,
): DnDSceneEntity | undefined {
  return useWorldEntities().findCurrentDndEntity(casterId);
}

/**
 * Кто и чем накладывает эффекты на цель — для условий наложения.
 *
 * @param input - заклинание, цель, кастер
 * @returns контекст наложения
 */
function buildLandingContext(input: TargetEffectsInput): EffectLandingContext {
  return {
    source: resolveLandingSource(input.casterId),
    weaponMastery: input.spell.weaponMastery,
    combatRound: resolveCombatRound(),
    sight: resolveClientSceneSight(),
  };
}

/**
 * Эффекты со своим спасброском, которые на эту цель вообще могут лечь.
 * Эффект, чьё условие наложения цель не проходит («Изгнание нежити» на
 * гоблина), спасброска не требует: бросок ничего бы не решал, а у чужой цели
 * ещё и дёргал бы владельца запросом.
 *
 * Числа наложившего подставлены: Сл формулой («8 + @prof + @mod.wis» у
 * «Ошеломляющего удара») — его, а не цели.
 *
 * Эффект, чью Сл не из чего посчитать, тоже не спрашивают: бросок против нуля
 * прошёл бы любой. Такой эффект не ложится вовсе (`collectTargetEffects`).
 *
 * @param input - заклинание, цель, кастер
 * @returns эффекты, у которых нужно спросить спасбросок
 */
function listLandingEffectsWithOwnSave(
  input: TargetEffectsInput,
): ActiveEffect[] {
  const { entity } = input;

  const effects = bindTargetEffectsToCaster(
    listEffectsWithOwnSave(input.spell),
    input.spell,
    input.casterId,
  ).filter(
    (effect) => findUnresolvedApplySaveDc(effect, input.spellSaveDC) === null,
  );

  if (!isDndSceneEntity(entity)) {
    return effects;
  }

  const landing = buildLandingContext(input);

  return effects.filter((effect) =>
    passesLandingCondition(effect, entity, landing),
  );
}

/**
 * Решает ли эффект спасбросок самого заклинания или действия: эффект помечен
 * общим броском, а у действия спасбросок есть. Свой бросок ему не нужен.
 *
 * @param effect - эффект
 * @param spell - заклинание (или псевдо-заклинание оружия/действия)
 * @returns `true`, если исход берётся у спасброска действия
 */
function usesActionSave(effect: ActiveEffect, spell: Spell): boolean {
  return effect.applySave?.shared === true && spell.saveType !== 'none';
}

/** Один бросок цели и эффекты, которые он решает */
interface EffectSaveRoll {
  /** Идентификаторы эффектов, чей исход даёт бросок */
  effectIds: string[];
  /** Кто, чем и против чего бросает */
  target: SavingThrowTarget;
}

/**
 * Спасброски, которые цель бросает за эффекты: один бросок на группу с общим
 * спасброском. Состояние и подпись броска — от основного, первого в группе.
 *
 * @param input - заклинание, цель, кастер
 * @returns броски в порядке эффектов
 */
function listEffectSaveRolls(input: TargetEffectsInput): EffectSaveRoll[] {
  const { spell, entity, spellSaveDC, casterId } = input;

  const groups = groupEffectsBySharedSave(
    listLandingEffectsWithOwnSave(input).filter(
      (effect) => !usesActionSave(effect, spell),
    ),
    spellSaveDC,
  );

  const saveCover = createSpellSaveCover(input);

  return groups.flatMap((group) => {
    const [effect] = group;

    if (!effect?.applySave) {
      return [];
    }

    const ability = pickTargetSaveAbility(entity, effect.applySave);

    return [
      {
        effectIds: group.map((member) => member.id),
        target: {
          entity,
          ability,
          dc: resolveEffectSaveDc(effect.applySave.dc, spellSaveDC),
          againstCondition: effect.conditionKey,
          againstSpell: isSpellRoll(spell),
          allowWilling: effect.applySave.allowWilling,
          sourceEntityId: casterId,
          sourceName: effect.name,
          ...describeSpellSaveSource(spell),
          cover: saveCover(entity.id, ability),
          ...(input.visibility ? { visibility: input.visibility } : {}),
        },
      },
    ];
  });
}

/**
 * Эффекты «на цель», которые проходят условие наложения у этой цели, с числами
 * наложившего.
 *
 * @param input - заклинание, цель, кастер
 * @returns эффекты, которым цель подходит
 */
function listLandingTargetEffects(input: TargetEffectsInput): ActiveEffect[] {
  const { entity } = input;

  const effects = bindTargetEffectsToCaster(
    getTargetSpellEffects(input.spell),
    input.spell,
    input.casterId,
  );

  if (!isDndSceneEntity(entity)) {
    return effects;
  }

  const landing = buildLandingContext(input);

  return effects.filter((effect) =>
    passesLandingCondition(effect, entity, landing),
  );
}

/**
 * Состояния, к которым цель невосприимчива. Иммунитет «только от существ этих
 * типов» считается по наложившему.
 *
 * @param input - цель и кастер
 * @returns ключи состояний
 */
function resolveTargetConditionImmunities(
  input: Pick<TargetEffectsInput, 'entity' | 'casterId'>,
): readonly string[] {
  const { entity } = input;

  return isDndSceneEntity(entity)
    ? getEntityConditionImmunities(
        entity,
        [],
        useWorldEntities().findEntityCreatureType(input.casterId),
      )
    : [];
}

/**
 * Достанется ли цели хоть что-то от эффектов «на цель»: урон эффекта либо сам
 * эффект. Эффект не ляжет, если цель не проходит его условие наложения
 * («невосприимчив к этому источнику» у «Ужасающего облика») или невосприимчива
 * к его состоянию либо к тому, на котором он держится.
 *
 * Нет — спасбросок самого действия у такой цели ничего не решает, и
 * спрашивать его незачем: лишнее окно, а у чужой цели ещё и запрос владельцу.
 *
 * @param input - заклинание, цель, кастер
 * @returns `true`, если хоть один эффект может лечь или ударить
 */
export function targetEffectsCanLand(input: TargetEffectsInput): boolean {
  const immunities = resolveTargetConditionImmunities(input);

  return listLandingTargetEffects(input).some(
    (effect) =>
      (effect.damageParts?.length ?? 0) > 0
      || (hasLastingEffectPayload(effect)
        && !isEffectBlockedByImmunity(effect, immunities)),
  );
}

/**
 * Характеристика спасброска эффекта у этой цели: «Сила или Ловкость» — лучшая
 * из названных. Сущность без данных системы бросает первой по записи.
 *
 * @param entity - цель
 * @param applySave - спасбросок эффекта
 * @returns характеристика
 */
function pickTargetSaveAbility(
  entity: SceneEntity,
  applySave: NonNullable<ActiveEffect['applySave']>,
): AbilityType {
  return pickSaveAbility(
    isDndSceneEntity(entity) ? entity : undefined,
    applySave,
  );
}

/**
 * Разбор эффектов, которые заклинание, оружие или действие накладывает на
 * цель: спасброски эффектов, урон эффектов и то, что остаётся висеть на цели.
 *
 * Один на оба пути разрешения заклинания — многочастный и одночастный (со
 * снарядами). Пока путей было два, второй молча накладывал эффект со своим
 * спасброском без броска и не наносил урон эффекта.
 */
export function useTargetEffectResolution() {
  const { resolveSavingThrowForTarget, rollSavingThrowOrMiss } =
    useSpellSavingThrows();

  /**
   * Бросает урон эффекта правилами движка: доля спасброска от суммы частей,
   * затем защиты цели по типу. Кости и случайный тип урона бросает сервер,
   * строки — для чата.
   *
   * @param entity - цель
   * @param parts - части урона эффекта
   * @param multiplier - доля урона (1 / 0.5 по результату спасброска)
   * @param damageDealt - нанёс ли урон сам источник (гейт `requiresDamage`)
   * @param label - чей урон: увидит мастер, если карточки не будет
   * @returns суммарный урон, сработавшая защита цели и строки для чата
   */
  async function rollTargetEffectDamage(
    entity: SceneEntity,
    parts: DamagePart[],
    multiplier: number,
    damageDealt: boolean,
    label: string,
  ): Promise<{
    damage: number;
    outcome: DamageDefenseOutcome;
    lines: EffectDamageLine[];
  }> {
    // Ядро видит entity как Base*; D&D-форму подтверждает гвард
    if (!isDndSceneEntity(entity)) {
      return { damage: 0, outcome: 'normal', lines: [] };
    }

    const segments = listEffectDamageSegments(parts, entity, { damageDealt });

    // Тип, который наложивший не выбрал, спросить уже не у кого — выпадает
    const [types, rolls] = await Promise.all([
      rollPaidDamageTypeChoices(listPartDamageTypeChoices(segments), label),
      Promise.all(
        segments.map((segment) =>
          rollPaid(() => rollOnServer(segment.formula, label)),
        ),
      ),
    ]);

    const rolled = settleEffectDamage(
      settleDamageTypeChoices(segments, types.picks),
      rolls.map((roll) => ({
        total: roll.total,
        values: roll.dice.flatMap((group) => group.values),
      })),
      resolveActorStats(entity),
      multiplier,
    );

    return {
      damage: rolled.total,
      outcome: rolled.outcome,
      lines: rolled.lines.map((line, lineIndex) => ({
        typeLabel: getPartKindLabel({
          isHealing: false,
          type: line.type,
          types: line.types,
        }),
        formula: line.formula,
        values: line.values,
        applied: line.applied,
        outcome: line.outcome,
        // Кость типа решает все строки — отметку несёт первая
        ...pickServerRollIds([
          rolls[lineIndex],
          ...(lineIndex === 0 ? types.rolls : []),
        ]),
      })),
    };
  }

  /**
   * Спасброски эффектов со своим `applySave`: окном у своей цели без
   * авто-спасбросков, запросом владельцу чужой, автоматически у остальных.
   *
   * Эффекты разбираются по очереди: у одной цели окна не должны открываться
   * пачкой одно поверх другого.
   *
   * @param input - заклинание, цель, Сл источника, кастер
   * @returns спасброски по эффектам либо `null`, если бросок отменили
   */
  async function resolveEffectSaves(
    input: TargetEffectsInput,
  ): Promise<EffectSaveResults | null> {
    const results = new Map<string, SavingThrowResult>();

    for (const { effectIds, target } of listEffectSaveRolls(input)) {
      const saveResult = await resolveSavingThrowForTarget(target);

      // Окно спасброска эффекта закрыли — вызывающий сворачивает всё действие
      if (saveResult === null) {
        return null;
      }

      effectIds.forEach((effectId) => results.set(effectId, saveResult));
    }

    return results;
  }

  /**
   * Спасброски эффектов со своим `applySave`, брошенные сразу, без окна. Для
   * пути без окон (снаряды): там, где спасбросок самого заклинания тоже
   * бросается автоматически.
   *
   * @param input - заклинание, цель, Сл источника, кастер
   * @returns спасброски по эффектам либо `null`, если сервер их не бросил:
   *   эффекты на цель тогда не ложатся
   */
  async function rollEffectSaves(
    input: TargetEffectsInput,
  ): Promise<EffectSaveResults | null> {
    const results = new Map<string, SavingThrowResult>();

    for (const { effectIds, target } of listEffectSaveRolls(input)) {
      const saveResult = await rollSavingThrowOrMiss(target);

      if (saveResult === null) {
        return null;
      }

      effectIds.forEach((effectId) => results.set(effectId, saveResult));
    }

    return results;
  }

  /**
   * Собирает то, что target-эффекты дают цели, по УЖЕ известным спасброскам:
   * бросает урон эффектов и всё, что они считают один раз при наложении. Сущность
   * не меняет — применяет вызывающий, когда брошены кубики всех целей.
   *
   * Эффект применяется по своему спасброску (если он есть), иначе по факту
   * приземления действия; урон эффекта катается с множителем спасброска. На
   * цели остаются только эффекты с длящейся нагрузкой — чисто-уронный эффект
   * лишь бьёт.
   *
   * @param input - заклинание, цель, Сл источника, кастер
   * @param landingSave - спасбросок цели от самого заклинания (если был)
   * @param effectSaves - спасброски эффектов со своим `applySave`
   * @returns эффекты для наложения, доп. урон и строки для чата; сервер так и
   *   не бросил кубики — пусто: урон самого действия от этого не пропадает
   */
  async function collectTargetEffects(
    input: TargetEffectsInput,
    landingSave: SavingThrowResult | undefined,
    effectSaves: EffectSaveResults,
  ): Promise<TargetEffectsResult> {
    try {
      return await rollTargetEffects(input, landingSave, effectSaves);
    } catch (error) {
      reportRollFailure(error, TARGET_EFFECTS_LOG_PREFIX);

      return {
        effects: [],
        bonusDamage: 0,
        defenseOutcome: 'normal',
        damageLines: [],
      };
    }
  }

  /**
   * Бросает кубики target-эффектов цели (см. {@link collectTargetEffects}).
   *
   * @param input - заклинание, цель, Сл источника, кастер
   * @param landingSave - спасбросок цели от самого заклинания (если был)
   * @param effectSaves - спасброски эффектов со своим `applySave`
   * @returns эффекты для наложения, доп. урон и строки для чата
   * @throws RollRefusedError - сервер отказал и после повторов
   */
  async function rollTargetEffects(
    input: TargetEffectsInput,
    landingSave: SavingThrowResult | undefined,
    effectSaves: EffectSaveResults,
  ): Promise<TargetEffectsResult> {
    const { spell, entity, spellSaveDC, casterId } = input;

    // Приземление: атака/авто (saveType 'none') доходят сюда только попавшими;
    // для спасброска заклинания «приземлилось» = цель его провалила.
    const landed = spell.saveType === 'none' || !landingSave?.passed;

    // Иммунитет «только от существ этих типов» считается по заклинателю
    const immunities = resolveTargetConditionImmunities(input);

    // Флаги цели — для «Увёртливости» на спасброске эффекта
    const targetFlags = isDndSceneEntity(entity)
      ? resolveActorStats(entity).activeFlags
      : undefined;

    const landedEffects: ActiveEffect[] = [];

    /** Урон эффектов: заказан разом и уходит на сервер одной просьбой */
    const damageRolls: ReturnType<typeof rollTargetEffectDamage>[] = [];

    for (const effect of listLandingTargetEffects(input)) {
      // Сл спасброска эффекта не посчиталась: его не бросали, и «провалом»
      // это не считается — эффект не ложится и не бьёт, а человек видит почему
      const unresolvedDc = findUnresolvedApplySaveDc(effect, spellSaveDC);

      if (unresolvedDc) {
        warnUnresolvedSaveDc(
          spell.name,
          unresolvedDc,
          UNRESOLVED_SAVE_DC_LABELS.effectSkippedSuffix,
        );

        continue;
      }

      const joinsActionSave = usesActionSave(effect, spell);

      const effectSave = joinsActionSave
        ? landingSave
        : effectSaves.get(effect.id);

      const effectSaveDc =
        joinsActionSave || !effect.applySave
          ? spellSaveDC
          : resolveEffectSaveDc(effect.applySave.dc, spellSaveDC);

      const application = resolveEffectApplication(effect, {
        landed,
        applySaveSucceeded: effectSave?.passed,
        failThresholdMissed: missesSaveFailThreshold(
          effect.applySave,
          effectSave,
          effectSaveDc,
        ),
        targetFlags,
        againstMagic: isMagicRoll(spell) || isMagicalEffect(effect),
      });

      if (
        effect.damageParts
        && effect.damageParts.length > 0
        && application.damageMultiplier > 0
      ) {
        damageRolls.push(
          rollTargetEffectDamage(
            entity,
            effect.damageParts,
            application.damageMultiplier,
            input.damageDealt === true,
            effect.name,
          ),
        );
      }

      if (!application.applyEffect) {
        continue;
      }

      // Чисто-урон эффекты (без состояния и без модификаторов) не «висят» на
      // цели — они только наносят урон (напр. яд за спасбросок). Но эффект с
      // периодикой (DoT/повторный спас) обязан остаться на цели, чтобы тикать.
      if (!hasLastingEffectPayload(effect)) {
        continue;
      }

      if (!isEffectBlockedByImmunity(effect, immunities)) {
        // Наложивший и точная turn-длительность — в момент наложения: нужен
        // текущий ход энкаунтера
        landedEffects.push(
          stampEffectOnApply(stampSourceTurnSaveDc(effect, spellSaveDC), {
            carrierId: entity.id,
            sourceId: casterId,
            castId: resolveSpellCastId(casterId, spell),
            castLevel: resolveSpellCastLevel(casterId, spell),
          }),
        );
      }
    }

    // Срок формулой и «Сохранённый бросок» считаются до наложения — вместе с
    // уроном
    const [stamped, damages] = await Promise.all([
      rollApplyTimeFormulas(landedEffects),
      Promise.all(damageRolls),
    ]);

    return {
      effects: stamped.effects,
      bonusDamage: damages.reduce((sum, rolled) => sum + rolled.damage, 0),
      defenseOutcome:
        damages.findLast((rolled) => rolled.outcome !== 'normal')?.outcome
        ?? 'normal',
      damageLines: damages.flatMap((rolled) => rolled.lines),
      ...pickServerRollIds(stamped.rolls),
    };
  }

  return {
    collectTargetEffects,
    resolveEffectSaves,
    rollEffectSaves,
  };
}
