import type {
  ActiveEffect,
  ActorSpeciesEntry,
  ConditionKey,
  CreatureSize,
  DamageDefenseEntry,
  DamageDefenseKind,
  DefensibleDamageType,
  DnDActor,
  EffectFlagKey,
  FeatChoice,
  GrantedSpellSource,
  PendingProficiencyGrant,
  ResolvedGrantedSpell,
  SpeciesDefinition,
  SpeciesFeatDataSource,
  SpeciesFeature,
  SpeciesGrant,
  TakenFeat,
} from '@vtt/shared/system/dnd.js';

import type { CompendiumFeat } from '../feat/featApply';

import { computed, ref, watch } from 'vue';

import { generateId } from '@vtt/shared';
import {
  appendGrantedSpells,
  applyFeatChoiceSelections,
  applyFeatDataProficiencies,
  buildFeatGrantEffect,
  buildTakenFeat,
  calculateProficiencyBonus,
  collectGrantedSpellAbilityChoices,
  collectSpeciesFeatDataSources,
  collectSpeciesGrantedSpellSources,
  collectSubspecies,
  computeSpeciesDarkvision,
  computeSpeciesMovement,
  CREATURE_SIZE_TO_TOKEN_SCALE,
  EFFECT_FLAG_LABELS,
  featChoiceSelectionsAsGrant,
  fromLevelLabel,
  getConditionEntry,
  getTotalLevel,
  getVisibleFeatChoices,
  hasNoFeatChoiceOptions,
  isFeatPickChoice,
  isSkillType,
  isSpeciesSpellOpen,
  isTakenFeatAnswered,
  openFeatChoicesAtLevel,
  prepareFeatChoices,
  refreshSpeciesCounters,
  resolveChosenAbilities,
  resolveChosenDamageDefenses,
  resolveFeatChoiceCount,
  resolveFeatChoicesToAsk,
  resolveSpeciesVision,
  RULES_DISTANCE_UNIT,
  speciesSpellOpensAt,
  withActivationDefaults,
  withPendingGrantedProficiencies,
  withTakenFeatAnswers,
} from '@vtt/shared/system/dnd.js';

import { useFeatChoiceWeapons } from '../../../composables/useFeatChoiceWeapons';
import {
  SPECIES_GRANT_EFFECT_PRESENTATION,
  SPECIES_WIZARD_LABELS,
} from '../constants';
import { applyFeatToActor } from '../feat/featApply';
import {
  isSpeciesProvidedEffect,
  rollbackSpeciesFeatures,
  rollbackSpeciesGrantedFeats,
  rollbackSpeciesGrantedSpells,
  rollbackSpeciesProficiencies,
  SPECIES_DEFENSE_EFFECT_PREFIX,
  SPECIES_GRANT_EFFECT_PREFIX,
  SPECIES_OWN_EFFECT_PREFIX,
} from './speciesRollback';

export interface SpeciesWizardState {
  selectedSize: CreatureSize | null;
  grantSelections: Record<number, string[]>;
  featureChoices: Record<string, string>;
  /** Ключ выбранной записи-подвида; `null` — не выбрана или подвидов нет. */
  subspeciesKey: string | null;
  /** Ответы на выборы блоков даров: ключ источника → ответы блока. */
  featDataChoices: Record<string, Record<string, string[]>>;
  /**
   * Ответы на СОБСТВЕННЫЕ выборы выбранной черты: ключ вопроса о черте
   * ({@link SpeciesFeatPick.pickKey}) → ответы черты.
   *
   * Отдельно от {@link featDataChoices}: там ответы дарам вида, а это ответы
   * другой записи — самой черты, — и лягут они на неё же, в
   * `AppliedFeatMeta.choices`. Сложи их в один словарь, ключи бы столкнулись:
   * у «Одарённого» свой выбор навыка ничем не отличается от выбора навыка вида.
   */
  featPickAnswers: Record<string, Record<string, string[]>>;
}

/** Источник блока даров вместе с подготовленными вопросами к игроку. */
export interface SpeciesFeatDataSourceView extends SpeciesFeatDataSource {
  /** Вопросы блока в порядке показа (`prepareFeatChoices`). */
  preparedChoices: FeatChoice[];
}

/**
 * Выбор черты из даров вида вместе с блоком-источником. Спрашивается пикером
 * компендиума, а не общими полями выбора: пул черт живёт в компендиуме, а не в
 * справочнике правил, и общие поля показали бы пустой список.
 */
export interface SpeciesFeatPick {
  /** Ключ вопроса целиком — под ним лежат ответы самой выбранной черты */
  pickKey: string;
  /** Ключ блока даров: в нём и лежит выбранная черта */
  sourceKey: string;
  /** Название записи-источника — подпись над пикером */
  sourceName: string;
  choice: FeatChoice;
  /** Выбранная черта компендиума; `null` — ещё не выбрана либо не нашлась */
  feat: CompendiumFeat | null;
  /**
   * Собственные вопросы выбранной черты в порядке показа. Спрашиваются здесь
   * же: «Одарённый» без ответов лёг бы на лист пустым — ни прибавки к
   * характеристике, ни навыка.
   */
  ownChoices: FeatChoice[];
}

/** Разделитель составного ключа вопроса о черте: источник и сам выбор. */
const FEAT_PICK_KEY_SEPARATOR = '::';

/**
 * Черта, которую дары вида кладут на лист без выбора, вместе с её собственными
 * вопросами. Ответы лежат там же, где ответы выбранных черт
 * ({@link SpeciesWizardState.featPickAnswers}), под своим ключом.
 */
export interface SpeciesGrantedFeat extends TakenFeat<CompendiumFeat> {
  /** Название записи-источника — подпись над вопросами */
  sourceName: string;
}

/**
 * Приставка ключа ответов выданной без выбора черты: с ключом вопроса о черте
 * ({@link SpeciesFeatPick.pickKey}) он не столкнётся.
 */
const GRANTED_FEAT_KEY_PREFIX = 'grant:';

