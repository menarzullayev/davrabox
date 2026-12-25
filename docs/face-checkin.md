# Yuz orqali davomatdan o‘tish: qanday ishlaydi

Bu hujjat SamMeet egasi va tashkilot administratorlari uchun. Texnik tafsilotlar: `apps/face/README.md`, o‘lchov:
`apps/face/bench/README.md`.

## Qisqacha

Xodim «Davomatdan o‘tish» tugmasini bosadi. Telefon joylashuvni (GPS) aniqlaydi, so‘ng kamera ochiladi va server tasodifiy
tartibda 3 ta holat so‘raydi: avval «Kameraga to‘g‘ri qarang», keyin masalan «Boshingizni chapga buring» va yana to‘g‘ri
qarash yoki boshqa tomonga burilish. («Boshni yuqoriga ko‘tarish» hozircha so‘ralmaydi: u haqiqiy yuzlarda o‘lchanmagan.) Har bir holat uchun bitta kadr olinadi va serverga yuboriladi. Qarorni **server** chiqaradi, telefon faqat
yordam beradi.

Kiosk (ofis kirishidagi planshet) ham xuddi shunday kadr oladi, lekin xodim kimligini o‘zi aytmaydi: server yuzni tashkilotdagi
barcha xodimlarning rasmlari bilan solishtirib, kim ekanini topadi (1:N).

## Server qanday qaror qiladi

Qabul qilinishi uchun **hammasi** bajarilishi kerak:

1. **Har bir kadrda bitta yuz bor** va u yetarlicha katta va aniq (sifat ≥ 0.35). Kadrda ikki kishi bo‘lsa — rad.
2. **Yuz mos keladi.** Har kadrdagi yuz xodimning ro‘yxatga olingan rasmlari bilan solishtiriladi. Natija — 0 dan 1 gacha
   o‘xshashlik (kosinus). To‘g‘ri qaragan kadr uchun chegara **0.40**, burilgan kadrlar uchun **0.35** (burilganda o‘xshashlik
   tabiiy ravishda pasayadi).
3. **Bosh to‘g‘ri tomonga burilgan** (faol tiriklik tekshiruvi). «Chap» va «o‘ng» — xodimning **o‘z** chap va o‘ng tomoni,
   ya’ni ekrandagi ko‘rsatma nimani aytsa, o‘sha.
4. **Kadrlar bir xil emas** (bitta suratni qayta-qayta ko‘rsatish ishlamaydi).
5. **Passiv soxtalikka qarshi tekshiruv** (anti-spoof) to‘g‘ri qaragan kadrda «tirik yuz» deydi (chegara 0.5). Bu model
   ishlamasa, server davomatni umuman qabul qilmaydi.
6. GPS bo‘yicha xodim ish hududida (yoki unga masofadan ishlashga ruxsat berilgan).

Kioskda qo‘shimcha: eng yaxshi mos kelgan xodim ikkinchisidan kamida **0.08** ga yuqori bo‘lishi kerak. Farq kichik bo‘lsa,
kiosk ikkala ismni ko‘rsatib, «Siz kimsiz?» deb so‘raydi.

### Chegaralar nimani anglatadi

- **FAR** (noto‘g‘ri qabul) — begona odam boshqa xodim nomidan o‘tib ketishi ehtimoli. Chegara qancha **yuqori** bo‘lsa, FAR
  shuncha past, lekin
- **FRR** (noto‘g‘ri rad) — haqiqiy xodim rad etilishi ehtimoli. Chegara yuqori bo‘lsa, FRR oshadi (xodim qayta urinishga
  majbur bo‘ladi).

## O‘lchangan natijalar

Har bir o‘zgarishda CI «Face benchmark» ishga tushadi: haqiqiy face servis obrazi production sharoitida (arm64, 2 CPU,
768 MB) ommaviy, litsenziyasi toza yuz to‘plamida (Face Research Lab London Set, CC BY 4.0, 102 kishi, turli irq va jins)
o‘lchanadi. Natijalar yomonlashsa, CI qizil bo‘ladi. So‘nggi natijalar: PR tavsifida va CI ish xulosasida.

Asosiy raqamlar (2026-12-22, chegara 0.40, arm64 2 CPU — prod bilan bir xil):

