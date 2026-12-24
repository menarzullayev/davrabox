import { app, BrowserWindow, Menu, Tray, net, protocol, desktopCapturer, dialog, ipcMain, nativeImage, nativeTheme, screen, session, shell, systemPreferences, type DesktopCapturerSource, type WebContents } from 'electron';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { defaultSaveFolder, safeFileName, RECORDINGS_FOLDER } from './files';
import { langFromLocale, shellText, type ShellText } from './i18n';
import { menuTemplate } from './menu';
import { chosenSource, pickerSources, thumbnailSize, type PickerSource } from './picker';
import { DEEP_LINK_SCHEME, appOriginFrom, isAllowedAuthNavigation, isAllowedDownload, isAllowedNavigation, isAllowedPermission, isSafeExternalUrl, joinLinkFromArgv, nextAuthFlow, resolveJoinLink, SHELL_SCHEME, shellFileFor, shouldShowOffline, shouldShowOfflineForStatus } from './security';
import { startAutoUpdates } from './updater';
import { WINDOW_BG, initialWindowSize, parseThemeMessage, windowBackground } from './window';
import { isOffScreen, parseWindowState, restoreBounds, type SavedWindowState } from './window-state';

// The desktop app is a hardened shell around the web client. It opens no local port, exposes no Node.js to the page,
// refuses navigation away from the app origin and only passes a minimal, fixed bridge through the preload script.
const APP_ORIGIN = appOriginFrom(process.env.DAVRABOX_URL);
// The application lives at /app ("/" is the public landing page).
const START_URL = `${APP_ORIGIN}/app`;
const MIN_SIZE = { width: 800, height: 560 };
// CI smoke test of a packaged build: start, show the first page (the app or the offline page), exit 0.
const SMOKE = process.argv.includes('--smoke-test');

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
let pendingLink: string | null = null; // app URL of a meeting link that arrived before the window existed
let failedUrl: string = START_URL; // the app page the offline page retries
let authFlow: number | null = null; // start time of a sign-in that began on APP_ORIGIN/auth/ (see isAllowedAuthNavigation)

// The shell's own pages come from the package through sammeet-shell://app/ (the file:// fuse is off). Standard + secure so
// they get a real origin for their CSP 'self'; the page origin can neither navigate to them nor read them (cross-origin).
protocol.registerSchemesAsPrivileged([{ scheme: SHELL_SCHEME, privileges: { standard: true, secure: true } }]);
const shellUrl = (name: string, query?: Record<string, string>) => `${SHELL_SCHEME}://app/${name}${query ? `?${new URLSearchParams(query).toString()}` : ''}`;

const text = (): ShellText => shellText(langFromLocale(app.getLocale()));
const recordingsDir = () => join(app.getPath('videos'), RECORDINGS_FOLDER);
const stateFile = () => join(app.getPath('userData'), 'window-state.json');

// A link must not replace a running call. When the page listens (preload: onJoinLink, web platform/join-links.ts), the
// link goes to it as the "sammeet:join" window event, which carries the whole link (E2EE key and passcode included) and
// lets the page ask first during a call. Only when no page listens (not loaded yet) is the window loaded with the link.
const joinListeners = new Set<number>();

function openMeeting(url: string): void {
  if (!win) return;
  const wc = win.webContents;
  if (joinListeners.has(wc.id) && wc.getURL().startsWith(APP_ORIGIN)) {
    // url is built by resolveJoinLink on the app origin from a fixed alphabet; JSON.stringify quotes it for the script.
    void wc.executeJavaScript(`window.dispatchEvent(new CustomEvent('sammeet:join', { detail: { url: ${JSON.stringify(url)} } }))`, true);
  } else void win.loadURL(url);
  showWindow();
}

function handleJoinLink(link: { url: string } | null): void {
  if (!link) return;
  if (win) openMeeting(link.url);
  else pendingLink = link.url;
}

function showWindow(): void {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) win.show();
  win.focus();
}

// ---------- screen picker ----------

interface PickerState {
  wc: WebContents;
  offered: PickerSource[];
  data: { text: Record<string, string>; sources: Array<PickerSource & { thumb: string }> };
  finish: (id: string | null) => void;
}
let picker: PickerState | null = null;

