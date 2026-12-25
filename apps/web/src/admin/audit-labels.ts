import type { Lang } from '../i18n';

// Readable names for audit action codes (`meeting.cohost.grant` -> "Meeting: co-host · granted"). The raw code stays visible
// next to the label, so an unknown part simply falls back to its code word and nothing is hidden.

type Dict = Record<string, string>;

const DOMAIN: Record<Lang, Dict> = {
  uz: {
    auth: 'Kirish', user: 'Foydalanuvchi', department: 'Bo‘lim', policy: 'Siyosat', meeting: 'Uchrashuv', audit: 'Audit jurnali',
    invitation: 'Taklif', api_key: 'API kalit', webhook: 'Webhook', kms: 'Shifrlash kaliti', privacy: 'Maxfiylik', recording: 'Yozuv',
    file: 'Fayl', settings: 'Sozlamalar', signup: 'Ro‘yxatdan o‘tish', org: 'Tashkilot', platform: 'Platforma', attendance: 'Davomat', sso: 'SSO',
    employee: 'Xodim', owner: 'Tashkilot egasi', calendar: 'Kalendar', ext: 'API', guest: 'Mehmon', join: 'Qo‘shilish',
    profile: 'Profil', retention: 'Saqlash muddati', security: 'Xavfsizlik', trial: 'Bepul sinov',
  },
  en: {
    auth: 'Sign-in', user: 'User', department: 'Department', policy: 'Policy', meeting: 'Meeting', audit: 'Audit log',
    invitation: 'Invitation', api_key: 'API key', webhook: 'Webhook', kms: 'Encryption key', privacy: 'Privacy', recording: 'Recording',
    file: 'File', settings: 'Settings', signup: 'Sign-up', org: 'Organisation', platform: 'Platform', attendance: 'Attendance', sso: 'SSO',
    employee: 'Employee', owner: 'Owner', calendar: 'Calendar', ext: 'API', guest: 'Guest', join: 'Joining',
    profile: 'Profile', retention: 'Retention', security: 'Security', trial: 'Free trial',
  },
  ru: {
    auth: 'Вход', user: 'Пользователь', department: 'Отдел', policy: 'Политика', meeting: 'Встреча', audit: 'Журнал аудита',
    invitation: 'Приглашение', api_key: 'API-ключ', webhook: 'Вебхук', kms: 'Ключ шифрования', privacy: 'Конфиденциальность', recording: 'Запись',
    file: 'Файл', settings: 'Настройки', signup: 'Регистрация', org: 'Организация', platform: 'Платформа', attendance: 'Посещаемость', sso: 'SSO',
    employee: 'Сотрудник', owner: 'Владелец', calendar: 'Календарь', ext: 'API', guest: 'Гость', join: 'Вход во встречу',
    profile: 'Профиль', retention: 'Срок хранения', security: 'Безопасность', trial: 'Пробный период',
  },
};

