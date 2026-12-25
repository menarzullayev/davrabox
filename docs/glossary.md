# SamMeet glossary

One name for each thing and one label for each action, the same on every surface: the web app (`apps/web/src/**/i18n*.ts`),
the landing page, the Keycloak sign-in pages and emails, API texts that reach people (emails, exports, holidays), the desktop and
mobile shells, the help FAQ and the privacy and terms pages. Owner's rule (2026-12-22): every part must match, in wording and look.

`apps/web/src/glossary.test.ts` checks the cheap parts on every test run: no old brand name, one Uzbek apostrophe style, the
banned synonyms below, and Keycloak sign-in keys present in Uzbek. Key parity between uz, ru and en is checked by
`apps/web/src/i18n.test.ts`. When a word here changes, change this file first, then the test's `BANNED` list, then the strings.

Items marked "owner, 2026-12-22" were confirmed by the owner on PR #319.

## Writing rules

| Topic | Rule |
| --- | --- |
| Brand | **SamMeet**, always one word with capital S and M. Never "DavraBox" in anything a person reads. Suffixes in Uzbek are joined with the tutuq: SamMeet’da, SamMeet’ga. |
| Uzbek apostrophes | **o‘ g‘** use U+2018 (‘): o‘zbek, bo‘lim, g‘oya. The **tutuq belgisi** uses U+2019 (’): ma’lumot, a’zo, e’tibor, ta’til. Never ASCII `'`, never ʻ/ʼ. (1 102 ‘ and 87 ’ in the app, no other style: kept.) |
| Quotes | Uzbek and Russian: «…». English: “…”. |
| Capitalisation | Sentence case everywhere, in all three languages: "Plan and limits", not "Plan & Limits". Product and third-party names keep their own case (Google Calendar, Excel). |
| Buttons (uz) | Verbal noun: **Saqlash, Qo‘shilish, Bekor qilish, O‘chirish, Davomatdan o‘tish.** Not imperative ("Saqlang"). Headings and prompts may be polite imperative ("Kameraga to‘g‘ri qarang"). |
| Buttons (ru) | Infinitive: **Сохранить, Присоединиться, Удалить, Отметиться.** Cancel is **Отмена** (stock Keycloak and desktop use it too). |
| Buttons (en) | Imperative verb, sentence case: **Save, Join, Delete, Check in.** |
| Status after an action | Past tense, short: Saqlandi / Сохранено / Saved; Nusxalandi / Скопировано / Copied. |
| Errors | Say what failed, then what to do, as two short sentences with full stops: "Uchrashuvga ulanib bo‘lmadi. Internetni tekshirib, qayta urinib ko‘ring." No blame, no exclamation marks, no codes unless they help support. Retry button: **Qayta urinish / Повторить / Try again**. |
| Dates (uz) | Written by `ui/dates.ts` `dateText()`: "23-noyabr 2026, 14:00", short "21-dek". Never `Intl` with `uz`/`uz-UZ` (browsers print "2026 M11 23"). ru and en go through `Intl` in `dateText()` too. |
| Time | 24-hour, `HH:mm`, everywhere. |
| Numbers | Units after a space: "25 MB", "5 daqiqa". |

## Things (nouns)

