/**
 * Навыки существа, как их показывает статблок: только те, которыми оно
 * владеет, и заведённые вручную. Один расчёт на лист существа и карточку у
 * фишки — иначе одно существо показывало бы разные числа.
 */

import type { ResolvedActorStats } from './activeEffectTypes.js';
import type { DnDCreature } from './dndEntities.js';
import type { AbilityType, SkillType } from './rulesConcepts.js';
import type { ProficiencyLevel } from './types.js';

import {
  getActorAbilityModifiers,
  getCreatureProficiencyBonus,
  getProficiencyContribution,
  isProficiencyLevel,
} from './calculations.js';
import { SKILLS_LIST } from './consts.js';
import { getCustomBonusesValue } from './customBonuses.js';
import {
  getCustomSkillValue,
  getSkillSetting,
  getSkillSettingAbility,
  PASSIVE_SKILL_BASE,
} from './skills.js';

/** Навык существа: итог и всё, чем катится его проверка */
export interface CreatureSkillEntry {
  /** Ключ списка: у навыка правил — его ключ, у своего — id записи */
  id: string;
  /** Название навыка: им подписан бросок */
  name: string;
  /** Итог навыка — он же модификатор броска */
  modifier: number;
  /** Характеристика расчёта: по ней читаются флаги проверки */
  ability: AbilityType;
  /** Ключ навыка правил; не задан — навык заведён вручную */
  key?: SkillType;
}

/**
 * Уровень владения навыком правил.
 *
 * @param creature - существо
 * @param skillKey - ключ навыка
 * @returns уровень владения; испорченное значение записи — «нет владения»
 */
export function getCreatureSkillLevel(
  creature: DnDCreature,
  skillKey: SkillType,
): ProficiencyLevel {
  const rawLevel = creature.system.skills[skillKey];

  return isProficiencyLevel(rawLevel) ? rawLevel : 'none';
}

/**
 * Итог навыка правил. Берётся из итоговых чисел листа: там уже учтены и
 * поправки расчёта, и активные эффекты. Пока их нет — расчёт по записи, иначе
 * числа мигали бы нулями.
 *
 * @param creature - существо
 * @param skillKey - ключ навыка
 * @param stats - итоговые числа листа, если они посчитаны
 * @returns модификатор проверки навыка
 */
export function getCreatureSkillModifier(
  creature: DnDCreature,
  skillKey: SkillType,
  stats?: ResolvedActorStats,
): number {
  if (stats) {
    return stats.skills[skillKey];
  }

  const setting = getSkillSetting(creature.system.skillSettings, skillKey);
  const abilityMods = getActorAbilityModifiers(creature);
  const proficiencyBonus = getCreatureProficiencyBonus(creature);

  return (
    abilityMods[getSkillSettingAbility(setting, skillKey)]
    + getProficiencyContribution(
      proficiencyBonus,
      getCreatureSkillLevel(creature, skillKey),
    )
    + getCustomBonusesValue({ abilityMods, proficiencyBonus }, setting.bonuses)
  );
}

/**
 * Навыки существа по алфавиту: те, которыми оно владеет, и все заведённые
 * вручную — их в правилах нет, и отмечать их владением незачем.
 *
 * @param creature - существо
 * @param stats - итоговые числа листа, если они посчитаны
 * @returns навыки статблока
 */
export function listCreatureSkills(
  creature: DnDCreature,
  stats?: ResolvedActorStats,
): CreatureSkillEntry[] {
  const settings = creature.system.skillSettings;

  const bonusContext = {
    abilityMods: stats?.abilityMods ?? getActorAbilityModifiers(creature),
    proficiencyBonus: getCreatureProficiencyBonus(creature, stats),
  };

  const ruleSkills = SKILLS_LIST.filter(
    (skill) => getCreatureSkillLevel(creature, skill.key) !== 'none',
  ).map((skill): CreatureSkillEntry => ({
    id: skill.key,
    name: skill.label,
    modifier: getCreatureSkillModifier(creature, skill.key, stats),
    ability: getSkillSettingAbility(
      getSkillSetting(settings, skill.key),
      skill.key,
    ),
    key: skill.key,
  }));

  const customSkills = (settings?.custom ?? []).map(
    (skill): CreatureSkillEntry => ({
      id: skill.id,
      name: skill.name,
      modifier: getCustomSkillValue(bonusContext, skill),
      ability: skill.ability,
    }),
  );

  return [...ruleSkills, ...customSkills].sort((first, second) =>
    first.name.localeCompare(second.name),
  );
}

/**
 * Пассивная Внимательность: основа плюс значение навыка — того же, что стоит в
 * списке навыков.
 *
 * @param creature - существо
 * @param stats - итоговые числа листа, если они посчитаны
 * @returns пассивное значение
 */
export function getCreaturePassivePerception(
  creature: DnDCreature,
  stats?: ResolvedActorStats,
): number {
  return (
    PASSIVE_SKILL_BASE + getCreatureSkillModifier(creature, 'perception', stats)
  );
}
