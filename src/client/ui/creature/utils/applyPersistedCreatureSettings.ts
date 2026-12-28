import type { DnDCreature } from '@vtt/shared/system/dnd.js';

import { resolveCreatureHitPointsByRules } from '@vtt/shared/system/dnd.js';

/**
 * Применяет уже сохранённые настройки, не затирая остальные правки открытого
 * листа: из `system` берутся только поля, которые пишет окно настроек.
 *
 * @param creature - существо листа: черновик или его основа
 * @param updates - что записало окно настроек
 * @returns существо с сохранёнными настройками
 */
export function applyPersistedCreatureSettings(
  creature: DnDCreature,
  updates: Partial<DnDCreature>,
): DnDCreature {
  return {
    ...creature,
    ...updates,
    system: updates.system
      ? {
          ...creature.system,
          size: updates.system.size,
          hitPoints: updates.system.hitPoints,
          sneakAttackAutoAdd: updates.system.sneakAttackAutoAdd,
          autoRecharge: updates.system.autoRecharge,
          senseRanges: updates.system.senseRanges,
        }
      : creature.system,
  };
}

/**
 * Применяет сохранённые настройки к черновику листа. Хиты остаются черновика:
 * в нём могут быть несохранённые кости и Телосложение. Под новый размер они
 * пересчитываются, а при прежнем — нет: своё число хитов, вписанное ведущим, с
 * формулой не сходится, и пересчёт показал бы на листе чужое.
 *
 * @param creature - черновик листа
 * @param updates - что записало окно настроек
 * @returns черновик с сохранёнными настройками
 */
export function mergeCreatureSettingsIntoDraft(
  creature: DnDCreature,
  updates: Partial<DnDCreature>,
): DnDCreature {
  const mergedCreature = applyPersistedCreatureSettings(creature, updates);

  const draftCreature: DnDCreature = {
    ...mergedCreature,
    system: { ...mergedCreature.system, hitPoints: creature.system.hitPoints },
  };

  if (draftCreature.system.size === creature.system.size) {
    return draftCreature;
  }

  const hitPoints = resolveCreatureHitPointsByRules(draftCreature);

  return hitPoints
    ? { ...draftCreature, system: { ...draftCreature.system, hitPoints } }
    : draftCreature;
}
