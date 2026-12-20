import { t, type Lang } from '../i18n';
import { useRef, useState } from 'react';
import { Button, IconLock, IconShieldCheck, IconUnlock, IconUsers, LogoMark, Popover } from '../ui';
import { MeetingClock } from './MeetingClock';
import { RecordingBadge } from './RecordingBadge';
import '../e2ee/e2ee.css';
import type { Quality, Role } from './types';

const QUALITY_KEY = { excellent: 'clQExcellent', good: 'clQGood', poor: 'clQPoor', lost: 'clQLost', unknown: 'clQUnknown' } as const;
const BARS: Record<Quality, number> = { excellent: 3, good: 2, poor: 1, lost: 0, unknown: 0 };

/** Three signal bars; the level is also written in words (never colour alone). */
export function QualityMeter({ lang, quality, compactText }: { lang: Lang; quality: Quality; compactText?: boolean }) {
  const n = BARS[quality];
  const label = t(lang, QUALITY_KEY[quality]);
  return (
    <span className="dv-pill dv-quality" data-q={quality} data-testid="quality">
      <svg width="18" height="16" viewBox="0 0 18 16" aria-hidden="true" focusable="false">
        {[0, 1, 2].map((i) => (
          <rect key={i} x={i * 6 + 0.5} y={15 - (4 + i * 4.5)} width="4.5" height={4 + i * 4.5} rx="1.2" className={i < n ? 'on' : 'off'} />
        ))}
      </svg>
      <span className={compactText ? 'dv-pill__text' : 'dx-sr-only'} aria-hidden="true">{label}</span>
      <span className="dx-sr-only">{`${t(lang, 'clQuality')}: ${label}`}</span>
    </span>
  );
}

export interface TopBarProps {
  lang: Lang;
  title: string;
  count: number;
  role: Role;
  /** Managers can lock the meeting; members get no lock control. */
  locked: boolean;
  onLock?: () => void;
  quality: Quality;
  /** A recording is running: everyone sees the consent badge. */
  recording?: boolean;
  /** Who records, named on the badge. */
  recordingBy?: Array<{ name: string; paused: boolean }>;
  /**
   * End-to-end encrypted meeting: persistent badge plus a polite live announcement when the encryption becomes active;
   * `mismatch` when the server calls it plain but this tab holds the key. `{ off: true }`: plainly marked as not encrypted.
   */
  e2ee?: E2eeState;
  /** The meeting timer and, for a trial, the time left (from the join answer). */
  clock?: { startedAt?: string; endsAt?: string };
}

export type E2eeState = { on: boolean; mismatch?: boolean; code?: string | null } | { off: true };

/** The E2EE badge; pressing it shows the security code everyone in the call compares (stage 2). */
function E2eeBadge({ lang, e2ee }: { lang: Lang; e2ee: { on: boolean; mismatch?: boolean; code?: string | null } }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const hint = t(lang, e2ee.mismatch ? 'e2eeMismatchHint' : e2ee.on ? 'e2eeBadgeHint' : 'e2eeBadgePending');
  return (
    <>
      <Button ref={ref} variant="ghost" size="sm" className="dv-pill dv-e2ee" icon={<IconLock size={16} />} data-testid="e2ee-badge" data-state={e2ee.mismatch ? 'mismatch' : e2ee.on ? 'on' : 'pending'} title={hint} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((o) => !o)}>
        <span className="dv-pill__text">{t(lang, 'e2eeBadge')}{e2ee.mismatch ? ' !' : ''}</span>
        <span className="dx-sr-only">: {hint}</span>
      </Button>
      <span className="dx-sr-only" role="status" aria-live="polite" data-testid="e2ee-status">{e2ee.on ? t(lang, 'e2eeAnnOn') : ''}</span>
      <Popover open={open} anchorRef={ref} onClose={() => setOpen(false)} align="end" role="dialog" aria-label={t(lang, 'e2eeCodeTitle')} sheet={{ title: t(lang, 'e2eeCodeTitle'), closeLabel: t(lang, 'uiClose') }}>
        <div className="dv-pop e2ee-code">
          <p className="e2ee-code__title">{t(lang, 'e2eeCodeTitle')}</p>
          <p className="e2ee-code__value" data-testid="e2ee-code" data-ready={e2ee.code ? 'true' : 'false'}>{e2ee.code ?? t(lang, 'e2eeCodeWait')}</p>
          <p className="dv-pop__note">{t(lang, 'e2eeCodeHint')}</p>
        </div>
      </Popover>
    </>
  );
}

export function TopBar({ lang, title, count, role, locked, onLock, quality, recording, recordingBy, e2ee, clock }: TopBarProps) {
  const manages = role !== 'member';
  return (
    <header className="callbar dv-topbar">
      <span className="dv-mark">
        <LogoMark size={26} />
      </span>
      <h1 className="dv-title" title={title}>{title}</h1>
      <div className="dv-top-right">
        {clock ? <MeetingClock lang={lang} startedAt={clock.startedAt} endsAt={clock.endsAt} /> : null}
        <RecordingBadge lang={lang} on={!!recording} by={recordingBy} />
        {e2ee && 'off' in e2ee ? (
          <span className="dv-pill dv-e2ee" data-testid="e2ee-plain" data-state="off" title={t(lang, 'e2eePlainHint')}>
            <IconUnlock size={16} />
            <span className="dv-pill__text">{t(lang, 'e2eePlain')}</span>
            <span className="dx-sr-only">: {t(lang, 'e2eePlainHint')}</span>
          </span>
        ) : e2ee ? (
          <E2eeBadge lang={lang} e2ee={e2ee} />
        ) : null}
        {/* No role badge (owner request 2026-12-09): the host tools themselves show who manages the meeting. */}
        {manages && onLock ? (
          <Button
            className="dv-lock dv-lock--icon"
            size="sm"
            variant={locked ? 'highlight' : 'secondary'}
            icon={locked ? <IconLock size={16} /> : <IconUnlock size={16} />}
            aria-pressed={locked}
            title={t(lang, 'lockMeeting')}
            data-testid="lock"
            onClick={onLock}
          >
            <span className="dx-sr-only">{t(lang, 'lockMeeting')}</span>
          </Button>
        ) : null}
        <span className="dv-pill dv-secure" title={t(lang, 'clSecureHint')}>
          <IconShieldCheck size={16} />
          <span className="dx-sr-only">{t(lang, 'clSecure')}: {t(lang, 'clSecureHint')}</span>
        </span>
        <QualityMeter lang={lang} quality={quality} />
        <span className="dv-pill dv-count" role="group" aria-label={`${t(lang, 'clParticipants')}: ${count}`}>
          <IconUsers size={16} />
          <span className="count dx-tabular" data-testid="count" aria-hidden="true">{count}</span>
        </span>
      </div>
    </header>
  );
}
