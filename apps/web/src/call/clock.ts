/** "7:05" or "1:02:03" for a number of milliseconds (never negative). */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

export type LimitState = 'ok' | 'warn' | 'urgent' | 'over';

/** How close a trial meeting is to its time limit: 5 minutes = warning, 1 minute = urgent, 0 = over. */
export function limitState(remainingMs: number): LimitState {
  if (remainingMs <= 0) return 'over';
  if (remainingMs <= 60_000) return 'urgent';
  if (remainingMs <= 5 * 60_000) return 'warn';
  return 'ok';
}
