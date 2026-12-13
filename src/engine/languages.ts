/**
 * Языки для контракта `VttSystem` (`getLanguages` / `getEntityLanguages`).
 *
 * Кодов у языков в системе нет: на листе хранится название. Поэтому `id` и
 * `label` — это название, приведённое к одному виду: без крайних пробелов, а
 * язык из справочника — в написании справочника независимо от регистра. Так
 * один и тот же язык даёт одинаковый `id` у персонажа и у существа.
 */

import type { SystemLanguage } from '@vtt/shared';

import { isRecord } from '@vtt/shared';

import { parseActorLanguages, parseCreatureLanguages } from './calculations.js';
import { LANGUAGE_TYPES } from './consts.js';

/** Названия справочника по ключу без учёта регистра */
const REFERENCE_LANGUAGE_BY_KEY: ReadonlyMap<string, string> = new Map(
  LANGUAGE_TYPES.map((language) => [language.toLowerCase(), language]),
);

/**
 * Ключ сравнения названий языков: без учёта регистра.
 *
 * @param languageName - название без крайних пробелов
 * @returns ключ сравнения
 */
function toLanguageKey(languageName: string): string {
  return languageName.toLowerCase();
}

/**
 * Приводит названия языков к ответу ядру: обрезает пробелы, отбрасывает пустые,
 * языки справочника пишет как в справочнике, убирает повторы (без учёта
 * регистра; остаётся первое написание).
 *
 * @param languageNames - названия языков как в записи
 * @returns языки без повторов в исходном порядке
 */
export function toSystemLanguages(
  languageNames: readonly string[],
): SystemLanguage[] {
  const seenKeys = new Set<string>();
  const languages: SystemLanguage[] = [];

  for (const rawName of languageNames) {
    const trimmedName = rawName.trim();
    const languageKey = toLanguageKey(trimmedName);

    if (!trimmedName || seenKeys.has(languageKey)) {
      continue;
    }

    seenKeys.add(languageKey);

    const languageName =
      REFERENCE_LANGUAGE_BY_KEY.get(languageKey) ?? trimmedName;

    languages.push({ id: languageName, label: languageName });
  }

  return languages;
}

/**
 * Все языки справочника системы: стандартные, затем редкие.
 *
 * @returns языки справочника
 */
export function listReferenceLanguages(): SystemLanguage[] {
  return toSystemLanguages(LANGUAGE_TYPES);
}

/**
 * Языки, которые знает персонаж или существо. Переживает любой вход: чужой тип
 * сущности, нет полей, не массив, не строки — пустой список.
 *
 * - Персонаж: `system.proficiencies.languages`; без ключа `languages` — Общий
 *   по правилам, пустой список остаётся пустым.
 * - Существо: `system.languages`; приписка `languagesNote` в ответ не входит.
 *
 * @param entity - сущность в любом виде
 * @returns языки сущности без повторов
 */
export function listEntityLanguages(entity: unknown): SystemLanguage[] {
  if (!isRecord(entity)) {
    return [];
  }

  if (entity.entityType === 'actor') {
    const actorSystem = isRecord(entity.system) ? entity.system : {};

    return toSystemLanguages(parseActorLanguages(actorSystem.proficiencies));
  }

  if (entity.entityType === 'creature') {
    return toSystemLanguages(parseCreatureLanguages(entity.system));
  }

  return [];
}
