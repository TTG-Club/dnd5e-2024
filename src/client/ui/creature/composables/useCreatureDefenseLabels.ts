import { computed } from 'vue';

import { listConditions } from '@vtt/shared/system/dnd.js';

import { useSystemDataStore } from '../../../stores/systemDataStore';
import { CREATURE_SHEET_LABELS } from '../constants';

/** Названия ключей защит существа */
export interface CreatureDefenseLabels {
  /** Название типа урона, состояния или пробивания; незнакомый ключ — как есть */
  getDefenseLabel: (key: string) => string;
}

/**
 * Названия защит существа: типы урона из справочника мира, состояния и виды
 * пробивания. Общие для листа существа и карточки у фишки.
 *
 * @returns название по ключу
 */
export function useCreatureDefenseLabels(): CreatureDefenseLabels {
  const systemDataStore = useSystemDataStore();

  const labels = computed<ReadonlyMap<string, string>>(
    () =>
      new Map([
        ['bypass-adamantine', CREATURE_SHEET_LABELS.bypassAdamantine],
        ['bypass-magical', CREATURE_SHEET_LABELS.bypassMagical],
        ['bypass-silvered', CREATURE_SHEET_LABELS.bypassSilvered],
        ...systemDataStore.damageTypes.map((damageType): [string, string] => [
          damageType.key,
          damageType.name,
        ]),
        ...listConditions().map((condition): [string, string] => [
          condition.key,
          condition.nameRu,
        ]),
      ]),
  );

  return {
    getDefenseLabel: (key) => labels.value.get(key) ?? key,
  };
}
