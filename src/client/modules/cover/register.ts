/**
 * Под-модуль системы D&D 5e: УКРЫТИЕ.
 *
 * Своих окон и карточек у него нет: он лишь подключает настройку мира
 * «Укрытие: считать автоматически» к движку — дальше её видят окно атаки,
 * спасброски и проверка дальности.
 *
 * @module systems/dnd5e/modules/cover
 */

import type { ClientSystemAPI } from '@/core/systemBootstrap';

import { connectCoverToEngine } from '../../composables/sceneCover';

/** Подключает укрытие: чтение настройки мира достаточно выполнить один раз. */
export function register(_api: ClientSystemAPI): void {
  connectCoverToEngine();
}
