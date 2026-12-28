import type { ComputedRef, Ref } from 'vue';

/**
 * Форма настроек токена в окнах настроек персонажа и существа.
 *
 * Картинка, размер, отношение, зрение и свет токена у двух окон совпадают до
 * буквы: одно чтение из сущности, одна проверка «изменилось ли» и одна сборка
 * токена для записи. Разойдись они — одно из окон открывалось бы уже
 * «изменённым» либо теряло поле при сохранении.
 */
import type {
  LightEmitter,
  TokenDispositionSetting,
  TokenSettings,
} from '@vtt/shared';
import type {
  DnDSceneEntity,
  DnDSenseRanges,
  HpDisplayMode,
  SenseRanges,
} from '@vtt/shared/system/dnd.js';

import type { TokenVisionSettings } from '../ui/actor/tokenVision';

import { computed, ref } from 'vue';

import { TOKEN_SCALE_DEFAULT } from '@/core/tokenConsts';
import {
  createDefaultLightEmitter,
  getServerBaseUrl,
  typedObjectEntries,
} from '@vtt/shared';
import {
  NO_SENSES,
  OWN_SENSE_KINDS,
  readOwnSenses,
  resolveCreatureTokenScale,
} from '@vtt/shared/system/dnd.js';

import { TOKEN_IMAGE_ROTATION_DEFAULT } from '../ui/actor/constants';
import { readTokenVision } from '../ui/actor/tokenVision';
import {
  TOKEN_TEXTURE_POSITION_DEFAULT,
  TOKEN_TEXTURE_SCALE_DEFAULT,
  TOKEN_TINT_DEFAULT,
} from './useTokenPreview';
import { useWorldDistance } from './worldDistance';

/** Настройки токена без пропусков — то, что правит окно настроек */
export interface TokenSettingsForm {
  imageUrl: string;
  frameUrl: string;
  /** Размер токена в клетках */
  scale: number;
  textureScale: number;
  textureX: number;
  textureY: number;
  rotation: number;
  tint: string;
  disposition: TokenDispositionSetting;
  showName: boolean;
  /** Вид ХП над токеном; не задан — берётся вид по умолчанию для мира */
  hpDisplayMode: HpDisplayMode | undefined;
  /** Переключатель «Вращение»: стрелка и поворот при круговом обзоре */
  facingEnabled: boolean;
}

/** Отношение токена, когда оно не задано: враждебный */
const TOKEN_DISPOSITION_DEFAULT: TokenDispositionSetting = 'hostile';

/** Форма до первого чтения сущности */
const TOKEN_SETTINGS_FORM_DEFAULT: TokenSettingsForm = {
  imageUrl: '',
  frameUrl: '',
  scale: TOKEN_SCALE_DEFAULT,
  textureScale: TOKEN_TEXTURE_SCALE_DEFAULT,
  textureX: TOKEN_TEXTURE_POSITION_DEFAULT,
  textureY: TOKEN_TEXTURE_POSITION_DEFAULT,
  rotation: TOKEN_IMAGE_ROTATION_DEFAULT,
  tint: TOKEN_TINT_DEFAULT,
  disposition: TOKEN_DISPOSITION_DEFAULT,
  showName: false,
  hpDisplayMode: undefined,
  facingEnabled: false,
};

/** Папка общих файлов мира в путях картинок */
const WORLD_PUBLIC_PREFIX = 'public/';

const PUBLIC_PREFIX_REGEX = /^public\//;

/**
 * Настройки токена сущности для полей формы. Это же чтение — база сравнения
 * «есть ли изменения».
 *
 * @param entity - персонаж или существо
 * @returns настройки токена без пропусков
 */
export function readTokenSettingsForm(
  entity: DnDSceneEntity,
): TokenSettingsForm {
  const { token } = entity;

  return {
    imageUrl: token?.imageUrl || '',
    frameUrl: token?.frameUrl || '',
    scale: resolveCreatureTokenScale(entity),
    textureScale: token?.textureScale ?? TOKEN_TEXTURE_SCALE_DEFAULT,
    textureX: token?.textureX ?? TOKEN_TEXTURE_POSITION_DEFAULT,
    textureY: token?.textureY ?? TOKEN_TEXTURE_POSITION_DEFAULT,
    rotation: token?.rotation ?? TOKEN_IMAGE_ROTATION_DEFAULT,
    tint: token?.tint || TOKEN_TINT_DEFAULT,
    disposition: token?.disposition || TOKEN_DISPOSITION_DEFAULT,
    showName: token?.showName ?? false,
    hpDisplayMode: token?.hpDisplayMode,
    facingEnabled: token?.facingEnabled ?? false,
  };
}

/**
 * Адрес картинки или рамки токена для показа в окне.
 *
 * Не `getAssetUrl` из `@vtt/shared`: тот не знает рамок приложения
 * (`token-frames/`) и общих файлов мира (`public/` → `world-assets/`), а окно
 * настроек показывает и то и другое.
 *
 * @param url - путь из настроек токена: полный адрес, рамка приложения либо
 * файл мира
 * @param port - порт сервера мира; без него файл мира берётся относительно
 * страницы
 * @returns адрес для `src`; пусто, если путь не задан
 */
