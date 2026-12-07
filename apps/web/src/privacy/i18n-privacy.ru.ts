// Russian strings of i18n-privacy.ts, loaded only when that language is chosen (see loadLang in i18n.ts).
import type { privacyUz } from './i18n-privacy';

export const privacyRu: Record<keyof typeof privacyUz, string> = {
  privLegalNav: 'Правовая информация',
  privLinkPrivacy: 'Конфиденциальность',
  privLinkTerms: 'Условия',
  privBackHome: 'На главную DavraBox',
  admPrivacy: 'Конфиденциальность',
  admPrivIntro:
    'Выгрузите персональные данные пользователя файлом или удалите его аккаунт. При удалении имя и адрес заменяются нейтральной меткой, аккаунт для входа, загруженные пользователем файлы и записи удаляются, ключи API отзываются. Журнал аудита сохраняется, но больше не указывает на человека. Действие необратимо.',
  admPrivExport: 'Выгрузить данные',
  admPrivErase: 'Удалить',
  admPrivErased: 'Удалён',
  admPrivExportDone: 'Данные {name} выгружены',
  admPrivEraseTitle: 'Удалить аккаунт {name}',
  admPrivEraseBody:
    'Имя и адрес электронной почты обезличиваются, аккаунт для входа удаляется, загруженные пользователем файлы и записи удаляются, подключение календаря отключается, ключи API отзываются. Это действие нельзя отменить.',
  admPrivEraseType: 'Для подтверждения введите адрес электронной почты аккаунта ({email})',
  admPrivEraseGo: 'Удалить безвозвратно',
  admPrivEraseDone: '{name}: аккаунт удалён',
  admPrivErrMismatch: 'Введённый адрес не совпадает с адресом аккаунта',
  admPrivErrConflict: 'Удалить нельзя: это последний администратор организации или его запись ещё идёт',
  admPrivErrUpstream: 'Служба входа или хранилище временно недоступны. Запрос сохранён и будет завершён автоматически; можно также повторить',
  admPrivErrGone: 'Этот аккаунт уже удалён',
};
