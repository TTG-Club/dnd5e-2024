/**
 * Залп снарядов заклинания: «Волшебная стрела», «Палящий луч».
 *
 * Кубики залпа выпадают раньше, чем потрачена ячейка: окно каста сначала
 * составляет план — кто, сколько снарядов и против какого КД, — бросает по нему
 * всё на сервере и только потом платит и применяет. Сервер отказал — цели
 * остаются назначенными, выпавшее помнит окно, и повтор продолжает с того же
 * места. Применяет выпавшее `useSpellResolution`.
 *
 * @module client/composables/projectileVolley
 */

import type { DiceRollData } from '@vtt/shared';
import type {
  AttackResult,
  AttackRollMode,
  DnDSceneEntity,
  GrantedCover,
  Spell,
} from '@vtt/shared/system/dnd.js';

import type { CoverChoice } from '../ui/actor/diceRollTypes';
import type { FormulaRoller } from './serverRolls';
import type {
  RolledSpellDamagePart,
  SpellDamagePartInput,
} from './spellResolutionShared';

import { useProjectileStore } from '@/stores/projectileStore';
import { useWorldStore } from '@/stores/worldStore';
import {
  buildAttackFormula,
  collectActiveEffects,
  evaluateDefensiveACBonus,
  getCoverBonus,
  getNaturalD20Roll,
  isDndSceneEntity,
  listPartDamageTypeChoices,
  resolveActorStats,
  resolveAttackRoll,
  resolveCriticalDamageFormula,
  settleDamageTypeChoices,
  spellIsHealing,
  toRollerFormula,
} from '@vtt/shared/system/dnd.js';

import { listAttackResolutionEntities } from './attackRollSnapshot';
import { rollDamageTypeChoices } from './damageTypeChoice';
import { resolveAttackCover, resolveClientSceneCover } from './sceneCover';
import { settleCoverChoice } from './useAttackCover';

/**
 * Броски атаки залпа, какими их видит окно каста: режим и модификатор — общие
 * на серию, попадание у каждого снаряда своё.
 */
export interface ProjectileAttackSetup {
  /** Итоговый модификатор атаки заклинанием (включая доп. бонус из модалки) */
  attackModifier: number;
  /** Режим бросков атаки — общий для всех снарядов серии */
  rollMode: AttackRollMode;
  /** Бонусы по назначенным токенам, зафиксированные до расхода эффектов; каждый луч бросает их заново. */
  bonusDiceFormulasByTarget: ReadonlyMap<string, readonly string[]>;
  /** Укрытие из окна броска: у каждой цели по карте либо выбранное на всех */
  coverChoice?: CoverChoice;
}

/** Что нужно, чтобы составить план залпа */
export interface ProjectileVolleyInput {
  spell: Spell;
  /** Заклинатель: от него считается укрытие целей */
  casterId: string;
  /** Урон одного снаряда с подставленными числами; пусто — урона нет */
  damageFormula: string;
  /** Бонус-части урона от эффектов заклинателя */
  bonusDamageParts: readonly SpellDamagePartInput[];
  /**
   * Атакующие снаряды: на каждый — бросок попадания. Нет — попадают сами
   * («Волшебная стрела»)
   */
  attack?: ProjectileAttackSetup & {
    /** Тип атаки для условных бонусов к AC цели (напр. +2 КД от дальнобойных) */
    attackType: 'melee' | 'ranged';
  };
}

/** Бросок попадания одного снаряда: чем и против чего */
interface ProjectileAim {
  attackFormula: string;
  attackModifier: number;
  targetAc: number;
  targetFlags: ReadonlySet<string>;
  /** Укрытие цели, уже учтённое в её КД */
  cover: GrantedCover | undefined;
}

/** Цель залпа */
interface PlannedTarget {
  entity: DnDSceneEntity;
  /** Снарядов в неё */
  count: number;
  /** Нет — снаряды попадают сами */
  aim?: ProjectileAim;
}

/** Залп до кубиков: состав на момент нажатия «Бросить» */
export interface ProjectileVolleyPlan {
  /** Снаряды атакуют: у каждого свой бросок попадания */
  isAttack: boolean;
  damageFormula: string;
  bonusParts: readonly SpellDamagePartInput[];
  targets: PlannedTarget[];
}

