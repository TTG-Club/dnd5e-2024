/**
 * Сборка читаемой текстовой сводки «Что даёт черта» из её настроек
 * (`featData` + `activeEffects`).
 *
 * Описание черты остаётся чистой прозой; механические дары (владения, языки,
 * защиты, повышение характеристик, заклинания, предусловия) выводятся
 * отдельным авто-блоком Markdown в просмотре черты — чтобы мастер сразу видел,
 * как черта настроена, без ручного дублирования в описании.
 *
 * Активные эффекты сюда НЕ входят: у них своя вкладка «Эффекты» в просмотре, где
 * каждый эффект открывается карточкой с полным разбором. Строкой в сводке они
 * лишь дублировали бы её название.
 *
 * Логика системо-зависима (форма `FeatData` D&D 5e), поэтому живёт в системе и
 * вызывается Ядром через контракт `VttSystem.getFeatGrantsSummary`.
 *
 * @module system/dnd/featGrantsSummary
 */

import type { BackgroundDefinition } from './backgroundTypes.js';
import type { CounterRecovery } from './classTypes.js';
import type { DnDGameItem, Feature } from './dndEntities.js';
import type { FeatCounterDefinition, FeatData } from './featTypes.js';
import type { GrantedSpellRef } from './speciesTypes.js';
import type { WorldDistanceMeasure } from './worldDistance.js';

import { getConditionEntry } from './conditionTemplates.js';
import {
  ABILITY_LABELS,
  FEET_UNIT_LABEL,
  getLanguageLabel,
  isAbilityType,
  SKILLS_LABELS,
} from './consts.js';
import {
  DAMAGE_DEFENSE_KIND_LABELS,
  DAMAGE_TYPE_LABELS,
} from './damageConstants.js';
import { SENSE_LABELS } from './entitySenses.js';
import { listFeatDamageDefenseChoices } from './featChoices.js';
import { CLASS_FEATURE_NAMES } from './featPrerequisites.js';
import { toolProficiencyLabel } from './toolProficiency.js';
import { WEAPON_MASTERY_MAP } from './weaponMasteries.js';
import { weaponPropertyProficiencyLabel } from './weaponProficiency.js';
import { formatRulesFeetInWorld } from './worldDistance.js';

/** Подписи владения доспехами (нет в shared — компактно дублируем). */
const ARMOR_LABELS: Record<string, string> = {
  light: 'лёгкие доспехи',
  medium: 'средние доспехи',
  heavy: 'тяжёлые доспехи',
  shield: 'щиты',
};

/** Подписи владения оружием (нет в shared — компактно дублируем). */
const WEAPON_LABELS: Record<string, string> = {
  simple: 'простое оружие',
  martial: 'воинское оружие',
};

/** Подпись характеристики по ключу. */
function abilityLabel(ability: string): string {
  return isAbilityType(ability) ? ABILITY_LABELS[ability] : ability;
}

/** Строка повышения характеристик. */
function abilityScoreLine(featData: FeatData): string | null {
  const asi = featData.abilityScoreIncrease;

  if (!asi) {
    return null;
  }

  const parts: string[] = [];

  for (const [ability, bonus] of Object.entries(asi.fixed ?? {})) {
    if (bonus) {
      parts.push(`+${bonus} ${abilityLabel(ability)}`);
    }
  }

  if (asi.choice && asi.choice.count > 0) {
    const from =
      asi.choice.from && asi.choice.from.length > 0
        ? asi.choice.from.map(abilityLabel).join(' / ')
        : 'любая характеристика';

    const count = asi.choice.count > 1 ? `${asi.choice.count}× ` : '';

    parts.push(`+${asi.choice.amount} к ${count}${from} (на выбор)`);
  }

  // Предел показываем справкой: сам лист характеристики нигде не ограничивает, и
  // мастеру важно видеть, докуда черта поднимает — 20 у обычных, 30 у эпических даров
  if (parts.length > 0 && asi.upto) {
    parts.push(`не выше ${asi.upto}`);
  }

  return parts.length > 0 ? `- **Характеристики:** ${parts.join(', ')}` : null;
}

