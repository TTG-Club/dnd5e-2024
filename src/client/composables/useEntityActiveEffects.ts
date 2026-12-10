import type { ComputedRef, Ref } from 'vue';

import type { ActiveEffect, ConditionRef } from '@vtt/shared/system/dnd.js';

import { computed } from 'vue';

import {
  buildConditionActiveEffect,
  canEscapeEffect,
  isEffectDormant,
  resolveEffectConditionKey,
  withInitializedDuration,
} from '@vtt/shared/system/dnd.js';

import { changeEntityCombatState } from './entityCombatWrite';

/** Что нужно хуку: откуда читать эффекты и куда отдавать изменённый список */
export interface EntityActiveEffectsOptions {
  /** Активные эффекты сущности (актёра или существа) */
  effects: Ref<readonly ActiveEffect[]> | ComputedRef<readonly ActiveEffect[]>;

  /**
   * Записать новый список эффектов в сущность. Вызывающий лист сам решает, как
   * именно (свой эмит `update:actor` либо `update:creature`) и нужно ли
   * немедленное сохранение.
   */
  onChange: (effects: ActiveEffect[]) => void;
}

/**
 * Настроенный ли это эффект, а не наложенное состояние: у применения и
 * включения есть кнопка или переключатель, у ауры — радиус и круг
 * получателей. Готовое состояние внутри не делает их плиткой: аура
 * «Испуганный» спряталась бы с листа, и снять её было бы нечем.
 *
 * @param effect - эффект сущности
 * @returns `true` для применения, включения и ауры
 */
function isConfiguredEffect(effect: ActiveEffect): boolean {
  return effect.activation !== undefined || effect.aura !== undefined;
}

/**
 * Свой ли это эффект для листа — со строкой в списке, а не плиткой состояния.
 * Признак — опознанный ключ состояния, а не источник: длящуюся нагрузку
 * области движок тоже помечает `condition`, и по источнику она пропала бы с
 * листа совсем. Настроенный эффект (`isConfiguredEffect`) — всегда свой, даже
 * с состоянием внутри.
 *
 * @param effect - эффект сущности
 * @returns `true`, если эффект показывают строкой
 */
function isCustomEffect(effect: ActiveEffect): boolean {
  return (
    isConfiguredEffect(effect)
    || resolveEffectConditionKey(effect) === undefined
  );
}

/**
 * Эффекты-состояния с действием «вырваться». Строки у них нет — их показывает
 * плитка состояния, — а кнопка нужна: «Схваченный» от щупальца снимают
 * проверкой, и без кнопки носителю нечем её начать.
 *
 * @param effects - эффекты сущности
 * @returns действующие эффекты-состояния с блоком «вырваться»
 */
export function listConditionEscapeEffects(
  effects: readonly ActiveEffect[],
): ActiveEffect[] {
  return effects.filter(
    (effect) =>
      effect.escape !== undefined
      && !effect.disabled
      && !isCustomEffect(effect),
  );
}

/**
 * Эффекты, из которых сущность может вырваться сама, — кнопками над хотбаром
 * у выделенной фишки. Аура, которая раздаёт эффект другим, и спящий шаблон
 * применения носителя не держат — из них вырываться не из чего.
 *
 * @param effects - эффекты сущности
 * @returns действующие на носителя эффекты, выход из которых доступен ему
 */
export function listSelfEscapeEffects(
  effects: readonly ActiveEffect[],
): ActiveEffect[] {
  return effects.filter(
    (effect) =>
      canEscapeEffect(effect, 'self')
      && !(effect.aura && !effect.aura.applyToSelf)
      && !(effect.activation !== undefined && isEffectDormant(effect)),
  );
}

/**
 * Список эффектов без наложенного состояния. Шаблоны применения, включения и
 * ауры с этим состоянием — не наложенное состояние, плитка их не снимает:
 * у них своя строка с удалением.
 *
 * @param effects - эффекты сущности
 * @param key - ключ снимаемого состояния
 * @returns эффекты, которые остаются
 */
export function dropConditionEffects(
  effects: readonly ActiveEffect[],
  key: ConditionRef,
): ActiveEffect[] {
  return effects.filter(
    (effect) =>
      isConfiguredEffect(effect) || resolveEffectConditionKey(effect) !== key,
  );
}

/**
 * Снимает состояние с сущности мира боевым каналом — тем же, каким его
 * снимает «вырваться»: сервер видит, какое состояние ушло, и будит
 * срабатывания «когда состояние снимается» («Ошеломлённый» иллитида уходит
 * вместе с захватом). Простое сохранение листа их не разбудило бы.
 *
 * @param entityId - сущность
 * @param key - ключ снимаемого состояния
 * @returns `true`, если снятие ушло; нет соединения или сущности — `false`
 */