export function resolveTokenAssetUrl(
  url: string,
  port: number | undefined,
): string {
  if (!url) {
    return '';
  }

  if (
    url.startsWith('http://')
    || url.startsWith('https://')
    || url.startsWith('blob:')
    || url.startsWith('data:')
  ) {
    return url;
  }

  if (url.includes('token-frames/')) {
    const withoutLeadingSlash = url.startsWith('/') ? url.slice(1) : url;
    const cleanUrl = withoutLeadingSlash.replace(PUBLIC_PREFIX_REGEX, '');

    const framePath = cleanUrl.startsWith('assets/')
      ? cleanUrl
      : `assets/${cleanUrl}`;

    return `/${framePath}`;
  }

  if (port) {
    const cleanUrl = url.startsWith('/') ? url.slice(1) : url;

    if (cleanUrl.startsWith(WORLD_PUBLIC_PREFIX)) {
      return `${getServerBaseUrl(port)}/${cleanUrl.replace(WORLD_PUBLIC_PREFIX, 'world-assets/')}`;
    }

    // Голые имена файлов из корня мира — раздаются через /world/
    return `${getServerBaseUrl(port)}/world/${cleanUrl}`;
  }

  if (url.startsWith(WORLD_PUBLIC_PREFIX)) {
    return `/world-assets/${url.slice(WORLD_PUBLIC_PREFIX.length)}`;
  }

  return `/world/${url}`;
}

/** Возвращаемое API формы настроек токена */
export interface UseTokenSettingsFormReturn {
  tokenSettings: Ref<TokenSettingsForm>;
  visionSettings: Ref<TokenVisionSettings>;
  /** Свои дальности особых чувств — без черт и эффектов */
  senseSettings: Ref<SenseRanges>;
  lightSettings: Ref<LightEmitter>;
  /** Отличается ли форма от токена и своих чувств сущности мира */
  tokenFormChanged: ComputedRef<boolean>;
  /** Перечитать форму из сущности — при открытии окна */
  resetTokenForm: () => void;
  /** Токен для записи: сохранённый токен сущности поверх полями формы */
  buildTokenUpdate: () => TokenSettings;
  /**
   * Свои чувства для записи в `system`; `undefined` — их не меняли, и чувства
   * существа остаются строкой статблока
   */
  buildSenseUpdate: () => DnDSenseRanges | undefined;
}

/**
 * Форма настроек токена: состояние полей, признак изменений и сборка токена
 * для записи.
 *
 * @param entity - персонаж или существо, чьи настройки открыты; `null` — ещё
 * не найден
 * @returns поля формы и действия над ними
 */
export function useTokenSettingsForm(
  entity: () => DnDSceneEntity | null,
): UseTokenSettingsFormReturn {
  const { measure } = useWorldDistance();

  const tokenSettings = ref<TokenSettingsForm>({
    ...TOKEN_SETTINGS_FORM_DEFAULT,
  });

  const visionSettings = ref<TokenVisionSettings>(readTokenVision(undefined));

  const senseSettings = ref<SenseRanges>({ ...NO_SENSES });

  // Свет токена — тот же механизм, что у источников света
  const lightSettings = ref<LightEmitter>(
    createDefaultLightEmitter(measure.value.cell),
  );

  const sensesChanged = computed(() => {
    const current = entity();

    if (!current) {
      return false;
    }

    const saved = readOwnSenses(current);

    return OWN_SENSE_KINDS.some(
      (kind) => senseSettings.value[kind] !== saved[kind],
    );
  });

  const tokenFormChanged = computed(() => {
    const current = entity();

    if (!current) {
      return false;
    }

    const savedToken = readTokenSettingsForm(current);

    const tokenChanged = typedObjectEntries(tokenSettings.value).some(
      ([key, value]) => savedToken[key] !== value,
    );

    const savedVision = readTokenVision(current.token);

    const visionChanged =
      visionSettings.value.enabled !== savedVision.enabled
      || visionSettings.value.range !== savedVision.range
      || visionSettings.value.darkvision !== savedVision.darkvision
      || visionSettings.value.angle !== savedVision.angle;

    const lightChanged =
      JSON.stringify(lightSettings.value)
      !== JSON.stringify(
        current.token?.light ?? createDefaultLightEmitter(measure.value.cell),
      );

    return tokenChanged || visionChanged || lightChanged || sensesChanged.value;
  });

  function resetTokenForm(): void {
    const current = entity();

    if (!current) {
      return;
    }

    tokenSettings.value = readTokenSettingsForm(current);
    visionSettings.value = readTokenVision(current.token);
    senseSettings.value = { ...readOwnSenses(current) };

    lightSettings.value = current.token?.light
      ? { ...current.token.light }
      : createDefaultLightEmitter(measure.value.cell);
  }

  function buildTokenUpdate(): TokenSettings {
    // Сущность принадлежит стору хоста — правки собираем в новом объекте,
    // а состояние возвращается сверху после записи
    return {
      ...entity()?.token,
      ...tokenSettings.value,
      vision: { ...visionSettings.value },
      light: { ...lightSettings.value },
      // Свет правится в единице мира (VTTG 0.9.945): единица — рядом с
      // числами, иначе сущность, которой ещё нет в мире, приложение прочтёт
      // в футах. Зрение — футы правил и от неё не зависит
      distanceUnit: measure.value.small,
    };
  }

  function buildSenseUpdate(): DnDSenseRanges | undefined {
    return sensesChanged.value ? { ...senseSettings.value } : undefined;
  }

  return {
    tokenSettings,
    visionSettings,
    senseSettings,
    lightSettings,
    tokenFormChanged,
    resetTokenForm,
    buildTokenUpdate,
    buildSenseUpdate,
  };
}