/** Бросок попадания снаряда и его исход */
export interface ProjectileShotAttack {
  formula: string;
  rollData: DiceRollData;
  result: AttackResult;
  cover: GrantedCover | undefined;
}

/** Один снаряд после кубиков */
export interface ProjectileShot {
  /** Бросок попадания; нет — попал сам */
  attack?: ProjectileShotAttack;
  /** Урон; нет — промах или у заклинания нет урона */
  damage?: { formula: string; rollData: DiceRollData };
  /** Бонус-части урона этого попадания */
  bonusParts: RolledSpellDamagePart[];
}

/** Залп, чьи кубики выпали: осталось применить */
export interface ProjectileVolley {
  /** Снаряды атакуют: у каждого свой бросок попадания */
  isAttack: boolean;
  damageFormula: string;
  targets: { entity: DnDSceneEntity; shots: ProjectileShot[] }[];
  /** Бонус-части с решённым типом урона */
  bonusParts: SpellDamagePartInput[];
  /**
   * Бонус-части, брошенные один раз на залп: у снарядов без броска попадания
   * они достаются каждой задетой цели, сколько бы снарядов в неё ни летело
   */
  sharedBonusParts: RolledSpellDamagePart[];
  /** Кубики урона — для показа одной анимацией */
  damageRolls: DiceRollData[];
  /** Все кубики, которых нет в карточках попаданий, — для отметок в сводке */
  summaryRolls: DiceRollData[];
}

/**
 * Бросок попадания по цели: КД с условными защитными бонусами (напр. +2 КД
 * от дальнобойных) и укрытием, флаги (иммунитет к критам).
 *
 * @param input - заклинание, заклинатель и бросок атаки
 * @param entity - цель
 * @param tokenId - её фишка
 * @param sceneCover - стены и фишки сцены; нет — укрытие не считается
 * @returns бросок; снаряды попадают сами — `undefined`
 */
function aimAt(
  input: ProjectileVolleyInput,
  entity: DnDSceneEntity,
  tokenId: string,
  sceneCover: ReturnType<typeof resolveClientSceneCover>,
): ProjectileAim | undefined {
  const { spell, casterId, attack } = input;

  if (!attack) {
    return undefined;
  }

  const targetStats = resolveActorStats(entity);

  const targetCover = resolveAttackCover(
    {
      attackerId: casterId,
      attackType: 'spell',
      target: { entityId: entity.id, tokenId },
      ignoresCover: spell.ignoresCover,
    },
    sceneCover,
  );

  const cover = sceneCover
    ? settleCoverChoice(
        attack.coverChoice ?? 'auto',
        targetCover.degree,
        targetCover.ignored,
      )
    : undefined;

  return {
    attackFormula: buildAttackFormula(
      attack.attackModifier,
      attack.rollMode,
      attack.bonusDiceFormulasByTarget.get(tokenId) ?? [],
    ),
    attackModifier: attack.attackModifier,
    targetAc:
      targetStats.armorClass
      + evaluateDefensiveACBonus(collectActiveEffects(entity), {
        attackType: attack.attackType,
      })
      + getCoverBonus(cover),
    targetFlags: targetStats.activeFlags,
    cover,
  };
}

/**
 * Составляет план залпа по назначенным сейчас целям. Назначение не трогает: его
 * снимает применение.
 *
 * @param input - заклинание, формулы и бросок атаки
 * @returns план; `null` — целей не назначено
 */
export function planProjectileVolley(
  input: ProjectileVolleyInput,
): ProjectileVolleyPlan | null {
  const { spell, damageFormula, attack } = input;
  const projectileStore = useProjectileStore();
  const scene = useWorldStore().currentScene;

  if (
    !projectileStore.isActive
    || projectileStore.assignedTargets.size === 0
    || !scene
  ) {
    return null;
  }

  const entities = listAttackResolutionEntities(undefined);

  // Стены и фишки готовятся один раз на весь залп
  const sceneCover = attack ? resolveClientSceneCover() : undefined;

  const targets = [...projectileStore.assignedTargets].flatMap(
    ([tokenId, count]): PlannedTarget[] => {
      const sceneToken = scene.tokens.find((token) => token.id === tokenId);

      const entity = entities.find(
        (candidate) => candidate.id === sceneToken?.actorId,
      );

      // Цель без данных системы пропускается: считать по ней нечего
      if (!entity || !isDndSceneEntity(entity)) {
        return [];
      }

      const aim = aimAt(input, entity, tokenId, sceneCover);

      return [{ entity, count, ...(aim ? { aim } : {}) }];
    },
  );

  // К лечащим заклинаниям бонус-урон не применяется, а без целей его некому
  // нанести
  const dealsBonusDamage = targets.length > 0 && !spellIsHealing(spell);

  return {
    isAttack: attack !== undefined,
    damageFormula,
    bonusParts: dealsBonusDamage ? input.bonusDamageParts : [],
    targets,
  };
}

