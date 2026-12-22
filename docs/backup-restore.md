# Zaxira nusxa va tiklash (runbook)

SamMeet production serveri (bitta ARM server, `/opt/davrabox/repo/deploy/prod`) ma’lumotlarining har kecha olinadigan zaxira
nusxasi va uni tiklash tartibi. Kod: `deploy/prod/backup/` (`backup.sh`, `restore.sh`, `install.sh`, systemd fayllari).
Tiklash ishlashi har PR’da va har dushanba CI’da isbotlanadi: `.github/workflows/backup.yml` («Backup restore drill»).

Qisqasi: har kecha 02:30 (Toshkent) da ma’lumotlar bazasi, fayllar va kalitlar avval shu serverning o‘zida nusxalanadi, keyin
**shifrlangan holda boshqa joyga** (off-site) yuboriladi. Server butunlay yo‘qolsa ham, `RESTIC_PASSWORD` va bucket kaliti
qo‘lingizda bo‘lsa, hammasi qaytadi.

## 0. Eng muhim qoida: kalitni server tashqarisida saqlang

Off-site nusxa `RESTIC_PASSWORD` bilan shifrlanadi. **Bu parolsiz zaxirani hech kim — biz ham — o‘qiy olmaydi.** U faqat
serverdagi `/etc/davrabox/backup.env` da bo‘lsa va server yo‘qolsa, zaxira ham yo‘qolgan hisoblanadi.

Server egasi bir marta quyidagilarni server tashqarisida saqlaydi (parol menejeri + muhrlangan qog‘oz nusxa):

