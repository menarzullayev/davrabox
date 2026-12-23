import { useEffect, useState } from 'react';
import { t, type Lang } from '../i18n';
import { IconClock } from '../ui';
import { fmt } from './announcer';
import { formatClock, limitState } from './clock';

export interface MeetingClockProps {
  lang: Lang;
  /** When the room opened (ISO); without it the clock counts from when this screen opened. */
  startedAt?: string;
  /** Trial meetings: when the room is closed (ISO). */
  endsAt?: string;
}

const LIMIT_KEY = { ok: '', warn: 'clTimeWarn', urgent: 'clTimeUrgent', over: 'clTimeOver' } as const;

/** The meeting timer; for a trial organization also the time left, which turns amber at 5 minutes and red at 1 (decision 56). */
/** The server closes a limited meeting within half a minute of its end. */
const LIFTED_MS = 90_000;

export function MeetingClock({ lang, startedAt, endsAt }: MeetingClockProps) {
  const [now, setNow] = useState(() => Date.now());
  const [opened] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const start = startedAt ? Date.parse(startedAt) : opened;
  const end = endsAt ? Date.parse(endsAt) : NaN;
  // Still in the meeting well past its limit: the limit was lifted meanwhile (the "max" plan), so it is no longer shown.
  const left = Number.isFinite(end) && now - end < LIFTED_MS ? end - now : null;
  const state = left === null ? 'ok' : limitState(left);
  return (
    <>
      {/* One pill: the time so far, and for a trial the time left beside it (owner request 2026-12-09: fewer things on top). */}
      <span className="dv-pill dv-clock" data-state={state}>
        <IconClock size={16} />
        <span className="dx-tabular" data-testid="clock" role="timer" aria-label={`${t(lang, 'clElapsed')}: ${formatClock(now - start)}`}>{formatClock(now - start)}</span>
        {left !== null ? (
          <span className="dv-limit" data-testid="time-left" data-state={state}>
            <span className="dx-tabular">{state === 'over' ? t(lang, 'clTimeOver') : fmt(t(lang, 'clTimeLeft'), { time: formatClock(left) })}</span>
          </span>
        ) : null}
      </span>
      {/* Only the two warnings are announced, once each; the ticking numbers are not. */}
      <span className="dx-sr-only" role="status" aria-live="polite" data-testid="time-announce">
        {state === 'ok' ? '' : t(lang, LIMIT_KEY[state])}
      </span>
    </>
  );
}
