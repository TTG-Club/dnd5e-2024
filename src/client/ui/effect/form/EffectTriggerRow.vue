<!--
  Строка списка «Срабатывания»: когда → спасбросок → что сделать → сколько раз.
  Что доступно, решает движок по месту окна: события — `layout.triggerEvents`,
  действия — `listTriggerActionTypes`, Сл формулой — `triggerEventAcceptsDamageDc`.
-->
<script setup lang="ts">
  // Корневой вход `@nuxt/ui` типов компонентов не отдаёт — берём из подпути
  import type { DropdownMenuItem } from '@nuxt/ui/components/DropdownMenu.vue';
  import type { WritableComputedRef } from 'vue';

  import type {
    AbilityType,
    EffectFormLayout,
    EffectPay,
    EffectTrigger,
    EffectTriggerAction,
    EffectTriggerActionGate,
    EffectTriggerAreaTarget,
    EffectTriggerAttackRole,
    EffectTriggerBranchFields,
    EffectTriggerChoice,
    EffectTriggerChooser,
    EffectTriggerEvent,
    EffectTriggerLimitPeriod,
    EffectTriggerRecipient,
    EffectTriggerRestType,
    EffectTriggerSaveMode,
    EffectTriggerTurnOwner,
    EffectUseArea,
  } from '@vtt/shared/system/dnd.js';

  import type { EffectUseAreaChoice } from '../constants';
  import type {
    EffectTriggerDamageGateChoice,
    EffectTriggerSaveModeChoice,
  } from '../effectFormOptions';

  import { computed, ref } from 'vue';

  import {
    ABILITY_OPTIONS,
    AREA_TRIGGER_RECIPIENT,
    CHOICE_TRIGGER_RECIPIENT,
    createDefaultEffectSave,
    DEFAULT_EFFECT_SAVE_ABILITY,
    DEFAULT_TRIGGER_AREA_RADIUS,
    DEFAULT_TRIGGER_AREA_TARGET,
    DEFAULT_TRIGGER_ATTACK_ROLE,
    DEFAULT_TRIGGER_CHANCE_PERCENT,
    DEFAULT_TRIGGER_CHOICE_COUNT,
    DEFAULT_TRIGGER_CHOICE_RADIUS,
    DEFAULT_TRIGGER_CHOOSER,
    DEFAULT_TRIGGER_RECIPIENT,
    DEFAULT_TRIGGER_REST_TYPE,
    DEFAULT_TRIGGER_TURN_OWNER,
    EVENT_DAMAGE_TOKEN,
    fitActionToEvent,
    isTurnTriggerEvent,
    layoutAcceptsSourceSaveDc,
    listTriggerActionTypes,
    MAX_EFFECT_USE_AREA_SIZE,
    MAX_TRIGGER_CHANCE_PERCENT,
    MAX_TRIGGER_CHOICE_COUNT,
    MAX_TRIGGER_PATH_FEET,
    MIN_TRIGGER_CHANCE_PERCENT,
    MIN_TRIGGER_CHOICE_COUNT,
    MIN_TRIGGER_LIMIT_MAX,
    normalizeAltAbilities,
    replaceTriggerVariant,
    resolveTriggerActionGate,
    resolveTriggerVariant,
    RULES_FEET_PER_CELL,
    triggerEventAcceptsDamageDc,
    triggerEventHasConditionKey,
    triggerEventHasPathFeet,
    triggerEventHasRestType,
    triggerEventHasRole,
    useAreaHasWidth,
  } from '@vtt/shared/system/dnd.js';

  import { useWorldDistance } from '../../../composables/worldDistance';
  import { SCROLLABLE_DROPDOWN_UI } from '../../actor/constants';
  import FieldHint from '../../actor/FieldHint.vue';
  import WorldDistanceInput from '../../actor/WorldDistanceInput.vue';
  import {
    DEFAULT_USE_AREA_SIZE,
    EFFECT_ACTIVATION_EXTRA_LABELS,
    EFFECT_AURA_RADIUS_STEP,
    EFFECT_SOURCE_DC_LABELS,
    EFFECT_TRIGGER_TEMPLATE_OPTIONS,
    NO_USE_AREA,
  } from '../constants';
  import {
    ANY_CONDITION_KEY,
    buildConditionItemsWithAny,
    buildTriggerRecipientOptions,
    createTriggerAction,
    DEFAULT_TRIGGER_LIMIT_PERIOD,
    EFFECT_TRIGGER_AREA_TARGET_OPTIONS,
    EFFECT_TRIGGER_CHOOSER_OPTIONS,
    EFFECT_TRIGGER_DAMAGE_GATE_OPTIONS,
    EFFECT_TRIGGER_GATE_OPTIONS,
    EFFECT_TRIGGER_PERIOD_OPTIONS,
    EFFECT_TRIGGER_REST_OPTIONS,
    EFFECT_TRIGGER_ROLE_OPTIONS,
    EFFECT_TRIGGER_SAVE_MODE_OPTIONS,
    triggerEventHasRecipientChoice,
  } from '../effectFormOptions';
  import { EFFECT_PAY_FIELD_LABELS } from '../payLabels';
  import {
    EFFECT_TRIGGER_ACTION_ICONS,
    EFFECT_TRIGGER_ACTION_LABELS,
    EFFECT_TRIGGER_AREA_LABELS,
    EFFECT_TRIGGER_CHOICE_LABELS,
    EFFECT_TRIGGER_DAMAGE_HALF_GATE,
    EFFECT_TRIGGER_EVENT_LABELS,
    EFFECT_TRIGGER_NORMAL_SAVE_MODE,
    EFFECT_TRIGGER_ROW_LABELS,
    EFFECT_TRIGGER_SECTION_ICONS,
    EFFECT_TRIGGER_SECTION_LABELS,
    EFFECT_TRIGGER_TURN_OWNER_LABELS,
    EFFECT_TRIGGER_VARIANT_LABELS,
  } from '../triggerLabels';
  import EffectActionCostFields from './EffectActionCostFields.vue';
  import EffectPayFields from './EffectPayFields.vue';
  import EffectTriggerActionFields from './EffectTriggerActionFields.vue';
  import EffectTriggerConditionPicker from './EffectTriggerConditionPicker.vue';
  import EffectTriggerSection from './EffectTriggerSection.vue';
  import EffectTriggerVariantsSection from './EffectTriggerVariantsSection.vue';
  import SaveDcField from './SaveDcField.vue';

  const props = defineProps<{
    /** Раскладка окна */
    layout: EffectFormLayout;
    /** Сл источника для «Авто», если окно её знает */
    sourceSaveDc?: number;
    /** Отметки, которые ставят срабатывания эффекта */
    knownTags: readonly string[];
  }>();

  const { localizeLabel } = useWorldDistance();

  /** Строка списка: окно заменяет её целиком при каждой правке */
  const trigger = defineModel<EffectTrigger>('trigger', { required: true });

  /**
   * События в выборе: доступные здесь и то, что уже стоит (неработающее
   * покажет плашка окна).
   */
  const eventItems = computed(() =>
    [...new Set([...props.layout.triggerEvents, trigger.value.event])].map(
      (triggerEvent) => ({
        value: triggerEvent,
        label: EFFECT_TRIGGER_EVENT_LABELS[triggerEvent] ?? triggerEvent,
      }),
    ),
  );

  /** Чей ход в выборе: доступные здесь и то, что уже стоит в данных */
  const turnOwnerItems = computed(() =>
    [
      ...new Set([
        ...props.layout.triggerTurnOwners,
        trigger.value.turnOf ?? DEFAULT_TRIGGER_TURN_OWNER,
      ]),
    ].map((owner) => ({
      value: owner,
      label: EFFECT_TRIGGER_TURN_OWNER_LABELS[owner],
    })),
  );

  const showsTurnOwner = computed(
    () =>
      isTurnTriggerEvent(trigger.value.event)
      && turnOwnerItems.value.length > 1,
  );

  const acceptsDcFormula = computed(() =>
    triggerEventAcceptsDamageDc(trigger.value.event),
  );

  const hasOtherParty = computed(() =>
    triggerEventHasRecipientChoice(trigger.value.event),
  );

  const showsRole = computed(() => triggerEventHasRole(trigger.value.event));

  const showsRestType = computed(() =>
    triggerEventHasRestType(trigger.value.event),
  );

  const showsPathFeet = computed(() =>
    triggerEventHasPathFeet(trigger.value.event),
  );

  const isAreaRecipient = computed(
    () => trigger.value.recipient === AREA_TRIGGER_RECIPIENT,
  );

  const isChoiceRecipient = computed(
    () => trigger.value.recipient === CHOICE_TRIGGER_RECIPIENT,
  );

  const recipientItems = computed(() =>
    buildTriggerRecipientOptions(trigger.value),
  );

  const acceptsSourceSaveDc = computed(() =>
    layoutAcceptsSourceSaveDc(props.layout),
  );

  const allowedActions = computed(() =>
    listTriggerActionTypes(props.layout, trigger.value.event),
  );

  /**
   * Заменяет строку целиком.
   *
   * @param patch - изменённые поля
   */
  function update(patch: Partial<EffectTrigger>): void {
    trigger.value = { ...trigger.value, ...patch };
  }

  /**
   * Действие без гейта и «половины»: без спасброска исход не выбирается.
   *
   * @param action - действие
   * @returns действие без привязки к спасброску
   */
  function withoutGate(action: EffectTriggerAction): EffectTriggerAction {
    const { on: _gate, ...rest } = action;

    if (rest.type === 'damage') {
      const { halfOnSave: _half, ...damage } = rest;

      return damage;
    }

    return rest;
  }

  const event = computed({
    get: () => trigger.value.event,
    set: (next: EffectTriggerEvent) => {
      const { save } = trigger.value;

      update({
        event: next,
        role: triggerEventHasRole(next)
          ? (trigger.value.role ?? DEFAULT_TRIGGER_ATTACK_ROLE)
          : undefined,
        turnOf: isTurnTriggerEvent(next) ? trigger.value.turnOf : undefined,
        restType: triggerEventHasRestType(next)
          ? trigger.value.restType
          : undefined,
        conditionKey: triggerEventHasConditionKey(next)
          ? trigger.value.conditionKey
          : undefined,
        everyFeet: triggerEventHasPathFeet(next)
          ? trigger.value.everyFeet
          : undefined,
        recipient: buildTriggerRecipientOptions({
          ...trigger.value,
          event: next,
        })
          .map((option) => option.value)
          .find((recipientValue) => recipientValue === trigger.value.recipient),
        area: triggerEventHasRecipientChoice(next)
          ? trigger.value.area
          : undefined,
        save: save ? withEventDcFormula(save, next) : undefined,
        actions: listActionsForEvent(trigger.value.actions, next),
        variants: trigger.value.variants?.map((variant) => ({
          ...variant,
          save: variant.save
            ? withEventDcFormula(variant.save, next)
            : undefined,
          actions: listActionsForEvent(variant.actions, next),
        })),
      });
    },
  });

  /**
   * Действия, которые бывают на новом событии: остальные уходят, а сдвиг зоны,
   * невозможный на нём, возвращается к виду по умолчанию.
   *
   * @param actions - действия строки или варианта
   * @param nextEvent - новое событие
   * @returns действия для события
   */
  function listActionsForEvent(
    actions: readonly EffectTriggerAction[],
    nextEvent: EffectTriggerEvent,
  ): EffectTriggerAction[] {
    const allowedTypes = listTriggerActionTypes(props.layout, nextEvent);

    return actions
      .filter((action) => allowedTypes.includes(action.type))
      .map((action) => fitActionToEvent(action, nextEvent));
  }

  /**
   * Спасбросок без формулы Сл, если она читает урон события, а новое событие
   * урона не несёт: формула по владельцу работает у любого события.
   *
   * @param save - спасбросок строки
   * @param nextEvent - новое событие
   * @returns спасбросок для события
   */
  function withEventDcFormula(
    save: NonNullable<EffectTrigger['save']>,
    nextEvent: EffectTriggerEvent,
  ): NonNullable<EffectTrigger['save']> {
    const { dcFormula, ...rest } = save;

    return triggerEventAcceptsDamageDc(nextEvent)
      || !dcFormula?.includes(EVENT_DAMAGE_TOKEN)
      ? save
      : rest;
  }

  // Получатель по умолчанию в данных не пишется
  const recipient = computed({
    get: () => trigger.value.recipient ?? DEFAULT_TRIGGER_RECIPIENT,
    set: (next: EffectTriggerRecipient) =>
      update({
        recipient: next === DEFAULT_TRIGGER_RECIPIENT ? undefined : next,
        // «Всем в радиусе» появляется с радиусом по умолчанию
        area:
          next === AREA_TRIGGER_RECIPIENT
            ? (trigger.value.area ?? { radius: DEFAULT_TRIGGER_AREA_RADIUS })
            : undefined,
        // «Выбранным» — с радиусом и одной целью
        choice:
          next === CHOICE_TRIGGER_RECIPIENT
            ? (trigger.value.choice ?? {
                radius: DEFAULT_TRIGGER_CHOICE_RADIUS,
              })
            : undefined,
      }),
  });

  /**
   * Меняет поле блока «по выбору», не теряя остальных.
   *
   * @param patch - изменённые поля блока
   */
  function updateChoice(patch: Partial<EffectTriggerChoice>): void {
    update({
      choice: {
        radius: DEFAULT_TRIGGER_CHOICE_RADIUS,
        ...trigger.value.choice,
        ...patch,
      },
    });
  }

  const choiceRadius = computed({
    get: () => trigger.value.choice?.radius ?? DEFAULT_TRIGGER_CHOICE_RADIUS,
    set: (radius: number | null) => {
      if (radius !== null) {
        updateChoice({ radius });
      }
    },
  });

  const choiceTarget = computed({
    get: () => trigger.value.choice?.target ?? DEFAULT_TRIGGER_AREA_TARGET,
    set: (target: EffectTriggerAreaTarget) =>
      updateChoice({
        target: target === DEFAULT_TRIGGER_AREA_TARGET ? undefined : target,
      }),
  });

  const choiceCount = computed({
    get: () => trigger.value.choice?.count ?? DEFAULT_TRIGGER_CHOICE_COUNT,
    set: (count: number | null) => {
      if (count !== null) {
        updateChoice({ count });
      }
    },
  });

  const choiceChooser = computed({
    get: () => trigger.value.choice?.chooser ?? DEFAULT_TRIGGER_CHOOSER,
    set: (chooser: EffectTriggerChooser) =>
      updateChoice({
        chooser: chooser === DEFAULT_TRIGGER_CHOOSER ? undefined : chooser,
      }),
  });

  const choiceOptional = computed({
    get: () => trigger.value.choice?.optional === true,
    set: (optional: boolean) =>
      updateChoice({ optional: optional ? true : undefined }),
  });

  const choiceCondition = computed({
    get: () => trigger.value.choice?.condition,
    set: (condition: string | undefined) =>
      updateChoice({ condition: condition?.trim() || undefined }),
  });

  const areaRadius = computed({
    get: () => trigger.value.area?.radius ?? DEFAULT_TRIGGER_AREA_RADIUS,
    set: (radius: number | null) => {
      if (radius !== null) {
        update({ area: { ...trigger.value.area, radius } });
      }
    },
  });

  const areaTarget = computed({
    get: () => trigger.value.area?.target ?? DEFAULT_TRIGGER_AREA_TARGET,
    set: (target: EffectTriggerAreaTarget) =>
      update({
        area: {
          ...trigger.value.area,
          radius: trigger.value.area?.radius ?? DEFAULT_TRIGGER_AREA_RADIUS,
          target: target === DEFAULT_TRIGGER_AREA_TARGET ? undefined : target,
        },
      }),
  });

  /** Ширина шаблона — только у линии */
  const templateHasWidth = computed(() =>
    useAreaHasWidth(trigger.value.area?.template?.shape),
  );

  /** Шаблон ставит нажавший кнопку — он есть только у события «При действии» */
  const acceptsAreaTemplate = computed(
    () => trigger.value.event === 'activate',
  );

  /**
   * Записывает шаблон области получателей.
   *
   * @param template - шаблон; нет — получатели по радиусу от носителя
   */
  function updateAreaTemplate(template: EffectUseArea | undefined): void {
    update({
      area: {
        ...trigger.value.area,
        radius: trigger.value.area?.radius ?? DEFAULT_TRIGGER_AREA_RADIUS,
        template,
      },
    });
  }

  // Шаблон вместо радиуса: «нет» — радиус от фишки носителя
  const areaTemplateShape = computed({
    get: () => trigger.value.area?.template?.shape ?? NO_USE_AREA,
    set: (shape: EffectUseAreaChoice) => {
      updateAreaTemplate(
        shape === NO_USE_AREA
          ? undefined
          : {
              ...trigger.value.area?.template,
              shape,
              size: trigger.value.area?.template?.size ?? DEFAULT_USE_AREA_SIZE,
            },
      );
    },
  });

  const areaTemplateSize = computed({
    get: () => trigger.value.area?.template?.size ?? DEFAULT_USE_AREA_SIZE,
    set: (size: number | null) => {
      const template = trigger.value.area?.template;

      if (template && size !== null) {
        updateAreaTemplate({ ...template, size });
      }
    },
  });

  const areaTemplateWidth = computed({
    get: () => trigger.value.area?.template?.width ?? null,
    set: (width: number | null) => {
      const template = trigger.value.area?.template;

      if (template) {
        updateAreaTemplate({ ...template, width: width ?? undefined });
      }
    },
  });

  /** Какой вариант срабатывания «на выбор» правится в окне */
  const selectedVariant = ref(0);

  /** Номер правимого варианта в пределах списка */
  const activeVariantIndex = computed(() =>
    Math.min(
      selectedVariant.value,
      Math.max(0, (trigger.value.variants?.length ?? 0) - 1),
    ),
  );

  /** Правимый вариант; нет вариантов — `undefined` */
  const activeVariant = computed(() =>
    trigger.value.variants?.at(activeVariantIndex.value),
  );

  /**
   * Спасбросок, действия и цена, которые правят поля окна: у срабатывания с
   * вариантами — выбранного варианта, иначе — самого срабатывания. Поля те
   * же: вариант исполняется как обычное срабатывание.
   */
  const branch = computed<EffectTriggerBranchFields>(
    () => activeVariant.value ?? trigger.value,
  );

  /** Правимая ветка как срабатывание: по ней считаются исходы действий */
  const branchTrigger = computed<EffectTrigger>(() =>
    activeVariant.value
      ? resolveTriggerVariant(trigger.value, activeVariant.value)
      : trigger.value,
  );

  /**
   * Меняет спасбросок, действия или цену правимой ветки.
   *
   * @param patch - изменённые поля
   */
  function updateBranch(patch: Partial<EffectTriggerBranchFields>): void {
    const variant = activeVariant.value;

    if (variant) {
      trigger.value = replaceTriggerVariant(
        trigger.value,
        activeVariantIndex.value,
        { ...variant, ...patch },
      );

      return;
    }

    update(patch);
  }

  /** Подпись правимого варианта в заголовках разделов */
  const branchTitleSuffix = computed(() =>
    activeVariant.value
      ? `${EFFECT_TRIGGER_VARIANT_LABELS.titleJoiner}«${activeVariant.value.label}»`
      : '',
  );

  /** Заголовок раздела спасброска: у срабатывания с вариантами — чей он */
  const saveSectionTitle = computed(
    () => `${EFFECT_TRIGGER_ROW_LABELS.saveToggle}${branchTitleSuffix.value}`,
  );

  /** Заголовок раздела действий: у срабатывания с вариантами — чьи они */
  const actionsSectionTitle = computed(
    () => `${EFFECT_TRIGGER_ROW_LABELS.actionsTitle}${branchTitleSuffix.value}`,
  );

  const dcFormula = computed({
    get: () => branch.value.save?.dcFormula,
    set: (formula: string | undefined) => {
      if (branch.value.save) {
        updateBranch({ save: { ...branch.value.save, dcFormula: formula } });
      }
    },
  });

  const condition = computed({
    get: () => trigger.value.condition,
    set: (next: string | undefined) => update({ condition: next }),
  });

  const role = computed({
    get: () => trigger.value.role ?? DEFAULT_TRIGGER_ATTACK_ROLE,
    set: (next: EffectTriggerAttackRole) => update({ role: next }),
  });

  // Долгий отдых — значение по умолчанию: в данных он не пишется
  const restType = computed({
    get: () => trigger.value.restType ?? DEFAULT_TRIGGER_REST_TYPE,
    set: (next: EffectTriggerRestType) =>
      update({
        restType: next === DEFAULT_TRIGGER_REST_TYPE ? undefined : next,
      }),
  });

  // Пусто — один раз за перемещение: в данных шага нет
  const everyFeet = computed({
    get: () => trigger.value.everyFeet ?? null,
    set: (feet: number | null) =>
      update({ everyFeet: feet === null || feet <= 0 ? undefined : feet }),
  });

  /** Пустой шаг пути — «раз за путь» */
  function clearEveryFeet(): void {
    everyFeet.value = null;
  }

  // Обычный спасбросок в данных не пишется
  const saveMode = computed({
    get: (): EffectTriggerSaveModeChoice =>
      branch.value.save?.mode ?? EFFECT_TRIGGER_NORMAL_SAVE_MODE,
    set: (next: EffectTriggerSaveModeChoice) => {
      if (!branch.value.save) {
        return;
      }

      const { mode: _mode, ...rest } = branch.value.save;

      updateBranch({
        save:
          next === EFFECT_TRIGGER_NORMAL_SAVE_MODE
            ? rest
            : { ...rest, mode: next },
      });
    },
  });

  // Ход носителя — значение по умолчанию: в данных он не пишется
  const turnOf = computed({
    get: () => trigger.value.turnOf ?? DEFAULT_TRIGGER_TURN_OWNER,
    set: (next: EffectTriggerTurnOwner) =>
      update({
        turnOf: next === DEFAULT_TRIGGER_TURN_OWNER ? undefined : next,
      }),
  });

  const hasSave = computed({
    get: () => branch.value.save !== undefined,
    set: (enabled: boolean) => {
      updateBranch(
        enabled
          ? { save: createDefaultEffectSave(props.layout) }
          : {
              save: undefined,
              // Без спасброска «при успехе» не наступило бы никогда
              actions: branch.value.actions.map(withoutGate),
            },
      );
    },
  });

  const saveAbility = computed({
    get: () => branch.value.save?.ability ?? DEFAULT_EFFECT_SAVE_ABILITY,
    set: (ability: AbilityType) => {
      if (branch.value.save) {
        updateBranch({ save: { ...branch.value.save, ability } });
      }
    },
  });

  // Ещё характеристики на выбор бросающего: «спасбросок Силы или Ловкости»
  const saveAltAbilities = computed({
    get: () => branch.value.save?.altAbilities ?? [],
    set: (abilities: AbilityType[]) => {
      if (branch.value.save) {
        updateBranch({
          save: {
            ...branch.value.save,
            altAbilities: normalizeAltAbilities(saveAbility.value, abilities),
          },
        });
      }
    },
  });

  const saveDc = computed({
    get: () => branch.value.save?.dc ?? props.layout.minSaveDc,
    set: (dc: number) => {
      if (branch.value.save) {
        updateBranch({ save: { ...branch.value.save, dc } });
      }
    },
  });

  /**
   * Заменяет действие.
   *
   * @param index - номер действия
   * @param action - новое действие
   */
  function updateAction(index: number, action: EffectTriggerAction): void {
    updateBranch({
      actions: branch.value.actions.map((entry, entryIndex) =>
        entryIndex === index ? action : entry,
      ),
    });
  }

  /**
   * Убирает действие.
   *
   * @param index - номер действия
   */
  function removeAction(index: number): void {
    updateBranch({
      actions: branch.value.actions.filter(
        (_action, entryIndex) => entryIndex !== index,
      ),
    });
  }

  const addActionItems = computed<DropdownMenuItem[]>(() =>
    allowedActions.value.map((type) => ({
      label: EFFECT_TRIGGER_ACTION_LABELS[type],
      icon: EFFECT_TRIGGER_ACTION_ICONS[type],
      onSelect: () =>
        updateBranch({
          actions: [...branch.value.actions, createTriggerAction(type)],
        }),
    })),
  );

  /**
   * Исход действия для выбора.
   *
   * @param action - действие
   * @returns гейт
   */
  function gateOf(action: EffectTriggerAction): EffectTriggerActionGate {
    return resolveTriggerActionGate(branchTrigger.value, action);
  }

  /**
   * Исход урона для выбора: «успех — половина» — отдельный вариант.
   *
   * @param action - действие урона
   * @returns вариант
   */
  function damageGateOf(
    action: EffectTriggerAction,
  ): EffectTriggerDamageGateChoice {
    return action.type === 'damage' && action.halfOnSave
      ? EFFECT_TRIGGER_DAMAGE_HALF_GATE
      : gateOf(action);
  }

  /**
   * Меняет исход действия.
   *
   * @param index - номер действия
   * @param choice - выбранный исход
   */
  function selectGate(
    index: number,
    choice: EffectTriggerDamageGateChoice,
  ): void {
    const action = withoutGate(branch.value.actions[index]);

    if (choice === EFFECT_TRIGGER_DAMAGE_HALF_GATE) {
      if (action.type === 'damage') {
        updateAction(index, { ...action, on: 'always', halfOnSave: true });
      }

      return;
    }

    updateAction(index, { ...action, on: choice });
  }

  const hasLimit = computed({
    get: () => trigger.value.limit !== undefined,
    set: (enabled: boolean) =>
      update({
        limit: enabled
          ? { max: MIN_TRIGGER_LIMIT_MAX, per: DEFAULT_TRIGGER_LIMIT_PERIOD }
          : undefined,
      }),
  });

  /** Шанс: выключен — поля нет вовсе, а не сто процентов */
  const hasChance = computed({
    get: () => trigger.value.chancePercent !== undefined,
    set: (enabled: boolean) =>
      update({
        chancePercent: enabled ? DEFAULT_TRIGGER_CHANCE_PERCENT : undefined,
      }),
  });

  const chancePercent = computed({
    get: () => trigger.value.chancePercent ?? DEFAULT_TRIGGER_CHANCE_PERCENT,
    set: (percent: number | null) =>
      update({ chancePercent: percent ?? DEFAULT_TRIGGER_CHANCE_PERCENT }),
  });

  /** Какое снятое состояние слушать: пусто — любое */
  const lostConditionKey = computed({
    get: () => trigger.value.conditionKey ?? ANY_CONDITION_KEY,
    set: (key: string) =>
      update({ conditionKey: key === ANY_CONDITION_KEY ? undefined : key }),
  });

  /** Состояние выбирают только у события «когда состояние снимается» */
  const isConditionLostEvent = computed(() =>
    triggerEventHasConditionKey(trigger.value.event),
  );

  /** Состояния для выбора, «Любое» первым пунктом */
  const lostConditionOptions = computed(() =>
    buildConditionItemsWithAny(EFFECT_TRIGGER_ROW_LABELS.conditionKeyAny),
  );

  const limitMax = computed({
    get: () => trigger.value.limit?.max ?? MIN_TRIGGER_LIMIT_MAX,
    set: (max: number | null) => {
      if (trigger.value.limit) {
        update({
          limit: { ...trigger.value.limit, max: max ?? MIN_TRIGGER_LIMIT_MAX },
        });
      }
    },
  });

  const limitPer = computed({
    get: () => trigger.value.limit?.per ?? DEFAULT_TRIGGER_LIMIT_PERIOD,
    set: (per: EffectTriggerLimitPeriod) => {
      if (trigger.value.limit) {
        update({ limit: { ...trigger.value.limit, per } });
      }
    },
  });

  /**
   * Условие режима спасброска: одно правило на режим — больше форме не нужно,
   * а модель принимает список.
   *
   * @param mode - преимущество или помеха
   * @returns модель условия
   */
  function saveModeCondition(
    mode: EffectTriggerSaveMode,
  ): WritableComputedRef<string | undefined> {
    return computed({
      get: () =>
        branch.value.save?.modeIf?.find((rule) => rule.mode === mode)
          ?.condition,
      set: (condition: string | undefined) => {
        const save = branch.value.save;

        if (!save) {
          return;
        }

        const others = (save.modeIf ?? []).filter((rule) => rule.mode !== mode);

        const rules = condition ? [...others, { condition, mode }] : others;

        updateBranch({
          save: { ...save, modeIf: rules.length > 0 ? rules : undefined },
        });
      },
    });
  }

  const advantageIf = saveModeCondition('advantage');
  const disadvantageIf = saveModeCondition('disadvantage');

  /**
   * Условие автоматического исхода спасброска.
   *
   * @param key - поле спасброска
   * @returns модель условия
   */
  function autoOutcomeCondition(
    key: 'autoSuccessIf' | 'autoFailIf',
  ): WritableComputedRef<string | undefined> {
    return computed({
      get: () => branch.value.save?.[key],
      set: (condition: string | undefined) => {
        const save = branch.value.save;

        if (save) {
          updateBranch({ save: { ...save, [key]: condition } });
        }
      },
    });
  }

  const autoSuccessIf = autoOutcomeCondition('autoSuccessIf');
  const autoFailIf = autoOutcomeCondition('autoFailIf');

  const actionCost = computed({
    get: () => ({
      cost: trigger.value.cost,
      moveCostFeet: trigger.value.moveCostFeet,
    }),
    set: (next: Pick<EffectTrigger, 'cost' | 'moveCostFeet'>) => update(next),
  });

  const asks = computed({
    get: () => trigger.value.ask === true,
    set: (enabled: boolean) =>
      update({
        ask: enabled ? true : undefined,
        asker: enabled ? trigger.value.asker : undefined,
      }),
  });

  const pay = computed({
    get: () => branch.value.pay,
    set: (next: EffectPay | undefined) => updateBranch({ pay: next }),
  });

  /** Подсказка цены: у срабатывания с вариантами цена — выбранного варианта */
  const payHint = computed(() =>
    activeVariant.value
      ? `${EFFECT_PAY_FIELD_LABELS.hintTrigger} ${EFFECT_TRIGGER_VARIANT_LABELS.payHint}${branchTitleSuffix.value}`
      : EFFECT_PAY_FIELD_LABELS.hintTrigger,
  );

  const asker = computed({
    get: () => trigger.value.asker ?? DEFAULT_TRIGGER_CHOOSER,
    set: (next: EffectTriggerChooser) =>
      update({ asker: next === DEFAULT_TRIGGER_CHOOSER ? undefined : next }),
  });
