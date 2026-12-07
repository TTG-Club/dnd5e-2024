import type { ClientSystemAPI } from '@/core/systemBootstrap';

import { compareVersions, HOST_CONTRACT } from '@vtt/shared';

/**
 * Свои значки системы — те, которых нет в наборе tabler. Нарисованы в его
 * стиле: поле 24×24, контур толщиной 2, скруглённые концы, цвет
 * `currentColor` — чтобы значок красился цветом кнопки, как значки ядра.
 *
 * Атрибуты контура стоят на обёртке `<g>`: ядро вставляет только разметку
 * внутри `<svg>`, атрибуты корня в набор не попадают.
 */
const SYSTEM_ICON_BODIES = {
  /**
   * Кулак под 45°, как меч tabler, — безоружная атака. Четыре пальца разной
   * длины (средний выше, мизинец ниже) и большой поперёк них.
   */
  fist:
    '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" transform="rotate(45 12 12)">'
    + '<path d="M5 12V8a1.75 1.75 0 0 1 3.5 0V7a1.75 1.75 0 0 1 3.5 0V8.5a1.75 1.75 0 0 1 3.5 0V10a1.75 1.75 0 0 1 3.5 0v3c0 2.5 -1.5 4 -3 5v2.5"/>'
    + '<path d="M5 12v1c0 2.5 1.5 4 3 5v2.5"/>'
    + '<path d="M8.5 8v4"/>'
    + '<path d="M12 8.5v3.5"/>'
    + '<path d="M15.5 10v2"/>'
    + '<path d="M5 12h8.5a2 2 0 0 1 0 4h-2.5"/>'
    + '</g>',
} as const satisfies Record<string, string>;

/** Имя своего значка системы */
export type SystemIconName = keyof typeof SYSTEM_ICON_BODIES;

/** Сторона поля значков набора — как у tabler */
const SYSTEM_ICON_SIZE = 24;

/**
 * Префикс, под которым ядро приняло набор. Его даёт ядро, а не `SYSTEM_ID`:
 * копия системы грузится под id своей папки. `null` — набор не принят.
 */
let registeredIconPrefix: string | null = null;

/**
 * Регистрирует свои значки системы в наборе значков ядра (VTTG 0.9.1060+).
 * Зовётся до под-модулей: их кнопки берут имена значков отсюда.
 *
 * @param api - API ядра для системы
 */
export function registerSystemIcons(api: ClientSystemAPI): void {
  registeredIconPrefix = api.registerIcons({
    icons: Object.fromEntries(
      Object.entries(SYSTEM_ICON_BODIES).map(([name, body]) => [
        name,
        { body },
      ]),
    ),
    width: SYSTEM_ICON_SIZE,
    height: SYSTEM_ICON_SIZE,
  });
}

/**
 * Полное имя своего значка системы для строки значка (`<префикс>:<имя>`).
 * Если ядро набор не приняло (причина — в консоли), отдаёт запасной значок
 * tabler, чтобы кнопка не осталась пустым квадратом.
 *
 * @param name - имя своего значка
 * @param fallback - значок tabler на случай непринятого набора
 * @returns имя значка для `UIcon` и кнопок ядра
 */
export function resolveSystemIcon(
  name: SystemIconName,
  fallback: string,
): string {
  return registeredIconPrefix ? `${registeredIconPrefix}:${name}` : fallback;
}

/**
 * С этой версии контракта хоста блоки чата принимают значок набора системы
 * (`<id системы>:<имя>`). Ядро с контрактом ниже бракует такой блок целиком —
 * карточка в ленте остаётся голой подписью броска.
 */
export const CHAT_SYSTEM_ICONS_CONTRACT_VERSION = '2.3.0';

/**
 * Значок своего набора системы для блока карточки чата — единственное место,
 * где решается, пустит ли его ядро. Свой значок идёт, только если ядро
 * приняло набор и его контракт хоста не ниже
 * {@link CHAT_SYSTEM_ICONS_CONTRACT_VERSION}; иначе — запасной tabler.
 *
 * Версия контракта — константа `HOST_CONTRACT` из `@vtt/shared`: на клиенте
 * это модуль самого ядра из реестра хоста, поэтому в ней версия приложения,
 * в котором система запущена, а не той, с которой её собирали.
 *
 * @param name - имя своего значка
 * @param fallback - значок tabler для старого ядра и непринятого набора
 * @param hostContractVersion - версия контракта хоста; по умолчанию — ядра,
 *   в котором запущена система
 * @returns имя значка для `ChatBlock.icon`
 */
export function resolveSystemChatIcon(
  name: SystemIconName,
  fallback: string,
  hostContractVersion: string = HOST_CONTRACT.contractVersion,
): string {
  const acceptsSystemIcons =
    compareVersions(hostContractVersion, CHAT_SYSTEM_ICONS_CONTRACT_VERSION)
    >= 0;

  return acceptsSystemIcons ? resolveSystemIcon(name, fallback) : fallback;
}
