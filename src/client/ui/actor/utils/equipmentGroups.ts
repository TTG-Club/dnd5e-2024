import type { DnDGameItem } from '@vtt/shared/system/dnd.js';

import { ACTOR_EQUIPMENT_TAB_LABELS } from '../constants';

/** Группа списка снаряжения: ключ и заголовок над строками */
export interface EquipmentGroup {
  /** Ключ группы: тип предмета либо ключ группы «Прочее» */
  type: string;
  /** Заголовок группы на листе */
  label: string;
}

/** Группа «Прочее»: всё, у чего нет своей группы */
const EQUIPMENT_OTHER_GROUP: EquipmentGroup = {
  type: 'other',
  label: ACTOR_EQUIPMENT_TAB_LABELS.sectionOther,
};

/** Группы, у которых ключ совпадает с типом предмета */
const EQUIPMENT_TYPED_GROUPS: EquipmentGroup[] = [
  { type: 'weapon', label: ACTOR_EQUIPMENT_TAB_LABELS.sectionWeapons },
  { type: 'equipment', label: ACTOR_EQUIPMENT_TAB_LABELS.sectionEquipment },
  { type: 'tool', label: ACTOR_EQUIPMENT_TAB_LABELS.sectionTools },
];

const EQUIPMENT_TYPED_GROUP_KEYS = new Set(
  EQUIPMENT_TYPED_GROUPS.map((group) => group.type),
);

/** Группы списка снаряжения в порядке показа; «Прочее» — последней */
export const EQUIPMENT_GROUPS: EquipmentGroup[] = [
  ...EQUIPMENT_TYPED_GROUPS,
  EQUIPMENT_OTHER_GROUP,
];

/**
 * Группа списка, в которой показан предмет. Одно правило и для раскладки по
 * группам, и для перестановки: предмет двигают только внутри своей группы.
 *
 * @param item - предмет инвентаря
 * @returns ключ группы
 */
export function getEquipmentGroupType(item: DnDGameItem): string {
  return EQUIPMENT_TYPED_GROUP_KEYS.has(item.type)
    ? item.type
    : EQUIPMENT_OTHER_GROUP.type;
}
