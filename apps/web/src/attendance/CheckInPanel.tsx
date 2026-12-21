import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../http';
import { t, type Key, type Lang } from '../i18n';
import { mediaErrorText } from '../platform/capacitor';
import { ActionBar, Alert, Button } from '../ui';
import { timeText } from '../ui/dates';
import type { CheckKind, CheckinClient, CheckinMe, CheckinResult } from './api';
import { openCamera, type CameraSession } from './camera';
import { captureSequence, CaptureError } from './capture';
import type { FrameIssue } from './face-guide';
import { getFix, LocationError, type Fix } from './location';


/** Today's state for the panel; `reload` after a check-in. */
export function useCheckinMe(client: CheckinClient) {
  const [me, setMe] = useState<CheckinMe | null>(null);
  const [error, setError] = useState(false);
  const reload = useCallback(async () => {
    try {
      setMe(await client.me());
      setError(false);
    } catch {
      setError(true);
    }
  }, [client]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { me, error, reload };
}

/** What the panel needs from the device; replaced in tests. */
export interface CheckinDeps {
  locate(): Promise<Fix>;
  openCamera(video: HTMLVideoElement): Promise<CameraSession>;
  sleep(ms: number): Promise<void>;
}
const realDeps: CheckinDeps = { locate: () => getFix(), openCamera, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) };

const PROMPT: Record<string, Key> = { front: 'chkPromptFront', left: 'chkPromptLeft', right: 'chkPromptRight', up: 'chkPromptUp' };
const HINT: Record<FrameIssue, Key> = { no_face: 'chkHintNoFace', many_faces: 'chkHintMany', too_small: 'chkHintSmall', too_dark: 'chkHintDark', too_bright: 'chkHintBright' };
const LOC_ERR: Record<LocationError['code'], Key> = { permission_denied: 'chkLocDenied', unavailable: 'chkLocUnavailable', timeout: 'chkLocTimeout', unsupported: 'chkLocUnsupported' };
const API_ERR: Record<string, Key> = {
  mock_location: 'chkErrMock',
  low_accuracy: 'chkErrAccuracy',
  outside_zone: 'chkErrOutside',
  computer_not_allowed: 'chkErrComputer',
  ip_not_allowed: 'chkErrNetwork',
  challenge_invalid: 'chkErrChallenge',
  challenge_expired: 'chkErrChallenge',
  challenge_used: 'chkErrChallenge',
  face_mismatch: 'chkErrMismatch',
  liveness_failed: 'chkErrLiveness',
  face_quality: 'chkErrQuality',
  face_unavailable: 'chkErrFaceDown',
  no_reference_photo: 'chkErrNoRef',
  not_an_employee: 'chkErrNotEmployee',
  rate_limited: 'chkErrRate',
  storage_unavailable: 'chkErrStorage',
  key_unavailable: 'chkErrStorage',
  bad_frame: 'chkErrFrames',
  frame_count: 'chkErrFrames',
};
const STATUS: Record<string, Key> = { on_time: 'chkOnTime', late: 'chkLate', early: 'chkEarly', overtime: 'chkOvertime', unscheduled: 'chkUnscheduled' };

// The attendance time zone of the server (schedule.ts): times are shown as the office clock shows them, whatever the device's zone.
export const ATTENDANCE_TZ = 'Asia/Tashkent';
/** "08:30" in the attendance zone. */
export const attendanceTime = (iso: string | number | Date, lang: Lang) => timeText(lang, new Date(iso), { timeZone: ATTENDANCE_TZ });

/** "Check-in is open from 07:30 to 18:30": the shift with the minutes allowed before its start and after its end (inCheckinWindow). */
function windowText(lang: Lang, extra: Record<string, unknown> | undefined): string {
  const start = Date.parse(String(extra?.['start'] ?? ''));
  const end = Date.parse(String(extra?.['end'] ?? ''));
  if (Number.isNaN(start) || Number.isNaN(end)) return t(lang, 'chkErrWindowNoTime');
  const before = typeof extra?.['beforeMin'] === 'number' ? (extra['beforeMin'] as number) : 0;
  const after = typeof extra?.['afterMin'] === 'number' ? (extra['afterMin'] as number) : 0;
  return t(lang, 'chkErrWindow')
    .replace('{start}', attendanceTime(start - before * 60_000, lang))
    .replace('{end}', attendanceTime(end + after * 60_000, lang));
}

/** The sentence that tells the person what went wrong and what to do. */
export function refusalText(lang: Lang, e: unknown): string {
  if (e instanceof ApiError) {
    const code = e.code ?? (typeof e.extra?.['code'] === 'string' ? (e.extra['code'] as string) : '');
    if (code === 'outside_checkin_window') return windowText(lang, e.extra);
    if (code === 'outside_zone') {
      const d = e.extra?.['distanceM'];
      return typeof d === 'number' ? t(lang, 'chkErrOutside').replace('{m}', String(d)) : t(lang, 'chkErrOutsideNoZone');
    }
    return t(lang, API_ERR[code] ?? (e.status === 429 ? 'chkErrRate' : 'chkErrGeneric'));
  }
  if (e instanceof LocationError) return t(lang, LOC_ERR[e.code]);
  if (e instanceof CaptureError) return e.issue === 'aborted' ? '' : t(lang, HINT[e.issue]);
  if (e instanceof DOMException || (typeof e === 'object' && e !== null && 'name' in e && /NotAllowed|NotFound|NotReadable|Overconstrained|Abort|Security/.test(String((e as { name: unknown }).name)))) return mediaErrorText(lang, undefined, e);
  return t(lang, 'chkErrGeneric');
}