/**
 * Брошенная бонус-часть урона для применения к цели.
 *
 * @param part - бонус-часть с решённым типом
 * @param formula - брошенная формула
 * @param rollData - бросок
 * @returns брошенная часть
 */
function buildRolledBonusPart(
  part: SpellDamagePartInput,
  formula: string,
  rollData: DiceRollData,
): RolledSpellDamagePart {
  return {
    amount: rollData.total,
    formula,
    values: rollData.dice.flatMap((group) => group.values),
    type: part.type,
    isHealing: false,
    target: 'selected',
    requiresDamage: false,
    targetGate: part.targetGate,
    targetTypeGate: part.targetTypeGate,
    targetStatusGate: part.targetStatusGate,
  };
}

/**
 * Бросает типы урона бонус-частей. Тип на выбор здесь не спросить (окно
 * спрашивает только о типах самого заклинания) — он выпадает, но часть не
 * остаётся без типа.
 *
 * @param parts - бонус-части
 * @param roll - бросок формулы
 * @returns части с решённым типом и кости типов
 */
async function rollBonusPartTypes(
  parts: readonly SpellDamagePartInput[],
  roll: FormulaRoller,
): Promise<{ parts: SpellDamagePartInput[]; rolls: DiceRollData[] }> {
  const types = await rollDamageTypeChoices(
    listPartDamageTypeChoices(parts),
    roll,
  );

  return {
    parts: settleDamageTypeChoices(parts, types.picks),
    rolls: types.rolls,
  };
}

/** Снаряд, чьё попадание уже известно, а урон ещё не брошен */
interface AimedShot {
  attack?: ProjectileShotAttack;
  /** Формула урона; крит удваивает кости только этого снаряда */
  damageFormula?: string;
  /** Формулы бонус-частей этого попадания, в порядке частей */
  bonusFormulas: string[];
}

/**
 * Снаряд с броском попадания: исход и формулы его урона.
 *
 * @param aim - чем и против чего бросали
 * @param rollData - выпавшее попадание
 * @param damageFormula - урон одного снаряда
 * @param bonusParts - бонус-части урона
 * @returns снаряд
 */
function resolveAimedShot(
  aim: ProjectileAim,
  rollData: DiceRollData,
  damageFormula: string,
  bonusParts: readonly SpellDamagePartInput[],
): AimedShot {
  const result = resolveAttackRoll({
    total: rollData.total,
    attackModifier: aim.attackModifier,
    naturalRoll: getNaturalD20Roll(rollData),
    targetAc: aim.targetAc,
    targetFlags: aim.targetFlags,
  });

  const { isHit, isCriticalHit } = result;

  return {
    attack: {
      formula: aim.attackFormula,
      rollData,
      result,
      cover: aim.cover,
    },
    ...(isHit && damageFormula
      ? {
          damageFormula: resolveCriticalDamageFormula(
            damageFormula,
            isCriticalHit,
          ),
        }
      : {}),
    // Бонус-части эффектов — отдельный бросок на каждое попадание. Вычет из
    // урона крит не удваивает: это не кости урона
    bonusFormulas: isHit
      ? bonusParts.map((part) =>
          resolveCriticalDamageFormula(part.formula, isCriticalHit),
        )
      : [],
  };
}

/**
 * Бросает залп с попаданиями: сначала все попадания, затем урон попавших —
 * одной просьбой.
 *
 * @param plan - залп
 * @param roll - бросок формулы
 * @returns выпавшее
 */
