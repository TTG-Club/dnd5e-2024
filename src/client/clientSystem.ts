import type { Component } from 'vue';

import type { ClientSystemAPI } from '@/core/systemBootstrap';

import { defineAsyncComponent } from 'vue';

import { useHealthConditionsStore } from '@/stores/healthConditionsStore';
import {
  D20_SIDES,
  dnd5eSystemInstance,
  setHpDisplayDefaultResolver,
} from '@vtt/shared/system/dnd.js';

import { promptGmRollRequest } from './composables/gmRollRequest';
import { promptInitiativeRoll } from './composables/initiativeRollPrompt';
import { promptRequestedRoll } from './composables/requestedRollPrompt';
import { DND_GROUP_RESTS } from './composables/restWorldTime';
import { registerSystemIcons } from './icons/systemIcons';
import { registerDnd5eMacros } from './macros/dnd5eMacros';
import { registerSystemDataSync } from './systemDataSync';
import ActorDeleteConfirmModal from './ui/actor/ActorDeleteConfirmModal.vue';
import QuickEquipmentModal from './ui/actor/QuickEquipmentModal.vue';
import QuickSpellsModal from './ui/actor/QuickSpellsModal.vue';
import CreatureDeleteConfirmModal from './ui/creature/CreatureDeleteConfirmModal.vue';
import QuickCreatureActionsModal from './ui/creature/QuickCreatureActionsModal.vue';
import ActiveEffectFormModal from './ui/effect/ActiveEffectFormModal.vue';
import { DND_AREA_EFFECT_TEMPLATES } from './ui/effect/areaEffectTemplates';
import SelectedEntityEscapeBar from './ui/effect/SelectedEntityEscapeBar.vue';

/**
 * Ленивая карта ВСЕХ модалок и листов системы D&D 5e (по имени файла). Glob
 * выполняется ВНУТРИ чанка системы (`systems/dnd5e/`) — ребра `core → systems`
 * не образует и всё остаётся в ленивом `system-dnd5e` чанке.
 */
const DND5E_MODAL_MODULES: Record<
  string,
  () => Promise<{ default: Component }>
> = {
  ...import.meta.glob<{ default: Component }>('./**/*Modal.vue'),
  ...import.meta.glob<{ default: Component }>('./**/*Sheet.vue'),
};

/**
 * Содержательные ПОД-МОДУЛИ системы (персонаж, предметы, существа) — Foundry-стиль
 * «модули внутри системы». Каждый — `modules/<domain>/register.ts` с экспортом
 * `register()`. Glob раскрывается при сборке системы, и под-модули попадают в
 * её единый бандл `client.js` (IIFE без отдельных чанков), который приложение
 * загружает при входе в мир на этой системе.
 */
const DND5E_CONTENT_MODULES = import.meta.glob('./modules/*/register.ts', {
  eager: true,
});

/**
 * Регистрирует все модалки/листы системы в реестре модалок по имени файла
 * (напр. `DiceRollModal`, `SpellDetailModal`, `CreatureSheet`). После этого
 * `ModalContainer` резолвит их через реестр, а не файловым glob — система
 * «владеет» своими окнами (шаг к самодостаточной папке системы).
 */
function registerDnd5eModals(api: ClientSystemAPI): void {
  for (const [path, importer] of Object.entries(DND5E_MODAL_MODULES)) {
    const fileName = path.split('/').pop();

    if (!fileName) {
      continue;
    }

    api.modal(
      fileName.replace(/\.vue$/, ''),
      // Ленивый async-компонент — как и прежний glob в ModalContainer (код
      // модалки грузится при первом открытии, не при загрузке системы).
      defineAsyncComponent(importer),
    );
  }
}

/** Type-guard: под-модуль экспортирует `register(api)`. */
function hasRegister(
  mod: unknown,
): mod is { register: (api: ClientSystemAPI) => void } {
  return (
    typeof mod === 'object'
    && mod !== null
    && 'register' in mod
    && typeof mod.register === 'function'
  );
}

