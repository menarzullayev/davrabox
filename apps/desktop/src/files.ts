// Where files the page saves land (no Electron import: unit-tested). Recordings are kept on this computer only
// (docs/recording.md): videos default to Videos/SamMeet, everything else (exports, timesheets) to Downloads.

const VIDEO_EXT = new Set(['.mp4', '.webm', '.mkv', '.mov']);

/** The folder name under the system Videos folder. */
export const RECORDINGS_FOLDER = 'SamMeet';

/** A file name that is safe on Windows, macOS and Linux: no path parts, no reserved characters or names, bounded length. */
export function safeFileName(name: string, fallback = 'SamMeet'): string {
  const base = (name.split(/[\\/]/).pop() ?? '')
    .replace(/[<>:"|?*\u0000-\u001f]/g, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 180);
  if (!base || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i.test(base)) return fallback;
  return base;
}

export function isVideoFile(name: string): boolean {
  const i = name.lastIndexOf('.');
  return i >= 0 && VIDEO_EXT.has(name.slice(i).toLowerCase());
}

/** The folder the save dialog opens in for a file name. */
export function defaultSaveFolder(name: string, dirs: { videos: string; downloads: string }, join: (...p: string[]) => string): string {
  return isVideoFile(name) ? join(dirs.videos, RECORDINGS_FOLDER) : dirs.downloads;
}