| Nima | Qayerdan |
| --- | --- |
| `RESTIC_PASSWORD` | `/etc/davrabox/backup.env` |
| `RESTIC_REPOSITORY` (bucket manzili) | o‘sha fayl |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` (bucket kaliti) | o‘sha fayl / provayder paneli |
| Provayder hisobiga kirish (login, 2FA) | provayder |

`.env` (fayllarni va uchrashuv parollarini ochadigan `FILE_MASTER_KEY` va boshqalar) zaxira ichida shifrlangan holda bor —
uni alohida saqlash shart emas, lekin zarar qilmaydi.

## 1. Nima zaxiralanadi, nima kerak emas

Compose fayllaridan (`docker-compose.yml`, `docker-compose.shared-host.yml`) olingan ro‘yxat:

| Holat | Qayerda | Zaxira | Izoh |
| --- | --- | --- | --- |
| Ilova bazasi `davra` (tashkilotlar, foydalanuvchilar, uchrashuvlar, davomat, audit, RLS siyosatlari, grantlar) | `pgdata` volume | **ha**: `pg_dump -Fc` | `pg_restore --list` bilan tekshiriladi |
| Keycloak bazasi `keycloak` (realm, foydalanuvchilar, parollar xeshi, sozlamalar) | `pgdata` volume | **ha**: `pg_dump -Fc` | realm shu bazada; `davrabox-realm.prod.json` faqat birinchi ishga tushirishda import qilinadi |
| Postgres rollari (`davra_admin`, `davra_app`, `davra_keycloak`) va parol xeshlari | klaster | **ha**: `pg_dumpall --globals-only` | |
| MinIO obyektlari (shifrlangan yuz rasmlari, chat fayllari) | `minio-data` volume | **ha**: S3 API orqali obyektma-obyekt (`rclone sync`) | fayllar ilova tomonidan allaqachon shifrlangan |
| `.env` (barcha maxfiy kalitlar, `FILE_MASTER_KEY`) | `deploy/prod/.env` | **ha** | busiz fayllar va parollar o‘qilmaydi |
| `deploy/prod/secrets/` (Telegram bot tokeni) | disk | **ha** | |
| Caddy sertifikatlari va ACME hisobi | `caddy-data` volume | **ha** (kichik) | yo‘qolsa Caddy qayta oladi, lekin Let’s Encrypt limitlari kutdirishi mumkin |
| Redis | xotira | yo‘q | saqlanmaydi (`--save ''`): xona holati va rate-limit hisoblagichlari, o‘zi tiklanadi |
| ClamAV bazasi `clamav-db` | volume | yo‘q | qayta yuklab olinadi |
| LiveKit, web, api, face, migrate | konteynerlar | yo‘q | image’lar GHCR’da (`DAVRA_TAG`) |
| `caddy-config` | volume | yo‘q | Caddyfile’dan qayta yaratiladi |
| `downloads/` (beta ilova fayllari) | disk | yo‘q | CI’dan qayta chiqariladi |
| Monitoring (Prometheus, Grafana, GlitchTip ma’lumotlari) | `docker-compose.observability.yml` volume’lari | yo‘q | tarix; konfiguratsiya git’da |
| Yozuvlar (recording) | foydalanuvchi kompyuterida | yo‘q | serverda saqlanmaydi |

## 2. Qanday ishlaydi

- **Ishga tushiruvchi: systemd timer** (`davrabox-backup.timer`, 21:30 UTC). Nega compose servisi emas: zaxira `docker exec`,
  volume’lar va `.env` ga kirishi kerak — compose ichida bu Docker socket’ni konteynerga berish (amalda root) degani; timer esa
  `docker compose down` paytida ham ishlaydi, o‘tkazib yuborilgan ishni server yonganda bajaradi (`Persistent=true`), xatoda
  `OnFailure=` bilan alert beradi va `journalctl -u davrabox-backup` da log qoldiradi.
- **Bir kechalik ish** (`backup.sh run`):
  1. `davra` va `keycloak` → `pg_dump -Fc -Z0` (siqilmagan, restic o‘zgarmagan qismlarni takrorlamasligi uchun), har biri
     `pg_restore --list` bilan tekshiriladi; rollar (`globals.sql`).
  2. `caddy-data` tar, `.env`, `secrets/` → `SHA256SUMS`. Hammasi `/opt/davrabox/backups/<UTC vaqt>/` ga (7 kun saqlanadi).
  3. MinIO → `/opt/davrabox/backups/minio-mirror` (faqat o‘zgargan obyektlar ko‘chiriladi, keyin `rclone check`).
  4. **restic** → off-site: yuborishdan oldin AES-256 bilan shifrlanadi, takrorlar olib tashlanadi, siqiladi.
  5. Tekshiruv: yangi snapshot’dan `SHA256SUMS` qayta o‘qiladi va lokal nusxa bilan solishtiriladi; har kecha `restic check`,
     yakshanba kuni ma’lumotning 10 % i to‘liq o‘qib tekshiriladi.
  6. Saqlash muddati: **7 kunlik, 4 haftalik, 6 oylik** snapshot; ortiqchasi yakshanba kuni `prune` bilan o‘chiriladi.
  7. Holat: Prometheus metrikalari, `last-run.json`, healthcheck ping; xatoda webhook va buyruq.
- **Xato bo‘lsa** ish to‘xtaydi, yarim yozilgan nusxa qolmaydi, alert ketadi (6-bo‘lim).

## 3. Qayerga saqlaymiz (egasi tanlaydi)

Hajm taxmini: hozir bazalar bir necha yuz MB gacha, MinIO bir necha GB. restic takrorlarni olib tashlagani uchun 7+4+6
snapshot odatda manba hajmining 1,5–2 baravaridan oshmaydi. Quyidagi narxlar 2026-dekabr holatiga ko‘ra taxminiy (sotib
olishdan oldin provayder sahifasida tekshiring):

| Variant | Narx | 20 GB uchun / oy | 100 GB uchun / oy | Plyus | Minus |
| --- | --- | --- | --- | --- | --- |
| **Cloudflare R2** (tavsiya) | ~$0,015/GB·oy, 10 GB bepul, chiqish (egress) bepul | ~$0,15 | ~$1,35 | sammeet.uz allaqachon Cloudflare’da; tiklash (yuklab olish) bepul; S3 mos | 2027-yilda ~$0,0185/GB ga oshishi e’lon qilingan |
| **Backblaze B2** | ~$6,95/TB·oy (~$0,007/GB), 10 GB bepul | ~$0,07 | ~$0,63 | eng arzon saqlash; S3 mos | yuklab olish ma’lum chegaradan keyin pullik (~$0,01/GB) |
| **Oracle Object Storage** | Always Free: 20 GB gacha bepul, keyin ~$0,0255/GB·oy | $0 | ~$2,0 | hozirgi server ham Oracle’da, hisob tayyor | **bir provayder = bir xavf**: hisob bloklansa yoki to‘lov muammosi bo‘lsa, server ham, zaxira ham birga yo‘qoladi. Faqat boshqa region bilan va vaqtinchalik |
| Hetzner Storage Box (SFTP) | ~€3–4/oy 1 TB uchun | ~€3–4 | ~€3–4 | katta hajmda arzon | SFTP kalitini sozlash kerak; boshqa Yevropa provayderi |

Tavsiya: **Cloudflare R2**, alohida `sammeet-backup` bucket, faqat shu bucket uchun «Object Read & Write» token. Byudjet:
dastlab **oyiga $1 dan kam**, 100 GB gacha o‘sganda ~$1,5.

## 4. Egasi qo‘shishi kerak bo‘lgan sozlamalar

Hammasi serverdagi `/etc/davrabox/backup.env` da (root, 600; namuna: `deploy/prod/backup/backup.env.example`). GitHub
Secrets’ga **hech narsa qo‘shilmaydi** — CI o‘z vaqtinchalik kalitlarini yaratadi.

| O‘zgaruvchi | Majburiy | Qiymat |
| --- | --- | --- |
| `RESTIC_PASSWORD` | ha | `openssl rand -base64 33`; 0-bo‘limdagidek server tashqarisida saqlang |
| `RESTIC_REPOSITORY` | ha | masalan `s3:https://<ACCOUNT_ID>.r2.cloudflarestorage.com/sammeet-backup` |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | ha | faqat shu bucket uchun kalit |
| `AWS_DEFAULT_REGION` | ha | R2: `auto`; B2: `eu-central-003` kabi; Oracle: `eu-frankfurt-1` kabi |
| `HEALTHCHECK_URL` | tavsiya | healthchecks.io (bepul) ping manzili: ping kelmasa ham ogohlantiradi (server o‘chib qolsa ham) |
| `ALERT_WEBHOOK_URL` | ixtiyoriy | xatoda JSON POST qabul qiladigan manzil |
| `ALERT_COMMAND` | ixtiyoriy | xatoda bajariladigan buyruq |
| `OFFSITE_ENABLED` | — | target tanlanmaguncha `false`: faqat lokal nusxa (server bilan birga yo‘qoladi) |

