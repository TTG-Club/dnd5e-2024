/**
 * Заклинания «сразу после попадания» — время накладывания
 * `bonus-action-after-hit` (PHB 2024: бонусное действие, которое совершают
 * сразу после попадания по существу рукопашным оружием или безоружным
 * ударом; так устроены кары паладина).
 *
 * Правило общее и про конкретные заклинания ничего не знает: попал в свой
 * ход рукопашным ударом — система один раз предлагает наложить любое
 * готовое заклинание с этим временем, которое сейчас можно наложить и
 * оплатить. Наложенное идёт по цели этого удара, а урон его костей — «от
 * этой атаки»: при критическом попадании кости удваиваются тем же правилом,
 * что кости оружия.
 *
 * Здесь — чистые решения: годится ли удар и что предлагать. Вопрос и сам
 * каст — у клиента бьющего (`afterHitSpellCast.ts`): удар, окно броска и
 * каст заклинания живут там.
 */

import type { EntityActionBlocks } from './actionRestrictions.js';
import type { AttackFlagCategory } from './attackUtils.js';
import type { DnDActor, Spell } from './dndEntities.js';
import type { SpellFreeCast } from './spellFreeCast.js';
import type { SpellCastingTimeUnit } from './spellTypes.js';

import { findSpellCastBlock } from './actionRestrictions.js';
import { isSpellReady } from './preparedSpells.js';
import { resolveSpellFreeCast } from './spellFreeCast.js';

/** Время накладывания «бонусное действие сразу после попадания» */
export const AFTER_HIT_CASTING_TIME: Extract<
  SpellCastingTimeUnit,
  'bonus-action-after-hit'
> = 'bonus-action-after-hit';

/** Вид атаки, после попадания которой предлагается заклинание */
const AFTER_HIT_ATTACK_CATEGORY: AttackFlagCategory = 'melee';

/**
 * Накладывается ли заклинание сразу после попадания.
 *
 * @param spell - заклинание
 * @returns `true` для времени `bonus-action-after-hit`
 */
export function isAfterHitSpell(
  spell: Pick<Spell, 'castingTimeUnit'>,
): boolean {
  return spell.castingTimeUnit === AFTER_HIT_CASTING_TIME;
}

/** Что известно об ударе, когда его урон уже брошен */
export interface AfterHitStrike {
  /** Попал ли удар: `undefined` — неизвестно (цели не было) */
  landed: boolean | undefined;
  /** Вид атаки удара */
  attackType: AttackFlagCategory;
  /** Цели удара */
  targetIds: readonly string[];
  /** Идёт ли ход бьющего; вне боя хода нет — считается своим */
  isOwnTurn: boolean;
}

/**
 * Годится ли удар для заклинания «после попадания»: известное попадание
 * рукопашной атакой (оружием или безоружным ударом — оба рукопашные) по одной
 * цели в свой ход. Дальнобойная атака, промах, удар без цели или по
 * нескольким целям, удар вне своего хода — нет.
 *
 * @param strike - удар
 * @returns `true`, если после удара можно предлагать заклинание
 */
export function isAfterHitStrike(strike: AfterHitStrike): boolean {
  return (
    strike.landed === true
    && strike.attackType === AFTER_HIT_ATTACK_CATEGORY
    && strike.targetIds.length === 1
    && strike.isOwnTurn
  );
}

/** Заклинание, которое можно наложить после попадания, и чем за него платить */
export interface AfterHitSpellOffer {
  /** Заклинание листа */
  spell: Spell;
  /** Круги, на которые есть ячейки (у заклинания с зарядами — его круг) */
  levels: number[];
  /** Наложение без ячейки за счёт ресурса листа; нет — только ячейками */
  freeCast?: SpellFreeCast;
}

/**
 * Заклинания листа, которые предлагаются после попадания: время «после
 * попадания», заклинание готово (подготовлено или подготовлено всегда),
 * бонусное действие хода свободно, колдовать не запрещено теми же проверками,
 * что у обычного каста (`findSpellCastBlock`: запрет колдовства,
 * вербального компонента, концентрации, школы, траты бонусного действия), и
 * есть чем заплатить: ячейкой либо ресурсом листа без ячейки
 * (`resolveSpellFreeCast`) — у персонажа без ячеек кара с ресурсом всё равно
 * предлагается.
 *
 * Чем платить, решает вызывающий: круги считаются тем же правилом, что в окне
 * каста (ячейки, запреты круга, заряды), а у движка нет мира с аурами.
 *
 * @param caster - бьющий
 * @param blocks - его запреты, собранные одним расчётом (с тем, идёт ли у
 *   него бой, — `resolveEntityActionBlocks`)
 * @param resolveLevels - круги, которыми заклинание сейчас можно оплатить;
 *   пусто — нечем
 * @returns предложения по порядку листа; пусто — спрашивать не о чем
 */
export function listAfterHitSpellOffers(
  caster: DnDActor,
  blocks: EntityActionBlocks,
  resolveLevels: (spell: Spell) => number[],
): AfterHitSpellOffer[] {
  // Бонусное действие одно на ход: потраченное каст «после попадания» уже
  // ничего не предлагает. Потрачено ли оно, решают запреты: вне боя хода
  // нет, и отметка прошлого боя не считается
  if (blocks.bonusActionSpent) {
    return [];
  }

  return (caster.spells ?? [])
    .filter(
      (spell) =>
        isAfterHitSpell(spell)
        && isSpellReady(spell)
        && findSpellCastBlock(blocks, spell) === null,
    )
    .map((spell): AfterHitSpellOffer => {
      const freeCast = resolveSpellFreeCast(caster, spell);

      return {
        spell,
        levels: resolveLevels(spell),
        ...(freeCast ? { freeCast } : {}),
      };
    })
    .filter((offer) => offer.levels.length > 0 || offer.freeCast !== undefined);
}