export function removeEntityCondition(
  entityId: string,
  key: ConditionRef,
): boolean {
  return (
    changeEntityCombatState(entityId, (entity) => ({
      ...entity,
      activeEffects: dropConditionEffects(entity.activeEffects ?? [], key),
    })) !== null
  );
}

/**
 * Общая механика вкладки эффектов для листа персонажа и листа существа:
 * список своих эффектов, включение и удаление, набор активных состояний и
 * переключение состояния.
 *
 * Оба листа показывают эффекты одинаково, поэтому логика живёт здесь одна:
 * пока она была скопирована в два компонента, правки (опознание состояния по
 * ключу, инициализация длительности) приходилось вносить дважды и они
 * расходились.
 *
 * @param options - источник эффектов и способ записи
 * @returns данные и действия вкладки эффектов
 */
export function useEntityActiveEffects(options: EntityActiveEffectsOptions) {
  /**
   * Свои эффекты — всё, что не является стандартным состоянием: состояния
   * показывает своя сетка.
   */
  const customEffects = computed<ActiveEffect[]>(() =>
    options.effects.value.filter(isCustomEffect),
  );

  /** Эффекты-состояния, из которых можно вырваться: кнопки над сеткой */
  const conditionEscapeEffects = computed<ActiveEffect[]>(() =>
    listConditionEscapeEffects(options.effects.value),
  );

  /**
   * Набор активных состояний. Состояние опознаётся по `conditionKey`, а не по
   * названию: переименованный эффект («Испуг от драконьего рыка») обязан
   * оставаться Испуганным, иначе плитка не подсвечена, а клик по ней плодит
   * второе такое же состояние.
   */
  const activeConditionKeys = computed<Set<ConditionRef>>(() => {
    const keys = new Set<ConditionRef>();

    for (const effect of options.effects.value) {
      // Аура с applyToSelf=false на источника не действует — не считаем
      // активной; спящий шаблон применения или включения — тоже
      const dormantTemplate =
        effect.activation !== undefined && isEffectDormant(effect);

      if ((effect.aura && !effect.aura.applyToSelf) || dormantTemplate) {
        continue;
      }

      const conditionKey = resolveEffectConditionKey(effect);

      if (conditionKey) {
        keys.add(conditionKey);
      }
    }

    return keys;
  });

  /**
   * Проверяет, активно ли состояние.
   *
   * @param key - ключ состояния
   * @returns `true`, если состояние активно
   */
  function isConditionActive(key: ConditionRef): boolean {
    return activeConditionKeys.value.has(key);
  }

  /**
   * Переключает состояние: снимает активное либо накладывает новое.
   *
   * @param key - ключ состояния
   */
  function toggleCondition(key: ConditionRef): void {
    const currentEffects = options.effects.value;

    if (isConditionActive(key)) {
      options.onChange(dropConditionEffects(currentEffects, key));

      return;
    }

    // Единый источник правды: builder проставляет conditionKey,
    // conditionImmunities и динамические changes Истощения
    const newEffect = buildConditionActiveEffect(key);

    if (newEffect) {
      options.onChange([...currentEffects, newEffect]);
    }
  }

  /**
   * Сохраняет эффект: новый добавляется, существующий заменяется по id.
   *
   * @param effect - эффект из окна правки
   */
  function saveEffect(effect: ActiveEffect): void {
    const currentEffects = options.effects.value;

    // Счётчик раундов заводит движок: без него длительность «3 раунда» не
    // тикает в бою и эффект висит до ручного снятия
    const preparedEffect = withInitializedDuration(effect);

    const index = currentEffects.findIndex(
      (existing) => existing.id === preparedEffect.id,
    );

    if (index === -1) {
      options.onChange([...currentEffects, preparedEffect]);

      return;
    }

    const newEffects = [...currentEffects];

    newEffects[index] = preparedEffect;
    options.onChange(newEffects);
  }

  /**
   * Удаляет эффект по идентификатору.
   *
   * @param effectId - идентификатор эффекта
   */
  function deleteEffect(effectId: string): void {
    options.onChange(
      options.effects.value.filter((effect) => effect.id !== effectId),
    );
  }

  /**
   * Включает или отключает эффект, не удаляя его.
   *
   * @param effect - переключаемый эффект
   */
  function toggleEffectStatus(effect: ActiveEffect): void {
    saveEffect({ ...effect, disabled: !effect.disabled });
  }

  return {
    customEffects,
    conditionEscapeEffects,
    activeConditionKeys,
    isConditionActive,
    toggleCondition,
    saveEffect,
    deleteEffect,
    toggleEffectStatus,
  };
}
