<script setup lang="ts">
  import type { DistanceUnit } from '@vtt/shared';
  import type {
    ActiveEffect,
    CreatureAction,
    CreatureActionRangeType,
    CreatureDamageAlternative,
    CreatureRecharge,
    DamagePart,
    EffectFormContext,
    SaveDamageEffect,
    SpellAreaShape,
    SpellSaveType,
  } from '@vtt/shared/system/dnd.js';

  import { computed, reactive, toRefs, watch } from 'vue';

  import RichTextEditor from '@/shared_ui/components/RichTextEditor.vue';
  import { useModalManager } from '@/shared_ui/composables/useModalManager';
  import {
    AREA_SHAPE_OPTIONS,
    areaShapeUsesHeight,
    areaShapeUsesWidth,
    buildActionDescription,
    buildAreaOfEffect,
    createCreatureActionId,
    getActionDescriptionMarkdown,
    getAreaSizeLabel,
    listCreatureDamageAlternatives,
    MAX_COOLDOWN_TURNS,
    MAX_SAVE_OVERRIDE_USES,
    MIN_COOLDOWN_TURNS,
    normalizeCooldownTurns,
    resolveAreaShape,
    resolveRecordReach,
    RULES_DISTANCE_UNIT,
    SAVE_EFFECT_OPTIONS,
    SAVE_TYPE_OPTIONS,
  } from '@vtt/shared/system/dnd.js';

  import {
    useRecordDistanceGroup,
    useWorldDistance,
  } from '../../composables/worldDistance';
  import { useSystemDataStore } from '../../stores/systemDataStore';
  import {
    AREA_FIELD_LABELS,
    AREA_HEIGHT_HINTS,
    DEFINITION_FORM_LABELS,
    FORM_FIELD_LABELS,
    FORM_SECTION_EDITOR_CLASS,
    FORM_TAB_LABELS,
    MODAL_BUTTON_LABELS,
    RANGE_FIELD_LABELS,
  } from '../actor/constants';
  import DamagePartsEditor from '../actor/DamagePartsEditor.vue';
  import FormSection from '../actor/FormSection.vue';
  import WorldUnitSelect from '../actor/WorldUnitSelect.vue';
  import {
    DETAIL_COLUMN_CLASS,
    DETAIL_KINDS,
    DETAIL_TABS_UI,
    DetailWindow,
  } from '../detail';
  import SystemTabs from '../tabs/SystemTabs.vue';
  import {
    CREATURE_ACTION_FORM_LABELS,
    CREATURE_ACTION_FORM_TITLES,
    CREATURE_ACTION_LIMIT_LABELS,
    CREATURE_RECHARGE_OPTIONS,
  } from './constants';
  import CreatureDamageAlternativesEditor from './CreatureDamageAlternativesEditor.vue';

  type ActionMode = 'trait' | 'action';

  interface Props {
    open: boolean;
    /** Редактируемое действие/черта (null = создание) */
    action?: CreatureAction;
    /** Режим: черта (trait) или действие (action) */
    mode: ActionMode;
    /** Индекс в массиве (для обновления) */
    index?: number;
    zIndex?: number;
    modalId?: string;
    savedPosition?: { x: number; y: number };
    savedSize?: { width: number; height: number };
  }

  const props = withDefaults(defineProps<Props>(), {
    action: undefined,
    index: -1,
    zIndex: undefined,
    modalId: undefined,
    savedPosition: undefined,
    savedSize: undefined,
  });

  const emit = defineEmits<{
    'update:open': [value: boolean];
    'save': [action: CreatureAction, index: number];
    'bring-to-front': [];
  }>();

  const systemDataStore = useSystemDataStore();
  const { openModal } = useModalManager();

  const isOpen = computed({
    get: () => props.open,
    set: (value) => emit('update:open', value),
  });

  /** Вид записи: у черты и у действия свои подпись и значок */
  const windowKind = computed(() =>
    props.mode === 'trait'
      ? DETAIL_KINDS.creatureTrait
      : DETAIL_KINDS.creatureAction,
  );

  /** Подпись над названием: правка записи или создание новой */
  const windowLabel = computed(() => {
    const labels = CREATURE_ACTION_FORM_TITLES[props.mode];

    return props.action ? labels.edit : labels.create;
  });

  // ── Локальная форма ────────────────────────────────────────────────────────

  const form = reactive<{
    name: string;
    nameEn: string;
    description: string;
    attackBonus: number | null;
    /** Урон без броска попадания; без отметки пустой бонус — атака с +0 */
    autoHit: boolean;
    damageParts: DamagePart[];
    /** Урон «или»: наборы, заменяющие основной урон по условию */
    damageAlternatives: CreatureDamageAlternative[];
    saveType: SpellSaveType;
    saveDC: number | null;
    saveEffect: SaveDamageEffect;
    useArea: boolean;
    areaShape: SpellAreaShape;
    areaSize: number;
    areaWidth: number;
    /** Высота области; пусто — неизвестна (у куба — его сторона) */
    areaHeight: number | undefined;
    areaUnit: DistanceUnit;
    areaResizable: boolean;
    reach: number;
    rangeNormal: number;
    rangeLong: number;
    distanceUnit: DistanceUnit;
    rangeType: CreatureActionRangeType;
    activeEffects: ActiveEffect[];
    /**
     * `none` — перезарядки нет. Ключом, а не пустой строкой: `USelect` на
     * пустом значении позиции не показывает список вовсе — так же, как
     * соседние поля спасброска, где «нет» тоже отдельный ключ.
     */
    recharge: CreatureRecharge | 'none';
    /** «Провал в успех» раз в день — только у черты; пусто — нет */
    saveSuccessPerDay: number | null;
    /** «Раз в N ходов» — только без перезарядки; пусто — нет */
    cooldownTurns: number | null;
  }>({
    name: '',
    nameEn: '',
    description: '',
    attackBonus: null,
    autoHit: false,
    damageParts: [],
    damageAlternatives: [],
    saveType: 'none',
    saveDC: null,
    saveEffect: 'half',
    useArea: false,
    areaShape: 'cone',
    areaSize: 15,
    areaWidth: 5,
    areaHeight: undefined,
    areaUnit: RULES_DISTANCE_UNIT,
    areaResizable: false,
    reach: 5,
    rangeNormal: 0,
    rangeLong: 0,
    distanceUnit: RULES_DISTANCE_UNIT,
    rangeType: 'melee',
    activeEffects: [],
    recharge: 'none',
    saveSuccessPerDay: null,
    cooldownTurns: null,
  });

  const { recordCellSize } = useWorldDistance();

  // Поля расстояний в единице мира: форма держит единицу правил (футы либо
  // мили), показывает и принимает числа в выбранной единице мира
  const formRefs = toRefs(form);

  /** Размеры области: одна единица области */
  const areaDistances = useRecordDistanceGroup(formRefs.areaUnit, [
    formRefs.areaSize,
    formRefs.areaWidth,
    formRefs.areaHeight,
  ]);

  /** Досягаемость и дальность: одна единица действия */
  const actionDistances = useRecordDistanceGroup(formRefs.distanceUnit, [
    formRefs.reach,
    formRefs.rangeNormal,
    formRefs.rangeLong,
  ]);

  const areaSizeInWorld = areaDistances.field(formRefs.areaSize);
  const areaWidthInWorld = areaDistances.field(formRefs.areaWidth);
  const areaHeightInWorld = areaDistances.optionalField(formRefs.areaHeight);
  const reachInWorld = actionDistances.field(formRefs.reach);
  const rangeNormalInWorld = actionDistances.field(formRefs.rangeNormal);
  const rangeLongInWorld = actionDistances.field(formRefs.rangeLong);

  /** Единица области из пары мира: смена не меняет показанные числа */
  const areaUnitInWorld = areaDistances.unitField;

  /** Единица дальности и досягаемости из пары мира */
  const distanceUnitInWorld = actionDistances.unitField;

  /** Минимум и шаг досягаемости: клетка правил в выбранной единице */
  const reachStep = computed(() => recordCellSize(form.distanceUnit));

  /** «Раз в N ходов» — только без перезарядки: вместе они не сочетаются */
  const isCooldownShown = computed(() => form.recharge === 'none');

  /**
   * Поле «раз в N ходов» заполнено. Не сравнение с `null`: стёртое с
   * клавиатуры поле отдаёт `undefined`, и кнопка сброса висела бы у пустого
   */
  const isCooldownSet = computed(() => typeof form.cooldownTurns === 'number');

  /** Снимает «раз в N ходов»: пустое поле значит «ограничения нет» */
  function clearCooldownTurns(): void {
    form.cooldownTurns = null;
  }

  /** Список перезарядки для формы: выбор «перезарядки нет» идёт первым */
  const rechargeItems = computed<
    { label: string; value: CreatureRecharge | 'none' }[]
  >(() => [
    { label: CREATURE_ACTION_FORM_LABELS.rechargeNone, value: 'none' },
    ...CREATURE_RECHARGE_OPTIONS,
  ]);

  /** Есть ли боевые параметры (только у действий) */
  const hasCombatFields = computed(() => props.mode === 'action');

  /** Место окна эффекта: черта действует на существо, действие — на цель */
  const effectFormContext = computed<EffectFormContext>(() =>
    props.mode === 'trait' ? 'creatureTrait' : 'creatureAction',
  );

  /** Вкладки формы (боевые параметры — только у действий) */
  const tabItems = computed(() => {
    const items: Array<{ label: string; slot: string }> = [
      { label: FORM_TAB_LABELS.main, slot: 'general' },
    ];

    if (hasCombatFields.value) {
      items.push({
        label: CREATURE_ACTION_FORM_LABELS.tabCombat,
        slot: 'combat',
      });
    }

    items.push({ label: FORM_TAB_LABELS.effects, slot: 'effects' });

    return items;
  });

  /** Есть ли спасбросок (заменяет бросок попадания) */
  const hasSave = computed(() => form.saveType !== 'none');

  /** Поле бонуса атаки: у спасброска и автопопадания броска попадания нет */
  const isAttackBonusShown = computed(() => !hasSave.value && !form.autoHit);

  /** Опции типа урона из системных данных (для DamagePartsEditor) */
  const damageTypeOptions = computed(() =>
    systemDataStore.damageTypes.map((damageTypeEntry) => ({
      label: damageTypeEntry.name,
      value: damageTypeEntry.key,
    })),
  );

  /**
   * Варианты типа атаки. «Рукопашная или дальнобойная» — атака с обеими
   * дальностями сразу, вид выбирается при броске.
   */
  const rangeTypeItems: { label: string; value: CreatureActionRangeType }[] = [
    { label: CREATURE_ACTION_FORM_LABELS.rangeTypeMelee, value: 'melee' },
    { label: CREATURE_ACTION_FORM_LABELS.rangeTypeRanged, value: 'ranged' },
    {
      label: CREATURE_ACTION_FORM_LABELS.rangeTypeMeleeOrRanged,
      value: 'meleeOrRanged',
    },
  ];

  /** Досягаемость нужна рукопашной атаке и «рукопашной или дальнобойной» */
  const isReachEnabled = computed(() => form.rangeType !== 'ranged');

  /**
   * Дистанция нужна дальнобойной атаке, «рукопашной или дальнобойной» и
   * области, которую ставят в точку на расстоянии
   */
  const isRangeEnabled = computed(
    () => form.useArea || form.rangeType !== 'melee',
  );

  /** Пояснение под дальностями: у области они значат не то, что у атаки */
  const distanceHint = computed(() => {
    if (form.useArea) {
      return CREATURE_ACTION_FORM_LABELS.areaDistanceHint;
    }

    return form.rangeType === 'meleeOrRanged'
      ? CREATURE_ACTION_FORM_LABELS.meleeOrRangedHint
      : '';
  });

  /** Подпись поля основного размера области (радиус либо размер стороны) */
  const areaSizeLabel = computed(() => getAreaSizeLabel(form.areaShape));

  /** Нужно ли поле ширины для текущей формы области */
  const showAreaWidth = computed(() => areaShapeUsesWidth(form.areaShape));

  /** Нужно ли поле высоты для текущей формы области */
  const showAreaHeight = computed(() => areaShapeUsesHeight(form.areaShape));

  /** Что значит пустая высота у этой формы; у форм без высоты — пусто */
  const areaHeightHint = computed(() => AREA_HEIGHT_HINTS[form.areaShape]);

  /**
   * Формула урона невалидна: содержит `@mod.*`/`@prof`/`@level`/`@classLevel` —
   * у существ модификатор уже вшит в формулу (плоское число), @-переменные не
   * нужны и сломали бы бросок. Блокирует сохранение.
   *
   * `@classLevel` попадает в тот же запрет отдельной веткой: классов у существа
   * нет вовсе, и токен прочитался бы единицей — молча и не тем числом.
   */
  const damageFormulaInvalid = computed(() =>
    [
      ...form.damageParts,
      ...form.damageAlternatives.flatMap(
        (alternative) => alternative.damageParts,
      ),
    ].some((part) => /@(?:mod\.|prof|(?:class)?level)/i.test(part.formula)),
  );

  // ── Инициализация формы ────────────────────────────────────────────────────

  watch(
    () => props.open,
    (opened) => {
      if (!opened) {
        return;
      }

      const action = props.action;

      if (action) {
        form.name = action.name;
        form.nameEn = action.nameEn ?? '';
        form.description = getActionDescriptionMarkdown(action);
        form.attackBonus = action.attackBonus ?? null;
        form.autoHit = action.autoHit ?? false;

        form.damageParts = (action.damageParts ?? []).map((part) => ({
          ...part,
        }));

        form.damageAlternatives = listCreatureDamageAlternatives(action).map(
          (alternative) => ({
            ...alternative,
            damageParts: alternative.damageParts.map((part) => ({ ...part })),
          }),
        );

        form.saveType = action.saveType ?? 'none';
        form.saveDC = action.saveDC ?? null;
        form.saveEffect = action.saveEffect ?? 'half';

        form.useArea = !!action.areaOfEffect;

        form.areaShape = action.areaOfEffect
          ? resolveAreaShape(action.areaOfEffect)
          : 'cone';

        // Форма держит расстояния в единице правил — футах либо милях: запись
        // в метрах приводится к футам, в километрах — к милям
        areaDistances.load(action.areaOfEffect?.unit, [
          [formRefs.areaSize, action.areaOfEffect?.size ?? 15],
          [formRefs.areaWidth, action.areaOfEffect?.width ?? 5],
          [formRefs.areaHeight, action.areaOfEffect?.height],
        ]);

        form.areaResizable = action.areaOfEffect?.resizable ?? false;

        actionDistances.load(action.distanceUnit, [
          [formRefs.reach, resolveRecordReach(action)],
          [formRefs.rangeNormal, action.range?.normal ?? 0],
          [formRefs.rangeLong, action.range?.long ?? 0],
        ]);

        form.rangeType = action.rangeType ?? 'melee';

        form.activeEffects = action.activeEffects
          ? action.activeEffects.map((effect) => ({ ...effect }))
          : [];

        form.recharge = action.recharge ?? 'none';
        form.saveSuccessPerDay = action.saveSuccessPerDay ?? null;
        form.cooldownTurns = action.cooldownTurns ?? null;
      } else {
        form.name = '';
        form.nameEn = '';
        form.description = '';
        form.attackBonus = null;
        form.autoHit = false;
        form.damageParts = [];
        form.damageAlternatives = [];
        form.saveType = 'none';
        form.saveDC = null;
        form.saveEffect = 'half';
        form.useArea = false;
        form.areaShape = 'cone';
        form.areaSize = 15;
        form.areaWidth = 5;
        form.areaHeight = undefined;
        form.areaUnit = RULES_DISTANCE_UNIT;
        form.areaResizable = false;
        form.reach = 5;
        form.rangeNormal = 0;
        form.rangeLong = 0;
        form.distanceUnit = RULES_DISTANCE_UNIT;
        form.rangeType = 'melee';
        form.activeEffects = [];
        form.recharge = 'none';
        form.saveSuccessPerDay = null;
        form.cooldownTurns = null;
      }
    },
    { immediate: true },
  );

  // ── Управление эффектами ───────────────────────────────────────────────────

  /**
   * Открывает ActiveEffectFormModal для создания или редактирования эффекта
   * @param effectIndex - индекс эффекта для редактирования (-1 = создание)
   */
  function openEffectEditor(effectIndex: number): void {
    const existingEffect =
      effectIndex >= 0 ? form.activeEffects[effectIndex] : undefined;

    openModal('ActiveEffectFormModal', {
      effect: existingEffect,
      // Место окна задаёт, куда летит НОВЫЙ эффект: у действия — в цель (укус
      // накладывает Отравление на укушенного), у черты — на само существо
      // («Магическое сопротивление»). Эффект черты «в цель» сбор черт отсекает,
      // и он молча не работал бы
      context: effectFormContext.value,
      // «Авто» у Сл эффекта подставит Сл самого действия
      sourceSaveDc: form.saveDC ?? undefined,
      onSave: (savedEffect: ActiveEffect) => {
        if (effectIndex >= 0) {
          form.activeEffects[effectIndex] = savedEffect;
        } else {
          form.activeEffects.push(savedEffect);
        }
      },
    });
  }

  /**
   * Удаляет эффект по индексу
   * @param effectIndex - индекс эффекта
   */
  function removeEffect(effectIndex: number): void {
    form.activeEffects.splice(effectIndex, 1);
  }

  /**
   * Включает/выключает эффект (не удаляя его)
   * @param effectIndex - индекс эффекта
   */
  function toggleEffect(effectIndex: number): void {
    const effect = form.activeEffects[effectIndex];

    if (effect) {
      effect.disabled = !effect.disabled;
    }
  }

  /**
   * Счётчик состава эффекта: «1 флаг», «2 модификатора». Окончание встаёт сразу
   * за словом, поэтому строку собирает функция, а не шаблон: подстановки подряд
   * форматтер вправе разорвать переносом, и Vue развёл бы слово с окончанием
   * пробелом.
   * @param count - сколько записей этого вида у эффекта
   * @param word - слово в единственном числе
   */
  function formatCountWord(count: number, word: string): string {
    const ending = count === 1 ? '' : CREATURE_ACTION_FORM_LABELS.countSuffix;

    return `${count} ${word}${ending}`;
  }

  // ── Сохранение ─────────────────────────────────────────────────────────────

  /**
   * Урон «или» для сохранения: части без формулы отбрасываются, вариант без
   * частей — целиком, пустая подпись не пишется.
   */
  function buildDamageAlternatives(): CreatureDamageAlternative[] {
    return form.damageAlternatives.flatMap((alternative) => {
      const damageParts = alternative.damageParts
        .filter((part) => part.formula.trim().length > 0)
        .map((part) => ({ ...part }));

      if (damageParts.length === 0) {
        return [];
      }

      const label = alternative.label?.trim();

      return [
        {
          condition: alternative.condition,
          ...(label ? { label } : {}),
          damageParts,
        },
      ];
    });
  }

  /** Собирает CreatureAction из формы (чистый JSON: пустые значения не пишутся) */
  function buildAction(): CreatureAction {
    const result: CreatureAction = {
      // Правка сохраняет `id` записи, новая запись получает свой: по нему
      // сервер меняет одно это действие, а не весь список
      id: props.action?.id ?? createCreatureActionId(),
      name: form.name.trim(),
      description: buildActionDescription(form.description),
    };

    if (form.nameEn.trim()) {
      result.nameEn = form.nameEn.trim();
    }

    if (hasCombatFields.value) {
      const cleanedParts = form.damageParts
        .filter((part) => part.formula.trim().length > 0)
        .map((part) => ({ ...part }));

      if (cleanedParts.length > 0) {
        result.damageParts = cleanedParts;
      }

      const cleanedAlternatives = buildDamageAlternatives();

      if (cleanedAlternatives.length > 0) {
        result.damageAlternatives = cleanedAlternatives;
      }

      // Спасбросок ЗАМЕНЯЕТ бросок попадания: при наличии спаса бонус атаки
      // не пишется (как у оружия со спасброском). Автопопадание тоже
      // отменяет бросок — пустой бонус без него значит атаку с +0.
      if (hasSave.value) {
        result.saveType = form.saveType;

        if (form.saveDC !== null) {
          result.saveDC = form.saveDC;
        }

        result.saveEffect = form.saveEffect;
      } else if (!form.autoHit && form.attackBonus !== null) {
        result.attackBonus = form.attackBonus;
      }

      // Автопопадание — тот же флаг, что у заклинаний: пишется при любом
      // спасброске и области, а разбор целей читает его одинаково
      if (form.autoHit) {
        result.autoHit = true;
      }

      if (form.useArea) {
        result.areaOfEffect = buildAreaOfEffect(
          {
            shape: form.areaShape,
            size: form.areaSize,
            width: form.areaWidth,
            height: form.areaHeight,
            unit: form.areaUnit,
            resizable: form.areaResizable || undefined,
          },
          props.action?.areaOfEffect,
        );
      }

      result.rangeType = form.rangeType;
      result.distanceUnit = form.distanceUnit;

      // «Рукопашная или дальнобойная» хранит обе дальности сразу
      if (isReachEnabled.value) {
        result.reach = form.reach;
      }

      if (isRangeEnabled.value && form.rangeNormal > 0) {
        result.range = { normal: form.rangeNormal };

        if (form.rangeLong > 0) {
          result.range.long = form.rangeLong;
        }
      }
    }

    if (form.activeEffects.length > 0) {
      result.activeEffects = form.activeEffects.map((effect) => ({
        ...effect,
      }));
    }

    // Перезарядка есть и у особенности («Легендарное сопротивление»), поэтому
    // стоит вне боевых полей: те пишутся только у действия.
    if (form.recharge !== 'none') {
      result.recharge = form.recharge;
    }

    // «Раз в N ходов» с перезарядкой не сочетается: выбрана она — поле скрыто
    // и не пишется
    const cooldownTurns = isCooldownShown.value
      ? normalizeCooldownTurns(form.cooldownTurns)
      : undefined;

    if (cooldownTurns !== undefined) {
      result.cooldownTurns = cooldownTurns;
    }

    // Счётчик «провал в успех» ведёт движок (`saveOverride.ts`) — только у черты
    if (
      props.mode === 'trait'
      && form.saveSuccessPerDay !== null
      && form.saveSuccessPerDay > 0
    ) {
      result.saveSuccessPerDay = form.saveSuccessPerDay;
    }

    return result;
  }

  /** Сохраняет действие/черту */
  function handleSave(): void {
    if (!form.name.trim() || damageFormulaInvalid.value) {
      return;
    }

    const action = buildAction();

    emit('save', action, props.index);
    isOpen.value = false;
  }
