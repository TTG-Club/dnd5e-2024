/**
 * Под-модуль системы D&D 5e: ПЕРСОНАЖ.
 *
 * Регистрирует лист персонажа в реестре листов ядра. Один из «модулей внутри
 * системы» (Foundry-стиль): каждый содержательный домен (персонаж, предметы,
 * существа) — самодостаточный `register.ts`, который `clientSystem.ts`
 * подхватывает `import.meta.glob('./modules/*\/register.ts')`.
 *
 * @module systems/dnd5e/modules/character
 */

import type { ClientSystemAPI } from '@/core/systemBootstrap';

import { CHARACTER_ACTOR_TYPE } from '@vtt/shared/system/dnd.js';

import Dnd5eActorSheet from '../../ui/actor/Dnd5eActorSheet.vue';

/**
 * Кубик, у которого выпавшие 20 и 1 — критический успех и провал: они красят
 * итог броска в чате
 */
const CRITICAL_DIE_SIDES = 20;

/** Регистрирует UI персонажа D&D 5e (через SDK, без прямых импортов ядра). */
export function register(api: ClientSystemAPI): void {
  api.actorSheet({
    actorType: CHARACTER_ACTOR_TYPE,
    label: 'Персонаж',
    icon: 'tabler:user',
    component: Dnd5eActorSheet,
  });

  // Кубики D&D 5e (VTTG 0.9.926+): панель кубиков остаётся обычной (к4…к100),
  // крит — только на двадцатиграннике
  api.dice({ criticalSides: [CRITICAL_DIE_SIDES] });
}
