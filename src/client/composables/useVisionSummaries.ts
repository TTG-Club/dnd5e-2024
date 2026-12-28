import type { ComputedRef, Ref } from 'vue';

/**
 * Итоги вкладки «Зрение»: сколько чувство даёт на деле и что его меняет — черты,
 * предметы, эффекты, ауры. Считаются по полям окна до сохранения, чтобы итог
 * менялся вместе с полем.
 */
import type {
  DnDSceneEntity,
  SenseRanges,
  VisionSenseKind,
} from '@vtt/shared/system/dnd.js';

import type { TokenVisionSettings } from '../ui/actor/tokenVision';

import { computed } from 'vue';

import {
  computeEntityVision,
  explainSense,
  formatSenseSummary,
  withVisionDraft,
} from '@vtt/shared/system/dnd.js';

import { listAmbientEffects } from './useResolvedStats';
import { useWorldDistance } from './worldDistance';

/** Итоги вкладки «Зрение» */
export interface VisionSummaries {
  /** Итог словами; нет — действует ровно своё значение */
  senses: Record<VisionSenseKind, string | undefined>;
  /** Зрение выключено, но на сцене его включают эффекты с тёмным зрением */
  enablesVision: boolean;
}

/** Итоги, пока сущность не найдена */
const NO_SUMMARIES: VisionSummaries = {
  senses: {
    darkvision: undefined,
    blindsight: undefined,
    truesight: undefined,
    tremorsense: undefined,
  },
  enablesVision: false,
};

/**
 * Считает итоги вкладки «Зрение» по полям окна.
 *
 * @param entity - персонаж или существо, чьи настройки открыты
 * @param vision - поля зрения фишки
 * @param senseRanges - свои дальности особых чувств
 * @returns итоги с источниками
 */
export function useVisionSummaries(
  entity: () => DnDSceneEntity | null,
  vision: Ref<TokenVisionSettings>,
  senseRanges: Ref<SenseRanges>,
): ComputedRef<VisionSummaries> {
  const { measure } = useWorldDistance();

  return computed(() => {
    const current = entity();

    if (!current) {
      return NO_SUMMARIES;
    }

    const draft = withVisionDraft(current, {
      vision: vision.value,
      senseRanges: senseRanges.value,
    });

    const options = {
      ambientEffects: listAmbientEffects(current.id),
      measure: measure.value,
    };

    const summarize = (kind: VisionSenseKind): string | undefined =>
      formatSenseSummary(explainSense(draft, kind, options), measure.value);

    return {
      senses: {
        darkvision: summarize('darkvision'),
        blindsight: summarize('blindsight'),
        truesight: summarize('truesight'),
        tremorsense: summarize('tremorsense'),
      },
      enablesVision:
        !vision.value.enabled && computeEntityVision(draft).enabled === true,
    };
  });
}