async function macScreenAccessOk(t: ShellText['picker']): Promise<boolean> {
  if (process.platform !== 'darwin') return true;
  const status = systemPreferences.getMediaAccessStatus('screen');
  if (status !== 'denied' && status !== 'restricted') return true;
  const { response } = await dialog.showMessageBox(win ?? undefined!, { type: 'info', message: t.macPermission, buttons: [t.openSettings, t.cancel], cancelId: 1 });
  if (response === 0) void shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture');
  return false;
}

/** Shows the picker (screens and windows with live thumbnails) and resolves with the chosen source, or null. */
async function pickSource(): Promise<DesktopCapturerSource | null> {
  if (picker) return null; // one picker at a time
  const t = text().picker;
  if (!(await macScreenAccessOk(t))) return null;
  const display = win ? screen.getDisplayMatching(win.getBounds()) : screen.getPrimaryDisplay();
  const raw = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: thumbnailSize(display.scaleFactor) });
  // Our own window is left out: sharing it would show the call inside itself.
  const offered = pickerSources(raw, t.screen, win ? [win.getMediaSourceId()] : []);
  if (offered.length === 0) return null;
  const thumbs = new Map(raw.map((s) => [s.id, s.thumbnail.isEmpty() ? '' : `data:image/jpeg;base64,${s.thumbnail.toJPEG(80).toString('base64')}`]));

  return new Promise((resolve) => {
    const pw = new BrowserWindow({
      parent: win ?? undefined,
      modal: win !== null,
      width: 780,
      height: 580,
      minWidth: 520,
      minHeight: 420,
      show: false,
      title: t.title,
      autoHideMenuBar: true,
      backgroundColor: nativeTheme.shouldUseDarkColors ? WINDOW_BG.dark : WINDOW_BG.light,
      webPreferences: {
        preload: join(__dirname, 'picker-preload.cjs'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
        spellcheck: false,
        devTools: !app.isPackaged,
      },
    });
    pw.setMenu(null);
    let done = false;
    const finish = (id: string | null) => {
      if (done) return;
      done = true;
      picker = null;
      if (!pw.isDestroyed()) pw.close();
      resolve(id ? (raw.find((s) => s.id === id) ?? null) : null);
    };
    picker = {
      wc: pw.webContents,
      offered,
      finish,
      data: {
        text: { title: t.title, ask: t.ask, screens: t.screens, windows: t.windows, share: t.share, cancel: t.cancel, empty: t.empty },
        sources: offered.map((s) => ({ ...s, thumb: thumbs.get(s.id) ?? '' })),
      },
    };
    pw.on('closed', () => finish(null));
    pw.once('ready-to-show', () => pw.show());
    void pw.loadURL(shellUrl('picker.html'));
  });
}

// ---------- session ----------

