# Monitoring: biror narsa buzilganda Telegram xabari

Maqsad: davomatdan o‘tish yoki uchrashuvlar buzilsa, egasi **Telegram** orqali darhol xabar olsin. Masalan, 2026-12-22 da yuzni
tekshirishdagi bosh holati (pose) xatosi deyarli hammaning davomatdan o‘tishini to‘xtatdi va hech kim ogohlantirilmadi. Bu hujjatdagi
tizim bunday holatni 15 daqiqa ichida aniqlaydi (`face_pose_mismatch` qoidasi, testda xuddi shu holat bor).

Hammasi **bitta bot va bitta chat**ga yoziladi. Xabarlarda faqat sonlar, foizlar va sabab kodlari bo‘ladi: ism, id, manzil yoki rasm hech qachon
yuborilmaydi.

## 1. Uch qatlam

| Qatlam | Qayerda ishlaydi | Nimani ko‘radi | Serverdagi RAM |
|---|---|---|---|
| **A. Tashqi tekshiruv** | GitHub Actions, jadvalda har 10 daqiqa, amalda ancha kam (4-bo‘lim) (`.github/workflows/synthetic.yml`) | sayt, `/app`, API `healthz` va `readyz`, Keycloak OIDC, **sintetik davomat tekshiruvi** (baza + yuz xizmati). Server, tunnel yoki DNS butunlay o‘chsa ham xabar beradi | 0 |
| **B. Server watchdog** | serverning o‘zida, systemd timer, har daqiqada (`deploy/prod/monitoring/watchdog.sh`) | konteyner to‘xtagan / unhealthy / qayta-qayta ishga tushyapti, Cloudflare tunnel xizmati, disk > 80 %, RAM > 90 %, CPU yuklamasi, HTTPS sertifikati muddati, zaxira nusxa (backup) xatosi yoki eskirgani | 0 (doimiy jarayon yo‘q; bir martalik ishga tushish < 1 s) |
| **C. API ichidagi mahsulot ogohlantirishlari** | API jarayonining ichida, har daqiqada (`apps/api/src/monitoring/`) | davomatdan o‘tishda rad etish sabablari bo‘yicha keskin o‘sish, bosh holati xatosi, yuz xizmati xatolari va sekinligi, 5xx ulushi, LiveKit xona ochish xatolari | < 1 MB (API xotirasida) |

Qo‘shimcha (ixtiyoriy): API metrikalari Prometheus formatida ham chiqadi (ichki port 9100), keyinchalik
`docker-compose.observability.yml` (Prometheus + Grafana) yoqilsa, ular darhol ko‘rinadi.

### Nega Prometheus emas, yengil variant (raqamlar)

Server: 2 OCPU, 12 GB, arm64, boshqa xizmatlar bilan umumiy (`deploy/prod/README.md`). Asosiy stack konteynerlarining `mem_limit` yig‘indisi
taxminan 9 GB.

| Variant | Qo‘shimcha doimiy RAM (taxminiy ishlash holati) | Konteyner holatini ko‘radimi |
|---|---|---|
| **Tanlangan: watchdog + API alerter + GitHub Actions** | ~0 MB doimiy; API ichida < 1 MB | ha (`docker ps`, `RestartCount`) |
| Prometheus + Alertmanager + node-exporter + blackbox | ~200–350 MB (Prometheus 150–300, qolganlari 15–30 tadan) | yo‘q, buning uchun cAdvisor ham kerak: yana ~80–150 MB |
| Mavjud to‘liq stack (yuqoridagi + Grafana + GlitchTip) | ~1–1,5 GB (limitlar 2,8 GB) | yo‘q |

Ogohlantirishlar uchun tarix va grafik shart emas, shuning uchun yengil variant tanlandi. Server bo‘sh xotirasi doimiy 1,5 GB dan ko‘p bo‘lsa
(`free -m`, `docker stats --no-stream`), Prometheus stackni keyin qo‘shish mumkin; bu hujjatdagi hech narsa unga xalaqit bermaydi.

