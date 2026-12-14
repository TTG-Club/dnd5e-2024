/**
 * Быстрые шаблоны эффектов области (VTTG 0.9.1041): кнопки блока «Быстрые
 * шаблоны» на вкладке «Эффекты» окна настроек области. По нажатию ядро
 * добавляет области готовый эффект без окна настройки.
 *
 * Список живёт в системе, а не в ядре: флаги и модификаторы — правила D&D, и
 * что из них работает у области, знает только движок системы.
 */

import type { AreaEffectTemplate } from '@/core/systems/uiSystemRegistry';
import type { EffectChange, EffectFlagKey } from '@vtt/shared/system/dnd.js';

import { DEFAULT_EFFECT_CHANGE_PRIORITY } from '@vtt/shared/system/dnd.js';

/** Цена клетки труднопроходимой местности: вдвое дороже обычной */
const DIFFICULT_TERRAIN_COST = '2';

/**
 * Описание шаблона до сборки: подпись кнопки, иконка эффекта в списке эффектов
 * области, пояснение и суть эффекта
 */
interface AreaEffectTemplateSource {
  id: string;
  label: string;
  icon: string;
  hint: string;
  flags?: EffectFlagKey[];
  changes?: EffectChange[];
}

/** Шаблоны в порядке показа: местность, зрение, затем броски */
const AREA_EFFECT_TEMPLATE_SOURCES: readonly AreaEffectTemplateSource[] = [
  {
    id: 'difficult-terrain',
    label: 'Труднопроходимая местность',
    icon: 'tabler:mountain',
    hint: 'Каждая клетка области стоит вдвое больше движения',
    changes: [
      {
        key: 'terrain.movementCost',
        mode: 'override',
        value: DIFFICULT_TERRAIN_COST,
        priority: DEFAULT_EFFECT_CHANGE_PRIORITY,
      },
    ],
  },
  {
    id: 'impassable',
    label: 'Провал',
    icon: 'tabler:arrow-bar-to-down',
    hint: 'Яма, пропасть, ручей: пешком не пройти, только перепрыгнуть',
    flags: ['terrain.impassable'],
  },
  {
    id: 'speed-zero',
    label: 'Скорость 0',
    icon: 'tabler:anchor',
    hint: 'Существа в области не могут перемещаться',
    flags: ['speed.zero'],
  },
  {
    id: 'no-teleport',
    label: 'Без телепортации',
    icon: 'tabler:lock',
    hint: 'Существа в области не могут телепортироваться',
    flags: ['movement.teleportBlocked'],
  },
  {
    id: 'blinded',
    label: 'Ослепление',
    icon: 'tabler:eye-off',
    hint: 'Существа в области ничего не видят',
    flags: ['vision.blinded'],
  },
  {
    id: 'invisible',
    label: 'Невидимость',
    icon: 'tabler:ghost',
    hint: 'Существа в области невидимы',
    flags: ['vision.invisible'],
  },
  {
    id: 'attack-disadvantage',
    label: 'Помеха на атаки',
    icon: 'tabler:sword-off',
    hint: 'Существа в области атакуют с помехой',
    flags: ['attack.disadvantage'],
  },
  {
    id: 'attack-advantage',
    label: 'Преимущество на атаки',
    icon: 'tabler:sword',
    hint: 'Существа в области атакуют с преимуществом',
    flags: ['attack.advantage'],
  },
  {
    id: 'attacked-with-advantage',
    label: 'Лёгкая цель',
    icon: 'tabler:target-arrow',
    hint: 'По существам в области атакуют с преимуществом',
    flags: ['attacksAgainst.advantage'],
  },
  {
    id: 'attacked-with-disadvantage',
    label: 'Трудная цель',
    icon: 'tabler:shield-half',
    hint: 'По существам в области атакуют с помехой',
    flags: ['attacksAgainst.disadvantage'],
  },
  {
    id: 'save-disadvantage',
    label: 'Помеха на спасброски',
    icon: 'tabler:shield-off',
    hint: 'Существа в области делают все спасброски с помехой',
    flags: ['save.disadvantage'],
  },
  {
    id: 'healing-blocked',
    label: 'Без лечения',
    icon: 'tabler:heart-off',
    hint: 'Существа в области не восстанавливают хиты',
    flags: ['healing.blocked'],
  },
];

/** Быстрые шаблоны эффектов области для слота `UiSystem.areaEffectTemplates` */
export const DND_AREA_EFFECT_TEMPLATES: readonly AreaEffectTemplate[] =
  AREA_EFFECT_TEMPLATE_SOURCES.map((source) => ({
    id: source.id,
    label: source.label,
    hint: source.hint,
    effect: {
      name: source.label,
      description: source.hint,
      icon: source.icon,
      changes: source.changes ?? [],
      flags: source.flags ?? [],
    },
  }));
