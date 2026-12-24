/**
 * An invitation ("/join-org#<token>") kept in this tab while the person signs in: the identity provider always comes back to
 * the app's entry, which then opens the invitation again. `switchTo` = they leave another account first and go on with this email.
 */
const KEY = 'pendingInvite';
export interface PendingInvite {
  token: string;
  switchTo?: string;
}

export function keepInvite(i: PendingInvite, store: Storage = sessionStorage): void {
  try {
    store.setItem(KEY, JSON.stringify(i));
  } catch {
    /* the link is simply opened again */
  }
}

/** The kept invitation, once. */
export function takeInvite(store: Storage = sessionStorage): PendingInvite | null {
  try {
    const raw = store.getItem(KEY);
    store.removeItem(KEY);
    const i = JSON.parse(raw ?? 'null') as Partial<PendingInvite> | null;
    if (!i || typeof i.token !== 'string' || !/^[\w.~-]{8,512}$/.test(i.token)) return null;
    return { token: i.token, ...(typeof i.switchTo === 'string' ? { switchTo: i.switchTo } : {}) };
  } catch {
    return null;
  }
}
