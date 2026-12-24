import { isCapacitorShell } from '../platform/capacitor';

/** Same limit as file uploads; a bigger blob is not worth a base64 copy through the bridge. */
const MAX_NATIVE_BYTES = 25 * 1024 * 1024;

export interface FileSaveWindow {
  Capacitor?: { isNativePlatform?: () => boolean; Plugins?: { FileSave?: { save?: (o: { name: string; mime: string; data: string }) => unknown } } };
}

/** Android shell: the WebView cannot download blob: URLs, so FileSavePlugin.java writes the file to Downloads. False = not handled. */
export function saveViaApp(blob: Blob, filename: string, win: FileSaveWindow | undefined = typeof window === 'undefined' ? undefined : (window as unknown as FileSaveWindow)): boolean {
  const save = win && isCapacitorShell(win) ? win.Capacitor?.Plugins?.FileSave?.save : undefined;
  if (!save || blob.size > MAX_NATIVE_BYTES) return false;
  void (async () => {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    await save({ name: filename, mime: blob.type, data: btoa(bin) });
  })().catch(() => undefined);
  return true;
}

/** Saves a blob made in the browser (Excel, PNG, SVG) as a file; nothing goes to the server. */
export function saveBlob(blob: Blob, filename: string): void {
  if (saveViaApp(blob, filename)) return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** A file name from the meeting title: letters, digits, dot, dash and underscore only. */
export function fileBase(title: string, fallback: string): string {
  return title.replace(/[^\p{L}\p{N}._-]+/gu, '_').replace(/^_+|_+$/g, '').slice(0, 60) || fallback;
}

export function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}
