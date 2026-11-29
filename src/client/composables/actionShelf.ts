/**
 * Полка действий системы — ряд постоянных кнопок слева от панели быстрого
 * доступа («Атака», «Прыжок», «Спрятаться»). Ядро даёт её с VTTG 0.9.725
 * (`ClientSystemAPI.actionShelf`); `compatibility.minimum` системы новее,
 * поэтому полка регистрируется без проверки наличия метода.
 *
 * Типы полки описаны здесь по контракту ядра.
 */

import type { SceneEntity } from '@vtt/shared';

/** Для кого собирается полка: выделенная сущность пользователя */
export interface ActionShelfContext {
  /** Выделенная сущность, которой пользователь вправе управлять */
  entityId: string | null;
  /** Она же целиком */
  entity: SceneEntity | null;
  /** Её фишка */
  tokenId: string | null;
  /** Пользователь — ведущий */
  isGM: boolean;
}

/** Кнопка полки */
export interface ActionShelfButton {
  /** Стабильный id кнопки в системе */
  id: string;
  /** Значок (`tabler:<имя>`) */
  icon: string;
  /** Подпись */
  label: string;
  /** Подсказка при наведении */
  tooltip?: string;
  /** Кнопка недоступна */
  disabled?: boolean;
  /** Почему недоступна */
  disabledReason?: string;
  /** Кнопка «включена»: подсветка */
  active?: boolean;
  /**
   * Горячая клавиша — код латинской буквы (`KeyQ`), как `KeyboardEvent.code`.
   * Ядро понимает её с VTTG 0.9.755; старое приложение поле отбрасывает.
   */
  hotkey?: string;
  /** Нажатие; у недоступной кнопки его может не быть */
  onClick?: (context: ActionShelfContext) => void | Promise<void>;
}

/** Провайдер полки: кнопки для выделенной сущности */
export interface ActionShelfProvider {
  /** До 10 кнопок; пусто — полки не видно */
  list: (context: ActionShelfContext) => ActionShelfButton[];
}
