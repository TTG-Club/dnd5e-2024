/**
 * Шаблон области на карте ради выбора получателей: применение с областью
 * («выдох в конусе 30 футов») и кнопка «При действии» с шаблоном («Дыхание
 * дракона»). Шаблон ставит тот, кто нажал, а после выбора он снимается —
 * остаются накрытые им сущности и его форма (по ней ложится зона).
 *
 * Тем же шаблоном показывают новое место зоны («Лунный луч»): от него берётся
 * только точка.
 *
 * @module system/dnd/client/areaTemplateTargets
 */

import type { CustomArea, MeasurementTemplate } from '@vtt/shared';
import type {
  ScenePosition,
  SpellAreaOfEffect,
} from '@vtt/shared/system/dnd.js';

import type { AreaTargetsInput } from './areaTargetChoice';

import { useSpellTemplateStore } from '@/stores/spellTemplateStore';
import { useWorldStore } from '@/stores/worldStore';
import { clampTokenTopLeftToScene, resolveGridCellSize } from '@vtt/shared';
import {
  areaOriginatesFromCaster,
  hexToTemplateColor,
  resolveAreaRadiusFeet,
} from '@vtt/shared/system/dnd.js';

import { resolveAreaTargets } from './areaTargetChoice';
import { discardSpellTemplate } from './spellResolutionShared';
import { useWorldEntities } from './useWorldEntities';

/** Цвет шаблона выбора получателей: нейтральный, типа урона у него нет */
const AREA_TEMPLATE_COLOR = 0x8b5cf6;

/**
 * Забирает размещённый шаблон с карты. Данные берутся до снятия: по ним
 * считаются получатели и место.
 *
 * @param templateId - размещённый шаблон
 * @returns данные шаблона; `undefined` — сцена их уже не держит
 */
function takePlacedTemplate(
  templateId: string,
): MeasurementTemplate | undefined {
  const template = useSpellTemplateStore().getPlacedTemplate(templateId);

  discardSpellTemplate(templateId);

  return template;
}

/**
 * Ставит на карту шаблон области и отдаёт тех, кого он задел. Шаблон после
 * этого снимается: он нужен только для выбора получателей и места зоны.
 *
 * Кого задел шаблон, решает общее правило области (`resolveAreaTargets`):
 * мёртвых он не задевает, а правило `areaChoice` среди эффектов источника
 * отсеивает накрытых и просит применившего отметить получателей.
 *
 * @param area - форма и размер шаблона
 * @param originEntityId - от чьей фишки ставится шаблон
 * @param maxDistance - предел расстояния до точки шаблона; `null` — без предела
 *   (у области от применившего не действует: она встаёт у его фишки)
 * @param source - что применяют: название и эффекты с правилом выбора
 * @param proceed - продолжение: задетые сущности без повторов и сам шаблон
 */
export function placeAreaTemplate(
  area: SpellAreaOfEffect,
  originEntityId: string,
  maxDistance: number | null,
  source: AreaTargetsInput['source'],
  proceed: (targetIds: string[], template: MeasurementTemplate) => void,
): void {
  useSpellTemplateStore().requestPlacement(
    area,
    AREA_TEMPLATE_COLOR,
    originEntityId,
    (templateId) => {
      const template = takePlacedTemplate(templateId);
      const scene = useWorldStore().currentScene;

      if (!template || !scene) {
        return;
      }

      resolveAreaTargets(
        {
          source,
          casterId: originEntityId,
          template,
          tokens: scene.tokens ?? [],
          gridSize: resolveGridCellSize(scene.gridSettings),
          scene,
          entities: useWorldEntities().getCurrentWorldEntities(),
        },
        (targets) => {
          proceed(
            targets.map((target) => target.id),
            template,
          );
        },
      );
    },
    maxDistance,
    false,
    areaOriginatesFromCaster(source),
  );
}

/**
 * Просит показать на карте, куда перенести зону: на указатель встаёт круг по её
 * габариту, и щелчок отдаёт его середину.
 *
 * Предел расстояния сцене не передаётся: она меряет его от фишки, а правила —
 * от зоны. Отмену размещения (правая кнопка, Esc) сцена не сообщает —
 * продолжение тогда просто не зовётся, поэтому тратить ход до него нельзя.
 *
 * @param area - зона, которую переносят
 * @param carrierId - чья кнопка нажата
 * @param proceed - продолжение: выбранная точка в координатах сцены
 */
export function requestAreaPoint(
  area: CustomArea,
  carrierId: string,
  proceed: (point: ScenePosition) => void,
): void {
  const scene = useWorldStore().currentScene;

  if (!scene) {
    return;
  }

  useSpellTemplateStore().requestPlacement(
    {
      shape: 'circle',
      size: resolveAreaRadiusFeet(area, scene.gridSettings),
      unit: 'ft',
      resizable: false,
    },
    hexToTemplateColor(area.color),
    carrierId,
    (templateId) => {
      const template = takePlacedTemplate(templateId);

      // Сцену могли сменить, пока выбирали точку: на другой она ничего не значит
      const placedScene = useWorldStore().currentScene;

      if (!template || placedScene?.id !== scene.id) {
        return;
      }

      // Шаблон можно поставить и за краем сцены, а зону оттуда уже не достать.
      // Точка — та же фишка без размера
      proceed(
        clampTokenTopLeftToScene(
          { x: template.originX, y: template.originY, size: 0 },
          placedScene,
        ),
      );
    },
  );
}
