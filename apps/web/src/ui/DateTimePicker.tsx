import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { t, type Lang } from '../i18n';
import { Button, IconButton } from './Button';
import { IconCalendar, IconChevronLeft, IconChevronRight, IconClock, IconError } from './icons';
import { useBackLayer } from '../platform/back';
import { Popover, useEscapeLayer } from './Popover';
import { dateText, monthYearText, weekdayShort } from './dates';

/** Calendar fields of a chosen value; the time fields are 0 in date and month modes. */
export interface DateTimeParts {
  y: number;
  m: number; // 1-12
  d: number;
  h: number;
  min: number;
}
/**
 * What the chooser picks: `datetime` = `YYYY-MM-DDTHH:mm` (datetime-local), `date` = `YYYY-MM-DD`, `time` = `HH:mm`,
 * `month` = `YYYY-MM`. The values are the same text the native inputs used, so the API formats do not change.
 */
export type PickerMode = 'datetime' | 'date' | 'time' | 'month';
const pad = (n: number) => String(n).padStart(2, '0');

export function parseDateTime(v: string): DateTimeParts | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v);
  if (!m) return null;
  const p = { y: +m[1]!, m: +m[2]!, d: +m[3]!, h: +m[4]!, min: +m[5]! };
  const dt = new Date(p.y, p.m - 1, p.d, p.h, p.min);
  return dt.getFullYear() === p.y && dt.getMonth() === p.m - 1 && dt.getDate() === p.d && p.h < 24 && p.min < 60 ? p : null;
}
/** A moment as the picker's `YYYY-MM-DDTHH:mm` text on this device's clock (the clock the chosen value is read in). */
export function toLocalValue(at: Date): string {
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/** Comparable number of a value's calendar fields (minutes since year 0, ignoring time zone and DST: both sides are wall time). */
const ordinal = (p: { y: number; m: number; d: number; h?: number; min?: number }) => (((p.y * 12 + p.m) * 31 + p.d) * 24 + (p.h ?? 0)) * 60 + (p.min ?? 0);
const dayOrdinal = (p: { y: number; m: number; d: number }) => ordinal({ y: p.y, m: p.m, d: p.d });

/** `p`, or `min` when `p` is earlier (no minimum: `p`). */
export function clampToMin(p: DateTimeParts, min: DateTimeParts | null): DateTimeParts {
  return min && ordinal(p) < ordinal(min) ? { ...min } : p;
}

export const formatDateTime = (p: DateTimeParts): string => `${p.y}-${pad(p.m)}-${pad(p.d)}T${pad(p.h)}:${pad(p.min)}`;

/** Reads the text of a value in the given mode; null when it is empty or not a valid value of that mode. */
export function parseValue(mode: PickerMode, v: string): DateTimeParts | null {
  if (mode === 'datetime') return parseDateTime(v);
  if (mode === 'date') {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    if (!m) return null;
    const p = { y: +m[1]!, m: +m[2]!, d: +m[3]!, h: 0, min: 0 };
    const dt = new Date(p.y, p.m - 1, p.d);
    return dt.getFullYear() === p.y && dt.getMonth() === p.m - 1 && dt.getDate() === p.d ? p : null;
  }
  if (mode === 'month') {
    const m = /^(\d{4})-(\d{2})$/.exec(v);
    return m && +m[2]! >= 1 && +m[2]! <= 12 ? { y: +m[1]!, m: +m[2]!, d: 1, h: 0, min: 0 } : null;
  }
  const m = /^(\d{2}):(\d{2})$/.exec(v);
  return m && +m[1]! < 24 && +m[2]! < 60 ? { y: 2000, m: 1, d: 1, h: +m[1]!, min: +m[2]! } : null;
}
export function formatValue(mode: PickerMode, p: DateTimeParts): string {
  if (mode === 'datetime') return formatDateTime(p);
  if (mode === 'date') return `${p.y}-${pad(p.m)}-${pad(p.d)}`;
  if (mode === 'month') return `${p.y}-${pad(p.m)}`;
  return `${pad(p.h)}:${pad(p.min)}`;
}

/** The 6x7 grid of a month, Monday first; days outside the month are null. */
export function monthGrid(y: number, m: number): Array<number | null> {
  const first = (new Date(y, m - 1, 1).getDay() + 6) % 7; // Monday = 0
  const days = new Date(y, m, 0).getDate();
  const cells: Array<number | null> = [];
  for (let i = 0; i < first; i++) cells.push(null);
  for (let d = 1; d <= days; d++) cells.push(d);
  while (cells.length % 7) cells.push(null);
  return cells;
}

/** Moves a (year, month, day) by whole days or months, staying a valid date. */
export function shiftDay(p: { y: number; m: number; d: number }, days: number): { y: number; m: number; d: number } {
  const dt = new Date(p.y, p.m - 1, p.d + days);
  return { y: dt.getFullYear(), m: dt.getMonth() + 1, d: dt.getDate() };
}
export function shiftMonth(p: { y: number; m: number; d: number }, months: number): { y: number; m: number; d: number } {
  const target = new Date(p.y, p.m - 1 + months, 1);
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  return { y: target.getFullYear(), m: target.getMonth() + 1, d: Math.min(p.d, last) };
}

const NARROW = '(max-width: 640px)';
const useNarrow = (): boolean => {
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(NARROW).matches);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(NARROW);
    const on = () => setNarrow(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return narrow;
};

export interface DateTimePickerProps {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  required?: boolean;
  value: string;
  onChange: (e: { target: { value: string } }) => void;
  lang: Lang;
  /** What is chosen: a date and time (default), a date, a time or a month. */
  mode?: PickerMode;
  /**
   * Earliest value that can be chosen, in the same text as `value` (date and datetime modes): earlier days, hours and minutes
   * are disabled, and a pick that would land earlier moves to it. For a new meeting pass `toLocalValue(new Date())`.
   */
  min?: string;
  id?: string;
  disabled?: boolean;
  'data-testid'?: string;
}

const DEFAULT_TIME = { h: 9, min: 0 };

/**
 * Date, time, month or date-and-time chooser (replaces the native `datetime-local`, `date`, `time` and `month` inputs, which
 * show the browser's own language and clock). A month grid and/or time columns in a popover or, on a narrow screen, a bottom sheet.
 * Arrow keys move the day, PageUp/PageDown the month. Dates and times are shown in the interface language, 24-hour clock.
 */
export function DateTimePicker({ label, hint, error, required, value, onChange, lang, mode = 'datetime', id, disabled, min, 'data-testid': testId }: DateTimePickerProps) {
  const auto = useId();
  const fid = id ?? auto;
  const labelId = `${fid}-label`;
  const hintId = `${fid}-hint`;
  const errId = `${fid}-err`;
  const parsed = parseValue(mode, value);
  const minP = min && (mode === 'datetime' || mode === 'date') ? parseValue(mode, min) : null;
  const dayBeforeMin = (y: number, m: number, d: number) => minP !== null && dayOrdinal({ y, m, d }) < dayOrdinal(minP);
  const onMinDay = (p: { y: number; m: number; d: number } | null) => minP !== null && p !== null && dayOrdinal(p) === dayOrdinal(minP);
  const hasDate = mode !== 'time';
  const hasTime = mode === 'datetime' || mode === 'time';
  const today = new Date();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState({ y: today.getFullYear(), m: today.getMonth() + 1 });
  const [focusDay, setFocusDay] = useState(1);
  const narrow = useNarrow();
  const trigger = useRef<HTMLButtonElement | null>(null);
  const grid = useRef<HTMLDivElement | null>(null);
  const isTop = useEscapeLayer(open && narrow);
  useBackLayer(open && narrow, () => close());

  const monthName = useMemo(() => (mode === 'month' ? String(view.y) : monthYearText(lang, new Date(view.y, view.m - 1, 1))), [lang, view, mode]);
  const weekdays = useMemo(() => {
    return Array.from({ length: 7 }, (_, i) => weekdayShort(lang, new Date(2024, 0, 1 + i))); // 2024-01-01 is a Monday
  }, [lang]);
  const shown = useMemo(() => {
    if (!parsed) return t(lang, 'dtEmpty');
    if (mode === 'time') return `${pad(parsed.h)}:${pad(parsed.min)}`;
    if (mode === 'month') return monthYearText(lang, new Date(parsed.y, parsed.m - 1, 1));
    return dateText(lang, new Date(parsed.y, parsed.m - 1, parsed.d, parsed.h, parsed.min), { time: mode === 'datetime' });
  }, [parsed, lang, mode]);

  const commit = (p: DateTimeParts) => onChange({ target: { value: formatValue(mode, mode === 'datetime' || mode === 'date' ? clampToMin(p, minP) : p) } });
  const openPanel = () => {
    if (disabled) return;
    const base = parsed ?? (minP && dayOrdinal(minP) > dayOrdinal({ y: today.getFullYear(), m: today.getMonth() + 1, d: today.getDate() }) ? minP : { y: today.getFullYear(), m: today.getMonth() + 1, d: today.getDate() });
    setView({ y: base.y, m: base.m });
    setFocusDay(base.d);
    setOpen(true);
  };
  const close = useCallback((refocus = true) => {
    setOpen(false);
    if (refocus) trigger.current?.focus();
  }, []);

  const panelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    // Bring the chosen hour and minute into view in their scrolling rows when the panel opens.
    if (!open) return;
    panelRef.current?.querySelectorAll<HTMLElement>('.dx-dtp__col [aria-pressed="true"]').forEach((el) => el.scrollIntoView?.({ inline: 'center', block: 'nearest' }));
  }, [open]);
  useEffect(() => {
    if (!open) return undefined;
    const go = () => {
      const p = panelRef.current;
      if (!p) return;
      const at =
        mode === 'date' || mode === 'datetime'
          ? p.querySelector<HTMLElement>(`[data-day="${focusDay}"]:not(:disabled)`)
          : p.querySelector<HTMLElement>('.dx-dtp__body [aria-pressed="true"]');
      (at ?? p.querySelector<HTMLElement>('.dx-dtp__body button:not(:disabled)'))?.focus({ preventScroll: true });
    };
    go();
    // A floating panel is hidden until it is placed, and nothing hidden takes the focus: once more when it is shown.
    if (panelRef.current?.contains(document.activeElement)) return undefined;
    const id = requestAnimationFrame(go);
    return () => cancelAnimationFrame(id);
    // Only when the panel opens or the focused day / month changes by keyboard.
  }, [open, focusDay, view.y, view.m]);

  // The phone's sheet: Escape closes it wherever the focus is (the floating panel does this itself).
  useEffect(() => {
    if (!open || !narrow) return undefined;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || !isTop()) return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [open, narrow, isTop, close]);

  const pickDay = (d: number) => {
    const time = parsed ?? DEFAULT_TIME;
    commit({ y: view.y, m: view.m, d, h: time.h, min: time.min });
    setFocusDay(d);
    if (mode === 'date') close();
  };
  const pickTime = (h: number, min: number) => {
    const day = parsed ?? { y: view.y, m: view.m, d: Math.min(focusDay, new Date(view.y, view.m, 0).getDate()) };
    commit({ y: day.y, m: day.m, d: day.d, h, min });
  };
  const pickMonth = (m: number) => {
    commit({ y: view.y, m, d: 1, h: 0, min: 0 });
    close();
  };
  const stepView = (dir: -1 | 1) => {
    if (mode === 'month') return setView((v) => ({ y: v.y + dir, m: v.m }));
    setView((v) => {
      const k = v.y * 12 + (v.m - 1) + dir;
      return { y: Math.floor(k / 12), m: (k % 12) + 1 };
    });
  };

  const onGridKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const delta: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    let next: { y: number; m: number; d: number } | null = null;
    const cur = { y: view.y, m: view.m, d: focusDay };
    if (e.key in delta) next = shiftDay(cur, delta[e.key]!);
    else if (e.key === 'PageUp') next = shiftMonth(cur, -1);
    else if (e.key === 'PageDown') next = shiftMonth(cur, 1);
    else if (e.key === 'Home') next = { ...cur, d: 1 };
    else if (e.key === 'End') next = { ...cur, d: new Date(cur.y, cur.m, 0).getDate() };
    if (!next) return;
    e.preventDefault();
    if (minP && dayBeforeMin(next.y, next.m, next.d)) next = { y: minP.y, m: minP.m, d: minP.d };
    setView({ y: next.y, m: next.m });
    setFocusDay(next.d);
  };
  const onPanelKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };

  const minutes = useMemo(() => {
    const base = Array.from({ length: 12 }, (_, i) => i * 5);
    if (parsed && hasTime && !base.includes(parsed.min)) base.push(parsed.min);
    return base.sort((a, b) => a - b);
  }, [parsed, hasTime]);

  const calendar = (
    <div className="dx-dtp__cal" ref={grid} role="grid" aria-label={monthName} onKeyDown={onGridKey}>
      <div className="dx-dtp__row" role="row">
        {weekdays.map((w) => (
          <span key={w} className="dx-dtp__wd" role="columnheader">
            {w}
          </span>
        ))}
      </div>
      {Array.from({ length: Math.ceil(monthGrid(view.y, view.m).length / 7) }, (_, r) => (
        <div className="dx-dtp__row" role="row" key={r}>
          {monthGrid(view.y, view.m)
            .slice(r * 7, r * 7 + 7)
            .map((d, c) =>
              d === null ? (
                <span key={c} className="dx-dtp__blank" role="gridcell" />
              ) : (
                <span key={c} role="gridcell" aria-selected={parsed?.y === view.y && parsed.m === view.m && parsed.d === d}>
                  <button
                    type="button"
                    className="dx-dtp__day"
                    data-day={d}
                    tabIndex={d === focusDay ? 0 : -1}
                    aria-pressed={parsed?.y === view.y && parsed.m === view.m && parsed.d === d}
                    aria-current={today.getFullYear() === view.y && today.getMonth() + 1 === view.m && today.getDate() === d ? 'date' : undefined}
                    aria-label={dateText(lang, new Date(view.y, view.m - 1, d), { weekday: true })}
                    disabled={dayBeforeMin(view.y, view.m, d) || undefined}
                    onClick={() => pickDay(d)}
                  >
                    {d}
                  </button>
                </span>
              ),
            )}
        </div>
      ))}
    </div>
  );

  const months = (
    <div className="dx-dtp__months" role="group" aria-label={monthName}>
      {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
        <button
          type="button"
          key={m}
          className="dx-dtp__cell"
          data-month={m}
          aria-pressed={parsed?.y === view.y && parsed.m === m}
          onClick={() => pickMonth(m)}
        >
          {monthYearText(lang, new Date(view.y, m - 1, 1)).split(' ')[0]}
        </button>
      ))}
    </div>
  );

  const timeColumns = (
    <div className="dx-dtp__time">
      <div className="dx-dtp__col" role="group" aria-label={t(lang, 'dtHour')}>
        {Array.from({ length: 24 }, (_, h) => (
          <button type="button" key={h} className="dx-dtp__cell" data-hour={h} aria-pressed={parsed?.h === h} disabled={(onMinDay(parsed) && h < minP!.h) || undefined} onClick={() => pickTime(h, parsed?.min ?? DEFAULT_TIME.min)}>
            {pad(h)}
          </button>
        ))}
      </div>
      <div className="dx-dtp__col" role="group" aria-label={t(lang, 'dtMinute')}>
        {minutes.map((mm) => (
          <button type="button" key={mm} className="dx-dtp__cell" data-minute={mm} aria-pressed={parsed?.min === mm} disabled={(onMinDay(parsed) && (parsed!.h < minP!.h || (parsed!.h === minP!.h && mm < minP!.min))) || undefined} onClick={() => pickTime(parsed?.h ?? DEFAULT_TIME.h, mm)}>
            {pad(mm)}
          </button>
        ))}
      </div>
    </div>
  );

  const panel = (
    <div className="dx-dtp" ref={panelRef} role="dialog" aria-label={typeof label === 'string' ? label : undefined} onKeyDown={onPanelKey}>
      {hasDate ? (
        <div className="dx-dtp__head">
          <IconButton variant="ghost" size="sm" tooltip={false} icon={<IconChevronLeft size={18} />} label={t(lang, mode === 'month' ? 'dtPrevYear' : 'dtPrev')} data-testid="dt-prev" disabled={(minP !== null && mode !== 'month' && view.y * 12 + view.m <= minP.y * 12 + minP.m) || undefined} onClick={() => stepView(-1)} />
          <div className="dx-dtp__month" aria-live="polite" data-ym={`${view.y}-${pad(view.m)}`}>
            {monthName}
          </div>
          <IconButton variant="ghost" size="sm" tooltip={false} icon={<IconChevronRight size={18} />} label={t(lang, mode === 'month' ? 'dtNextYear' : 'dtNext')} data-testid="dt-next" onClick={() => stepView(1)} />
        </div>
      ) : null}
      <div className="dx-dtp__body">
        {mode === 'month' ? months : null}
        {mode === 'datetime' || mode === 'date' ? calendar : null}
        {hasTime ? timeColumns : null}
      </div>
      <div className="dx-dtp__foot">
        {!required && parsed ? (
          <Button variant="ghost" size="sm" data-testid="dt-clear" onClick={() => { onChange({ target: { value: '' } }); close(); }}>
            {t(lang, 'dtClear')}
          </Button>
        ) : (
          <span />
        )}
        <Button variant="primary" size="sm" data-testid="dt-done" onClick={() => close()}>
          {t(lang, 'dtDone')}
        </Button>
      </div>
    </div>
  );

  const host = typeof document === 'undefined' ? null : (trigger.current?.closest('dialog[open]') ?? document.body);
  return (
    <div className="dx-field">
      <label className="dx-field__label" id={labelId} htmlFor={fid}>
        {label}
      </label>
      <span className="dx-select">
        <button
          ref={trigger}
          id={fid}
          type="button"
          disabled={disabled}
          className="dx-select__control"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-labelledby={`${labelId} ${fid}-value`}
          aria-required={required || undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={[hint ? hintId : '', error ? errId : ''].filter(Boolean).join(' ') || undefined}
          data-testid={testId}
          data-value={value}
          data-mode={mode}
          onClick={() => (open ? close() : openPanel())}
        >
          <span className="dx-select__value" id={`${fid}-value`}>
            {shown}
          </span>
        </button>
        <span className="dx-select__chevron">
          {mode === 'time' ? <IconClock size={18} /> : <IconCalendar size={18} />}
        </span>
      </span>
      {open && !narrow ? (
        <Popover open anchorRef={trigger} onClose={() => close(false)} align="start" role="presentation">
          {panel}
        </Popover>
      ) : null}
      {open && narrow && host
        ? createPortal(
            <div className="dx-sheet-root">
              <div className="dx-sheet__backdrop" data-testid="select-backdrop" onClick={() => close()} />
              <div className="dx-sheet" role="presentation">
                <div className="dx-sheet__grab" aria-hidden="true" />
                {panel}
              </div>
            </div>,
            host,
          )
        : null}
      {hint ? (
        <div className="dx-field__hint" id={hintId}>
          {hint}
        </div>
      ) : null}
      {error ? (
        <div className="dx-field__error" id={errId}>
          <IconError size={14} />
          <span>{error}</span>
        </div>
      ) : null}
    </div>
  );
}
