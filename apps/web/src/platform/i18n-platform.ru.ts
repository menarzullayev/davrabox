// Russian strings of i18n-platform.ts, loaded only when that language is chosen (see loadLang in i18n.ts).
import type { PlatformKey } from './i18n-platform';

export const platformRu: Record<PlatformKey, string> = {
  errMediaApp: 'Нет доступа к камере или микрофону. В настройках телефона откройте Приложения, SamMeet, Разрешения, включите камеру и микрофон и повторите попытку.',
  joinLinkAsk: 'Присоединиться к встрече {code}? Вы выйдете из текущего звонка.',
  joinLinkGo: 'Присоединиться',
  joinLinkStay: 'Остаться',
};