/**
 * Собирает флаги защит от урона (`resistance.*`/`immunity.*`/`vulnerability.*`)
 * из гранта `damageDefense` основного вида, из защит выбранных легаси-вариантов
 * (`SpeciesFeatureChoice.damageDefenses` — как наследие драконорождённых) и из
 * легаси-грантов записи-подвида. Дедуп по типу урона: для типа берётся
 * последний заданный вид защиты (один тип = один вид), причём подвид может
 * переопределить защиту основного вида.
 *
 * @param definition - определение вида
 * @param chosenSubspecies - выбранные ключи легаси-вариантов
 * @param subspecies - выбранная запись-подвид; пусто — не выбрана
 */
function collectDamageDefenseFlags(
  definition: SpeciesDefinition,
  chosenSubspecies: ReadonlyArray<string>,
  subspecies?: SpeciesDefinition | null,
): EffectFlagKey[] {
  const kindByType = new Map<DefensibleDamageType, DamageDefenseKind>();

  const addEntries = (entries: DamageDefenseEntry[] | undefined): void => {
    for (const entry of entries ?? []) {
      kindByType.set(entry.damageType, entry.kind);
    }
  };

  for (const grant of definition.grants ?? []) {
    if (grant.type === 'damageDefense') {
      addEntries(grant.entries);
    }
  }

  for (const feature of definition.features) {
    for (const choice of feature.choices ?? []) {
      if (chosenSubspecies.includes(choice.key)) {
        addEntries(choice.damageDefenses);
      }
    }
  }

  for (const grant of subspecies?.grants ?? []) {
    if (grant.type === 'damageDefense') {
      addEntries(grant.entries);
    }
  }

  const flags: EffectFlagKey[] = [];

  for (const [damageType, kind] of kindByType) {
    flags.push(`${kind}.${damageType}`);
  }

  return flags;
}

/**
 * Собирает ключи состояний, к которым вид даёт иммунитет: грант
 * `conditionImmunity` основного вида, иммунитеты выбранных легаси-вариантов
 * (`SpeciesFeatureChoice.conditionImmunities`) и легаси-гранты записи-подвида.
 * Дедуп по ключу состояния.
 *
 * @param definition - определение вида
 * @param chosenSubspecies - выбранные ключи легаси-вариантов
 * @param subspecies - выбранная запись-подвид; пусто — не выбрана
 */
function collectSpeciesConditionImmunities(
  definition: SpeciesDefinition,
  chosenSubspecies: ReadonlyArray<string>,
  subspecies?: SpeciesDefinition | null,
): ConditionKey[] {
  const conditions = new Set<ConditionKey>();

  const addGrants = (record: SpeciesDefinition): void => {
    for (const grant of record.grants ?? []) {
      if (grant.type === 'conditionImmunity') {
        for (const conditionKey of grant.conditions) {
          conditions.add(conditionKey);
        }
      }
    }
  };

  addGrants(definition);

  for (const feature of definition.features) {
    for (const choice of feature.choices ?? []) {
      if (chosenSubspecies.includes(choice.key)) {
        for (const conditionKey of choice.conditionImmunities ?? []) {
          conditions.add(conditionKey);
        }
      }
    }
  }

  if (subspecies) {
    addGrants(subspecies);
  }

  return [...conditions];
}

/**
 * Собирает эффекты, заявленные самим видом и его умениями в компендиуме.
 *
 * Умение отдаёт эффекты, только когда оно уже действует: у умения с уровнем это
 * уровень персонажа, у легаси-варианта — сделанный игроком выбор. Иначе эльф
 * получал бы «Туманный шаг» пятого уровня на первом. Для записи-подвида функция
 * вызывается отдельно — подвид и есть `SpeciesDefinition`.
 *
 * @param definition - определение вида
 * @param chosenSubspecies - выбранные ключи легаси-вариантов
 * @param characterLevel - суммарный уровень персонажа
 * @returns эффекты вида с id, привязанными к ключу вида
 */
function collectSpeciesDeclaredEffects(
  definition: SpeciesDefinition,
  chosenSubspecies: ReadonlyArray<string>,
  characterLevel: number,
): ActiveEffect[] {
  const collected: ActiveEffect[] = [...(definition.activeEffects ?? [])];

  const addFeature = (feature: SpeciesFeature): void => {
    if ((feature.level ?? 1) > characterLevel) {
      return;
    }

    collected.push(...(feature.activeEffects ?? []));

    for (const choice of feature.choices ?? []) {
      if (!chosenSubspecies.includes(choice.key)) {
        continue;
      }

      for (const nested of choice.features ?? []) {
        addFeature(nested);
      }
    }
  };

  for (const feature of definition.features) {
    addFeature(feature);
  }

  return collected.map((effect) => ({
    ...withActivationDefaults(effect),
    id: `${SPECIES_OWN_EFFECT_PREFIX}${definition.key}:${effect.id}`,
    origin: 'feature',
    originId: definition.key,
  }));
}

/**
 * Строит пассивный активный эффект защит вида: флаги защит от урона
 * (`resistance/immunity/vulnerability.*`) и/или иммунитеты к состояниям.
 *
 * @param definition - определение вида (для имени и id-провенанса)
 * @param flags - флаги защит от урона
 * @param conditionImmunities - иммунитеты к состояниям
 */
function buildSpeciesDefenseEffect(
  definition: SpeciesDefinition,
  flags: EffectFlagKey[],
  conditionImmunities: ConditionKey[],
): ActiveEffect {
  const summaryParts: string[] = [];

  for (const flag of flags) {
    summaryParts.push(EFFECT_FLAG_LABELS[flag] ?? flag);
  }

  for (const conditionKey of conditionImmunities) {
    const label = getConditionEntry(conditionKey)?.nameRu ?? conditionKey;

    summaryParts.push(`Иммунитет к состоянию: ${label}`);
  }

  const effect: ActiveEffect = {
    id: `${SPECIES_DEFENSE_EFFECT_PREFIX}${definition.key}`,
    name: `Защиты вида (${definition.name})`,
    description: `${summaryParts.join('; ')}.`,
    disabled: false,
    origin: 'feature',
    originId: definition.key,
    transfer: false,
    duration: { type: 'permanent' },
    changes: [],
    flags,
  };

  if (conditionImmunities.length > 0) {
    effect.conditionImmunities = conditionImmunities;
  }

  return effect;
}

