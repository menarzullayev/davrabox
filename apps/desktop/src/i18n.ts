// Texts of the desktop shell (menu, screen picker, tray, offline page, save dialog). No Electron import: unit-tested.
// Wording follows docs/glossary.md: Uzbek is the product default, Russian and English when the system is set to them.

export type Lang = 'uz' | 'ru' | 'en';

/** The shell's language from the system locale (app.getLocale(), e.g. "ru-RU", "en-US", "uz-Latn-UZ"). */
export function langFromLocale(locale: string | undefined): Lang {
  const l = (locale ?? '').toLowerCase();
  if (l.startsWith('ru')) return 'ru';
  if (l.startsWith('en')) return 'en';
  return 'uz';
}

export interface ShellText {
  picker: { title: string; ask: string; screens: string; windows: string; screen: (n: number) => string; share: string; cancel: string; empty: string; macPermission: string; openSettings: string };
  menu: {
    app: string;
    file: string;
    edit: string;
    view: string;
    window: string;
    help: string;
    reload: string;
    quit: string;
    undo: string;
    redo: string;
    cut: string;
    copy: string;
    paste: string;
    selectAll: string;
    zoomIn: string;
    zoomOut: string;
    zoomReset: string;
    fullscreen: string;
    devTools: string;
    minimize: string;
    close: string;
    about: string;
    hide: string;
    hideOthers: string;
    showAll: string;
    site: string;
    recordings: string;
    version: (v: string) => string;
  };
  tray: { open: string; quit: string; tooltip: string };
  offline: { title: string; body: string; retry: string; waiting: string };
  save: { title: string };
  leave: { title: string; body: string; stay: string; leave: string };
}

const uz: ShellText = {
  picker: {
    title: 'Ekran ulashish',
    ask: 'Qaysi ekranni ulashasiz?',
    screens: 'Ekranlar',
    windows: 'Oynalar',
    screen: (n) => `Ekran ${n}`,
    share: 'Ulashish',
    cancel: 'Bekor qilish',
    empty: 'Ulashish uchun oyna topilmadi.',
    macPermission: 'Ekranni ulashish uchun macOS sozlamalarida SamMeet’ga «Ekran yozuvi» ruxsatini bering, so‘ng ilovani qayta oching.',
    openSettings: 'Sozlamalarni ochish',
  },
  menu: {
    app: 'SamMeet',
    file: 'Fayl',
    edit: 'Tahrirlash',
    view: 'Ko‘rinish',
    window: 'Oyna',
    help: 'Yordam',
    reload: 'Qayta yuklash',
    quit: 'Chiqish',
    undo: 'Bekor qilish',
    redo: 'Qaytarish',
    cut: 'Kesib olish',
    copy: 'Nusxalash',
    paste: 'Qo‘yish',
    selectAll: 'Hammasini tanlash',
    zoomIn: 'Kattalashtirish',
    zoomOut: 'Kichiklashtirish',
    zoomReset: 'Asl o‘lcham',
    fullscreen: 'To‘liq ekran',
    devTools: 'Dasturchi vositalari',
    minimize: 'Yig‘ish',
    close: 'Yopish',
    about: 'SamMeet haqida',
    hide: 'SamMeet’ni yashirish',
    hideOthers: 'Boshqalarini yashirish',
    showAll: 'Hammasini ko‘rsatish',
    site: 'SamMeet sayti',
    recordings: 'Yozuvlar papkasi',
    version: (v) => `Versiya ${v}`,
  },
  tray: { open: 'SamMeet’ni ochish', quit: 'Chiqish', tooltip: 'SamMeet' },
  offline: {
    title: 'Internet aloqasi yo‘q',
    body: 'SamMeet serveriga ulanib bo‘lmadi. Internetni tekshiring, ulanish tiklanishi bilan sahifa o‘zi ochiladi.',
    retry: 'Qayta urinish',
    waiting: 'Ulanish kutilmoqda…',
  },
  save: { title: 'Faylni saqlash' },
  leave: { title: 'Sahifadan chiqasizmi?', body: 'Yozib olish yoki saqlanmagan o‘zgarish bor. Chiqsangiz, yozuv shu joyida to‘xtaydi, saqlanmagan o‘zgarish esa yo‘qoladi.', stay: 'Qolish', leave: 'Chiqish' },
};

