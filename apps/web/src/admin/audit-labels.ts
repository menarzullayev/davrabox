import type { Lang } from '../i18n';

// Readable names for audit action codes (`meeting.cohost.grant` -> "Meeting: co-host · granted"). The raw code stays visible
// next to the label, so an unknown part simply falls back to its code word and nothing is hidden.

type Dict = Record<string, string>;

const DOMAIN: Record<Lang, Dict> = {
  uz: {
    auth: 'Kirish', user: 'Foydalanuvchi', department: 'Bo‘lim', policy: 'Siyosat', meeting: 'Uchrashuv', audit: 'Audit jurnali',
    invitation: 'Taklif', api_key: 'API kalit', webhook: 'Webhook', kms: 'Shifrlash kaliti', privacy: 'Maxfiylik', recording: 'Yozuv',
    file: 'Fayl', settings: 'Sozlamalar', signup: 'Ro‘yxatdan o‘tish', org: 'Tashkilot', platform: 'Platforma', sso: 'SSO',
  },
  en: {
    auth: 'Sign-in', user: 'User', department: 'Department', policy: 'Policy', meeting: 'Meeting', audit: 'Audit log',
    invitation: 'Invitation', api_key: 'API key', webhook: 'Webhook', kms: 'Encryption key', privacy: 'Privacy', recording: 'Recording',
    file: 'File', settings: 'Settings', signup: 'Sign-up', org: 'Organisation', platform: 'Platform', sso: 'SSO',
  },
  ru: {
    auth: 'Вход', user: 'Пользователь', department: 'Отдел', policy: 'Политика', meeting: 'Встреча', audit: 'Журнал аудита',
    invitation: 'Приглашение', api_key: 'API-ключ', webhook: 'Вебхук', kms: 'Ключ шифрования', privacy: 'Конфиденциальность', recording: 'Запись',
    file: 'Файл', settings: 'Настройки', signup: 'Регистрация', org: 'Организация', platform: 'Платформа', sso: 'SSO',
  },
};

const WORD: Record<Lang, Dict> = {
  uz: {
    create: 'yaratildi', created: 'yaratildi', update: 'o‘zgartirildi', delete: 'o‘chirildi', remove: 'olib tashlandi', revoke: 'bekor qilindi',
    disable: 'bloklandi', rename: 'nomi o‘zgardi', edit: 'tahrirlandi', cancel: 'bekor qilindi', end: 'yakunlandi', ended: 'yakunlandi',
    lock: 'qulflandi', unlock: 'qulf ochildi', mute: 'ovozi o‘chirildi', mute_all: 'hammaning ovozi o‘chirildi', admit: 'kiritildi',
    deny: 'rad etildi', start: 'boshlandi', stop: 'to‘xtatildi', download: 'yuklab olindi', upload: 'yuklandi', list: 'ro‘yxat ko‘rildi',
    export: 'eksport qilindi', accept: 'qabul qilindi', test: 'tekshirildi', rotate: 'almashtirildi', rewrap: 'qayta o‘raldi',
    configure: 'sozlandi', regenerate: 'yangilandi', spotlight: 'diqqat markazi', clear: 'olib tashlandi', permissions: 'ruxsatlar',
    participant: 'ishtirokchi', cohost: 'yordamchi tashkilotchi', grant: 'berildi', guests: 'mehmonlar', change: 'o‘zgardi', personal: 'shaxsiy xona',
    time_limit: 'vaqt chegarasi', trial: 'sinov', email: 'email', verify_sent: 'tasdiqlash xati yuborildi', erasure: 'o‘chirish',
    requested: 'so‘raldi', completed: 'bajarildi', encrypt: 'shifrlash', unavailable: 'mavjud emas',
    denied: 'rad etildi', failed: 'muvaffaqiyatsiz', refused: 'rad etildi', org: 'tashkilot', open: 'ochildi', login: 'kirdi', logout: 'chiqdi',
  },
  en: {
    create: 'created', created: 'created', update: 'changed', delete: 'deleted', remove: 'removed', revoke: 'revoked',
    disable: 'blocked', rename: 'renamed', edit: 'edited', cancel: 'cancelled', end: 'ended', ended: 'ended',
    lock: 'locked', unlock: 'unlocked', mute: 'muted', mute_all: 'everyone muted', admit: 'admitted',
    deny: 'denied', start: 'started', stop: 'stopped', download: 'downloaded', upload: 'uploaded', list: 'list viewed',
    export: 'exported', accept: 'accepted', test: 'tested', rotate: 'rotated', rewrap: 're-wrapped',
    configure: 'configured', regenerate: 'regenerated', spotlight: 'spotlight', clear: 'cleared', permissions: 'permissions',
    participant: 'participant', cohost: 'co-host', grant: 'granted', guests: 'guests', change: 'changed', personal: 'personal room',
    time_limit: 'time limit', trial: 'trial', email: 'email', verify_sent: 'verification sent', erasure: 'erasure',
    requested: 'requested', completed: 'completed', encrypt: 'encryption', unavailable: 'unavailable',
    denied: 'denied', failed: 'failed', refused: 'refused', org: 'organisation', open: 'opened', login: 'signed in', logout: 'signed out',
  },
  ru: {
    create: 'создан', created: 'создан', update: 'изменён', delete: 'удалён', remove: 'удалён', revoke: 'отозван',
    disable: 'заблокирован', rename: 'переименован', edit: 'изменён', cancel: 'отменён', end: 'завершён', ended: 'завершён',
    lock: 'заблокирован', unlock: 'разблокирован', mute: 'звук выключен', mute_all: 'звук выключен у всех', admit: 'впущен',
    deny: 'отклонён', start: 'начат', stop: 'остановлен', download: 'скачан', upload: 'загружен', list: 'просмотр списка',
    export: 'экспортирован', accept: 'принято', test: 'проверен', rotate: 'заменён', rewrap: 'перешифрован',
    configure: 'настроен', regenerate: 'обновлён', spotlight: 'в центре внимания', clear: 'снято', permissions: 'разрешения',
    participant: 'участник', cohost: 'соорганизатор', grant: 'назначен', guests: 'гости', change: 'изменено', personal: 'личная комната',
    time_limit: 'лимит времени', trial: 'пробный период', email: 'email', verify_sent: 'письмо подтверждения отправлено', erasure: 'удаление',
    requested: 'запрошено', completed: 'выполнено', encrypt: 'шифрование', unavailable: 'недоступно',
    denied: 'отказано', failed: 'ошибка', refused: 'отклонено', org: 'организация', open: 'открыта', login: 'вход', logout: 'выход',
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
