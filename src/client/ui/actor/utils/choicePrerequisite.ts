import { markdownToPlainText } from '@vtt/shared/system/dnd.js';

/** Подпись, с которой сайт начинает сам текст: «Требования:», «Требование:». */
const PREREQUISITE_LABEL = /^требовани[ея]\s*:\s*/iu;

/**
 * Текст требований варианта без подписи и разметки.
 *
 * Подпись «Требования:» ставит сам лист, а в записях сайта она бывает частью
 * текста — без разбора выходило «Требования: Требования: …». Ссылки же в
 * короткой строке показывались адресом целиком.
 *
 * @param prerequisite - требования, как они записаны у варианта
 * @returns текст требований; `undefined`, если показывать нечего
 */
export function choicePrerequisiteText(
  prerequisite: string | undefined,
): string | undefined {
  if (!prerequisite) {
    return undefined;
  }

  return (
    markdownToPlainText(prerequisite).replace(PREREQUISITE_LABEL, '')
    || undefined
  );
}
