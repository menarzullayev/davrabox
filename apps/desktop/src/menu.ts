// The localized application menu (type-only Electron import, so it is unit-tested without Electron).
// Windows and Linux: the bar is hidden until Alt is pressed (autoHideMenuBar). macOS: the standard app menu, which
// also carries the copy/paste shortcuts the page needs.
import type { MenuItemConstructorOptions } from 'electron';
import type { ShellText } from './i18n';

export interface MenuActions {
  reload: () => void;
  openSite: () => void;
  openRecordings: () => void;
  quit: () => void;
}

export function menuTemplate(t: ShellText['menu'], platform: NodeJS.Platform, opts: { packaged: boolean; version: string }, act: MenuActions): MenuItemConstructorOptions[] {
  const mac = platform === 'darwin';
  const edit: MenuItemConstructorOptions = {
    label: t.edit,
    submenu: [
      { label: t.undo, role: 'undo' },
      { label: t.redo, role: 'redo' },
      { type: 'separator' },
      { label: t.cut, role: 'cut' },
      { label: t.copy, role: 'copy' },
      { label: t.paste, role: 'paste' },
      { label: t.selectAll, role: 'selectAll' },
    ],
  };
  const view: MenuItemConstructorOptions = {
    label: t.view,
    submenu: [
      { label: t.reload, accelerator: 'CmdOrCtrl+R', click: act.reload },
      { type: 'separator' },
      { label: t.zoomReset, role: 'resetZoom' },
      { label: t.zoomIn, role: 'zoomIn' },
      { label: t.zoomOut, role: 'zoomOut' },
      { type: 'separator' },
      { label: t.fullscreen, role: 'togglefullscreen' },
      ...(opts.packaged ? [] : [{ label: t.devTools, role: 'toggleDevTools' } as MenuItemConstructorOptions]),
    ],
  };
  const help: MenuItemConstructorOptions = {
    label: t.help,
    role: 'help',
    submenu: [
      { label: t.site, click: act.openSite },
      { label: t.recordings, click: act.openRecordings },
      { type: 'separator' },
      { label: t.version(opts.version), enabled: false },
    ],
  };
  if (mac) {
    return [
      {
        label: t.app,
        submenu: [
          { label: t.about, role: 'about' },
          { type: 'separator' },
          { label: t.hide, role: 'hide' },
          { label: t.hideOthers, role: 'hideOthers' },
          { label: t.showAll, role: 'unhide' },
          { type: 'separator' },
          { label: t.quit, accelerator: 'Cmd+Q', click: act.quit },
        ],
      },
      edit,
      view,
      { label: t.window, submenu: [{ label: t.minimize, role: 'minimize' }, { label: t.close, role: 'close' }] },
      help,
    ];
  }
  return [{ label: t.file, submenu: [{ label: t.quit, accelerator: 'Ctrl+Q', click: act.quit }] }, edit, view, help];
}
