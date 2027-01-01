import type { CreatureAction } from '@vtt/shared/system/dnd.js';

import type { SheetRowStat } from '../../actor/sheetRowTypes';

import {
  AREA_SHAPE_LABELS,
  creatureActionHasSave,
  describeCreatureDamageCondition,
  listCreatureDamageAlternatives,
  listSourceDamageTypeChoices,
  readAlternativeShownParts,
  resolveAreaShape,
  resolveCreatureActionAttackBonus,
  SAVE_TYPE_LABELS,
} from '@vtt/shared/system/dnd.js';

import {
  formatDamagePartsText,
  summarizeDamageParts,
} from '../../../composables/creatureDamageChoice';
import {
  formatDamageBonusLines,
  formatDamageTileFormula,
  resolveDamageStatIcon,
} from '../../../composables/damageTypeChoice';
import { useWorldDistance } from '../../../composables/worldDistance';
import { useSystemDataStore } from '../../../stores/systemDataStore';
import {
  ABILITY_SHORT_LABELS,
  DAMAGE_VARIANTS_STAT_ICON,
  SHEET_ROW_DAMAGE_STAT_KEY,
} from '../../actor/constants';
import {
  formatAttackRange,
  formatMeleeOrRangedDistances,
  resolveRecordAttackDistances,
} from '../../actor/utils/formatAttackDistances';
import { formatSignedNumber } from '../../actor/utils/formatSignedNumber';
import {
  CREATURE_ACTIONS_BLOCK_LABELS,
  CREATURE_DAMAGE_CHOICE_LABELS,
  CREATURE_RANGE_TYPE_LABELS,
  CREATURE_ROW_STAT_HINTS,
  CREATURE_ROW_STAT_LABELS,
} from '../constants';

/** Действие существа словами и числами */
export interface CreatureActionView {
  /** Вид дальности и досягаемость либо область */
  getActionSubtitle: (action: CreatureAction) => string;
  /** Боевые числа записи: атака или спасбросок, затем урон */
  getActionStats: (action: CreatureAction, rollable: boolean) => SheetRowStat[];
}

/**
 * Подписи действий существа — одни на лист и карточку у фишки.
 *
 * @returns подпись под названием и боевые числа
 */
