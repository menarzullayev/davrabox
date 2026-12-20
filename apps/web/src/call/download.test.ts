import { describe, expect, it, vi } from 'vitest';
import { saveViaApp } from './download';

const shell = (save?: (o: { name: string; mime: string; data: string }) => unknown) => ({ Capacitor: { isNativePlatform: () => true, Plugins: { FileSave: { save } } } });

describe('saveViaApp', () => {
  it('passes the file to the Android shell as base64', async () => {
    const save = vi.fn().mockResolvedValue({});
    expect(saveViaApp(new Blob(['hello'], { type: 'text/plain' }), 'a.txt', shell(save))).toBe(true);
    await vi.waitFor(() => expect(save).toHaveBeenCalledWith({ name: 'a.txt', mime: 'text/plain', data: 'aGVsbG8=' }));
  });
  it('is not handled in a browser, in a shell without the plugin, or for a file over 25 MB', () => {
    expect(saveViaApp(new Blob(['x']), 'a.txt', {})).toBe(false);
    expect(saveViaApp(new Blob(['x']), 'a.txt', { Capacitor: { isNativePlatform: () => false, Plugins: { FileSave: { save: vi.fn() } } } })).toBe(false);
    expect(saveViaApp(new Blob(['x']), 'a.txt', shell(undefined))).toBe(false);
    const save = vi.fn();
    expect(saveViaApp({ size: 25 * 1024 * 1024 + 1 } as Blob, 'big.bin', shell(save))).toBe(false);
    expect(save).not.toHaveBeenCalled();
  });
  it('swallows a failing bridge call', async () => {
    const save = vi.fn().mockRejectedValue(new Error('x'));
    expect(saveViaApp(new Blob(['x']), 'a.txt', shell(save))).toBe(true);
    await vi.waitFor(() => expect(save).toHaveBeenCalled());
  });
});
