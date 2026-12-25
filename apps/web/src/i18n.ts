import { saUz } from './superadmin/i18n-superadmin';
import { lrecUz } from './call/local-recording/i18n-localrec';
import { adminUz } from './admin/i18n-admin';
import { homeUz } from './home/i18n-home';
import { shellUz } from './shell/i18n-shell';
import { profileUz } from './profile/i18n-profile';
import { settingsUz } from './settings/i18n-settings';
import { callUz } from './call/i18n-call';
import { featUz } from './call/i18n-features';
import { landingUz } from './landing/i18n-landing';
import { integrationsUz } from './admin/i18n-integrations';
import { calUz } from './calendar/i18n-calendar';
import { platformUz } from './platform/i18n-platform';
import { byokUz } from './admin/i18n-byok';
import { attUz } from './admin/i18n-attendance';
import { chkUz } from './attendance/i18n-checkin';
import { hrUz } from './attendance/i18n-hr';
import { rosterUz } from './attendance/i18n-roster';
import { balUz } from './attendance/i18n-balances';
import { empUz } from './admin/i18n-employee';
import { kioUz } from './kiosk/i18n-kiosk';
import { e2eeUz } from './e2ee/i18n-e2ee';
import { privacyUz } from './privacy/i18n-privacy';
import { helpUz } from './help/i18n-help';
import { admAsUz } from './admin/i18n-assistant-admin';

export type Lang = 'uz' | 'ru' | 'en';

const uz = {
  appName: 'SamMeet',
  signIn: 'Kirish',
  signOut: 'Chiqish',
  pbNotFoundTitle: 'Bunday sahifa yo‘q',
  pbNotFoundBody: 'Havola noto‘g‘ri yoki sahifa ko‘chirilgan bo‘lishi mumkin.',
  pbBrokenTitle: 'Nimadir noto‘g‘ri ketdi',
  pbBrokenBody: 'Sahifani ko‘rsatib bo‘lmadi. Qayta yuklab ko‘ring — ma’lumotlaringiz joyida.',
  pbReload: 'Qayta yuklash',
  pbHome: 'Bosh sahifaga',
  authSessionEnded: 'Seans tugadi. Davom etish uchun qayta kiring.',
  authSignInFailed: 'Kirib bo‘lmadi. Internetni tekshirib, qayta urinib ko‘ring.',
  appReturnTitle: 'Kirish tasdiqlandi',
  appReturnText: 'Endi SamMeet ilovasiga qayting.',
  appReturnOpen: 'Ilovaga qaytish',
  appReturnStay: 'Brauzerda davom etish',
  signingIn: 'Kirilmoqda…',
  meetings: 'Uchrashuvlar',
  newMeeting: 'Yangi uchrashuv',
  title: 'Mavzu',
  passcode: 'Parol (ixtiyoriy)',
  create: 'Yaratish',
  join: 'Qo‘shilish',
  code: 'Uchrashuv kodi',
  passcodeRequired: 'Parol',
  mic: 'Mikrofon',
  camera: 'Kamera',
  share: 'Ekran ulashish',
  stopShare: 'Ulashishni to‘xtatish',
  leave: 'Tark etish',
  you: 'Siz',
  errWrongPasscode: 'Parol noto‘g‘ri',
  errNotFound: 'Uchrashuv topilmadi',
  errOrgOnly: 'Bu uchrashuv faqat tashkilot a’zolari uchun. Shu tashkilot hisobi bilan kiring.',
  errLocked: 'Uchrashuv qulflangan',
  errTooMany: 'Urinishlar ko‘p, keyinroq qayta urining',
  errGeneric: 'Xatolik yuz berdi. Qayta urinib ko‘ring.',
  errNewMeeting: 'Uchrashuv ochilmadi',
  errTryAgain: 'Internetni tekshirib, qayta urinib ko‘ring.',
  errMedia: 'Kamera yoki mikrofonga ruxsat berilmadi',
  errMediaBusy: 'Kamera ishga tushmadi. Uni ishlatayotgan boshqa ilovalarni yoping va qayta urinib ko‘ring.',
  errMediaNone: 'Kamera yoki mikrofon topilmadi. Qurilmani ulang yoki ularsiz qo‘shiling.',
  lang: 'Til',
  waitingRoom: 'Kutish xonasi',
  cancel: 'Bekor qilish',
  lockMeeting: 'Uchrashuvni qulflash',
  requests: 'Kirish so‘rovlari',
  admit: 'Kiritish',
  deny: 'Rad etish',
  removeFromMeeting: 'Chiqarib yuborish',
  leaveConfirmTitle: 'Uchrashuvdan chiqasizmi?',
  leaveConfirmBody: 'Uchrashuvdan chiqib ketasiz.',
  leaveHostBody: 'Siz chiqsangiz, boshqalar suhbatni davom ettiradi. Uchrashuvni hamma uchun tugatsangiz, barcha ishtirokchilar chiqariladi.',
  endForAll: 'Hamma uchun tugatish',
  meetingEndedByHost: 'Tashkilotchi uchrashuvni hamma uchun tugatdi.',
  callTimeLimit: 'Bepul tarifdagi uchrashuv vaqti tugadi. Tashkilotchi uni qayta boshlashi mumkin.',
  callSuspended: 'Tashkilotingiz SamMeet’da to‘xtatildi, shuning uchun uchrashuv yakunlandi.',
  callRemoved: 'Sizni uchrashuvdan tashkilotchi chiqardi.',
  callDuplicate: 'Siz shu hisob bilan boshqa qurilma yoki oynadan kirdingiz, shuning uchun bu yerdagi ulanish yopildi.',
  callLost: 'Uchrashuv bilan aloqa uzildi. Qayta kirib ko‘ring.',
  leaveStay: 'Qolish',
  removeConfirmTitle: 'Ishtirokchini chiqarib yuborasizmi?',
  removeConfirmBody: 'U uchrashuvdan chiqariladi va qayta kira olmaydi:',
  errDenied: 'Tashkilotchi so‘rovingizni rad etdi',
  errRemoved: 'Siz bu uchrashuvdan chiqarilgansiz',
  chat: 'Chat',
  chatPlaceholder: 'Xabar yozing…',
  send: 'Yuborish',
  toEveryone: 'Hammaga',
  privateTag: 'shaxsiy',
  privateTo: 'shaxsiy →',
  raiseHand: 'Qo‘l ko‘tarish',
  lowerHand: 'Qo‘lni tushirish',
  reactions: 'Reaksiyalar',
  noiseSuppression: 'Shovqinni kamaytirish',
  blurBackground: 'Fonni xiralashtirish',
  errBlur: 'Fonni xiralashtirib bo‘lmadi (brauzer qo‘llab-quvvatlamaydi)',
  cohostBadge: 'Yordamchi',
  attach: 'Fayl biriktirish',
  errFilesOff: 'Fayl almashish bu muhitda yoqilmagan',
  errFileVirus: 'Fayl antivirus tomonidan rad etildi',
  errFileScanDown: 'Antivirus hozir ishlamayapti, fayl saqlanmadi. Birozdan keyin qayta urinib ko‘ring.',
  attachPhoto: 'Rasm yuborish',
  imgOpen: 'Rasmni kattalashtirish',
  imgSave: 'Yuklab olish',
  errFileType: 'Bu turdagi fayllarga ruxsat yo‘q',
  errFileSize: 'Fayl juda katta (25 MB gacha)',
  relayMode: 'Xavfsizlik devori rejimi',
  relayHint: 'Video va ovoz to‘liq server orqali o‘tadi. Ofis tarmog‘i to‘g‘ridan-to‘g‘ri ulanishni to‘sib qo‘ysa yoqing.',
  ...adminUz,
  // design system (generic UI strings used by apps/web/src/ui)
  uiClose: 'Yopish',
  uiDismiss: 'Xabarni yopish',
  uiLoading: 'Yuklanmoqda…',
  uiConnecting: 'Uchrashuvga ulanmoqda…',
  uiOptional: '(ixtiyoriy)',
  uiCopied: 'Nusxalandi',
  uiShowPassword: 'Parolni ko‘rsatish',
  uiHidePassword: 'Parolni yashirish',
  clAppearance: 'Til va ko‘rinish',
  dtDone: 'Tayyor',
  dtClear: 'Tozalash',
  dtPrev: 'Oldingi oy',
  dtNext: 'Keyingi oy',
  dtPrevYear: 'Oldingi yil',
  dtNextYear: 'Keyingi yil',
  uiChooseFile: 'Fayl tanlash',
  uiNoFile: 'Fayl tanlanmagan',
  dtHour: 'Soat',
  dtMinute: 'Daqiqa',
  dtEmpty: 'Tanlanmagan',
  uiTheme: 'Ko‘rinish',
  uiThemeDark: 'Qorong‘i',
  uiThemeLight: 'Yorug‘',
  ...homeUz,
  ...shellUz,
  ...profileUz,
  ...settingsUz,
  ...callUz,
  ...featUz,
  ...lrecUz,
  ...landingUz,
  ...helpUz,
  ...admAsUz,
  ...integrationsUz,
  ...byokUz,
  ...attUz,
  ...chkUz,
  ...hrUz,
  ...rosterUz,
  ...balUz,
  ...empUz,
  ...kioUz,
  ...calUz,
  ...platformUz,
  ...saUz,
  ...e2eeUz,
  ...privacyUz,
} as const;

