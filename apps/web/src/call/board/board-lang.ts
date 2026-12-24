import type { Lang } from '../../i18n';

/** Excalidraw's language code. Its list has no Uzbek: the built app serves ours under a code the product does not use (vite.config.ts). */
export const boardLang = (lang: Lang): string => (lang === 'ru' ? 'ru-RU' : lang === 'uz' && import.meta.env.PROD ? 'oc-FR' : 'en');
