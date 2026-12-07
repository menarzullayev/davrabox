// Strings around the public privacy/terms pages and the admin "Privacy" section. The legal texts themselves are structured documents
// in legal-privacy.ts / legal-terms.ts. Spread into the main dictionaries at the end of ../i18n.ts; key parity is enforced by the Record
// type there and by i18n.test.ts.
export const privacyUz = {
  privLegalNav: 'Huquqiy ma’lumotlar',
  privLinkPrivacy: 'Maxfiylik',
  privLinkTerms: 'Shartlar',
  privBackHome: 'DavraBox bosh sahifasi',
  admPrivacy: 'Maxfiylik',
  admPrivIntro:
    'Foydalanuvchining shaxsiy ma’lumotlarini fayl ko‘rinishida yuklab oling yoki hisobini o‘chiring. O‘chirishda ism va elektron pochta neytral belgi bilan almashtiriladi, kirish hisobi, foydalanuvchi yuklagan fayllar va yozuvlar o‘chiriladi, API kalitlari bekor qilinadi. Audit jurnali saqlanadi, lekin endi shaxsga ishora qilmaydi. Amal qaytarilmaydi.',
  admPrivExport: 'Ma’lumotlarni yuklab olish',
  admPrivErase: 'O‘chirish',
  admPrivErased: 'O‘chirilgan',
  admPrivExportDone: '{name} ma’lumotlari yuklab olindi',
  admPrivEraseTitle: '{name} hisobini o‘chirish',
  admPrivEraseBody:
    'Ism va elektron pochta anonimlashtiriladi, kirish hisobi o‘chiriladi, foydalanuvchi yuklagan fayllar va yozuvlar o‘chiriladi, kalendar ulanishi uziladi va API kalitlari bekor qilinadi. Bu amalni qaytarib bo‘lmaydi.',
  admPrivEraseType: 'Tasdiqlash uchun hisobning elektron pochta manzilini kiriting ({email})',
  admPrivEraseGo: 'Butunlay o‘chirish',
  admPrivEraseDone: '{name} o‘chirildi',
  admPrivErrMismatch: 'Kiritilgan manzil hisob manziliga mos kelmadi',
  admPrivErrConflict: 'O‘chirib bo‘lmaydi: bu tashkilotning oxirgi administratori yoki uning yozuvi hali davom etmoqda',
  admPrivErrUpstream: 'Kirish xizmati yoki saqlash vaqtincha ishlamayapti. So‘rov saqlandi va avtomatik yakunlanadi; yana urinib ko‘rishingiz ham mumkin',
  admPrivErrGone: 'Bu hisob allaqachon o‘chirilgan',
};
