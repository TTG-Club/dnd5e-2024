/**
 * Точка входа самодостаточного клиентского бандла системы D&D 5e.
 *
 * Собирается `vite.config.ts` в один IIFE-файл `dist/client.js`
 * (+ `client.css`). Модули приложения (`@/*`, `pinia`, `@nuxt/ui/composables`,
 * `@vtt/shared`…) в бандл НЕ инлайнятся — они помечены external и в рантайме
 * резолвятся из `globalThis.__VTTHost` (общие синглтоны хоста), а `vue` — из
 * `globalThis.Vue`. Инлайнятся только код `src/client/**` и движок правил
 * (`@vtt/shared/system/dnd.js` — алиас на `src/engine`).
 *
 * При загрузке через `<script>` (`/system-assets/dnd5e-2024/client.js`) файл
 * регистрирует систему сам — как любая внешняя система.
 *
 * @module systems/dnd5e/systemEntry
 */

import type { ClientSystemAPI } from '@/core/systemBootstrap';

import { SYSTEM_ID } from '@vtt/shared/system/dnd.js';

import { registerClientSystem } from './clientSystem';

import './system.css';

globalThis.VTTSystems.register(SYSTEM_ID, (api: ClientSystemAPI) => {
  registerClientSystem(api);
});

// Режим разработки (`npm run dev:hot`). В сборке `import.meta.hot` нет, и весь блок
// вместе с подгружаемым модулем из `client.js` вырезается.
if (import.meta.hot) {
  // Правка этого файла или модуля, который он импортирует (кроме `.vue` — их
  // подменяет сам Vue), исполняет файл заново. Повторный `VTTSystems.register`
  // приложение понимает как «перерегистрировать систему» — без перезагрузки
  // страницы.
  //
  // ⚠️ Вызов обязан быть записан именно так, целиком: dev-сервер ищет его в
  // тексте файла. Через переменную (`const hot = import.meta.hot`) он его не
  // находит и на любую правку перезагружает страницу.
  import.meta.hot.accept();

  const hot = import.meta.hot;

  void import('./systemDevMode').then(({ setupSystemDevMode }) => {
    setupSystemDevMode(hot);
  });
}
