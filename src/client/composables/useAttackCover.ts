/**
 * Укрытие цели в окне атаки: что показывает карта и что выбрал игрок.
 *
 * Карта не всегда передаёт, что стоит на сцене (бочка нарисована картинкой,
 * мастер описал кусты словами), поэтому найденное укрытие можно заменить
 * вручную. Прибавку к КД система кладёт сама (`getEntityArmorClass`), отсюда
 * уходит только степень.
 */

import type { ComputedRef, Ref } from 'vue';

import type {
  AttackFlagCategory,
  CoverDegree,
  GrantedCover,
} from '@vtt/shared/system/dnd.js';

import type { CoverChoice } from '../ui/actor/diceRollTypes';

import { computed, ref } from 'vue';

import { useTargetStore } from '@/stores/targetStore';
import {
  COVER_BONUS,
  COVER_DEGREE_LABELS,
  isAutoCoverEnabled,
  isGrantedCover,
  toGrantedCover,
} from '@vtt/shared/system/dnd.js';

import { DICE_ROLL_LABELS } from '../ui/actor/constants';
import { resolveAttackCover } from './sceneCover';

/** Что окно знает об атаке */
export interface AttackCoverSource {
  /** Атакующий */
  attackerId: string | undefined;
  /** Вид атаки; нет — это не атака */
  attackType: AttackFlagCategory | undefined;
  /** Само заклинание лишает цель укрытия */
  ignoresCover: boolean;
}

/** Укрытие цели в окне атаки */
export interface AttackCoverState {
  /** Выбор игрока */
  choice: Ref<CoverChoice>;
  /** Считает ли мир укрытие: выключено — в окне о нём ни слова */
  isEnabled: ComputedRef<boolean>;
  /** Укрытие, которое пойдёт в бросок */
  applied: ComputedRef<GrantedCover | undefined>;
  /** Что показывает карта — строкой под кнопками */
  detectedText: ComputedRef<string>;
}

/**
 * Укрытие, которое пойдёт в бросок: выбранное руками либо найденное на карте.
 *
 * @param choice - выбор игрока
 * @param detected - степень по карте
 * @param ignored - атака игнорирует укрытие
 * @returns укрытие с прибавкой либо `undefined`
 */
export function settleCoverChoice(
  choice: CoverChoice,
  detected: CoverDegree | undefined,
  ignored: boolean,
): GrantedCover | undefined {
  if (choice !== 'auto') {
    return isGrantedCover(choice) ? choice : undefined;
  }

  return ignored ? undefined : toGrantedCover(detected);
}

/**
 * Строка «что показывает карта».
 *
 * @param degree - степень; нет — неизвестна
 * @param ignored - атака игнорирует укрытие
 * @returns строка
 */
function describeDetectedCover(
  degree: CoverDegree | undefined,
  ignored: boolean,
): string {
  if (degree === undefined) {
    return DICE_ROLL_LABELS.coverDetectedUnknown;
  }

  if (degree === 'none') {
    return DICE_ROLL_LABELS.coverDetectedNone;
  }

  if (degree === 'total') {
    return DICE_ROLL_LABELS.coverDetectedTotal;
  }

  return [
    DICE_ROLL_LABELS.coverDetectedPrefix,
    COVER_DEGREE_LABELS[degree].toLowerCase(),
    DICE_ROLL_LABELS.coverBonusPrefix,
    String(COVER_BONUS[degree]),
    DICE_ROLL_LABELS.coverBonusSuffix,
    ignored ? DICE_ROLL_LABELS.coverIgnoredSuffix : '',
  ].join('');
}

/**
 * Укрытие выбранной цели для окна атаки. Следит за сменой цели и настройки
 * мастера, пока окно открыто.
 *
 * @param readSource - кто и чем атакует
 * @returns выбор, укрытие броска и подпись
 */
export function useAttackCover(
  readSource: () => AttackCoverSource,
): AttackCoverState {
  const targetStore = useTargetStore();
  const choice = ref<CoverChoice>('auto');

  const isEnabled = computed(
    () => isAutoCoverEnabled() && readSource().attackType !== undefined,
  );

  const detected = computed(() => {
    const { attackerId, attackType, ignoresCover } = readSource();
    const { targetActorId, targetTokenId } = targetStore;

    return isEnabled.value && attackType && targetActorId && targetTokenId
      ? resolveAttackCover({
          attackerId,
          attackType,
          target: { entityId: targetActorId, tokenId: targetTokenId },
          ignoresCover,
        })
      : { degree: undefined, ignored: false };
  });

  const applied = computed(() =>
    isEnabled.value
      ? settleCoverChoice(
          choice.value,
          detected.value.degree,
          detected.value.ignored,
        )
      : undefined,
  );

  const detectedText = computed(() =>
    describeDetectedCover(detected.value.degree, detected.value.ignored),
  );

  return { choice, isEnabled, applied, detectedText };
}
