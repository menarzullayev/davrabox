import type { MenuItemConstructorOptions } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { defaultSaveFolder, isVideoFile, safeFileName } from '../src/files';
import { shellText } from '../src/i18n';
import { menuTemplate } from '../src/menu';

const join = (...p: string[]) => p.join('/');
const acts = () => ({ reload: vi.fn(), openSite: vi.fn(), openRecordings: vi.fn(), quit: vi.fn() });
const labels = (items: MenuItemConstructorOptions[]) => items.map((i) => i.label);
const flat = (items: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] =>
  items.flatMap((i) => [i, ...(Array.isArray(i.submenu) ? flat(i.submenu as MenuItemConstructorOptions[]) : [])]);

describe('application menu', () => {
  it('is localized on Windows/Linux', () => {
    expect(labels(menuTemplate(shellText('uz').menu, 'win32', { packaged: true, version: '1.2.3' }, acts()))).toEqual(['Fayl', 'Tahrirlash', 'Ko‘rinish', 'Yordam']);
    expect(labels(menuTemplate(shellText('ru').menu, 'linux', { packaged: true, version: '1.2.3' }, acts()))).toEqual(['Файл', 'Правка', 'Вид', 'Справка']);
  });
  it('has the macOS app menu with edit shortcuts', () => {
    const m = menuTemplate(shellText('en').menu, 'darwin', { packaged: true, version: '1.2.3' }, acts());
    expect(labels(m)).toEqual(['SamMeet', 'Edit', 'View', 'Window', 'Help']);
    expect(flat(m).map((i) => i.role).filter(Boolean)).toEqual(expect.arrayContaining(['copy', 'paste', 'selectAll', 'undo']));
  });
  it('has no developer tools in a packaged build', () => {
    const roles = (packaged: boolean) => flat(menuTemplate(shellText('uz').menu, 'win32', { packaged, version: '1' }, acts())).map((i) => i.role);
    expect(roles(true)).not.toContain('toggleDevTools');
    expect(roles(false)).toContain('toggleDevTools');
  });
  it('wires the actions and shows the version', () => {
    const a = acts();
    const items = flat(menuTemplate(shellText('uz').menu, 'win32', { packaged: true, version: '0.2.0' }, a));
    (items.find((i) => i.label === 'Yozuvlar papkasi')!.click as () => void)();
    (items.find((i) => i.label === 'Chiqish')!.click as () => void)();
    expect(a.openRecordings).toHaveBeenCalledOnce();
    expect(a.quit).toHaveBeenCalledOnce();
    expect(items.some((i) => i.label === 'Versiya 0.2.0')).toBe(true);
  });
});

describe('saved files', () => {
  it('puts videos in Videos/SamMeet and everything else in Downloads', () => {
    const dirs = { videos: '/home/a/Videos', downloads: '/home/a/Downloads' };
    expect(defaultSaveFolder('Yig‘ilish-2026-12-22.webm', dirs, join)).toBe('/home/a/Videos/SamMeet');
    expect(defaultSaveFolder('rec.MP4', dirs, join)).toBe('/home/a/Videos/SamMeet');
    expect(defaultSaveFolder('tabel-2026-12.xlsx', dirs, join)).toBe('/home/a/Downloads');
    expect(isVideoFile('noext')).toBe(false);
  });
  it('makes file names safe', () => {
    expect(safeFileName('..\\..\\Windows\\evil.exe')).toBe('evil.exe');
    expect(safeFileName('../../etc/passwd')).toBe('passwd');
    expect(safeFileName('a:b*c?.webm')).toBe('a_b_c_.webm');
    expect(safeFileName('CON.txt')).toBe('SamMeet');
    expect(safeFileName('   ')).toBe('SamMeet');
    expect(safeFileName('x'.repeat(300)).length).toBe(180);
  });
});
