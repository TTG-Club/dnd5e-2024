/**
 * Настройки системы — варианты правил D&D, которые мастер включает для мира.
 *
 * Система только объявляет настройки (`VttSystem.getSystemSettings`): хранит
 * значения, рисует их в окне мастера и рассылает участникам ядро. Значения
 * возвращаются к правилам через хуки, куда ядро само их передаёт.
 *
 * @module systemSettings
 */

import type {
  DiagonalRule,
  MovementDiagonalRuleContext,
  SightLineRuleContext,
  SystemSettingDefinition,
  SystemSightLineRule,
} from '@vtt/shared';

/**
 * Ключ настройки «диагонали при движении 5-10-5-10». Хранится в мире, поэтому
 * менять его нельзя: выбор мастера молча вернётся к значению по умолчанию.
 */
export const DIAGONAL_MOVEMENT_SETTING_KEY = 'movement-diagonal-alternating';

/**
 * Ключ настройки «укрытие по стенам и существам». Хранится в мире — менять
 * нельзя.
 */
export const AUTO_COVER_SETTING_KEY = 'cover-auto';

/**
 * Ключ настройки «линия взгляда от углов клетки». Хранится в мире — менять
 * нельзя.
 */
export const CORNER_SIGHT_SETTING_KEY = 'sight-from-corners';

/**
 * Настройки системы в том порядке, в каком их видит мастер.
 *
 * Укрытие и линия взгляда от углов — правила самой редакции 2024 (PHB
 * «Cover», DMG «Line of Sight»), поэтому включены по умолчанию; выключатели
 * нужны столам, которые решают это на словах. Обе открыты игрокам: КД цели и
 * «вижу ли я её» считает клиент бросающего.
 *
 * Диагонали 5-10-5-10 — единственное отступление от редакции 2024: в её
 * книгах такого варианта нет, он взят из «Руководства мастера» 2014 года по
 * просьбе мастеров. Поэтому он выключен по умолчанию, а что он делает и
 * откуда взят, написано в описании (`description`, VTTG 1.0.111+) — оно
 * всегда видно под названием. Подсказки (`hint`) нет намеренно: ядро прячет
 * её под значок, а это мастер должен видеть сразу. VTTG старше 1.0.111
 * описание не знает и покажет одно название.
 *
 * Диагонали открыты игрокам (`playerReadable`): путь фишки считает и клиент
 * игрока, а закрытую настройку ядро ему не пришлёт — игрок увидел бы 30 футов
 * там, где сервер спишет 45.
 */
export const SYSTEM_SETTING_DEFINITIONS: readonly SystemSettingDefinition[] = [
  {
    key: AUTO_COVER_SETTING_KEY,
    label: 'Укрытие: считать автоматически',
    description:
      'Стены, закрытые двери и окна, а также существа на линии атаки дают'
      + ' цели укрытие: +2 или +5 к КД и спасброскам Ловкости. В окне атаки'
      + ' укрытие можно поменять вручную.\n'
      + 'Выключено — система укрытие не считает и не показывает, прибавки'
      + ' ведёт мастер.',
    type: 'boolean',
    default: true,
    playerReadable: true,
  },
  {
    key: CORNER_SIGHT_SETTING_KEY,
    label: 'Линия взгляда: от углов клетки',
    description:
      'Существо видит другое, если хотя бы из одного угла его места есть'
      + ' линия к любой части места цели — так написано в правилах 2024 года.\n'
      + 'Выключено — взгляд идёт из середины фишки. На туман войны настройка'
      + ' не влияет.',
    type: 'boolean',
    default: true,
    playerReadable: true,
  },
  {
    key: DIAGONAL_MOVEMENT_SETTING_KEY,
    label: 'Диагонали при движении: 5-10-5-10 футов',
    description:
      'Каждая вторая клетка по диагонали стоит 10 футов. Так считаются ход'
      + ' фишки и линейка; дальность атак, заклинаний и аур не меняется.\n'
      + 'Необязательный вариант из D&D 5e (2014) — в правилах 2024 года его'
      + ' нет.',
    type: 'boolean',
    default: false,
    playerReadable: true,
  },
];

/**
 * Правило диагоналей для движения по настройкам мира (VTTG 1.0.95+).
 *
 * Вариант правил включён — чередование 5-10-5-10; иначе система правило не
 * назначает, и ядро считает движение по правилу сцены, как дальности.
 *
 * @param context - что передало ядро: действующие значения настроек системы
 * @returns `'alternating'` при включённой настройке, иначе `undefined`
 */
export function pickMovementDiagonalRule(
  context: MovementDiagonalRuleContext,
): DiagonalRule | undefined {
  return context.settings[DIAGONAL_MOVEMENT_SETTING_KEY] === true
    ? 'alternating'
    : undefined;
}

/**
 * Включена ли настройка-выключатель. Значения ещё нет (мир поднимается, стор
 * не получил список) — действует умолчание из объявления.
 *
 * @param key - ключ настройки
 * @param value - значение от ядра
 * @returns `true`, если правило включено
 */
export function isSettingEnabled(key: string, value: unknown): boolean {
  if (typeof value === 'boolean') {
    return value;
  }

  return SYSTEM_SETTING_DEFINITIONS.some(
    (definition) => definition.key === key && definition.default === true,
  );
}

/**
 * Правило линии взгляда по настройкам мира: из угла места смотрящего к любой
 * части места цели (DMG 2024, «Line of Sight»).
 *
 * @param context - что передало ядро: действующие значения настроек системы
 * @returns правило либо `undefined` — ядро считает по-своему
 */
export function pickSightLineRule(
  context: SightLineRuleContext,
): SystemSightLineRule | undefined {
  return isSettingEnabled(
    CORNER_SIGHT_SETTING_KEY,
    context.settings[CORNER_SIGHT_SETTING_KEY],
  )
    ? { viewerPoints: 'corners', targetPoints: 'space' }
    : undefined;
}
