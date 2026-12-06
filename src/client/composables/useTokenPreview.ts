/**
 * Композабл превью токена в модалках настроек (актёр и существо).
 *
 * Инкапсулирует общую логику предпросмотра токена:
 * - вычисление отображаемого размера с учётом размера существа и ограничения,
 *   чтобы крупные токены целиком помещались в область превью;
 * - CSS-трансформацию изображения токена (`buildTokenImageStyle`);
 * - перетаскивание изображения мышью и зум колесом.
 */
import type { ComputedRef, Ref } from 'vue';

import { computed, onScopeDispose, ref } from 'vue';

/** Минимальный зум изображения внутри токена */
export const TEXTURE_SCALE_MIN = 0.1;

/** Максимальный зум изображения внутри токена */
export const TEXTURE_SCALE_MAX = 5;

/** Чувствительность зума изображения колесом мыши */
const TEXTURE_WHEEL_SENSITIVITY = 0.001;

/**
 * Тинт токена по умолчанию — белый, то есть изображение без подкраски.
 *
 * У хоста в `@/core/tokenConsts` своего значения для тинта нет, поэтому держим
 * его здесь — рядом с остальными умолчаниями превью, общими для актёра и
 * существа.
 */
export const TOKEN_TINT_DEFAULT = '#ffffff';

/** Масштаб картинки внутри токена по умолчанию — как нарисовано */
export const TOKEN_TEXTURE_SCALE_DEFAULT = 1;

/** Положение картинки внутри токена по умолчанию — по центру */
export const TOKEN_TEXTURE_POSITION_DEFAULT = 0.5;

/** Подмножество настроек токена, необходимое для превью */
export interface TokenPreviewSettings {
  /** Множитель размера токена (размер существа: 1 — средний, 2 — большой и т.д.) */
  scale: number;
  /** Зум изображения внутри токена */
  textureScale: number;
  /** Смещение изображения по X (0..1, где 0.5 — центр) */
  textureX: number;
  /** Смещение изображения по Y (0..1, где 0.5 — центр) */
  textureY: number;
  /** Поворот изображения в градусах */
  rotation: number;
}

/** CSS-стиль трансформации изображения токена */
export interface TokenImageStyle {
  transform: string;
  transformOrigin: string;
}

/** Размеры превью: сторона среднего токена и предел для крупных, px */
export interface TokenPreviewSize {
  base: number;
  max: number;
}

/** Возвращаемое composable API превью токена */
export interface UseTokenPreviewReturn {
  /** Отображаемый размер токена в превью (px), ограниченный для крупных существ */
  previewTokenSize: ComputedRef<number>;
  /** Начать перетаскивание изображения токена */
  handleTokenMouseDown: (event: MouseEvent) => void;
  /** Зум изображения токена колесом мыши */
  handleTokenWheel: (event: WheelEvent) => void;
}

/**
 * Стиль картинки внутри токена: положение, зум и поворот. Отдельная функция —
 * тем же правилом рисуются и большое превью, и мини-токен в шапке окна.
 *
 * @param settings - настройки картинки токена
 * @returns стиль трансформации
 */
export function buildTokenImageStyle(
  settings: TokenPreviewSettings,
): TokenImageStyle {
  const { textureScale, textureX, textureY, rotation } = settings;

  // Порядок: translate → scale → rotate (CSS читает справа налево).
  // translate последний = независим от scale, как в PixiJS.
  return {
    transform: `translate(${(textureX - TOKEN_TEXTURE_POSITION_DEFAULT) * 100}%, ${(textureY - TOKEN_TEXTURE_POSITION_DEFAULT) * 100}%) scale(${textureScale}) rotate(${rotation}deg)`,
    transformOrigin: 'center center',
  };
}

/**
 * Превью токена для модалок настроек.
 *
 * @param tokenSettings - Реактивные настройки токена (минимум поля {@link TokenPreviewSettings}).
 * @param canEdit - Может ли текущий пользователь редактировать токен.
 * @param size - Размеры превью.
 * @returns Размер превью и обработчики перетаскивания/зума.
 */
export function useTokenPreview<TSettings extends TokenPreviewSettings>(
  tokenSettings: Ref<TSettings>,
  canEdit: ComputedRef<boolean>,
  size: TokenPreviewSize,
): UseTokenPreviewReturn {
  // Отображаемый размер токена: масштабируется на размер существа
  // (Большой ×2, Огромный ×3 и т.д.), но ограничен, чтобы крупные токены
  // целиком помещались в область превью.
  const previewTokenSize = computed(() =>
    Math.min(size.base * tokenSettings.value.scale, size.max),
  );

  const isDraggingToken = ref(false);
  const dragStart = ref({ x: 0, y: 0 });
  const initialTexturePos = ref({ x: 0, y: 0 });

  function handleTokenMouseMove(event: MouseEvent) {
    if (!isDraggingToken.value) {
      return;
    }

    const deltaX = event.clientX - dragStart.value.x;
    const deltaY = event.clientY - dragStart.value.y;

    // Чувствительность зависит от отображаемого размера, чтобы перетаскивание
    // ощущалось 1:1 независимо от размера токена.
    const sensitivity = 1 / previewTokenSize.value;

    // Запись новым объектом, а не полем: настройки приходят во вкладку
    // моделью, и правка поля меняла бы объект родителя мимо события
    tokenSettings.value = {
      ...tokenSettings.value,
      textureX: initialTexturePos.value.x + deltaX * sensitivity,
      textureY: initialTexturePos.value.y + deltaY * sensitivity,
    };
  }

  function stopDragging() {
    isDraggingToken.value = false;
    window.removeEventListener('mousemove', handleTokenMouseMove);
    window.removeEventListener('mouseup', stopDragging);
  }

  function handleTokenMouseDown(event: MouseEvent) {
    if (!canEdit.value) {
      return;
    }

    isDraggingToken.value = true;
    dragStart.value = { x: event.clientX, y: event.clientY };

    initialTexturePos.value = {
      x: tokenSettings.value.textureX,
      y: tokenSettings.value.textureY,
    };

    window.addEventListener('mousemove', handleTokenMouseMove);
    window.addEventListener('mouseup', stopDragging);
  }

  function handleTokenWheel(event: WheelEvent) {
    if (!canEdit.value) {
      return;
    }

    const delta = event.deltaY * -TEXTURE_WHEEL_SENSITIVITY;

    tokenSettings.value = {
      ...tokenSettings.value,
      textureScale: Math.max(
        TEXTURE_SCALE_MIN,
        Math.min(TEXTURE_SCALE_MAX, tokenSettings.value.textureScale + delta),
      ),
    };
  }

  // Снимаем глобальные слушатели, если компонент размонтирован во время перетаскивания.
  onScopeDispose(stopDragging);

  return {
    previewTokenSize,
    handleTokenMouseDown,
    handleTokenWheel,
  };
}
