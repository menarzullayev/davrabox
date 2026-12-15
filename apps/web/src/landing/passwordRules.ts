// Simple-password check for sign-up. The realm policy only demands 12 characters, which let "aaaaaaaaaaaa" create an org admin
// (device test 2026-12-02). No word list ships here: it refuses what is trivially guessable from the text itself. The same rule
// lives in apps/web/src/landing/passwordRules.ts (shown before submit); keep the two files and their test vectors identical.

const KEYBOARD = ['qwertyuiopasdfghjklzxcvbnm', 'qazwsxedcrfvtgbyhnujmikolp'];
// Whole-password bases that are never a password on their own. Matched after dropping digits and symbols.
const WORDS = ['password', 'passwd', 'passw', 'parol', 'qwerty', 'admin', 'welcome', 'letmein', 'davrabox', 'sammeet', 'iloveyou', 'monkey', 'dragon', 'master', 'login', 'secret', 'test', 'user', 'abc', 'samarqand', 'toshkent', 'uzbekistan', 'pass', 'root', 'guest', 'demo', 'temp', 'change', 'changeme', 'default'];

/** Longest password the forms and the API accept; longer input is cut here, never iterated over.
 */
const MAX_LEN = 128;

export type WeakReason = 'few_distinct' | 'sequence' | 'keyboard' | 'common_word';

function coveredByWords(base: string): boolean {
  const ok = new Array<boolean>(base.length + 1).fill(false);
  ok[0] = true;
  for (let i = 1; i <= base.length; i++) for (const w of WORDS) if (i >= w.length && ok[i - w.length] && base.endsWith(w, i)) ok[i] = true;
  return base.length > 0 && ok[base.length]!;
}

/** null = acceptable; otherwise why it is too simple. Pure; linear in the length (callers cap it at 128). */
export function weakPassword(pw: string): WeakReason | null {
  // An explicit guard before any loop: nothing longer than the limit is ever iterated over (callers refuse it earlier; if one did not, it counts as too simple).
  if (pw.length > MAX_LEN) return 'few_distinct';
  const p = pw.toLowerCase();
  if (new Set(p).size < 6) return 'few_distinct';
  let steps = 0;
  for (let i = 1; i < p.length; i++) if (Math.abs(p.charCodeAt(i) - p.charCodeAt(i - 1)) === 1) steps++;
  if (steps >= (p.length - 1) * 0.8) return 'sequence';
  const letters = p.replace(/[^a-z]/g, '');
  if (letters.length >= 6 && KEYBOARD.some((r) => r.includes(letters) || [...r].reverse().join('').includes(letters))) return 'keyboard';
  if (coveredByWords(letters)) return 'common_word';
  return null;
}