| uz | en | ru | Not this |
| --- | --- | --- | --- |
| uchrashuv | meeting | встреча | yig‘ilish, majlis, qo‘ng‘iroq; call; совещание, звонок, собрание |
| shaxsiy xona | personal room | личная комната | |
| havola | link | ссылка | link (uz), ssilka |
| uchrashuv kodi | meeting code | код встречи | |
| parol (uchrashuv paroli) | passcode (meeting), password (account) | пароль | PIN |
| mehmon | guest | гость | |
| kutish xonasi | waiting room | зал ожидания | kutish zali; lobby; комната ожидания |
| tashkilotchi / yordamchi tashkilotchi | host / co-host | организатор / соорганизатор | hamtashkilotchi; organiser, organizer |
| ishtirokchi | participant | участник | |
| tashkilot | organisation (British spelling) | организация | organization, kompaniya |
| bo‘lim (owner, 2026-12-22) | department | отдел | guruh; group; группа ("bo‘lim" also names a *section* of a screen; context tells them apart) |
| xodim | employee | сотрудник | foydalanuvchi, user, пользователь for the people of an organisation |
| ishga kirgan sana (owner, 2026-12-22) | start date (of an employee) | дата приёма | ishga qabul sanasi; hire date; дата найма |
| foydalanuvchi | user (accounts in general, outside an organisation) | пользователь | |
| a’zo | member (of an organisation) | участник | |
| administrator / tashkilot egasi | admin (short labels), administrator / owner | администратор / владелец | |
| platforma administratori | platform administrator | администратор платформы | super-admin, bosh admin |
| Admin panel (the place; owner, 2026-12-25) | Admin panel | Админ-панель | administrator paneli, boshqaruv paneli, konsol; admin console; консоль, панель управления. The people are administratorlar / administrators / администраторы |
| tarif | plan | тариф | reja (for a plan; "smena rejasi" is fine) |
| webhook | webhook | вебхук | vebhuk |
| bloklash / blokdan chiqarish (an account) | block / unblock | заблокировать / разблокировать | disable, enable; отключить, включить |
| hisob | account | аккаунт (owner, 2026-12-22) | akkaunt, profil (for the account); учётная запись |
| login | login (the name an employee signs in with) | логин | foydalanuvchi nomi; username; имя пользователя |
| email | email | email | elektron pochta, e-mail; e-mail; электронная почта, эл. почта (pochta qutisi / почта = the mailbox is fine) |
| seans (owner, 2026-12-22) | session | сеанс | sessiya; сессия |
| davomat | attendance | посещаемость, учёт посещаемости | |
| tabel | timesheet | табель | |
| hudud | zone | зона | geozona, zona |
| joylashuv | location (the device's position) | местоположение | |
| smena / jadval | shift / schedule | смена / график | |
| ta’til | leave | отпуск | otpusk |
| yo‘qlik | absence | отсутствие | |
| yozib olish (action), yozuv (file) | recording | запись | |
| ekran ulashish | screen sharing | демонстрация экрана | ekranni ko‘rsatish |
| dinamik | speaker (audio output) | динамик | karnay |
| spiker (layout) | speaker (layout) | спикер | |
| bildirishnomalar | notifications | уведомления | xabarlar (for notifications; "xabar" = a chat message) |
| ko‘rinish | appearance | внешний вид | оформление, вид |
| yorug‘ / qorong‘i | light / dark | светлая / тёмная | kunduzgi / tungi |
| ixcham / qulay / keng | compact / comfortable / spacious | компактная / удобная / просторная | zich; плотно, обычно, свободно |
| cheksiz | unlimited | без ограничений | cheklovsiz, cheklanmagan |
| bosh sahifa | home page (Home in navigation) | главная | |

## Actions (button labels)

| uz | en | ru | Not this |
| --- | --- | --- | --- |
| Kirish | Sign in | Войти (title: Вход) | Tizimga kirish; Log in; Вход в систему, Войдите в систему |
| Chiqish | Sign out | Выйти | Log out |
| Ro‘yxatdan o‘tish | Sign up | Зарегистрироваться (title: Регистрация) | Register (for an account; "Register a passkey" is fine) |
| Hisob ochish | Create account | Создать аккаунт | |
| Parolni unutdingizmi? | Forgot password? | Забыли пароль? | |
| Qo‘shilish / Uchrashuvga qo‘shilish | Join / Join meeting | Присоединиться | Kirish (for a meeting) |
| Yangi uchrashuv | New meeting | Новая встреча | |
| Rejalashtirish | Schedule | Запланировать | |
| Uchrashuvdan chiqish | Leave meeting | Выйти из встречи | Qo‘ng‘iroqdan chiqish; Leave the call |
| Saqlash | Save | Сохранить | Saqlang |
| Bekor qilish | Cancel | Отмена | Bekor |
| Tahrirlash | Edit | Изменить | O‘zgartirish (as the Edit button) |
| O‘chirish | Delete | Удалить | Yo‘q qilish |
| Olib tashlash | Remove (from a list) | Убрать / Удалить | |
| Yopish | Close | Закрыть | |
| Nusxalash / Havolani nusxalash | Copy / Copy link | Копировать / Копировать ссылку | Nusxa olish; Скопировать ссылку |
| Nusxalandi | Copied | Скопировано | Nusxa olindi |
| Qayta urinish | Try again | Повторить | |
| Rad etish | Decline | Отклонить | Отказать |
| Davomatdan o‘tish; the button: Ishga keldim (owner, 2026-12-23; no check-out exists) | Check in | Отметиться; the button: Я на работе | Kelishni belgilash; "Kirish" for check-in |
| Davom etish | Continue | Продолжить | |
| Google orqali davom etish | Continue with Google | Продолжить через Google | Продолжить с Google |

## What this pass changed

Wording (web dictionaries, landing, legal pages, Keycloak, API, desktop, Android, FAQ):

- **Waiting room**: "kutish zali" (4) → "kutish xonasi"; ru "комната ожидания" (3) → "зал ожидания"; en "lobby" → "waiting room".
- **Meeting**: "qo‘ng‘iroq" in the leave dialogs, the shell link prompt and the Android notification → "uchrashuv"; "yig‘ilish/majlis" on the landing → "uchrashuv"; en "call" → "meeting"; ru "звонок/совещание" → "встреча".
- **Account (ru)**: "учётная запись" (30 + legal + Keycloak) → "аккаунт", matching the Keycloak emails and the API emails that already said "аккаунт".
- **Settings of the organisation** (owner request 2026-12-25): one row "Sozlamalar/Settings/Настройки" in the admin panel leads to one page listing every setting; "Tashkilot sozlamalari" → "Uchrashuv sozlamalari/Meeting settings/Настройки встреч", the attendance tab "Xodimlar" → "Davomat xodimlari/Attendance members/Участники учёта".
- **Department**: the same entity was "Guruh/Group/Группа" in admin, the attendance settings and the employee form but "Bo‘lim/Department/Отдел" in HR, roster, profile, timesheet export, audit labels, landing, FAQ and the privacy notice → "Bo‘lim/Department/Отдел" everywhere (owner's choice).
- **Login**: Keycloak said "Foydalanuvchi nomi / Username" while the app tells admins to hand out a "login" → Keycloak uz/en/ru now say "Login / Login / Логин".
- **Sign up**: Keycloak en "Register" → "Sign up" (the app and davrabox.js say Sign up); ru Keycloak got overrides so the sign-in page uses the app's words (Войти, Зарегистрироваться, Логин, аккаунт, Забыли пароль?).
- **Sign in**: "Tizimga kirish / Вход в систему" → "Kirish / Вход"; "Tizimga kiring / Войдите в систему" → "Kirish tugmasidan foydalaning / Войдите".
- **Email**: "elektron pochta / электронная почта / эл. почта / e-mail" → "email" (labels, errors, legal pages, FAQ).
- **Session**: app "sessiya" → "seans" (Keycloak already said seans).
- **Check-in**: "Davomatdan o‘tish" stays (owner's choice); the HR tab "Belgilash" → "Davomatdan o‘tish"; attendance settings said "Kirishda / Kirish rasmlari" (reads as sign-in) → "Davomatdan o‘tishda / Davomat rasmlari".
- **Copy**: "Nusxa olish / Nusxa olindi" → "Nusxalash / Nusxalandi"; ru "Скопировать ссылку" → "Копировать ссылку".
- **Themes and density**: "Kunduzgi/Tungi" → "Yorug‘/Qorong‘i"; "Zich" → "Ixcham"; ru density and "Оформление/Вид" aligned.
- **Smaller ones**: "Karnay" → "Dinamik"; "Cheklovsiz/cheklanmagan" → "cheksiz"; "Xabarlar" (notifications) → "Bildirishnomalar"; ru "Отказать" → "Отклонить"; ru progress texts unified ("Проверяем…", "Готовим проверку…", "Переподключение…"); en "Plan & Limits" → "Plan and limits"; en "organiser" → "host"; ru "Продолжить с Google" → "через"; desktop screen picker "ko‘rsatasiz" → "ulashasiz"; audit label "hamtashkilotchi" → "yordamchi tashkilotchi"; sign-up hint identical in the app and on the Keycloak page.
- **Apostrophes**: the uz invitation email (`apps/api/src/admin/invitations.ts`) and three holiday names (`attendance/shifts.ts`) used ASCII `'` → ‘ and ’. Holidays already stored for past years keep the old spelling (new years get the new one).
- **Old brand**: personal-data export file `davrabox-export-*.json` → `sammeet-export-*.json`; robots.txt and Keycloak message file headers.
- **Dates**: the platform console printed dates with `toLocaleDateString('uz-UZ')` ("2026 M12 22") → `dateText()`.
- **English**: timesheet export "Organization" → "Organisation".

Look (kit components, `apps/web/src/ui/**`):

- Admin `ErrorBox`, `ConfirmDialog` error and the hand-made `.error`, `.warn` and `.field-error` blocks in Audit, Integrations, Invitations, Policies and Users → kit `Alert` (danger / warning) or `TextField error`.
- Admin `ConfirmDialog` button row `modal-actions` → kit `ActionBar context="dialog"`.
- Admin "Back to home" link `.adm-back` → kit `ButtonLink variant="ghost" size="sm"`.
- **Cancel in dialogs is `secondary` everywhere** (admin, call, attendance already were; home, profile, pages and settings dialogs used `ghost`).
- Removing a passkey is `danger-ghost`, like every other delete in a row.
- design-lint baseline lowered to lock these in.

## Still open (visual)

Bigger swaps the audit found, not done in this pass (each needs its own screenshots and tests):

| Where | Now | Use |
| --- | --- | --- |
| `admin/ui.tsx` `Modal` (every admin screen) | own `<dialog>`, no close button | kit `Dialog` with `footer`; then add a kit `ConfirmDialog` and use it in `attendance/RosterViews.tsx`, `call/CallDialogs.tsx`, `pages/RecordingsPage.tsx`, `home/PersonalRoomCard.tsx` (four hand-made confirm patterns today) |
| `.hm-card` (37 uses in home, profile, settings, devices) | radius-xl + shadow | kit `Card` (align Card to hm-card first; Card is used only in the styleguide today) |
| `.lb-state` in Whiteboards and Recordings; `<p class="muted">admNoItems</p>` in ~20 admin and attendance lists | hand-made empty states | kit `EmptyState` (add a `compact` variant) |
| `<p class="muted" role="status">…Loading</p>` in ~18 admin and attendance places | text | kit `Skeleton` for tables, `Spinner` with a label elsewhere |
| Admin green `Status` line vs attendance `Alert success` vs app toasts | three kinds of "saved" | `useToast` |
| `.hm-group__count`, `.hm-tab__count`, `.dv-requests__n`, `.lb-card__badge`, `.adm-badge` | hand-made pills | kit `Badge` (neutral / gold) |
| Owner role and "You're the host" badges | gold in one place, neutral in another | gold for owner and host, everywhere |
| Disabled account badge | neutral in admin, warning in platform console | neutral with dot |
| Textareas in Attendance, Invitations, assistant | `dx-field__label` + raw `<textarea>` | a new kit `TextArea` |
| `admin/Users.tsx`, `admin/Privacy.tsx` search; Integrations checkbox and secret | raw `<input>` | `TextField type="search"`, `Checkbox`, `TextField code readOnly` |
| `call/Panels.tsx` file chip | raw `<button>` | `Button variant="secondary" size="sm"` as in `ChatImage.tsx` |
| `call/ControlBar.tsx` layout switch `.dv-seg` | hand-made radio group | `Segmented mode="radio"` |
| `admin/Attendance.tsx` `.adm-table`, `admin/AssistantLog.tsx` bare `<table>` | | `table.data` |

## Still open (wording, needs a decision or a data change)

- **Legal pages**: the operator's legal details are still placeholders ("to be confirmed / aniqlanadi / уточняются"): legal name and form, INN/STIR, registered address, the personal-data authority, liability and warranty wording, governing law. Only the owner can give these. The attendance section (face photos, location, kiosk) is written.
- **Contact address**: `sammeeet.uz@gmail.com` everywhere (landing, plan panel, FAQ, assistant, legal pages), decided 2026-12-23.

Done in the second pass (`ui/consistency-2`): FAQ, guides and `llms.txt` describe the current model (free personal account, organisations opened by the platform administrator, «Davomatdan o‘tish» with face and location); calendar event text and notification-email dates follow the reader's language, with dates in Asia/Tashkent time; admin dialogs use the kit `Dialog` and one shared `ConfirmDialog`; cards are the kit `Card`; loading and empty lists use `LoadingState` and `EmptyState compact`; long text fields use the kit `TextArea`; the glossary test also reads the legal pages.

- **Erased people** are stored as "Erased user" (English for every viewer).
- **Timesheet export** defaults to English when no `lang` is sent; the roster Excel template is English only (`Roster`, `employee_id`, `OFF`).
- **Keycloak email** security notices come from the stock theme and have no Uzbek.
- **Technical names** that people can see: desktop Linux binary and deep-link scheme `davrabox://`, Android package `uz.davrabox.app`, API key prefix `dbx_`, webhook headers `X-Davra-*` / `X-DavraBox-*`. Renaming them breaks installs and integrations: owner decision.
- English API error messages mix "organization" and "organisation"; they reach only API-key integrators.

## Buttons (owner decisions 2026-12-24)

- A table row shows only its everyday button; delete, revoke and other rare actions are behind "…" (`RowMenu`).
- "Save" appears only when something changed, together with "Cancel" (`SaveBar`).
- Search and filters apply at once; "Clear" is there only while a filter is on.
- An add button says what it adds ("Smena turi qo‘shish"); only the page's main action is green.
- Downloads are Excel (or PDF). The interface never says CSV.

## Admin panel (owner decision 2026-12-25)

- The admin panel is a place of its own: its side panel has administration only (attendance, timesheet, orders, employees, setup, the platform) and one row back to the meetings. The main panel has one row into it.
- An employee's own attendance pages stay in the main panel, an administrator's too. The manager of a department has no admin panel and finds their people in the main one.
- **Buyruq / Приказ / Order** is a staff order of the organisation (hiring, leave, business trip). It is cancelled, never edited or deleted.