## 2. Ogohlantirishlar ro‘yxati

### A. Tashqi tekshiruv (GitHub Actions)
Har bir tekshiruv ikki marta urinadi (10 s oraliq). Sayt ishlamay qolganda xabar, ishlamay turgan paytda har soatda eslatma, tiklanganda bitta xabar.

| Tekshiruv | Manzil | Xato hisoblanadi |
|---|---|---|
| Bosh sahifa | `/` | 200 emas yoki sahifada "SamMeet" yo‘q |
| Ilova | `/app` | 200 emas yoki ilova sahifasi emas |
| API | `/api/healthz` | 200 emas |
| API bog‘lanishlari | `/api/readyz` | 503 (baza yoki LiveKit javob bermayapti) |
| Kirish | `/auth/realms/davrabox/.well-known/openid-configuration` | 200 emas yoki `issuer` yo‘q |
| Sintetik davomat | `/api/health/checkin` (Bearer token) | 503 yoki 404 |

**Sintetik davomat tekshiruvi** hech narsa yozmaydi: baza bilan faqat o‘qish uchun tranzaksiya (RLS orqali, mavjud bo‘lmagan tashkilot nomidan),
yuz xizmatiga esa ikki kulrang rasm (unda odam yo‘q) yuboriladi. Sog‘lom xizmat rasmlarni o‘qiydi, yuz qidiradi va "yuz topilmadi" deb javob beradi.
Agar anti-spoof modeli yuklanmagan bo‘lsa (har qanday haqiqiy davomat rad etiladi) yoki xizmat javob bermasa, tekshiruv xato beradi. Natija
30 soniya keshda saqlanadi. Token sozlanmagan bo‘lsa yoki noto‘g‘ri bo‘lsa, manzil 404 qaytaradi.
Bu tekshiruv bosh holati xatosini **aniqlay olmaydi** (buning uchun haqiqiy yuz kerak): uni C qatlami aniqlaydi.

### B. Server watchdog
| Holat | Darajasi | Qachon |
|---|---|---|
| Konteyner to‘xtagan yoki umuman yo‘q | 🔴 | darhol |
| Konteyner unhealthy | 🔴 | darhol |
| Qayta-qayta ishga tushish (restart loop) | 🔴 | 15 daqiqada 3+ qayta ishga tushish |
| Docker javob bermayapti | 🔴 | darhol |
| `cloudflared-sammeet.service` ishlamayapti | 🔴 | darhol |
| Sayt internet orqali ochilmayapti (bosh sahifa, API tayyorligi, kirish sahifasi; Cloudflare va tunnel orqali) | 🔴 | 3 daqiqa ketma-ket |
| Disk | 🟠 | `/` yoki `/var/lib/docker` 80 % dan ko‘p |
| RAM | 🟠 | 90 % dan ko‘p, 3 daqiqa ketma-ket |
| CPU | 🟠 | yadro boshiga load > 2, 5 daqiqa ketma-ket |
| HTTPS sertifikati | 🟠 | 14 kundan kam qolgan (har 6 soatda tekshiriladi) |
| Zaxira nusxa xato bilan tugagan | 🔴 | backup metrikasida `last_status 0`; yoki backupning `ALERT_COMMAND` orqali darhol |
| Zaxira nusxa eskirgan | 🟠 | oxirgi muvaffaqiyatli backup 26 soatdan eski |

Muammo davom etsa, har 6 soatda eslatma; tuzalganda "✅ Tiklandi". Hamma chegaralar `/etc/sammeet-monitor.env` da o‘zgartiriladi
(`monitor.env.example`).