</script>

<template>
  <div class="flex flex-col gap-3">
    <EffectTriggerSection
      :title="EFFECT_TRIGGER_SECTION_LABELS.when"
      :icon="EFFECT_TRIGGER_SECTION_ICONS.when"
    >
      <div class="flex flex-wrap items-end gap-2">
        <UFormField
          :label="EFFECT_TRIGGER_ROW_LABELS.event"
          class="w-48"
        >
          <USelect
            v-model="event"
            :items="eventItems"
            value-key="value"
            size="sm"
            class="w-full"
            :portal="false"
          />
        </UFormField>

        <UFormField
          v-if="showsRole"
          :label="EFFECT_TRIGGER_ROW_LABELS.role"
          class="w-48"
        >
          <USelect
            v-model="role"
            :items="EFFECT_TRIGGER_ROLE_OPTIONS"
            value-key="value"
            size="sm"
            class="w-full"
            :portal="false"
          />
        </UFormField>

        <UFormField
          v-if="showsRestType"
          :label="EFFECT_TRIGGER_ROW_LABELS.restType"
          class="w-48"
        >
          <USelect
            v-model="restType"
            :items="EFFECT_TRIGGER_REST_OPTIONS"
            value-key="value"
            size="sm"
            class="w-full"
            :portal="false"
          />
        </UFormField>

        <UFormField
          v-if="showsPathFeet"
          :label="localizeLabel(EFFECT_TRIGGER_ROW_LABELS.everyFeet)"
          class="w-32"
        >
          <!-- Шаг — клетка по правилам. Минимум 0, а не 1: поле защёлкивает
          число к шагу от минимума, и с единицей 10 футов не ввести (1, 6, 11…).
          Ноль — «раз за путь» -->
          <WorldDistanceInput
            v-model="everyFeet"
            :min="0"
            :max="MAX_TRIGGER_PATH_FEET"
            :step="RULES_FEET_PER_CELL"
            :placeholder="EFFECT_TRIGGER_ROW_LABELS.everyFeetOnce"
            size="sm"
            class="w-full"
            @clear="clearEveryFeet"
          />
        </UFormField>

        <UFormField
          v-if="hasOtherParty"
          :label="EFFECT_TRIGGER_ROW_LABELS.recipient"
          class="w-56"
        >
          <USelect
            v-model="recipient"
            :items="recipientItems"
            value-key="value"
            size="sm"
            class="w-full"
            :portal="false"
          />
        </UFormField>

        <template v-if="isAreaRecipient">
          <template v-if="acceptsAreaTemplate">
            <UFormField class="w-52">
              <template #label>
                <span class="flex items-center gap-1">
                  {{ EFFECT_TRIGGER_AREA_LABELS.template }}

                  <FieldHint :text="EFFECT_TRIGGER_AREA_LABELS.templateHint" />
                </span>
              </template>

              <USelect
                v-model="areaTemplateShape"
                :items="EFFECT_TRIGGER_TEMPLATE_OPTIONS"
                value-key="value"
                size="sm"
                class="w-full"
                :portal="false"
              />
            </UFormField>

            <UFormField
              v-if="trigger.area?.template"
              :label="localizeLabel(EFFECT_ACTIVATION_EXTRA_LABELS.areaSize)"
              class="w-28"
            >
              <WorldDistanceInput
                v-model="areaTemplateSize"
                :min="1"
                :max="MAX_EFFECT_USE_AREA_SIZE"
                size="sm"
                class="w-full"
              />
            </UFormField>

            <UFormField
              v-if="templateHasWidth"
              :label="localizeLabel(EFFECT_ACTIVATION_EXTRA_LABELS.areaWidth)"
              class="w-28"
            >
              <WorldDistanceInput
                v-model="areaTemplateWidth"
                :min="1"
                :max="MAX_EFFECT_USE_AREA_SIZE"
                size="sm"
                class="w-full"
              />
            </UFormField>
          </template>

          <UFormField
            v-if="!trigger.area?.template"
            :label="localizeLabel(EFFECT_TRIGGER_AREA_LABELS.radius)"
            class="w-28"
          >
            <WorldDistanceInput
              v-model="areaRadius"
              :min="0"
              :step="EFFECT_AURA_RADIUS_STEP"
              size="sm"
              class="w-full"
            />
          </UFormField>

          <UFormField
            :label="EFFECT_TRIGGER_AREA_LABELS.target"
            class="w-44"
          >
            <USelect
              v-model="areaTarget"
              :items="EFFECT_TRIGGER_AREA_TARGET_OPTIONS"
              value-key="value"
              size="sm"
              class="w-full"
              :portal="false"
            />
          </UFormField>
        </template>

        <template v-if="isChoiceRecipient">
          <UFormField
            :label="localizeLabel(EFFECT_TRIGGER_CHOICE_LABELS.radius)"
            class="w-28"
          >
            <WorldDistanceInput
              v-model="choiceRadius"
              :min="0"
              :step="EFFECT_AURA_RADIUS_STEP"
              size="sm"
              class="w-full"
            />
          </UFormField>

          <UFormField
            :label="EFFECT_TRIGGER_CHOICE_LABELS.target"
            class="w-44"
          >
            <USelect
              v-model="choiceTarget"
              :items="EFFECT_TRIGGER_AREA_TARGET_OPTIONS"
              value-key="value"
              size="sm"
              class="w-full"
              :portal="false"
            />
          </UFormField>

          <UFormField
            :label="EFFECT_TRIGGER_CHOICE_LABELS.count"
            class="w-28"
          >
            <UInputNumber
              v-model="choiceCount"
              :min="MIN_TRIGGER_CHOICE_COUNT"
              :max="MAX_TRIGGER_CHOICE_COUNT"
              size="sm"
              class="w-full"
            />
          </UFormField>

          <UFormField
            :label="EFFECT_TRIGGER_CHOICE_LABELS.chooser"
            class="w-48"
          >
            <USelect
              v-model="choiceChooser"
              :items="EFFECT_TRIGGER_CHOOSER_OPTIONS"
              value-key="value"
              size="sm"
              class="w-full"
              :portal="false"
            />
          </UFormField>

          <USwitch
            v-model="choiceOptional"
            :label="EFFECT_TRIGGER_CHOICE_LABELS.optional"
          />
        </template>

        <UFormField
          v-if="showsTurnOwner"
          :label="EFFECT_TRIGGER_ROW_LABELS.turnOf"
          class="w-48"
        >
          <USelect
            v-model="turnOf"
            :items="turnOwnerItems"
            value-key="value"
            size="sm"
            class="w-full"
            :portal="false"
          />
        </UFormField>
      </div>

      <EffectTriggerConditionPicker
        v-model:condition="condition"
        :event="trigger.event"
        :known-tags="knownTags"
      />

      <!-- Условие кандидата: тот же словарь, но проверяется на том, кого выбирают -->
      <EffectTriggerConditionPicker
        v-if="isChoiceRecipient"
        v-model:condition="choiceCondition"
        :event="trigger.event"
        :known-tags="knownTags"
        :title="EFFECT_TRIGGER_CHOICE_LABELS.condition"
      />

      <UFormField
        v-if="isConditionLostEvent"
        :label="EFFECT_TRIGGER_ROW_LABELS.conditionKey"
        :help="EFFECT_TRIGGER_ROW_LABELS.conditionKeyHint"
        class="w-64"
      >
        <USelectMenu
          v-model="lostConditionKey"
          :items="lostConditionOptions"
          value-key="value"
          label-key="label"
          size="sm"
          class="w-full"
          :portal="false"
        />
      </UFormField>
    </EffectTriggerSection>

    <EffectTriggerVariantsSection
      v-model:trigger="trigger"
      v-model:selected="selectedVariant"
      :known-tags="knownTags"
    />

    <EffectTriggerSection
      :title="saveSectionTitle"
      :icon="EFFECT_TRIGGER_SECTION_ICONS.save"
    >
      <template #actions>
        <USwitch
          v-model="hasSave"
          :aria-label="EFFECT_TRIGGER_ROW_LABELS.saveToggle"
        />
      </template>

      <div
        v-if="branch.save"
        class="flex flex-wrap items-end gap-3"
      >
        <UFormField
          :label="EFFECT_TRIGGER_ROW_LABELS.saveAbility"
          class="w-48"
        >
          <USelect
            v-model="saveAbility"
            :items="ABILITY_OPTIONS"
            value-key="value"
            size="sm"
            class="w-full"
            :portal="false"
          />
        </UFormField>

        <UFormField
          :label="EFFECT_TRIGGER_ROW_LABELS.saveAltAbilities"
          class="w-56"
        >
          <USelect
            v-model="saveAltAbilities"
            :items="ABILITY_OPTIONS"
            value-key="value"
            multiple
            size="sm"
            class="w-full"
            :portal="false"
          />
        </UFormField>

        <UFormField
          :label="EFFECT_TRIGGER_ROW_LABELS.saveMode"
          class="w-44"
        >
          <USelect
            v-model="saveMode"
            :items="EFFECT_TRIGGER_SAVE_MODE_OPTIONS"
            value-key="value"
            size="sm"
            class="w-full"
            :portal="false"
          />
        </UFormField>

        <SaveDcField
          v-model="saveDc"
          v-model:formula="dcFormula"
          :label="EFFECT_TRIGGER_ROW_LABELS.saveDc"
          :auto-allowed="acceptsSourceSaveDc"
          :auto-label="EFFECT_SOURCE_DC_LABELS[layout.context]"
          :auto-value="sourceSaveDc"
          formula-allowed
          :accepts-damage="acceptsDcFormula"
        />
      </div>

      <template v-if="branch.save">
        <EffectTriggerConditionPicker
          v-model:condition="advantageIf"
          :event="trigger.event"
          :known-tags="knownTags"
          :title="EFFECT_TRIGGER_ROW_LABELS.advantageIf"
          :empty-text="EFFECT_TRIGGER_ROW_LABELS.saveModeIfEmpty"
        />

        <EffectTriggerConditionPicker
          v-model:condition="disadvantageIf"
          :event="trigger.event"
          :known-tags="knownTags"
          :title="EFFECT_TRIGGER_ROW_LABELS.disadvantageIf"
          :empty-text="EFFECT_TRIGGER_ROW_LABELS.saveModeIfEmpty"
        />

        <EffectTriggerConditionPicker
          v-model:condition="autoSuccessIf"
          :event="trigger.event"
          :known-tags="knownTags"
          :title="EFFECT_TRIGGER_ROW_LABELS.autoSuccessIf"
          :empty-text="EFFECT_TRIGGER_ROW_LABELS.autoOutcomeEmpty"
        />

        <EffectTriggerConditionPicker
          v-model:condition="autoFailIf"
          :event="trigger.event"
          :known-tags="knownTags"
          :title="EFFECT_TRIGGER_ROW_LABELS.autoFailIf"
          :empty-text="EFFECT_TRIGGER_ROW_LABELS.autoOutcomeEmpty"
        />
      </template>
    </EffectTriggerSection>

    <EffectTriggerSection
      :title="actionsSectionTitle"
      :icon="EFFECT_TRIGGER_SECTION_ICONS.actions"
    >
      <template
        v-if="addActionItems.length > 0"
        #actions
      >
        <UDropdownMenu
          :items="addActionItems"
          :content="{ align: 'end' }"
          :ui="SCROLLABLE_DROPDOWN_UI"
        >
          <UButton
            color="primary"
            variant="soft"
            size="xs"
            icon="tabler:plus"
            :label="EFFECT_TRIGGER_ROW_LABELS.addAction"
          />
        </UDropdownMenu>
      </template>

      <p
        v-if="branch.actions.length === 0"
        class="text-sm text-warning"
      >
        {{ EFFECT_TRIGGER_ROW_LABELS.actionsEmpty }}
      </p>

      <div
        v-for="(action, index) in branch.actions"
        :key="`${index}-${action.type}`"
        class="flex flex-col gap-2 rounded-md border border-default/50 bg-elevated/40 px-3 py-2"
      >
        <div class="flex flex-wrap items-center gap-2">
          <UIcon
            :name="EFFECT_TRIGGER_ACTION_ICONS[action.type]"
            class="size-4 text-muted"
          />

          <span class="text-sm text-default">
            {{ EFFECT_TRIGGER_ACTION_LABELS[action.type] }}
          </span>

          <USelect
            v-if="branch.save && action.type === 'damage'"
            :model-value="damageGateOf(action)"
            :items="EFFECT_TRIGGER_DAMAGE_GATE_OPTIONS"
            value-key="value"
            size="xs"
            class="w-64"
            :portal="false"
            :aria-label="EFFECT_TRIGGER_ROW_LABELS.gate"
            @update:model-value="selectGate(index, $event)"
          />

          <USelect
            v-else-if="branch.save"
            :model-value="gateOf(action)"
            :items="EFFECT_TRIGGER_GATE_OPTIONS"
            value-key="value"
            size="xs"
            class="w-40"
            :portal="false"
            :aria-label="EFFECT_TRIGGER_ROW_LABELS.gate"
            @update:model-value="selectGate(index, $event)"
          />

          <UButton
            color="neutral"
            variant="ghost"
            size="xs"
            icon="tabler:x"
            class="ml-auto"
            :title="EFFECT_TRIGGER_ROW_LABELS.removeAction"
            :aria-label="EFFECT_TRIGGER_ROW_LABELS.removeAction"
            @click.left.exact.prevent="removeAction(index)"
          />
        </div>

        <EffectTriggerActionFields
          :action="action"
          :layout="layout"
          :source-save-dc="sourceSaveDc"
          :event="trigger.event"
          @update:action="updateAction(index, $event)"
        />
      </div>
    </EffectTriggerSection>

    <EffectTriggerSection
      :title="EFFECT_TRIGGER_SECTION_LABELS.limits"
      :icon="EFFECT_TRIGGER_SECTION_ICONS.limits"
    >
      <div class="flex flex-wrap items-center gap-2">
        <USwitch
          v-model="hasChance"
          :label="EFFECT_TRIGGER_ROW_LABELS.chanceToggle"
        />

        <template v-if="hasChance">
          <UInputNumber
            v-model="chancePercent"
            :min="MIN_TRIGGER_CHANCE_PERCENT"
            :max="MAX_TRIGGER_CHANCE_PERCENT"
            size="sm"
            class="w-24"
          />

          <span class="text-xs text-muted">
            {{ EFFECT_TRIGGER_ROW_LABELS.chancePercent }}
          </span>
        </template>
      </div>

      <p
        v-if="hasChance"
        class="text-xs text-muted"
      >
        {{ EFFECT_TRIGGER_ROW_LABELS.chanceHint }}
      </p>

      <div class="flex flex-wrap items-center gap-2">
        <USwitch
          v-model="hasLimit"
          :label="EFFECT_TRIGGER_ROW_LABELS.limitToggle"
        />

        <template v-if="trigger.limit">
          <UInputNumber
            v-model="limitMax"
            :min="MIN_TRIGGER_LIMIT_MAX"
            size="sm"
            class="w-24"
          />

          <span class="text-xs text-muted">
            {{ EFFECT_TRIGGER_ROW_LABELS.limitTimes }}
          </span>

          <USelect
            v-model="limitPer"
            :items="EFFECT_TRIGGER_PERIOD_OPTIONS"
            value-key="value"
            size="sm"
            class="w-44"
            :portal="false"
          />
        </template>
      </div>

      <div class="flex flex-wrap items-end gap-2">
        <EffectActionCostFields
          v-model="actionCost"
          :help="EFFECT_TRIGGER_ROW_LABELS.costHint"
        />

        <USwitch
          v-model="asks"
          class="mb-2"
          :label="EFFECT_TRIGGER_ROW_LABELS.askToggle"
        />

        <UFormField
          v-if="asks"
          :label="EFFECT_TRIGGER_ROW_LABELS.asker"
          class="w-48"
        >
          <USelect
            v-model="asker"
            :items="EFFECT_TRIGGER_CHOOSER_OPTIONS"
            value-key="value"
            size="sm"
            class="w-full"
            :portal="false"
          />
        </UFormField>
      </div>

      <EffectPayFields
        v-model="pay"
        :hint="payHint"
      />
    </EffectTriggerSection>
  </div>
</template>