/** Строка владений. */
function proficiencyLine(featData: FeatData): string | null {
  const parts: string[] = [];

  if (featData.skillProficiencies?.length) {
    parts.push(
      featData.skillProficiencies
        .map((skill) => SKILLS_LABELS[skill] ?? skill)
        .join(', '),
    );
  }

  if (featData.savingThrowProficiencies?.length) {
    parts.push(
      `спасброски: ${featData.savingThrowProficiencies
        .map(abilityLabel)
        .join(', ')}`,
    );
  }

  if (featData.armorProficiencies?.length) {
    parts.push(
      featData.armorProficiencies
        .map((armor) => ARMOR_LABELS[armor] ?? armor)
        .join(', '),
    );
  }

  if (featData.weaponProficiencies?.length) {
    parts.push(
      featData.weaponProficiencies
        .map(
          (weapon) =>
            WEAPON_LABELS[weapon]
            ?? weaponPropertyProficiencyLabel(weapon)?.toLocaleLowerCase()
            ?? weapon,
        )
        .join(', '),
    );
  }

  if (featData.weaponMasteries?.length) {
    parts.push(
      `приёмы оружия: ${featData.weaponMasteries
        .map((weapon) => WEAPON_LABELS[weapon] ?? weapon)
        .join(', ')}`,
    );
  }

  if (featData.masteryProperties?.length) {
    parts.push(
      `приёмы: ${featData.masteryProperties
        .map((key) => WEAPON_MASTERY_MAP.get(key)?.name.ru ?? key)
        .join(', ')}`,
    );
  }

  if (featData.toolProficiencies?.length) {
    parts.push(
      featData.toolProficiencies
        .map((tool) => toolProficiencyLabel(tool))
        .join(', '),
    );
  }

  return parts.length > 0 ? `- **Владения:** ${parts.join('; ')}` : null;
}

/** Строка защит (от урона и состояний). */
function defenseLine(featData: FeatData): string | null {
  const parts: string[] = [];

  for (const defense of featData.damageDefenses ?? []) {
    const kind = DAMAGE_DEFENSE_KIND_LABELS[defense.kind].toLowerCase();

    parts.push(`${kind}: ${DAMAGE_TYPE_LABELS[defense.damageType]}`);
  }

  // Защита по выбору: тип урона называет игрок при взятии черты, поэтому в
  // сводке самой черты его нет — виден только исход
  for (const choice of listFeatDamageDefenseChoices(featData)) {
    const kind = DAMAGE_DEFENSE_KIND_LABELS[choice.kind].toLowerCase();

    parts.push(`${kind}: тип урона на выбор`);
  }

  for (const condition of featData.conditionImmunities ?? []) {
    const label = getConditionEntry(condition)?.nameRu ?? condition;

    parts.push(`иммунитет к состоянию «${label}»`);
  }

  return parts.length > 0 ? `- **Защиты:** ${parts.join(', ')}` : null;
}

/**
 * Строка расширения списка заклинаний класса — таблицы «Заклинания метки».
 *
 * Ступени показаны как есть, без учёта уровня персонажа: сводка описывает саму
 * черту, а что из неё уже открыто, видно по книге заклинаний листа. Количество
 * показано формулой источника по той же причине, что и максимум ресурса.
 */
function spellListLine(featData: FeatData): string | null {
  const groups = featData.spellList?.groups ?? [];

  if (groups.length === 0) {
    return null;
  }

  const parts = groups
    .filter((group) => group.spells?.length)
    .map((group) => {
      const names = group.spells.map((spell) => spell.name).join(', ');

      const conditions = [
        group.requiredLevel && group.requiredLevel > 1
          ? fromLevelLabel(group.requiredLevel)
          : null,
        group.count?.trim() ? `выбрать ${group.count.trim()}` : null,
      ].filter(Boolean);

      return conditions.length > 0
        ? `${names} (${conditions.join(', ')})`
        : names;
    });

  if (parts.length === 0) {
    return null;
  }

  const suffix = featData.spellList?.requiresSpellcasting
    ? ' — при наличии способности творить заклинания'
    : '';

  return `- **Список заклинаний класса:** ${parts.join('; ')}${suffix}`;
}

/** Подписи отката ресурса в сводке даров. */
const COUNTER_RECOVERY_SUMMARY: Record<CounterRecovery, string> = {
  'short': 'короткий отдых',
  'long': 'продолжительный отдых',
  'short-one': 'один заряд за короткий отдых, все за продолжительный',
};

/**
 * Строка ресурсов черты: название и способ восстановления. Максимум показан
 * формулой источника либо ступенями, а не числом: у «Удачливого» он равен бонусу
 * мастерства и зависит от уровня конкретного персонажа, а сводка описывает саму
 * черту.
 */
