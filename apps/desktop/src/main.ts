import { app, BrowserWindow, Menu, desktopCapturer, dialog, ipcMain, nativeTheme, screen, session, shell, type WebContents } from 'electron';
import { join } from 'node:path';
import { startAutoUpdates } from './updater';
import { WINDOW_BG, initialWindowSize, parseThemeMessage, windowBackground } from './window';
import { DEEP_LINK_SCHEME, appOriginFrom, isAllowedAuthNavigation, isAllowedNavigation, isAllowedPermission, isSafeExternalUrl, nextAuthFlow, parseDeepLink } from './security';

// The desktop app is a hardened shell around the web client. It opens no local port, exposes no Node.js to the page,
// refuses navigation away from the app origin and only passes a minimal, fixed bridge through the preload script.
const APP_ORIGIN = appOriginFrom(process.env.DAVRABOX_URL);
// The application lives at /app ("/" is the public landing page).
const START_URL = `${APP_ORIGIN}/app`;

let win: BrowserWindow | null = null;
let pendingLink: string | null = null;
let authFlow: number | null = null; // start time of a sign-in that began on APP_ORIGIN/auth/ (see isAllowedAuthNavigation)

// A link must not replace a running call: the page gets an `open-join-link` event (preload: onJoinLink) and decides.
// Only when no page listener answers (page not loaded yet) the window is loaded with the link.
const joinListeners = new Set<number>();

function openMeeting(code: string): void {
  if (!win) return;
  if (joinListeners.has(win.webContents.id) && win.webContents.getURL().startsWith(APP_ORIGIN)) win.webContents.send('open-join-link', code);
  else void win.loadURL(`${START_URL}?join=${code}`);
  if (win.isMinimized()) win.restore();
  win.focus();
}

function handleDeepLink(raw: string | undefined): void {
  if (!raw) return;
  const link = parseDeepLink(raw);
  if (!link) return;
  if (win) openMeeting(link.code);
  else pendingLink = link.code;
}

/** The screen picker in the person's language: Russian or English when the system is set to it, Uzbek otherwise (the product default). */
function pickerText(locale: string): { ask: string; cancel: string } {
  if (locale.startsWith('ru')) return { ask: 'Какой экран показать?', cancel: 'Отмена' };
  if (locale.startsWith('en')) return { ask: 'Which screen do you want to share?', cancel: 'Cancel' };
  return { ask: 'Qaysi ekranni ko‘rsatasiz?', cancel: 'Bekor qilish' };
}

function hardenSession(): void {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((wc, permission, callback) => callback(isAllowedPermission(permission, wc.getURL(), APP_ORIGIN)));
  ses.setPermissionCheckHandler((_wc, permission, requestingOrigin) => isAllowedPermission(permission, requestingOrigin, APP_ORIGIN));
  ses.setDevicePermissionHandler(() => false); // no USB/HID/serial devices
  // Screen sharing: the web client calls getDisplayMedia; the shell decides which source is offered.
  ses.setDisplayMediaRequestHandler(
    (request, callback) => {
      if (!isAllowedNavigation(request.frame?.url ?? '', APP_ORIGIN)) return callback({});
      void (async () => {
        const sources = await desktopCapturer.getSources({ types: ['screen'] });
        if (sources.length === 0) return callback({});
        let chosen = sources[0]!;
        if (sources.length > 1) {
          const buttons = sources.slice(0, 4).map((s) => s.name);
          const t = pickerText(app.getLocale());
          const { response } = await dialog.showMessageBox(win ?? undefined!, { type: 'question', message: t.ask, buttons: [...buttons, t.cancel], cancelId: buttons.length });
          if (response >= buttons.length) return callback({});
          chosen = sources[response]!;
        }
        callback({ video: chosen, audio: process.platform === 'win32' ? 'loopback' : undefined });
      })();
    },
    { useSystemPicker: false },
  );
}

function hardenContents(wc: WebContents): void {
  const main = () => win !== null && wc === win.webContents; // the sign-in exception is for the main window only
  const decide = (url: string): boolean => {
    const now = Date.now();
    const ok = isAllowedNavigation(url, APP_ORIGIN) || (main() && isAllowedAuthNavigation(url, APP_ORIGIN, authFlow, now));
    if (ok && main()) authFlow = nextAuthFlow(url, APP_ORIGIN, authFlow, now);
    return ok;
  };
  wc.on('will-navigate', (event, url) => {
    if (!decide(url)) {
      event.preventDefault();
      if (isSafeExternalUrl(url)) void shell.openExternal(url);
    }
  });
  wc.on('will-redirect', (event, url) => {
    if (!decide(url)) event.preventDefault();
  });
  wc.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
}

function createWindow(): void {
  const size = initialWindowSize(screen.getPrimaryDisplay().workAreaSize);
  win = new BrowserWindow({
    ...size,
    center: true,
    minWidth: 800,
    minHeight: 560,
    show: false,
    backgroundColor: WINDOW_BG.dark,
    title: 'SamMeet',
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });
  win.once('ready-to-show', () => {
    // Shown at the computed size even if the window manager restored something smaller.
    const b = win?.getBounds();
    if (win && b && (b.width < size.width || b.height < size.height)) {
      win.setSize(size.width, size.height);
      win.center();
    }
    win?.show();
  });
  win.on('closed', () => {
    win = null;
  });
  void win.loadURL(pendingLink ? `${START_URL}?join=${pendingLink}` : START_URL);
  pendingLink = null;
}

app.on('web-contents-created', (_e, wc) => {
  hardenContents(wc);
  wc.on('will-attach-webview', (event) => event.preventDefault());
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    handleDeepLink(argv.find((a) => a.startsWith(`${DEEP_LINK_SCHEME}://`)));
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  app.on('open-url', (event, url) => {
    event.preventDefault();
    handleDeepLink(url);
  });
  app.setAsDefaultProtocolClient(DEEP_LINK_SCHEME);
  void app.whenReady().then(() => {
    hardenSession();
    // The app starts dark (its default); the page reports its colour mode so the title bar follows it.
    nativeTheme.themeSource = 'dark';
    ipcMain.on('davra:theme', (event, value, style) => {
      const mode = parseThemeMessage(value);
      if (!mode || !win || event.sender !== win.webContents || !isAllowedNavigation(event.senderFrame?.url ?? '', APP_ORIGIN)) return;
      nativeTheme.themeSource = mode;
      win.setBackgroundColor(windowBackground(mode, style));
    });
    ipcMain.on('davra:join-listener', (event) => {
      if (win && event.sender === win.webContents && isAllowedNavigation(event.senderFrame?.url ?? '', APP_ORIGIN)) {
        joinListeners.add(event.sender.id);
        event.sender.once('did-navigate', () => joinListeners.delete(event.sender.id));
      }
    });
    if (app.isPackaged) Menu.setApplicationMenu(null);
    handleDeepLink(process.argv.find((a) => a.startsWith(`${DEEP_LINK_SCHEME}://`)));
    createWindow();
    startAutoUpdates();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