### C. API mahsulot ogohlantirishlari
| Qoida (`key`) | Darajasi | Shart (standart) |
|---|---|---|
| `face_pose_mismatch` | 🔴 | 15 daqiqada ≥ 10 yuz tekshiruvi va ularning ≥ 40 % ida bosh holati mos kelmagan |
| `face_antispoof_missing` | 🔴 | yuz xizmati "anti-spoof modeli yo‘q" degan bo‘lsa (1 marta yetarli) |
| `face_errors` | 🔴 | 10 daqiqada ≥ 3 marta yuz xizmati javob bermagan / 5xx / noto‘g‘ri javob |
| `face_slow` | 🟠 | 15 daqiqada p95 > 8 s (kamida 5 so‘rov) |
| `checkin_success_low` | 🔴 | 15 daqiqada ≥ 10 urinish va o‘tganlar < 50 % |
| `checkin_reason:<sabab>` | 🟠 | bitta sabab urinishlarning ≥ 40 % i: yuz mos kelmadi, jonlilik o‘tmadi, rasm sifati, hududdan tashqarida, joylashuv aniqligi, IP ruxsat etilmagan, vaqtdan tashqarida, namuna rasmi yo‘q, soxta joylashuv |
| `checkin_system:<sabab>` | 🔴 | 15 daqiqada ≥ 3 marta: yuz xizmati yo‘q, fayl ombori yo‘q, shifrlash kaliti ochilmaydi, namuna rasmlari o‘qilmaydi, kutilmagan xato |
| `http_5xx` | 🔴 | 5 daqiqada ≥ 10 ta 5xx va ular ≥ 5 % |
| `livekit_errors` | 🔴 | 10 daqiqada ≥ 3 marta LiveKit xona ocha olmagan (uchrashuvga kirish ishlamaydi) |

`rate_limited` (bir odam ketma-ket bosgan) ulushga kirmaydi. Davom etayotgan qoida har soatda eslatiladi; tuzalganda "✅ Tiklandi".
Telegram sozlanmagan bo‘lsa, API faqat log yozadi: `docker compose logs api | grep '"msg":"alert"'`.
Chegaralar `apps/api/src/monitoring/alerter.ts` dagi `DEFAULT_THRESHOLDS` da; bir hafta real trafikdan keyin aniqlashtirish kerak.

Yangi metrikalar (Prometheus, ichki port 9100):

| Metrika | Yorliqlar |
|---|---|
| `davra_checkin_attempts_total` | `source` (app, kiosk), `outcome` (accepted, refused), `reason` (cheklangan kod ro‘yxati) |
| `davra_face_request_duration_seconds` (histogram) | `op` (enroll, verify, identify), `outcome` |
| `davra_face_reject_reasons_total` | `op`, `reason` (pose_mismatch, no_match, no_face, many_faces, low_quality, duplicate, antispoof, antispoof_unavailable, invalid_input) |
| `davra_livekit_api_errors_total` | `op` |

## 3. Xatolarni kuzatish (error tracking) — egasi tanlaydi

API va brauzerda allaqachon ulangan, **standart holatda o‘chiq** (`GLITCHTIP_DSN` va `GLITCHTIP_WEB_DSN` bo‘sh = SDK umuman yuklanmaydi).
Shaxsiy ma’lumotlar yuborilishdan oldin o‘chiriladi: so‘rov tanasi, sarlavhalar, cookie, query, foydalanuvchi, breadcrumbs, URL `?` va `#` dan keyingi
qismi (E2EE kaliti `#` da). Batafsil: `docs/observability.md` 3-bo‘lim.

| Variant | Narx | RAM | Izoh |
|---|---|---|---|
| **Yoqmaslik (hozirgi holat)** | 0 | 0 | xatolar API logida (`docker compose logs api`) va C qatlamidagi 5xx ogohlantirishida |
| Sentry (bulut, bepul tarif) | bepul tarif cheklangan hajm bilan (narxlar o‘zgarishi mumkin, sentry.io da tekshiring) | 0 | ma’lumot uchinchi tomonga (AQSh/EI) ketadi. API uchun faqat `GLITCHTIP_DSN=<Sentry DSN>` yetarli. Brauzer uchun CSP sababli Caddy orqali `/_obs/` tunnel o‘zgarishi kerak (alohida ish) |
| GlitchTip (o‘zimizda) | 0 | ~0,6–1 GB (postgres + valkey + ilova, limitlar 1,4 GB) | ma’lumot serverdan chiqmaydi; bu server uchun og‘ir. `docker-compose.observability.yml` da tayyor |