function hardenSession(): void {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((wc, permission, callback) => callback(isAllowedPermission(permission, wc.getURL(), APP_ORIGIN)));
  ses.setPermissionCheckHandler((_wc, permission, requestingOrigin) => isAllowedPermission(permission, requestingOrigin, APP_ORIGIN));
  ses.setDevicePermissionHandler(() => false); // no USB/HID/serial devices
  // Screen sharing: the web client calls getDisplayMedia; the shell shows its own picker and decides which source is offered.
  ses.setDisplayMediaRequestHandler(
    (request, callback) => {
      if (!isAllowedNavigation(request.frame?.url ?? '', APP_ORIGIN)) return callback({});
      void pickSource().then(
        // Loopback is the sound of the whole computer, so only when the page asked for sound (its own switch in the share dialog).
        (chosen) => (chosen ? callback({ video: chosen, audio: request.audioRequested && process.platform === 'win32' ? 'loopback' : undefined }) : callback({})),
        () => callback({}),
      );
    },
    { useSystemPicker: false },
  );
  // Files the page saves (a local recording without the save picker, exports): only from the app origin, through the
  // system save dialog that opens in Videos/SamMeet for videos and in Downloads otherwise.
  ses.on('will-download', (event, item) => {
    if (!isAllowedDownload(item.getURL(), APP_ORIGIN)) {
      event.preventDefault();
      return;
    }
    const name = safeFileName(item.getFilename());
    const folder = defaultSaveFolder(name, { videos: app.getPath('videos'), downloads: app.getPath('downloads') }, join);
    try {
      mkdirSync(folder, { recursive: true });
    } catch {
      /* the dialog still opens; the person picks another folder */
    }
    item.setSaveDialogOptions({ title: text().save.title, defaultPath: join(folder, name) });
  });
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
    const link = resolveJoinLink(url, APP_ORIGIN);
    if (link) handleJoinLink(link); // a meeting link opened from the page itself stays in the app
    else if (isSafeExternalUrl(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
}

// ---------- main window ----------

function readState(): SavedWindowState | null {
  try {
    return parseWindowState(readFileSync(stateFile(), 'utf8'));
  } catch {
    return null;
  }
}

function saveState(): void {
  if (!win || SMOKE) return;
  const b = win.getNormalBounds();
  try {
    writeFileSync(stateFile(), JSON.stringify({ ...b, maximized: win.isMaximized() }));
  } catch {
    /* not fatal: the next start opens centred */
  }
}

function showOffline(url: string): void {
  if (!win) return;
  const t = text().offline;
  failedUrl = isAllowedNavigation(url, APP_ORIGIN) ? url : START_URL;
  void win.loadURL(shellUrl('offline.html', { title: t.title, body: t.body, retry: t.retry, waiting: t.waiting }));
}

function createWindow(): void {
  const saved = readState();
  const restored = restoreBounds(saved, screen.getAllDisplays(), MIN_SIZE);
  const size = initialWindowSize(screen.getPrimaryDisplay().workAreaSize, MIN_SIZE);
  win = new BrowserWindow({
    ...(restored ?? { ...size, center: true }),
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
    show: false,
    backgroundColor: WINDOW_BG.dark,
    title: 'SamMeet',
    autoHideMenuBar: true,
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
  const w = win;
  w.once('ready-to-show', () => {
    if (!restored) {
      // Shown at the computed size even if the window manager restored something smaller.
      const b = w.getBounds();
      if (b.width < size.width || b.height < size.height) {
        w.setSize(size.width, size.height);
        w.center();
      }
    }
    if (saved?.maximized) w.maximize();
    w.show();
    if (SMOKE) {
      console.log(`SamMeet smoke test: window shown (${w.webContents.getURL().split('?')[0]})`);
      setTimeout(() => app.exit(0), 1500);
    }
  });
  w.webContents.on('did-fail-load', (_e, code, _desc, url, isMainFrame) => {
    if (shouldShowOffline(code, isMainFrame, url, APP_ORIGIN)) showOffline(url);
  });
  // The server or the tunnel answered with an error page (a restart, 502-504): the retry screen instead of the raw page.
  w.webContents.on('did-navigate', (_e, url, status) => {
    if (shouldShowOfflineForStatus(status, url, APP_ORIGIN)) showOffline(url);
  });
  // The page asks before it goes away (a recording, unsaved changes). Without this Electron silently keeps the window open.
  w.webContents.on('will-prevent-unload', (event) => {
    const t = text().leave;
    const stay = dialog.showMessageBoxSync(w, { type: 'question', message: t.title, detail: t.body, buttons: [t.stay, t.leave], defaultId: 0, cancelId: 0, noLink: true }) === 0;
    if (stay) quitting = false;
    else event.preventDefault();
  });
  w.webContents.on('render-process-gone', (_e, details) => {
    if (details.reason !== 'clean-exit') void w.loadURL(START_URL);
  });
  w.on('close', saveState);
  w.on('closed', () => {
    win = null;
  });
  void w.loadURL(pendingLink ?? START_URL);
  pendingLink = null;
}

/** A monitor was unplugged or rearranged: bring the window back onto a connected screen. */
function keepOnScreen(): void {
  if (!win || win.isMaximized() || win.isFullScreen()) return;
  if (isOffScreen(win.getBounds(), screen.getAllDisplays())) {
    const size = initialWindowSize(screen.getPrimaryDisplay().workAreaSize, MIN_SIZE);
    win.setBounds({ ...screen.getPrimaryDisplay().workArea, ...size });
    win.center();
  }
}

function openRecordings(): void {
  const dir = recordingsDir();
  try {
    mkdirSync(dir, { recursive: true });
  } catch {
    /* openPath reports it */
  }
  void shell.openPath(dir);
}

function buildMenu(): void {
  const t = text();
  const template = menuTemplate(t.menu, process.platform, { packaged: app.isPackaged, version: app.getVersion() }, {
    reload: () => void win?.loadURL(START_URL),
    openSite: () => void shell.openExternal(`${APP_ORIGIN}/`),
    openRecordings,
    quit: () => app.quit(),
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/** Tray icon on Windows and Linux (macOS has the Dock): open the window or quit, also while it is minimised. */
function buildTray(): void {
  if (process.platform === 'darwin' || tray) return;
  const icon = nativeImage.createFromPath(join(__dirname, 'tray.png'));
  if (icon.isEmpty()) return;
  const t = text().tray;
  tray = new Tray(icon);
  tray.setToolTip(t.tooltip);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: t.open, click: () => (win ? showWindow() : createWindow()) },
      { type: 'separator' },
      { label: t.quit, click: () => app.quit() },
    ]),
  );
  tray.on('click', () => (win ? showWindow() : createWindow()));
}

function smokeChecks(): void {
  for (const f of ['preload.cjs', 'picker-preload.cjs', 'picker.html', 'picker.js', 'offline.html', 'offline.js', 'shell.css', 'tray.png']) {
    if (!existsSync(join(__dirname, f))) {
      console.error(`SamMeet smoke test: ${f} is missing from the package`);
      app.exit(3);
    }
  }
  setTimeout(() => {
    console.error('SamMeet smoke test: no window within 90 s');
    app.exit(2);
  }, 90_000).unref();
}

// ---------- app lifecycle ----------

app.on('web-contents-created', (_e, wc) => {
  hardenContents(wc);
  wc.on('will-attach-webview', (event) => event.preventDefault());
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // Windows: notifications and the taskbar group need the same id as the installer (build.appId).
  if (process.platform === 'win32') app.setAppUserModelId('uz.davrabox.desktop');
  app.on('second-instance', (_e, argv) => {
    handleJoinLink(joinLinkFromArgv(argv, APP_ORIGIN));
    showWindow();
  });
  app.on('open-url', (event, url) => {
    event.preventDefault();
    handleJoinLink(resolveJoinLink(url, APP_ORIGIN));
  });
  // The portable build runs from a temporary folder that is gone once it closes: it must not take over the links.
  if (!SMOKE && !process.env.PORTABLE_EXECUTABLE_DIR) app.setAsDefaultProtocolClient(DEEP_LINK_SCHEME);
  app.on('before-quit', () => {
    quitting = true;
  });
  void app.whenReady().then(() => {
    if (SMOKE) smokeChecks();
    protocol.handle(SHELL_SCHEME, (request) => {
      const name = shellFileFor(request.url);
      return name ? net.fetch(pathToFileURL(join(__dirname, name)).toString()) : new Response('Not found', { status: 404 });
    });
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
    ipcMain.on('davra:retry', (event) => {
      if (win && event.sender === win.webContents && shellFileFor(event.senderFrame?.url ?? '') === 'offline.html') void win.loadURL(failedUrl);
    });
    ipcMain.handle('sammeet:picker-init', (event) => (picker && event.sender === picker.wc ? picker.data : null));
    ipcMain.on('sammeet:picker-choose', (event, id) => {
      if (picker && event.sender === picker.wc) picker.finish(chosenSource(id, picker.offered));
    });
    buildMenu();
    handleJoinLink(joinLinkFromArgv(process.argv, APP_ORIGIN));
    createWindow();
    buildTray();
    screen.on('display-removed', keepOnScreen);
    screen.on('display-metrics-changed', keepOnScreen);
    if (!SMOKE) startAutoUpdates();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
      else showWindow();
    });
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' || quitting) app.quit();
  });
}