export function useCreatureActionView(): CreatureActionView {
  const systemDataStore = useSystemDataStore();
  const { measure, formatRecord } = useWorldDistance();

  /**
   * Возвращает локализованное название типа урона
   * @param damageTypeKey - ключ типа урона
   */
  function getDamageTypeLabel(damageTypeKey: string): string {
    const found = systemDataStore.damageTypes.find(
      (entry) => entry.key === damageTypeKey,
    );

    return found?.name ?? damageTypeKey;
  }

  /**
   * Сводка урона/лечения действия: формула (без токенов) и локализованные типы.
   * Единая со заклинаниями/оружием система damageParts. Плитка всегда
   * компактна — в ней формула урона, который бросается всегда. Добавки по
   * условию («+1к8, если атакующий окровавлен») и варианты (урон «или», тип на
   * выбор) в плитку не пишутся: их может быть сколько угодно. О них говорит
   * значок, а сами они — в подсказке отдельными строками. Так строка выглядит
   * одинаково, как бы ни был записан урон.
   *
   * @param action - действие существа
   * @returns формула плитки, строки подсказки и значок; null — нет частей урона
   */
  function actionDamageSummary(
    action: CreatureAction,
  ): { formula: string; tooltip: string; icon?: string } | null {
    const base = summarizeDamageParts(
      action.damageParts ?? [],
      getDamageTypeLabel,
    );

    const bonusLines = formatDamageBonusLines(base?.conditionalFormulas ?? []);

    const alternatives = listCreatureDamageAlternatives(action);

    if (alternatives.length === 0) {
      return base
        ? {
            formula: formatDamageTileFormula(base.baseFormula),
            tooltip: [base.typeLabel, ...bonusLines]
              .filter((line) => line.length > 0)
              .join(CREATURE_DAMAGE_CHOICE_LABELS.hintSeparator),
            icon: resolveDamageStatIcon(
              listSourceDamageTypeChoices(action).length > 0,
              bonusLines.length > 0,
            ),
          }
        : null;
    }

    const hints = alternatives.map(
      (alternative) =>
        `${CREATURE_DAMAGE_CHOICE_LABELS.orPrefix}${formatDamagePartsText(
          readAlternativeShownParts(alternative),
          getDamageTypeLabel,
        )}${CREATURE_DAMAGE_CHOICE_LABELS.hintSeparator}${describeCreatureDamageCondition(
          alternative,
        )}`,
    );

    return {
      formula: base
        ? formatDamageTileFormula(base.baseFormula)
        : CREATURE_DAMAGE_CHOICE_LABELS.noDamage,
      tooltip: [base?.typeLabel ?? '', ...bonusLines, ...hints]
        .filter((line) => line.length > 0)
        .join(CREATURE_DAMAGE_CHOICE_LABELS.hintSeparator),
      icon: DAMAGE_VARIANTS_STAT_ICON,
    };
  }

  /**
   * Подпись под названием: вид дальности и досягаемость либо область. Собрана
   * так же, как подпись предмета на листе персонажа, — категория и вид записи.
   *
   * @param action - запись существа
   * @returns подпись вида «Ближний бой, досягаемость 10 фт.» или
   *   «Рукопашная или дальнобойная, 5 фт. / 30/120 фт.»
   */
  function getActionSubtitle(action: CreatureAction): string {
    if (action.areaOfEffect) {
      const shape =
        AREA_SHAPE_LABELS[resolveAreaShape(action.areaOfEffect)]
        ?? action.areaOfEffect.shape;

      // Область — в своей единице: она бывает крупной при мелкой дальности
      return `${shape} ${formatRecord(action.areaOfEffect.size, action.areaOfEffect.unit)}`;
    }

    if (!action.rangeType) {
      return '';
    }

    const kind = CREATURE_RANGE_TYPE_LABELS[action.rangeType];
    const distances = resolveRecordAttackDistances(action, measure.value);

    if (action.rangeType === 'meleeOrRanged') {
      return `${kind}, ${formatMeleeOrRangedDistances(distances)}`;
    }

    if (action.rangeType === 'ranged') {
      return distances.range
        ? `${kind}, ${formatAttackRange(distances.range, distances.unitLabel)}`
        : kind;
    }

    return `${kind}${CREATURE_ACTIONS_BLOCK_LABELS.reachPrefix}${distances.reach} ${distances.unitLabel}`;
  }

  /**
   * Плитки параметров строки: боевой параметр записи (бонус атаки либо
   * спасбросок цели), затем урон. Порядок тот же, что и у оружия на листе.
   *
   * @param action - запись существа
   * @param rollable - катятся ли плитки по нажатию
   * @returns плитки в порядке показа
   */
  function getActionStats(
    action: CreatureAction,
    rollable: boolean,
  ): SheetRowStat[] {
    const stats: SheetRowStat[] = [];
    // Нет бонуса в данных — плитка всё равно показывает атаку, с +0
    const attackBonus = resolveCreatureActionAttackBonus(action);

    if (creatureActionHasSave(action) && action.saveType) {
      stats.push({
        key: 'save',
        label: CREATURE_ROW_STAT_LABELS.save,
        value:
          `${ABILITY_SHORT_LABELS[action.saveType] ?? ''} ${action.saveDC ?? '?'}`.trim(),
        tooltip: `${CREATURE_ROW_STAT_HINTS.save}: ${SAVE_TYPE_LABELS[action.saveType]}`,
        accent: true,
        rollable,
      });
    } else if (attackBonus !== undefined) {
      stats.push({
        key: 'attack',
        label: CREATURE_ROW_STAT_LABELS.attack,
        value: formatSignedNumber(attackBonus),
        tooltip: CREATURE_ROW_STAT_HINTS.attack,
        accent: true,
        rollable,
      });
    }

    const damage = actionDamageSummary(action);

    if (damage) {
      stats.push({
        key: SHEET_ROW_DAMAGE_STAT_KEY,
        label: CREATURE_ROW_STAT_LABELS.damage,
        value: damage.formula,
        tooltip: damage.tooltip,
        accent: true,
        rollable,
        icon: damage.icon,
      });
    }

    return stats;
  }

  return { getActionSubtitle, getActionStats };
}
