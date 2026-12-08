import { buildShareLink, loadStoredKey } from '../e2ee/keys';
import { joinLink } from './logic';
import { storedPasscode, withPasscode } from './link-passcode';

/**
 * Copies the join link; true on success. `passcode`: the meeting's passcode as the server gave it to the host (put in the
 * link's fragment); left out (undefined), the one this tab remembers (meetings from before the server kept it, a joiner's
 * tab); null: no passcode in the link at all ("Copy link" without the passcode, or "Put the passcode in the link" off).
 */
export async function copyJoinLink(origin: string, code: string, passcode?: string | null): Promise<boolean> {
  // An encrypted meeting's link carries its key after the #, when this tab holds it (the creator's or a joiner's tab).
  const key = loadStoredKey(code);
  return copyText(withPasscode(key ? buildShareLink(origin, code, key) : joinLink(origin, code), passcode === undefined ? storedPasscode(code) : passcode));
}

/**
 * An encrypted meeting whose key this tab does not hold (it was created in another tab or device): a link copied here
 * would open a meeting nobody can decrypt, so the caller says so instead of "Link copied".
 */
export function keyMissing(code: string, e2ee: boolean | undefined): boolean {
  return !!e2ee && !loadStoredKey(code);
}

/** Copies text; true on success. Falls back to a temporary textarea where the async clipboard is unavailable. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}
