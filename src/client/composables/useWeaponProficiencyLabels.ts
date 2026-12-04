import type { ComputedRef } from 'vue';

import type { WeaponCategory } from '@vtt/shared/system/dnd.js';

import { computed } from 'vue';

import {
  buildWeaponPropertyProficiencyKey,
  isWeaponProperty,
  parseWeaponPropertyProficiencyKey,
  WEAPON_CATEGORIES,
  weaponPropertyProficiencyLabel,
} from '@vtt/shared/system/dnd.js';

import { useSystemDataStore } from '../stores/systemDataStore';
import {
  WEAPON_PROF_LABELS,
  WEAPON_PROF_SHORT_LABELS,
} from '../ui/actor/constants';

/** Вариант выбора владения оружием в форме класса */
export interface WeaponProficiencyOption {
  /** Ключ владения */
  value: string;
  /** Подпись */
  label: string;
}

/** Что отдаёт {@link useWeaponProficiencyLabels} */
export interface WeaponProficiencyLabels {
  /** Подпись ключа владения; `isShort` — короткие подписи категорий */
  weaponProficiencyLabel: (key: string, isShort?: boolean) => string;
  /** Варианты «категория со свойством» для форм класса и даров */
  propertyProficiencyOptions: ComputedRef<WeaponProficiencyOption[]>;
}

/**
 * Подписи ключей владения оружием из данных класса — до того, как мастер
 * развернёт их в конкретные виды: категория, категория со свойством
 * («Воинское: фехтовальное») или конкретный вид. Названия свойств и видов
 * берутся из справочника мира.
 *
 * @returns функция подписи ключа и варианты «категория со свойством» для формы
 *   класса
 */
export function useWeaponProficiencyLabels(): WeaponProficiencyLabels {
  const systemDataStore = useSystemDataStore();

  /**
   * Название свойства из справочника мира: у мира оно может быть своё.
   *
   * @param propertyKey - ключ свойства оружия
   * @returns название или `undefined`, если мир свойства не прислал
   */
  function worldPropertyName(propertyKey: string): string | undefined {
    return systemDataStore.weaponProperties.find(
      (property) => property.key === propertyKey,
    )?.name;
  }

  /**
   * Подпись ключа владения оружием.
   *
   * @param key - ключ владения из данных класса
   * @param isShort - короткая подпись категорий (для компактных строк)
   * @returns подпись для показа
   */
  function weaponProficiencyLabel(key: string, isShort = false): string {
    const propertyProficiency = parseWeaponPropertyProficiencyKey(key);

    if (propertyProficiency) {
      return (
        weaponPropertyProficiencyLabel(
          key,
          worldPropertyName(propertyProficiency.property),
        ) ?? key
      );
    }

    const labels = isShort ? WEAPON_PROF_SHORT_LABELS : WEAPON_PROF_LABELS;

    return (
      labels[key]
      ?? systemDataStore.weaponBaseTypes.find(
        (baseType) => baseType.key === key,
      )?.name
      ?? key
    );
  }

  /**
   * Варианты «категория со свойством»: только сочетания, под которые в
   * справочнике есть хотя бы один вид, — пустое владение выбирать незачем.
   */
  const propertyProficiencyOptions = computed<WeaponProficiencyOption[]>(() =>
    WEAPON_CATEGORIES.flatMap((category: WeaponCategory) => {
      const categoryProperties = new Set(
        systemDataStore.weaponBaseTypes
          .filter((baseType) => baseType.category === category)
          .flatMap((baseType) => baseType.properties ?? []),
      );

      return systemDataStore.weaponProperties
        .filter((property) => categoryProperties.has(property.key))
        .flatMap((property) => {
          if (!isWeaponProperty(property.key)) {
            return [];
          }

          const value = buildWeaponPropertyProficiencyKey(
            category,
            property.key,
          );

          return [{ value, label: weaponProficiencyLabel(value) }];
        });
    }),
  );

  return { weaponProficiencyLabel, propertyProficiencyOptions };
}