## 5. Bir martalik o‘rnatish (koordinator serverda bajaradi)

Egasi tasdiqlagandan keyin, PR main’ga qo‘shilib, serverda `git pull` qilingach:

```
cd /opt/davrabox/repo
sudo deploy/prod/backup/install.sh                 # skriptlar, systemd, /etc/davrabox/backup.env namunasi
sudo nano /etc/davrabox/backup.env                 # 4-bo‘limdagi qiymatlar (egasi beradi; chatga yozilmaydi)
sudo davrabox-backup init                          # off-site repozitoriyani yaratadi (bir marta)
sudo systemctl start davrabox-backup               # birinchi zaxira qo‘lda
journalctl -u davrabox-backup -n 40                # "done: ... off-site snapshot xxxxxxxx" bo‘lishi kerak
sudo davrabox-backup snapshots                     # off-site snapshot ro‘yxati
cat /var/lib/node_exporter/textfile_collector/davrabox_backup.prom
systemctl list-timers davrabox-backup.timer        # keyingi ishga tushish vaqti
```

Eski o‘rnatish (`/usr/local/sbin/davrabox-backup` nusxasi, `KEEP_DAYS=14`) `install.sh` tomonidan almashtiriladi;
`/opt/davrabox/backups/` dagi eski nusxalar 7 kundan keyin o‘chadi.

Har oy (birinchi dushanba) **tiklash mashqi**: 7.3-bo‘limdagi `scratch` buyrug‘i bilan oxirgi snapshot’ni alohida konteynerga
yuklab, tashkilotlar va foydalanuvchilar sonini jonli baza bilan solishtiring. CI har hafta to‘liq mashqni o‘zi bajaradi.

## 6. Alertlar (monitoring uchun)

- **Prometheus metrikalari** (`METRICS_FILE`, node-exporter textfile collector):
  `davrabox_backup_last_success_timestamp_seconds`, `davrabox_backup_last_run_timestamp_seconds`,
  `davrabox_backup_last_status` (1/0), `davrabox_backup_last_check_success_timestamp_seconds`,
  `davrabox_backup_duration_seconds`, `davrabox_backup_offsite_added_bytes`, `davrabox_backup_source_bytes`,
  `davrabox_backup_offsite_enabled`.
  Taklif qilingan qoida: `time() - davrabox_backup_last_success_timestamp_seconds > 26*3600` → critical;
  `davrabox_backup_last_status == 0` → critical; `davrabox_backup_offsite_enabled == 0` → warning.
  node-exporter’ga `--collector.textfile.directory=/host/var/lib/node_exporter/textfile_collector` qo‘shilishi kerak.