const ru: ShellText = {
  picker: {
    title: 'Демонстрация экрана',
    ask: 'Какой экран показать?',
    screens: 'Экраны',
    windows: 'Окна',
    screen: (n) => `Экран ${n}`,
    share: 'Показать',
    cancel: 'Отмена',
    empty: 'Нет окон для показа.',
    macPermission: 'Чтобы показывать экран, разрешите SamMeet «Запись экрана» в настройках macOS и перезапустите приложение.',
    openSettings: 'Открыть настройки',
  },
  menu: {
    app: 'SamMeet',
    file: 'Файл',
    edit: 'Правка',
    view: 'Вид',
    window: 'Окно',
    help: 'Справка',
    reload: 'Перезагрузить',
    quit: 'Выйти',
    undo: 'Отменить',
    redo: 'Повторить',
    cut: 'Вырезать',
    copy: 'Копировать',
    paste: 'Вставить',
    selectAll: 'Выделить всё',
    zoomIn: 'Увеличить',
    zoomOut: 'Уменьшить',
    zoomReset: 'Исходный размер',
    fullscreen: 'Полный экран',
    devTools: 'Инструменты разработчика',
    minimize: 'Свернуть',
    close: 'Закрыть',
    about: 'О SamMeet',
    hide: 'Скрыть SamMeet',
    hideOthers: 'Скрыть остальные',
    showAll: 'Показать все',
    site: 'Сайт SamMeet',
    recordings: 'Папка записей',
    version: (v) => `Версия ${v}`,
  },
  tray: { open: 'Открыть SamMeet', quit: 'Выйти', tooltip: 'SamMeet' },
  offline: {
    title: 'Нет подключения к интернету',
    body: 'Не удалось подключиться к серверу SamMeet. Проверьте интернет: страница откроется сама, как только связь восстановится.',
    retry: 'Повторить',
    waiting: 'Ждём подключения…',
  },
  save: { title: 'Сохранить файл' },
  leave: { title: 'Уйти со страницы?', body: 'Идёт запись или есть несохранённые изменения. Если уйти, запись остановится, а несохранённые изменения пропадут.', stay: 'Остаться', leave: 'Уйти' },
};

const en: ShellText = {
  picker: {
    title: 'Screen sharing',
    ask: 'Which screen do you want to share?',
    screens: 'Screens',
    windows: 'Windows',
    screen: (n) => `Screen ${n}`,
    share: 'Share',
    cancel: 'Cancel',
    empty: 'No windows to share.',
    macPermission: 'To share your screen, allow SamMeet “Screen Recording” in macOS settings, then reopen the app.',
    openSettings: 'Open settings',
  },
  menu: {
    app: 'SamMeet',
    file: 'File',
    edit: 'Edit',
    view: 'View',
    window: 'Window',
    help: 'Help',
    reload: 'Reload',
    quit: 'Quit',
    undo: 'Undo',
    redo: 'Redo',
    cut: 'Cut',
    copy: 'Copy',
    paste: 'Paste',
    selectAll: 'Select all',
    zoomIn: 'Zoom in',
    zoomOut: 'Zoom out',
    zoomReset: 'Actual size',
    fullscreen: 'Full screen',
    devTools: 'Developer tools',
    minimize: 'Minimize',
    close: 'Close',
    about: 'About SamMeet',
    hide: 'Hide SamMeet',
    hideOthers: 'Hide others',
    showAll: 'Show all',
    site: 'SamMeet website',
    recordings: 'Recordings folder',
    version: (v) => `Version ${v}`,
  },
  tray: { open: 'Open SamMeet', quit: 'Quit', tooltip: 'SamMeet' },
  offline: {
    title: 'No internet connection',
    body: 'SamMeet could not reach its server. Check your internet: the page opens by itself as soon as the connection is back.',
    retry: 'Try again',
    waiting: 'Waiting for the connection…',
  },
  save: { title: 'Save file' },
  leave: { title: 'Leave this page?', body: 'A recording is running or there are unsaved changes. If you leave, the recording stops and the unsaved changes are lost.', stay: 'Stay', leave: 'Leave' },
};

const TEXT: Readonly<Record<Lang, ShellText>> = { uz, ru, en };

export function shellText(lang: Lang): ShellText {
  return TEXT[lang];
}

/** The screen picker in the person's language (kept for the call sites and tests that only need the question). */
export function pickerText(locale: string): { ask: string; cancel: string } {
  const t = shellText(langFromLocale(locale)).picker;
  return { ask: t.ask, cancel: t.cancel };
}
