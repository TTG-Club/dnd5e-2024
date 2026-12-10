/**
 * Замена одного выбранного заклинания при повышении уровня класса.
 *
 * Выбор заклинаний умения класса или подкласса с отметкой
 * {@link FeatChoice.rechooseOnLevelUp} разрешает, получая уровень класса,
 * заменить ОДНО из выбранных раньше заклинаний другим, подходящим под те же
 * условия: «Магические открытия» Коллегии знаний барда. Замена необязательна,
 * но сделанная наполовину — недоделка: убранное без взятого взамен лист потерял
 * бы молча.
 *
 * Здесь только правила: что можно заменить, полна ли и допустима ли замена,
 * как она снимает заклинание с листа и как меняется ответ игрока. Пул «на
 * какое» собирает обычный разбор выбора ({@link resolveFeatChoicePool}), а
 * кладёт новое заклинание на лист тот же путь, что и любое выбранное
 * (`collectFeatGrantedSpellSources`).
 *
 * @module system/dnd/choiceSpellSwap
 */

import type { DnDActor, Spell } from './dndEntities.js';
import type { FeatChoicePoolContext } from './featChoices.js';
import type { FeatChoice, FeatData } from './featTypes.js';

import {
  answeredSpellListClassKeys,
  resolveFeatChoicePool,
} from './featChoices.js';
import {
  normalizeSpellName,
  removeGrantedSpellOfFeature,
} from './grantedSpells.js';

/** Хвост ключа ответа «какое заклинание заменить». */
const SWAP_REMOVE_KEY_SUFFIX = '#swap-out';

/** Хвост ключа ответа «на какое заклинание». */
const SWAP_TAKE_KEY_SUFFIX = '#swap-in';

/** Запись, у выборов которой ищется замена: умение класса или подкласса. */
export interface ChoiceSpellSwapSource {
  /** Ключ умения */
  featureKey: string;
  /** Название умения: им подписаны выданные умением заклинания листа */
  featureName: string;
  /** Уровень класса, на котором умение получено */
  featureLevel: number;
  /** Дары умения с его выборами */
  featData?: FeatData;
}

/**
 * Замена, которую можно сделать на получаемом уровне: умение взято раньше, его
 * выбор заклинаний разрешает менять одно на уровень, и выбор уже сделан.
 */
export interface ChoiceSpellSwapOffer {
  /** Ключ умения */
  featureKey: string;
  /** Название умения */
  featureName: string;
  /** Ключ исходного выбора: под ним лист хранит ответ игрока */
  choiceKey: string;
  /**
   * Что можно заменить — id записей компендиума. Сразу после сбора это весь
   * ответ под ключом выбора; {@link narrowChoiceSpellSwapOffers} оставляет только
   * то, что лежит на листе выдачей этого умения.
   */
  knownSpellIds: string[];
  /**
   * Чего нельзя взять взамен: всё, что уже выбрано под этим ключом, — и раньше,
   * и на этом же уровне в шаге умений.
   */
  excludedSpellIds: string[];
  /** Ключ ответа «какое заклинание заменить» в ответах замены */
  removeKey: string;
  /**
   * Выбор «на какое заклинание»: тот же пул, что у исходного выбора, по одному
   * заклинанию, своим ключом. Класс, названный раньше ответом на выбор списка,
   * уже вписан в фильтр — ответа на тот выбор среди ответов замены нет.
   */
  takeChoice: FeatChoice;
}

/** Сделанная замена: что убрать и что взять взамен. */
export interface ChoiceSpellSwap {
  /** Ключ умения */
  featureKey: string;
  /** Название умения */
  featureName: string;
  /** Ключ исходного выбора */
  choiceKey: string;
  /** Убираемое заклинание — id записи компендиума */
  removeSpellId: string;
  /** Взятое взамен — id записи компендиума */
  takeSpellId: string;
  /** Выбор «на какое заклинание»: по нему новое заклинание кладётся на лист */
  takeChoice: FeatChoice;
}

/** Чем проверяется, что взятое взамен подходит под условия выбора. */
export interface ChoiceSpellSwapPoolCheck {
  /** Лист персонажа: по нему сужается пул */
  actor: DnDActor;
  /** Каталог и круг ячеек — как у пикера «на какое» */
  context: Omit<FeatChoicePoolContext, 'excludedValues'>;
}