function countersLine(featData: FeatData): string | null {
  const counters = featData.counters ?? [];

  if (counters.length === 0) {
    return null;
  }

  const parts = counters.map(
    (counter) =>
      `${counter.name} (${counterMaxLine(counter)}${counterMinimumLine(counter.min)}, ${COUNTER_RECOVERY_SUMMARY[counter.recovery]})`,
  );

  return `- **Ресурсы:** ${parts.join('; ')}`;
}

/**
 * Максимум ресурса для сводки: ступени, если заданы, иначе формула.
 *
 * Ступени старше формулы — так их считает и лист, — поэтому показывать формулу
 * рядом с ними значило бы описать число, которое ни на что не влияет. Первая
 * ступень и есть уровень, с которого ресурс появляется.
 *
 * @param counter - определение ресурса
 * @returns «с 3 ур. — 1, с 5 ур. — 2» либо формула максимума
 */
function counterMaxLine(counter: FeatCounterDefinition): string {
  const steps = Object.entries(counter.progression ?? {})
    .map(([level, value]) => ({ level: Number(level), value }))
    .sort((stepA, stepB) => stepA.level - stepB.level);

  if (steps.length === 0) {
    return counter.max?.trim() || '0';
  }

  return steps
    .map((step) =>
      step.level > 1
        ? `${fromLevelLabel(step.level)} — ${step.value}`
        : `${step.value}`,
    )
    .join(', ');
}

/**
 * Подпись уровня, с которого открывается дар: «с 3 ур.».
 *
 * Одна на всю сводку: заклинания, списки классов и ступени ресурсов читаются
 * рядом, и разнобой в написании уровня бросался бы в глаза.
 *
 * @param level - уровень персонажа
 * @returns подпись вида «с 3 ур.»
 */
export function fromLevelLabel(level: number): string {
  return `с ${level} ур.`;
}

/**
 * Приписка о нижней границе максимума; пустая строка — границы нет.
 *
 * @param min - нижняя граница максимума
 * @returns приписка к формуле максимума
 */
function counterMinimumLine(min: number | undefined): string {
  return min && min > 0 ? `, минимум ${min}` : '';
}

/**
 * Строка постоянных модификаторов листа (хиты, скорости, КД, инициатива).
 * Прибавка к хитам показана формулой источника, а не итогом: итог зависит от
 * уровня взятия, а сводка описывает саму черту, а не конкретное применение.
 *
 * @param featData - данные черты
 * @param measure - система мер мира: скорости и чувства в её единице
 * @returns строка сводки либо `null`, если модификаторов нет
 */
function modifiersLine(
  featData: FeatData,
  measure: WorldDistanceMeasure | undefined,
): string | null {
  const feet = (value: number): string =>
    formatRulesFeetInWorld(value, measure, FEET_UNIT_LABEL);

  const modifiers = featData.modifiers;

  if (!modifiers) {
    return null;
  }

  const parts: string[] = [];
  const hitPoints = modifiers.hitPoints;

  if (hitPoints) {
    const pieces: string[] = [];

    if (hitPoints.flat) {
      pieces.push(`${hitPoints.flat}`);
    }

    if (hitPoints.perAcquisitionLevel) {
      pieces.push(`${hitPoints.perAcquisitionLevel} за уровень при взятии`);
    }

    if (hitPoints.perLevelAfterAcquisition) {
      pieces.push(
        `${hitPoints.perLevelAfterAcquisition} за каждый следующий уровень`,
      );
    }

    if (pieces.length > 0) {
      parts.push(`хиты +${pieces.join(', +')}`);
    }
  }

  const speed = modifiers.speed;

  if (speed) {
    if (speed.walkBonus) {
      parts.push(`скорость +${feet(speed.walkBonus)}`);
    }

    const movementLabels: Array<
      [number | undefined, boolean | undefined, string]
    > = [
      [speed.fly, speed.flyEqualsWalk, 'полёт'],
      [speed.climb, speed.climbEqualsWalk, 'лазание'],
      [speed.swim, speed.swimEqualsWalk, 'плавание'],
    ];

    for (const [value, equalsWalk, label] of movementLabels) {
      if (value) {
        parts.push(`${label} ${feet(value)}`);
      } else if (equalsWalk) {
        parts.push(`${label} как скорость ходьбы`);
      }
    }
  }

  if (modifiers.armorClassBonus) {
    parts.push(`КД +${modifiers.armorClassBonus}`);
  }

  for (const sense of modifiers.senses ?? []) {
    if (sense.range > 0) {
      parts.push(
        `${SENSE_LABELS[sense.type].toLowerCase()} ${feet(sense.range)}`,
      );
    }
  }

  if (modifiers.telepathyRange) {
    parts.push(`телепатия ${feet(modifiers.telepathyRange)}`);
  }

  if (modifiers.initiativeProficiencyBonus) {
    parts.push('инициатива + бонус мастерства');
  }

  if (modifiers.initiativeBonus) {
    const bonus = modifiers.initiativeBonus;

    parts.push(`инициатива ${bonus > 0 ? '+' : ''}${bonus}`);
  }

  return parts.length > 0 ? `- **Модификаторы:** ${parts.join(', ')}` : null;
}

