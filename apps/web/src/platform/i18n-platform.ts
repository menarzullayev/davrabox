// Strings that only appear inside the Android app. Merged into the main dictionaries by one spread line each in
// ../i18n.ts; key parity is enforced by the Record type below and by i18n.test.ts.
export const platformUz = {
  errMediaApp: 'Kamera yoki mikrofonga ruxsat berilmagan. Telefon sozlamalarida: Ilovalar, SamMeet, Ruxsatlar bo‘limida kamera va mikrofonni yoqing, so‘ng qayta urining.',
  joinLinkAsk: 'Uchrashuvga qo‘shilasizmi: {code}? Joriy qo‘ng‘iroqdan chiqasiz.',
  joinLinkGo: 'Qo‘shilish',
  joinLinkStay: 'Qolish',
};

export type PlatformKey = keyof typeof platformUz;
