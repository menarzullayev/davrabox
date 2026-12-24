import { useLayoutEffect, useRef } from 'react';

/** Today in the attendance zone (UTC+5, no daylight saving), "2026-12-24". */
export const zoneToday = () => new Date(Date.now() + 5 * 3600_000).toISOString().slice(0, 10);

/**
 * A month grid that is wider than its box opens on today, not on the 1st. `key` changes when another month is shown; a month
 * without today (no `data-today` heading) starts from its first day.
 */
export function useShowToday<T extends HTMLElement>(key: string) {
  const box = useRef<T>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const today = el.querySelector<HTMLElement>('thead th[data-today]');
    const names = el.querySelector<HTMLElement>('thead th')?.offsetWidth ?? 0;
    el.scrollLeft = today ? Math.max(0, today.offsetLeft - names - (el.clientWidth - names - today.offsetWidth) / 2) : 0;
  }, [key]);
  return box;
}
