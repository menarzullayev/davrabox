// Vitest setup: the app loads Russian and English text on demand (i18n.ts loadLang); tests use all three languages at once.
import { loadLang } from './i18n';

await Promise.all([loadLang('ru'), loadLang('en')]);
