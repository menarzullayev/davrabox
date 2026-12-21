// Personal whiteboards (the "Whiteboards" section): kept in this browser's storage only, never sent to the server
// (in-meeting boards stay ephemeral, owner decision of 2026-11-26). Images are not allowed on these boards, so a scene is
// a small JSON document. Every access is guarded: storage may be full or switched off.

export interface BoardMeta {
  id: string;
  name: string;
  updatedAt: number;
}

const LEGACY_INDEX = 'davra.boards';
const OWNER_RE = /^[A-Za-z0-9_-]{1,64}$/;
let owner: string | null = null;
/** Each account on this browser sees only its own list (a shared computer); null keeps the old unscoped list (tests). */
const INDEX = () => (owner ? `${LEGACY_INDEX}.${owner}` : LEGACY_INDEX);
const KEY = (id: string) => `davra.board.${id}`;
const ID_RE = /^[a-z0-9]{8,32}$/;

export interface BoardStore {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

function store(): BoardStore | null {
  try {
    return localStorage;
  } catch {
    return null;
  }
}

/**
 * Binds the board list to the signed-in account. Boards made before lists were per account move to the first account that
 * signs in here (in practice the person who drew them), so they are neither lost nor shown to the next person.
 */
export function bindBoardsToUser(sub: string | null | undefined, s: BoardStore | null = store()): void {
  const next = sub && OWNER_RE.test(sub) ? sub : null;
  if (next === owner && next !== null) return; // already bound (App calls this on every render)
  owner = next;
  if (!owner || !s) return;
  try {
    const legacy = s.getItem(LEGACY_INDEX);
    if (legacy === null) return;
    if (s.getItem(INDEX()) === null) s.setItem(INDEX(), legacy);
    s.removeItem(LEGACY_INDEX);
  } catch {
    /* storage unavailable or full: the old list stays where it is */
  }
}

export function listBoards(s: BoardStore | null = store()): BoardMeta[] {
  try {
    const raw = s?.getItem(INDEX());
    const v: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(v)) return [];
    return v
      .filter((b): b is BoardMeta => typeof b === 'object' && b !== null && ID_RE.test((b as BoardMeta).id) && typeof (b as BoardMeta).name === 'string' && typeof (b as BoardMeta).updatedAt === 'number')
      .sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

function writeIndex(s: BoardStore, list: BoardMeta[]): void {
  s.setItem(INDEX(), JSON.stringify(list));
}

function newId(): string {
  const a = new Uint8Array(8);
  crypto.getRandomValues(a);
  return Array.from(a, (x) => x.toString(16).padStart(2, '0')).join('');
}

/** Throws when the storage is unavailable or full (the page shows "could not save"). */
export function createBoard(name: string, now = Date.now(), s: BoardStore | null = store()): BoardMeta {
  if (!s) throw new Error('storage unavailable');
  const b: BoardMeta = { id: newId(), name: name.trim().slice(0, 80), updatedAt: now };
  s.setItem(KEY(b.id), '[]');
  writeIndex(s, [b, ...listBoards(s)]);
  return b;
}

export function renameBoard(id: string, name: string, s: BoardStore | null = store()): void {
  if (!s) throw new Error('storage unavailable');
  writeIndex(s, listBoards(s).map((b) => (b.id === id ? { ...b, name: name.trim().slice(0, 80) } : b)));
}

export function deleteBoard(id: string, s: BoardStore | null = store()): void {
  if (!s) return;
  s.removeItem(KEY(id));
  writeIndex(s, listBoards(s).filter((b) => b.id !== id));
}

/** What a deleted board was, so "Undo" can put it back. */
export interface BoardSnapshot {
  meta: BoardMeta;
  scene: string;
}

/** Deletes a board and returns what it was (null when it was not there); the caller may offer restoreBoard() for a while. */
export function removeBoard(id: string, s: BoardStore | null = store()): BoardSnapshot | null {
  if (!s) return null;
  const meta = listBoards(s).find((b) => b.id === id);
  if (!meta) return null;
  const scene = s.getItem(KEY(id)) ?? '[]';
  deleteBoard(id, s);
  return { meta, scene };
}

/** Puts a deleted board back (same id, name and drawing). Throws when the storage is unavailable or full. */
export function restoreBoard(snap: BoardSnapshot, s: BoardStore | null = store()): void {
  if (!s) throw new Error('storage unavailable');
  if (!ID_RE.test(snap.meta.id)) throw new Error('bad id');
  s.setItem(KEY(snap.meta.id), snap.scene);
  writeIndex(s, [snap.meta, ...listBoards(s).filter((b) => b.id !== snap.meta.id)]);
}

export function loadBoard(id: string, s: BoardStore | null = store()): unknown[] {
  try {
    if (!ID_RE.test(id)) return [];
    const v: unknown = JSON.parse(s?.getItem(KEY(id)) ?? '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export function saveBoard(id: string, elements: unknown[], now = Date.now(), s: BoardStore | null = store()): void {
  if (!s) throw new Error('storage unavailable');
  if (!ID_RE.test(id)) throw new Error('bad id');
  s.setItem(KEY(id), JSON.stringify(elements));
  writeIndex(s, listBoards(s).map((b) => (b.id === id ? { ...b, updatedAt: now } : b)));
}

/**
 * A cheap fingerprint of the drawing: Excalidraw bumps an element's `version` on every edit (deleting included) and never
 * lowers it, so the count plus the sum of versions changes exactly when the drawing does. Pointer moves and selection
 * changes keep it, without serialising the whole scene on every onChange.
 */
export function sceneVersionKey(els: readonly unknown[]): string {
  let sum = 0;
  for (const el of els) sum += Number((el as { version?: unknown } | null)?.version) || 0;
  return `${els.length}:${sum}`;
}
