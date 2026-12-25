// End-to-end encryption strings (Uzbek, Russian, English). Merged into the main dictionaries with one spread line per
// language in ../i18n.ts; key parity is enforced by the shared type and by i18n.test.ts.
export const e2eeUz = {
  e2eeAuto: 'Shifrlash avtomatik yoqilgan.',
  e2eeAutoHint: 'Server video, ovoz va xabarlarni o‘qiy olmaydi, shu sababli uchrashuvda fayl yuborib bo‘lmaydi.',
  e2eeBadge: 'E2EE',
  e2eeBadgeHint: 'Uchrashuv uchidan-uchigacha shifrlangan',
  e2eeBadgePending: 'Uchidan-uchigacha shifrlash yoqilmoqda — hali tasdiqlanmagan',
  e2eeRowBadge: 'Shifrlangan',
  e2eeAnnOn: 'Uchidan-uchigacha shifrlash yoqilgan',
  e2eeCodeTitle: 'Xavfsizlik kodi',
  e2eeCodeWait: 'Hisoblanmoqda…',
  e2eeCodeHint: 'Bu kod uchrashuvdagi hammada bir xil bo‘lishi kerak. Ovoz chiqarib solishtiring; kimdadir boshqacha bo‘lsa, o‘rtada begona bor: uchrashuvni to‘xtating. Kimdir kirsa yoki chiqsa, kod o‘zgaradi.',
  e2eePlain: 'Shifrlanmagan',
  e2eePlainHint: 'Bu uchrashuv uchidan-uchigacha shifrlanmagan: server video, ovoz va xabarlarni ko‘ra oladi',
  e2eeMismatchHint:
    'Server bu uchrashuvni shifrlanmagan deyapti, lekin havolangizda kalit bor, shuning uchun baribir shifrlanadi. Kalitsiz kirganlar sizni ko‘rmaydi va eshitmaydi. Administratorga xabar bering.',
  e2eeGateTitle: 'Bu uchrashuv shifrlangan',
  e2eeGateBody:
    'Kirish uchun kalitli to‘liq havola kerak. Kalitsiz video va ovozni ochib bo‘lmaydi, shuning uchun hozircha ulanmadik. Tashkilotchidan to‘liq havolani so‘rang va uni quyiga qo‘ying.',
  e2eeGateLabel: 'To‘liq havola yoki kalit',
  e2eeGateSubmit: 'Kalitni qo‘llash va kirish',
  e2eeGateInvalid: 'Bu havolada to‘g‘ri kalit topilmadi. Havola # belgisidan keyin k=… qismini o‘z ichiga olishi kerak.',
  e2eeGateLeave: 'Tark etish',
  e2eeUnsupported: 'Brauzeringiz shifrlangan uchrashuvlarni qo‘llab-quvvatlamaydi. Chrome, Edge, Firefox yoki Safari ning yangi versiyasidan foydalaning.',
  e2eeWrongKey: 'Ba’zi ishtirokchilarning video va ovozini ochib bo‘lmadi. Kalit noto‘g‘ri yoki eskirgan bo‘lishi mumkin: tashkilotchidan yangi havolani so‘rang.',
  e2eeSignedOut: 'Kirish seansingiz tugagan. Uchrashuv davom etadi, lekin yangi qo‘shilganlarni ko‘rmasligingiz mumkin. Uchrashuvdan chiqib, qayta kiring.',
  e2eeKeyTrouble: 'Shifrlash kalitlari yangilanmayapti: yangi qo‘shilganlarni ko‘rmasligingiz mumkin. Internetni tekshiring; o‘tib ketmasa, uchrashuvga qayta qo‘shiling.',
  e2eeNoFiles: 'Shifrlangan uchrashuvda fayl almashish o‘chirilgan: fayllar server orqali o‘tadi.',
};
