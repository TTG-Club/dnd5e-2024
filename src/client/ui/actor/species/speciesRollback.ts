/**
 * Откат вида с листа персонажа: снятие всего, что вид выдал (владения,
 * особенности, выданные заклинания, эффект защит, ресурсы, тёмное зрение).
 *
 * Живёт отдельно от мастера настройки, потому что нужен ДВАЖДЫ: мастер
 * откатывает прежний вид перед применением нового, а лист — при удалении вида
 * без замены. Раньше эта логика была вшита внутрь `buildUpdates` мастера и
 * второму сценарию была недоступна.
 *
 * @module ui/actor/species/speciesRollback
 */

import type {
  ActiveEffect,
  ActorSpeciesEntry,
  DnDActor,
  DnDProficiencies,
  Feature,
  SpeciesDefinition,
  Spell,
} from '@vtt/shared/system/dnd.js';

import type { AppliedFeatFeature } from '../feat/featApply';

import { removeItems } from '@vtt/shared';
import {
  collectSpeciesFeatDataSources,
  computeSpeciesDarkvision,
  CREATURE_SIZE_TO_TOKEN_SCALE,
  DEFAULT_ACTOR,
  getTotalLevel,
  isSkillType,
  removeFeatChoiceSelections,
  removeFeatDataProficiencies,
  removeGrantedSpellsByFeatureNames,
  removeSpeciesCounters,
} from '@vtt/shared/system/dnd.js';

import { removeFeatFromActor } from '../feat/featApply';

/**
 * Префикс стабильного id активного эффекта-защит, выданного видом. По нему
 * эффект прежнего вида снимается при смене/удалении вида, не задевая эффекты
 * из других источников (предметы/заклинания/состояния).
 */
export const SPECIES_DEFENSE_EFFECT_PREFIX = 'species-defenses:';

/**
 * Прежний префикс того же эффекта, когда вид давал только сопротивления. Снимаем
 * и его — в мирах, где он успел примениться, эффект иначе остался бы навсегда.
 */
export const SPECIES_LEGACY_RESISTANCE_EFFECT_PREFIX = 'species-resistance:';

/**
 * Префикс id эффекта, заявленного самим видом или его умением в компендиуме.
 *
 * Собственный id эффекта в записи вида не уникален на акторе: тот же эффект
 * может прийти с предмета или заклинания, а два вида подряд принесли бы копию
 * друг друга. Префикс с ключом вида делает id своим и позволяет снять ровно
 * эффекты вида при его смене.
 */
export const SPECIES_OWN_EFFECT_PREFIX = 'species-effect:';

/**
 * Префикс id и провенанса синтетического эффекта даров `featData` вида: по
 * блоку на источник (запись, подвид, особенность). Тот же префикс идёт в
 * `originId` через `buildFeatGrantEffect` — эффект снимается при смене и
 * удалении вида вместе с остальными видовыми.
 */
export const SPECIES_GRANT_EFFECT_PREFIX = 'species-grant:';

/**
 * Проверяет, принадлежит ли эффект защитам, выданным видом (текущий или старый
 * префикс id).
 *
 * @param effect - активный эффект актёра
 */
export function isSpeciesDefenseEffect(effect: ActiveEffect): boolean {
  return (
    effect.id.startsWith(SPECIES_DEFENSE_EFFECT_PREFIX)
    || effect.id.startsWith(SPECIES_LEGACY_RESISTANCE_EFFECT_PREFIX)
  );
}

/**
 * Проверяет, поставлен ли эффект видом: и сведённые защиты, и то, что вид или
 * его умение заявили эффектом в компендиуме.
 *
 * @param effect - активный эффект актёра
 */
export function isSpeciesProvidedEffect(effect: ActiveEffect): boolean {
  return (
    isSpeciesDefenseEffect(effect)
    || effect.id.startsWith(SPECIES_OWN_EFFECT_PREFIX)
    || effect.id.startsWith(SPECIES_GRANT_EFFECT_PREFIX)
  );
}