Tavsiya: hozir yoqmaslik; kerak bo‘lsa avval Sentry faqat API uchun.

## 4. Tashqi uptime xizmati (ixtiyoriy, A qatlamiga qo‘shimcha)

GitHub Actions jadvali bepul (repo ochiq), lekin **unga tayanib bo‘lmaydi**: jadvalda har 10 daqiqa yozilgan bo‘lsa ham, 2026-12-22/23 da GitHub uni ~4 soatda
bir marta ishga tushirdi. Sayt o‘chganini tez bilish uchun B qatlami (`HEARTBEAT_URL` bilan) yoki quyidagi xizmatlardan biri kerak. Repo 60 kun faoliyatsiz qolsa, GitHub jadvalni
o‘chiradi. Ikkinchi, mustaqil tekshiruvchi kerak bo‘lsa (2026-yil holati, tariflar o‘zgarishi mumkin):

| Xizmat | Bepul tarif (taxminan) | Telegram | Nima uchun |
|---|---|---|---|
| UptimeRobot | 50 ta monitor, 5 daqiqa | bor | `https://sammeet.uz/api/healthz` ni tekshirish, eng oddiy |
| Better Stack Uptime | 10 ta monitor, 3 daqiqa | bor (integratsiyalar orqali) | chiroyli status sahifasi |
| healthchecks.io | 20 ta "dead-man" tekshiruv | bor | watchdogning `HEARTBEAT_URL`i: server har daqiqada ping yuboradi, to‘xtasa xabar keladi |

Hammasiga faqat ochiq manzil beriladi; foydalanuvchi ma’lumoti ketmaydi.

**Yoqish (tavsiya: healthchecks.io, egasi bajaradi).** Yangi tekshiruv: davri 1 daqiqa, kutish (grace) 5 daqiqa, integratsiya Telegram. Keyin serverda:
```
sudo bash /opt/davrabox/repo/deploy/prod/monitoring/setup-heartbeat.sh
```
Skript ping manzilini yashirin so‘raydi, sinaydi, `/etc/sammeet-monitor.env` ga yozadi va watchdogni yangilaydi. Server o‘chsa, xabar taxminan 6 daqiqada keladi.
Telegramga xabar yetmay qolsa (internet uzildi, token bekor qilindi), xabar `/var/lib/sammeet-monitor/outbox` da kutadi, keyingi daqiqada qayta yuboriladi va shu
vaqtda ping yuborilmaydi: tashqi xizmat buni ham o‘z yo‘li bilan bildiradi.

## 5. Egasi nimani berishi kerak

1. **Telegram bot tokeni**: Telegramda `@BotFather` → `/newbot` → nom va `...bot` bilan tugaydigan username. Javobdagi token parolga teng.
2. **Chat id**: guruh yarating (masalan "SamMeet ogohlantirishlar"), botni qo‘shing va guruhga bitta xabar yozing. Id ni koordinator topadi
   (pastdagi `getUpdates` buyrug‘i) yoki `scripts/set-telegram-alert.ps1` yordam beradi.
3. Tokenni hech qayerga (chat, issue, commit) **yozmang**: uni faqat `setup-telegram.sh` so‘raganda kiriting (6-bo‘lim). Yozib qo‘ygan bo‘lsangiz, @BotFather da `/revoke` qiling.
4. Qarorlar:
   - xatolarni kuzatish: yoqmaslik / Sentry (faqat API) / GlitchTip;
   - tashqi uptime xizmati kerakmi (UptimeRobot yoki healthchecks.io heartbeat) yoki GitHub Actions yetarlimi;
   - chegaralar standartlari ma’qulmi (disk 80 %, RAM 90 %, davomatda bitta sabab 40 %).

