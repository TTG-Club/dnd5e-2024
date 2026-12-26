<script setup lang="ts">
  import type { ChatBadge, DiceRollData } from '@vtt/shared';
  import type {
    AbilityType,
    AttackFlagCategory,
    AttackHitConsequences,
    AttackRollMode,
    AttackRollModeReasons,
    CoveredAttackContext,
    DamageApplyResult,
    DamageHitDetails,
    DamageType,
    ForcedSaveOutcome,
    IncomingAttackContext,
    PerformAttackParams,
    RollContext,
  } from '@vtt/shared/system/dnd.js';

  import type { TargetedAttackRoll } from '../../composables/attackRollMode';
  import type { AttackRollSnapshot } from '../../composables/attackRollSnapshot';
  import type { DamageTypeChoiceRequest } from '../../composables/damageTypeChoice';
  import type { RollWindowRefusal } from '../../composables/diceRollWindow';
  import type { RollBonusEvaluator } from '../../composables/rollBonusEvaluator';
  import type {
    BonusPartsRollContext,
    SneakAttackRollPort,
  } from '../../composables/useBonusDamageParts';
  import type {
    ProjectileAttackContext,
    RolledSpellDamagePart,
    SpellDamagePartInput,
  } from '../../composables/useSpellResolution';
  import type {
    AttackDice,
    CheckRollResult,
    RollDamageVariant,
    RollSwitch,
    RollVisibility,
    SimpleDice,
    WindowDice,
  } from './diceRollTypes';
  import type { SneakAttackPanelState } from './sneakAttackPanel';

  import { promiseTimeout, useEventListener } from '@vueuse/core';
  import { computed, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue';

  import UDraggableModal from '@/shared_ui/components/UDraggableModal.vue';
  import {
    MODAL_MINIMIZED_ATTR,
    MODAL_POPPED_OUT_ATTR,
    MODAL_Z_INDEX_ATTR,
  } from '@/shared_ui/composables/useModalManager';
  import { Z_INDEX } from '@/shared_ui/consts';
  import { useChatStore } from '@/stores/chatStore';
  import { useDiceRollerStore } from '@/stores/diceRollerStore';
  import { useTargetStore } from '@/stores/targetStore';
  import { generateId } from '@vtt/shared';
  import {
    addDiceToFormula,
    buildActionChatHeader,
    buildAttackFormula,
    buildDamageChatBlock,
    buildSingleTargetDamageRecord,
    canAddSneakAttackOption,
    CHOICE_DAMAGE_TYPE,
    createRollReplay,
    damageTypeChoiceKey,
    doubleDiceInFormula,
    formatAttackRollModeReasons,
    formatDamageDefenseSuffix,
    formatSneakAttackDice,
    getNaturalD20Roll,
    getShortDamageTypeLabel,
    isDamageType,
    isKnownAttackHit,
    listPartDamageTypeChoices,
    listRolledDiceValues,
    performTwoStageAttack,
    pickSneakAttackOptions,
    previewDamageConsequences,
    raiseDiceToMinimum,
    readDamageApplyResult,
    rerollLowDice,
    resolveAttackLanded,
    resolveCriticalDamageFormula,
    rollRandomDamageTypeChoices,
    rollTwoStageAttack,
    SAVE_TYPE_LABELS,
    scaleDamageFormula,
    settleDamageTypeChoices,
    sumSneakAttackOptionCost,
    toRollerFormula,
    uniqueDamageTypeChoices,
  } from '@vtt/shared/system/dnd.js';

  import {
    resolvePublicTargetName,
    toChatTarget,
  } from '../../composables/chatTargetNames';
  import {
    buildCombatChatOptions,
    buildSpeakerChatOptions,
    sendDamageToChat,
  } from '../../composables/damageChatMessage';
  import {
    announceDamageTypeChoices,
    useDamageTypeLabel,
  } from '../../composables/damageTypeChoice';
  import { buildIncomingAttackContext } from '../../composables/incomingAttack';
  import {
    readRollVisibility,
    withRollVisibility,
  } from '../../composables/rollVisibility';
  import { resolveRollWindowCloseStep } from '../../composables/saveWindowClose';
  import {
    pickServerRollIds,
    reportRollFailure,
    rollOnServer,
    runRollAction,
  } from '../../composables/serverRolls';
  import {
    buildDiceNote,
    resolveAttackerIgnoredResistances,
  } from '../../composables/spellResolutionShared';
  import { useAttackCover } from '../../composables/useAttackCover';
  import { isSneakAttackOptionSelectable } from '../../composables/useBonusDamageParts';
  import {
    dispatchAttackRollTriggers,
    reportAttackRoll,
  } from '../../composables/useEffectTriggerEvents';
  import { useWorldEntities } from '../../composables/useWorldEntities';
  import { useSystemDataStore } from '../../stores/systemDataStore';
  import {
    CHECK_OUTCOME_BADGES,
    DICE_ROLL_ACTOR_ICON,
    DICE_ROLL_DEFAULT_BUTTON,
    DICE_ROLL_LABELS,
    DICE_ROLL_LOG_PREFIX,
    DICE_ROLL_REFUSAL_ICON,
    ROLL_ACTION_ID_PREFIX,
    ROLL_MODE_REASON_STYLES,
    ROLL_SWITCH_BUTTON_STYLES,
    ROLL_SWITCH_GRID_CLASSES,
    ROLL_SWITCH_TRIPLE_COUNT,
    SINGLE_DIE_PREFIX,
    SPELL_LEVEL_SUFFIX,
    WILLING_SAVE_TOTAL,
  } from './constants';
  import CoverRollPanel from './CoverRollPanel.vue';
  import { isEscapeInNestedLayer } from './nestedLayerEscape';
  import {
    describeSneakAttackOptionBlock,
    stripCunningStrikePrefix,
  } from './sneakAttackPanel';
  import SneakAttackRollPanel from './SneakAttackRollPanel.vue';

  interface Props {
    open: boolean;
    /**
     * Заголовок модалки (напр. "Бросок инициативы", "Атака — Длинный меч").
     * Кто бросает и сложность сюда не пишутся — у них своё место над формулой
     * (`actorName`, `targetDc`)
     */
    title: string;
    /** Кто бросает — строка над формулой */
    actorName?: string;
    /** Контекст/label для чата (напр. "Инициатива", "Атака — Длинный меч") */
    rollLabel: string;
    /** Текст кнопки броска (напр. "Бросить инициативу") */
    rollButtonText?: string;
    /**
     * Произвольная формула для броска (напр. "1к8 + 3").
     * Если указана — используется вместо стандартной "1к20 + modifier".
     */
    formula?: string;
    /**
     * Необязательное переопределение формулы ТОЛЬКО для отображения в блоке
     * «Формула». Нужно для условных веток @target (показ «2к8 или 2к12», когда
     * состояние цели неизвестно). На сам бросок не влияет — там используется
     * `formula` / `damageParts`.
     */
    formulaDisplay?: string;
    /**
     * Модификатор для стандартной формулы 1к20.
     * Используется только если formula не передана.
     */
    modifier?: number;
    /** Является ли это лечением (прибавить HP вместо вычитания) */
    isHealing?: boolean;
    /**
     * Бонус атаки (мод. характеристики + мастерство + доп. бонус).
     * Передаётся всегда, когда действие — атака; будет ли реально бросок
     * попадания, модалка решает сама по наличию выбранной цели.
     */
    attackModifier?: number;
    /** Функция для вычисления условных бонусов в момент броска */
    // eslint-disable-next-line vue/require-default-prop -- отсутствие расчёта и означает «условных бонусов нет», пустышка по умолчанию это бы скрыла
    evaluateConditionalBonuses?: (context: BonusPartsRollContext) => {
      attackBonus: number;
      damageBonus: number;
    };
    /** Кубиковые бонусы к атаке или стандартному d20-спасброску на момент броска. */
    evaluateBonusRollFormulas?: RollBonusEvaluator;
    /** Бонусы назначенных целей снарядов, собранные до расхода одноразовых эффектов. */
    evaluateProjectileBonusRollFormulas?: (
      context: RollContext,
    ) => ReadonlyMap<string, readonly string[]>;
    initialRollMode?: AttackRollMode;
    /**
     * Кому видно бросок при открытии: засаду существа ведущего игрокам не
     * показывают. Нет — всем
     */
    initialRollVisibility?: RollVisibility;
    /**
     * Откуда стартовый режим атаки: состояния, эффекты, доспех, дистанция.
     * Без них окно показывало помеху «без причины».
     */
    rollModeReasons?: AttackRollModeReasons;
    /**
     * Режим атаки и его причины по текущей цели. Окно зовёт его, когда цель
     * меняется при открытом окне: иначе режим остался бы от прежней цели
     * («союзник рядом», невидимость, дистанция). Нет — режим считается один
     * раз, при открытии
     */
    resolveRollMode?: () => TargetedAttackRoll;
    /**
     * Скрытая атака бросающего: переключатель «Скрытая атака +Nк6» показывается,
     * пока её условия выполнены при текущем режиме и цели. Нет — источников у
     * бросающего нет
     */
    sneakAttack?: SneakAttackRollPort;
    /** С какой натуральной кости атака — крит (у оружия Чемпиона 19) */
    critThreshold?: number;
    /** Тип входящей атаки для расчёта условных бонусов к AC цели (melee/ranged/spell) */
    incomingAttackType?: IncomingAttackContext['attackType'];
    /**
     * Атакуют заклинанием: `incomingAttackType` у него «рукопашная» или
     * «дальнобойная», а игнорирует ли атака укрытие, решает черта для
     * заклинаний, а не для оружия
     */
    spellAttack?: boolean;
    /** Заклинание лишает цель прибавки за укрытие (`Spell.ignoresCover`) */
    ignoresCover?: boolean;
    /**
     * Бьют безоружным ударом: условия срабатываний видят атаку
     * «безоружной», а не «оружием»
     */
    unarmedAttack?: boolean;
    /**
     * Свой значок шапки карточки броска в чате вместо значка вида атаки
     * (кулак безоружного удара). Уже выбран с оглядкой на ядро
     * (`resolveSystemChatIcon`); нет — значок вида атаки
     */
    chatIcon?: string;
    /**
     * Характеристика, которой считается атака: условие срабатываний «атака
     * Силой». Нет — неизвестна, и такие части условия не выполняются
     */
    attackAbility?: AbilityType;
    /**
     * Удар из запаса бесплатных ударов («Шквал ударов»): условие «удар из
     * запаса» у бонусов и срабатываний
     */
    flurryStrike?: boolean;
    autoFail?: boolean;
    /**
     * Спасбросок можно не бросать: цель согласна. Кнопка есть у спасброска
     * против эффекта, которому по правилам достаточно согласия цели
     * («Согласная цель не совершает спасбросок»)
     */
    allowWilling?: boolean;
    /**
     * Спасбросок можно засчитать без броска: «Засчитать успех» и «Засчитать
     * провал». Ждущий получает исход с пометкой `forced`, в чат уходит
     * честная строка `forcedChatLine`
     */
    allowForcedOutcome?: boolean;
    /** Строка в чат о засчитанном без броска исходе; нет — в чат ничего */
    forcedChatLine?: (forced: ForcedSaveOutcome) => string;
    /** Тип урона для расчета сопротивлений */
    damageType?: string;
    /** Сложность проверки/спасброска для вывода успеха или провала */
    targetDc?: number;
    /** Откуда прибавка, уже вошедшая в формулу: «Укрытие: наполовину (+2)» */
    modifierNote?: string;

    // --- Секция каста заклинания (опционально) ---
    /** Базовый круг заклинания (0 = заговор). Если задан — показываем секцию «Круг» */
    spellLevel?: number;
    /** Массив Доступных уровней заклинаний. Если передан, селект предложит только их. */
    availableSpellLevels?: number[];
    /**
     * Круг закреплён до окна (плашка круга, выбор целей или снарядов): под него
     * уже посчитаны область, цена или число целей. Список кругов остаётся на
     * месте, но выключен и подписан — круг выбирают в одном месте, а не в двух.
     */
    spellLevelLocked?: boolean;
    /** Данные для масштабирования урона при усилении */
    spellScalingDice?: string;
    /** Уровень Pact-слота (warlock). Если > 0, показываем чекбокс */
    pactSlotLevel?: number;
    onSpellSlotConsume?: (
      castLevel: number,
      consumeSlot: boolean,
      isPactSlot: boolean,
    ) => void;
    /**
     * Коллбэк при любом успешном применении / броске. Передаёт итоговый урон и
     * выбранный тип урона.
     *
     * Контракт: окно не знает, урон ли его итог. Без `formula` и без
     * `skipRoll` оно катит d20-проверку, и `damageTotal` — итог проверки.
     * Отдавать его в разбор целей как урон вызывающий не должен: заклинание
     * сверяется с планом каста (`resolvePlannedDamageTotal`), а заклинание
     * без частей урона окно броска не открывает вовсе (`resolveSpellCastPlan`).
     */
    onRoll?: (
      damageTotal: number,
      resolvedDamageType?: string,
      attack?: AttackRollSnapshot,
    ) => void;
    /**
     * Почему последний бросок не пошёл (`showRefusalInRollWindow`): окно
     * остаётся открытым, и причина видна рядом с кнопкой броска
     */
    refusal?: RollWindowRefusal;
    /** Проверяет актуальность каста до расхода ячейки и применения эффектов. */
    beforeRoll?: (
      castLevel: number,
      consumeSlot: boolean,
      isPactSlot: boolean,
    ) => boolean;
    /**
     * Части урона/лечения (многочастный путь). Если заданы — модалка катает
     * каждую часть, объединяет в один бросок и вызывает `onRollParts` с разбивкой
     * вместо `onRoll`. Применение делегируется наружу (resolveSpellDamageWithParts).
     */
    damageParts?: SpellDamagePartInput[];
    /**
     * Коллбэк многочастного пути: получает брошенные части и снимок броска
     * атаки (если бросок попадания был) — по нему разбор считает удар.
     */
    onRollParts?: (
      parts: RolledSpellDamagePart[],
      attack?: AttackRollSnapshot,
    ) => void;
    /**
     * Roll-time сборщик бонус-частей урона от Active Effects (кость-формулы в
     * `damage.*`, в т.ч. условные «+2к6 при преимуществе»). Вызывается в момент
     * броска с фактическим режимом (преимущество/помеха); результат добавляется
     * к `damageParts`. Работает только в многочастном пути.
     */
    evaluateBonusDamageParts?: (
      context: BonusPartsRollContext,
    ) => SpellDamagePartInput[];
    /**
     * Коллбэк чистой d20-проверки (окно без `formula`, без частей урона и без
     * броска попадания): отдаёт бросок В РАЗБИВКЕ — натуральную кость и
     * фактический модификатор вместе с добавленным в окне бонусом. Нужен
     * вызывающему, которому итога мало: инициатива хранит кость и модификатор
     * порознь (трекер показывает «к20 + мод»).
     */
    onCheckRoll?: (result: CheckRollResult) => void;
    /**
     * Коллбэк отмены: окно закрыли (крестик, Escape, конец сессии мира), так и
     * не бросив. Вызывается ровно один раз и ТОЛЬКО если броска не было.
     *
     * Нужен всем, кто ждёт результата окна: без него закрытие оставляло
     * вызывающего висеть навсегда (спасбросок цели — вместе со всем начатым
     * действием: урон не применялся, в чат не уходило ничего).
     */
    onCancel?: () => void;
    /**
     * Отказ от броска по ЧУЖОМУ запросу. Есть — рядом с кнопкой броска стоит
     * кнопка-иконка «Отказаться», а крестик окна только прячет окно (запрос
     * ждёт дальше, окно возвращается из карточки центра запросов). Нет — окно
     * своё, и крестик, как раньше, значит «не бросать».
     */
    onDecline?: () => void;
    /**
     * Закрытие окна — отказ от спасброска цели (своё окно без запроса):
     * крестик, Escape и щелчок мимо не закрывают окно сразу, а спрашивают
     * подтверждение с этим пояснением. Нет — окно закрывается как обычно
     */
    confirmCancelText?: string;
    /** Коллбэк при попадании атаки (вызывается даже если нет формулы урона). */
    onHit?: (attack?: AttackRollSnapshot) => void;
    /**
     * Тип урона на выбор у источника броска (`@dmg.choice(…)`): окно
     * показывает поле «Тип урона» и в начале броска отдаёт итог — до урона,
     * попадания и эффектов (`requestDamageTypeChoice`).
     */
    damageTypeChoice?: DamageTypeChoiceRequest;
    /**
     * Наборы урона на выбор (урон «или» у действия существа): окно показывает
     * поле «Урон», и выбранный набор заменяет формулу, части, бонус-части,
     * вопрос о типе и применение (`onRollParts`). Нет — урон из пропов.
     */
    damageVariants?: RollDamageVariant[];
    /**
     * Выбор перед атакой — вид атаки и хват оружия: окно показывает кнопки, а
     * выбор отдаёт открывшему (`onSelect`), и тот собирает атаку заново.
     */
    rollSwitches?: RollSwitch[];
    /**
     * Кто атакует. На броске атаки (попадание ИЛИ промах) окно расходует
     * срабатывания «следующей атаки» у атакующего и целей — ДО самого броска:
     * режим (преим./помеха) уже зафиксирован в `attackRollMode`. Израсходованный
     * эффект действует на саму эту атаку: бросок отдаёт обработчикам урона
     * снимок (`AttackRollSnapshot`), и удар считается с этими эффектами, успел
     * ответ сервера убрать их из мира или нет. Не расходуется при отмене окна
     * и при бросках без атаки (чистый урон / лечение / спасбросок).
     */
    attackerId?: string;
    /**
     * Серия атак снарядов (Мистический заряд, Палящий луч): по кнопке модалка
     * НЕ катает ни атаку, ни урон сама, а отдаёт контекст броска (итоговый
     * модификатор атаки с учётом доп. бонуса и режим преимущества/помехи)
     * вызывающему — тот выполняет бросок попадания для каждого снаряда и урон
     * за попадания (useSpellResolution.resolveSpellDamage → projectileAttack).
     */
    onProjectileAttack?: (
      context: Omit<ProjectileAttackContext, 'attackType'>,
    ) => void;
    /** Если true — модалка НЕ применяет урон к цели (обработка делегирована вызывающему) */
    skipDamageApplication?: boolean;
    /** Если true — модалка НЕ отправляет результат в чат (вызывающий сам формирует сообщение) */
    skipChatMessage?: boolean;
    /**
     * Если true — модалка вообще НЕ кидает кубик (нет броска 1к20/урона и
     * сообщения о броске). Нужно для заклинаний-самобаффов без урона (напр.
     * Щит): окно служит только выбором круга и подтверждением — списывает
     * ячейку (`onSpellSlotConsume`) и зовёт `onRoll(0)`.
     */
    skipRoll?: boolean;
    /**
     * Урон окна — урон критического попадания, хотя броска атаки в окне нет:
     * заклинание «сразу после попадания» по критическому удару. Кости урона
     * удваиваются тем же правилом, что у частей атаки (многочастный путь)
     */
    criticalDamage?: boolean;
  }

  const props = withDefaults(defineProps<Props>(), {
    rollButtonText: DICE_ROLL_DEFAULT_BUTTON,
    formula: undefined,
    formulaDisplay: undefined,
    modifier: 0,
    isHealing: false,
    attackModifier: undefined,
    initialRollMode: 'normal',
    initialRollVisibility: 'public',
    rollModeReasons: undefined,
    resolveRollMode: undefined,
    sneakAttack: undefined,
    evaluateBonusRollFormulas: undefined,
    evaluateProjectileBonusRollFormulas: undefined,
    incomingAttackType: undefined,
    spellAttack: false,
    ignoresCover: false,
    unarmedAttack: false,
    chatIcon: undefined,
    attackAbility: undefined,
    flurryStrike: false,
    damageType: undefined,
    spellLevel: undefined,
    availableSpellLevels: () => [],
    spellLevelLocked: false,
    spellScalingDice: undefined,
    pactSlotLevel: 0,
    onSpellSlotConsume: undefined,
    onRoll: undefined,
    refusal: undefined,
    beforeRoll: undefined,
    damageParts: undefined,
    onRollParts: undefined,
    evaluateBonusDamageParts: undefined,
    onCheckRoll: undefined,
    onCancel: undefined,
    onDecline: undefined,
    confirmCancelText: undefined,
    onHit: undefined,
    damageTypeChoice: undefined,
    damageVariants: undefined,
    rollSwitches: undefined,
    attackerId: undefined,
    critThreshold: undefined,
    onProjectileAttack: undefined,
    skipDamageApplication: false,
    skipChatMessage: false,
    skipRoll: false,
    criticalDamage: false,
    targetDc: undefined,
    modifierNote: undefined,
    actorName: undefined,
    allowWilling: false,
    allowForcedOutcome: false,
    forcedChatLine: undefined,
  });

  const emit = defineEmits<{
    'update:open': [value: boolean];
  }>();

  const diceRollerStore = useDiceRollerStore();
  const chatStore = useChatStore();
  const targetStore = useTargetStore();
  const systemDataStore = useSystemDataStore();

  /** Пауза перед показом броска урона, когда 3D-кубики выключены (мс) */
  const ATTACK_RESULT_DELAY_MS = 800;

  const isOpen = computed({
    get: () => props.open,
    set: (value) => {
      handleOpenRequest(value);
    },
  });

  /** На экране подтверждение отказа вместо окна броска */
  const isConfirmingCancel = ref(false);

  /** Отказ подтверждён: следующее закрытие уже не спрашивает */
  let cancelConfirmed = false;

  const bonusValue = ref(0);
  const rollType = ref<RollVisibility>('public');

  // --- Стейт каста заклинания ---
  const selectedSpellLevel = ref(0);
  const consumeSpellSlot = ref(true);
  const usePactSlot = ref(false);

  // --- Выбор перед атакой: вид атаки и хват оружия ---
  /** Переключатели с видом кнопок: выбранный пункт подсвечен */
  const rollSwitchRows = computed(() =>
    (props.rollSwitches ?? []).map((rollSwitch) => ({
      ...rollSwitch,
      gridClass:
        rollSwitch.options.length === ROLL_SWITCH_TRIPLE_COUNT
          ? ROLL_SWITCH_GRID_CLASSES.triple
          : ROLL_SWITCH_GRID_CLASSES.pair,
      options: rollSwitch.options.map((option) => ({
        ...option,
        ...(option.value === rollSwitch.value
          ? ROLL_SWITCH_BUTTON_STYLES.selected
          : ROLL_SWITCH_BUTTON_STYLES.idle),
      })),
    })),
  );

  /**
   * Отдаёт выбор открывшему окно: тот собирает атаку заново, и это же окно
   * получает новые свойства. Щелчок по уже выбранному пункту ничего не делает.
   *
   * @param rollSwitch - переключатель
   * @param value - значение пункта
   */
  function selectRollSwitch(rollSwitch: RollSwitch, value: string): void {
    if (value !== rollSwitch.value) {
      rollSwitch.onSelect(value);
    }
  }

  // --- Урон «или»: набор урона выбирают в окне ---
  /** Номер выбранного набора в `damageVariants` */
  const selectedDamageVariantIndex = ref(0);

  /** Выбранный набор урона; без наборов урон берётся из пропов */
  const activeDamageVariant = computed<RollDamageVariant | undefined>(
    () => props.damageVariants?.[selectedDamageVariantIndex.value],
  );

  /** Пункты поля «Урон» */
  const damageVariantItems = computed(() =>
    (props.damageVariants ?? []).map((variant, index) => ({
      label: variant.label,
      value: index,
    })),
  );

  /**
   * Меняет выбранный набор урона.
   *
   * @param value - номер набора из селекта
   */
  function selectDamageVariant(value: unknown): void {
    if (typeof value === 'number') {
      selectedDamageVariantIndex.value = value;
    }
  }

  // Всё, что зависит от урона, берётся у выбранного набора, а без наборов —
  // из пропов: остальной код окна наборов не различает
  const rollFormula = computed(() =>
    activeDamageVariant.value
      ? activeDamageVariant.value.formula
      : props.formula,
  );

  const rollFormulaDisplay = computed(() =>
    activeDamageVariant.value ? undefined : props.formulaDisplay,
  );

  const rollDamageType = computed(() =>
    activeDamageVariant.value
      ? activeDamageVariant.value.damageType
      : props.damageType,
  );

  const rollDamageParts = computed(() =>
    activeDamageVariant.value
      ? activeDamageVariant.value.damageParts
      : props.damageParts,
  );

  const rollEvaluateBonusDamageParts = computed(() =>
    activeDamageVariant.value
      ? activeDamageVariant.value.evaluateBonusDamageParts
      : props.evaluateBonusDamageParts,
  );

  const rollDamageTypeChoice = computed(() =>
    activeDamageVariant.value
      ? activeDamageVariant.value.damageTypeChoice
      : props.damageTypeChoice,
  );

  const rollOnRollParts = computed(() =>
    activeDamageVariant.value
      ? activeDamageVariant.value.onRollParts
      : props.onRollParts,
  );

  /** Есть ли среди наборов урона набор «если у атаки преимущество» */
  const hasAdvantageVariant = computed(() =>
    (props.damageVariants ?? []).some((variant) => variant.whenAdvantage),
  );

  /**
   * Выбирает набор урона по режиму броска: «с преимуществом» — пока режим
   * преимущество, основной — пока нет. Выбор руками держится до следующей
   * смены режима.
   *
   * @param mode - режим броска
   */
  function selectVariantForMode(mode: AttackRollMode): void {
    if (!hasAdvantageVariant.value) {
      return;
    }

    const advantageIndex = (props.damageVariants ?? []).findIndex(
      (variant) => variant.whenAdvantage,
    );

    selectedDamageVariantIndex.value =
      mode === 'advantage' && advantageIndex >= 0 ? advantageIndex : 0;
  }

  // --- Стейт выбора типа урона ---
  const selectedChoiceDamageType = ref<DamageType>('fire');

  /** Нужен ли выбор типа урона (заклинания с damageType: 'choice') */
  const isDamageTypeChoice = computed(() => rollDamageType.value === 'choice');

  /** Итоговый тип урона: выбранный игроком или из пропа */
  const resolvedDamageType = computed(() => {
    if (isDamageTypeChoice.value) {
      return selectedChoiceDamageType.value;
    }

    return rollDamageType.value;
  });

  /**
   * Опции для селекта типа урона. Справочник приходит из мира, поэтому ключ
   * проверяется: чужой тип в списке всё равно не выбрать — защиты его не знают.
   * Служебный «выбор стихии» в списке не нужен — его выбирают на самом уроне.
   */
  const damageTypeOptions = computed(() =>
    systemDataStore.damageTypes.flatMap((damageType) =>
      damageType.key !== CHOICE_DAMAGE_TYPE && isDamageType(damageType.key)
        ? [{ label: damageType.name, value: damageType.key }]
        : [],
    ),
  );

  /** Показывать ли секцию каста заклинания */
  const hasSpellCast = computed(
    () => props.spellLevel !== undefined && props.spellLevel > 0,
  );

  /** Доступные круги для усиления */
  const spellLevelItems = computed(() => {
    if (!hasSpellCast.value || props.spellLevel === undefined) {
      return [];
    }

    if (props.availableSpellLevels.length > 0) {
      return props.availableSpellLevels.map((lvl) => ({
        label: `${lvl}${SPELL_LEVEL_SUFFIX}`,
        value: lvl,
      }));
    }

    const items = [];
    const baseLevel = props.spellLevel;

    for (let idx = baseLevel; idx <= 9; idx++) {
      items.push({ label: `${idx}${SPELL_LEVEL_SUFFIX}`, value: idx });
    }

    return items;
  });

  /** Можно ли выбрать Pact-слот */
  const canUsePactSlot = computed(() => {
    if (!props.pactSlotLevel || props.spellLevel === undefined) {
      return false;
    }

    return (
      props.pactSlotLevel > 0
      && props.pactSlotLevel >= props.spellLevel
      && selectedSpellLevel.value === props.pactSlotLevel
    );
  });

  /** Режим броска атаки (обычный / преимущество / помеха) */
  const attackRollMode = ref<AttackRollMode>('normal');

  /**
   * Режим, выбранный игроком руками («Точное прицеливание», совет мастера).
   * Смена цели его не затирает: пересчёт по цели меняет только причины
   */
  const manualRollMode = ref<AttackRollMode | undefined>();

  /**
   * Режим броска кнопкой окна — выбор игрока.
   *
   * @param mode - выбранный режим
   */
  function chooseRollMode(mode: AttackRollMode): void {
    manualRollMode.value = mode;
    attackRollMode.value = mode;
  }

  /** Причины режима: со сменой цели при открытом окне считаются заново */
  const currentRollModeReasons = ref<AttackRollModeReasons | undefined>();

  /** Переключатель «Скрытая атака»: включён при открытии по настройке листа */
  const applySneakAttack = ref(true);

  /**
   * Выбранные приёмы Хитрого удара — id эффектов-кнопок по порядку выбора.
   * Что из выбранного проходит при текущем числе костей, решает
   * `sneakAttackOptionRows`
   */
  const selectedSneakAttackOptionIds = ref<string[]>([]);

  // --- Тип урона на выбор у частей (`@dmg.choice(…)`) ---
  const getDamageTypeLabel = useDamageTypeLabel();

  /** Выбранный тип по ключу списка вариантов; нет записи — первый вариант */
  const partTypePicks = ref<Record<string, string>>({});

  /**
   * Типы на выбор, о которых спрашивает окно: все списки источника
   * (`damageTypeChoice` — его урон, эффекты на цель, зоны) и остаток частей
   * урона — бонус-урон собственных эффектов листа. Бонус-части собираются по
   * текущему режиму — так же, как их соберёт бросок. Одинаковый список —
   * одно поле. Случайные типы не спрашиваются: они выпадут при броске.
   */
  const partTypeChoiceRows = computed(() => {
    const bonusParts = rollDamageParts.value?.length
      ? (rollEvaluateBonusDamageParts.value?.(buildRollContext()) ?? [])
      : [];

    return uniqueDamageTypeChoices([
      ...(rollDamageTypeChoice.value?.choices ?? []),
      ...listPartDamageTypeChoices([
        ...(rollDamageParts.value ?? []),
        ...bonusParts,
      ]),
    ])
      .filter((choice) => choice.mode === 'choose')
      .map((choice) => {
        const key = damageTypeChoiceKey(choice);

        return {
          key,
          value: partTypePicks.value[key] ?? choice.options[0],
          items: choice.options.map((option) => ({
            label: getDamageTypeLabel(option),
            value: option,
          })),
        };
      });
  });

  /**
   * Меняет выбранный тип у списка вариантов.
   *
   * @param key - ключ списка вариантов
   * @param value - выбранный тип из селекта
   */
  function selectPartType(key: string, value: unknown): void {
    if (typeof value === 'string') {
      partTypePicks.value = { ...partTypePicks.value, [key]: value };
    }
  }

  /**
   * Решает типы на выбор в начале броска: поля окна — их значение, случайные
   * списки источника выпадают здесь один раз. Итог уходит в чат и источнику
   * (`damageTypeChoice.onChoose`) раньше урона, попадания и эффектов, а
   * части урона этого броска решаются тем же итогом.
   *
   * @returns итог выбора для частей урона
   */
  function settleRollDamageTypeChoices(): Map<string, string> {
    const request = rollDamageTypeChoice.value;

    const picks = new Map([
      ...rollRandomDamageTypeChoices(request?.choices ?? []),
      ...partTypeChoiceRows.value.map((row): [string, string] => [
        row.key,
        row.value,
      ]),
    ]);

    if (request) {
      announceDamageTypeChoices(request.sourceName, request.choices, picks);
      request.onChoose(picks);
    }

    return picks;
  }

  const { findCurrentDndEntity } = useWorldEntities();

  /**
   * Будет ли бросок попадания. Единая точка решения для UI и самого броска:
   * вызывающий передаёт attackModifier, если действие — атака. Цель не нужна:
   * без неё бросок попадания и урон уходят в чат, а попал ли удар, решает
   * мастер и вычитает урон сам.
   */
  const hasAttackRoll = computed(
    () => props.attackModifier !== undefined && !props.isHealing,
  );

  /** Вид атаки для укрытия: у заклинания он свой, как бы луч ни летел */
  const coverAttackType = computed((): AttackFlagCategory | undefined => {
    if (
      props.incomingAttackType === undefined
      || (!hasAttackRoll.value && props.onProjectileAttack === undefined)
    ) {
      return undefined;
    }

    return props.spellAttack ? 'spell' : props.incomingAttackType;
  });

  /** Укрытие цели: по карте или выбранное игроком */
  const {
    choice: coverChoice,
    isEnabled: isCoverEnabled,
    applied: appliedCover,
    detectedText: detectedCoverText,
  } = useAttackCover(() => ({
    attackerId: props.attackerId,
    attackType: coverAttackType.value,
    ignoresCover: props.ignoresCover,
  }));

  /** Показывать ли выбор укрытия: только у атаки — и у серии снарядов тоже */
  const showCoverSection = computed(
    () => !props.skipRoll && isCoverEnabled.value,
  );

  /** Что показывает карта; у серии снарядов цели и укрытия разные */
  const coverPanelText = computed(() =>
    props.onProjectileAttack
      ? DICE_ROLL_LABELS.coverPerTarget
      : detectedCoverText.value,
  );

  /** AC цели с учётом типа входящей атаки и укрытия. Реактивен к смене цели, пока модалка открыта */
  const targetAc = computed(() => {
    const attacker = findCurrentDndEntity(props.attackerId);

    // Ядро передаёт контекст системе как есть: тип атакующего едет в нём
    const attackContext: CoveredAttackContext | undefined =
      props.incomingAttackType
        ? {
            ...(attacker
              ? buildIncomingAttackContext(attacker, props.incomingAttackType)
              : { attackType: props.incomingAttackType }),
            ...(appliedCover.value ? { cover: appliedCover.value } : {}),
          }
        : undefined;

    return targetStore.getTargetDefense(attackContext);
  });

  /**
   * Свой значок карточки атаки в чате (кулак безоружного удара) — как его
   * выбрал вызывающий; нет — значок вида атаки
   */
  const attackChatIcon = computed<{ attackIcon?: string }>(() =>
    props.chatIcon ? { attackIcon: props.chatIcon } : {},
  );

  /** Есть ли что показать над формулой: кто бросает или сложность */
  const hasRollContext = computed(
    () => Boolean(props.actorName) || props.targetDc !== undefined,
  );

  /**
   * Показывать ли секцию «Режим броска» (обычный/преимущество/помеха). Только
   * при реальном броске: атака (с целью и без), серия атак снарядов или стандартная
   * d20-проверка (без `formula`). При `skipRoll` (самобафф без броска) скрыта.
   */
  const showRollModeSection = computed(
    () =>
      !props.skipRoll
      && (hasAttackRoll.value
        || !rollFormula.value
        || props.onProjectileAttack !== undefined),
  );

  /**
   * Строки «Помеха: …» / «Преимущество: …» под режимом броска. Только у атаки:
   * причины посчитал вызывающий — по цели, а без неё только со стороны атакующего.
   */
  const rollModeReasonLines = computed(() =>
    hasAttackRoll.value && currentRollModeReasons.value
      ? formatAttackRollModeReasons(currentRollModeReasons.value).map(
          (line) => ({
            ...line,
            ...ROLL_MODE_REASON_STYLES[line.kind],
            heading: `${line.title}${DICE_ROLL_LABELS.rollModeReasonTitleSuffix}`,
          }),
        )
      : [],
  );

  /**
   * Режим атаки флагами — так его ждут сборщики бонусов и Скрытой атаки.
   *
   * @returns преимущество и помеха текущего режима
   */
  function readRollModeFlags(): Pick<
    BonusPartsRollContext,
    'hasAdvantage' | 'hasDisadvantage'
  > {
    return {
      hasAdvantage: attackRollMode.value === 'advantage',
      hasDisadvantage: attackRollMode.value === 'disadvantage',
    };
  }

  /**
   * Скрытая атака при текущем режиме и цели. Только у атаки с частями урона:
   * без броска попадания (спасбросок, лечение) её не бывает.
   */
  const sneakAttackPreview = computed(() =>
    hasAttackRoll.value && rollDamageParts.value?.length
      ? props.sneakAttack?.preview(readRollModeFlags())
      : undefined,
  );

  /** Идёт ли Скрытая атака в этом броске: доступна, не потрачена, включена */
  const isSneakAttackApplied = computed(
    () =>
      applySneakAttack.value
      && sneakAttackPreview.value !== undefined
      && !sneakAttackPreview.value.spent,
  );

  /**
   * Показывать ли плашку Скрытой атаки: у бросающего она есть, а бросок —
   * атака с уроном. Условие при этом может быть не выполнено — плашка тогда
   * говорит «не активна», а не пропадает молча.
   */
  const showSneakAttackPanel = computed(
    () =>
      props.sneakAttack !== undefined
      && hasAttackRoll.value
      && (rollDamageParts.value?.length ?? 0) > 0,
  );

  /** Состояние плашки: идёт к урону, отказ игрока, потрачена, нет условия */
  const sneakAttackPanelState = computed((): SneakAttackPanelState => {
    const preview = sneakAttackPreview.value;

    if (!preview) {
      return 'unavailable';
    }

    if (preview.spent) {
      return 'spent';
    }

    return applySneakAttack.value ? 'active' : 'declined';
  });

  /** Чья она — называется, только если это не сама «Скрытая атака» плута */
  const sneakAttackSourceName = computed(() => {
    const sourceName = sneakAttackPreview.value?.sourceName ?? '';

    return sourceName === DICE_ROLL_LABELS.sneakAttack ? '' : sourceName;
  });

  /**
   * Кнопка плашки: игрок добавляет Скрытую атаку или отказывается от неё.
   * Потраченная в этом ходу кнопки не имеет.
   *
   * @param value - добавлять ли кости в этом броске
   */
  function setSneakAttackApplied(value: boolean): void {
    applySneakAttack.value = value;
  }

  /**
   * Приёмы Хитрого удара под переключателем: доступные в этом броске, с
   * отметкой выбранных. Выбор проверяется заново при каждой смене режима и
   * цели: костей стало меньше — лишний приём снимается, приёмов за удар не
   * больше положенного, без ресурса приём не выбрать.
   */
  const sneakAttackOptionRows = computed(() => {
    const preview = sneakAttackPreview.value;

    if (!preview || !isSneakAttackApplied.value) {
      return [];
    }

    const picked = pickSneakAttackOptions(
      preview.options.filter(isSneakAttackOptionSelectable),
      selectedSneakAttackOptionIds.value,
      preview.diceCount,
      preview.cunningStrikeLimit,
    );

    const pickedIds = new Set(picked.map((option) => option.id));

    return preview.options.map((option) => {
      const selected = pickedIds.has(option.id);

      const reason = selected
        ? ''
        : describeSneakAttackOptionBlock(
            option,
            canAddSneakAttackOption(
              picked,
              option,
              preview.diceCount,
              preview.cunningStrikeLimit,
            ),
            sumSneakAttackOptionCost(picked) + option.cost > preview.diceCount,
          );

      return {
        id: option.id,
        selected,
        disabled: reason !== '',
        reason,
        label:
          option.cost > 0
            ? `${stripCunningStrikePrefix(option.name)}${DICE_ROLL_LABELS.sneakAttackOptionCostPrefix}${formatSneakAttackDice(preview.formula, option.cost)}`
            : stripCunningStrikePrefix(option.name),
        hint: option.description,
        cost: option.cost,
        cunningStrike: option.cunningStrike,
      };
    });
  });

  /** Приёмы, которые пойдут в этот удар */
  const pickedSneakAttackOptionIds = computed(() =>
    sneakAttackOptionRows.value
      .filter((row) => row.selected)
      .map((row) => row.id),
  );

  /**
   * «Смертельный удар»: какой спасбросок цель сделает до записи урона —
   * подпись под переключателем Скрытой атаки
   */
  const sneakAttackDoubleSaveLabel = computed(() => {
    const save = isSneakAttackApplied.value
      ? sneakAttackPreview.value?.doubleSave
      : undefined;

    return save
      ? `${DICE_ROLL_LABELS.sneakAttackDoubleSavePrefix}${SAVE_TYPE_LABELS[save.ability]}${DICE_ROLL_LABELS.sneakAttackDoubleSaveDc}${save.dc}${DICE_ROLL_LABELS.sneakAttackDoubleSaveSuffix}`
      : '';
  });

  /**
   * Отмечает приём или снимает отметку. Выбор хранится по порядку: при
   * нехватке костей отбрасываются выбранные последними.
   *
   * @param optionId - id эффекта-кнопки приёма
   */
  function toggleSneakAttackOption(optionId: string): void {
    const isSelected = selectedSneakAttackOptionIds.value.includes(optionId);

    const rest = selectedSneakAttackOptionIds.value.filter(
      (id) => id !== optionId,
    );

    selectedSneakAttackOptionIds.value = isSelected
      ? rest
      : [...rest, optionId];
  }

  /** Сколько приёмов Хитрого удара можно взять за удар */
  const sneakAttackCunningStrikeLimit = computed(
    () => sneakAttackPreview.value?.cunningStrikeLimit ?? 0,
  );

  /** Сколько костей отдано выбранным приёмам */
  const sneakAttackOptionsCost = computed(() =>
    sumSneakAttackOptionCost(
      sneakAttackOptionRows.value.filter((row) => row.selected),
    ),
  );

  /** Кости, что пойдут к урону: «3к6»; с приёмами — что останется после цены */
  const sneakAttackDiceLabel = computed(() => {
    const preview = sneakAttackPreview.value;

    return preview
      ? addDiceToFormula(preview.formula, -sneakAttackOptionsCost.value)
      : '';
  });

  /**
   * Контекст броска для сборщиков окна: режим и решённая окном Скрытая атака.
   *
   * @returns контекст для бонусов и бонус-частей
   */
  function buildRollContext(): BonusPartsRollContext {
    return {
      ...readRollModeFlags(),
      sneakAttack: isSneakAttackApplied.value,
      sneakAttackOptionIds: pickedSneakAttackOptionIds.value,
    };
  }

  /**
   * Контекст броска в момент нажатия: Скрытая атака — только если её лимит
   * свободен прямо сейчас. Показ окна (`isSneakAttackApplied`) мог устареть:
   * второе окно этого клиента бросило раньше и лимит потратило.
   *
   * @returns контекст для бонус-частей броска
   */
  function buildLiveRollContext(): BonusPartsRollContext {
    const context = buildRollContext();

    return context.sneakAttack && props.sneakAttack?.isSpent()
      ? { ...context, sneakAttack: false }
      : context;
  }

  /** Динамически вычисляемые условные бонусы (срабатывают, если условия соблюдены) */
  const currentConditionalBonuses = computed(() => {
    if (!props.evaluateConditionalBonuses) {
      return { attackBonus: 0, damageBonus: 0 };
    }

    return props.evaluateConditionalBonuses(buildRollContext());
  });

  /** Кубиковые бонусы не входят в числовой модификатор листа. */
  const currentBonusRollFormulas = computed(
    () => props.evaluateBonusRollFormulas?.(readRollModeFlags()) ?? [],
  );

  /** Итоговая формула урона с учётом усиления на высших кругах */
  const effectiveFormula = computed(() => {
    if (
      !hasSpellCast.value
      || !rollFormula.value
      || !props.spellScalingDice
      || props.spellLevel === undefined
    ) {
      return rollFormula.value;
    }

    const levelDiff = selectedSpellLevel.value - props.spellLevel;

    if (levelDiff <= 0) {
      return rollFormula.value;
    }

    // Используем утилиту из shared
    return scaleDamageFormula(
      rollFormula.value,
      props.spellScalingDice,
      props.spellLevel,
      selectedSpellLevel.value,
    );
  });

  /**
   * Формула многочастного броска для показа: все части урона, каждая — той
   * же формулой, какой бросится ({@link resolvePartRollFormula}). Иначе окно
   * показывало только первую часть, а «+1к8 по нежити» кары, лежащий в
   * записи своей частью, бросался невидимым. Части с гейтом цели (цель на
   * касте неизвестна) и смесь урона с лечением суммой не показать — тогда
   * показ прежний.
   */
  const partsDisplayFormula = computed(() => {
    const parts = rollDamageParts.value;

    if (!parts || parts.length < 2) {
      return undefined;
    }

    const [first] = parts;

    const summable = parts.every(
      (part) =>
        part.isHealing === first.isHealing
        && part.targetGate === undefined
        && part.targetTypeGate === undefined
        && part.targetStatusGate === undefined,
    );

    return summable
      ? parts
          .map((part) =>
            resolvePartRollFormula(part, props.criticalDamage === true),
          )
          .join(' + ')
      : undefined;
  });

  /** Базовая формула для отображения (без бонуса пользователя, но с учётом условных атак) */
  const displayFormula = computed(() => {
    // formulaDisplay переопределяет показ (условные ветки @target → «или»),
    // не затрагивая формулу броска. Масштабирование на высших кругах в этом
    // режиме не визуализируем — условные заклинания показываем как есть.
    const shownFormula =
      rollFormulaDisplay.value ?? effectiveFormula.value ?? rollFormula.value;

    // Многочастный бросок — все части так, как бросятся (крит и круг уже в
    // них); иначе урон «после попадания» по критическому удару показывается
    // с удвоенными костями (пометку о крите несёт заголовок)
    const baseFormula =
      (rollFormulaDisplay.value === undefined
        ? partsDisplayFormula.value
        : undefined)
      ?? (shownFormula && props.criticalDamage === true
        ? resolveCriticalDamageFormula(shownFormula, true, props.isHealing)
        : shownFormula);

    if (baseFormula && !hasAttackRoll.value) {
      // Это чистый бросок урона или кастомный бросок формулы,
      // возможно мы захотим добавить currentConditionalBonuses.damageBonus сюда.
      // Но DiceRollModal используется как для атаки, так и отдельно
      const dmgBonus = currentConditionalBonuses.value.damageBonus;

      if (dmgBonus === 0) {
        return baseFormula;
      }

      return `${baseFormula}${dmgBonus > 0 ? '+' : ''}${dmgBonus}`;
    }

    // Для атак показываем бонус атаки (мод. характеристики + мастерство + …);
    // для прочих d20-бросков (спасы/проверки) — `modifier`.
    const baseMod = props.attackModifier ?? props.modifier;

    const mod = baseMod + currentConditionalBonuses.value.attackBonus;

    return buildAttackFormula(
      mod,
      attackRollMode.value,
      currentBonusRollFormulas.value,
    );
  });

  /**
   * Бросок этого открытия окна уже пошёл: закрытие после него отменой не
   * считается, а кнопки броска гаснут. Сбрасывается новым открытием и
   * сорванным броском
   */
  const hasRolled = ref(false);

  /** `onCancel` уже отдан — закрытие и размонтирование не должны дублировать его */
  let cancelNotified = false;

  /**
   * Ключ действия этого открытия окна: удары по всем целям броска несут его, и
   * «носитель нанёс урон» срабатывает у атакующего один раз на действие
   */
  let rollActionId = generateId(ROLL_ACTION_ID_PREFIX);

  /**
   * Сообщает вызывающему, что окно ушло без броска. Молчит, если бросок был
   * или об отмене уже сообщили: вызывающий сворачивает по ней начатое действие,
   * и повторить это второй раз нельзя.
   */
  function notifyCancel(): void {
    if (hasRolled.value || cancelNotified) {
      return;
    }

    cancelNotified = true;

    props.onCancel?.();
  }

  /**
   * Окно просят открыть или закрыть. Закрытие своего окна спасброска —
   * отказ по цели, поэтому крестик, Escape и щелчок мимо сначала спрашивают
   * подтверждение; на открытом подтверждении они значат «вернуться к броску».
   * Явные кнопки (бросок, «Отказаться») закрывают окно сразу.
   *
   * @param value - открыть или закрыть
   */
  function handleOpenRequest(value: boolean): void {
    if (!value) {
      const step = resolveRollWindowCloseStep({
        confirmRequired: props.confirmCancelText !== undefined,
        hasRolled: hasRolled.value,
        closeAccepted: cancelNotified || cancelConfirmed,
        confirming: isConfirmingCancel.value,
      });

      if (step === 'askConfirm') {
        isConfirmingCancel.value = true;

        return;
      }

      if (step === 'backToRoll') {
        isConfirmingCancel.value = false;

        return;
      }
    }

    emit('update:open', value);
  }

  /** Подтверждение: отказаться от спасброска — окно закрывается отказом */
  function confirmCancel(): void {
    cancelConfirmed = true;
    isConfirmingCancel.value = false;
    emit('update:open', false);
  }

  /** Подтверждение: вернуться к броску — окно остаётся */
  function returnToRoll(): void {
    isConfirmingCancel.value = false;
  }

  /** Содержимое окна: по нему находится сам диалог окна */
  const bodyRoot = useTemplateRef<HTMLElement>('bodyRoot');

  /**
   * Верхнее ли это окно приложения — то, что закрыл бы Escape. Правило то же,
   * что у глобального Escape хоста: свёрнутые и вынесенные окна не в счёт.
   *
   * @returns `true`, если Escape закрыл бы это окно
   */
  function isTopDialog(): boolean {
    const ownDialog = bodyRoot.value?.closest(`[${MODAL_Z_INDEX_ATTR}]`);

    if (!ownDialog) {
      return false;
    }

    let topDialog: Element | null = null;
    let topZIndex = -Infinity;

    for (const dialog of document.querySelectorAll(
      `[${MODAL_Z_INDEX_ATTR}]:not([${MODAL_MINIMIZED_ATTR}]):not([${MODAL_POPPED_OUT_ATTR}])`,
    )) {
      const zIndexValue = Number(dialog.getAttribute(MODAL_Z_INDEX_ATTR));

      if (zIndexValue > topZIndex) {
        topZIndex = zIndexValue;
        topDialog = dialog;
      }
    }

    return topDialog === ownDialog;
  }

  /** Идёт пересылка Escape вложенному слою — свой перехват её пропускает */
  let isRedispatchingNestedEscape = false;

  /**
   * Escape во вложенном списке окна: закрыть надо только список. Слой Reka
   * слушает Escape на `window`, а глобальный Escape хоста — на `document` и
   * закрыл бы всё окно мимо подтверждения. Поэтому исходное событие дальше
   * не идёт, а слою уходит копия прямо на `window` — до `document` хоста она
   * не доходит.
   *
   * @param event - нажатие Escape
   */
  function closeNestedLayer(event: KeyboardEvent): void {
    event.preventDefault();
    event.stopImmediatePropagation();

    isRedispatchingNestedEscape = true;

    try {
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: event.key,
          code: event.code,
          bubbles: true,
          cancelable: true,
        }),
      );
    } finally {
      isRedispatchingNestedEscape = false;
    }
  }

  // Escape у окна менеджера хост закрывает мимо `v-model`, и отказ по цели
  // прошёл бы без вопроса. Поэтому у окна, закрытие которого — отказ, Escape
  // перехватывается раньше хоста и идёт тем же путём, что и крестик:
  // подтверждение, а на нём — «вернуться к броску»
  useEventListener(
    window,
    'keydown',
    (event: KeyboardEvent) => {
      if (
        isRedispatchingNestedEscape
        || event.key !== 'Escape'
        || !props.open
        || props.confirmCancelText === undefined
        || !isTopDialog()
      ) {
        return;
      }

      // Открыт вложенный список или меню окна (USelect уходит в `body`
      // поппером): Escape закрывает сам список, а не окно
      if (isEscapeInNestedLayer(event.target)) {
        closeNestedLayer(event);

        return;
      }

      event.preventDefault();
      event.stopImmediatePropagation();
      handleOpenRequest(false);
    },
    { capture: true },
  );

  /**
   * Кнопка «Отказаться» у броска по чужому запросу: вызывающий отказывается
   * от запроса, окно закрывается. Отмена при закрытии уже не нужна — о ней
   * сообщено отказом.
   */
  function declineRequest(): void {
    cancelNotified = true;
    props.onDecline?.();
    isOpen.value = false;
  }

  watch(
    () => props.open,
    (opened, wasOpened) => {
      if (opened) {
        hasRolled.value = false;
        isConfirmingCancel.value = false;
        cancelConfirmed = false;
        cancelNotified = false;
        rollActionId = generateId(ROLL_ACTION_ID_PREFIX);
        bonusValue.value = 0;
        rollType.value = props.initialRollVisibility;
        attackRollMode.value = props.initialRollMode;
        manualRollMode.value = undefined;
        coverChoice.value = 'auto';
        currentRollModeReasons.value = props.rollModeReasons;
        applySneakAttack.value = props.sneakAttack?.defaultEnabled ?? true;
        selectedSneakAttackOptionIds.value = [];
        partTypePicks.value = {};
        selectedDamageVariantIndex.value = 0;
        selectVariantForMode(props.initialRollMode);

        // Сброс стейта заклинания
        if (props.spellLevel !== undefined) {
          selectedSpellLevel.value =
            props.availableSpellLevels.length > 0
              ? props.availableSpellLevels[0]
              : props.spellLevel;

          consumeSpellSlot.value = props.spellLevel > 0;
          usePactSlot.value = false;
        }

        return;
      }

      // Окно закрылось. `wasOpened` отсекает первый (immediate) прогон у окон,
      // смонтированных закрытыми: отменять там ещё нечего.
      if (wasOpened) {
        notifyCancel();
      }
    },
    { immediate: true },
  );

  // Набор «с преимуществом» идёт за режимом броска: сменил режим — сменился
  // набор; выбор руками держится до следующей смены
  watch(attackRollMode, (mode) => {
    if (props.open) {
      selectVariantForMode(mode);
    }
  });

  // Укрытие, выбранное руками, — про прежнюю цель: у новой оно своё
  watch(
    () => targetStore.targetTokenId,
    () => {
      coverChoice.value = 'auto';
    },
  );

  // Цель сменилась при открытом окне — режим и причины считаются по новой
  // цели: «союзник рядом», невидимость и дистанция у неё свои. Цель — это
  // фишка: у двух фишек одной записи (стая) соседи и дистанция разные. Режим,
  // выбранный игроком руками, остаётся — меняются только причины
  watch(
    () => targetStore.targetTokenId,
    (tokenId, previousTokenId) => {
      if (
        !props.open
        || !props.resolveRollMode
        || hasRolled.value
        || tokenId === previousTokenId
      ) {
        return;
      }

      const { mode, reasons } = props.resolveRollMode();

      applyResolvedRollMode(mode, reasons);
    },
  );

  // Вид атаки или хват переключили в окне — открывший собрал атаку заново и
  // обновил свойства этого же окна. Режим броска считался под новый выбор
  // (бросок на дальнюю дистанцию — с помехой), а окно держит его у себя с
  // момента открытия — берём посчитанный. Бонус и видимость броска остаются
  watch(
    () => props.rollSwitches,
    () => {
      if (props.open && !hasRolled.value) {
        applyResolvedRollMode(props.initialRollMode, props.rollModeReasons);
      }
    },
  );

  /**
   * Ставит пересчитанный режим броска. Режим, выбранный игроком руками,
   * остаётся — меняются только причины.
   *
   * @param mode - режим по новым условиям
   * @param reasons - его причины
   */
  function applyResolvedRollMode(
    mode: AttackRollMode,
    reasons: typeof props.rollModeReasons,
  ): void {
    attackRollMode.value = manualRollMode.value ?? mode;
    currentRollModeReasons.value = reasons;
  }

  // Окно может уйти и без смены `open` — например, по концу сессии мира
  // (UDraggableModal слушает своё событие). Ждущий результата обязан узнать и
  // об этом, иначе действие снова повиснет.
  onBeforeUnmount(() => {
    if (props.open) {
      notifyCancel();
    }
  });

  /**
   * Бросок атаки состоялся: срабатывания «следующей атаки» у атакующего и целей.
   *
   * @param projectile - серия снарядов (цели — назначенные цели снарядов)
   * @returns снимок броска: цели и израсходованные эффекты сторон — его
   *   получают обработчики урона; атакующий неизвестен — `undefined`
   */
  function announceAttackRoll(
    projectile: boolean,
  ): AttackRollSnapshot | undefined {
    return props.attackerId
      ? dispatchAttackRollTriggers(props.attackerId, {
          projectile,
          rollMode: attackRollMode.value,
          attackType: props.incomingAttackType,
          unarmed: props.unarmedAttack,
          ability: props.attackAbility,
          flurry: props.flurryStrike,
        })
      : undefined;
  }

  /**
   * Бросок атаки и его урон записаны: сервер выполнит срабатывания атаки со
   * спасброском, уроном и действиями другой стороне.
   *
   * @param attack - снимок броска; нет — атакующий неизвестен, сообщать не о ком
   * @param landed - попал ли бросок; не задано — здесь это ещё неизвестно
   * @param critical - попадание критическое
   */
  function finishAttackRoll(
    attack: AttackRollSnapshot | undefined,
    landed?: boolean,
    critical = false,
    sneakAttack = false,
  ): void {
    if (attack) {
      reportAttackRoll(
        attack.attackerId,
        attack.targetIds,
        attackRollMode.value,
        landed,
        critical,
        sneakAttack,
        {
          attackType: props.incomingAttackType,
          unarmed: props.unarmedAttack,
          ability: props.attackAbility,
          flurry: props.flurryStrike,
        },
      );
    }
  }

  /**
   * Занимает единственный бросок этого открытия окна — одна защита на все
   * кнопки и все виды броска (урон, атака, лечение, спасбросок, каст без
   * броска, согласие цели). Окно закрывается не мгновенно, и кнопка успевала
   * принять второй щелчок: в чате было два броска, а у действия существа по
   * отмеченной цели — двойной урон.
   *
   * Отказ проверки бросок не занимает: после него можно нажать снова.
   *
   * @param isAllowed - проверка перед броском; нет — бросок разрешён
   * @returns `true`, если бросок достался этому вызову
   */
  function claimRoll(isAllowed?: () => boolean): boolean {
    if (hasRolled.value || (isAllowed && !isAllowed())) {
      return false;
    }

    // Бросок пошёл — закрытие окна отменой уже не будет
    hasRolled.value = true;

    return true;
  }

  /**
   * Проверка и расход вызывающего перед броском (`beforeRoll`).
   *
   * @returns `false`, если бросать уже нельзя
   */
  function isRollAllowed(): boolean {
    return (
      !props.beforeRoll
      || props.beforeRoll(
        selectedSpellLevel.value,
        consumeSpellSlot.value,
        usePactSlot.value && consumeSpellSlot.value,
      )
    );
  }

  /**
   * Бросок формулы этого окна на сервере.
   *
   * @param formula - формула
   * @returns бросок
   */
  function rollWindowFormula(formula: string): Promise<DiceRollData> {
    return rollOnServer(formula, props.rollLabel);
  }

  /**
   * Бросает ли окно кубики до того, как что-то применить. Самобафф не бросает
   * вовсе, серию снарядов катит вызывающий, а части урона без броска атаки
   * бросаются по одной уже при показе. Итог, которого никто не увидит
   * (автопопадающие снаряды катятся разбором), не бросается: мастеру он пришёл
   * бы как бросок без карточки.
   *
   * @returns `true`, если кубики нужны сейчас
   */
  function needsDiceFirst(): boolean {
    if (props.skipRoll || props.onProjectileAttack) {
      return false;
    }

    const hasParts = Boolean(rollDamageParts.value?.length);
    const isDiscarded = props.skipChatMessage && !props.onCheckRoll;

    return hasAttackRoll.value || (!hasParts && !isDiscarded);
  }

  /**
   * Бросает кубики окна на сервере, ничего не применяя. Всё остальное — расход
   * эффектов, урон, сообщения — идёт потом одним тиком, как если бы кости
   * выпали мгновенно: ответ сервера об израсходованных эффектах не успевает
   * вклиниться между броском и уроном.
   *
   * @param bonusDiceFormulas - бонусы, зафиксированные до расхода эффектов
   * @returns выпавшие кубики
   */
  async function rollWindowDice(
    bonusDiceFormulas: readonly string[],
  ): Promise<WindowDice> {
    if (hasAttackRoll.value) {
      const params = buildAttackParams(bonusDiceFormulas);

      return {
        attack: {
          params,
          rolls: await rollTwoStageAttack(params, rollWindowFormula),
        },
      };
    }

    const formula = buildSimpleRollFormula(bonusDiceFormulas);

    return {
      simple: { formula, rollData: await rollWindowFormula(formula) },
    };
  }

  /**
   * Выполняет бросок и отправляет результат в чат.
   * Если задан attackModifier и есть цель — выполняет двухэтапную атаку D&D 5e.
   *
   * Кубики бросает сервер. Пока он отвечает, кнопки заняты (`claimRoll`):
   * второй щелчок не даёт второй атаки.
   */
  async function performRoll(): Promise<void> {
    if (!claimRoll(isRollAllowed)) {
      return;
    }

    // Набор урона «или» и тип урона на выбор решаются первыми: чат и
    // источник узнают их раньше, чем ляжет урон и эффекты
    activeDamageVariant.value?.onSelect();

    const damageTypePicks = settleRollDamageTypeChoices();

    const visibility = {
      isPrivateRoll: rollType.value === 'private',
      isGmOnlyRoll: rollType.value === 'gm',
    };

    try {
      // Фиксируем бонус до расхода одноразовых эффектов: он относится к этому броску.
      const bonusDiceFormulas = props.skipRoll
        ? []
        : currentBonusRollFormulas.value;

      const dice = needsDiceFirst()
        ? await rollWindowDice(bonusDiceFormulas)
        : {};

      withRollVisibility(chatStore, visibility, () =>
        settleWindowRoll(dice, damageTypePicks),
      );
    } catch (err) {
      reportRollFailure(err, DICE_ROLL_LOG_PREFIX);

      // Бросок сорвался — закрытие ниже должно дойти до ждущего как отмена, а
      // не оставить его висеть. Если результат он всё же получил (упало уже
      // ПОСЛЕ коллбэка), лишняя отмена безвредна: промис решается один раз.
      hasRolled.value = false;
    } finally {
      isOpen.value = false;
    }
  }

  /**
   * Применяет выпавшее: списывает ячейку, расходует эффекты, наносит урон,
   * пишет в чат и сообщает вызывающему. Целиком синхронно — ради этого кубики
   * брошены заранее.
   *
   * @param dice - выпавшие кубики окна
   * @param damageTypePicks - типы урона, выбранные в окне
   */
  function settleWindowRoll(
    dice: WindowDice,
    damageTypePicks: ReturnType<typeof settleRollDamageTypeChoices>,
  ): void {
    const bonusDiceFormulasByTarget = props.onProjectileAttack
      ? (props.evaluateProjectileBonusRollFormulas?.(readRollModeFlags())
        ?? new Map<string, readonly string[]>())
      : new Map<string, readonly string[]>();

    // --- Списание ячейки заклинания ---
    if (hasSpellCast.value && props.onSpellSlotConsume) {
      props.onSpellSlotConsume(
        selectedSpellLevel.value,
        consumeSpellSlot.value,
        usePactSlot.value && consumeSpellSlot.value,
      );
    }

    // --- Самобафф без броска: только списание ячейки + onRoll(0) ---
    // (Щит и пр.: окно нужно лишь для выбора круга и подтверждения).
    if (props.skipRoll) {
      if (props.onRoll) {
        props.onRoll(0, resolvedDamageType.value);
      }

      return;
    }

    // --- Серия атак снарядов: модалка только собирает контекст броска ---
    // Цели уже распределены (projectileStore); броски попадания и урон
    // выполняет вызывающий — по броску на каждый снаряд против AC его цели.
    if (props.onProjectileAttack) {
      // Расход одноразовых эффектов ДО броска: режим (преим./помеха) уже
      // зафиксирован в attackRollMode. Израсходованное едет в разбор снимком
      // броска — серия считается с ним
      const projectileAttack = announceAttackRoll(true);

      props.onProjectileAttack({
        attackModifier:
          (props.attackModifier ?? 0)
          + bonusValue.value
          + currentConditionalBonuses.value.attackBonus,
        rollMode: attackRollMode.value,
        bonusDiceFormulasByTarget,
        coverChoice: coverChoice.value,
        attack: projectileAttack,
      });

      finishAttackRoll(projectileAttack);

      return;
    }

    // --- Многочастный путь: один общий бросок всех частей ---
    const damageParts = rollDamageParts.value;

    if (damageParts && damageParts.length > 0) {
      // Бонус-части урона от Active Effects собираются в момент броска:
      // условия (преимущество/помеха, HP цели) оцениваются по фактическому
      // режиму, выбранному в модалке.
      // Лимит Скрытой атаки перепроверяется сейчас, а не по показу окна:
      // второе окно того же клиента могло потратить его после открытия
      const rollContext = buildLiveRollContext();

      const bonusParts =
        rollEvaluateBonusDamageParts.value?.(rollContext) ?? [];

      // Тип на выбор решается до броска: выбранный в окне, у случайного —
      // выпавший; дальше часть идёт обычным типом (защиты, чат)
      const effectiveParts = settleDamageTypeChoices(
        [...damageParts, ...bonusParts],
        damageTypePicks,
      );

      // Плоский условный бонус урона (evaluateConditionalBonuses) в
      // одночастном пути дописывается к формуле урона — сохраняем паритет,
      // дописывая его к первой урон-части. Прокидывается только оружейными
      // путями (заклинания этот проп не передают — их поведение не меняется).
      const flatDamageBonus =
        props.evaluateConditionalBonuses?.(rollContext).damageBonus ?? 0;

      if (flatDamageBonus !== 0) {
        const firstDamageIndex = effectiveParts.findIndex(
          (part) => !part.isHealing,
        );

        if (firstDamageIndex !== -1) {
          const sign = flatDamageBonus > 0 ? '+' : '';

          effectiveParts[firstDamageIndex] = {
            ...effectiveParts[firstDamageIndex],
            formula: `${effectiveParts[firstDamageIndex].formula}${sign}${flatDamageBonus}`,
          };
        }
      }

      if (dice.attack) {
        // Расход одноразовых эффектов: режим уже зафиксирован. Части катаются
        // после показа броска — удар считается по снимку
        const partsAttack = announceAttackRoll(false);

        // Атака: бросок попадания → части на попадании
        performPartsAttackRoll(dice.attack, effectiveParts, partsAttack);
      } else {
        performPartsRoll(effectiveParts);
      }

      return;
    }

    // --- Двухэтапная атака (D&D 5e) ---
    let damageTotal = 0;
    let attackSnapshot: AttackRollSnapshot | undefined;
    let attackLanded: boolean | undefined;
    let attackCritical = false;

    if (dice.attack) {
      // Расход одноразовых эффектов: режим уже зафиксирован. Урон окно
      // применяет в этом же тике — мир расхода ещё не видел; а обработчик
      // `onRoll` разбирает цели позже и считает их по снимку
      attackSnapshot = announceAttackRoll(false);

      const attack = performAttackRoll(dice.attack, attackSnapshot);

      damageTotal = attack.total;
      attackLanded = attack.landed;
      attackCritical = attack.critical;
    } else if (dice.simple) {
      // Обычный бросок: лечение, урон без броска атаки или проверка
      damageTotal = performSimpleRoll(dice.simple);
    }

    if (props.onRoll) {
      props.onRoll(damageTotal, resolvedDamageType.value, attackSnapshot);
    }

    finishAttackRoll(attackSnapshot, attackLanded, attackCritical);
  }

  /**
   * Исход засчитан без броска: «тут точно успех» или «тут точно провал».
   * Костей нет, в чат — честная строка, ждущему — исход с пометкой.
   *
   * @param forced - какой исход засчитан
   */
  function forceOutcome(forced: ForcedSaveOutcome): void {
    if (!claimRoll()) {
      return;
    }

    const line = props.forcedChatLine?.(forced);

    if (line && !props.skipChatMessage) {
      chatStore.sendMessage(line, 'text');
    }

    props.onCheckRoll?.({ total: 0, natural: 0, modifier: 0, forced });

    isOpen.value = false;
  }

  /**
   * Согласная цель: спасбросок не бросается и считается проваленным.
   *
   * По правилам согласие цели заменяет бросок целиком, поэтому здесь нет
   * броска вовсе — в чат уходит строка о согласии, а ждущему результат
   * отдаётся как провал с натуральной единицей.
   */
  function acceptWillingly(): void {
    if (!claimRoll()) {
      return;
    }

    if (!props.skipChatMessage) {
      chatStore.sendMessage(
        `${props.rollLabel}${DICE_ROLL_LABELS.outcomeWilling}`,
        'text',
      );
    }

    props.onCheckRoll?.({
      total: WILLING_SAVE_TOTAL,
      natural: WILLING_SAVE_TOTAL,
      modifier: 0,
      willing: true,
    });

    isOpen.value = false;
  }

  /**
   * Цель броска атаки: имя для карточки, кому применять урон и флаги защиты.
   * Без AC цели нет — урон никому не применяется, карточка без имени цели.
   *
   * @param targetAc - класс доспеха цели; `null` — цели нет
   * @returns имя, id и флаги цели
   */
  function resolveAttackRollTarget(targetAc: number | null): {
    name: string | undefined;
    publicName: string | undefined;
    actorId: string | null;
    flags: ReadonlySet<string> | undefined;
  } {
    if (targetAc === null) {
      return {
        name: undefined,
        publicName: undefined,
        actorId: null,
        flags: undefined,
      };
    }

    const name = targetStore.targetName ?? DICE_ROLL_LABELS.targetFallback;

    return {
      name,
      // Подписи бросков получают все: скрытое имя цели в них не называется
      publicName: resolvePublicTargetName(targetStore.targetActorId, name),
      actorId: targetStore.targetActorId,
      flags: targetStore.getTargetFlags(),
    };
  }

  /**
   * Подробности удара для событий урона цели: крит и кто бил.
   *
   * @param critical - удар критом
   * @returns подробности удара
   */
  function buildHitDetails(critical: boolean): DamageHitDetails {
    if (!props.attackerId) {
      return { critical };
    }

    const ignoredResistances = resolveAttackerIgnoredResistances(
      props.attackerId,
    );

    const details = {
      critical,
      sourceId: props.attackerId,
      actionId: rollActionId,
    };

    return ignoredResistances.length > 0
      ? { ...details, ignoredResistances }
      : details;
  }

  /**
   * Параметры броска атаки окна: формула, цель, урон. Собираются один раз, до
   * броска на сервере, — по ним же он потом применяется.
   *
   * @param bonusDiceFormulas - бонусы, зафиксированные до расхода эффектов
   * @returns параметры; урона в них нет, если он катится частями
   */
  function buildAttackParams(
    bonusDiceFormulas: readonly string[],
  ): PerformAttackParams {
    // AC цели для броска попадания; null — цели нет, исход решает мастер
    const attackTargetAc = targetAc.value;

    const attackMod =
      (props.attackModifier ?? 0)
      + bonusValue.value
      + currentConditionalBonuses.value.attackBonus;

    const target = resolveAttackRollTarget(attackTargetAc);

    const attackParams = {
      attackFormula: buildAttackFormula(
        attackMod,
        attackRollMode.value,
        bonusDiceFormulas,
      ),
      attackModifier: attackMod,
      targetAc: attackTargetAc,
      weaponName: props.rollLabel,
      targetName: target.name,
      targetPublicName: target.publicName,
      targetActorId: target.actorId,
      targetFlags: target.flags,
      critThreshold: props.critThreshold,
      attackKind: props.incomingAttackType,
      // Без цели укрывать некого
      cover: attackTargetAc === null ? undefined : appliedCover.value,
      ...attackChatIcon.value,
    };

    if (rollDamageParts.value?.length) {
      return attackParams;
    }

    // Прикрепляем условный бонус урона к формуле урона, если он есть
    const damageBonus = currentConditionalBonuses.value.damageBonus;

    let damageFormula = effectiveFormula.value ?? '';

    if (damageBonus !== 0 && damageFormula) {
      damageFormula += `${damageBonus > 0 ? '+' : ''}${damageBonus}`;
    }

    return {
      ...attackParams,
      damageFormula,
      damageType: resolvedDamageType.value,
    };
  }

  /**
   * Двухэтапная атака: бросок попадания → бросок урона.
   * Делегирует всю логику в performTwoStageAttack из attackUtils.
   *
   * @param attackDice - параметры атаки и выпавшие по ней кубики
   * @param attack - снимок броска: его получает обработчик попадания
   * @returns урон броска, попал ли он и критически ли: попадание и крит уходят
   *   серверу вместе с событием броска — по ним работают части условия «атака
   *   попала» и удвоение костей урона срабатываний. Без цели попадание
   *   неизвестно (`undefined`)
   */
  function performAttackRoll(
    attackDice: AttackDice,
    attack: AttackRollSnapshot | undefined,
  ): { total: number; landed: boolean | undefined; critical: boolean } {
    const { attackFormula, damageFormula: finalDamageFormula } =
      attackDice.params;

    /**
     * Что урон снял с цели: по этому кнопка в карточке чата отменит его и
     * нанесёт заново. Пусто — промах или урон никому не достался
     */
    const appliedDamage: {
      targetId: string;
      result: DamageApplyResult;
      details: DamageHitDetails;
      consequences: AttackHitConsequences;
    }[] = [];

    const attackOutput = performTwoStageAttack(
      attackDice.params,
      createRollReplay(attackDice.rolls),
      (damage, isHealing, critical) => {
        const details = buildHitDetails(critical);

        // Цель до удара: по ней запись узнает, что удар изменил помимо хитов
        // (спасброски от смерти у лежащего на нуле), — отмена вернёт и это
        const targetBefore = findCurrentDndEntity(targetStore.targetActorId);

        const consequences =
          targetBefore && !isHealing
            ? previewDamageConsequences(
                targetBefore,
                damage,
                resolvedDamageType.value,
                details,
              )
            : {};

        const result = readDamageApplyResult(
          targetStore.applyToTarget(
            damage,
            isHealing,
            resolvedDamageType.value,
            details,
          ),
        );

        if (result && targetStore.targetActorId) {
          appliedDamage.push({
            targetId: targetStore.targetActorId,
            result,
            details,
            consequences,
          });
        }

        return result;
      },
    );

    // Урон допишется в карточку этого броска. Окраска — у любого броска
    // атаки, и у промаха тоже: карточка атаки выделена с самого начала.
    // Подписывается карточка атакующим, а не тем, чей токен выделен
    const attackMessageId = chatStore.sendMessage(
      attackFormula,
      'roll',
      attackOutput.attackRoll,
      undefined,
      buildCombatChatOptions(props.attackerId),
    );

    if (isKnownAttackHit(attackOutput.attackResult) && props.onHit) {
      props.onHit(attack);
    }

    // Бросок урона показываем только ПОСЛЕ отображения броска атаки:
    // при включённых 3D-кубиках ждём окончания их анимации, иначе — короткую
    // паузу, чтобы результат d20 успел прочитаться. На промахе урона нет.
    if (attackOutput.damageRoll && finalDamageFormula) {
      const resultingDamageFormula = attackOutput.attackResult.isCriticalHit
        ? doubleDiceInFormula(finalDamageFormula)
        : finalDamageFormula;

      const damageRoll = attackOutput.damageRoll;
      const [applied] = appliedDamage;

      const damageRecord = applied
        ? buildSingleTargetDamageRecord({
            label: props.rollLabel,
            formula: resultingDamageFormula,
            damageType: resolvedDamageType.value,
            ...applied,
            // Бросок по костям: с ним под уроном работают «Половина» и «Крит»
            roll: {
              total: damageRoll.total,
              values: listRolledDiceValues(damageRoll),
            },
          })
        : null;

      // Видимость броска к отложенной отправке урона уже сброшена
      const visibility = readRollVisibility(chatStore);

      void waitForAttackDisplay().then(() => {
        withRollVisibility(chatStore, visibility, () => {
          sendDamageToChat(
            chatStore,
            attackMessageId,
            resultingDamageFormula,
            'roll',
            damageRoll,
            damageRecord,
            props.attackerId,
          );
        });
      });
    }

    return {
      total: attackOutput.damageRoll?.total ?? 0,
      landed: resolveAttackLanded(attackOutput.attackResult),
      critical: attackOutput.attackResult.isCriticalHit,
    };
  }

  /**
   * Ждёт, пока бросок атаки будет показан игроку, прежде чем кидать урон.
   * При включённых 3D-кубиках — до конца анимации, иначе — фиксированную паузу.
   */
  function waitForAttackDisplay(): Promise<void> {
    if (diceRollerStore.enable3dDice && diceRollerStore.isDiceBoxReady) {
      return diceRollerStore.waitForNextAnimation();
    }

    return promiseTimeout(ATTACK_RESULT_DELAY_MS);
  }

  /**
   * Плашка исхода проверки со Сл: «Успех», «Провал» или «Автопровал».
   *
   * @param total - итог броска
   * @returns плашка; нет — у броска нет Сл, исход не известен
   */
  function resolveCheckOutcomeBadge(total: number): ChatBadge | undefined {
    if (props.autoFail) {
      return CHECK_OUTCOME_BADGES.autoFail;
    }

    if (props.targetDc === undefined) {
      return undefined;
    }

    return total >= props.targetDc
      ? CHECK_OUTCOME_BADGES.success
      : CHECK_OUTCOME_BADGES.fail;
  }

  /**
   * Формула обычного броска: лечение, урон без броска атаки или проверка.
   *
   * @param bonusDiceFormulas - бонусные кости проверки
   * @returns формула
   */
  function buildSimpleRollFormula(
    bonusDiceFormulas: readonly string[],
  ): string {
    if (!rollFormula.value) {
      const checkModifier =
        props.modifier
        + bonusValue.value
        + currentConditionalBonuses.value.attackBonus;

      return buildAttackFormula(
        checkModifier,
        attackRollMode.value,
        bonusDiceFormulas,
      );
    }

    // Суммируем введённый бонус пользователя + условный бонус на урон (если это бросок урона)
    // Если это просто "бросок формулы" не связанный с атакой (проверка хар-ки с кастомной формулой),
    // damageBonus будет 0 (т.к. targetKey будет attack.melee, а условия не выполнятся).
    const finalBonus =
      bonusValue.value + currentConditionalBonuses.value.damageBonus;

    const formula = effectiveFormula.value ?? '';

    if (finalBonus === 0) {
      return formula;
    }

    return `${formula}${finalBonus > 0 ? '+' : '-'}${Math.abs(finalBonus)}`;
  }

  /**
   * Обычный бросок: лечение, урон без броска атаки или проверка.
   *
   * @param simpleDice - формула и выпавшее по ней
   * @returns итог броска
   */
  function performSimpleRoll({ formula, rollData }: SimpleDice): number {
    if (!props.isHealing && resolvedDamageType.value) {
      rollData.damageType = resolvedDamageType.value;
    }

    /**
     * Бросок урона. Формулу окну дают только урон и лечение: проверка и
     * спасбросок идут без неё
     */
    const isDamageRoll = Boolean(rollFormula.value) && !props.isHealing;

    /** Что урон снял с цели; нет — урон никому не достался */
    let appliedResult: DamageApplyResult | null = null;

    let rollLabel = props.rollLabel;

    if (!props.isHealing && resolvedDamageType.value) {
      const typeLabel = getShortDamageTypeLabel(resolvedDamageType.value);

      if (typeLabel) {
        rollLabel += ` (${typeLabel})`;
      }
    }

    // Автоприменение урона/лечения к цели (если не делегировано наружу)
    if (
      effectiveFormula.value
      && targetStore.targetActorId
      && !props.skipDamageApplication
    ) {
      const result = readDamageApplyResult(
        targetStore.applyToTarget(
          rollData.total,
          props.isHealing,
          resolvedDamageType.value,
          buildHitDetails(false),
        ),
      );

      if (result && !props.isHealing) {
        const tempAbsorbed = result.tempAbsorbed ?? 0;

        const totalDamage = result.hpBefore - result.hpAfter + tempAbsorbed;

        rollLabel += `${DICE_ROLL_LABELS.damageSuffixPrefix}${resolvePublicTargetName(targetStore.targetActorId, result.actorName)} -${totalDamage} HP`;

        if (tempAbsorbed > 0) {
          rollLabel += `${DICE_ROLL_LABELS.tempAbsorbedPrefix}${tempAbsorbed}${DICE_ROLL_LABELS.tempAbsorbedSuffix}`;
        }

        rollLabel += formatDamageDefenseSuffix(result.defenseOutcome);

        appliedResult = result;
      }
    }

    // Карточка урона без броска атаки: та же строка урона, что в карточке
    // атаки (вид урона и снятые хиты, без цели — брошенное число), а шапкой,
    // которую там даёт бросок атаки, — чем бьют и по кому
    if (isDamageRoll) {
      rollData.block = {
        ...buildDamageChatBlock(
          appliedResult,
          resolvedDamageType.value,
          rollData.total,
        ),
        ...buildActionChatHeader({
          name: props.rollLabel,
          targets: appliedResult
            ? [toChatTarget(targetStore.targetActorId, appliedResult.actorName)]
            : [],
        }),
      };
    }

    if (props.autoFail) {
      rollLabel += DICE_ROLL_LABELS.outcomeAutoFail;
    } else if (props.targetDc !== undefined) {
      if (rollData.total >= props.targetDc) {
        rollLabel += DICE_ROLL_LABELS.outcomeSuccess;
      } else {
        rollLabel += DICE_ROLL_LABELS.outcomeFail;
      }
    }

    // Проверка и спасбросок со Сл — карточкой, как бросок атаки: шапкой что
    // бросали, исход плашкой в строке итога. Текстовая подпись с «✓ Успех»
    // остаётся для всплывающих сообщений и ядра без блоков
    const checkBadge = resolveCheckOutcomeBadge(rollData.total);

    if (!isDamageRoll && checkBadge) {
      rollData.block = { title: props.rollLabel, badge: checkBadge };
    }

    rollData.label = rollLabel;

    // Бросок урона лента выделяет — с целью и без, с известным типом
    // урона и без него
    const messageId = props.skipChatMessage
      ? undefined
      : (chatStore.sendMessage(
          formula,
          'roll',
          rollData,
          undefined,
          isDamageRoll
            ? buildCombatChatOptions(props.attackerId)
            : buildSpeakerChatOptions(props.attackerId),
        ) ?? undefined);

    // Бонусные кости влияют на итог, но не изменяют натуральную оставленную d20.
    if (!rollFormula.value && props.onCheckRoll) {
      const natural = getNaturalD20Roll(rollData);

      props.onCheckRoll({
        total: rollData.total,
        natural,
        modifier: rollData.total - natural,
        ...(messageId ? { messageId } : {}),
      });
    }

    return rollData.total;
  }

  /**
   * Перебрасывает на сервере кости, выпавшие не выше порога («Драчун в
   * таверне»): один раз, новое значение обязательно.
   *
   * @param rollData - бросок части
   * @param rerollAtMost - порог; нет — кости не меняются
   * @returns кости после переброса и сами броски — для отметок в карточке
   */
  async function rerollLowDiceOnServer(
    rollData: DiceRollData,
    rerollAtMost: number | undefined,
  ): Promise<{
    dice: ReturnType<typeof rerollLowDice>;
    rolls: DiceRollData[];
  }> {
    const lowDieSides: number[] = [];

    // Первый проход только узнаёт, какие кости перебрасывать
    rerollLowDice(rollData.total, rollData.dice, rerollAtMost, (sides) => {
      lowDieSides.push(sides);

      return 0;
    });

    const rolls = await Promise.all(
      lowDieSides.map((sides) =>
        rollWindowFormula(`${SINGLE_DIE_PREFIX}${sides}`),
      ),
    );

    const replay = createRollReplay(rolls);

    return {
      dice: rerollLowDice(
        rollData.total,
        rollData.dice,
        rerollAtMost,
        (sides) => replay(`${SINGLE_DIE_PREFIX}${sides}`).total,
      ),
      rolls,
    };
  }

  /**
   * Формула, которой бросается часть: с усилением высших кругов и удвоенными
   * при крите костями. Одна на бросок и показ окна — окно показывает то же,
   * что бросает.
   *
   * @param part - часть урона/лечения
   * @param isCrit - крит (удваивает кубики урон-частей)
   * @returns формула броска части
   */
  function resolvePartRollFormula(
    part: SpellDamagePartInput,
    isCrit: boolean,
  ): string {
    // Усиление высших кругов (ячейка) — к частям, помеченным applySlotScaling
    // (первая урон-часть; у per-target гейт-веток помечена каждая ветка,
    // к цели применяется только одна — двойного усиления нет).
    const scaled =
      part.applySlotScaling
      && hasSpellCast.value
      && props.spellScalingDice
      && props.spellLevel !== undefined
      && selectedSpellLevel.value > props.spellLevel
        ? scaleDamageFormula(
            part.formula,
            props.spellScalingDice,
            props.spellLevel,
            selectedSpellLevel.value,
          )
        : part.formula;

    // Крит удваивает кубики урона — не лечения и не вычета из урона
    return resolveCriticalDamageFormula(scaled, isCrit, part.isHealing);
  }

  /**
   * Катает части ПО ОЧЕРЕДИ (каждая — отдельная 3D-анимация фоном), собирает
   * разбивку и отдаёт её в `onRollParts`. Сам урон в чат не пишет — итоговое
   * сообщение формирует оркестратор (одно сообщение со всеми частями).
   *
   * @param parts - части урона/лечения
   * @param isCrit - крит (удваивает кубики урон-частей)
   * @param attack - снимок броска атаки: по нему разбор считает удар; нет —
   *   частям не предшествовал бросок попадания
   */
  async function rollPartsSequentially(
    parts: SpellDamagePartInput[],
    isCrit: boolean,
    attack?: AttackRollSnapshot,
  ): Promise<void> {
    const rolled: RolledSpellDamagePart[] = [];

    // Разбор целей бросает спасброски: им нужна видимость этого броска
    const visibility = readRollVisibility(chatStore);

    const use3d =
      diceRollerStore.enable3dDice && diceRollerStore.isDiceBoxReady;

    for (const part of parts) {
      const formula = resolvePartRollFormula(part, isCrit);

      // Вычет («−1к8 к урону») роллер читает только с нулём впереди
      const rollData = await rollWindowFormula(toRollerFormula(formula));

      // Анимируем эту часть и ждём её завершения — следующая полетит после
      if (use3d) {
        diceRollerStore.animateRoll({
          formula,
          total: rollData.total,
          dice: rollData.dice,
          details: '',
          label: props.rollLabel,
        });

        await diceRollerStore.waitForNextAnimation();
      }

      // Роллер переброса низких костей не знает — окно перебрасывает само
      const { dice: rerolled, rolls: rerolls } = await rerollLowDiceOnServer(
        rollData,
        part.rerollAtMost,
      );

      // «1 или 2 считайте за 3»: роллер такой записи не знает — кости
      // поднимаются после броска, итог растёт на разницу
      const dice = raiseDiceToMinimum(
        rerolled.amount,
        rerolled.values,
        part.minDie,
      );

      rolled.push({
        amount: dice.amount,
        formula,
        values: dice.values,
        type: part.type,
        types: part.types,
        isHealing: part.isHealing,
        healTemp: part.healTemp,
        target: part.target,
        requiresDamage: part.requiresDamage,
        targetGate: part.targetGate,
        targetTypeGate: part.targetTypeGate,
        targetStatusGate: part.targetStatusGate,
        critical: isCrit,
        ...(part.label ? { label: part.label } : {}),
        ...(part.sneakAttack ? { sneakAttack: true as const } : {}),
        ...(part.targetEffects ? { targetEffects: part.targetEffects } : {}),
        ...(part.attackSave ? { attackSave: part.attackSave } : {}),
        ...(part.minDie ? { minDie: part.minDie } : {}),
        // Что окно поменяло после броска — видно в записи броска в чате
        ...buildDiceNote([...rerolled.adjustments, ...dice.adjustments]),
        ...pickServerRollIds([rollData, ...rerolls]),
      });
    }

    withRollVisibility(chatStore, visibility, () =>
      rollOnRollParts.value?.(rolled, attack),
    );
  }

  /**
   * Многочастный бросок без атаки (спасбросок / автопопадание / лечение):
   * части катаются по очереди, применение — через `onRollParts`. Кости
   * удваивает только урон заклинания «после попадания» по критическому удару
   * (`criticalDamage`).
   *
   * @param parts - части урона/лечения (включая бонус-части эффектов)
   */
  function performPartsRoll(parts: SpellDamagePartInput[]): void {
    runRollAction(rollPartsSequentially(parts, props.criticalDamage === true));
  }

  /**
   * Многочастная атака (заклинание или оружие): бросок попадания → на попадании
   * части катаются ПО ОЧЕРЕДИ (фоном, с удвоением кубиков на крите). На промахе —
   * урона нет. Итоговое сообщение со всеми частями формирует оркестратор.
   *
   * @param attackDice - параметры атаки и выпавший бросок попадания; цели нет —
   *   части катятся без применения, исход решает мастер
   * @param parts - части урона/лечения (включая бонус-части эффектов)
   * @param attack - снимок броска: цели — для сообщения серверу после урона,
   *   израсходованные эффекты — для разбора частей после показа броска
   */
  function performPartsAttackRoll(
    attackDice: AttackDice,
    parts: SpellDamagePartInput[],
    attack: AttackRollSnapshot | undefined,
  ): void {
    const { attackFormula } = attackDice.params;

    // Только бросок попадания (без урона) — получаем hit/crit
    const attackOutput = performTwoStageAttack(
      attackDice.params,
      createRollReplay(attackDice.rolls),
    );

    // Части урона допишутся в карточку этого броска. Окраска — у любого
    // броска атаки, и у промаха тоже; подпись — атакующего
    const chatMessageId =
      chatStore.sendMessage(
        attackFormula,
        'roll',
        attackOutput.attackRoll,
        undefined,
        buildCombatChatOptions(props.attackerId),
      ) ?? undefined;

    if (isKnownAttackHit(attackOutput.attackResult) && props.onHit) {
      props.onHit(attack);
    }

    // На промахе урона нет — и Скрытая атака не тратится
    if (!attackOutput.attackResult.isHit) {
      finishAttackRoll(attack, false);

      return;
    }

    const isCrit = attackOutput.attackResult.isCriticalHit;

    // Кости Скрытой атаки пойдут в урон — лимит хода тратится сейчас, в тике
    // броска: второе окно этого клиента увидит расход до своего броска. Без
    // цели попал ли удар, решает мастер; урон брошен — значит, потрачена
    const sneakAttackPart = parts.find((part) => part.sneakAttack);

    // Ресурс выбранных приёмов («Раздирание разума») тратится вместе с ней
    const sneakAttackOptionIds = (sneakAttackPart?.targetEffects ?? []).map(
      (effect) => effect.id,
    );

    const sneakAttackTurn = sneakAttackPart
      ? props.sneakAttack?.spend(sneakAttackOptionIds)
      : undefined;

    // Сначала показываем бросок атаки, затем по очереди — части урона; сервер
    // узнаёт о броске после урона. За время показа ответ сервера убирает
    // израсходованные эффекты из мира — части разбираются по снимку броска
    runRollAction(
      waitForAttackDisplay()
        .then(() =>
          rollPartsSequentially(
            parts,
            isCrit,
            attack
              ? {
                  ...attack,
                  chatMessageId,
                  sneakAttackTurn,
                  // Попадание известно: после урона по нему предлагается
                  // заклинание «сразу после попадания»
                  landed: resolveAttackLanded(attackOutput.attackResult),
                  ...(sneakAttackOptionIds.length > 0
                    ? { sneakAttackOptionIds }
                    : {}),
                }
              : undefined,
          ),
        )
        .then(() =>
          finishAttackRoll(
            attack,
            resolveAttackLanded(attackOutput.attackResult),
            isCrit,
            sneakAttackPart !== undefined,
          ),
        ),
    );
  }