async function rollAttackVolley(
  plan: ProjectileVolleyPlan,
  roll: FormulaRoller,
): Promise<ProjectileVolley> {
  const aims = plan.targets.flatMap(({ aim, count }) =>
    aim ? Array.from({ length: count }, () => aim) : [],
  );

  const [bonusTypes, attackRolls] = await Promise.all([
    rollBonusPartTypes(plan.bonusParts, roll),
    Promise.all(aims.map((aim) => roll(aim.attackFormula))),
  ]);

  const aimedShots = aims.map((aim, index) =>
    resolveAimedShot(
      aim,
      attackRolls[index],
      plan.damageFormula,
      bonusTypes.parts,
    ),
  );

  const [damageRolls, bonusRolls] = await Promise.all([
    Promise.all(
      aimedShots.map((shot) =>
        shot.damageFormula ? roll(shot.damageFormula) : undefined,
      ),
    ),
    Promise.all(
      aimedShots.map((shot) =>
        Promise.all(
          shot.bonusFormulas.map((formula) => roll(toRollerFormula(formula))),
        ),
      ),
    ),
  ]);

  const shots = aimedShots.map(
    ({ attack, damageFormula, bonusFormulas }, index): ProjectileShot => {
      const damageRoll = damageRolls[index];

      return {
        ...(attack ? { attack } : {}),
        ...(damageFormula && damageRoll
          ? { damage: { formula: damageFormula, rollData: damageRoll } }
          : {}),
        bonusParts: bonusRolls[index].map((bonusRoll, partIndex) =>
          buildRolledBonusPart(
            bonusTypes.parts[partIndex],
            bonusFormulas[partIndex],
            bonusRoll,
          ),
        ),
      };
    },
  );

  const rolledDamage = [
    ...damageRolls.filter((damageRoll) => damageRoll !== undefined),
    ...bonusRolls.flat(),
  ];

  let nextShot = 0;

  return {
    isAttack: true,
    damageFormula: plan.damageFormula,
    targets: plan.targets.map(({ entity, count }) => {
      const firstShot = nextShot;

      nextShot += count;

      return { entity, shots: shots.slice(firstShot, nextShot) };
    }),
    bonusParts: bonusTypes.parts,
    sharedBonusParts: [],
    damageRolls: rolledDamage,
    summaryRolls: [...rolledDamage, ...bonusTypes.rolls],
  };
}

/**
 * Бросает залп без попаданий: урон каждого снаряда и бонус-части — один раз на
 * залп, всё одной просьбой.
 *
 * @param plan - залп
 * @param roll - бросок формулы
 * @returns выпавшее
 */
async function rollAutoHitVolley(
  plan: ProjectileVolleyPlan,
  roll: FormulaRoller,
): Promise<ProjectileVolley> {
  const { damageFormula, bonusParts, targets } = plan;

  const [bonusTypes, bonusRolls, targetRolls] = await Promise.all([
    rollBonusPartTypes(bonusParts, roll),
    Promise.all(bonusParts.map((part) => roll(toRollerFormula(part.formula)))),
    Promise.all(
      targets.map(({ count }) =>
        Promise.all(
          Array.from({ length: damageFormula ? count : 0 }, () =>
            roll(damageFormula),
          ),
        ),
      ),
    ),
  ]);

  const damageRolls = [...targetRolls.flat(), ...bonusRolls];

  return {
    isAttack: false,
    damageFormula,
    targets: targets.map(({ entity }, index) => ({
      entity,
      shots: targetRolls[index].map((rollData) => ({
        damage: { formula: damageFormula, rollData },
        bonusParts: [],
      })),
    })),
    bonusParts: bonusTypes.parts,
    sharedBonusParts: bonusTypes.parts.map((part, index) =>
      buildRolledBonusPart(part, part.formula, bonusRolls[index]),
    ),
    damageRolls,
    summaryRolls: [...damageRolls, ...bonusTypes.rolls],
  };
}

/**
 * Бросает все кубики залпа, ничего не применяя.
 *
 * @param plan - залп
 * @param roll - бросок формулы: после отказа отдаёт уже выпавшее
 * @returns выпавшее
 */
export function rollProjectileVolley(
  plan: ProjectileVolleyPlan,
  roll: FormulaRoller,
): Promise<ProjectileVolley> {
  return plan.isAttack
    ? rollAttackVolley(plan, roll)
    : rollAutoHitVolley(plan, roll);
}
