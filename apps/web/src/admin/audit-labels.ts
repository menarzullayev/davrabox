import type { Lang } from '../i18n';

// Readable names for audit action codes (`meeting.cohost.grant` -> "Meeting: co-host · granted"). The raw code stays visible
// next to the label, so an unknown part simply falls back to its code word and nothing is hidden.

type Dict = Record<string, string>;

const DOMAIN: Record<Lang, Dict> = {
  uz: {
    auth: 'Kirish', user: 'Foydalanuvchi', department: 'Bo‘lim', policy: 'Siyosat', meeting: 'Uchrashuv', audit: 'Audit jurnali',
    invitation: 'Taklif', api_key: 'API kalit', webhook: 'Webhook', kms: 'Shifrlash kaliti', privacy: 'Maxfiylik', recording: 'Yozuv',
    file: 'Fayl', settings: 'Sozlamalar', signup: 'Ro‘yxatdan o‘tish', org: 'Tashkilot', platform: 'Platforma', attendance: 'Davomat', sso: 'SSO',
  },
  en: {
    auth: 'Sign-in', user: 'User', department: 'Department', policy: 'Policy', meeting: 'Meeting', audit: 'Audit log',
    invitation: 'Invitation', api_key: 'API key', webhook: 'Webhook', kms: 'Encryption key', privacy: 'Privacy', recording: 'Recording',
    file: 'File', settings: 'Settings', signup: 'Sign-up', org: 'Organisation', platform: 'Platform', attendance: 'Attendance', sso: 'SSO',
  },
  ru: {
    auth: 'Вход', user: 'Пользователь', department: 'Отдел', policy: 'Политика', meeting: 'Встреча', audit: 'Журнал аудита',
    invitation: 'Приглашение', api_key: 'API-ключ', webhook: 'Вебхук', kms: 'Ключ шифрования', privacy: 'Конфиденциальность', recording: 'Запись',
    file: 'Файл', settings: 'Настройки', signup: 'Регистрация', org: 'Организация', platform: 'Платформа', attendance: 'Посещаемость', sso: 'SSO',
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

/** True for codes that record a refusal or failure, so the row can be marked. */
export function auditIsProblem(action: string): boolean {
  return /\.(denied|failed|refused)$/.test(action);
}