</script>

<template>
  <UDraggableModal
    v-model:open="isOpen"
    :draggable="false"
    :resizable="false"
    :blocking="true"
    :min-width="380"
    :min-height="280"
    :title="title"
    :z-index="Z_INDEX.MODAL_ELEVATED"
  >
    <template #body>
      <div ref="bodyRoot">
        <!-- Закрытие своего окна спасброска — отказ: сначала подтверждение -->
        <div
          v-if="isConfirmingCancel"
          class="space-y-4"
        >
          <UAlert
            color="warning"
            variant="subtle"
            :icon="DICE_ROLL_LABELS.confirmDeclineIcon"
            :title="DICE_ROLL_LABELS.confirmDeclineTitle"
            :description="confirmCancelText"
          />

          <div class="flex gap-2">
            <UButton
              color="primary"
              size="lg"
              block
              class="flex-1"
              autofocus
              :label="DICE_ROLL_LABELS.confirmDeclineBack"
              @click.left.exact.prevent="returnToRoll"
            />

            <UButton
              color="error"
              variant="soft"
              size="lg"
              block
              class="flex-1"
              :label="DICE_ROLL_LABELS.confirmDeclineAccept"
              @click.left.exact.prevent="confirmCancel"
            />
          </div>
        </div>

        <div
          v-else
          class="space-y-4"
        >
          <!-- Индикатор автопровала -->
          <UAlert
            v-if="autoFail"
            color="error"
            variant="soft"
            icon="tabler:skull"
            :title="DICE_ROLL_LABELS.autoFail"
            :description="DICE_ROLL_LABELS.autoFailHint"
          />

          <!-- Секция каста заклинания -->
          <div
            v-if="hasSpellCast"
            class="space-y-2"
          >
            <span class="text-xs tracking-wider text-muted uppercase">
              {{ DICE_ROLL_LABELS.spellLevel }}
            </span>

            <USelect
              v-model.number="selectedSpellLevel"
              :items="spellLevelItems"
              value-key="value"
              class="w-full"
              :disabled="spellLevelLocked"
              @change="usePactSlot = false"
            />

            <p
              v-if="spellLevelLocked"
              class="text-xs text-dimmed"
            >
              {{ DICE_ROLL_LABELS.spellLevelLocked }}
            </p>

            <!-- Галочка есть только там, где ячейку есть кому списать: у
            существа и у заклинания с зарядами ячеек нет -->
            <UCheckbox
              v-if="onSpellSlotConsume"
              v-model="consumeSpellSlot"
              :label="DICE_ROLL_LABELS.consumeSlot"
            />

            <UCheckbox
              v-if="canUsePactSlot && consumeSpellSlot"
              v-model="usePactSlot"
              :label="DICE_ROLL_LABELS.usePactSlot"
            />

            <div
              v-if="
                spellScalingDice
                && spellLevel !== undefined
                && selectedSpellLevel > spellLevel
              "
              class="rounded border border-primary/20 bg-primary/10 p-2 text-xs text-primary"
            >
              <strong>{{ DICE_ROLL_LABELS.scalingPrefix }}</strong> +{{
                spellScalingDice
              }}
              {{ DICE_ROLL_LABELS.scalingSuffix }}
            </div>
          </div>

          <!-- Выбор типа урона (для заклинаний с damageType: 'choice') -->
          <div
            v-if="isDamageTypeChoice && damageTypeOptions.length > 0"
            class="space-y-2"
          >
            <span class="text-xs tracking-wider text-muted uppercase">
              {{ DICE_ROLL_LABELS.damageType }}
            </span>

            <USelect
              v-model="selectedChoiceDamageType"
              :items="damageTypeOptions"
              value-key="value"
              class="w-full"
            />
          </div>

          <!-- Набор урона «или» у действия существа -->
          <div
            v-if="damageVariantItems.length > 0"
            class="space-y-2"
          >
            <span class="text-xs tracking-wider text-muted uppercase">
              {{ DICE_ROLL_LABELS.damageVariant }}
            </span>

            <USelect
              :model-value="selectedDamageVariantIndex"
              :items="damageVariantItems"
              value-key="value"
              class="w-full"
              @update:model-value="selectDamageVariant"
            />
          </div>

          <!-- Тип урона на выбор у частей (`@dmg.choice(…)`) -->
          <div
            v-for="row in partTypeChoiceRows"
            :key="row.key"
            class="space-y-2"
          >
            <span class="text-xs tracking-wider text-muted uppercase">
              {{ DICE_ROLL_LABELS.damageType }}
            </span>

            <USelect
              :model-value="row.value"
              :items="row.items"
              value-key="value"
              class="w-full"
              @update:model-value="selectPartType(row.key, $event)"
            />
          </div>

          <!-- Выбор перед атакой (вид атаки, хват оружия) — над формулой: от
             него она зависит. Подписи нет: кнопки говорят сами за себя -->
          <div
            v-for="rollSwitch in rollSwitchRows"
            :key="rollSwitch.key"
            class="space-y-1.5"
          >
            <div
              role="group"
              :aria-label="rollSwitch.label"
              class="grid gap-1 rounded-lg bg-elevated p-1"
              :class="rollSwitch.gridClass"
            >
              <UButton
                v-for="option in rollSwitch.options"
                :key="option.value"
                :variant="option.variant"
                :color="option.color"
                :disabled="option.disabled"
                size="md"
                block
                @click.left.exact.prevent="
                  selectRollSwitch(rollSwitch, option.value)
                "
              >
                {{ option.label }}
              </UButton>
            </div>

            <p
              v-if="rollSwitch.hint"
              class="text-center text-xs text-muted"
            >
              {{ rollSwitch.hint }}
            </p>
          </div>

          <!-- Формула (скрыта при skipRoll — самобафф без броска): над ней кто
             бросает и сложность, чтобы заголовок окна оставался коротким -->
          <div
            v-if="!skipRoll"
            class="rounded-lg bg-elevated/50 p-3 text-center"
          >
            <div
              v-if="hasRollContext"
              class="mb-2 flex items-center justify-between gap-2 border-b border-default/50 pb-2"
            >
              <span
                v-if="actorName"
                class="flex min-w-0 items-center gap-1.5 text-sm font-medium text-highlighted"
              >
                <UIcon
                  :name="DICE_ROLL_ACTOR_ICON"
                  class="size-4 shrink-0 text-muted"
                />

                <span class="truncate">{{ actorName }}</span>
              </span>

              <UBadge
                v-if="targetDc !== undefined"
                color="primary"
                variant="soft"
                size="md"
                class="ml-auto shrink-0"
              >
                {{ DICE_ROLL_LABELS.targetDcPrefix }}{{ targetDc }}
              </UBadge>
            </div>

            <span class="text-xs tracking-wider text-muted uppercase">
              {{ DICE_ROLL_LABELS.formula }}
            </span>

            <div class="mt-1 font-mono text-lg font-bold text-highlighted">
              {{ displayFormula }}
              <span
                v-if="bonusValue !== 0"
                class="text-primary"
              >
                {{
                  bonusValue >= 0
                    ? `+ ${bonusValue}`
                    : `− ${Math.abs(bonusValue)}`
                }}
              </span>
            </div>

            <p
              v-if="modifierNote"
              class="mt-1 text-sm text-muted"
            >
              {{ modifierNote }}
            </p>
          </div>

          <!-- Бонус одной строкой (скрыт при skipRoll — самобафф без броска) -->
          <div
            v-if="!skipRoll"
            class="flex items-center justify-between gap-3"
          >
            <span class="text-sm text-toned">{{
              DICE_ROLL_LABELS.extraBonus
            }}</span>

            <UInput
              :model-value="bonusValue"
              type="number"
              size="sm"
              class="w-24 shrink-0"
              placeholder="0"
              @update:model-value="bonusValue = Number($event)"
            />
          </div>

          <!-- Режим броска (атаки с целью, серия атак снарядов, стандартные d20
             проверки); при skipRoll броска нет — секцию скрываем -->
          <div
            v-if="showRollModeSection"
            class="space-y-2"
          >
            <span class="text-xs tracking-wider text-muted uppercase">
              {{ DICE_ROLL_LABELS.rollMode }}
            </span>

            <div class="grid grid-cols-3 gap-2">
              <UButton
                variant="soft"
                :color="attackRollMode === 'normal' ? 'primary' : 'neutral'"
                size="md"
                block
                @click.left.exact.prevent="chooseRollMode('normal')"
              >
                {{ DICE_ROLL_LABELS.rollModeNormal }}
              </UButton>

              <UButton
                variant="soft"
                :color="attackRollMode === 'advantage' ? 'success' : 'neutral'"
                size="md"
                block
                @click.left.exact.prevent="chooseRollMode('advantage')"
              >
                <UIcon
                  name="tabler:arrow-big-up-filled"
                  class="mr-1 h-4 w-4"
                />
                {{ DICE_ROLL_LABELS.rollModeAdvantage }}
              </UButton>

              <UButton
                variant="soft"
                :color="attackRollMode === 'disadvantage' ? 'error' : 'neutral'"
                size="md"
                block
                @click.left.exact.prevent="chooseRollMode('disadvantage')"
              >
                <UIcon
                  name="tabler:arrow-big-down-filled"
                  class="mr-1 h-4 w-4"
                />
                {{ DICE_ROLL_LABELS.rollModeDisadvantage }}
              </UButton>
            </div>

            <ul
              v-if="rollModeReasonLines.length > 0"
              class="space-y-1 rounded-md bg-elevated px-2.5 py-2"
            >
              <li
                v-for="line in rollModeReasonLines"
                :key="line.kind"
                class="flex items-start gap-2 text-sm text-toned"
              >
                <UIcon
                  :name="line.icon"
                  class="mt-0.5 h-4 w-4 shrink-0"
                  :class="line.tone"
                />

                <span>
                  <span
                    class="font-medium"
                    :class="line.tone"
                  >
                    {{ line.heading }}
                  </span>
                  {{ line.text }}
                </span>
              </li>
            </ul>

            <!-- Скрытая атака: плашка состояния и приёмы Хитрого удара -->
            <SneakAttackRollPanel
              v-if="showSneakAttackPanel"
              :state="sneakAttackPanelState"
              :dice-label="sneakAttackDiceLabel"
              :source-name="sneakAttackSourceName"
              :double-save-label="sneakAttackDoubleSaveLabel"
              :options="sneakAttackOptionRows"
              :cunning-strike-limit="sneakAttackCunningStrikeLimit"
              @update:applied="setSneakAttackApplied"
              @toggle-option="toggleSneakAttackOption"
            />
          </div>

          <CoverRollPanel
            v-if="showCoverSection"
            v-model="coverChoice"
            :detected-text="coverPanelText"
          />

          <!-- Разделитель -->
          <div
            v-if="!skipRoll"
            class="border-t border-muted"
          />

          <!-- Кто увидит (нет броска при skipRoll — секция не нужна) -->
          <div
            v-if="!skipRoll"
            class="space-y-2"
          >
            <span class="text-xs tracking-wider text-muted uppercase">
              {{ DICE_ROLL_LABELS.visibility }}
            </span>

            <div class="grid grid-cols-3 gap-2">
              <UButton
                variant="soft"
                :color="rollType === 'public' ? 'primary' : 'neutral'"
                size="md"
                block
                @click.left.exact.prevent="rollType = 'public'"
              >
                <UIcon
                  name="tabler:users"
                  class="mr-1 h-4 w-4"
                />
                {{ DICE_ROLL_LABELS.visibilityAll }}
              </UButton>

              <UButton
                variant="soft"
                :color="rollType === 'gm' ? 'primary' : 'neutral'"
                size="md"
                block
                @click.left.exact.prevent="rollType = 'gm'"
              >
                <UIcon
                  name="tabler:shield"
                  class="mr-1 h-4 w-4"
                />
                {{ DICE_ROLL_LABELS.visibilityGm }}
              </UButton>

              <UButton
                variant="soft"
                :color="rollType === 'private' ? 'warning' : 'neutral'"
                size="md"
                block
                @click.left.exact.prevent="rollType = 'private'"
              >
                <UIcon
                  name="tabler:eye-off"
                  class="mr-1 h-4 w-4"
                />
                {{ DICE_ROLL_LABELS.visibilityPrivate }}
              </UButton>
            </div>
          </div>

          <!-- Почему бросок не пошёл: окно осталось открытым, причина — здесь -->
          <UAlert
            v-if="refusal"
            color="warning"
            variant="subtle"
            :icon="DICE_ROLL_REFUSAL_ICON"
            :title="refusal.title"
            :description="refusal.description"
          />

          <!-- Кнопка броска; у броска по чужому запросу рядом — отказ иконкой -->
          <div class="flex gap-2">
            <UButton
              color="primary"
              size="lg"
              block
              class="flex-1"
              :disabled="hasRolled"
              @click.left.exact.prevent="performRoll"
            >
              <UIcon
                name="tabler:dice-filled"
                class="mr-2 h-5 w-5"
              />
              {{ rollButtonText }}
            </UButton>

            <UTooltip
              v-if="onDecline"
              :text="DICE_ROLL_LABELS.declineRequest"
            >
              <UButton
                color="neutral"
                variant="soft"
                size="lg"
                :icon="DICE_ROLL_LABELS.declineRequestIcon"
                :label="DICE_ROLL_LABELS.declineShort"
                :aria-label="DICE_ROLL_LABELS.declineRequest"
                :disabled="hasRolled"
                @click.left.exact.prevent="declineRequest"
              />
            </UTooltip>
          </div>

          <!-- Исход без броска: «тут точно успех» или «тут точно провал» -->
          <div
            v-if="allowForcedOutcome"
            class="flex gap-2"
          >
            <UButton
              color="success"
              variant="soft"
              size="md"
              block
              class="flex-1"
              :icon="DICE_ROLL_LABELS.forceSuccessIcon"
              :title="DICE_ROLL_LABELS.forceHint"
              :disabled="hasRolled"
              @click.left.exact.prevent="forceOutcome('success')"
            >
              {{ DICE_ROLL_LABELS.forceSuccess }}
            </UButton>

            <UButton
              color="error"
              variant="soft"
              size="md"
              block
              class="flex-1"
              :icon="DICE_ROLL_LABELS.forceFailureIcon"
              :title="DICE_ROLL_LABELS.forceHint"
              :disabled="hasRolled"
              @click.left.exact.prevent="forceOutcome('failure')"
            >
              {{ DICE_ROLL_LABELS.forceFailure }}
            </UButton>
          </div>

          <!-- Согласная цель: спасбросок не бросается вовсе -->
          <UButton
            v-if="allowWilling"
            color="neutral"
            variant="soft"
            size="md"
            block
            :disabled="hasRolled"
            :title="DICE_ROLL_LABELS.willingHint"
            @click.left.exact.prevent="acceptWillingly"
          >
            <UIcon
              name="tabler:hand-stop"
              class="mr-2 h-4 w-4"
            />
            {{ DICE_ROLL_LABELS.willing }}
          </UButton>
        </div>
      </div>
    </template>
  </UDraggableModal>
</template>