/**
 * Подписи разделов требования, которые перечисляют записи справочника. Порядок задаёт
 * порядок показа в строке требований.
 */
const REFERENCE_LABELS = {
  feats: 'черта',
  classes: 'класс',
  species: 'вид',
  backgrounds: 'предыстория',
} as const;

/** Требование метки дракона: конкретной черты оно не называет. */
const ANY_DRAGONMARK_LABEL = 'любая черта метки дракона';

/** Названия записей справочника через «или»: «Волшебник или Чародей». */
function refNames(
  refs: ReadonlyArray<{ name: string }> | undefined,
): string | null {
  const names = (refs ?? []).map((ref) => ref.name).filter(Boolean);

  return names.length > 0 ? names.join(' или ') : null;
}

/**
 * Строка предусловий.
 *
 * Разобранные поля и человекочитаемая строка идут вместе: разобрать удаётся не всё, а
 * показать нужно целиком. Чтобы требование не двоилось («уровень 4+, Уровень 4+, Сила
 * 13+» — строка из книги перечисляет и то, что уже разобрано), разобранная часть,
 * которая в строке уже есть, из перечисления убирается.
 */
function prerequisiteLine(featData: FeatData): string | null {
  const prerequisite = featData.prerequisite;

  if (!prerequisite) {
    return null;
  }

  const parts: string[] = [];

  for (const [ability, value] of Object.entries(prerequisite.abilities ?? {})) {
    if (value) {
      parts.push(`${abilityLabel(ability)} ${value}+`);
    }
  }

  for (const requirement of prerequisite.abilityRequirements ?? []) {
    const abilities = requirement.anyOf.map(abilityLabel).join(' или ');

    parts.push(`${abilities} ${requirement.minValue}+`);
  }

  if (prerequisite.minLevel) {
    parts.push(`уровень ${prerequisite.minLevel}+`);
  }

  if (prerequisite.spellcasting) {
    parts.push(CLASS_FEATURE_NAMES.spellcasting);
  }

  for (const feature of prerequisite.classFeatures ?? []) {
    parts.push(CLASS_FEATURE_NAMES[feature] ?? feature);
  }

  const references: Array<[string, string | null]> = [
    [REFERENCE_LABELS.feats, refNames(prerequisite.feats)],
    [REFERENCE_LABELS.classes, refNames(prerequisite.classes)],
    [REFERENCE_LABELS.species, refNames(prerequisite.species)],
    [REFERENCE_LABELS.backgrounds, refNames(prerequisite.backgrounds)],
  ];

  for (const [label, names] of references) {
    if (names) {
      parts.push(`${label}: ${names}`);
    }
  }

  const armor = (prerequisite.armorProficiency ?? [])
    .map((key) => ARMOR_LABELS[key] ?? key)
    .join(' или ');

  if (armor) {
    parts.push(`владение: ${armor}`);
  }

  if (prerequisite.anyDragonmark) {
    parts.push(ANY_DRAGONMARK_LABEL);
  }

  if (prerequisite.campaign) {
    parts.push(prerequisite.campaign);
  }

  const text = prerequisite.text?.trim();
  const normalizedText = text?.toLowerCase() ?? '';

  const unique = text
    ? parts.filter((part) => !normalizedText.includes(part.toLowerCase()))
    : parts;

  if (text) {
    unique.push(text);
  }

  return unique.length > 0 ? `- **Требования:** ${unique.join(', ')}` : null;
}

