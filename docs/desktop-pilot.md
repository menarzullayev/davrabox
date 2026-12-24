# SamMeet desktop ilovasi: pilot uchun o‘rnatish va tekshirish

Bu ro‘yxat tashkilot xodimlari bilan desktop ilovani sinab ko‘rish uchun. Hozircha ilova **imzolanmagan** (sertifikat
olinmagan, qarang: [desktop-signing.md](desktop-signing.md)), shuning uchun Windows va macOS o‘rnatishda ogohlantirish
ko‘rsatadi. Bu sinov uchun normal holat; keng tarqatishdan oldin imzolash kerak.

## Qayerdan yuklab olinadi

1. GitHub’da **Actions → Desktop build** ni oching va eng so‘nggi yashil (✓) ishga tushirishni tanlang
   (main yoki ochiq PR uchun).
2. Sahifa pastidagi **Artifacts** bo‘limidan kerakli faylni yuklab oling (30 kun saqlanadi):
   - `desktop-Windows-UNSIGNED`: `SamMeet-<versiya>-UNSIGNED-setup-x64.exe` (o‘rnatuvchi) va
     `SamMeet-<versiya>-UNSIGNED-portable-x64.exe` (o‘rnatmasdan ishlaydi).
   - `desktop-macOS-UNSIGNED`: `SamMeet-<versiya>-UNSIGNED-arm64.dmg` (Apple M1/M2/M3…) va `...-x64.dmg` (Intel Mac).
   - `desktop-Linux-UNSIGNED`: `SamMeet-<versiya>-UNSIGNED-x86_64.AppImage` va `...-amd64.deb`.
3. Yuklangan zip’ni oching.

## O‘rnatish

**Windows 10/11 (asosiy platforma)**
- `...-setup-x64.exe` ni ishga tushiring. “Windows protected your PC” chiqsa: **More info → Run anyway**.
- Ilova foydalanuvchi papkasiga o‘rnatiladi (administrator huquqi kerak emas), ish stoli va Start menyusida
  “SamMeet” paydo bo‘ladi.
- O‘rnatishni xohlamasangiz `...-portable-x64.exe` ni to‘g‘ridan-to‘g‘ri ishga tushiring.

**macOS**
- `.dmg` ni oching, SamMeet’ni **Applications** ga torting.
- Birinchi ochishda “cannot be opened” chiqsa: Finder’da SamMeet ustida o‘ng tugma → **Open → Open**
  (yoki System Settings → Privacy & Security → **Open Anyway**).
- Ekran ulashish uchun: System Settings → Privacy & Security → **Screen Recording** → SamMeet’ni yoqing va ilovani
  qayta oching.

**Linux (Ubuntu/Debian)**
- `.deb`: `sudo apt install ./SamMeet-<versiya>-UNSIGNED-amd64.deb`, keyin menyudan “SamMeet” ni oching.
- `.AppImage`: `chmod +x SamMeet-*.AppImage && ./SamMeet-*.AppImage` (Ubuntu 22.04+ da `libfuse2` kerak bo‘lishi mumkin).

## Tekshirish ro‘yxati

Har bir bandni bajaring va natijani (✓ yoki muammo + skrinshot) yozib boring.

1. [ ] Ilova ochiladi, SamMeet kirish sahifasi chiqadi; tashkilot hisobi bilan kirish ishlaydi
   (Google/Microsoft orqali kirish ham).
2. [ ] Uchrashuv yaratish va unga qo‘shilish: kamera va mikrofon ishlaydi, boshqa ishtirokchi sizni ko‘radi va eshitadi.
3. [ ] **Ekranni ulashish**: oyna ochiladi, “Ekranlar” va “Oynalar” bo‘limlarida rasmlar ko‘rinadi; tanlangan ekran yoki
   oyna boshqa ishtirokchida ko‘rinadi. Ikki monitor bo‘lsa, ikkalasi ham ro‘yxatda.
4. [ ] `davrabox://join/<kod>` havolasini bosganda ilova ochiladi va o‘sha uchrashuvga olib boradi (oddiy
   `https://sammeet.uz/j/<kod>` havolasi brauzerda ochiladi). Ilova allaqachon ochiq bo‘lsa, ikkinchi nusxa ochilmaydi.
5. [ ] Uchrashuv paytida yangi havola bosilsa, ilova avval so‘raydi (joriy uchrashuv uzilib qolmaydi).
6. [ ] **Lokal yozuv**: yozib olishni boshlab to‘xtating; saqlash oynasi chiqadi va sukut bo‘yicha
   `Videolar/SamMeet` papkasini taklif qiladi; fayl ochiladi va ijro etiladi. Menyu: **Yordam → Yozuvlar papkasi**.
7. [ ] **Davomat**: “Davomatdan o‘tish” ishlaydi (joylashuv yoki ofis tarmog‘i qoidasi bo‘yicha).
8. [ ] Oynani boshqa monitorga ko‘chirib, o‘lchamini o‘zgartiring, ilovani yoping va qayta oching: oyna o‘sha joyda
   ochiladi. Monitorni uzib qo‘ysangiz, oyna asosiy ekranga qaytadi.
9. [ ] Internetni o‘chiring va ilovani oching (yoki **Ko‘rinish → Qayta yuklash**): “Internet aloqasi yo‘q” sahifasi
   chiqadi; internet qaytganda sahifa o‘zi ochiladi.
10. [ ] Windows/Linux: tray (soat yonidagi) belgisi bor; undan “SamMeet’ni ochish” va “Chiqish” ishlaydi.
11. [ ] Menyu (Windows/Linux’da **Alt** tugmasi bilan chiqadi) tizim tiliga mos: o‘zbekcha, ruscha yoki inglizcha.
12. [ ] Bildirishnomalar (uchrashuv eslatmasi) tizim bildirishnomasi sifatida chiqadi.
13. [ ] Sahifadagi tashqi havolalar (masalan, yordam maqolasi) oddiy brauzerda ochiladi, ilova ichida emas.

## Muammo bo‘lsa

- Versiyani **Yordam** menyusining pastidan ko‘ring va xabarga qo‘shing.
- Qaysi Windows/macOS versiyasi, nechta monitor, qaysi band ishlamadi va skrinshot yuboring.
- Avtomatik yangilanish imzolanmagan sinov versiyalarida **o‘chirilgan**: yangi versiya uchun shu sahifadagi kabi yangi
  faylni yuklab, ustidan o‘rnating (sozlamalar va kirish saqlanadi).
