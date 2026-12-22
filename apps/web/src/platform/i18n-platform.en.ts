// English strings of i18n-platform.ts, loaded only when that language is chosen (see loadLang in i18n.ts).
import type { PlatformKey } from './i18n-platform';

export const platformEn: Record<PlatformKey, string> = {
  errMediaApp: 'Camera or microphone access is blocked. In your phone settings open Apps, SamMeet, Permissions, allow the camera and microphone, then try again.',
  joinLinkAsk: 'Join meeting {code}? You will leave this meeting.',
  joinLinkGo: 'Join',
  joinLinkStay: 'Stay',
};