/** Итог снятия заменённых заклинаний с листа. */
export interface ChoiceSpellSwapRemoval {
  /** Заклинания листа без убранных */
  spells: Spell[];
  /**
   * Замены, у которых с листа правда ушло заклинание. Только они правят ответ и
   * выдают новое: иначе на листе оказались бы оба.
   */
  appliedSwaps: ChoiceSpellSwap[];
}

/**
 * Значения без повторов, в порядке первого появления.
 *
 * @param values - значения
 */
function uniqueValues(values: ReadonlyArray<string>): string[] {
  return [...new Set(values)];
}

/**
 * Выбор «на какое заклинание» для замены: тот же фильтр, одно значение.
 *
 * Ссылка на выбор списка класса (`classesFromChoiceKey`) раскрывается в ключи
 * классов из сохранённого ответа: ответ лежит среди ответов класса, а пул замены
 * собирается по ответам самой замены, где его нет.
 *
 * @param choice - исходный выбор
 * @param takeKey - ключ ответа замены
 * @param answers - сохранённые ответы игрока
 * @returns выбор для пикера замены
 */
function buildTakeChoice(
  choice: FeatChoice,
  takeKey: string,
  answers: Readonly<Record<string, string[]>>,
): FeatChoice {
  const {
    scaling: _scaling,
    requiredLevel: _requiredLevel,
    countEqualsProficiencyBonus: _byBonus,
    // Замена сама и есть пересмотр: отметка у её вопроса лишь подписала бы его
    // второй раз
    rechooseOnLevelUp: _rechooseOnLevelUp,
    ...rest
  } = choice;

  if (!choice.spellFilter?.classesFromChoiceKey) {
    return { ...rest, key: takeKey, count: 1 };
  }

  const {
    classesFromChoiceKey: fromChoiceKey,
    classes: _classes,
    ...ownFilter
  } = choice.spellFilter;

  const answeredClassKeys = answeredSpellListClassKeys(answers[fromChoiceKey]);

  // Ответа про список нет — ссылка остаётся: пул тогда сужается так же, как у
  // исходного выбора без ответа, — перечисленными классами
  return answeredClassKeys.length > 0
    ? {
        ...rest,
        key: takeKey,
        count: 1,
        spellFilter: { ...ownFilter, classKeys: answeredClassKeys },
      }
    : { ...rest, key: takeKey, count: 1 };
}

/**
 * Замены заклинаний, которые можно сделать на получаемом уровне класса.
 *
 * Умение, полученное ровно на этом уровне, не предлагает замену: на нём выбор
 * только делают, менять ещё нечего. Выбор без сохранённого ответа — тоже.
 *
 * Ответы класса лежат под ключом выбора без умения, и у двух умений ключи могут
 * совпасть: тогда здесь в {@link ChoiceSpellSwapOffer.knownSpellIds} попадёт и
 * чужое. Сужает их до своего {@link narrowChoiceSpellSwapOffers} — по листу.
 *
 * @param sources - умения класса и подкласса персонажа
 * @param answers - сохранённые ответы игрока на выборы класса
 * @param classLevel - уровень класса, который получают
 * @param pendingAnswers - ответы, данные на этом же уровне (шаг умений): взятое
 * там второй раз взамен не берут
 * @returns замены уровня; пусто — заменять нечего
 */