/**
 * Снимает владения, выданные прежним видом: и фиксированные позиции гранта, и
 * то, что игрок выбрал сам (`grantChoices` записи вида).
 *
 * Возвращает НОВЫЙ объект владений — исходный не меняется.
 *
 * @param proficiencies - текущие владения актёра
 * @param previousSpecies - запись прежнего вида на листе
 * @param previousSpeciesDef - определение прежнего вида (нужно ради
 * фиксированных позиций гранта; без него откатить нечего)
 * @param previousSubspeciesDef - определение прежнего подвида-записи; пусто —
 * подвид не выбирался либо запись не нашлась
 * @param totalLevel - суммарный уровень персонажа: по нему собираются активные
 * источники `featData` — те же, что применял мастер
 */
export function rollbackSpeciesProficiencies(
  proficiencies: DnDProficiencies,
  previousSpecies: ActorSpeciesEntry | null | undefined,
  previousSpeciesDef: SpeciesDefinition | null | undefined,
  previousSubspeciesDef: SpeciesDefinition | null | undefined,
  totalLevel: number,
): DnDProficiencies {
  const skills = { ...proficiencies.skills };
  const weapons = [...proficiencies.weapons];
  const armor = [...proficiencies.armor];
  const tools = [...proficiencies.tools];
  const languages = [...proficiencies.languages];
  const savingThrows = [...proficiencies.savingThrows];

  if (previousSpecies && previousSpeciesDef) {
    (previousSpeciesDef.grants ?? []).forEach((grant, grantIndex) => {
      const previousUserChoices =
        previousSpecies.grantChoices[grantIndex] || [];

      if (grant.type === 'skillProficiency') {
        for (const choice of previousUserChoices) {
          if (isSkillType(choice)) {
            Reflect.deleteProperty(skills, choice);
          }
        }
      } else if (grant.type === 'weaponProficiency') {
        removeItems(weapons, grant.items ?? []);
        removeItems(weapons, previousUserChoices);
      } else if (grant.type === 'armorProficiency') {
        removeItems(armor, grant.items ?? []);
        removeItems(armor, previousUserChoices);
      } else if (grant.type === 'toolProficiency') {
        removeItems(tools, grant.items ?? []);
        removeItems(tools, previousUserChoices);
      } else if (grant.type === 'language') {
        removeItems(languages, grant.items ?? []);
        removeItems(languages, previousUserChoices);
      } else if (grant.type === 'savingThrowProficiency') {
        removeItems(savingThrows, grant.abilities);
      }
    });
  }

  // Все списки — копиями: откат даров ниже и мастер вида дописывают в них и
  // вычёркивают из них, а исходные массивы принадлежат листу хоста
  const rolledBack: DnDProficiencies = {
    ...proficiencies,
    skills,
    weapons,
    weaponMasteries: [...(proficiencies.weaponMasteries ?? [])],
    masteryProperties: [...(proficiencies.masteryProperties ?? [])],
    armor,
    tools,
    languages,
    savingThrows,
  };

  // Дары featData: снимаем безусловные владения и ответы игрока по тем же
  // источникам, что применял мастер (запись + подвид + активные особенности)
  if (previousSpecies && previousSpeciesDef) {
    const sources = collectSpeciesFeatDataSources(
      previousSpeciesDef,
      totalLevel,
      Object.values(previousSpecies.featureChoices ?? {}),
      previousSubspeciesDef,
    );

    for (const source of sources) {
      removeFeatDataProficiencies(rolledBack, source.featData);

      removeFeatChoiceSelections(
        rolledBack,
        source.featData,
        previousSpecies.featDataChoices?.[source.sourceKey],
      );
    }
  }

  return rolledBack;
}

/**
 * Собирает названия всех особенностей вида — своих и особенностей подвидов.
 * По этим именам ищутся заклинания, выданные видом (`grantedBy` заклинания).
 *
 * Подвиды берём ВСЕ, а не только выбранный: при откате важно снять всё, что
 * могло быть выдано, а имена особенностей внутри одного вида уникальны.
 *
 * @param definition - определение вида
 * @param subspecies - запись-подвид; пусто — подвид не выбирался
 */
