import type { DiceRollData } from '@vtt/shared';
import type {
  AttackRollMode,
  DamageTypeChoice,
  DamageTypeChoicePicks,
  ForcedSaveOutcome,
  GrantedCover,
  PerformAttackParams,
} from '@vtt/shared/system/dnd.js';

import type { AttackRollSnapshot } from '../../composables/attackRollSnapshot';
import type { CastDicePlan } from '../../composables/castDice';
import type {
  DamageTypeChoiceRequest,
  RolledDamageTypes,
} from '../../composables/damageTypeChoice';
import type { RollVisibilitySwitches } from '../../composables/rollVisibility';
import type { BonusPartsRollContext } from '../../composables/useBonusDamageParts';
import type {
  RolledSpellDamagePart,
  SpellDamagePartInput,
} from '../../composables/useSpellResolution';

/** Кому виден бросок: всем, только ведущему или только себе */
export type RollVisibility = 'public' | 'gm' | 'private';

/** Укрытие цели в окне атаки: как показывает карта либо выбранное руками */
export type CoverChoice = 'auto' | 'none' | GrantedCover;

/**
 * Результат чистой d20-проверки из окна броска — в разбивке.
 *
 * Итога мало тому, кто хранит бросок по частям: трекер инициативы держит кость
 * и модификатор порознь и показывает их отдельно. Поэтому окно отдаёт не только
 * сумму, но и оставленную кость с фактическим модификатором — вместе с бонусом,
 * который игрок добавил прямо в окне.
 */
export interface CheckRollResult {
  /** Итог броска: кость с модификатором */
  total: number;
  /** Натуральное значение оставленной кости (без модификатора) */
  natural: number;
  /** Модификатор проверки вместе с добавленным в окне бонусом */
  modifier: number;
  /**
   * Цель не сопротивлялась: броска не было, спасбросок провален при любой Сл.
   * Числа выше тогда условные — по ним исход не считают
   */
  willing?: true;
  /**
   * Исход засчитан без броска: «тут точно успех» или «тут точно провал».
   * Числа выше тогда условные (нули) — по ним исход не считают
   */
  forced?: ForcedSaveOutcome;
  /**
   * Сообщение чата с этим броском: исход действия дописывается в его
   * карточку, как урон в карточку атаки. Нет — броска в чате нет
   */
  messageId?: string;
}

/** Пункт переключателя окна броска */
export interface RollSwitchOption {
  /** Значение пункта: его получает обработчик выбора */
  value: string;
  /** Подпись кнопки */
  label: string;
  /** Пункт сейчас не выбрать (цель этим видом атаки не достать) */
  disabled: boolean;
}

/**
 * Переключатель окна броска — выбор перед атакой: вид атаки («Удар / Бросок»)
 * и хват универсального оружия. От выбора зависит весь бросок (бонус атаки,
 * помеха дистанции, кость урона), поэтому окно само ничего не пересчитывает:
 * оно зовёт `onSelect`, и открывший собирает атаку заново — это же окно
 * получает новые свойства на месте.
 */
export interface RollSwitch {
  /** Ключ переключателя */
  key: string;
  /** Что выбирают: название группы кнопок для чтения с экрана */
  label: string;
  /** Значение выбранного пункта */
  value: string;
  /** Пункты по порядку */
  options: RollSwitchOption[];
  /** Пояснение под кнопками: почему выбор ограничен */
  hint?: string;
  /** Выбран другой пункт */
  onSelect: (value: string) => void;
}

/**
 * Набор урона, который выбирают в окне броска (урон «или» у действия
 * существа). Всё, что зависит от урона, у набора своё: формула, части, бонус,
 * вопрос о типе урона и применение.
 */
