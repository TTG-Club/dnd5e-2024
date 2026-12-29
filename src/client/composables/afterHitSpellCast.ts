/**
 * Заклинание «сразу после попадания» (время накладывания
 * `bonus-action-after-hit`, кары паладина) — вопрос и каст у клиента бьющего.
 *
 * Решение здесь, а не на сервере: удар, его окно броска, выбор круга, трата
 * ячейки и хода, концентрация и разбор урона заклинания живут у клиента
 * действующего, а сервер заклинаний не накладывает. Удар оружием, когда его
 * урон брошен (`weaponAttackRoll.ts`), зовёт {@link offerAfterHitSpells}: что
 * предлагать, решает движок (`afterHitSpells.ts`), спрашивает общая плашка
 * вопроса, а каст идёт обычным путём каста персонажа (`spellCastFlow.ts`) с
 * закреплённым кругом, по цели удара и с критом удара.
 */

import type {
  AfterHitSpellOffer,
  AttackFlagCategory,
  DnDActor,
  Spell,
  SpellFreeCast,
} from '@vtt/shared/system/dnd.js';

import type { AttackRollSnapshot } from './attackRollSnapshot';
import type { AfterHitCast } from './spellCastFlow';

import { useModalManager } from '@/shared_ui/composables/useModalManager';
import { useTargetStore } from '@/stores/targetStore';
import {
  isAfterHitStrike,
  isDndActor,
  listAfterHitSpellOffers,
  MAX_PROMPT_OPTIONS,
  resolveEntityActionBlocks,
  retypeCasterSpellDamage,
  withLiveSpellUses,
} from '@vtt/shared/system/dnd.js';

import {
  AFTER_HIT_SPELL_LABELS,
  SPELL_LEVEL_SUFFIX,
} from '../ui/actor/constants';
import { EFFECT_QUESTION_PROMPT_MODAL } from '../ui/effect/constants';
import { refuseSpellCast } from './actionRefusal';
import { runWithEffectVariants } from './effectVariantChoice';
import { isEntityInCombat, isEntityOwnTurn } from './encounterTurn';
import { refuseWhilePaused } from './pauseLock';
import { refuseWhileSheetEditing } from './sheetEditLock';
import {
  createSpellCasterPort,
  findSpellCastRefusal,
  formatSpellFreeCastOption,
  proceedWithSpellCast,
  resolveCastableSpellLevels,
} from './spellCastFlow';
import { listAmbientEffects } from './useResolvedStats';
import { useWorldEntities } from './useWorldEntities';

/** Удар, чей урон уже брошен: что о нём знает окно броска */
export interface AfterHitStrikeReport {
  /** Снимок броска атаки; нет — броска попадания не было */
  attack: AttackRollSnapshot | undefined;
  /** Попадание критическое */
  critical: boolean;
  /** Вид атаки удара */
  attackType: AttackFlagCategory;
}

/** Разделитель ключа варианта: номер предложения и круг */
const OPTION_ID_SEPARATOR = ':';

/** Хвост ключа варианта «без ячейки» вместо круга */
const FREE_CAST_OPTION_KEY = 'free';

/** Выбранный вариант: заклинание, круг и чем платить */
interface AfterHitChoice {
  spell: Spell;
  level: number;
  /** Без ячейки за счёт ресурса листа; нет — ячейкой круга */
  freeCast?: SpellFreeCast;
}

/**
 * Круги, которыми заклинание сейчас можно оплатить, — тем же правилом, что у
 * окна каста: ячейки, запреты круга, заряды. Отказ каста (нет зарядов, ячейки
 * под запретом) — пусто.
 *
 * @param caster - бьющий
 * @param spell - заклинание листа
 * @returns доступные круги
 */
function resolveAfterHitLevels(caster: DnDActor, spell: Spell): number[] {
  const live = withLiveSpellUses(caster.spells, spell);
  const levels = resolveCastableSpellLevels(caster, live);

  return findSpellCastRefusal(caster, live, levels) ? [] : levels;
}

/**
 * Варианты вопроса: каждое заклинание каждым доступным кругом — «Божественная
 * кара — 2-й круг» — и без ячейки, если ресурс не пуст: «Божественная кара —
 * без ячейки: Удар паладина 1/1» (базовым кругом). Больше
 * {@link MAX_PROMPT_OPTIONS} плашка не показывает.
 *
 * @param offers - предложения движка
 * @returns варианты с ключами и выбор по ключу
 */
