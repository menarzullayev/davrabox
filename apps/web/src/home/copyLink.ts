import { buildShareLink, loadStoredKey } from '../e2ee/keys';
import { joinLink } from './logic';
import { storedPasscode, withPasscode } from './link-passcode';

/**
 * Copies the join link; true on success. `passcode`: the meeting's passcode as the server gave it to the host (put in the
 * link's fragment); without it, the one this tab remembers (meetings from before the server kept it, a joiner's tab).
 */
export async function copyJoinLink(origin: string, code: string, passcode?: string | null): Promise<boolean> {
  // An encrypted meeting's link carries its key after the #, when this tab holds it (the creator's or a joiner's tab).
  const key = loadStoredKey(code);
  return copyText(withPasscode(key ? buildShareLink(origin, code, key) : joinLink(origin, code), passcode || storedPasscode(code)));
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
