/**
 * Один спасбросок на несколько эффектов и порог провала: «Провал: цель
 * отравлена. Если цель проваливает спасбросок на 5 или больше, она также
 * получает состояние „бессознательный“».
 *
 * Общий бросок помечают в данных (`applySave.shared`), а не угадывают по
 * совпавшим характеристике и Сл: одинаковые спасброски бывают и у независимых
 * эффектов.
 *
 * @module system/dnd/effectSaveSharing
 */

import type { ActiveEffect, EffectSave } from './activeEffectTypes.js';
import type { ForcedSaveOutcome } from './savingThrowRequest.js';

import { resolveEffectSaveDc } from './effectAutomation.js';
import { listSaveAbilities } from './saveAbilityChoice.js';

/** Исход спасброска, по которому считается величина провала */
export interface SaveMarginOutcome {
  /** Итог броска с модификатором */
  total: number;
  /** Успешен ли спасбросок */
  passed: boolean;
  /** Исход засчитан без броска: числа условные */
  forced?: ForcedSaveOutcome;
}

/**
 * Провален ли спасбросок слабее, чем нужно эффекту: порог «на 5 или больше» не
 * набран, и эффект не срабатывает вовсе. У успеха и у эффекта без порога
 * ответ — нет. Засчитанный без броска провал порога не достигает: насколько
 * он провален, неизвестно.
 *
 * @param applySave - спасбросок эффекта
 * @param outcome - исход броска; нет — не бросали
 * @param dc - Сл, против которой бросали
 * @returns `true`, если провал до порога не дотянул
 */
export function missesSaveFailThreshold(
  applySave: Pick<EffectSave, 'failBy'> | undefined,
  outcome: SaveMarginOutcome | null | undefined,
  dc: number,
): boolean {
  if (applySave?.failBy === undefined || outcome?.passed) {
    return false;
  }

  if (!outcome || outcome.forced) {
    return true;
  }

  return dc - outcome.total < applySave.failBy;
}

/**
 * Ключ броска: общим он бывает только у спасбросков с одними
 * характеристиками и одной Сл.
 *
 * @param applySave - спасбросок эффекта
 * @param sourceDc - Сл источника, ею заменяется Сл 0
 * @returns ключ
 */
function buildSharedSaveKey(applySave: EffectSave, sourceDc: number): string {
  const abilities = listSaveAbilities(applySave).sort().join(',');

  return `${abilities}:${resolveEffectSaveDc(applySave.dc, sourceDc)}`;
}

/**
 * Делит эффекты со своим спасброском на группы: одна группа — один бросок.
 *
 * Помеченные эффекты с одинаковыми характеристикой и Сл бросаются вместе; к
 * ним присоединяется первый непомеченный — достаточно пометить дополнительный
 * эффект, а не оба. Остальные непомеченные бросают каждый сам.
 *
 * Первым в группе стоит эффект без порога провала: он основной, и по нему
 * считаются состояние и подпись броска.
 *
 * @param effects - эффекты цели со своим `applySave`
 * @param sourceDc - Сл источника, ею заменяется Сл 0
 * @returns группы в порядке эффектов
 */
export function groupEffectsBySharedSave(
  effects: readonly ActiveEffect[],
  sourceDc: number,
): ActiveEffect[][] {
  const groups: ActiveEffect[][] = [];
  const sharedGroups = new Map<string, ActiveEffect[]>();

  const sharedKeys = new Set(
    effects.flatMap((effect) =>
      effect.applySave?.shared
        ? [buildSharedSaveKey(effect.applySave, sourceDc)]
        : [],
    ),
  );

  for (const effect of effects) {
    if (!effect.applySave) {
      continue;
    }

    const key = buildSharedSaveKey(effect.applySave, sourceDc);
    const group = sharedGroups.get(key);

    // Непомеченный входит в группу один: второй такой же — отдельный бросок
    const joins =
      sharedKeys.has(key)
      && (effect.applySave.shared
        || !group?.some((member) => !member.applySave?.shared));

    if (joins && group) {
      group.push(effect);

      continue;
    }

    const created = [effect];

    groups.push(created);

    if (joins) {
      sharedGroups.set(key, created);
    }
  }

  return groups.map((group) => [
    ...group.filter((effect) => effect.applySave?.failBy === undefined),
    ...group.filter((effect) => effect.applySave?.failBy !== undefined),
  ]);
}
