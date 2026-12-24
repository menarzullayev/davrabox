// A page that stays open (the Android app above all) keeps running the build it loaded until it reloads. When the person
// comes back to it after a while and a newer build is deployed, it reloads, unless something must not be interrupted: a
// call, the pre-join step or an open board (they hold updates), an open dialog or a focused text field (a form may be half
// filled).

const ENTRY = /\/assets\/index-[\w-]+\.js/;
let holds = 0;

/** Keeps the page from reloading for an update until the returned function is called (a call, the pre-join step). */
export function holdUpdates(): () => void {
  holds++;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    holds--;
  };
}

/** The build the page runs: the entry script's hashed file name, or null when it cannot tell (development server). */
export function runningBuild(doc: Pick<Document, 'querySelectorAll'> = document): string | null {
  for (const s of Array.from(doc.querySelectorAll<HTMLScriptElement>('script[type="module"][src]'))) {
    const m = ENTRY.exec(s.getAttribute('src') ?? '');
    if (m) return m[0];
  }
  return null;
}

/** The build the server now serves, read from the app page; null when it cannot be read. */
export async function deployedBuild(fetchFn: typeof fetch = fetch): Promise<string | null> {
  try {
    const r = await fetchFn('/app', { cache: 'no-store', credentials: 'same-origin' });
    if (!r.ok) return null;
    return ENTRY.exec(await r.text())?.[0] ?? null;
  } catch {
    return null;
  }
}

/** A text field the person is typing in: a reload would throw away what they wrote. */
function typing(doc: Pick<Document, 'activeElement'>): boolean {
  const el = doc.activeElement as HTMLElement | null;
  if (!el) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === 'TEXTAREA') return true;
  return el.tagName === 'INPUT' && !['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'color', 'file'].includes((el as HTMLInputElement).type);
}

/** Whether a reload would interrupt something now. */
export function busy(doc: Pick<Document, 'querySelector' | 'activeElement'> = document): boolean {
  return holds > 0 || doc.querySelector('dialog[open]') !== null || typing(doc);
}

export interface UpdateWatchDeps {
  doc?: Document;
  fetchFn?: typeof fetch;
  reload?: () => void;
  now?: () => number;
  /** How long the page must have been hidden before a return checks for a new build. */
  minHiddenMs?: number;
}

const RELOADED = 'davra.chunkReload';

/**
 * A page opened before a deploy asks for a part (a lazy chunk) that no longer exists: it loads the new build at once instead of
 * showing "something broke". Not during a call, and at most once a minute, so a server without the file cannot make a loop.
 */
export function reloadOnMissingChunk(win: Window = window, reload: () => void = () => location.reload(), now: () => number = Date.now): void {
  win.addEventListener('vite:preloadError', () => {
    if (holds > 0) return;
    try {
      if (now() - Number(win.sessionStorage.getItem(RELOADED) ?? 0) < 60_000) return;
      win.sessionStorage.setItem(RELOADED, String(now()));
    } catch {
      return; // without storage a loop could not be stopped
    }
    reload();
  });
}

/** Starts watching; returns a function that stops. Checks when the page becomes visible after being hidden for a while. */
export function watchForUpdates(deps: UpdateWatchDeps = {}): () => void {
  const doc = deps.doc ?? document;
  const now = deps.now ?? Date.now;
  const minHidden = deps.minHiddenMs ?? 60_000;
  const running = runningBuild(doc);
  if (!running) return () => undefined;
  let hiddenAt: number | null = doc.visibilityState === 'hidden' ? now() : null;
  const onChange = () => {
    if (doc.visibilityState === 'hidden') {
      hiddenAt = now();
      return;
    }
    const away = hiddenAt === null ? 0 : now() - hiddenAt;
    hiddenAt = null;
    if (away < minHidden || busy(doc)) return;
    void deployedBuild(deps.fetchFn).then((latest) => {
      if (latest && latest !== running && !busy(doc)) (deps.reload ?? (() => location.reload()))();
    });
  };
  doc.addEventListener('visibilitychange', onChange);
  return () => doc.removeEventListener('visibilitychange', onChange);
}
