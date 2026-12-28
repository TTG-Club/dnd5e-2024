/**
 * Серверная игровая система D&D 5th Edition.
 *
 * Наследует расчётную логику (initiative, модификаторы) из shared Dnd5eVttSystem.
 * Добавляет серверный lifecycle (init/destroy).
 *
 * Все расчётные функции (модификатор, бонус мастерства, AC и т.д.)
 * находятся в shared/system/dnd/calculations.ts — единый источник правды (DRY).
 *
 * Система регистрируется через ModuleRegistry.setSystem() при старте мира.
 */

import type {
  SceneEntity,
  SystemClientEventContext,
  SystemCombatStateResult,
  SystemDeferredTriggerResult,
  SystemRelatedTriggerResult,
  SystemTriggerContext,
} from '@vtt/shared';
import type {
  DndEntityLight,
  TriggerChat,
  WorldConditionDefinition,
} from '@vtt/shared/system/dnd.js';

import { isRecord } from '@vtt/shared';
import {
  announceTriggerResult,
  announceTriggerResults,
  AUTO_COVER_SETTING_KEY,
  computeEntityLight,
  Dnd5eVttSystem,
  isDndSceneEntity,
  isSettingEnabled,
  parseWorldConditionRecords,
  resolveClientEventActorId,
  setWorldConditionsSource,
} from '@vtt/shared/system/dnd.js';

import { pickServerChat } from './serverChat.js';

/** Проверенная часть API системы: чтение настроек мира */
interface SettingsApi {
  settings: { get: (key: string) => unknown };
}

/**
 * Есть ли в API системы чтение настроек (`api.settings`, VTTG 1.0.95+).
 *
 * @param api - API системы от ядра: для контракта — непрозрачное значение
 * @returns `true`, если настройки читаются
 */
function hasSettingsApi(api: unknown): api is SettingsApi {
  return (
    isRecord(api)
    && isRecord(api.settings)
    && typeof api.settings.get === 'function'
  );
}

/**
 * Чтение настроек мира из API системы.
 *
 * @param api - API системы от ядра
 * @returns функция чтения; `null` — настроек у ядра нет
 */
function pickSettingReader(api: unknown): ((key: string) => unknown) | null {
  return hasSettingsApi(api) ? (key) => api.settings.get(key) : null;
}

export class Dnd5eSystem extends Dnd5eVttSystem {
  /**
   * Состояния мира на сервере. Новый массив — только когда записи мира
   * изменились: движок кэширует слияние с каноном по ссылке на список.
   */
  private worldConditions: readonly WorldConditionDefinition[] = [];

  /**
   * Записи мира изменились (хук Ядра: после загрузки мира и после каждой правки
   * записи). Отсюда серверный движок узнаёт состояния мира — без них правила
   * «вешать автоматически» и правки канона работали бы только в браузере.
   *
   * @param items - все записи мира
   */
  onWorldItemsChanged(items: readonly unknown[]): void {
    this.worldConditions = parseWorldConditionRecords(items);
    setWorldConditionsSource(() => this.worldConditions);
  }

  /**
   * Свет сущности на сервере — без кэша по объекту сущности. Сервер правит
   * сущность на месте (эффект сняли, предмет сняли), объект остаётся тем же, и
   * кэш отдал бы прежний свет: ядро считало бы фишку светящей, когда на
   * сцене она уже погасла (расчёт «кто кого видит», VTTG 0.9.700+).
   *
   * @param entity - сущность
   * @returns свет от эффектов либо `undefined`, если светить нечем сверх фишки
   */
  // eslint-disable-next-line class-methods-use-this -- хук контракта VttSystem: ядро вызывает его на экземпляре системы
  override resolveEntityLight(entity: SceneEntity): DndEntityLight | undefined {
    return isDndSceneEntity(entity) ? computeEntityLight(entity) : undefined;
  }

  /**
   * Чтение настроек мира. Ядро отдаёт его вместе с API системы, но сами
   * значения поднимает позже запуска — поэтому хранится функция, а не снимок.
   */
  private readSetting: ((key: string) => unknown) | null = null;

  /**
   * Чат мира: сводки урона и броски ведущего система пишет сама
   * (`triggerChatPost.ts` движка). `null` — мир остановлен либо ядро чата не отдаёт.
   */
  private chat: TriggerChat | null = null;

  /** Чат на момент сообщения: ответ игрока может прийти после остановки мира */
  private readonly currentChat = (): TriggerChat | null => this.chat;

  /**
   * Считает ли этот мир укрытие сам — по своей настройке: на сервере разом
   * идут несколько миров.
   *
   * @returns `true`, если настройка включена
   */
  protected override isWorldAutoCoverEnabled(): boolean {
    return isSettingEnabled(
      AUTO_COVER_SETTING_KEY,
      this.readSetting?.(AUTO_COVER_SETTING_KEY),
    );
  }

  /**
   * Запуск мира: отсюда правила узнают, включено ли автоматическое укрытие, и
   * берут чат для своих сводок.
   *
   * @param api - API системы от ядра
   */
  override init(api: unknown): void {
    this.readSetting = pickSettingReader(api);
    this.chat = pickServerChat(api);

    // eslint-disable-next-line no-console -- журнал жизненного цикла системы: другого канала у серверной части нет
    console.log(`[${this.name}] System initialized (v${this.version})`);
  }