export interface RollDamageVariant {
  /** Подпись в поле «Урон» */
  label: string;
  /**
   * Набор «если у атаки преимущество» (`@roll.advantage`): окно выбирает его
   * само, пока режим броска — преимущество, и основной урон — пока нет.
   * Выбор руками держится до следующей смены режима
   */
  whenAdvantage?: true;
  /** Формула для показа и одночастного пути */
  formula: string;
  /** Основной тип урона набора */
  damageType?: string;
  /** Части урона набора */
  damageParts: SpellDamagePartInput[];
  /** Бонус-части эффектов в момент броска */
  evaluateBonusDamageParts?: (
    context: BonusPartsRollContext,
  ) => SpellDamagePartInput[];
  /** Тип урона на выбор в наборе */
  damageTypeChoice?: DamageTypeChoiceRequest;
  /**
   * Применение брошенных частей; снимок броска атаки — если бросок
   * попадания был: по нему разбор считает удар. Третьим — цель броска
   */
  onRollParts: (
    parts: RolledSpellDamagePart[],
    attack?: AttackRollSnapshot,
    targetId?: string | null,
  ) => void;
  /** Набор выбран — зовётся в начале броска (строка чата) */
  onSelect: () => void;
}

/** Бросок атаки окна: по каким параметрам бросали и что выпало */
export interface AttackDice {
  params: PerformAttackParams;
  /** Попадание, а за ним урон, если атака попала и он есть в параметрах */
  rolls: DiceRollData[];
}

/** Обычный бросок окна: проверка, лечение или урон без броска атаки */
export interface SimpleDice {
  formula: string;
  rollData: DiceRollData;
}

/** Брошенная часть урона и сам бросок — для показа 3D-кубиков */
export interface RolledWindowPart {
  part: RolledSpellDamagePart;
  rollData: DiceRollData;
}

/** Что окно бросило до применения; ничего, кроме типов, — бросать было нечего */
export interface WindowDice {
  attack?: AttackDice;
  simple?: SimpleDice;
  /** Части урона; у промаха и у окна без частей — пусто */
  parts: RolledWindowPart[];
  /** Случайные типы урона */
  types: RolledDamageTypes;
}

/** Подставляет в формулу сумму костей цены, когда они выпали */
export type PriceFormulaFiller = (formula: string) => string;

/**
 * Кости цены, чья сумма входит в формулы окна («урон равен броску потраченных
 * Костей Хитов»). Бросаются первыми: остальные кубики зависят от суммы
 */
export interface RollWindowPrice {
  /** Что показать в формуле до броска: «сумма 2к6 (Кости Хитов)» */
  label: string;
  /**
   * Бросает кости цены, ничего не списывая.
   *
   * @throws RollRefusedError - сервер отказал
   */
  roll: () => Promise<PriceFormulaFiller>;
}

/**
 * Всё, что окно знало в момент нажатия «Бросить». Пока сервер бросает кубики,
 * цель и поля окна могут смениться, поэтому итог считается только отсюда.
 */
export interface WindowRollSnapshot {
  /** По кому бьют; `null` — цели нет */
  targetId: string | null;
  /** Кому виден бросок и всё, что из него следует */
  visibility: RollVisibilitySwitches;
  /** Режим броска */
  rollMode: AttackRollMode;
  /** Круг и ячейка каста */
  castLevel: number;
  consumeSlot: boolean;
  isPactSlot: boolean;
  /** Кубики каста, которые бросает не окно: залп, кости наложения */
  castDice?: CastDicePlan;
  /** Кости цены: до их броска в формулах снимка стоит метка суммы */
  price?: RollWindowPrice;
  /** Бросок попадания; нет — окно его не бросает */
  attack?: PerformAttackParams;
  /** Формула обычного броска; нет — бросать её нечего */
  formula?: string;
  /** Окну дали формулу: это урон или лечение, а не проверка */
  hasFormula: boolean;
  /** Тип урона одночастного броска */
  damageType?: string;
  /** Части урона с усилением круга и бонусами; тип на выбор ещё не решён */
  parts: SpellDamagePartInput[];
  /** Кости частей удваиваются без броска попадания (урон после крита) */
  criticalParts: boolean;
  /** Типы урона, выбранные в полях окна */
  chosenTypes: DamageTypeChoicePicks;
  /** Типы урона, которые решит бросок */
  randomTypes: DamageTypeChoice[];
  /** Вопрос источника о типе урона: ему отдаётся итог */
  typeRequest?: DamageTypeChoiceRequest;
  /** Набор урона «или», выбранный в окне */
  damageVariant?: RollDamageVariant;
  /** Применение брошенных частей */
  onRollParts?: RollDamageVariant['onRollParts'];
}
