import { t, type Lang } from '../i18n';
import { adminPath } from '../routes';
import { navigate } from '../shell/nav';

/** The way back from one group of settings to the page that lists them all. */
export const settingsBack = (lang: Lang) => ({ label: t(lang, 'shSettings'), onClick: () => navigate(adminPath('settings')), testId: 'settings-back' });
