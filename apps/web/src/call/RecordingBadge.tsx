import { useEffect, useRef, useState } from 'react';
import { t, type Lang } from '../i18n';
import type { IconProps } from '../ui';
import { fmt } from './announcer';
import './recording.css';

/**
 * The "record" mark: a dot inside a ring, drawn like the other line icons (a lone filled dot read as a bullet or a status
 * light in the control bar). Decorative; the words next to it carry the meaning.
 */
export function IconRecord({ size = 20 }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="8.25" fill="none" stroke="currentColor" strokeWidth="1.75" />
      <circle cx="12" cy="12" r="4.25" fill="currentColor" />
    </svg>
  );
}

/** "Recording: Aziz", "Recording paused: Aziz", or plain "Recording" when nobody in the room is named (an old server recording). */
export function recordingBadgeText(lang: Lang, by: Array<{ name: string; paused: boolean }> | undefined): string {
  if (!by?.length) return t(lang, 'clRecBadge');
  const names = by.map((b) => b.name).join(', ');
  return fmt(t(lang, by.every((b) => b.paused) ? 'lrBadgePaused' : 'lrBadgeBy'), { name: names });
}

/**
 * The consent badge every participant sees while somebody records, with the recorder's name. Colour is never the only cue:
 * it says so in words.
 */
export function RecordingBadge({ lang, on, by }: { lang: Lang; on: boolean; by?: Array<{ name: string; paused: boolean }> }) {
  if (!on) return null;
  const paused = !!by?.length && by.every((b) => b.paused);
  return (
    <span className="dv-pill dv-rec" data-testid="rec-badge" data-paused={paused ? '' : undefined}>
      <span className="dv-rec__dot" aria-hidden="true" />
      <span className="dv-rec__text">{recordingBadgeText(lang, by)}</span>
      <span className="dx-sr-only">: {t(lang, 'clRecBadgeHint')}</span>
    </span>
  );
}

/**
 * Polite live region for the recording state, always mounted so the change is announced. It announces when recording is on at
 * mount (somebody joining late) and when it starts or stops; it stays silent for a meeting that never recorded.
 */
export function RecordingLive({ lang, on }: { lang: Lang; on: boolean }) {
  const [text, setText] = useState('');
  const everOn = useRef(false);
  useEffect(() => {
    if (!on && !everOn.current) return undefined;
    if (on) everOn.current = true;
    // Clear first so the same sentence is read again if recording is started a second time.
    setText('');
    const raf = requestAnimationFrame(() => setText(t(lang, on ? 'clAnnRecOn' : 'clAnnRecOff')));
    return () => cancelAnimationFrame(raf);
  }, [on, lang]);
  return (
    <div className="dx-sr-only" role="status" aria-live="polite" aria-atomic="true" data-testid="rec-live">
      {text}
    </div>
  );
}
