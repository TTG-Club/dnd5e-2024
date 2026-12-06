/**
 * Раскладка окна эффекта, общая с окнами настроек персонажа и существа: тело
 * окна не прокручивается, шапка и ряд вкладок стоят на месте, листается
 * только содержимое вкладки.
 *
 * Лежит отдельно от `../constants.ts`: константы окон настроек тянут модуль
 * приложения, а `constants.ts` собирают тесты движка, где приложения нет.
 */

import {
  ENTITY_SETTINGS_MODAL_UI,
  ENTITY_SETTINGS_TABS_UI,
} from '../../entity-settings';
import { EFFECT_FORM_TABS_TRIGGER_CLASS } from '../constants';

/** Тело окна — как у окон настроек; ширину окно эффекта задаёт само */
export const ACTIVE_EFFECT_FORM_MODAL_UI = {
  body: ENTITY_SETTINGS_MODAL_UI.body,
};

/** Вкладки окна: содержимое листается, как в окнах настроек, поля капсулы уже */
export const EFFECT_FORM_TABS_UI = {
  ...ENTITY_SETTINGS_TABS_UI,
  trigger: EFFECT_FORM_TABS_TRIGGER_CLASS,
};
