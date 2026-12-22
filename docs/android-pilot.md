# Android pilot: 2–3 telefonda sinov

Bu hujjat egasi (owner) uchun: SamMeet Android ilovasini xodim va rahbarlarga berishdan oldin 2–3 ta haqiqiy telefonda
sinab ko‘rish tartibi. Texnik tafsilotlar: `docs/android.md`. So‘zlar: `docs/glossary.md`.

Holat (2026-12-22): ilova CI’da quriladi va avtomatik testlardan o‘tadi, lekin **hali haqiqiy telefonda bu versiya
sinalmagan**. Pilotning maqsadi aynan shu.

## 1. APK’ni yuklab olish

1. GitHub’da `menarzullayev/davrabox` → **Actions** → chapda **Android build**.
2. `main` tarmog‘idagi eng oxirgi yashil (✓) ishga tushirishni oching (PR birlashtirilmaguncha — shu PR’ning ishga
   tushirishi).
3. Pastda **Artifacts** bo‘limida **`SamMeet-android-debug-apk`** ni bosing. ZIP yuklanadi; ichida bitta fayl:
   `SamMeet-0.1.0-<raqam>-debug.apk`.
4. APK’ni telefonga o‘tkazing (Telegram “Saqlangan xabarlar”, USB yoki Google Drive orqali).

Bu **pilot (debug) build**: sinov uchun, xatolarni topish oson. Do‘kon/sayt uchun imzolangan release
(`davrabox-release` artefakti) alohida quriladi.

## 2. Telefonga o‘rnatish

1. Telefonda APK faylni oching. “Noma’lum manbalardan o‘rnatish” so‘ralsa, shu ilova (Telegram, Fayllar…) uchun ruxsat bering.
2. Agar telefonda saytdan olingan eski SamMeet/DavraBox ilovasi bo‘lsa va “Ilova o‘rnatilmadi” chiqsa: eskisini o‘chiring
   (imzo boshqa), keyin qayta o‘rnating.
3. Play Protect ogohlantirsa: **“Baribir o‘rnatish”** (ilova hali Play’da emas, bu kutilgan holat).
4. Keyingi versiyalar eskisining ustiga o‘rnatiladi (bitta debug kalit), ma’lumotlar o‘chmaydi.

## 3. Qaysi telefonlar

Imkon qadar farqli bo‘lsin:

- bitta **eski yoki arzon** telefon (Android 8–10, 2–3 GB RAM);
- bitta **yangi** telefon (Android 14–16), iloji bo‘lsa Samsung yoki Xiaomi (fonda ilovani “o‘ldiradigan” brendlar);
- iloji bo‘lsa **planshet** yoki katta ekranli/bukiladigan telefon.

Har bir telefon uchun yozib qo‘ying: model, Android versiyasi, *Sozlamalar → Ilovalar → Android System WebView* versiyasi.

## 4. Hamma uchun umumiy tekshiruvlar

| # | Nima qilish | Kutilgan natija |
|---|---|---|
| 1 | Ilovani oching | Bosh ekranda **SamMeet** nomi va belgisi; ochilishda SamMeet logotipi, keyin kirish sahifasi |
| 2 | Hisobga kiring | Kirish sahifasi ilova ichida ochiladi, kirgandan keyin ilovaga qaytadi |
| 3 | Telefonni yotqizing (landshaft), keyin qaytaring | Sahifa buzilmaydi, hech narsa yo‘qolmaydi |
| 4 | Telefonning tungi/kunduzgi rejimini almashtiring | Yuqori va pastki panellar sahifa rangiga mos |
| 5 | *Sozlamalar → Shrift o‘lchami*ni kattaroq qiling (≈1.3x), ilovani qayta oching | Matn kattalashadi, tugmalar ustma-ust tushmaydi |
| 6 | Wi-Fi va mobil internetni o‘chirib, ilovani oching | **“SamMeet bilan aloqa yo‘q”** ekrani va **Qayta urinish** tugmasi. Internetni yoqsangiz, o‘zi qayta yuklanadi |
| 7 | “Orqaga” tugmasi/ishorasi | Ochiq menyu yoki oyna yopiladi; bosh sahifada ilovadan chiqadi |
| 8 | Quvvatni tejash rejimini yoqing va ilovani ishlating | Ishlaydi (ko‘rinish soddaroq bo‘lishi mumkin) |
| 9 | Hisobot yoki faylni yuklab oling (eksport) | “Yuklab olishlar papkasiga saqlandi: …” xabari; fayl *Fayllar → Yuklab olishlar*da |

## 5. Xodim: Davomatdan o‘tish

Ofisda (admin belgilagan hudud ichida) turib:

