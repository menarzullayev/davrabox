import { buildShareLink, loadStoredKey } from '../e2ee/keys';
import { joinLink } from './logic';
import { storedPasscode, withPasscode } from './link-passcode';

/** Copies the join link; true on success. Falls back to a temporary textarea where the async clipboard is unavailable. */
export async function copyJoinLink(origin: string, code: string): Promise<boolean> {
  // An encrypted meeting's link carries its key after the #, when this tab holds it (the creator's or a joiner's tab).
  const key = loadStoredKey(code);
  const link = withPasscode(key ? buildShareLink(origin, code, key) : joinLink(origin, code), storedPasscode(code));
  try {
    await navigator.clipboard.writeText(link);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = link;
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