export function collectChoiceSpellSwapOffers(
  sources: ReadonlyArray<ChoiceSpellSwapSource>,
  answers: Readonly<Record<string, string[]>>,
  classLevel: number,
  pendingAnswers: Readonly<Record<string, string[]>> = {},
): ChoiceSpellSwapOffer[] {
  const offers: ChoiceSpellSwapOffer[] = [];
  // Ступени роста выбора лежат под одним ключом — замена на ключ одна
  const seen = new Set<string>();

  for (const source of sources) {
    if (source.featureLevel >= classLevel) {
      continue;
    }

    for (const choice of source.featData?.choices ?? []) {
      if (
        !choice.rechooseOnLevelUp
        || (choice.type !== 'spell' && choice.type !== 'cantrip')
      ) {
        continue;
      }

      const scopedKey = `${source.featureKey}:${choice.key}`;
      const knownSpellIds = uniqueValues(answers[choice.key] ?? []);

      if (seen.has(scopedKey) || knownSpellIds.length === 0) {
        continue;
      }

      seen.add(scopedKey);

      offers.push({
        featureKey: source.featureKey,
        featureName: source.featureName,
        choiceKey: choice.key,
        knownSpellIds,
        excludedSpellIds: uniqueValues([
          ...knownSpellIds,
          ...(pendingAnswers[choice.key] ?? []),
        ]),
        removeKey: `${scopedKey}${SWAP_REMOVE_KEY_SUFFIX}`,
        takeChoice: buildTakeChoice(
          choice,
          `${scopedKey}${SWAP_TAKE_KEY_SUFFIX}`,
          answers,
        ),
      });
    }
  }

  return offers;
}

/**
 * Замены, у которых «что заменить» сужено до заклинаний, лежащих на листе
 * выдачей своего умения: ответ класса под общим ключом мог прийти от другого
 * умения, а снять с листа можно только то, что выдало это. Сверка по названию —
 * id компендиума запись листа не хранит; заклинание без записи в каталоге не
 * назвать, и заменить его нельзя.
 *
 * @param offers - замены уровня
 * @param actorSpells - заклинания листа
 * @param catalog - каталог заклинаний компендиума
 * @returns замены с суженным списком; пустой список — заменять у умения нечего
 */
export function narrowChoiceSpellSwapOffers(
  offers: ReadonlyArray<ChoiceSpellSwapOffer>,
  actorSpells: ReadonlyArray<Spell>,
  catalog: ReadonlyArray<Spell>,
): ChoiceSpellSwapOffer[] {
  const nameById = new Map(
    catalog.map((spell) => [spell.id, normalizeSpellName(spell.name)]),
  );

  return offers.map((offer) => {
    const granted = new Set(
      actorSpells
        .filter((spell) => spell.grantedByFeature === offer.featureName)
        .map((spell) => normalizeSpellName(spell.name)),
    );

    return {
      ...offer,
      knownSpellIds: offer.knownSpellIds.filter((spellId) => {
        const name = nameById.get(spellId);

        return name !== undefined && granted.has(name);
      }),
    };
  });
}

/**
 * Сколько замен сделано наполовину: выбрано, что убрать, но не что взять, или
 * наоборот. Такие замены держат шаг мастера — убранное без замены пропало бы с
 * листа молча, а взятое без убранного превысило бы число заклинаний умения.
 *
 * @param offers - замены уровня
 * @param selections - ответы замен по их ключам
 * @returns число недоделанных замен
 */
export function countIncompleteChoiceSpellSwaps(
  offers: ReadonlyArray<ChoiceSpellSwapOffer>,
  selections: Readonly<Record<string, string[]>>,
): number {
  return offers.filter((offer) => {
    const hasRemove = (selections[offer.removeKey]?.length ?? 0) > 0;
    const hasTake = (selections[offer.takeChoice.key]?.length ?? 0) > 0;

    return hasRemove !== hasTake;
  }).length;
}

/**
 * Замены, сделанные целиком и допустимые. Убираемое сверяется с тем, что можно
 * заменить, а взятое — с пулом «на какое»: ответ, оставшийся от прошлого
 * открытия мастера или от другого круга ячеек, ничего не меняет. Каталог ещё
 * не загружен — пул пуст, и замен нет.
 *
 * @param offers - замены уровня
 * @param selections - ответы замен по их ключам
 * @param poolCheck - лист и контекст пула для проверки взятого
 * @returns сделанные замены
 */