export function collectSpeciesFeatureNames(
  definition: SpeciesDefinition,
  subspecies?: SpeciesDefinition | null,
): string[] {
  const names: string[] = [];

  for (const feature of definition.features) {
    names.push(feature.name);

    for (const choice of feature.choices ?? []) {
      for (const choiceFeature of choice.features ?? []) {
        names.push(choiceFeature.name);
      }
    }
  }

  for (const feature of subspecies?.features ?? []) {
    names.push(feature.name);
  }

  return names;
}

/**
 * Убирает с листа особенности, выданные видом.
 *
 * @param features - особенности актёра
 */
export function rollbackSpeciesFeatures(
  features: ReadonlyArray<Feature>,
): Feature[] {
  return features.filter((feature) => feature.featureType !== 'species');
}

/**
 * Выдана ли особенность видом как черта — по метке `grantedBySpeciesKey`.
 *
 * Гардом, а не приведением типа: базовый `Feature` о дарах черты не знает, и
 * утверждать за него, что перед нами применённая черта, нечем — метка и есть
 * единственное доказательство.
 *
 * @param feature - особенность листа
 */
function isSpeciesGrantedFeat(feature: Feature): feature is AppliedFeatFeature {
  return (
    'grantedBySpeciesKey' in feature && Boolean(feature.grantedBySpeciesKey)
  );
}

/**
 * Снимает с листа черты, выданные видом (выбором дара вроде «Универсальности»
 * человека либо перечнем выдаваемых черт), вместе со ВСЕМИ их дарами: владения,
 * заклинания, эффекты, ресурсы.
 *
 * Отдельно от {@link rollbackSpeciesFeatures}: выданная черта остаётся обычной
 * чертой (`featureType: 'feat'`) со своим провенансом, и по типу особенности её
 * не отличить от черты, взятой игроком, — связь с видом держит метка
 * `grantedBySpeciesKey`. Снимается она тем же кодом, что и черта, удалённая с
 * листа вручную, иначе на персонаже остались бы владения и эффекты от вида,
 * которого у него уже нет.
 *
 * @param actor - актёр, с которого снимается вид
 * @returns актёр без выданных видом черт; черт не было — тот же объект
 */
export function rollbackSpeciesGrantedFeats(actor: DnDActor): DnDActor {
  const granted = actor.features.filter(isSpeciesGrantedFeat);

  if (granted.length === 0) {
    return actor;
  }

  let current = actor;

  for (const feature of granted) {
    const removed = removeFeatFromActor(current, feature);

    current = {
      ...current,
      features: removed.features,
      spells: removed.spells,
      activeEffects: removed.activeEffects,
      system: {
        ...current.system,
        proficiencies: removed.proficiencies,
        classCounters: removed.classCounters,
      },
    };
  }

  return current;
}

/**
 * Убирает заклинания, выданные особенностями прежнего вида.
 *
 * @param spells - заклинания актёра
 * @param previousSpeciesDef - определение прежнего вида
 * @param previousSubspeciesDef - определение прежнего подвида-записи
 */
export function rollbackSpeciesGrantedSpells(
  spells: ReadonlyArray<Spell>,
  previousSpeciesDef: SpeciesDefinition | null | undefined,
  previousSubspeciesDef?: SpeciesDefinition | null,
): Spell[] {
  if (!previousSpeciesDef) {
    return [...spells];
  }

  return removeGrantedSpellsByFeatureNames(
    [...spells],
    collectSpeciesFeatureNames(previousSpeciesDef, previousSubspeciesDef),
  );
}