const WORD: Record<Lang, Dict> = {
  uz: {
    timesheet: 'tabel', close: 'yopildi', reopen: 'qayta ochildi', photo: 'rasm', purge: 'muddati tugab o‘chirildi', view: 'ko‘rildi', crop: 'davomat rasmi', checkin: 'davomatdan o‘tish', kiosk: 'kiosk', employee: 'xodim', unban: 'qayta kirishga ruxsat',
    create: 'yaratildi', created: 'yaratildi', update: 'o‘zgartirildi', delete: 'o‘chirildi', remove: 'olib tashlandi', revoke: 'bekor qilindi',
    disable: 'bloklandi', rename: 'nomi o‘zgardi', edit: 'tahrirlandi', cancel: 'bekor qilindi', end: 'yakunlandi', ended: 'yakunlandi',
    lock: 'qulflandi', unlock: 'qulf ochildi', mute: 'ovozi o‘chirildi', mute_all: 'hammaning ovozi o‘chirildi', admit: 'kiritildi',
    deny: 'rad etildi', start: 'boshlandi', stop: 'to‘xtatildi', download: 'yuklab olindi', upload: 'yuklandi', list: 'ro‘yxat ko‘rildi',
    export: 'eksport qilindi', accept: 'qabul qilindi', test: 'tekshirildi', rotate: 'almashtirildi', rewrap: 'qayta o‘raldi',
    configure: 'sozlandi', regenerate: 'yangilandi', spotlight: 'diqqat markazi', clear: 'olib tashlandi', permissions: 'ruxsatlar',
    participant: 'ishtirokchi', cohost: 'yordamchi tashkilotchi', grant: 'berildi', guests: 'mehmonlar', change: 'o‘zgardi', personal: 'shaxsiy xona',
    time_limit: 'vaqt chegarasi', suspended: 'tashkilot to‘xtatildi', trial: 'sinov', email: 'email', verify_sent: 'tasdiqlash xati yuborildi', erasure: 'o‘chirish',
    requested: 'so‘raldi', completed: 'bajarildi', encrypt: 'shifrlash', unavailable: 'mavjud emas',
    denied: 'rad etildi', failed: 'muvaffaqiyatsiz', refused: 'rad etildi', org: 'tashkilot', open: 'ochildi', login: 'kirdi', logout: 'chiqdi',
    details: 'shaxsiy ma’lumotlar', document: 'hujjat', order: 'buyruq', template: 'shablon', absence_type: 'yo‘qlik turi', balance: 'ta’til qoldig‘i', adjust: 'tuzatildi', deduct: 'ayirildi', start_date: 'ishga kirgan sana',
    consent: 'rozilik', record: 'qayd etildi', add: 'qo‘shildi', holiday: 'bayram', confirm_offered: 'xodimni tanlash so‘raldi', pair: 'ulandi',
    manager: 'bo‘lim rahbari', request: 'so‘rov', withdraw: 'qaytarib olindi', roster: 'smena jadvali', import: 'fayldan yuklandi', publish: 'e’lon qilindi',
    unpublish: 'e’londan olindi', schedule: 'ish jadvali', assign: 'biriktirildi', default: 'standart qilindi', settings: 'sozlamalar', shifts: 'smenalar',
    shift_type: 'smena turi', shift_pattern: 'smena tartibi', shift_assignment: 'smenaga biriktirish', shift_override: 'kunlik smena', shift_swap: 'smena almashish', set: 'belgilandi',
    approve: 'tasdiqlandi', reject: 'rad etildi', decline: 'rad etildi', zone: 'hudud', poll: 'so‘rovnoma', qa: 'savol-javob',
    anon: 'anonim savollar', on: 'yoqildi', off: 'o‘chirildi', board: 'doska', draw: 'chizish ruxsati', video: 'video',
    screen: 'ekran ulashish', recording: 'yozuv', local: 'kompyuterda', admin: 'administrator', pause: 'to‘xtatib turildi', resume: 'davom ettirildi',
    redeliver: 'qayta yuborildi', transfer: 'boshqaga o‘tkazildi', connect: 'ulandi', disconnect: 'uzildi', expired: 'ulanish muddati tugadi', event: 'voqea',
    join: 'qo‘shildi', country: 'mamlakat', blocked: 'bloklandi', avatar: 'rasm', link: 'bog‘langan hisob', session: 'seans',
    end_all: 'hammasi yakunlandi', meeting: 'uchrashuv',
  },
  en: {
    timesheet: 'timesheet', close: 'closed', reopen: 'reopened', photo: 'photo', purge: 'deleted by age', view: 'viewed', crop: 'check-in photo', checkin: 'check-in', kiosk: 'kiosk', employee: 'employee', unban: 'allowed to rejoin',
    create: 'created', created: 'created', update: 'changed', delete: 'deleted', remove: 'removed', revoke: 'revoked',
    disable: 'blocked', rename: 'renamed', edit: 'edited', cancel: 'cancelled', end: 'ended', ended: 'ended',
    lock: 'locked', unlock: 'unlocked', mute: 'muted', mute_all: 'everyone muted', admit: 'admitted',
    deny: 'denied', start: 'started', stop: 'stopped', download: 'downloaded', upload: 'uploaded', list: 'list viewed',
    export: 'exported', accept: 'accepted', test: 'tested', rotate: 'rotated', rewrap: 're-wrapped',
    configure: 'configured', regenerate: 'regenerated', spotlight: 'spotlight', clear: 'cleared', permissions: 'permissions',
    participant: 'participant', cohost: 'co-host', grant: 'granted', guests: 'guests', change: 'changed', personal: 'personal room',
    time_limit: 'time limit', suspended: 'organisation suspended', trial: 'trial', email: 'email', verify_sent: 'verification sent', erasure: 'erasure',
    requested: 'requested', completed: 'completed', encrypt: 'encryption', unavailable: 'unavailable',
    denied: 'denied', failed: 'failed', refused: 'refused', org: 'organisation', open: 'opened', login: 'signed in', logout: 'signed out',
    details: 'personal details', document: 'document', order: 'order', template: 'template', absence_type: 'absence type', balance: 'leave balance', adjust: 'adjusted', deduct: 'deducted', start_date: 'start date',
    consent: 'consent', record: 'recorded', add: 'added', holiday: 'holiday', confirm_offered: 'asked who it is', pair: 'connected',
    manager: 'department manager', request: 'request', withdraw: 'withdrawn', roster: 'roster', import: 'imported', publish: 'published',
    unpublish: 'unpublished', schedule: 'work schedule', assign: 'assigned', default: 'made the default', settings: 'settings', shifts: 'shifts',
    shift_type: 'shift type', shift_pattern: 'shift pattern', shift_assignment: 'shift assignment', shift_override: 'shift of one day', shift_swap: 'shift swap', set: 'set',
    approve: 'approved', reject: 'declined', decline: 'declined', zone: 'zone', poll: 'poll', qa: 'Q&A',
    anon: 'anonymous questions', on: 'turned on', off: 'turned off', board: 'whiteboard', draw: 'drawing permission', video: 'video',
    screen: 'screen sharing', recording: 'recording', local: 'on the computer', admin: 'administrator', pause: 'paused', resume: 'resumed',
    redeliver: 'sent again', transfer: 'transferred', connect: 'connected', disconnect: 'disconnected', expired: 'connection expired', event: 'event',
    join: 'joined', country: 'country', blocked: 'blocked', avatar: 'picture', link: 'linked account', session: 'session',
    end_all: 'all ended', meeting: 'meeting',
  },
  // Nouns: they fit after a word of any gender ("Встреча: создание"), a participle does not.
  ru: {
    timesheet: 'табель', close: 'закрытие', reopen: 'повторное открытие', photo: 'фото', purge: 'удаление по сроку', view: 'просмотр', crop: 'фото отметки', checkin: 'отметка', kiosk: 'киоск', employee: 'сотрудник', unban: 'разрешение вернуться',
    create: 'создание', created: 'создание', update: 'изменение', delete: 'удаление', remove: 'удаление', revoke: 'отзыв',
    disable: 'блокировка', rename: 'переименование', edit: 'изменение', cancel: 'отмена', end: 'завершение', ended: 'завершение',
    lock: 'блокировка входа', unlock: 'снятие блокировки', mute: 'выключение звука', mute_all: 'выключение звука у всех', admit: 'допуск',
    deny: 'отклонение', start: 'начало', stop: 'остановка', download: 'скачивание', upload: 'загрузка', list: 'просмотр списка',
    export: 'экспорт', accept: 'принятие', test: 'проверка', rotate: 'замена', rewrap: 'перешифрование',
    configure: 'настройка', regenerate: 'обновление', spotlight: 'в центре внимания', clear: 'снятие', permissions: 'разрешения',
    participant: 'участник', cohost: 'соорганизатор', grant: 'назначение', guests: 'гости', change: 'изменение', personal: 'личная комната',
    time_limit: 'лимит времени', suspended: 'организация приостановлена', trial: 'пробный период', email: 'email', verify_sent: 'отправка письма подтверждения', erasure: 'стирание данных',
    requested: 'запрос', completed: 'выполнено', encrypt: 'шифрование', unavailable: 'недоступно',
    denied: 'отказано', failed: 'ошибка', refused: 'отказано', org: 'организация', open: 'открытие', login: 'вход', logout: 'выход',
    details: 'личные данные', document: 'документ', order: 'приказ', template: 'шаблон', absence_type: 'вид отсутствия', balance: 'остаток отпуска', adjust: 'корректировка', deduct: 'списание', start_date: 'дата приёма',
    consent: 'согласие', record: 'отметка в журнале', add: 'добавление', holiday: 'праздник', confirm_offered: 'запрос выбора сотрудника', pair: 'подключение',
    manager: 'руководитель отдела', request: 'запрос', withdraw: 'отзыв', roster: 'график смен', import: 'импорт', publish: 'публикация',
    unpublish: 'снятие с публикации', schedule: 'график работы', assign: 'назначение', default: 'выбор по умолчанию', settings: 'настройки', shifts: 'смены',
    shift_type: 'тип смены', shift_pattern: 'шаблон смен', shift_assignment: 'назначение смен', shift_override: 'смена на день', shift_swap: 'обмен сменами', set: 'установка',
    approve: 'одобрение', reject: 'отклонение', decline: 'отклонение', zone: 'зона', poll: 'опрос', qa: 'вопросы и ответы',
    anon: 'анонимные вопросы', on: 'включение', off: 'выключение', board: 'доска', draw: 'разрешение рисовать', video: 'видео',
    screen: 'демонстрация экрана', recording: 'запись', local: 'на компьютере', admin: 'администратор', pause: 'приостановка', resume: 'возобновление',
    redeliver: 'повторная отправка', transfer: 'передача', connect: 'подключение', disconnect: 'отключение', expired: 'срок подключения истёк', event: 'событие',
    join: 'вход', country: 'страна', blocked: 'заблокировано', avatar: 'фото', link: 'связанный аккаунт', session: 'сеанс',
    end_all: 'завершение всех', meeting: 'встреча',
  },
};

/** Human label of an audit action code; `admin.` is dropped (the actor column already says who did it). */
export function auditActionLabel(action: string, lang: Lang): string {
  const parts = action.replace(/^admin\./, '').split('.').filter(Boolean);
  if (parts.length === 0) return action;
  const [domain, ...rest] = parts;
  const head = DOMAIN[lang][domain!] ?? domain!;
  if (rest.length === 0) return head;
  return `${head}: ${rest.map((w) => WORD[lang][w] ?? w).join(' · ')}`;
}

/** Whether every part of a code has a word in this language (a test asks it for each action the API writes). */
export function auditWordsKnown(action: string, lang: Lang): boolean {
  const [domain, ...rest] = action.replace(/^admin\./, '').split('.');
  return domain! in DOMAIN[lang] && rest.every((w) => w in WORD[lang]);
}

/** True for codes that record a refusal or failure, so the row can be marked. */
export function auditIsProblem(action: string): boolean {
  return /\.(denied|failed|refused)$/.test(action);
}