/**
 * Кладёт на лист черты, которые даёт вид, и снимает выданные прежним видом.
 *
 * Применяются они ТЕМ ЖЕ кодом, что и черта, перетащенная на лист
 * (`applyFeatToActor`), — иначе владения, эффекты и ресурсы черты пришлось бы
 * собирать здесь заново, и два способа выдачи разошлись бы. Прежние снимаются
 * по метке `grantedBySpeciesKey`: по типу особенности выданную видом черту не
 * отличить от взятой игроком.
 *
 * @param actorWithUpdates - лист с уже собранными обновлениями вида
 * @param feats - черты, которые кладёт вид, вместе с ответами игрока
 * @param definition - запись вида: её имя и ключ идут в провенанс черты
 * @param acquisitionLevel - суммарный уровень персонажа на момент выдачи
 * @returns лист с обновлёнными чертами; менять было нечего — тот же объект
 */
function applySpeciesGrantedFeats(
  actorWithUpdates: DnDActor,
  feats: ReadonlyArray<CompendiumFeat>,
  definition: SpeciesDefinition,
  acquisitionLevel: number,
): DnDActor {
  let current = rollbackSpeciesGrantedFeats(actorWithUpdates);

  for (const feat of feats) {
    const applied = applyFeatToActor(
      current,
      { ...feat, acquisitionLevel },
      [],
    );

    // Провенанс вида: по нему смена и удаление вида снимут выданную черту
    // вместе с её дарами, а лист покажет игроку, что черта не выбрана свободно
    const features = applied.features.map((feature, index) =>
      index === applied.features.length - 1
        ? {
            ...feature,
            grantedBy: definition.name,
            grantedBySpeciesKey: definition.key,
          }
        : feature,
    );

    current = {
      ...current,
      features,
      spells: applied.spells,
      activeEffects: applied.activeEffects,
      system: {
        ...current.system,
        proficiencies: applied.proficiencies,
        classCounters: applied.classCounters,
      },
      ...(applied.token ? { token: applied.token } : {}),
    };
  }

  return current;
}

/**
 * Владения, которые дают дары вида старого образца (`grants`) вместе с ответами
 * игрока, в форме блока даров. Одна раскладка на два места: по ней мастер
 * строит лист для пулов выборов и ею же кладёт владения на лист по «Готово».
 *
 * @param grants - дары вида старого образца
 * @param selections - ответы игрока по индексу дара
 * @returns владения одним блоком
 */
function speciesGrantProficiencies(
  grants: ReadonlyArray<SpeciesGrant>,
  selections: Record<number, string[]>,
): PendingProficiencyGrant {
  const result: Required<PendingProficiencyGrant> = {
    skillProficiencies: [],
    savingThrowProficiencies: [],
    armorProficiencies: [],
    weaponProficiencies: [],
    toolProficiencies: [],
    languages: [],
  };

  grants.forEach((grant, index) => {
    const chosen = selections[index] ?? [];

    switch (grant.type) {
      case 'skillProficiency':
        result.skillProficiencies.push(...chosen.filter(isSkillType));

        break;
      case 'weaponProficiency':
        result.weaponProficiencies.push(...(grant.items ?? []), ...chosen);

        break;
      case 'armorProficiency':
        result.armorProficiencies.push(...(grant.items ?? []), ...chosen);

        break;
      case 'toolProficiency':
        result.toolProficiencies.push(...(grant.items ?? []), ...chosen);

        break;
      case 'language':
        result.languages.push(...(grant.items ?? []), ...chosen);

        break;
      case 'savingThrowProficiency':
        result.savingThrowProficiencies.push(...grant.abilities);

        break;
      default:
        // Тёмное зрение, защиты и иммунитеты владений не дают: их кладут
        // computeSpeciesDarkvision и эффект вида
        break;
    }
  });

  return result;
}

/**
 * Состояние мастера вида: размер, дары, выборы особенностей и подвид, а также
 * применение выбранного на лист.
 *
 * @param actor - персонаж, которому вид достанется
 * @param speciesDef - выбранный вид; `null` — мастеру нечего спрашивать
 * @param speciesRecords - записи видов мира: из них берутся подвиды
 * @param compendiumFeats - черты компендиума для выборов и выдачи черты
 */