/**
 * Собирает настройки токена без вклада вида: масштаб возвращается к базовому
 * размеру, тёмное зрение обнуляется ТОЛЬКО если оно совпадает с вкладом
 * снимаемого вида — иначе затёрли бы значение из другого источника
 * (класс/предмет/ручная правка). Полного учёта источников нет (нет
 * провенанса) — то же известное ограничение, что и при замене вида.
 *
 * @param actor - актёр, с которого снимается вид
 * @param previousSpeciesDef - определение снимаемого вида
 * @param previousSubspeciesDef - определение снимаемого подвида-записи
 * @returns новые настройки токена — исходные не меняются
 */
function buildTokenWithoutSpecies(
  actor: DnDActor,
  previousSpeciesDef: SpeciesDefinition | null | undefined,
  previousSubspeciesDef: SpeciesDefinition | null | undefined,
): DnDActor['token'] {
  const token = actor.token ?? {};
  const scale = CREATURE_SIZE_TO_TOKEN_SCALE[DEFAULT_ACTOR.system.size];
  const previousSpecies = actor.system.species;
  const vision = token.vision;

  if (!previousSpecies || !previousSpeciesDef || !vision) {
    return { ...token, scale };
  }

  const previousDarkvision = computeSpeciesDarkvision(
    previousSpeciesDef,
    getTotalLevel(actor.system.classes),
    Object.values(previousSpecies.featureChoices),
    previousSubspeciesDef,
  );

  if (vision.darkvision !== previousDarkvision) {
    return { ...token, scale };
  }

  return { ...token, scale, vision: { ...vision, darkvision: 0 } };
}

/**
 * Собирает обновления актёра для ПОЛНОГО удаления вида: персонаж остаётся
 * вовсе без вида, все его дары сняты.
 *
 * Стартовое снаряжение и прочие разовые дары не изымаются — их не изымает и
 * замена вида; предмет, попавший в инвентарь, считается принадлежащим игроку.
 *
 * @param actor - актёр, с которого снимается вид
 * @param previousSpeciesDef - определение снимаемого вида. Без него владения
 * откатить нечем (определение могло исчезнуть вместе с паком компендиума) —
 * снимаем всё остальное, а владения остаются на листе
 * @param previousSubspeciesDef - определение снимаемого подвида-записи; пусто —
 * подвид не выбирался либо запись не нашлась
 */
export function buildSpeciesRemovalUpdates(
  actor: DnDActor,
  previousSpeciesDef: SpeciesDefinition | null | undefined,
  previousSubspeciesDef?: SpeciesDefinition | null,
): {
  systemUpdates: Partial<DnDActor['system']>;
  rootUpdates: Partial<DnDActor>;
} {
  const previousSpecies = actor.system.species;

  // Черты, выданные видом, снимаются ПЕРВЫМИ: остальной откат считается уже от
  // листа без них — иначе выданные чертой владения и эффекты остались бы на
  // персонаже, у которого вида больше нет
  const cleaned = rollbackSpeciesGrantedFeats(actor);

  const systemUpdates: Partial<DnDActor['system']> = {
    species: null,
    size: DEFAULT_ACTOR.system.size,
    movement: { ...DEFAULT_ACTOR.system.movement },
    proficiencies: rollbackSpeciesProficiencies(
      cleaned.system.proficiencies,
      previousSpecies,
      previousSpeciesDef,
      previousSubspeciesDef,
      getTotalLevel(cleaned.system.classes),
    ),
    // Ресурсы вида снимаются по метке владельца, а не по определению вида:
    // запись могла уехать вместе с паком, а ресурс без вида всё равно лишний
    classCounters: removeSpeciesCounters(cleaned.system.classCounters),
  };

  const rootUpdates: Partial<DnDActor> = {
    token: buildTokenWithoutSpecies(
      cleaned,
      previousSpeciesDef,
      previousSubspeciesDef ?? null,
    ),
    features: rollbackSpeciesFeatures(cleaned.features),
    activeEffects: cleaned.activeEffects.filter(
      (effect) => !isSpeciesProvidedEffect(effect),
    ),
    spells: rollbackSpeciesGrantedSpells(
      cleaned.spells,
      previousSpeciesDef,
      previousSubspeciesDef,
    ),
  };

  return { systemUpdates, rootUpdates };
}
