/**
 * Окно броска (`DiceRollModal`) — единственное место, откуда система его
 * открывает.
 *
 * Менеджер окон ядра узнаёт окно по ключу: `_modalKey`, иначе имя окна и `id`
 * из свойств. У окна броска без ключа ключ один на всё приложение — второй
 * вызов, пока первое окно открыто, свёрнуто или ещё закрывается, поднимал
 * ПРЕЖНЕЕ окно с прежними свойствами (оружие А под щелчком по оружию Б) и
 * возвращал `null`, а вызывающий тратил ход и ставил шаблон впустую. Здесь у
 * окна всегда свой ключ: случайный по умолчанию — каждое открытие получает
 * своё окно со своими свойствами; общий ключ передают только те, кому
 * повторное открытие должно поднимать уже открытое окно (инициатива
 * участника).
 *
 * Окна действий (оружие, заклинание, действие существа) открываются с ключом
 * источника: повторное действие того же источника той же сущности заменяет
 * своё прежнее окно новым, а не копит второе. Прежнее окно закрывается как
 * отменённое — его шаблон убирается, выбор снарядов сворачивается; окна
 * разных источников живут независимо.
 *
 * Ход и ресурсы действия (заряд, боеприпас) тратит бросок, а не открытие
 * окна: вызывающий отдаёт помощнику проверку и расход (`commit`). Проверка
 * идёт до кубиков, расход — когда они выпали, одним шагом с применением: если
 * сервер кубики не бросил, ничего не потрачено. Игру могли поставить на паузу,
 * пока окно стояло или кубики летели: урон приложение на паузе не пропустит,
 * поэтому такое действие ждёт в окне — с выпавшим и без расхода. Окно, закрытое без броска —
 * крестиком или заменой, — тоже ничего не потратило, и возвращать нечего.
 *
 * Отказ, сказанный во время этой проверки (ход уже занят, заряд ушёл),
 * показывается и в самом окне ({@link showRefusalInRollWindow}): окно
 * остаётся открытым, и одно уведомление в углу, которое ядро может увести в
 * колокольчик, оставляло его «залипшим» без причины.
 */

import { useModalManager } from '@/shared_ui/composables/useModalManager';
import { generateId } from '@vtt/shared';

import {
  DICE_ROLL_MODAL_KEY_PREFIX,
  PAUSE_LOCK_LABELS,
} from '../ui/actor/constants';
import { refuseWhilePaused } from './pauseLock';

/** Имя окна броска в менеджере окон ядра */
const DICE_ROLL_MODAL = 'DiceRollModal';

/** Свойство окна, в которое ложится обработчик закрытия */
const CLOSE_LISTENER_PROP = 'onUpdate:open';

/** Разделитель частей ключа источника */
const SOURCE_KEY_SEPARATOR = ':';

/** Чем действует сущность: от этого зависит, чьё окно заменяется */
export type RollSourceKind = 'weapon' | 'spell' | 'action';

/**
 * Проверка окна перед броском (`beforeRoll` окна): круг каста, тратится ли
 * ячейка и чья она. `false` — бросок не идёт, окно остаётся открытым
 */
export type RollValidator = (
  castLevel: number,
  consumeSlot: boolean,
  isPactSlot: boolean,
) => boolean;

/** Ячейка, выбранная в окне каста: круг, тратится ли она и чья */
export interface RollSlotChoice {
  castLevel: number;
  consumeSlot: boolean;
  isPactSlot: boolean;
}

/** Чем действие платит, когда бросок состоялся: ход, заряд, боеприпас */
export interface RollCommit {
  /**
   * Есть ли ещё чем платить: заряд мог уйти другим окном, ход — занят.
   * Причину отказа говорит сам. Зовётся до кубиков и ещё раз перед расходом.
   * Ячейка — из окна каста; окна нет — её и не выбирали
   */
  check: (slot?: RollSlotChoice) => boolean;
  /** Сам расход */
  spend: () => void;
}

/**
 * Держит ли оплаченное действие пауза. Причина — уведомлением и в самом окне.
 *
 * @returns `true`, если действие надо остановить
 */
function refusePausedRoll(): boolean {
  if (!refuseWhilePaused()) {
    return false;
  }

  showRefusalInRollWindow({
    title: PAUSE_LOCK_LABELS.title,
    description: PAUSE_LOCK_LABELS.description,
  });

  return true;
}

/**
 * Проверяет и тратит — одним шагом с применением.
 *
 * @param commit - проверка и расход
 * @param slot - ячейка, выбранная в окне каста
 * @returns `false`, если платить нечем или игра на паузе: ничего не потрачено
 */
