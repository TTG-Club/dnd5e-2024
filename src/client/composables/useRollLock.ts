/**
 * Замок кнопки, которая бросает кубики. Пока сервер отвечает, кнопка занята:
 * второй щелчок бросил бы ещё раз.
 *
 * @module client/composables/useRollLock
 */

import type { Ref } from 'vue';

import { readonly, ref } from 'vue';

/** Состояние замка и запуск под ним */
export interface RollLock {
  /** Сервер ещё бросает */
  isRolling: Readonly<Ref<boolean>>;
  /**
   * Запускает действие, если прежнее уже закончилось. Сбой действия уходит
   * вызывающему, замок при этом снимается
   */
  runLocked: (action: () => Promise<void>) => Promise<void>;
}

/**
 * Заводит замок для кнопки компонента.
 *
 * @returns состояние замка и запуск под ним
 */
export function useRollLock(): RollLock {
  const isRolling = ref(false);

  /**
   * Запускает действие под замком.
   *
   * @param action - действие с броском
   */
  async function runLocked(action: () => Promise<void>): Promise<void> {
    if (isRolling.value) {
      return;
    }

    isRolling.value = true;

    try {
      await action();
    } finally {
      isRolling.value = false;
    }
  }

  return { isRolling: readonly(isRolling), runLocked };
}