</script>

<template>
  <DetailWindow
    v-model:open="isOpen"
    :kind="windowKind"
    :kind-label="windowLabel"
    :title="form.name"
    :subtitle="form.nameEn"
    :initial-width="600"
    :initial-height="600"
    :min-width="420"
    :min-height="300"
    :z-index="zIndex"
    :modal-id="modalId"
    :saved-position="savedPosition"
    :saved-size="savedSize"
    persist-key="CreatureActionFormModal"
    @bring-to-front="emit('bring-to-front')"
  >
    <template #default>
      <SystemTabs
        :items="tabItems"
        :class="DETAIL_COLUMN_CLASS"
        :ui="DETAIL_TABS_UI"
      >
        <!-- Вкладка «Основное» -->
        <template #general>
          <div class="flex flex-col gap-4">
            <FormSection
              :title="DEFINITION_FORM_LABELS.generalTitle"
              icon="tabler:id"
            >
              <div class="flex flex-col gap-3">
                <div class="grid grid-cols-2 gap-3">
                  <UFormField :label="FORM_FIELD_LABELS.name">
                    <UInput
                      v-model="form.name"
                      :placeholder="CREATURE_ACTION_FORM_LABELS.namePlaceholder"
                      class="w-full"
                    />
                  </UFormField>

                  <UFormField :label="FORM_FIELD_LABELS.nameEn">
                    <UInput
                      v-model="form.nameEn"
                      placeholder="Multiattack"
                      class="w-full"
                    />
                  </UFormField>
                </div>

                <UFormField :label="CREATURE_ACTION_FORM_LABELS.recharge">
                  <USelect
                    v-model="form.recharge"
                    :items="rechargeItems"
                    value-key="value"
                    label-key="label"
                    class="w-full"
                    :portal="false"
                  />
                </UFormField>

                <UFormField
                  v-if="isCooldownShown"
                  :label="CREATURE_ACTION_LIMIT_LABELS.cooldownField"
                  :help="CREATURE_ACTION_LIMIT_LABELS.cooldownHint"
                >
                  <!-- Меньше двух ходов поле не опускается, и пустым его
                  кнопками не сделать: снять ограничение можно только сбросом -->
                  <div class="flex items-center gap-2">
                    <UInputNumber
                      v-model="form.cooldownTurns"
                      :min="MIN_COOLDOWN_TURNS"
                      :max="MAX_COOLDOWN_TURNS"
                      :placeholder="CREATURE_ACTION_LIMIT_LABELS.cooldownEmpty"
                      class="w-32"
                    />

                    <UButton
                      v-if="isCooldownSet"
                      icon="tabler:x"
                      color="neutral"
                      variant="ghost"
                      :label="CREATURE_ACTION_LIMIT_LABELS.cooldownClear"
                      @click.left.exact.prevent="clearCooldownTurns"
                    />
                  </div>
                </UFormField>

                <UFormField
                  v-if="mode === 'trait'"
                  :label="CREATURE_ACTION_FORM_LABELS.saveSuccessPerDay"
                  :help="CREATURE_ACTION_FORM_LABELS.saveSuccessPerDayHint"
                >
                  <UInputNumber
                    v-model="form.saveSuccessPerDay"
                    :min="0"
                    :max="MAX_SAVE_OVERRIDE_USES"
                    :placeholder="
                      CREATURE_ACTION_FORM_LABELS.saveSuccessPerDayPlaceholder
                    "
                    class="w-32"
                  />
                </UFormField>
              </div>
            </FormSection>

            <FormSection
              :title="FORM_FIELD_LABELS.description"
              icon="tabler:file-text"
              flush
            >
              <RichTextEditor
                v-model="form.description"
                :placeholder="
                  CREATURE_ACTION_FORM_LABELS.descriptionPlaceholder
                "
                :class="FORM_SECTION_EDITOR_CLASS"
              />
            </FormSection>
          </div>
        </template>

        <!-- Вкладка «Боевые параметры» (только у действий) -->
        <template #combat>
          <div class="flex flex-col gap-4">
            <FormSection
              :title="CREATURE_ACTION_FORM_LABELS.attackTitle"
              icon="tabler:crosshair"
            >
              <div class="flex flex-col gap-3">
                <div class="grid grid-cols-2 gap-3">
                  <UFormField :label="FORM_FIELD_LABELS.attackType">
                    <USelect
                      v-model="form.rangeType"
                      :items="rangeTypeItems"
                      value-key="value"
                      class="w-full"
                      :portal="false"
                    />
                  </UFormField>

                  <UFormField
                    v-if="isAttackBonusShown"
                    :label="CREATURE_ACTION_FORM_LABELS.attackBonus"
                  >
                    <UInput
                      v-model="form.attackBonus"
                      type="number"
                      :placeholder="
                        CREATURE_ACTION_FORM_LABELS.attackBonusPlaceholder
                      "
                      class="w-full"
                    />
                  </UFormField>
                </div>

                <UCheckbox
                  v-model="form.autoHit"
                  :label="CREATURE_ACTION_FORM_LABELS.autoHit"
                />
              </div>
            </FormSection>

            <!-- Урон (единая со заклинаниями и оружием система частей) -->
            <FormSection
              :title="CREATURE_ACTION_FORM_LABELS.damageTitle"
              icon="tabler:swords"
              :hint="CREATURE_ACTION_FORM_LABELS.damageHint"
            >
              <DamagePartsEditor
                v-model="form.damageParts"
                :damage-type-options="damageTypeOptions"
                :include-spell-modifier="false"
                :hide-modifiers="true"
                :allow-empty="true"
              />
            </FormSection>

            <!-- Урон «или»: сразу под основным — он его и заменяет -->
            <CreatureDamageAlternativesEditor
              v-model="form.damageAlternatives"
              :base-parts="form.damageParts"
              :damage-type-options="damageTypeOptions"
              :has-area="form.useArea"
            />

            <!-- Спасбросок (заменяет бросок попадания) -->
            <FormSection
              :title="FORM_FIELD_LABELS.savingThrow"
              icon="tabler:shield"
            >
              <div class="grid grid-cols-3 gap-3">
                <UFormField :label="CREATURE_ACTION_FORM_LABELS.saveTypeShort">
                  <USelect
                    v-model="form.saveType"
                    :items="SAVE_TYPE_OPTIONS"
                    value-key="value"
                    class="w-full"
                    :portal="false"
                  />
                </UFormField>

                <UFormField
                  v-if="hasSave"
                  :label="FORM_FIELD_LABELS.saveDc"
                >
                  <UInput
                    v-model.number="form.saveDC"
                    type="number"
                    :min="1"
                    placeholder="15"
                    class="w-full"
                  />
                </UFormField>

                <UFormField
                  v-if="hasSave"
                  :label="FORM_FIELD_LABELS.saveEffect"
                >
                  <USelect
                    v-model="form.saveEffect"
                    :items="SAVE_EFFECT_OPTIONS"
                    value-key="value"
                    class="w-full"
                    :portal="false"
                  />
                </UFormField>
              </div>
            </FormSection>

            <!-- Область действия (дыхательное оружие и т.п.) -->
            <FormSection
              :title="CREATURE_ACTION_FORM_LABELS.areaTitle"
              icon="tabler:circle-dashed"
              :has-content="form.useArea"
            >
              <template #actions>
                <USwitch
                  v-model="form.useArea"
                  :aria-label="CREATURE_ACTION_FORM_LABELS.areaTitle"
                />
              </template>

              <div class="grid grid-cols-3 gap-3">
                <UFormField :label="AREA_FIELD_LABELS.shape">
                  <USelect
                    v-model="form.areaShape"
                    :items="AREA_SHAPE_OPTIONS"
                    value-key="value"
                    class="w-full"
                    :portal="false"
                  />
                </UFormField>

                <UFormField :label="areaSizeLabel">
                  <UInput
                    v-model.number="areaSizeInWorld"
                    type="number"
                    :min="0"
                    class="w-full"
                  />
                </UFormField>

                <UFormField :label="FORM_FIELD_LABELS.unitShort">
                  <WorldUnitSelect
                    v-model="areaUnitInWorld"
                    size="md"
                    :portal="false"
                  />
                </UFormField>

                <UFormField
                  v-if="showAreaWidth"
                  :label="AREA_FIELD_LABELS.width"
                >
                  <UInput
                    v-model.number="areaWidthInWorld"
                    type="number"
                    :min="0"
                    class="w-full"
                  />
                </UFormField>

                <UFormField
                  v-if="showAreaHeight"
                  :label="AREA_FIELD_LABELS.height"
                >
                  <UInput
                    v-model.number="areaHeightInWorld"
                    type="number"
                    :min="0"
                    class="w-full"
                  />
                </UFormField>

                <p
                  v-if="areaHeightHint"
                  class="col-span-3 text-xs text-dimmed"
                >
                  {{ areaHeightHint }}
                </p>

                <div class="col-span-3">
                  <UCheckbox
                    v-model="form.areaResizable"
                    :label="AREA_FIELD_LABELS.resizable"
                  />
                </div>
              </div>
            </FormSection>

            <!-- Дистанция -->
            <FormSection
              :title="FORM_FIELD_LABELS.range"
              icon="tabler:ruler-measure"
            >
              <template #actions>
                <WorldUnitSelect
                  v-model="distanceUnitInWorld"
                  size="xs"
                  class="w-36"
                  :portal="false"
                />
              </template>

              <div class="grid grid-cols-3 gap-3">
                <!-- Досягаемость -->
                <UFormField :label="RANGE_FIELD_LABELS.reach">
                  <UInput
                    v-model.number="reachInWorld"
                    type="number"
                    :min="reachStep"
                    :step="reachStep"
                    :disabled="!isReachEnabled"
                    class="w-full"
                  />
                </UFormField>

                <!-- Нормальная -->
                <UFormField :label="RANGE_FIELD_LABELS.normal">
                  <UInput
                    v-model.number="rangeNormalInWorld"
                    type="number"
                    :min="0"
                    :disabled="!isRangeEnabled"
                    class="w-full"
                  />
                </UFormField>

                <!-- Максимальная -->
                <UFormField :label="RANGE_FIELD_LABELS.long">
                  <UInput
                    v-model.number="rangeLongInWorld"
                    type="number"
                    :min="0"
                    :disabled="!isRangeEnabled"
                    class="w-full"
                  />
                </UFormField>
              </div>

              <p
                v-if="distanceHint"
                class="mt-2 text-xs text-dimmed"
              >
                {{ distanceHint }}
              </p>
            </FormSection>
          </div>
        </template>

        <!-- Вкладка «Эффекты» -->
        <template #effects>
          <FormSection
            :title="CREATURE_ACTION_FORM_LABELS.effectsTitle"
            icon="tabler:sparkles"
            :add-label="MODAL_BUTTON_LABELS.addEffect"
            @add="openEffectEditor(-1)"
          >
            <p
              v-if="form.activeEffects.length === 0"
              class="py-2 text-center text-xs text-dimmed"
            >
              {{ CREATURE_ACTION_FORM_LABELS.effectsEmpty }}
            </p>

            <div
              v-else
              class="space-y-1"
            >
              <div
                v-for="(effect, effectIndex) in form.activeEffects"
                :key="effect.id"
                class="flex items-center gap-2 rounded-lg border border-default/50 bg-elevated/30 px-3 py-2"
                :class="{ 'opacity-50 grayscale': effect.disabled }"
              >
                <UIcon
                  :name="effect.icon || 'tabler:sparkles'"
                  class="size-4 shrink-0 text-primary"
                />

                <div class="min-w-0 flex-1">
                  <div class="truncate text-sm font-medium text-toned">
                    {{ effect.name }}
                  </div>

                  <div
                    v-if="effect.changes.length > 0 || effect.flags.length > 0"
                    class="text-xs text-dimmed"
                  >
                    {{
                      formatCountWord(
                        effect.changes.length,
                        CREATURE_ACTION_FORM_LABELS.changesWord,
                      )
                    }},
                    {{
                      formatCountWord(
                        effect.flags.length,
                        CREATURE_ACTION_FORM_LABELS.flagsWord,
                      )
                    }}
                  </div>
                </div>

                <USwitch
                  :model-value="!effect.disabled"
                  size="sm"
                  :title="
                    effect.disabled
                      ? CREATURE_ACTION_FORM_LABELS.effectEnable
                      : CREATURE_ACTION_FORM_LABELS.effectDisable
                  "
                  @update:model-value="toggleEffect(effectIndex)"
                />

                <UButton
                  color="neutral"
                  variant="ghost"
                  icon="tabler:edit"
                  size="xs"
                  :title="CREATURE_ACTION_FORM_LABELS.effectEdit"
                  @click.left.exact.prevent="openEffectEditor(effectIndex)"
                />

                <UButton
                  color="error"
                  variant="ghost"
                  icon="tabler:trash"
                  size="xs"
                  :title="CREATURE_ACTION_FORM_LABELS.effectRemove"
                  @click.left.exact.prevent="removeEffect(effectIndex)"
                />
              </div>
            </div>
          </FormSection>
        </template>
      </SystemTabs>
    </template>

    <template #footer>
      <div class="flex w-full items-center justify-end gap-3">
        <UButton
          variant="ghost"
          color="neutral"
          @click.left.exact.prevent="isOpen = false"
        >
          {{ MODAL_BUTTON_LABELS.cancel }}
        </UButton>

        <UButton
          color="primary"
          :disabled="!form.name.trim() || damageFormulaInvalid"
          @click.left.exact.prevent="handleSave"
        >
          {{ MODAL_BUTTON_LABELS.save }}
        </UButton>
      </div>
    </template>
  </DetailWindow>
</template>