| Holat | FRR (haqiqiy xodim rad) | FAR (begona qabul) |
|---|---|---|
| Oddiy telefon kadri | 0 % | 0 % (10 302 begona juftlik) |
| Xira xona / orqadan yorug‘lik / qo‘l titrashi / arzon kamera / uzoqdan / EXIF burilgan | 0 % | 0–0.01 % |
| Juda qorong‘i (yorqinlik ≈ 30/255) | ≈ 1 % | 0.01 % |
| Bosh 3/4 burilgan (chegara 0.35) | 0 % | — |

- To‘liq verify (to‘g‘ri + burilgan kadr, tiriklik va anti-spoof bilan): haqiqiy xodimlar **97 %** qabul (102 dan 99; 2 tasini
  anti-spoof «soxta» dedi, 1 tasida bosh to‘g‘ri emas edi), begonalar **300 dan 0**.
- Kiosk 1:N: **97 %** to‘g‘ri tanildi, noto‘g‘ri odam **0**, galereyada yo‘q odam qabul qilinishi **0** (102 dan).
- Irq bo‘yicha (oddiy kadr) FRR hamma guruhda 0 %. Lekin juda qorong‘ida yuz topilmaganlar avval faqat qora tanli
  xodimlar edi; yoritish qo‘shilgandan keyin bu 5 kishidan 1 tagacha kamaydi.
- Tezlik: ro‘yxatga olish p50 60 ms, davomat tekshiruvi (2 kadr) p50 93 ms / p95 94 ms, kiosk 1:N (102 kishi) p50 155 ms;
  xotira cho‘qqisi 145 MB (limit 768 MB).
- Begona odamlarning eng yuqori o‘xshashligi 0.37–0.42, haqiqiy xodimlarning 95 % i 0.68–0.81 dan yuqori.

**Muhim cheklov:** bu studiya rasmlari, bir kunda olingan. Haqiqiy telefonlar, vaqt o‘tishi (soqol, soch, ko‘zoynak, ro‘mol),
haqiqiy hujumlar (chop etilgan rasm, ekran, niqob) bu to‘plamda yo‘q. Shuning uchun raqamlar «yuqori chegara»: amalda biroz
yomonroq bo‘ladi.

### Tavsiya

- **0.40 chegarani hozircha o‘zgartirmang.** To‘plamda begona odamlarning eng yuqori o‘xshashligi 0.39–0.42 atrofida,
  haqiqiy xodimlarning deyarli hammasi 0.55 dan yuqori. 0.40 — ikkalasi orasida, begonalar tomoniga yaqinroq. 0.35 ga tushirsangiz,
  begona qabul qilinishi o‘n mingdan bir-ikkiga chiqadi. 0.45–0.50 ga ko‘tarish xavfsizroq, lekin qorong‘i joyda va burilgan
  kadrlarda rad etish ko‘payadi.
- Anti-spoof chegarasi (0.5) haqiqiy studiya rasmlarining ≈ 2 % ini rad etdi va haqiqiy hujumlarda o‘lchanmagan. Hozircha
  o‘zgartirmang; prod’da «Bosh burilishlari tasdiqlanmadi» ko‘p bo‘lsa, birinchi shubha shu.
- Birinchi oyda rad etilgan urinishlar sababini kuzating (pastda). Ko‘p «yuz mos kelmadi» bo‘lsa — xodimning rasmini yangilang
  (yaxshi yorug‘likda, ko‘zoynak bilan/ko‘zoynaksiz ikkita rasm).
- O‘z xodimlaringizning (roziligi bilan) rasmlarida `apps/face/tools/measure.py` bilan o‘lchab, keyin chegarani aniqlang.

## Administrator nimani sozlay oladi

Admin panel → «Sozlamalar» → «Yuz tekshiruvi»:

| Sozlama | Nima qiladi |
|---|---|
| Davomatdan o‘tishda yuz tekshiruvi majburiy | O‘chirilsa, faqat GPS tekshiriladi (tavsiya etilmaydi). |
| Davomat rasmlarini saqlash muddati (kun) | Har bir davomatda saqlanadigan yuz kesmasi shuncha kundan keyin avtomatik o‘chiriladi (har soatda). Bo‘sh qoldirilsa — admin o‘chirmaguncha saqlanadi. Davomat yozuvining o‘zi (vaqt, joy, natija) qoladi. |
| Ish hududlari (xarita, radius) | Xodim qaysi radius ichida davomatdan o‘ta oladi. |
| Masofadan ishlash ruxsati (xodim bo‘yicha) | Hududdan tashqarida ham o‘tishga ruxsat. |
| Kompyuterdan o‘tish va ofis tarmoqlari | Kompyuterdan faqat ko‘rsatilgan ofis IP manzillaridan. |
| Xodimning yuz rasmlari (1–10 ta) | Ro‘yxatdan o‘tkazish. Turli sharoitda 2–3 ta rasm aniqlikni oshiradi. |

