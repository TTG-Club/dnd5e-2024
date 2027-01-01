/**
 * Применение записи статблока: можно ли её совершить, как подписать кнопку и
 * как показать запись в чате. Общее для листа существа и карточки у фишки.
 */

import type {
  CreatureAction,
  CreatureActionSectionKey,
} from '@vtt/shared/system/dnd.js';

import { useChatStore } from '@/stores/chatStore';
import {
  getActionDescriptionMarkdown,
  hasCreatureActionRoll,
  resolveCreatureActionAttackBonus,
} from '@vtt/shared/system/dnd.js';

import { hasActionSelfEffects } from '../../../composables/effectActivationUse';
import { CREATURE_ACTION_MENU_LABELS } from '../constants';

/**
 * Есть ли у записи что совершить: бросок, эффекты на себя или трата хода
 * раздела статблока. Последнее даёт кнопку и записи без броска («Ловкий
 * побег»): иначе её бонусное действие не отметить, и «Замедление» пропустило
 * бы после неё удар.
 *
 * @param action - запись статблока
 * @param section - раздел статблока; у особенностей его нет
 * @returns `true`, если запись можно совершить
 */
export function canUseCreatureAction(
  action: CreatureAction,
  section: CreatureActionSectionKey | undefined,
): boolean {
  return (
    hasCreatureActionRoll(action)
    || hasActionSelfEffects(action)
    || section !== undefined
  );
}

/**
 * Подпись применения записи: «Атаковать» — только у атаки, в том числе без
 * записанного бонуса; спасбросок, область, автопопадание и запись без броска
 * «Используют».
 *
 * @param action - запись статблока
 * @returns подпись кнопки или пункта меню
 */
export function getCreatureActionUseLabel(action: CreatureAction): string {
  return resolveCreatureActionAttackBonus(action) !== undefined
    ? CREATURE_ACTION_MENU_LABELS.attack
    : CREATURE_ACTION_MENU_LABELS.use;
}

/**
 * Отправляет карточку записи в чат.
 *
 * @param action - запись статблока
 * @param isTrait - запись — особенность, а не действие
 */
export function shareCreatureAction(
  action: CreatureAction,
  isTrait: boolean,
): void {
  useChatStore().sendItemCard({
    cardType: 'feature',
    title: action.name,
    payload: JSON.stringify({
      name: action.name,
      description: getActionDescriptionMarkdown(action),
      featureType: isTrait ? 'feat' : 'feature',
    }),
  });
}