function buildAfterHitOptions(offers: readonly AfterHitSpellOffer[]): {
  options: Array<{ id: string; label: string }>;
  choices: Map<string, AfterHitChoice>;
} {
  const choices = new Map<string, AfterHitChoice>();

  const options = offers
    .flatMap((offer, offerIndex) => {
      const slotOptions = offer.levels.map((level) => {
        const id = `${offerIndex}${OPTION_ID_SEPARATOR}${level}`;

        choices.set(id, { spell: offer.spell, level });

        return {
          id,
          label: `${offer.spell.name}${AFTER_HIT_SPELL_LABELS.optionSeparator}${level}${SPELL_LEVEL_SUFFIX}`,
        };
      });

      if (!offer.freeCast) {
        return slotOptions;
      }

      const freeId = `${offerIndex}${OPTION_ID_SEPARATOR}${FREE_CAST_OPTION_KEY}`;

      choices.set(freeId, {
        spell: offer.spell,
        level: offer.spell.level,
        freeCast: offer.freeCast,
      });

      return [
        ...slotOptions,
        {
          id: freeId,
          label: `${offer.spell.name}${AFTER_HIT_SPELL_LABELS.optionSeparator}${formatSpellFreeCastOption(offer.freeCast)}`,
        },
      ];
    })
    .slice(0, MAX_PROMPT_OPTIONS);

  return { options, choices };
}

/**
 * Удар попал — предлагает заклинания «сразу после попадания», если удар
 * годится (рукопашный, по одной цели, в свой ход, попадание известно) и у
 * бьющего есть готовое заклинание, которое сейчас можно наложить и оплатить.
 * Вопрос один на удар: список «заклинание — круг» и отказ (крестик плашки).
 * Отказ ничего не тратит.
 *
 * @param attackerId - бьющий
 * @param strike - удар, чей урон уже брошен
 */
export function offerAfterHitSpells(
  attackerId: string,
  strike: AfterHitStrikeReport,
): void {
  const { attack } = strike;

  if (
    !attack
    || !isAfterHitStrike({
      landed: attack.landed,
      attackType: strike.attackType,
      targetIds: attack.targetIds,
      isOwnTurn: isEntityOwnTurn(attackerId),
    })
  ) {
    return;
  }

  const caster = useWorldEntities().findCurrentDndEntity(attackerId);
  const [targetId] = attack.targetIds;

  if (!caster || !isDndActor(caster) || targetId === undefined) {
    return;
  }

  const offers = listAfterHitSpellOffers(
    caster,
    resolveEntityActionBlocks(
      caster,
      listAmbientEffects(caster.id),
      isEntityInCombat(caster.id),
    ),
    (spell) => resolveAfterHitLevels(caster, spell),
  );

  if (offers.length === 0) {
    return;
  }

  const { options, choices } = buildAfterHitOptions(offers);

  const afterHit: AfterHitCast = {
    targetId,
    critical: strike.critical,
    ...(attack.chatMessageId ? { attackMessageId: attack.chatMessageId } : {}),
  };

  useModalManager().openModal(EFFECT_QUESTION_PROMPT_MODAL, {
    allowMultiple: true,
    question: AFTER_HIT_SPELL_LABELS.question,
    options,
    sourceName: AFTER_HIT_SPELL_LABELS.sourceName,
    ...(strike.critical
      ? { effectSummary: AFTER_HIT_SPELL_LABELS.criticalSummary }
      : {}),
    onAnswer: (optionId: string) => {
      const choice = choices.get(optionId);

      if (choice) {
        castAfterHitSpell(
          attackerId,
          choice.spell,
          choice.level,
          afterHit,
          choice.freeCast,
        );
      }
    },
    onCancel: () => {},
  });
}

/**
 * Накладывает выбранное заклинание после попадания — обычным путём каста
 * персонажа с закреплённым кругом: замена типа урона, провал каста и цена
 * сверх ячейки, окно броска, трата ячейки и бонусного действия броском,
 * концентрация, спасбросок и эффекты заклинания. Цель — цель удара: если её
 * сменили, каст не начинается и объясняет почему.
 *
 * @param attackerId - бьющий
 * @param sourceSpell - заклинание листа
 * @param level - круг ячейки
 * @param afterHit - цель и крит удара
 * @param freeCast - без ячейки за счёт ресурса листа; нет — ячейкой
 */
export function castAfterHitSpell(
  attackerId: string,
  sourceSpell: Spell,
  level: number,
  afterHit: AfterHitCast,
  freeCast?: SpellFreeCast,
): void {
  // Пока плашка стояла, лист могли открыть на правку
  if (refuseWhileSheetEditing(attackerId)) {
    return;
  }

  // Или мастер поставил игру на паузу
  if (refuseWhilePaused()) {
    return;
  }

  const port = createSpellCasterPort(attackerId, refuseSpellCast);
  const caster = port.readCaster();

  if (!caster) {
    return;
  }

  if (useTargetStore().getTargetActor()?.id !== afterHit.targetId) {
    port.refuse(sourceSpell, {
      title: AFTER_HIT_SPELL_LABELS.targetChangedTitle,
      description: AFTER_HIT_SPELL_LABELS.targetChangedText,
    });

    return;
  }

  // «Можете изменить тип урона заклинания» — как у каста с листа
  runWithEffectVariants(
    retypeCasterSpellDamage(sourceSpell, caster),
    (chosenSpell) => {
      proceedWithSpellCast(
        withLiveSpellUses(caster.spells, chosenSpell),
        port,
        level,
        undefined,
        freeCast ? { afterHit, freeCast } : { afterHit },
      );
    },
    caster.id,
  );
}