Server darajasidagi chegaralarni faqat server egasi o‘zgartiradi (`deploy/prod/.env` → `FACE_MATCH_THRESHOLD`, `face`
xizmatining muhit o‘zgaruvchilari): `FACE_MATCH_THRESHOLD` (0.40), `FACE_MATCH_THRESHOLD_TURNED` (0.35),
`FACE_IDENTIFY_MARGIN` (0.08), `FACE_ANTISPOOF_THRESHOLD` (0.5), `FACE_MIN_QUALITY` (0.35). O‘zgartirgandan keyin CI benchmark
natijasini tekshiring.

## Telefon nima qiladi (yordamchi tekshiruvlar)

Telefonning o‘zida kichik yuz detektori (MediaPipe BlazeFace, faqat qurilmada ishlaydi, rasm hech qayerga ketmaydi) kadrni
olishdan oldin tekshiradi va ko‘rsatma beradi: «Yuz ko‘rinmayapti», «Kameraga yaqinroq keling», «Yorug‘roq joyga o‘ting»,
«Kuchli yorug‘lik», «Kadrda faqat siz bo‘lishingiz kerak», «Boshingizni to‘g‘rilab, kameraga tik qarang», «Boshingizni
ko‘rsatilgan tomonga yana biroz buring», «Qimirlamang…». Kadr faqat holat to‘g‘ri va yuz to‘xtagan paytda olinadi. Bir holat
9 soniyada bajarilmasa, «Vaqt tugadi, kadr olinmadi» va sababi chiqadi; «Qayta urinish» tugmasi bor. Detektor yuklanmasa
(juda eski brauzer), telefon eski usulda — vaqt bo‘yicha kadr oladi.

## Rad etish sabablari (xodim ko‘radigan)

- «Yuz mos kelmadi» — o‘xshashlik chegaradan past. Yorug‘roq joy, ko‘zoynak/niqobsiz qayta urinish; takrorlansa — rasmni yangilash.
- «Bosh burilishlari tasdiqlanmadi» — bosh so‘ralgan tomonga burilmagan yoki kadrlar bir xil.
- Sifat (yuz topilmadi, ikki yuz, juda kichik/xira) — ko‘rsatmaga amal qilib qayta urinish.

## Maxfiylik

- **Ro‘yxatdagi yuz rasmlari** va ulardan olingan raqamli «yuz izi» (512 ta son) tashkilot kaliti (yoki mijozning BYOK kaliti)
  bilan shifrlangan holda saqlanadi. Yuz izi hech qachon API orqali qaytarilmaydi. Rasmni ko‘rish auditga yoziladi.
  Admin rasmni yoki xodimni o‘chirsa — rasm ham, obyekt ham o‘chadi.
- **Davomat kesmasi**: har bir davomatda to‘g‘ri qaragan kadr shifrlab saqlanadi (keyinchalik nizoli holatni tekshirish uchun).
  «Saqlash muddati» belgilangan bo‘lsa, muddati o‘tgan kesmalar har soatda avtomatik o‘chiriladi (avval obyekt, keyin yozuvdagi
  kalit; audit jurnaliga `attendance.crop.purge` yoziladi).
- Face servis rasmlarni diskka yozmaydi va jurnalga yozmaydi; faqat ichki tarmoqda ishlaydi.
- Telefondagi yuz detektori faqat qurilmada ishlaydi; uning modeli SamMeet’ning o‘z serveridan yuklanadi (uchinchi tomon yo‘q).

## Litsenziya bo‘yicha ogohlantirish (egasi qarori kerak)

Yuzni aniqlash va tanish modellari (InsightFace `buffalo_s`: SCRFD-500M va MobileFaceNet) InsightFace tomonidan **faqat
notijorat tadqiqot uchun** deb e’lon qilingan. SamMeet tijorat xizmati bo‘lsa, InsightFace’dan tijorat litsenziyasi olish yoki
litsenziyasi ochiq modelga o‘tish kerak. Anti-spoof modeli (Silent-Face, Apache 2.0) va MediaPipe BlazeFace (Apache 2.0) bilan
muammo yo‘q.