export function commitRoll(commit: RollCommit, slot?: RollSlotChoice): boolean {
  if (refusePausedRoll() || !commit.check(slot)) {
    return false;
  }

  commit.spend();

  return true;
}

/** Как открыть окно броска */
export interface DiceRollWindowOptions {
  /** Ключ окна; нет — новый на каждое открытие */
  modalKey?: string;
  /**
   * Источник действия ({@link buildRollSourceKey}): открытое окно того же
   * источника закрывается, новое встаёт на его место. Нет — окно ничьё не
   * заменяет
   */
  sourceKey?: string;
  /**
   * Обработчик закрытия окна: ложится в свойства окна. Его зовёт и само окно,
   * закрываясь, и менеджер окон, когда помощник закрывает окно ради замены
   * (`closeModal` с признаком `notify`, VTTG 0.9.642)
   */
  onClose?: (isOpen: boolean) => void;
  /** Проверка перед броском: выбор целей и снарядов ещё в силе */
  validateRoll?: RollValidator;
  /**
   * Расход хода и ресурсов действия (заряд, боеприпас) — один раз на окно.
   * Платить уже не из чего — вызывающий сам сказал почему, действия нет, окно
   * остаётся
   */
  commit?: RollCommit;
  /**
   * Открытое окно источника не заменяется, а получает новые свойства на
   * месте: бросающий переключил вид атаки или хват в самом окне, и окно
   * обязано остаться там, где стоит, — без закрытия и нового появления.
   * Открытого окна нет — открывается новое, как обычно
   */
  inPlace?: boolean;
}

/** Окна действий по источнику: источник → id окна в менеджере окон */
const sourceWindows = new Map<string, string>();

/** Отказ броска, показанный в самом окне (свойство окна `refusal`) */
export interface RollWindowRefusal {
  /** Что не вышло */
  title: string;
  /** Почему */
  description?: string;
}

/** Свойство окна, в которое ложится отказ броска */
const REFUSAL_PROP = 'refusal';

/**
 * Окно, чей бросок сейчас проверяется (`beforeRoll`): проверка синхронна, и
 * отказ, сказанный в это время, относится к нему
 */
let checkingWindowId: string | null = null;

/**
 * Показывает отказ в окне броска, если он сказан во время проверки его
 * броска; иначе — ничего (отказ до окна или вне окна идёт только
 * уведомлением).
 *
 * @param refusal - что не вышло и почему
 * @returns `true`, если отказ лёг в окно
 */
export function showRefusalInRollWindow(refusal: RollWindowRefusal): boolean {
  if (checkingWindowId === null) {
    return false;
  }

  useModalManager().updateModalProps(checkingWindowId, {
    [REFUSAL_PROP]: refusal,
  });

  return true;
}

/** Id окна, которое проверка узнаёт только после открытия */
interface RollWindowHandle {
  id: string | null;
}

/**
 * Ключ источника действия: то же оружие, заклинание или действие той же
 * сущности.
 *
 * @param entityId - кто действует
 * @param kind - чем действует
 * @param sourceId - id оружия или заклинания; у действия существа — раздел и
 *   название (своего id у действия нет)
 * @returns ключ источника
 */
export function buildRollSourceKey(
  entityId: string,
  kind: RollSourceKind,
  sourceId: string,
): string {
  return [entityId, kind, sourceId].join(SOURCE_KEY_SEPARATOR);
}

/**
 * Открытое окно источника, в котором ещё не бросили. Окно, которое бросило
 * или закрыто, из учёта выбывает: оно уже закрывается само.
 *
 * @param sourceKey - источник действия
 * @returns id окна источника либо `undefined`
 */
function findOpenSourceWindow(sourceKey: string): string | undefined {
  const modalId = sourceWindows.get(sourceKey);

  const modal =
    modalId === undefined ? undefined : useModalManager().getModal(modalId);

  if (modalId !== undefined && modal?.props.open === true) {
    return modalId;
  }

  sourceWindows.delete(sourceKey);

  return undefined;
}

/**
 * Закрывает открытое окно источника как отменённое: окно сворачивает своё
 * действие само (`onCancel` — шаблон области), а о закрытии открывшему
 * сообщает менеджер окон — зовёт обработчик `onUpdate:open` из свойств окна
 * (шаблон и выбор снарядов заклинания персонажа). Ход и заряд прежнее окно не
 * тратило — их тратит бросок, — поэтому заменяющее окно потратит их один раз,
 * когда бросят в нём.
 *
 * Зовётся перед тем, как действие начнёт собирать новое окно: выбор снарядов
 * у заклинаний один на приложение, и прежнее окно обязано отпустить его
 * раньше, чем его займёт новое.
 *
 * @param sourceKey - источник действия
 * @returns `true`, если окно было и закрыто: новое встаёт на его место
 */