- **Webhook** (`ALERT_WEBHOOK_URL`): `{"status":"failure","host":"sammeet-prod","stage":"offsite-upload","message":"...","snapshot":"","finished_at":"...","duration_seconds":42}`.
- **Healthcheck** (`HEALTHCHECK_URL`): muvaffaqiyatda `GET <url>`, xatoda `GET <url>/fail`.
- **Buyruq** (`ALERT_COMMAND`): muhitda `BACKUP_STATUS`, `BACKUP_STAGE`, `BACKUP_MESSAGE`, `BACKUP_STATUS_FILE`.
- Jarayon o‘ldirilsa yoki vaqt tugasa: `davrabox-backup-alert.service` (`OnFailure=`) xuddi shu hook’larni chaqiradi
  (skript o‘zi xabar bergan bo‘lsa, takrorlamaydi).

## 7. Tiklash

`SOURCE` = `latest`, snapshot ID (`davrabox-restore snapshots`) yoki lokal papka (`/opt/davrabox/backups/<vaqt>`, tezroq).
Hamma buyruqlar root sifatida. Ma’lumotni almashtiradigan buyruqlar tasdiq so‘raydi (`--yes` so‘ramaydi).

### 7.1. Server butunlay yo‘qoldi (RTO taxminan 1–2 soat)

1. Yangi Ubuntu ARM server oling, Docker va Compose v2 ni o‘rnating, DNS’ni (yoki Cloudflare tunnelni) yangi serverga
   yo‘naltiring (`deploy/prod/README.md`, «Install»).
2. Repozitoriyani klonlang: `git clone https://github.com/menarzullayev/davrabox /opt/davrabox/repo`.
3. `sudo /opt/davrabox/repo/deploy/prod/backup/install.sh`, keyin `/etc/davrabox/backup.env` ga 0-bo‘limda saqlangan
   qiymatlarni yozing (`BACKUP_HOST` eski nom bilan bir xil bo‘lsin).
4. Oxirgi snapshot’ni yuklab oling va tekshiring:
   ```
   sudo davrabox-restore snapshots
   sudo davrabox-restore fetch latest /root/restore       # checksumlar avtomatik tekshiriladi
   ```
5. To‘liq tiklash (bazalar, rollar, MinIO, Caddy sertifikatlari, `secrets/`, `.env`):
   ```
   sudo davrabox-restore full /root/restore
   ```
   `.env` yo‘q bo‘lsa, zaxiradagi `.env` o‘rnatiladi (kalitlar zaxira bilan mos bo‘lishi shart).
6. `.env` dagi `DAVRA_TAG` ni tekshiring, keyin ilovani ishga tushiring:
   ```
   cd /opt/davrabox/repo/deploy/prod
   docker compose --env-file .env -f docker-compose.yml -f docker-compose.shared-host.yml up -d
   ```
7. Tekshiruv: saytga kiring, bitta uchrashuv oching, yuklangan faylni yuklab oling (fayl ochilsa — `FILE_MASTER_KEY` to‘g‘ri),
   `sudo systemctl start davrabox-backup` bilan yangi serverda birinchi zaxirani oling.

Yo‘qoladigan ma’lumot (RPO): oxirgi kechadan keyingi o‘zgarishlar (24 soatgacha).

### 7.2. Bitta bazani orqaga qaytarish (masalan, xato migratsiya yoki noto‘g‘ri o‘chirish)

```
sudo davrabox-restore db davra latest            # yoki: db davra /opt/davrabox/backups/20261222T213000Z
sudo davrabox-restore db keycloak latest
```

Nima bo‘ladi: joriy baza avval `/opt/davrabox/backups/pre-restore-<baza>-<vaqt>.dump` ga saqlanadi, `api` (keycloak uchun
`keycloak` ham) to‘xtatiladi, baza o‘chirilib zaxiradan qayta yaratiladi (egasi, grantlar, RLS siyosatlari bilan), servislar
qayta yoqiladi. **Zaxiradan keyingi barcha o‘zgarishlar yo‘qoladi.** Agar natija yoqmasa, xavfsizlik nusxasiga qaytish:

```
cd /opt/davrabox/repo/deploy/prod
docker compose ... stop api
docker compose ... exec -T postgres sh -c 'dropdb -U "$POSTGRES_USER" --force davra'
docker compose ... exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d postgres --create --exit-on-error' < /opt/davrabox/backups/pre-restore-davra-<vaqt>.dump
docker compose ... start api
```