/**
 * Строка сводки о выдаче целых списков классов.
 *
 * Заклинания здесь не перечисляются: их и нет — запись хранит правило, а список
 * собирается при выдаче. Игроку важно другое: чей это список, какого круга и с
 * какого уровня.
 *
 * @param featData - блоб даров записи
 * @returns строка сводки; `null` — списки классов запись не выдаёт
 */
function classSpellsLine(featData: FeatData): string | null {
  const groups = featData.grantedClassSpells ?? [];

  if (groups.length === 0) {
    return null;
  }

  const parts = groups.map((group) => {
    const classes = group.classNames?.length
      ? group.classNames.join(', ')
      : group.classKeys.join(', ');

    const details: string[] = [];

    if (group.fromSlots) {
      details.push('не выше доступного круга');
    } else if (group.level !== undefined) {
      details.push(group.level === 0 ? 'заговоры' : `${group.level} круг`);
    } else if (group.maxLevel !== undefined) {
      details.push(`не выше ${group.maxLevel} круга`);
    }

    if (group.requiredLevel && group.requiredLevel > 1) {
      details.push(fromLevelLabel(group.requiredLevel));
    }

    return details.length > 0 ? `${classes} (${details.join(', ')})` : classes;
  });

  return `- **Списки классов целиком:** ${parts.join('; ')}`;
}

/**
 * Подпись выданного заклинания в сводке: имя и условия открытия — уровень
 * персонажа и ячейка круга самого заклинания.
 *
 * @param spell - ссылка на выдаваемое заклинание
 */
function grantedSpellLabel(spell: GrantedSpellRef): string {
  const details: string[] = [];

  if (spell.requiredLevel && spell.requiredLevel > 1) {
    details.push(fromLevelLabel(spell.requiredLevel));
  }

  if (spell.fromSlots) {
    // Круга в ссылке нет — только имя, — поэтому без числа
    details.push('при ячейке его круга');
  }

  return details.length > 0
    ? `${spell.name} (${details.join(', ')})`
    : spell.name;
}

/**
 * Собирает читаемую сводку даров записи — тот текст, который карточка
 * показывает под описанием.
 *
 * @param feat - черта, особенность или предыстория
 * @param measure - система мер мира: расстояния в её единице; нет — футы
 * @returns сводка в Markdown; пустая строка, когда механики у записи нет
 */
export function buildFeatGrantsSummary(
  feat: Feature | DnDGameItem | BackgroundDefinition,
  measure?: WorldDistanceMeasure,
): string {
  // `featData` есть у GameItem-черты и у применённой черты на акторе (несётся
  // через AppliedFeatFeature). У обычной особенности (Feature) его нет — сводка
  // тогда пустая.
  const featData: FeatData | null =
    'featData' in feat ? (feat.featData ?? null) : null;

  const lines: string[] = [];

  if (featData?.grantedSpells?.length) {
    lines.push(
      `- **Заклинания:** ${featData.grantedSpells
        .map(grantedSpellLabel)
        .join(', ')}`,
    );
  }

  if (featData) {
    const classSpells = classSpellsLine(featData);

    if (classSpells) {
      lines.push(classSpells);
    }

    const spellList = spellListLine(featData);

    if (spellList) {
      lines.push(spellList);
    }

    const asiLine = abilityScoreLine(featData);

    if (asiLine) {
      lines.push(asiLine);
    }

    const profLine = proficiencyLine(featData);

    if (profLine) {
      lines.push(profLine);
    }

    if (featData.languages?.length) {
      lines.push(
        `- **Языки:** ${featData.languages.map(getLanguageLabel).join(', ')}`,
      );
    }

    const defenses = defenseLine(featData);

    if (defenses) {
      lines.push(defenses);
    }

    if (featData.darkvision && featData.darkvision > 0) {
      lines.push(
        `- **Чувства:** тёмное зрение ${formatRulesFeetInWorld(featData.darkvision, measure, FEET_UNIT_LABEL)}`,
      );
    }

    const modifiers = modifiersLine(featData, measure);

    if (modifiers) {
      lines.push(modifiers);
    }

    const counters = countersLine(featData);

    if (counters) {
      lines.push(counters);
    }

    const prereq = prerequisiteLine(featData);

    if (prereq) {
      lines.push(prereq);
    }
  }

  return lines.join('\n');
}