export function closeRollWindow(sourceKey: string): boolean {
  const modalId = findOpenSourceWindow(sourceKey);

  if (modalId === undefined) {
    return false;
  }

  sourceWindows.delete(sourceKey);
  useModalManager().closeModal(modalId, { notify: true });

  return true;
}

/** Проверка и расход окна — его свойства `beforeRoll` и `commitRoll` */
interface RollWindowGuards {
  /** До кубиков: бросать ещё можно */
  beforeRoll?: RollValidator;
  /** Кубики выпали: проверка ещё раз и расход */
  commitRoll?: RollValidator;
}

/**
 * Свойства окна из проверки и расхода вызывающего. Расход идёт один раз, даже
 * если окно позовёт его снова.
 *
 * @param validateRoll - проверка перед броском
 * @param commit - расход хода и ресурсов действия
 * @param handle - окно проверки: в него ляжет отказ, сказанный проверкой
 * @returns свойства окна; проверять и тратить нечего — пусто
 */
function buildRollGuards(
  validateRoll: RollValidator | undefined,
  commit: RollCommit | undefined,
  handle: RollWindowHandle,
): RollWindowGuards {
  let committed = false;

  /**
   * Выполняет проверку так, чтобы её отказ лёг в это окно.
   *
   * @param check - проверка
   * @returns итог проверки
   */
  const withWindowRefusal = (check: () => boolean): boolean => {
    checkingWindowId = handle.id;

    try {
      return check();
    } finally {
      checkingWindowId = null;
    }
  };

  return {
    ...(validateRoll || commit
      ? {
          beforeRoll: (castLevel, consumeSlot, isPactSlot) =>
            withWindowRefusal(
              () =>
                (!commit || committed || !refusePausedRoll())
                && (!validateRoll
                  || validateRoll(castLevel, consumeSlot, isPactSlot))
                && (!commit
                  || committed
                  || commit.check({ castLevel, consumeSlot, isPactSlot })),
            ),
        }
      : {}),
    ...(commit
      ? {
          commitRoll: (castLevel, consumeSlot, isPactSlot) => {
            committed ||= withWindowRefusal(() =>
              commitRoll(commit, { castLevel, consumeSlot, isPactSlot }),
            );

            return committed;
          },
        }
      : {}),
  };
}

/**
 * Открывает окно броска со своим ключом.
 *
 * Открытие окна ничего не тратит: ход, заряд и боеприпас вызывающий отдаёт в
 * `commit`, и они тратятся, когда кубики выпали. Размещённый до окна
 * шаблон при неудаче и отмене убирает вызывающий.
 *
 * @param props - свойства окна
 * @param options - ключ окна, источник действия и обработчик закрытия
 * @returns id окна (при обновлении на месте — прежнего); `null` — окно не
 *   открылось (окно с этим ключом уже есть, и менеджер поднял его)
 */
export function openDiceRollWindow(
  props: Record<string, unknown>,
  options: DiceRollWindowOptions = {},
): string | null {
  const { sourceKey, onClose, validateRoll, commit } = options;
  const handle: RollWindowHandle = { id: null };

  const windowProps = {
    ...props,
    ...buildRollGuards(validateRoll, commit, handle),
    ...(onClose ? { [CLOSE_LISTENER_PROP]: onClose } : {}),
  };

  if (sourceKey !== undefined) {
    const openModalId = options.inPlace
      ? findOpenSourceWindow(sourceKey)
      : undefined;

    if (openModalId !== undefined) {
      // Проверка прежнего броска не должна пережить обновление: без неё
      // прежний расход остался бы в окне, если у нового броска его нет
      useModalManager().updateModalProps(openModalId, {
        beforeRoll: undefined,
        commitRoll: undefined,
        [REFUSAL_PROP]: undefined,
        ...windowProps,
      });

      handle.id = openModalId;

      return openModalId;
    }

    closeRollWindow(sourceKey);
  }

  const modalId = useModalManager().openModal(DICE_ROLL_MODAL, {
    ...windowProps,
    _modalKey: options.modalKey ?? generateId(DICE_ROLL_MODAL_KEY_PREFIX),
  });

  if (modalId !== null && sourceKey !== undefined) {
    sourceWindows.set(sourceKey, modalId);
  }

  handle.id = modalId;

  return modalId;
}
