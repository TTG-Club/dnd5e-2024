/**
 * Под-модуль системы D&D 5e: ЗАСАДА.
 *
 * Регистрирует полку действий системы слева от панели быстрого доступа:
 * «Безоружная атака» (пока недоступна), «Прыжок» (режим прыжка у ядра, `jumpAction.ts`),
 * «Полёт» и «Левитация», если эти виды у героя есть (`flightAction.ts`),
 * «Спрятаться» и «Поиск». «Спрятаться» в засаде горит, и нажатие на неё
 * выводит из засады. «Поиск» ищет за выделенную фишку — так ищет и игрок, и
 * ведущий за врага. Кнопок под сообщением о засаде нет: всё делается с полки.
 *
 * @module systems/dnd5e/modules/stealth
 */

import type { ActionShelfButton } from '@/core/registries/actionShelfRegistry';
import type { ClientSystemAPI } from '@/core/systemBootstrap';
import type { DnDSceneEntity } from '@vtt/shared/system/dnd.js';

import { findHiddenEffect } from '@vtt/shared/system/dnd.js';

import { buildFlightShelfButtons } from '../../composables/flightAction';
import {
  leaveHide,
  startHide,
  startSearch,
} from '../../composables/hideAction';
import {
  buildJumpShelfButton,
  JUMP_SHELF_BUTTON_BASE,
} from '../../composables/jumpAction';
import { useWorldEntities } from '../../composables/useWorldEntities';
import { resolveSystemIcon } from '../../icons/systemIcons';
import { ACTION_SHELF_BUTTONS, HIDE_ICON } from '../../ui/stealth/hideLabels';

/**
 * Зовёт действие полки за сущность, какой она стала к нажатию: полка могла
 * быть нарисована раньше последней правки.
 *
 * @param entityId - выделенная сущность
 * @param action - действие
 */
function runWithLiveEntity(
  entityId: string,
  action: (entity: DnDSceneEntity) => boolean,
): void {
  const entity = useWorldEntities().findCurrentDndEntity(entityId);

  if (entity) {
    action(entity);
  }
}

/**
 * «Безоружная атака» — одна и та же и у героя, и без него: пока в разработке. Значок —
 * свой кулак системы; имя ему ядро даёт при регистрации набора, поэтому
 * кнопка собирается при рисовании полки, а не при загрузке модуля.
 *
 * @returns кнопка «Безоружная атака»
 */
function buildAttackShelfButton(): ActionShelfButton {
  return {
    id: ACTION_SHELF_BUTTONS.attackId,
    icon: resolveSystemIcon(
      ACTION_SHELF_BUTTONS.attackIcon,
      ACTION_SHELF_BUTTONS.attackFallbackIcon,
    ),
    label: ACTION_SHELF_BUTTONS.attack,
    hotkey: ACTION_SHELF_BUTTONS.attackHotkey,
    disabled: true,
    disabledReason: ACTION_SHELF_BUTTONS.inDevelopment,
  };
}

/** Неизменная часть кнопки «Спрятаться» */
const HIDE_SHELF_BUTTON_BASE = {
  id: ACTION_SHELF_BUTTONS.hideId,
  icon: HIDE_ICON,
  label: ACTION_SHELF_BUTTONS.hide,
  hotkey: ACTION_SHELF_BUTTONS.hideHotkey,
} satisfies ActionShelfButton;

/** Неизменная часть кнопки «Поиск» */
const SEARCH_SHELF_BUTTON_BASE = {
  id: ACTION_SHELF_BUTTONS.searchId,
  icon: ACTION_SHELF_BUTTONS.searchIcon,
  label: ACTION_SHELF_BUTTONS.search,
  hotkey: ACTION_SHELF_BUTTONS.searchHotkey,
  tooltip: ACTION_SHELF_BUTTONS.searchTooltip,
} satisfies ActionShelfButton;

/** Погашенная кнопка, пока не выбран свой герой */
const NO_HERO_STATE = {
  disabled: true,
  disabledReason: ACTION_SHELF_BUTTONS.noHero,
} satisfies Partial<ActionShelfButton>;

/**
 * Кнопки полки, пока не выбран свой герой: тот же набор и порядок, что у
 * героя, но все погашены — полка не исчезает и не прыгает при выделении.
 *
 * @returns погашенные кнопки полки
 */
function buildIdleShelfButtons(): ActionShelfButton[] {
  return [
    buildAttackShelfButton(),
    { ...JUMP_SHELF_BUTTON_BASE, ...NO_HERO_STATE },
    {
      ...HIDE_SHELF_BUTTON_BASE,
      tooltip: ACTION_SHELF_BUTTONS.hideTooltip,
      ...NO_HERO_STATE,
    },
    { ...SEARCH_SHELF_BUTTON_BASE, ...NO_HERO_STATE },
  ];
}

/**
 * Регистрирует засаду: полку действий.
 *
 * @param api - API ядра для системы
 */
export function register(api: ClientSystemAPI): void {
  api.actionShelf({
    list: (context) => {
      const entity = useWorldEntities().findCurrentDndEntity(context.entityId);

      // Полка видна всегда: без своего героя — те же кнопки, но погашены
      if (!entity) {
        return buildIdleShelfButtons();
      }

      const hidden = findHiddenEffect(entity) !== undefined;

      return [
        buildAttackShelfButton(),
        buildJumpShelfButton(api, entity),
        ...buildFlightShelfButtons(api, entity, context.tokenId),
        {
          ...HIDE_SHELF_BUTTON_BASE,
          tooltip: hidden
            ? ACTION_SHELF_BUTTONS.hideActiveTooltip
            : ACTION_SHELF_BUTTONS.hideTooltip,
          active: hidden,
          // Горящая кнопка снимает засаду, а не бросает заново
          onClick: () =>
            runWithLiveEntity(entity.id, hidden ? leaveHide : startHide),
        },
        {
          ...SEARCH_SHELF_BUTTON_BASE,
          onClick: () => runWithLiveEntity(entity.id, startSearch),
        },
      ];
    },
  });
}
