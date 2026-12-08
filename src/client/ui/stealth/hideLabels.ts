/**
 * Подписи засады и поиска: полка действий, сообщения чата и предупреждения.
 */

import type { EffectActionCost, HideCost } from '@vtt/shared/system/dnd.js';

import {
  HIDDEN_CONDITION_ICON,
  HIDE_CHECK_DC,
} from '@vtt/shared/system/dnd.js';

/** Значок засады: состояние, кнопка полки, сообщение */
export const HIDE_ICON = HIDDEN_CONDITION_ICON;

/** Значок поиска: кнопка полки */
export const SEARCH_ICON = 'tabler:eye-search';

/** Подписи засады и поиска */
export const HIDE_LABELS = {
  /** Название действия: заголовок окна проверки и предупреждений */
  title: 'Засада',
  /** Кнопка броска в окне проверки */
  rollButton: 'Спрятаться',
  /** Заголовок окна поиска */
  searchTitle: 'Поиск',
  /** Кнопка броска в окне поиска */
  searchRollButton: 'Искать',
  /**
   * Сообщение чата о засаде — дальше цена. Имени нет: чат и так показывает,
   * кто говорит
   */
  hiddenMessage: 'Входит в засаду',
  /** Вопрос о цене засады, когда её можно выбрать */
  costQuestion: 'Спрятаться действием или бонусным действием?',
  /** Дополнение под сообщением: Сл поиска — дальше число */
  searchDcPrefix: 'Сл поиска: ',
  /** Сообщение чата: сам вышел из засады (повторное нажатие «Спрятаться») */
  leftMessage: 'Выходит из засады',
  /**
   * Итог поиска: нашли — дальше найденные. Имени ищущего нет: его называет
   * шапка карточки броска
   */
  foundPrefix: 'Находит: ',
  /** Разделитель найденных */
  foundSeparator: ', ',
  /** Итог поиска: никого не нашли */
  nothingFoundMessage: 'Никого не находит',
  /** Предупреждение: не свой ход — дальше имя */
  notOwnTurnSuffix: ' действует только в свой ход',
  /** Предупреждение: состояния «В засаде» нет в мире */
  noConditionDescription: 'Состояние «В засаде» удалено из мира.',
} as const;

/** Цена засады — кнопки вопроса «действием или бонусным действием» */
export const HIDE_COST_OPTIONS: Readonly<Record<HideCost, string>> = {
  bonus: 'Бонусным действием',
  action: 'Действием',
};

/** Цена засады — продолжение сообщения «Входит в засаду» */
export const HIDE_COST_NOTES: Partial<Record<EffectActionCost, string>> = {
  action: ' действием',
  bonus: ' бонусным действием',
};

/**
 * Кнопки полки действий системы (слева от панели быстрого доступа). Клавиша
 * закреплена за самой кнопкой (поле `…Hotkey`: «Безоружная атака» — Q, «Прыжок» — W,
 * «Спрятаться» — E, «Поиск» — R), а не за её местом на полке: скрытая или
 * переставленная кнопка чужую клавишу не сдвигает. Клавиша — физический код
 * (`KeyboardEvent.code`): ядро жмёт кнопку по клавише в любой раскладке и само
 * показывает её в подсказке и в окне «Управление».
 */
export const ACTION_SHELF_BUTTONS = {
  attackId: 'attack',
  attack: 'Безоружная атака',
  /** Свой значок системы (`icons/systemIcons.ts`) — кулак */
  attackIcon: 'fist',
  /** Значок, если ядро не приняло набор значков системы */
  attackFallbackIcon: 'tabler:sword',
  attackHotkey: 'KeyQ',
  /**
   * Подсказка «Безоружной атаки» — одной строкой: ядро схлопывает переносы.
   * Числа уже подписи: бонус атаки со знаком, урон формулой плитки, Сл
   * захвата и толчка
   */
  attackTooltip: (
    attack: string,
    damage: string,
    damageType: string,
    maneuverDc: string,
  ): string =>
    `Атака ${attack} · ${`${damage} ${damageType}`.trim()} · Захват и толчок Сл ${maneuverDc}`,
  hideId: 'hide',
  hide: 'Спрятаться',
  hideHotkey: 'KeyE',
  hideActiveTooltip: 'Вы в засаде — нажмите, чтобы выйти',
  hideTooltip: `Засада: проверка Ловкости (Скрытность) Сл ${HIDE_CHECK_DC} — успех даёт состояние «В засаде»`,
  searchId: 'search',
  search: 'Поиск',
  searchIcon: SEARCH_ICON,
  searchHotkey: 'KeyR',
  searchTooltip:
    'Поиск: проверка Мудрости (Внимательность) — находит тех, кого видно (не сквозь стены, в пределах зрения), чья Сл не выше итога',
  jumpId: 'jump',
  jump: 'Прыжок',
  jumpIcon: 'tabler:arrow-bounce',
  jumpHotkey: 'KeyW',
  /*
   * Расстояния в подсказках прыжка и левитации — уже подписи в единицах
   * сцены («4,5 м»): подсказка описывает то, что произойдёт на карте
   * (`formatRulesFeetOnScene`)
   */
  jumpTooltip: (standing: string, running: string, runUp: string): string =>
    `Прыжок в длину: ${standing} с места, ${running} с разбегом ${runUp}. Наведите на клетку — увидите дальность, щёлкните — прыжок`,
  jumpStandingTooltip: (standing: string): string =>
    `Прыжок в длину с места: ${standing}. Наведите на клетку — увидите дальность, щёлкните — прыжок`,
  jumpFixedCostTooltip: (distance: string, cost: string): string =>
    `Прыжок: до ${distance} за ${cost} хода, без разбега. Наведите на клетку — увидите дальность, щёлкните — прыжок`,
  jumpActiveTooltip:
    'Режим прыжка: щёлкните клетку, чтобы прыгнуть. Escape, правый щелчок или эта кнопка — выйти',
  /** Причина недоступной кнопки «Прыжок» */
  jumpNoMovement: 'Нет хода на прыжок в этот ход',
  flyId: 'fly',
  fly: 'Полёт',
  flyIcon: 'tabler:feather',
  flyTooltip:
    'Взлететь: перемещение Скоростью полёта, над низкими стенами, с подъёмом и спуском; в воздухе не падает',
  flyActiveTooltip:
    'В полёте: перетаскивание меряется Скоростью полёта. Эта кнопка — приземлиться (без опоры — падение)',
  levitateId: 'levitate',
  levitate: 'Левитация',
  levitateIcon: 'tabler:arrows-vertical',
  levitateTooltip: (rise: string): string =>
    `Левитация: держится в воздухе, только вверх или вниз, до ${rise} за перемещение`,
  levitateActiveTooltip:
    'Левитация: фишка поднимается и опускается на месте. Эта кнопка — опуститься',
  /** Причина недоступной кнопки, пока не выбран свой герой */
  noHero: 'Выберите своего героя на сцене',
} as const;
