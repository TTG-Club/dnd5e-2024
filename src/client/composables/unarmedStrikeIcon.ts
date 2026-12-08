/**
 * Значок безоружного удара — свой кулак системы: на полке действий, в строке
 * листа, в окне настройки и в карточках чата.
 *
 * Отдельным модулем, а не в `unarmedStrikeAction.ts`: значок карточки чата
 * нужен удару оружием (`weaponAttackRoll.ts`), а модуль кнопки полки сам
 * зовёт удар оружием — импорт оттуда замкнул бы их друг на друга.
 */

import { resolveSystemChatIcon, resolveSystemIcon } from '../icons/systemIcons';
import { ACTION_SHELF_BUTTONS } from '../ui/stealth/hideLabels';

/**
 * Значок безоружного удара в окнах системы и на полке. Имя ему ядро даёт при
 * регистрации набора, поэтому оно берётся при рисовании, а не при загрузке
 * модуля.
 *
 * @returns имя значка для кнопки полки и `UIcon`
 */
export function resolveUnarmedStrikeIcon(): string {
  return resolveSystemIcon(
    ACTION_SHELF_BUTTONS.attackIcon,
    ACTION_SHELF_BUTTONS.attackFallbackIcon,
  );
}

/**
 * Значок безоружного удара в карточке чата: кулак, если ядро пускает значки
 * системы в блоки чата, иначе — запасной меч (`resolveSystemChatIcon`).
 *
 * @returns имя значка для `ChatBlock.icon`
 */
export function resolveUnarmedStrikeChatIcon(): string {
  return resolveSystemChatIcon(
    ACTION_SHELF_BUTTONS.attackIcon,
    ACTION_SHELF_BUTTONS.attackFallbackIcon,
  );
}