  override destroy(): void {
    super.destroy();
    // Движок живёт дольше мира: следующий мир не должен увидеть чужие состояния
    setWorldConditionsSource(null);
    this.readSetting = null;
    this.chat = null;

    // eslint-disable-next-line no-console -- журнал жизненного цикла системы: другого канала у серверной части нет
    console.log(`[${this.name}] System destroyed`);
  }

  // ==========================================
  //    Сводки срабатываний, которые пишет сама система
  // ==========================================
  //
  // Ниже — хуки, чью сводку ядро пишет ВСЕМ участникам: ход и ход
  // наложившего, границы сроков, часы, конец каста, боевой снимок и событие
  // клиента. Урон в них уходит с окраской боя, бросок существа ведущего —
  // «только ведущему» (`triggerChatPost.ts` движка).
  //
  // Остальные хуки не перехватываются намеренно:
  // - `syncAreaEffects`, `applyAuraTriggerEffects`, `applyMovementEffects`
  //   (зона, аура, путь, падение): их сводку ядро адресует только тем, кому
  //   видна фишка, и молчит, если писать некому. Круг видящих система не
  //   знает, и своё сообщение выдало бы скрытую или чужую фишку;
  // - `settleEntityChange`, `releaseOffSceneToken`: урона в них нет, только
  //   строка о вернувшейся фишке;
  // - `answerRollRequestOnServer`: сообщение о спасброске за мастера ядро
  //   собирает само, исхода правил в нём нет.

  /** Срабатывания хода: см. {@link Dnd5eVttSystem.runTurnEffects} */
  override runTurnEffects(
    entity: SceneEntity,
    timing: 'startOfTurn' | 'endOfTurn',
    context?: SystemTriggerContext,
  ): SystemDeferredTriggerResult {
    return announceTriggerResult(
      entity,
      super.runTurnEffects(entity, timing, context),
      this.currentChat,
    );
  }

  /** Ход наложившего: см. {@link Dnd5eVttSystem.runSourceTurnEffects} */
  override runSourceTurnEffects(
    entity: SceneEntity,
    turnActorId: string,
    timing: 'startOfTurn' | 'endOfTurn',
    context?: SystemTriggerContext,
  ): SystemDeferredTriggerResult {
    return announceTriggerResult(
      entity,
      super.runSourceTurnEffects(entity, turnActorId, timing, context),
      this.currentChat,
    );
  }

  /** Срок на границе хода: см. {@link Dnd5eVttSystem.expireTurnEffects} */
  override expireTurnEffects(
    entity: SceneEntity,
    turnActorId: string,
    timing: 'start' | 'end',
    participantIds: ReadonlySet<string>,
    context?: SystemTriggerContext,
  ): SystemDeferredTriggerResult {
    return announceTriggerResult(
      entity,
      super.expireTurnEffects(
        entity,
        turnActorId,
        timing,
        participantIds,
        context,
      ),
      this.currentChat,
    );
  }

  /** Срок в раундах: см. {@link Dnd5eVttSystem.decrementEffectDurations} */
  override decrementEffectDurations(
    entity: SceneEntity,
    context?: SystemTriggerContext,
  ): SystemDeferredTriggerResult {
    return announceTriggerResult(
      entity,
      super.decrementEffectDurations(entity, context),
      this.currentChat,
    );
  }

  /** Срок по игровым часам: см. {@link Dnd5eVttSystem.expireTimedEffects} */
  override expireTimedEffects(
    entity: SceneEntity,
    worldTime: number,
    context?: SystemTriggerContext,
  ): SystemDeferredTriggerResult {
    return announceTriggerResult(
      entity,
      super.expireTimedEffects(entity, worldTime, context),
      this.currentChat,
    );
  }

  /** Конец каста: см. {@link Dnd5eVttSystem.removeCastEffects} */
  override removeCastEffects(
    entity: SceneEntity,
    casterId: string,
    castIds: ReadonlySet<string>,
    context?: SystemTriggerContext,
  ): SystemDeferredTriggerResult {
    return announceTriggerResult(
      entity,
      super.removeCastEffects(entity, casterId, castIds, context),
      this.currentChat,
    );
  }

  /** Боевой снимок: см. {@link Dnd5eVttSystem.settleCombatState} */
  override settleCombatState(
    entity: SceneEntity,
    state: unknown,
    context?: SystemTriggerContext,
  ): SystemCombatStateResult {
    return announceTriggerResult(
      entity,
      super.settleCombatState(entity, state, context),
      this.currentChat,
    );
  }

  /** Событие клиента: см. {@link Dnd5eVttSystem.handleClientEvent} */
  override handleClientEvent(
    payload: unknown,
    context: SystemClientEventContext,
  ): SystemRelatedTriggerResult[] {
    return announceTriggerResults(
      super.handleClientEvent(payload, context),
      this.currentChat,
      {
        userId: context.userId,
        entityId: resolveClientEventActorId(payload),
      },
    );
  }
}