Eslatma: kod (image) migratsiyalari faqat oldinga yuradi. Bazani eski holatga qaytarsangiz, `DAVRA_TAG` ni ham o‘sha vaqtdagi
tegga qaytaring yoki keyingi `up -d` migratsiyalarni qayta qo‘llashiga yo‘l qo‘ying.

### 7.3. Bitta foydalanuvchi ma’lumoti (boshqalarga tegmasdan)

Masalan, foydalanuvchi o‘z uchrashuvini va fayllarini tasodifan o‘chirdi.

1. Foydalanuvchi ID sini toping (jonli bazada yoki zaxirada):
   ```
   sudo davrabox-restore scratch latest              # zaxiradagi davra bazasi alohida konteynerda (tarmoqsiz)
   docker exec -it davrabox-restore-scratch psql -U davra_admin davra -c "SELECT id, org_id, email FROM users WHERE email = 'ism@kompaniya.uz'"
   sudo davrabox-restore scratch-stop
   ```
2. Sinov (hech narsa o‘zgarmaydi, faqat hisobot):
   ```
   sudo davrabox-restore user <USER_ID> latest
   ```
   Hisobotda har bir jadval uchun: zaxirada nechta qator bor va nechtasi qaytariladi. `users(id)` ga tashqi kalit bilan
   bog‘langan **barcha** jadvallar avtomatik topiladi (uchrashuvlar, fayllar, sozlamalar, davomat yozuvlari va h.k.). Hozir
   mavjud qatorlarga tegilmaydi (`ON CONFLICT DO NOTHING`), faqat yo‘qolganlari qo‘shiladi. Audit jurnali hech qachon
   qayta yozilmaydi.
3. Qo‘llash (bitta tranzaksiyada):
   ```
   sudo davrabox-restore user <USER_ID> latest --apply
   ```
4. Foydalanuvchi yuklagan fayllar ro‘yxati chiqadi; yo‘qolgan har birini qaytaring:
   ```
   sudo davrabox-restore object davra-files/<object_key> latest
   ```

Cheklovlar: faqat foydalanuvchiga to‘g‘ridan-to‘g‘ri bog‘langan qatorlar qaytadi (masalan, uning uchrashuviga **boshqalar**
yuklagan fayllar qaytmaydi — ularni o‘sha foydalanuvchi ID si bilan ham ishga tushiring). «BLOCKED» holati — ota qator
(masalan, tashkilot) jonli bazada yo‘q; avval uni tiklang. Uchrashuv qayta qo‘shilganda webhook trigger’i ishlashi mumkin.
Foydalanuvchi Keycloak’dan ham o‘chirilgan bo‘lsa, uni Keycloak admin konsolida qayta yarating va `users.external_sub` ni
yangi Keycloak ID siga yangilang (yoki butun `keycloak` bazasini 7.2 bilan qaytaring, agar boshqa o‘zgarishlar muhim bo‘lmasa).

### 7.4. Bitta fayl (MinIO obyekti)

```
sudo davrabox-restore object davra-files/<object_key> latest
```

Obyekt kalitini `meeting_files.object_key` dan oling. Fayl ilova kaliti bilan shifrlangan, shuning uchun bazadagi
`wrapped_key` ham kerak (bazadagi qator o‘chirilgan bo‘lsa, 7.3 bilan birga).

## 8. Muammolar

| Belgisi | Sabab va yechim |
| --- | --- |
| `Fatal: wrong password or no key found` | `RESTIC_PASSWORD` noto‘g‘ri. 0-bo‘limdagi nusxani tekshiring |
| `repository does not exist` | `davrabox-backup init` qilinmagan yoki `RESTIC_REPOSITORY` xato |
| `unable to create lock` / `repository is already locked` | boshqa restic jarayoni ishlayapti; u tugaganini tekshirib, `docker run --rm -e ... restic/restic unlock` (yoki 30 daqiqa kuting) |
| `SHA256SUMS read back ... differs` | off-site nusxa buzilgan bo‘lishi mumkin: `sudo davrabox-backup check 100%` |
| Disk to‘lib qoldi | `/opt/davrabox/backups` (7 kunlik dump + MinIO nusxasi) va `/var/cache/davrabox-restic`; `KEEP_DAYS` ni kamaytiring |
| Tiklashda `differs from the backup's env` | joriy `.env` zaxiradagidan farq qiladi: uni boshqa joyga ko‘chiring (o‘chirmang) va qayta ishga tushiring |

Buyruqlar ro‘yxati: `davrabox-backup --help` emas, `davrabox-restore` (argumentsiz) va `backup.sh` boshidagi izoh.