| # | Nima qilish | Kutilgan natija |
|---|---|---|
| 1 | **Davomatdan o‘tish** ni bosing (birinchi marta) | Avval tushuntirish, keyin Android kamera va joylashuv ruxsatini so‘raydi |
| 2 | Ruxsat bering; yuzni kameraga qarating, boshni so‘ralgandek buring | Old kamera ochiladi, yuz tekshiriladi, “Qayd etildi” |
| 3 | Joylashuv so‘ralganda **“Taxminiy”** ni tanlang (Android 12+) | “faqat taxminiy joylashuv berilgan… «Aniq joylashuv»ni yoqing” xabari va **Ilova sozlamalarini ochish** tugmasi |
| 4 | Kamera ruxsatini rad eting (“Boshqa so‘ramang” bilan) | Tushunarli xabar va **Ilova sozlamalarini ochish** tugmasi; sozlamada yoqib qaytsangiz ishlaydi |
| 5 | Telefonda joylashuvni (GPS) o‘chirib urinib ko‘ring | “Telefonda joylashuv (GPS) o‘chiq…” va **Joylashuvni yoqish** tugmasi |
| 6 | Bino ichida, derazadan uzoqda urinib ko‘ring | 25 soniyagacha kutadi; aniqlik past bo‘lsa, necha metr ekanini aytadi |
| 7 | Hududdan tashqarida (masalan, uyda) urinib ko‘ring | “Siz ish hududidan tashqaridasiz… taxminan N m uzoqda” |
| 8 | Tekshiruv paytida boshqa ilovaga o‘tib, qayting | Ilova qotmaydi; kerak bo‘lsa qayta urinish mumkin |
| 9 | Soxta joylashuv (Fake GPS) ilovasi bilan urinib ko‘ring (ixtiyoriy) | “Soxta joylashuv aniqlandi” — qabul qilinmaydi |
| 10 | Internet sekin bo‘lganda (masalan, 3G) urinib ko‘ring | Uzoqroq kutadi, lekin natija yoki tushunarli xato chiqadi |

## 6. Tashkilot admini / rahbar

| # | Nima qilish | Kutilgan natija |
|---|---|---|
| 1 | Davomat → bugungi ro‘yxat, hisobotlar | Kichik ekranda ham o‘qiladi, jadval surilib ko‘rinadi |
| 2 | Ofis hududini xaritada ko‘rish/o‘zgartirish | Xarita barmoq bilan suriladi va kattalashadi |
| 3 | Xodim qo‘shish/tahrirlash | Klaviatura ochilganda maydon yopilib qolmaydi |
| 4 | Hisobotni eksport qilish | Fayl Yuklab olishlar papkasida |

## 7. Uchrashuv (hamma uchun)

| # | Nima qilish | Kutilgan natija |
|---|---|---|
| 1 | Telegram’da yuborilgan `https://sammeet.uz/j/…` havolasini bosing | SamMeet ilovasida ochiladi (brauzerda ochilsa — yozib qo‘ying) |
| 2 | Uchrashuvga qo‘shiling | Mikrofon va kamera ruxsati so‘raladi, ovoz va video ishlaydi |
| 3 | Uchrashuvda 2–3 daqiqa telefonga tegmang | Ekran o‘chmaydi |
| 4 | Ekranni o‘chiring yoki boshqa ilovaga o‘ting | Ovoz davom etadi; bildirishnomalar panelida “SamMeet uchrashuvi davom etmoqda” |
| 5 | Android 13+: birinchi qo‘ng‘iroqda bildirishnoma ruxsati so‘raladi | Rad etsangiz ham qo‘ng‘iroq ishlaydi |
| 6 | Simli yoki Bluetooth quloqchin ulang/uzing | Ovoz quloqchinga o‘tadi va qaytadi |
| 7 | Uchrashuvdan chiqing | Bildirishnoma yo‘qoladi, ekran yana o‘zi o‘chadigan bo‘ladi |
| 8 | Planshetda yoki yotqizilgan telefonda uchrashuv | Video va tugmalar ekranga sig‘adi |

## 8. Muammoni qanday xabar qilish

Har bir muammo uchun quyidagini yuboring (Telegram yoki GitHub issue):

1. **Telefon**: model, Android versiyasi, WebView versiyasi.
2. **Rol**: xodim / admin / rahbar.
3. **Qaysi qadam** (masalan, “5-bo‘lim, 3-qator”).
4. **Nima bo‘ldi** va **nima kutgan edingiz**.
5. **Skrinshot yoki ekran yozuvi**.
6. Vaqti (soat:daqiqa) — server jurnalidan topish uchun.

Ilova to‘satdan yopilsa: vaqtini yozing va qayta oching; ilova o‘zi sahifani qayta yuklaydi.

## 9. Pilotdan keyin (egasidan kerak)

- **Google Play** dasturchi hisobi (bir martalik to‘lov) va **release kaliti**ning egasi kimligi: CI’da hozir
  `ANDROID_KEYSTORE_*` secret’lari bor — ular sizning doimiy upload kalitingizmi, tasdiqlang (`docs/android.md`).
- Do‘kon sahifasi: maxfiylik siyosati URL, skrinshotlar, **Data safety** shakli (`docs/android-play-data-safety.md`).
