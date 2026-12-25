// Russian strings of i18n-privacy.ts, loaded only when that language is chosen (see loadLang in i18n.ts).
import type { privacyUz } from './i18n-privacy';

export const privacyRu: Record<keyof typeof privacyUz, string> = {
  privLegalNav: 'Правовая информация',
  privLinkPrivacy: 'Конфиденциальность',
  privLinkTerms: 'Условия',
  privBackHome: 'На главную SamMeet',
  privToc: 'Содержание',
  admPrivacy: 'Конфиденциальность',
  admPrivIntro:
    'Выгрузка персональных данных файлом или безвозвратное удаление аккаунта. Те же действия есть в разделе «Админ-панель → Сотрудники».',
  admPrivExport: 'Выгрузить данные',
  admPrivErase: 'Удалить',
  admPrivErased: 'Удалён',
  admPrivExportDone: 'Данные {name} выгружены',
  admPrivEraseTitle: 'Удалить аккаунт {name}',
  admPrivEraseBody:
    'Имя и email обезличиваются, аккаунт для входа удаляется, загруженные пользователем файлы и записи удаляются, подключение календаря отключается, ключи API отзываются. Это действие нельзя отменить.',
  admPrivEraseType: 'Для подтверждения введите email аккаунта ({email})',
  admPrivEraseGo: 'Удалить безвозвратно',
  admPrivEraseDone: '{name}: аккаунт удалён',
  admPrivErrMismatch: 'Введённый адрес не совпадает с адресом аккаунта',
  admPrivErrConflict: 'Удалить нельзя: это последний администратор организации или его запись ещё идёт',
  admPrivErrUpstream: 'Служба входа или хранилище временно недоступны. Запрос сохранён и будет завершён автоматически; можно также повторить',
  admPrivErrGone: 'Этот аккаунт уже удалён',
};
