/**
 * Укрытие D&D 2024: степени, прибавки и кто его игнорирует.
 *
 * Правило (PHB 2024, «Cover»): укрытие наполовину даёт +2 к КД и спасброскам
 * Ловкости, на три четверти — +5, за полным укрытием цель нельзя выбрать
 * напрямую. Степени не складываются — действует лучшая.
 *
 * Здесь только словарь правила, без сцены: степень по лучам считает
 * `coverGeometry.ts`, а кого и откуда спрашивать — `sceneCover.ts`.
 *
 * @module system/dnd/cover
 */

import type { EffectFlagKey } from './activeEffectTypes.js';
import type { DndIncomingAttackContext } from './effectPipeline.js';
import type { AbilityType } from './types.js';

/** Степени, которые дают прибавку к броску */
export const GRANTED_COVERS = ['half', 'threeQuarters'] as const;

/** Укрытие, которое даёт прибавку: полное не прибавляет — оно не даёт выбрать */
export type GrantedCover = (typeof GRANTED_COVERS)[number];

/** Степени укрытия от худшей к лучшей: порядок решает, какая сильнее */
export const COVER_DEGREES = ['none', ...GRANTED_COVERS, 'total'] as const;

/** Степень укрытия цели */
export type CoverDegree = (typeof COVER_DEGREES)[number];

/** Входящая атака вместе с укрытием цели от неё */
export interface CoveredAttackContext extends DndIncomingAttackContext {
  /** Укрытие цели; нет — цель открыта либо атака его игнорирует */
  cover?: GrantedCover;
}

/** Характеристика, спасброску которой помогает укрытие */
export const COVER_SAVE_ABILITY: AbilityType = 'dexterity';

/** Прибавка к КД и спасброскам Ловкости */
export const COVER_BONUS: Readonly<Record<GrantedCover, number>> = {
  half: 2,
  threeQuarters: 5,
};

/**
 * Укрытие с прибавкой ли это: значение приходит через ядро непрозрачным.
 *
 * @param value - проверяемое значение
 * @returns `true` для «наполовину» и «на три четверти»
 */
export function isGrantedCover(value: unknown): value is GrantedCover {
  return typeof value === 'string' && Object.hasOwn(COVER_BONUS, value);
}

/** Подписи степеней укрытия */
export const COVER_DEGREE_LABELS: Readonly<Record<CoverDegree, string>> = {
  none: 'Нет',
  half: 'Наполовину',
  threeQuarters: 'На три четверти',
  total: 'Полное',
};

/** Части пометки об укрытии в чате и подписях бросков */
const COVER_NOTE_PARTS = {
  prefix: 'Укрытие: ',
  bonusOpen: ' (+',
  bonusClose: ')',
} as const;

/** Вид атаки, как его знает бросок */
type CoverAttackType = 'melee' | 'ranged' | 'spell';

/** Каким флагом атака этого вида игнорирует укрытие; рукопашная — никаким */
const COVER_IGNORE_ATTACK_FLAGS: Readonly<
  Partial<Record<CoverAttackType, EffectFlagKey>>
> = {
  ranged: 'cover.ignore.rangedAttack',
  spell: 'cover.ignore.spellAttack',
};

/** Флаг «спасброски от заклинаний носителя — без укрытия» */
const COVER_IGNORE_SPELL_SAVE_FLAG: EffectFlagKey = 'cover.ignore.spellSave';

/**
 * Укрытие с прибавкой по степени. Полное сводится к трём четвертям: напрямую
 * такую цель не выбрать, но если бросок по ней всё же идёт (мастер решил, что
 * удар достаёт), защищает она не хуже, чем за бойницей.
 *
 * @param degree - степень укрытия; нет — сцена неизвестна
 * @returns укрытие с прибавкой либо `undefined`
 */
export function toGrantedCover(
  degree: CoverDegree | undefined,
): GrantedCover | undefined {
  if (degree === undefined || degree === 'none') {
    return undefined;
  }

  return degree === 'half' ? 'half' : 'threeQuarters';
}

/**
 * Прибавка укрытия к КД.
 *
 * @param cover - укрытие цели
 * @returns 0, 2 или 5
 */
export function getCoverBonus(cover: GrantedCover | undefined): number {
  return cover ? COVER_BONUS[cover] : 0;
}

/**
 * Прибавка укрытия к спасброску: помогает только Ловкости.
 *
 * @param ability - характеристика спасброска
 * @param cover - укрытие бросающего
 * @returns 0, 2 или 5
 */
export function getCoverSaveBonus(
  ability: AbilityType,
  cover: GrantedCover | undefined,
): number {
  return ability === COVER_SAVE_ABILITY ? getCoverBonus(cover) : 0;
}

/**
 * Игнорирует ли атака укрытие наполовину и на три четверти («Меткий стрелок»,
 * «Меткие заклинания»). Полное укрытие не игнорирует никто.
 *
 * @param attackerFlags - действующие флаги атакующего
 * @param attackType - вид атаки
 * @returns `true`, если прибавки к КД нет
 */
export function attackIgnoresCover(
  attackerFlags: ReadonlySet<string>,
  attackType: CoverAttackType,
): boolean {
  const flag = COVER_IGNORE_ATTACK_FLAGS[attackType];

  return flag !== undefined && attackerFlags.has(flag);
}

/**
 * Лишает ли заклинатель укрытия спасброски от своих заклинаний.
 *
 * @param casterFlags - действующие флаги заклинателя
 * @returns `true`, если прибавки к спасброску нет
 */
export function spellSaveIgnoresCover(
  casterFlags: ReadonlySet<string>,
): boolean {
  return casterFlags.has(COVER_IGNORE_SPELL_SAVE_FLAG);
}

/**
 * Пометка об укрытии: «Укрытие: наполовину (+2)».
 *
 * @param cover - укрытие
 * @returns пометка
 */
export function formatCoverNote(cover: GrantedCover): string {
  return [
    COVER_NOTE_PARTS.prefix,
    COVER_DEGREE_LABELS[cover].toLowerCase(),
    COVER_NOTE_PARTS.bonusOpen,
    String(COVER_BONUS[cover]),
    COVER_NOTE_PARTS.bonusClose,
  ].join('');
}
