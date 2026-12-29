import { LEVEL_BADGE_SUFFIX } from '../constants';

/**
 * Запись уровня для значка: «3 ур.». Приписка идёт из константы и уже
 * начинается с пробела, поэтому склейку делает функция, а не шаблон: две
 * подстановки подряд форматтер вправе разорвать переносом, и Vue добавил бы
 * между ними второй пробел.
 *
 * @param level - уровень получения умения
 * @returns подпись значка
 */
export function formatLevelBadge(level: number): string {
  return `${level}${LEVEL_BADGE_SUFFIX}`;
}