/** Прогоняет `register(api)` всех содержательных под-модулей системы. */
function registerDnd5eContentModules(api: ClientSystemAPI): void {
  for (const mod of Object.values(DND5E_CONTENT_MODULES)) {
    if (hasRegister(mod)) {
      mod.register(api);
    }
  }
}

/**
 * Регистрирует клиентскую часть системы D&D 5e в реестрах ядра: ядро системы
 * (расчёты), UI-систему и системные модалки, затем содержательные под-модули
 * (персонаж, предметы, существа), которые регистрируют листы/карточки/типы.
 *
 * Имя `registerClientSystem` — конвенция: рантайм-загрузчик клиентских систем
 * (`clientSystemLoader`) вызывает именно этот экспорт у выбранной системы.
 */
export function registerClientSystem(api: ClientSystemAPI) {
  // Ядро системы (расчёты: инициатива, здоровье…) в общий реестр систем через SDK.
  // Активную систему проставляет ЗАГРУЗЧИК ПОСЛЕ регистрации (`setActive`), поэтому
  // здесь `setActiveSessionSystem`/`setActiveSystem` НЕ дублируем (потребители
  // активной системы — рантайм-код: лист/компендиум, а не сама регистрация).
  api.defineSystem(dnd5eSystemInstance);

  // Вид ХП по умолчанию задаёт мастер для мира (окно ядра «Состояния
  // здоровья»). По нему же движок решает, показывать ли игрокам хиты числом в
  // карточках урона. Стор берётся при вызове: к регистрации системы Pinia
  // хоста уже есть, но читать выбор надо свежим, а не снимком.
  setHpDisplayDefaultResolver((kind) =>
    useHealthConditionsStore().getDefaultHpDisplayMode(kind),
  );

  // UI-слоты системы: макросы + модалки удаления/эффектов/быстрые (их рендерит
  // ядро — custom-areas, удаление актёра/существа, быстрые окна) + два окна
  // броска, которые открывает ядро: инициатива (трекер боя) и спасбросок по
  // чужому запросу (адресный канал «попроси владельца сущности бросить»), и
  // окно мастера «Запросить бросок» (меню фишки и меню карты).
  api.uiSystem({
    registerMacros: registerDnd5eMacros,
    actorDeleteConfirmModal: ActorDeleteConfirmModal,
    creatureDeleteConfirmModal: CreatureDeleteConfirmModal,
    activeEffectFormModal: ActiveEffectFormModal,
    quickSpellsModal: QuickSpellsModal,
    quickSpellsLabel: 'Заклинания',
    defenseLabel: 'Класс доспеха',
    quickEquipmentModal: QuickEquipmentModal,
    quickActionsModal: QuickCreatureActionsModal,
    selectedEntityActions: SelectedEntityEscapeBar,
    promptInitiativeRoll,
    promptRequestedRoll,
    promptGmRollRequest,
    // Отдых всей группы из меню игровых часов ведущего (VTTG 0.9.743)
    groupRests: DND_GROUP_RESTS,
    // Быстрые шаблоны эффектов в окне настроек области (VTTG 0.9.1041)
    areaEffectTemplates: DND_AREA_EFFECT_TEMPLATES,
  });

  // Кубики D&D 5e (VTTG 0.9.926+): панель кубиков остаётся обычной (к4…к100),
  // крит — только на двадцатиграннике: выпавшие 20 и 1 красят итог в чате
  api.dice({ criticalSides: [D20_SIDES] });

  // Система «владеет» своими модалками (лист, просмотрщики, кубики) — регистрируем
  // их в реестре модалок, чтобы ModalContainer резолвил их через реестр.
  registerDnd5eModals(api);

  // Свои значки — раньше под-модулей: их кнопки берут имена значков из набора
  registerSystemIcons(api);

  // Содержательные под-модули: персонаж (лист), предметы (типы + карточки),
  // существа (карточка) — каждый в своей папке `modules/<domain>/register.ts`.
  registerDnd5eContentModules(api);

  // Синхронизация справочных данных системы (оружие/урон/броня/…): система сама
  // подписывается на свои `system:*` WS-события через SDK-примитив `socket:setup`.
  registerSystemDataSync();
}
