/**
 * Кнопки «Полёт» и «Левитация» полки действий.
 *
 * Полёт и левитация — виды перемещения системы (`movementModes.ts`) со своей
 * Скоростью и правом менять высоту (VTTG 0.9.780). Кнопка есть, только когда
 * вид у героя есть: Скорость полёта (у существа или от эффекта «Полёт»), флаг
 * «Левитация». Нажатие включает вид СОСТОЯНИЕМ фишки
 * (`Token.activeMovementModeId`, `api.movementMode.setActive`): перетаскивание
 * меряется полётом, высота меняется, летун не падает.
 */

import type { ActionShelfButton } from '@/core/registries/actionShelfRegistry';
import type { ClientSystemAPI } from '@/core/systemBootstrap';
import type { DnDSceneEntity } from '@vtt/shared/system/dnd.js';

import { useWorldStore } from '@/stores/worldStore';
import {
  buildVerticalMovementModes,
  FLY_MOVEMENT_MODE_ID,
  LEVITATE_MOVEMENT_MODE_ID,
  LEVITATE_VERTICAL_FEET,
  resolveMovementModesState,
} from '@vtt/shared/system/dnd.js';

import { ACTION_SHELF_BUTTONS } from '../ui/stealth/hideLabels';
import { formatRulesFeetOnScene } from './sceneDistanceLabel';
import { resolveEntityStats } from './useResolvedStats';

/** Вид перемещения, которому полагается кнопка полки */
interface FlightButtonSpec {
  /** Id вида */
  modeId: string;
  /** Id кнопки */
  id: string;
  /** Значок */
  icon: string;
  /** Подпись */
  label: string;
  /**
   * Подсказка выключенной кнопки; функция — подсказка с расстоянием в
   * единицах текущей сцены
   */
  tooltip: string | (() => string);
  /** Подсказка горящей */
  activeTooltip: string;
}

/** Кнопки полки по видам — в порядке на полке */
const FLIGHT_BUTTON_SPECS: readonly FlightButtonSpec[] = [
  {
    modeId: FLY_MOVEMENT_MODE_ID,
    id: ACTION_SHELF_BUTTONS.flyId,
    icon: ACTION_SHELF_BUTTONS.flyIcon,
    label: ACTION_SHELF_BUTTONS.fly,
    tooltip: ACTION_SHELF_BUTTONS.flyTooltip,
    activeTooltip: ACTION_SHELF_BUTTONS.flyActiveTooltip,
  },
  {
    modeId: LEVITATE_MOVEMENT_MODE_ID,
    id: ACTION_SHELF_BUTTONS.levitateId,
    icon: ACTION_SHELF_BUTTONS.levitateIcon,
    label: ACTION_SHELF_BUTTONS.levitate,
    tooltip: () =>
      ACTION_SHELF_BUTTONS.levitateTooltip(
        formatRulesFeetOnScene(LEVITATE_VERTICAL_FEET),
      ),
    activeTooltip: ACTION_SHELF_BUTTONS.levitateActiveTooltip,
  },
];

/**
 * Подсказка выключенной кнопки: строка как есть, функция — с расстоянием в
 * единицах текущей сцены.
 *
 * @param spec - кнопка вида
 * @returns подсказка
 */
function resolveSpecTooltip(spec: FlightButtonSpec): string {
  return typeof spec.tooltip === 'string' ? spec.tooltip : spec.tooltip();
}

/**
 * Фишка героя на текущей сцене: выделенная, иначе первая.
 *
 * @param entityId - сущность
 * @param tokenId - выделенная фишка
 * @returns id фишки либо `undefined`
 */
function findEntityTokenId(
  entityId: string,
  tokenId: string | null,
): string | undefined {
  const tokens = useWorldStore().currentScene?.tokens ?? [];

  return (
    tokens.find((token) => token.id === tokenId && token.actorId === entityId)
    ?? tokens.find((token) => token.actorId === entityId)
  )?.id;
}

/**
 * Кнопки «Полёт» и «Левитация» для выделенного героя: только те виды, что у
 * него есть. Кнопка включает вид состоянием фишки — летун держится в воздухе
 * и меняет высоту; горящая — выключает, и фишку без опоры ядро уронит. Ядро
 * без включения состоянием кнопок не показывает: эффект «Полёт» там просто
 * даёт Скорость полёта.
 *
 * @param api - API ядра для системы
 * @param entity - выделенный герой
 * @param tokenId - его выделенная фишка
 * @returns кнопки полки; видов нет — пусто
 */
export function buildFlightShelfButtons(
  api: ClientSystemAPI,
  entity: DnDSceneEntity,
  tokenId: string | null,
): ActionShelfButton[] {
  // Включение вида СОСТОЯНИЕМ фишки (`Token.activeMovementModeId`): в типе
  // ядра `setActive` и `activeOf` необязательны, поэтому проверка остаётся
  const { setActive, activeOf } = api.movementMode;
  const heroTokenId = findEntityTokenId(entity.id, tokenId);

  if (!setActive || !activeOf || !heroTokenId) {
    return [];
  }

  const modes = buildVerticalMovementModes(
    resolveMovementModesState(entity, resolveEntityStats(entity)),
  );

  const activeModeId = activeOf(heroTokenId);

  return FLIGHT_BUTTON_SPECS.flatMap((spec): ActionShelfButton[] => {
    if (!modes.some((mode) => mode.id === spec.modeId)) {
      return [];
    }

    const active = activeModeId === spec.modeId;

    return [
      {
        id: spec.id,
        icon: spec.icon,
        label: spec.label,
        tooltip: active ? spec.activeTooltip : resolveSpecTooltip(spec),
        active,
        // Горящая кнопка приземляет, а не включает заново
        onClick: async () => {
          await setActive(heroTokenId, active ? null : spec.modeId);
        },
      },
    ];
  });
}