## 6. Koordinator uchun bir martalik buyruqlar (server, egasi tasdiqlagandan keyin)

Hammasi `/opt/davrabox/repo` da, PR `main`ga qo‘shilgandan va yangi API image deploy qilingandan keyin.

Telegramni yoqish: **egasi** serverda bitta skriptni ishga tushiradi. U tokenni yashirin so‘raydi, chatni topadi va tasdiqlash kodi bilan tekshiradi,
watchdogni o‘rnatadi, qiymatlarni watchdog va API sozlamalariga yozadi, backup xatosi xabarini ulaydi, sinov xabari yuboradi va API ni qayta ishga tushiradi.
Token ekranga ham, buyruqlar tarixiga ham chiqmaydi. Qayta ishga tushirish xavfsiz (masalan token almashganda).
```
sudo bash /opt/davrabox/repo/deploy/prod/monitoring/setup-telegram.sh
sudo systemctl start sammeet-watchdog.service && journalctl -u sammeet-watchdog -n 20
```

Sintetik davomat tekshiruvi (ixtiyoriy): `deploy/prod/.env` ga `SYNTHETIC_PROBE_TOKEN=$(openssl rand -hex 24)` qo‘shib, API ni qayta ishga tushiring.

GitHub secrets (istalgan kompyuterdan, `gh` bilan; qiymat so‘raladi, ekranda ko‘rinmaydi):
```
gh secret set TELEGRAM_BOT_TOKEN -R menarzullayev/davrabox
gh secret set TELEGRAM_CHAT_ID -R menarzullayev/davrabox
gh secret set SYNTHETIC_PROBE_TOKEN -R menarzullayev/davrabox      # serverdagi .env bilan bir xil qiymat
gh workflow run synthetic.yml -R menarzullayev/davrabox && gh run watch -R menarzullayev/davrabox
```
Boshqa manzilni tekshirish uchun: `gh variable set SYNTHETIC_SITE_URL -b https://... -R menarzullayev/davrabox`.

O‘chirish: `sudo systemctl disable --now sammeet-watchdog.timer`; API alerterini `ALERTER_ENABLED=0`; GitHub tekshiruvini Actions sahifasida
"Disable workflow".

## 7. Nima tekshirildi, nima tekshirilmadi

- Tekshirildi (CI va lokal testlar): API qoidalari va alerter (`apps/api/test/monitoring-unit.test.ts`, 25 ta test, jumladan 2026-12-22 dagi bosh holati
  xatosi ssenariysi), sintetik tekshiruv endpointi haqiqiy Postgres bilan (hech narsa yozmasligi, 404/200/503;
  `apps/api/test/monitoring-probe.test.ts`), watchdog soxta `docker`/`/proc` bilan (`scripts/monitoring-watchdog.test.mjs`), tashqi tekshiruv skripti
  (`scripts/synthetic-check.test.mjs`), token buyruq qatorida va logda ko‘rinmasligi.
- **Tekshirilmadi**: haqiqiy Telegramga yetkazish (token yo‘q), haqiqiy yuz xizmati sintetik rasmlarga aynan "no_face" deb javob berishi (kodga ko‘ra shunday;
  birinchi `curl` buni ko‘rsatadi), production serverda watchdog (`docker ps` formati, `cloudflared-sammeet.service` nomi), GitHub jadvali real ishga tushishi.

## 8. Cheklovlar
- API alerteri xotirada ishlaydi: API qayta ishga tushsa, oynasi (15 daqiqa) noldan boshlanadi. Bitta API konteyneri uchun yetarli.
- Watchdog serverning o‘zida: server o‘chsa, u ham o‘chadi; buni A qatlami (GitHub) yoki healthchecks.io heartbeat qoplaydi.
- GitHub ishga tushirishni kechiktirishi mumkin: eng yomon holatda xabar 15–20 daqiqada keladi.