export function useSpeciesWizard(
  actor: import('vue').Ref<DnDActor>,
  speciesDef: import('vue').Ref<SpeciesDefinition | null>,
  speciesRecords: import('vue').Ref<SpeciesDefinition[]>,
  /**
   * Черты компендиума — пул выбора черты в дарах вида и записи выдаваемых черт.
   * Пусто — пикеру нечего предложить, а выдаваемая черта на лист не ляжет.
   */
  compendiumFeats: import('vue').Ref<ReadonlyArray<CompendiumFeat>> = ref<
    ReadonlyArray<CompendiumFeat>
  >([]),
  /** Пак записи вида — ложится на запись актора, см. `ActorSpeciesEntry.packId` */
  packId: import('vue').Ref<string | undefined> = ref(undefined),
  /**
   * Подвид, выбранный до мастера: его отметили в окне выбора, перенесли на лист
   * или назвали в окне «какой подвид». Шаг подвида открывается уже с ним.
   */
  initialSubspeciesKey: import('vue').Ref<string | null> = ref(null),
) {
  /** Виды оружия мира — пул выбора оружия и оружейного приёма */
  const { weaponOptions } = useFeatChoiceWeapons();

  const state = ref<SpeciesWizardState>({
    selectedSize: null,
    grantSelections: {},
    featureChoices: {},
    subspeciesKey: null,
    featDataChoices: {},
    featPickAnswers: {},
  });

  // Инициализация при смене вида и подвида, выбранного до мастера
  watch(
    [speciesDef, initialSubspeciesKey],
    ([definition, subspeciesKey]) => {
      if (!definition) {
        state.value = {
          selectedSize: null,
          grantSelections: {},
          featureChoices: {},
          subspeciesKey: null,
          featDataChoices: {},
          featPickAnswers: {},
        };

        return;
      }

      // 1. Инициализация grantSelections массивами нужной длины или пустыми
      const grantSelections: Record<number, string[]> = {};

      (definition.grants ?? []).forEach((grant, index) => {
        if ('count' in grant || ('choices' in grant && grant.choices?.count)) {
          grantSelections[index] = [];
        }
      });

      state.value = {
        selectedSize: definition.size.length === 1 ? definition.size[0] : null,
        grantSelections,
        featureChoices: {},
        subspeciesKey,
        featDataChoices: {},
        featPickAnswers: {},
      };
    },
    { immediate: true },
  );

  /** Записи-подвиды выбранного вида (мир + компендиум), по алфавиту. */
  const subspeciesOptions = computed<SpeciesDefinition[]>(() => {
    if (!speciesDef.value) {
      return [];
    }

    return collectSubspecies(speciesDef.value.key, speciesRecords.value);
  });

  /** Выбранная запись-подвид; `null` — не выбрана. */
  const selectedSubspecies = computed<SpeciesDefinition | null>(
    () =>
      subspeciesOptions.value.find(
        (option) => option.key === state.value.subspeciesKey,
      ) ?? null,
  );

  const totalLevel = computed(() => getTotalLevel(actor.value.system.classes));

  /** Бонус мастерства — от него зависит количество у некоторых выборов даров. */
  const proficiencyBonus = computed(() =>
    calculateProficiencyBonus(totalLevel.value),
  );

  /**
   * Источники блоков даров `featData` (запись, подвид, активные особенности) с
   * подготовленными вопросами. Вопросы у каждого источника свои — ключи выборов
   * двух особенностей могут совпадать, и общий список их бы склеил.
   */
  const featDataSources = computed<SpeciesFeatDataSourceView[]>(() => {
    if (!speciesDef.value) {
      return [];
    }

    return collectSpeciesFeatDataSources(
      speciesDef.value,
      totalLevel.value,
      Object.values(state.value.featureChoices),
      selectedSubspecies.value,
    ).map((source) => ({
      ...source,
      // Выбор с уровнем открытия выше текущего отложен до повышения уровня
      preparedChoices: prepareFeatChoices([
        ...openFeatChoicesAtLevel(source.featData.choices, totalLevel.value),
        // Характеристика групп выдачи, где она на выбор игрока
        ...collectGrantedSpellAbilityChoices(source.featData),
      ]),
    }));
  });

  /**
   * Лист для пулов выборов вида и его черт: на него уже легли владения, которые
   * вид выдаст сам, — и дары старого образца с ответами игрока, и безусловные
   * блоки даров. «Одарённый», взятый «Универсальностью» человека, иначе
   * предлагал бы навык, только что выбранный «Искусностью».
   */
  const choiceActor = computed((): DnDActor =>
    withPendingGrantedProficiencies(actor.value, [
      speciesGrantProficiencies(
        speciesDef.value?.grants ?? [],
        state.value.grantSelections,
      ),
      ...featDataSources.value.map((source) => source.featData),
    ]),
  );

  /**
   * Лист для пулов черт, которые вид кладёт на лист: к владениям вида добавлены
   * ответы на его собственные выборы. Пулам самих этих выборов ответы не
   * подставляются — иначе выбор «навык, которым не владеете» прятал бы
   * собственный ответ.
   */
  const featChoiceActor = computed((): DnDActor =>
    withPendingGrantedProficiencies(
      choiceActor.value,
      featDataSources.value.map((source) =>
        featChoiceSelectionsAsGrant(
          source.featData,
          state.value.featDataChoices[source.sourceKey],
        ),
      ),
    ),
  );

  /**
   * Выборы черты в дарах вида: «Универсальность» человека просит черту
   * происхождения. Отделены от остальных вопросов — их спрашивает пикер
   * компендиума, а общие поля выбора показали бы пустой список.
   */
  const featPickChoices = computed<SpeciesFeatPick[]>(() =>
    featDataSources.value.flatMap((source) =>
      source.preparedChoices.filter(isFeatPickChoice).map((choice) => {
        const featId =
          state.value.featDataChoices[source.sourceKey]?.[choice.key]?.[0];

        const feat = featId
          ? (compendiumFeats.value.find((entry) => entry.id === featId) ?? null)
          : null;

        return {
          pickKey: `${source.sourceKey}${FEAT_PICK_KEY_SEPARATOR}${choice.key}`,
          sourceKey: source.sourceKey,
          sourceName: source.sourceName,
          choice,
          feat,
          ownChoices: feat
            ? prepareFeatChoices(
                resolveFeatChoicesToAsk(feat.featData, featChoiceActor.value),
              )
            : [],
        };
      }),
    ),
  );

  /**
   * Отвечены ли все вопросы о черте: сама черта выбрана и её собственные выборы
   * сделаны. Без этого черта легла бы на лист без своих даров.
   */
  const areFeatPicksComplete = computed(() =>
    featPickChoices.value.every((pick) => {
      if (!pick.feat) {
        return false;
      }

      const answers = state.value.featPickAnswers[pick.pickKey];

      return getVisibleFeatChoices(pick.ownChoices, answers).every(
        (choice) =>
          hasNoOptions(choice, answers, featChoiceActor.value)
          || (answers?.[choice.key] ?? []).length
            >= resolveFeatChoiceCount(choice, proficiencyBonus.value),
      );
    }),
  );

  /**
   * Черты, которые дары вида кладут без выбора, с их собственными вопросами —
   * теми же, что задаёт окно выбора при перетаскивании черты на лист.
   * Неизвестные ключи пропускаются: черта могла уехать из компендиума с паком.
   */
  const grantedFeats = computed<SpeciesGrantedFeat[]>(() =>
    featDataSources.value.flatMap((source) =>
      (source.featData.grantedFeats ?? []).flatMap((grantedRef) => {
        const feat = compendiumFeats.value.find(
          (entry) => entry.id === grantedRef.featId,
        );

        return feat
          ? [
              {
                ...buildTakenFeat(
                  `${GRANTED_FEAT_KEY_PREFIX}${source.sourceKey}${FEAT_PICK_KEY_SEPARATOR}${feat.id}`,
                  feat,
                  featChoiceActor.value,
                ),
                sourceName: source.sourceName,
              },
            ]
          : [];
      }),
    ),
  );

  /** Выданные без выбора черты, которым есть что спросить */
  const grantedFeatQuestions = computed(() =>
    grantedFeats.value.filter((granted) => granted.ownChoices.length > 0),
  );

  /** Отвечены ли собственные вопросы черт, выданных без выбора */
  const areGrantedFeatsAnswered = computed(() =>
    grantedFeats.value.every((granted) =>
      isTakenFeatAnswered(
        granted,
        state.value.featPickAnswers,
        featChoiceActor.value,
        { weapons: weaponOptions.value },
        proficiencyBonus.value,
      ),
    ),
  );

  /**
   * Нужен ли мастеру каталог черт компендиума: есть ли выбор черты или черта,
   * выдаваемая дарами без выбора.
   */
  const needsCompendiumFeats = computed(
    () =>
      featPickChoices.value.length > 0
      || featDataSources.value.some(
        (source) => (source.featData.grantedFeats ?? []).length > 0,
      ),
  );

  /**
   * Отвечать на вопрос нечем — пул пуст, и требовать ответа значит запереть шаг.
   * Правило общее с мастером класса и живёт в движке; здесь к нему подставлены
   * лист и оружие мира, чтобы оба места ниже спрашивали одинаково.
   *
   * @param choice - вопрос блока даров
   * @param answers - ответы блока: от них зависит пул выбора заклинания
   * @param sheet - лист, по которому строится пул: вида или черты вида
   */
  function hasNoOptions(
    choice: FeatChoice,
    answers: Record<string, string[]> | undefined,
    sheet: DnDActor,
  ): boolean {
    return hasNoFeatChoiceOptions(choice, sheet, {
      selections: answers,
      weapons: weaponOptions.value,
    });
  }

  /** Отвечены ли все видимые вопросы всех блоков даров. */
  const areFeatDataChoicesComplete = computed(() =>
    featDataSources.value.every((source) => {
      const answers = state.value.featDataChoices[source.sourceKey];

      return getVisibleFeatChoices(source.preparedChoices, answers).every(
        (choice) =>
          hasNoOptions(choice, answers, choiceActor.value)
          || (answers?.[choice.key] ?? []).length
            >= resolveFeatChoiceCount(choice, proficiencyBonus.value),
      );
    }),
  );

  /**
   * Записи компендиума для черт, которые вид кладёт на лист: выбранные игроком
   * и выданные дарами без выбора. Неизвестные ключи пропускаются — черта могла
   * уехать из компендиума вместе с паком.
   */
  const chosenCompendiumFeats = computed<CompendiumFeat[]>(() => {
    const picked = featPickChoices.value.flatMap((pick) =>
      pick.feat
        ? [
            {
              ...pick.feat,
              choices: state.value.featPickAnswers[pick.pickKey] ?? {},
            },
          ]
        : [],
    );

    // Выданная без выбора черта ложится с ответами на свои вопросы: без них
    // она легла бы на лист пустой — так же, как выбранная
    const granted = grantedFeats.value.map((grantedFeat) =>
      withTakenFeatAnswers(grantedFeat, state.value.featPickAnswers),
    );

    return [...picked, ...granted];
  });

  const steps = computed(() => {
    if (!speciesDef.value) {
      return [];
    }

    const result = [{ key: 'overview', title: 'Обзор' }];

    if (subspeciesOptions.value.length > 0) {
      result.push({
        key: 'subspecies',
        title: SPECIES_WIZARD_LABELS.stepSubspecies,
      });
    }

    // Есть ли гранты с выбором?
    const hasGrantChoices = (speciesDef.value.grants ?? []).some((grant) => {
      if (grant.type === 'skillProficiency' && grant.count > 0) {
        return true;
      }

      if (grant.type === 'weaponProficiency' && grant.choices) {
        return true;
      }

      if (grant.type === 'armorProficiency' && grant.choices) {
        return true;
      }

      if (grant.type === 'toolProficiency' && grant.choices) {
        return true;
      }

      if (grant.type === 'language' && grant.choices) {
        return true;
      }

      return false;
    });

    if (hasGrantChoices) {
      result.push({ key: 'grants', title: 'Владения' });
    }

    const hasFeatures =
      speciesDef.value.features.length > 0 || featDataSources.value.length > 0;

    if (hasFeatures) {
      result.push({ key: 'features', title: 'Особенности' });
    }

    return result;
  });

  const currentStepIndex = ref(0);

  const currentStep = computed(() => {
    if (steps.value.length === 0) {
      return null;
    }

    return steps.value[currentStepIndex.value];
  });

  function nextStep() {
    if (currentStepIndex.value < steps.value.length - 1) {
      currentStepIndex.value++;
    }
  }

  function prevStep() {
    if (currentStepIndex.value > 0) {
      currentStepIndex.value--;
    }
  }

  const canProceed = computed(() => {
    if (!speciesDef.value || !currentStep.value) {
      return false;
    }

    const stepKey = currentStep.value.key;

    if (stepKey === 'overview') {
      return state.value.selectedSize !== null;
    }

    if (stepKey === 'subspecies') {
      return state.value.subspeciesKey !== null;
    }

    if (stepKey === 'grants') {
      return (speciesDef.value.grants ?? []).every((grant, index) => {
        if (grant.type === 'skillProficiency' && grant.count > 0) {
          return state.value.grantSelections[index]?.length === grant.count;
        }

        if ('choices' in grant && grant.choices) {
          return (
            state.value.grantSelections[index]?.length === grant.choices.count
          );
        }

        return true;
      });
    }

    if (stepKey === 'features') {
      const featuresWithChoices = speciesDef.value.features.filter(
        (feature) => feature.choices && feature.choices.length > 0,
      );

      const legacyChoicesAnswered = featuresWithChoices.every(
        (feature) => !!state.value.featureChoices[feature.key],
      );

      return (
        legacyChoicesAnswered
        && areFeatDataChoicesComplete.value
        && areFeatPicksComplete.value
        && areGrantedFeatsAnswered.value
      );
    }

    return true;
  });

  const isFinalStep = computed(() => {
    return currentStepIndex.value === steps.value.length - 1;
  });

  /**
   * Заклинания, автоматически предоставляемые особенностями вида
   * (поле `grantedSpells` особенности) — включая особенности записи-подвида.
   * Только открытые на текущем уровне: остальные лист выдаст при повышении.
   */
  const grantedSpellSources = computed((): GrantedSpellSource[] => {
    if (!speciesDef.value) {
      return [];
    }

    return collectSpeciesGrantedSpellSources(
      speciesDef.value,
      selectedSubspecies.value,
      { characterLevel: totalLevel.value },
    );
  });

  /**
   * Собирает обновления для применения нового вида.
   * Если у актора уже есть вид — откатывает все его бонусы
   * (владения, features, darkvision, granted-заклинания, ресурсы)
   * перед применением нового.
   *
   * @param previousSpeciesDef - определение предыдущего вида (для отката фиксированных грантов)
   * @param resolvedGrantedSpells - granted-заклинания особенностей вида,
   * сопоставленные с данными компендиума
   * @param previousSubspeciesDef - определение предыдущего подвида-записи
   */
  function buildUpdates(
    previousSpeciesDef?: SpeciesDefinition | null,
    resolvedGrantedSpells: ResolvedGrantedSpell[] = [],
    previousSubspeciesDef?: SpeciesDefinition | null,
  ): {
    systemUpdates: Partial<DnDActor['system']>;
    rootUpdates: Partial<DnDActor>;
  } {
    if (!speciesDef.value || !state.value.selectedSize) {
      return { systemUpdates: {}, rootUpdates: {} };
    }

    const definition = speciesDef.value;
    const subspecies = selectedSubspecies.value;
    const previousSpecies = actor.value.system.species;

    const grantChoices: Record<number, string[]> = {};

    Object.entries(state.value.grantSelections).forEach(([key, value]) => {
      grantChoices[Number(key)] = [...value];
    });

    const speciesEntry: ActorSpeciesEntry = {
      speciesKey: definition.key,
      ...(packId.value ? { packId: packId.value } : {}),
      speciesName: definition.name,
      creatureType: definition.creatureType,
      size: state.value.selectedSize,
      featureChoices: { ...state.value.featureChoices },
      grantChoices,
    };

    if (subspecies) {
      speciesEntry.subspeciesKey = subspecies.key;
      speciesEntry.subspeciesName = subspecies.name;
    }

    if (Object.keys(state.value.featDataChoices).length > 0) {
      speciesEntry.featDataChoices = JSON.parse(
        JSON.stringify(state.value.featDataChoices),
      );
    }

    // Уровне-зависимые дары: скорость и тёмное зрение считаются от текущего
    // суммарного уровня персонажа и выбранного подвида.
    const chosenSubspecies = Object.values(state.value.featureChoices);
    const characterLevel = totalLevel.value;

    // --- Откат предыдущего вида ---
    const baseProficiencies = rollbackSpeciesProficiencies(
      actor.value.system.proficiencies,
      previousSpecies,
      previousSpeciesDef,
      previousSubspeciesDef,
      characterLevel,
    );

    const speciesMovement = computeSpeciesMovement(
      definition,
      characterLevel,
      chosenSubspecies,
      subspecies,
    );

    const systemUpdates: Partial<DnDActor['system']> = {
      species: speciesEntry,
      size: state.value.selectedSize,
      movement: {
        ...speciesMovement,
        hover: false, // by default false
        units: RULES_DISTANCE_UNIT,
      },
      proficiencies: baseProficiencies,
    };

    const tokenUpdates: Partial<DnDActor['token']> = JSON.parse(
      JSON.stringify(actor.value.token || {}),
    );

    if (!tokenUpdates!.vision) {
      tokenUpdates!.vision = {
        enabled: true,
        range: 60,
        darkvision: 0,
        angle: 360,
      };
    }

    // При СМЕНЕ вида сбрасываем прежнее тёмное зрение ТОЛЬКО если оно совпадает
    // с вкладом предыдущего вида — иначе затёрли бы тёмное зрение из других
    // источников (класс/предмет/ручная правка). Полного учёта источников нет
    // (нет провенанса) — это известное ограничение.
    if (previousSpecies) {
      const previousSpeciesDarkvision = previousSpeciesDef
        ? computeSpeciesDarkvision(
            previousSpeciesDef,
            characterLevel,
            Object.values(previousSpecies.featureChoices ?? {}),
            previousSubspeciesDef,
          )
        : tokenUpdates!.vision!.darkvision;

      if (tokenUpdates!.vision!.darkvision === previousSpeciesDarkvision) {
        tokenUpdates!.vision!.darkvision = 0;
      }
    }

    // Итоговое тёмное зрение вида (база + подвид + активные на уровне
    // особенности, включая featData) — максимум с уже имеющимся значением.
    const speciesDarkvision = computeSpeciesDarkvision(
      definition,
      characterLevel,
      chosenSubspecies,
      subspecies,
    );

    if (speciesDarkvision > tokenUpdates!.vision!.darkvision) {
      tokenUpdates!.vision!.darkvision = speciesDarkvision;
    }

    // Обычное зрение вида — дальность зрения токена днём; не задано — токен
    // остаётся со своей
    const speciesVision = resolveSpeciesVision(definition, subspecies);

    if (speciesVision !== undefined) {
      tokenUpdates!.vision!.range = speciesVision;
    }

    tokenUpdates!.scale =
      CREATURE_SIZE_TO_TOKEN_SCALE[state.value.selectedSize];

    // --- Применяем дары старого образца нового вида ---
    // Та же раскладка, по которой строился лист для пулов выборов
    // (choiceActor): что предложили выбрать, с тем и сверяется результат
    const speciesProficiencies = withPendingGrantedProficiencies(
      {
        ...actor.value,
        system: { ...actor.value.system, proficiencies: baseProficiencies },
      },
      [
        speciesGrantProficiencies(
          definition.grants ?? [],
          state.value.grantSelections,
        ),
      ],
    ).system.proficiencies;

    systemUpdates.proficiencies = speciesProficiencies;

    // --- Применяем блоки даров featData: владения без выбора и ответы игрока ---
    for (const source of featDataSources.value) {
      applyFeatDataProficiencies(speciesProficiencies, source.featData);

      applyFeatChoiceSelections(
        speciesProficiencies,
        source.featData,
        state.value.featDataChoices[source.sourceKey],
        // «Компетентность, если уже владеешь» видит и то, что вид выдал выше
        {
          ...actor.value,
          system: {
            ...actor.value.system,
            proficiencies: speciesProficiencies,
          },
        },
      );
    }

    const rootUpdates: Partial<DnDActor> = {
      token: tokenUpdates,
    };

    // --- Удаляем старые видовые features и добавляем новые ---
    let newFeatures = [...(actor.value.features || [])];

    // Удаляем features от предыдущего вида
    if (previousSpecies) {
      newFeatures = rollbackSpeciesFeatures(newFeatures);
    }

    /**
     * Добавляет видовую особенность в список актёра (без дублей по названию).
     * Уровень НЕ фильтруем: храним все, лист показывает по достижении уровня.
     *
     * @param featureName - итоговое название особенности
     * @param description - итоговое описание (Markdown)
     * @param level - уровень появления особенности
     * @param grantedBy - название записи-источника (вид либо подвид)
     */
    const pushSpeciesFeature = (
      featureName: string,
      description: string,
      level: number,
      grantedBy: string = definition.name,
    ): void => {
      if (
        newFeatures.some(
          (existing) =>
            existing.grantedBy === grantedBy && existing.name === featureName,
        )
      ) {
        return;
      }

      newFeatures.push({
        id: generateId('feature'),
        name: featureName,
        description,
        grantedBy,
        featureType: 'species',
        level,
      });
    };

    const resolvedSpellIds = new Set(
      resolvedGrantedSpells.map((resolved) => resolved.spell.id),
    );

    /**
     * Дописывает в описание блок заклинаний особенности: связанные и найденные
     * (или просто именованные) — как выдаваемые; связанные, но не найденные в
     * компендиуме — как требующие ручного добавления. Заклинание старше уровня
     * персонажа ещё не выдано — оно идёт с пометкой уровня, а не в «не найдены».
     *
     * @param feature - особенность вида
     * @returns описание с приписанным блоком заклинаний (если есть)
     */
    const describeGrantedSpells = (feature: SpeciesFeature): string => {
      const refs = feature.grantedSpells ?? [];

      if (refs.length === 0) {
        return feature.description;
      }

      const granted: string[] = [];
      const missing: string[] = [];

      for (const spellRef of refs) {
        if (!isSpeciesSpellOpen(feature, spellRef, characterLevel)) {
          const opensAt = speciesSpellOpensAt(feature, spellRef);

          granted.push(`${spellRef.name} (${fromLevelLabel(opensAt)})`);
        } else if (
          spellRef.spellId
          && !resolvedSpellIds.has(spellRef.spellId)
        ) {
          missing.push(spellRef.name);
        } else {
          granted.push(spellRef.name);
        }
      }

      let description = feature.description;

      if (granted.length > 0) {
        description += `\n\n**Заклинания:** ${granted.join(', ')}`;
      }

      if (missing.length > 0) {
        description += `\n\n⚠ **Не найдены в компендиуме (добавьте вручную):** ${missing.join(', ')}`;
      }

      return description;
    };

    // Имена применённых особенностей — чтобы выдать заклинания только от них
    // (не от невыбранных подвидов): сверяем с источником granted-заклинаний.
    const appliedFeatureNames = new Set<string>();

    definition.features.forEach((speciesFeature) => {
      const selectedChoice = speciesFeature.choices?.find(
        (featureChoice) =>
          featureChoice.key === state.value.featureChoices[speciesFeature.key],
      );

      // Базовая особенность вида (если не чисто информационная)
      if (!speciesFeature.isInformationalOnly) {
        let description = describeGrantedSpells(speciesFeature);
        let finalName = speciesFeature.name;

        if (selectedChoice) {
          finalName = `${speciesFeature.name}: ${selectedChoice.name}`;
          description += `\n\n**Выбранный вариант:** ${selectedChoice.name}\n${selectedChoice.description}`;
        }

        pushSpeciesFeature(finalName, description, speciesFeature.level ?? 1);
        appliedFeatureNames.add(speciesFeature.name);
      }

      // Особенности выбранного легаси-варианта — со своими уровнями появления.
      for (const subspeciesFeature of selectedChoice?.features ?? []) {
        if (subspeciesFeature.isInformationalOnly) {
          continue;
        }

        pushSpeciesFeature(
          subspeciesFeature.name,
          describeGrantedSpells(subspeciesFeature),
          subspeciesFeature.level ?? 1,
        );

        appliedFeatureNames.add(subspeciesFeature.name);
      }
    });

    // Особенности записи-подвида — своей записью-источником.
    if (subspecies) {
      for (const subspeciesFeature of subspecies.features) {
        if (subspeciesFeature.isInformationalOnly) {
          continue;
        }

        pushSpeciesFeature(
          subspeciesFeature.name,
          describeGrantedSpells(subspeciesFeature),
          subspeciesFeature.level ?? 1,
          subspecies.name,
        );

        appliedFeatureNames.add(subspeciesFeature.name);
      }
    }

    rootUpdates.features = newFeatures;

    // --- Granted-заклинания: откатываем от предыдущего вида и добавляем новые ---
    const originalSpells = actor.value.spells ?? [];

    let updatedSpells = [...originalSpells];

    if (previousSpecies && previousSpeciesDef) {
      updatedSpells = rollbackSpeciesGrantedSpells(
        updatedSpells,
        previousSpeciesDef,
        previousSubspeciesDef,
      );
    }

    // Выдаём только заклинания от применённых особенностей (выбранных подвидов).
    const applicableGrantedSpells = resolvedGrantedSpells.filter((resolved) =>
      appliedFeatureNames.has(resolved.featureName),
    );

    updatedSpells = appendGrantedSpells(
      updatedSpells,
      applicableGrantedSpells,
      'species',
    );

    // Сравнение по длине недостаточно: удаление и добавление могут совпасть
    // по количеству, поэтому дополнительно сверяем ссылки поэлементно
    const spellsChanged =
      updatedSpells.length !== originalSpells.length
      || updatedSpells.some((spell, index) => spell !== originalSpells[index]);

    if (spellsChanged) {
      rootUpdates.spells = updatedSpells;
    }

    // --- Защиты вида: применяются актёру как пассивный активный эффект
    // (у актёров нет system.defenses). Защиты от урона — через флаги
    // resistance/immunity/vulnerability.*, иммунитеты к состояниям — через
    // поле conditionImmunities. Эффект помечен стабильным id-префиксом, что
    // позволяет снять прежний при смене/удалении вида, не задевая эффекты из
    // других источников. ---
    const damageDefenseFlags = collectDamageDefenseFlags(
      definition,
      chosenSubspecies,
      subspecies,
    );

    const speciesConditionImmunities = collectSpeciesConditionImmunities(
      definition,
      chosenSubspecies,
      subspecies,
    );

    const baseEffects = (actor.value.activeEffects ?? []).filter(
      (effect) => !isSpeciesProvidedEffect(effect),
    );

    const hasDefenses =
      damageDefenseFlags.length > 0 || speciesConditionImmunities.length > 0;

    // --- Синтетические эффекты блоков даров featData: модификаторы листа,
    // защиты (включая выбранные игроком), прибавки. Id стабилен по источнику —
    // по префиксу эффект снимается при смене/удалении вида. ---
    const grantEffects: ActiveEffect[] = [];

    for (const source of featDataSources.value) {
      const answers = state.value.featDataChoices[source.sourceKey];

      const grantEffect = buildFeatGrantEffect(
        source.sourceKey,
        source.sourceName,
        source.featData,
        {
          originPrefix: SPECIES_GRANT_EFFECT_PREFIX,
          ...SPECIES_GRANT_EFFECT_PRESENTATION,
        },
        {
          acquisitionLevel: characterLevel,
          walkSpeed: speciesMovement.walk,
          chosenDamageDefenses: resolveChosenDamageDefenses(
            source.featData,
            answers,
          ),
          chosenAbilities: resolveChosenAbilities(source.featData, answers),
        },
      );

      if (grantEffect) {
        grantEffects.push({
          ...grantEffect,
          id: `${SPECIES_GRANT_EFFECT_PREFIX}${source.sourceKey}`,
        });
      }
    }

    const updatedEffects = [
      ...baseEffects,
      ...(hasDefenses
        ? [
            buildSpeciesDefenseEffect(
              definition,
              damageDefenseFlags,
              speciesConditionImmunities,
            ),
          ]
        : []),
      ...collectSpeciesDeclaredEffects(
        definition,
        chosenSubspecies,
        characterLevel,
      ),
      ...(subspecies
        ? collectSpeciesDeclaredEffects(subspecies, [], characterLevel)
        : []),
      ...grantEffects,
    ];

    const originalEffects = actor.value.activeEffects ?? [];

    const effectsChanged =
      updatedEffects.length !== originalEffects.length
      || updatedEffects.some(
        (effect, index) => effect !== originalEffects[index],
      );

    if (effectsChanged) {
      rootUpdates.activeEffects = updatedEffects;
    }

    // --- Ресурсы блоков даров featData: «Скороход» лесного эльфа лежит в дарах
    // записи-подвида. Ресурсы прежнего вида, чьих источников у нового нет,
    // снимаются; тот же вид повторно сохраняет потраченное. Ступени выше
    // текущего уровня дают ресурс без зарядов — лист его не показывает, а
    // пересчёт на повышении уровня поднимет ---
    systemUpdates.classCounters = refreshSpeciesCounters(
      {
        ...actor.value,
        ...rootUpdates,
        system: { ...actor.value.system, ...systemUpdates },
      },
      actor.value.system.classCounters,
      featDataSources.value,
      state.value.featDataChoices,
    );

    // --- Черты, которые даёт вид: выбранные игроком и выданные дарами без
    // выбора. Считаются от листа с уже собранными обновлениями — чтобы владения
    // и эффекты черты легли на итог вида ---
    const withSpeciesUpdates: DnDActor = {
      ...actor.value,
      ...rootUpdates,
      system: { ...actor.value.system, ...systemUpdates },
    };

    const withFeats = applySpeciesGrantedFeats(
      withSpeciesUpdates,
      chosenCompendiumFeats.value,
      definition,
      characterLevel,
    );

    if (withFeats !== withSpeciesUpdates) {
      rootUpdates.features = withFeats.features;
      rootUpdates.spells = withFeats.spells;
      rootUpdates.activeEffects = withFeats.activeEffects;
      rootUpdates.token = withFeats.token;
      systemUpdates.proficiencies = withFeats.system.proficiencies;
      systemUpdates.classCounters = withFeats.system.classCounters;
    }

    return { systemUpdates, rootUpdates };
  }

  return {
    state,
    steps,
    currentStepIndex,
    currentStep,
    nextStep,
    prevStep,
    canProceed,
    isFinalStep,
    grantedSpellSources,
    subspeciesOptions,
    selectedSubspecies,
    featDataSources,
    featPickChoices,
    grantedFeatQuestions,
    needsCompendiumFeats,
    proficiencyBonus,
    choiceActor,
    featChoiceActor,
    buildUpdates,
  };
}