export function resolveChoiceSpellSwaps(
  offers: ReadonlyArray<ChoiceSpellSwapOffer>,
  selections: Readonly<Record<string, string[]>>,
  poolCheck: ChoiceSpellSwapPoolCheck,
): ChoiceSpellSwap[] {
  return offers.flatMap((offer) => {
    const removeSpellId = selections[offer.removeKey]?.[0];
    const takeSpellId = selections[offer.takeChoice.key]?.[0];

    if (
      !removeSpellId
      || !takeSpellId
      || !offer.knownSpellIds.includes(removeSpellId)
    ) {
      return [];
    }

    const pool = resolveFeatChoicePool(offer.takeChoice, poolCheck.actor, {
      ...poolCheck.context,
      excludedValues: offer.excludedSpellIds,
    });

    if (!pool.some((option) => option.value === takeSpellId)) {
      return [];
    }

    return [
      {
        featureKey: offer.featureKey,
        featureName: offer.featureName,
        choiceKey: offer.choiceKey,
        removeSpellId,
        takeSpellId,
        takeChoice: offer.takeChoice,
      },
    ];
  });
}

/**
 * Снимает с листа заклинания, убранные заменами. Замена, у которой снять нечего
 * (названия нет в каталоге, на листе заклинание лежит не выдачей умения), не
 * применяется вовсе: ни ответ, ни выдача нового её не увидят — иначе на листе
 * оказались бы и старое, и новое.
 *
 * @param spells - заклинания листа
 * @param swaps - сделанные замены
 * @param catalog - каталог заклинаний компендиума: по нему id даёт название
 * @returns лист без убранного и замены, которые правда что-то сняли
 */
export function applyChoiceSpellSwapRemovals(
  spells: ReadonlyArray<Spell>,
  swaps: ReadonlyArray<ChoiceSpellSwap>,
  catalog: ReadonlyArray<Spell>,
): ChoiceSpellSwapRemoval {
  const nameById = new Map(catalog.map((spell) => [spell.id, spell.name]));

  return swaps.reduce<ChoiceSpellSwapRemoval>(
    (result, swap) => {
      const name = nameById.get(swap.removeSpellId);

      if (!name) {
        return result;
      }

      const kept = removeGrantedSpellOfFeature(
        result.spells,
        swap.featureName,
        name,
      );

      return kept.length < result.spells.length
        ? { spells: kept, appliedSwaps: [...result.appliedSwaps, swap] }
        : result;
    },
    { spells: [...spells], appliedSwaps: [] },
  );
}

/**
 * Ответы игрока с применёнными заменами: взятое встаёт на место убранного. По
 * обновлённому ответу следующий уровень предложит новую замену, а пересмотр и
 * снятие класса увидят то, что на самом деле лежит на листе.
 *
 * @param answers - сохранённые ответы игрока
 * @param swaps - применённые замены ({@link applyChoiceSpellSwapRemovals})
 * @returns новые ответы; исходные не меняются
 */
export function applyChoiceSpellSwapsToAnswers(
  answers: Readonly<Record<string, string[]>>,
  swaps: ReadonlyArray<ChoiceSpellSwap>,
): Record<string, string[]> {
  return swaps.reduce<Record<string, string[]>>(
    (result, swap) => ({
      ...result,
      [swap.choiceKey]: (result[swap.choiceKey] ?? []).map((spellId) =>
        spellId === swap.removeSpellId ? swap.takeSpellId : spellId,
      ),
    }),
    { ...answers },
  );
}

/**
 * Ответы класса после уровня: ответы уровня ложатся поверх прошлых. Ключи,
 * исправленные заменой заклинаний, сливаются, а не затираются: новая ступень
 * того же выбора иначе унесла бы и замену, и всё выбранное раньше.
 *
 * @param previous - ответы прошлых уровней (уже с заменами)
 * @param levelAnswers - ответы, данные на этом уровне
 * @param mergedKeys - ключи, у которых ответ уровня добавляется к прошлому
 * @returns новые ответы; исходные не меняются
 */
export function mergeLevelChoiceAnswers(
  previous: Readonly<Record<string, string[]>>,
  levelAnswers: Readonly<Record<string, string[]>>,
  mergedKeys: ReadonlySet<string>,
): Record<string, string[]> {
  return Object.entries(levelAnswers).reduce<Record<string, string[]>>(
    (result, [key, values]) => ({
      ...result,
      [key]: mergedKeys.has(key)
        ? uniqueValues([...(result[key] ?? []), ...values])
        : [...values],
    }),
    { ...previous },
  );
}
