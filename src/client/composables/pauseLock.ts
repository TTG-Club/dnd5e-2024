/**
 * На паузе не действуют. Мастер останавливает игру — и всё, что меняет бой,
 * ждёт: каст персонажа и существа, удар оружием и действие существа,
 * «Применить» у умения и «Использовать» у предмета, кнопка «При действии»,
 * «Вырваться».
 *
 * Приложение на паузе морозит карту и боевой канал: урон и эффекты не
 * проходят, шаблон области не ставится. Без своей проверки действие доходило
 * бы до этого отказа уже начатым — с открытым окном броска, заданным вопросом
 * или потраченным зарядом. Поэтому вход действия останавливается сам, второй
 * инструкцией — сразу за проверкой правки листа (`refuseWhileSheetEditing`).
 *
 * Паузой НЕ останавливается то, что боя не меняет: правка листа, броски
 * проверок и кубики в чат. Отдых и переключатели умений и предметов тоже идут
 * на паузе, пока касаются одного носителя. Если их срабатываниям нужны кости,
 * кости бросает сервер по событию правил: какие события он принимает на паузе,
 * решает система (`isClientEventAllowedOnPause`), и клиент спрашивает о том же
 * заранее ({@link refuseEventWhilePaused}). Ждёт конца паузы включение или
 * отдых, чьи срабатывания задевают других («получили урон — урон всем рядом»)
 * или двигают карту; приложение, которое таких событий на паузе не принимает,
 * держит всё, чему нужны кости. Боевой канал на паузе закрыт, поэтому своё
 * включение пишется частичной записью листа (`writeOwnState`,
 * `entityCombatWrite.ts`). Измерять и ставить шаблоны инструментом сцены на
 * паузе можно — это решает приложение, не система.
 *
 * Свободны от паузы мастер и роль с правом её снять. Второго стор приложения
 * прямо не называет ({@link isHeldByPause}).
 */

import type { SystemClientEvent } from '@vtt/shared/system/dnd.js';

import { useWorldStore } from '@/stores/worldStore';
import { buildEffectActionEvent } from '@vtt/shared/system/dnd.js';

import { useSystemToastStore } from '../stores/systemToastStore';
import { PAUSE_LOCK_LABELS } from '../ui/actor/constants';

/** Чем проверяется роль: сущностей с таким id не бывает */
const PAUSE_PROBE_ID = 'pause-probe';

/**
 * Событие, которое пауза держит всегда. На сервер оно не уходит: «примет»
 * значит, что паузой этот человек не связан.
 */
const PAUSE_PROBE_EVENT = buildEffectActionEvent(
  PAUSE_PROBE_ID,
  PAUSE_PROBE_ID,
);

/** Говорит человеку, что действие ждёт конца паузы */
function announcePauseLock(): void {
  useSystemToastStore().add({
    title: PAUSE_LOCK_LABELS.title,
    description: PAUSE_LOCK_LABELS.description,
    color: 'warning',
  });
}

/**
 * Держит ли пауза того, кто сейчас действует. `canPerformActions` освобождает
 * только мастера; помощника с правом снять паузу выдаёт ответ сервера на
 * событие, которое на паузе не идёт. Старое приложение ответа не знает — в нём
 * помощник ждёт вместе с игроками.
 *
 * @returns `true`, если игра на паузе и человек от неё не свободен
 */
export function isHeldByPause(): boolean {
  const worldStore = useWorldStore();

  return !(
    worldStore.canPerformActions
    || (typeof worldStore.canSendSystemEvent === 'function'
      && worldStore.canSendSystemEvent(PAUSE_PROBE_EVENT))
  );
}

/**
 * Останавливает действие, пока игра на паузе, и говорит почему. Отказ ничего
 * не тратит и ничего не пишет.
 *
 * @returns `true`, если действие надо остановить
 */
export function refuseWhilePaused(): boolean {
  if (!isHeldByPause()) {
    return false;
  }

  announcePauseLock();

  return true;
}

/**
 * Останавливает выбор целей на карте, пока она заморожена. Карту приложение
 * держит и для помощника с правом снять паузу — свободен от неё только мастер.
 *
 * @returns `true`, если выбирать на карте сейчас нельзя
 */
export function refuseWhileSceneFrozen(): boolean {
  if (useWorldStore().canPerformActions) {
    return false;
  }

  announcePauseLock();

  return true;
}

/**
 * Останавливает действие, чьё событие правил сервер на паузе не примет.
 * Приложение, которое ещё не умеет отвечать заранее, событий на паузе не
 * принимает вовсе — действие ждёт, как раньше.
 *
 * @param event - событие, которое уйдёт на сервер
 * @returns `true`, если действие надо остановить
 */
export function refuseEventWhilePaused(event: SystemClientEvent): boolean {
  const worldStore = useWorldStore();

  if (
    !isHeldByPause()
    || (typeof worldStore.canSendSystemEvent === 'function'
      && worldStore.canSendSystemEvent(event))
  ) {
    return false;
  }

  announcePauseLock();

  return true;
}