export type Key = keyof typeof uz;

/**
 * Uzbek is built in (the default and the source of the key list); Russian and English are separate chunks loaded when that
 * language is first needed: `loadLang` before the first render (main.tsx) and before a switch (prefs/store.ts). Until then
 * their slot holds the Uzbek text, so `t` never returns undefined.
 */
export const dictionaries: Record<Lang, Record<Key, string>> = { uz, ru: uz, en: uz };
const loaded = new Set<Lang>(['uz']);
const loading = new Map<Lang, Promise<void>>();

export function isLangLoaded(lang: Lang): boolean {
  return loaded.has(lang);
}

export function loadLang(lang: Lang): Promise<void> {
  if (loaded.has(lang)) return Promise.resolve();
  let p = loading.get(lang);
  if (!p) {
    // Each language writes its own named slot (never a property chosen by the caller's value).
    p = (
      lang === 'ru'
        ? import('./i18n.ru').then((m) => {
            dictionaries.ru = m.ru;
            loaded.add('ru');
          })
        : import('./i18n.en').then((m) => {
            dictionaries.en = m.en;
            loaded.add('en');
          })
    ).then(
      () => undefined,
      (err: unknown) => {
        loading.delete(lang); // a failed chunk (offline, new deploy) can be tried again
        throw err;
      },
    );
    loading.set(lang, p);
  }
  return p;
}

export function t(lang: Lang, key: Key): string {
  return dictionaries[lang][key];
}

export function detectLang(): Lang {
  // A language URL (/?lang=ru) is what the hreflang alternates point to: it wins over the saved choice.
  try {
    const q = new URLSearchParams(location.search).get('lang');
    if (q === 'uz' || q === 'ru' || q === 'en') return q;
  } catch {
    /* no location (tests) */
  }
  try {
    const saved = localStorage.getItem('lang');
    if (saved === 'uz' || saved === 'ru' || saved === 'en') return saved;
  } catch {
    /* storage unavailable */
  }
  // Uzbek for every new visitor: the browser language does not decide (owner decision 186).
  return 'uz';
}