type Phase = 'idle' | 'locating' | 'challenge' | 'camera' | 'capturing' | 'sending';
const PHASE_TEXT: Partial<Record<Phase, Key>> = { locating: 'chkStepLocating', challenge: 'chkStepChallenge', camera: 'chkStepCamera', sending: 'chkStepSending' };
const fmtTime = (iso: string, lang: Lang) => attendanceTime(iso, lang);

/** Today's attendance of the signed-in employee and the one button that checks them in or out. Mounted by the HR tab. */
export function CheckInPanel({ client, lang, deps = realDeps }: { client: CheckinClient; lang: Lang; deps?: CheckinDeps }) {
  const { me, error: loadFailed, reload } = useCheckinMe(client);
  const [phase, setPhase] = useState<Phase>('idle');
  const [prompt, setPrompt] = useState<{ item: string; n: number; of: number } | null>(null);
  const [hint, setHint] = useState<FrameIssue | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<CheckinResult | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const session = useRef<CameraSession | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      session.current?.stop();
    };
  }, []);

  async function start(kind: CheckKind) {
    setProblem(null);
    setDone(null);
    try {
      setPhase('locating');
      const fix = await deps.locate();
      setPhase('challenge');
      const ch = await client.challenge();
      // Left the page while the challenge was on its way: no camera for a panel that is gone.
      if (!alive.current) return;
      setPhase('camera');
      const cam = await deps.openCamera(video.current!);
      session.current = cam;
      setPhase('capturing');
      const frames = await captureSequence(ch.items, {
        onPrompt: (item, i) => setPrompt({ item, n: i + 1, of: ch.items.length }),
        onHint: setHint,
        assess: (item) => cam.assess(item),
        grab: () => cam.grab(),
        sleep: deps.sleep,
        aborted: () => !alive.current,
      });
      cam.stop();
      session.current = null;
      setPhase('sending');
      const res = await client.checkin({
        kind,
        challengeId: ch.id,
        frames,
        location: { lat: fix.lat, lng: fix.lng, accuracy_m: fix.accuracy_m, mock: fix.mock, source: fix.source },
        device: `${fix.source}:${(typeof navigator === 'undefined' ? '' : navigator.userAgent).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 200)}`,
      });
      if (!alive.current) return;
      setDone(res);
      void reload();
    } catch (e) {
      if (alive.current) setProblem(refusalText(lang, e));
    } finally {
      session.current?.stop();
      session.current = null;
      if (alive.current) {
        setPhase('idle');
        setPrompt(null);
        setHint(null);
      }
    }
  }

  const busy = phase !== 'idle';
  return (
    <section aria-labelledby="chk-title" className="adm-stack">
      <h2 id="chk-title" className="dx-sr-only">{t(lang, 'chkTitle')}</h2>
      {loadFailed && <Alert tone="danger">{t(lang, 'chkErrGeneric')}</Alert>}
      {!me && !loadFailed && <p className="muted" role="status">{t(lang, 'chkLoading')}</p>}
      {me && !me.isEmployee && <p className="muted">{t(lang, 'chkNotEmployee')}</p>}
      {me?.isEmployee && (
        <>
          <h3>{t(lang, 'chkToday')}</h3>
          {me.today.events.length === 0 ? (
            <p className="muted">{t(lang, 'chkNoEvents')}</p>
          ) : (
            <ul>
              {me.today.events.map((e) => (
                <li key={e.id}>
                  {t(lang, e.kind === 'in' ? 'chkKindIn' : 'chkKindOut')} {fmtTime(e.at, lang)}
                  {e.scheduleStatus ? `, ${t(lang, STATUS[e.scheduleStatus]!)}` : ''}
                  {e.outsideZone ? `, ${t(lang, 'chkRemoteTag')}` : ''}
                </li>
              ))}
            </ul>
          )}
          {/* The preview is mirrored like a mirror; the frames sent are not. */}
          <video ref={video} playsInline muted hidden={phase !== 'capturing'} aria-hidden={phase !== 'capturing'} style={{ transform: 'scaleX(-1)', maxWidth: '100%', borderRadius: 12 }} />
          {phase === 'capturing' && prompt && (
            <div role="status" aria-live="polite">
              <strong>{t(lang, PROMPT[prompt.item] ?? 'chkPromptFront')}</strong> ({prompt.n}/{prompt.of})
              {hint && <p className="muted">{t(lang, HINT[hint])}</p>}
            </div>
          )}
          {PHASE_TEXT[phase] && <p className="muted" role="status">{t(lang, PHASE_TEXT[phase]!)}</p>}
          {problem && <Alert tone="danger">{problem}</Alert>}
          {done && (
            <Alert tone="success">
              {t(lang, 'chkDone')}: {t(lang, done.kind === 'in' ? 'chkKindIn' : 'chkKindOut')} {fmtTime(done.at, lang)}, {t(lang, STATUS[done.scheduleStatus]!)}
            </Alert>
          )}
          <ActionBar align="start">
            <Button variant="primary" loading={busy} disabled={busy} onClick={() => void start(me.next)}>
              {problem ? t(lang, 'chkRetry') : t(lang, me.next === 'in' ? 'chkIn' : 'chkOut')}
            </Button>
          </ActionBar>
        </>
      )}
    </section>
  );
}
