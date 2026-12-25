import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { ApiError } from '../http';
import { t, type Key, type Lang } from '../i18n';
import { mediaErrorText } from '../platform/capacitor';
import { LoadingState, ActionBar, Alert, Button } from '../ui';
import { timeText } from '../ui/dates';
import type { CheckinClient, CheckinMe, CheckinResult } from './api';
import { openCamera, type CameraSession } from './camera';
import { captureSequence, CaptureError } from './capture';
import type { FrameIssue } from './face-guide';
import { canOpenSettings, openSettings } from './device-permissions';
import { AppOnlyNotice } from './AppOnlyNotice';
import { checkinDevice, getFix, LocationError, type CheckinDevice, type Fix } from './location';

/** The date at the office, as one comparable word. */
const officeDay = () => new Date().toLocaleDateString('en-CA', { timeZone: ATTENDANCE_TZ });
/** On returning to the page, an answer younger than this is still good. */
const FRESH_MS = 10 * 60_000;
/** Check-ins going on now: nothing is reloaded under them. */
let running = 0;

/**
 * Today's state for the panel; `reload` after a check-in. The app stays open for days, so it is read again when the person comes
 * back on another date (yesterday's arrival must not stand for today's), or after a while. `day` changes with the date.
 */
export function useCheckinMe(client: CheckinClient) {
  const [me, setMe] = useState<CheckinMe | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [day, setDay] = useState(officeDay);
  const last = useRef({ day, at: 0 });
  const reload = useCallback(async () => {
    const now = officeDay();
    try {
      const next = await client.me();
      if (running && last.current.day !== now) return; // a check-in began meanwhile: a new date would take its screen away
      last.current = { day: now, at: Date.now() };
      setMe(next);
      setDay(now);
      setError(null);
    } catch (e) {
      if (last.current.day !== now && !running) setMe(null); // yesterday's answer says nothing about today
      last.current.at = 0;
      setError(e ?? true);
    }
  }, [client]);
  useEffect(() => {
    void reload();
    const back = () => {
      if (document.visibilityState === 'hidden' || running) return;
      if (last.current.day !== officeDay() || Date.now() - last.current.at > FRESH_MS) void reload();
    };
    document.addEventListener('visibilitychange', back);
    window.addEventListener('online', back);
    return () => {
      document.removeEventListener('visibilitychange', back);
      window.removeEventListener('online', back);
    };
  }, [reload]);
  return { me, error, day, reload };
}

/** What the panel needs from the device; replaced in tests. */
export interface CheckinDeps {
  /** Whether check-in works here at all ('ready': the Android app). */
  device(): CheckinDevice;
  locate(): Promise<Fix>;
  openCamera(video: HTMLVideoElement): Promise<CameraSession>;
  sleep(ms: number): Promise<void>;
}
export const realDeps: CheckinDeps = { device: () => checkinDevice(), locate: () => getFix(), openCamera, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) };

const PROMPT: Record<string, Key> = { front: 'chkPromptFront', left: 'chkPromptLeft', right: 'chkPromptRight', up: 'chkPromptUp' };
const HINT: Record<FrameIssue, Key> = { no_face: 'chkHintNoFace', many_faces: 'chkHintMany', too_small: 'chkHintSmall', too_dark: 'chkHintDark', too_bright: 'chkHintBright', look_straight: 'chkHintStraight', turn_more: 'chkHintTurnMore', hold_still: 'chkHintStill' };
const LOC_ERR: Record<LocationError['code'], Key> = { permission_denied: 'chkLocDenied', approximate: 'chkLocApproximate', disabled: 'chkLocDisabled', unavailable: 'chkLocUnavailable', timeout: 'chkLocTimeout', unsupported: 'chkLocUnsupported' };
const API_ERR: Record<string, Key> = {
  mock_location: 'chkErrMock',
  low_accuracy: 'chkErrAccuracy',
  outside_zone: 'chkErrOutside',
  android_app_only: 'chkErrAppOnly',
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
  offline: 'chkErrOffline',
  bad_frame: 'chkErrFrames',
  frame_count: 'chkErrFrames',
};
export const STATUS: Record<string, Key> = { on_time: 'chkOnTime', late: 'chkLate', unscheduled: 'chkUnscheduled' };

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

/** The time of today's arrival when the server refused a second one ('already_checked_in'), else null. */
export function alreadyAt(e: unknown): string | null {
  const at = e instanceof ApiError && e.code === 'already_checked_in' ? e.extra?.['at'] : null;
  return typeof at === 'string' ? at : null;
}

/** The sentence that tells the person what went wrong and what to do. */
export function refusalText(lang: Lang, e: unknown): string {
  if (e instanceof ApiError) {
    const code = e.code ?? (typeof e.extra?.['code'] === 'string' ? (e.extra['code'] as string) : '');
    if (code === 'outside_checkin_window') return windowText(lang, e.extra);
    if (code === 'low_accuracy' && typeof e.extra?.['accuracyM'] === 'number' && typeof e.extra?.['maxM'] === 'number') {
      return t(lang, 'chkErrAccuracyM').replace('{m}', String(e.extra['accuracyM'])).replace('{max}', String(e.extra['maxM']));
    }
    if (code === 'outside_zone') {
      const d = e.extra?.['distanceM'];
      return typeof d === 'number' ? t(lang, 'chkErrOutside').replace('{m}', String(d)) : t(lang, 'chkErrOutsideNoZone');
    }
    return t(lang, API_ERR[code] ?? (e.status === 429 ? 'chkErrRate' : 'chkErrGeneric'));
  }
  if (e instanceof LocationError) return t(lang, LOC_ERR[e.code]);
  if (e instanceof CaptureError) return e.issue === 'aborted' ? '' : `${t(lang, 'chkCaptureTimeout')} ${t(lang, HINT[e.issue])}`;
  if (e instanceof DOMException || (typeof e === 'object' && e !== null && 'name' in e && /NotAllowed|NotFound|NotReadable|Overconstrained|Abort|Security/.test(String((e as { name: unknown }).name)))) return mediaErrorText(lang, undefined, e);
  return t(lang, 'chkErrGeneric');
}

/** The system screen that fixes a refusal: the location switch, or the app's permissions. null = nothing to open. */
export type FixTarget = 'location' | 'app' | null;
export function fixFor(e: unknown): FixTarget {
  if (e instanceof LocationError) return e.code === 'disabled' ? 'location' : e.code === 'permission_denied' || e.code === 'approximate' ? 'app' : null;
  const name = typeof e === 'object' && e !== null && 'name' in e ? String((e as { name: unknown }).name) : '';
  return /NotAllowed|Security/.test(name) ? 'app' : null;
}

type Phase = 'idle' | 'locating' | 'challenge' | 'camera' | 'capturing' | 'sending';
const PHASE_TEXT: Partial<Record<Phase, Key>> = { locating: 'chkStepLocating', challenge: 'chkStepChallenge', camera: 'chkStepCamera', sending: 'chkStepSending' };

/** One check-in from start to the server's answer: location, challenge, camera, head-pose frames, the POST. */
export function useCheckinFlow(client: CheckinClient, lang: Lang, deps: CheckinDeps, onDone?: () => void) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [prompt, setPrompt] = useState<{ item: string; n: number; of: number } | null>(null);
  const [hint, setHint] = useState<FrameIssue | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [fix, setFix] = useState<FixTarget>(null);
  const [done, setDone] = useState<CheckinResult | null>(null);
  const [already, setAlready] = useState<string | null>(null); // came earlier today (another device, the kiosk)
  const video = useRef<HTMLVideoElement>(null);
  const session = useRef<CameraSession | null>(null);
  const alive = useRef(true);
  const run = useRef(0); // the attempt that may still speak; a cancelled one is silent
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      session.current?.stop();
    };
  }, []);

  async function start() {
    const id = ++run.current;
    const on = () => alive.current && run.current === id;
    let cam: CameraSession | null = null;
    running++;
    setProblem(null);
    setFix(null);
    setDone(null);
    try {
      setPhase('locating');
      const fix = await deps.locate();
      if (!on()) return;
      setPhase('challenge');
      const ch = await client.challenge();
      // Left the page while the challenge was on its way: no camera for a panel that is gone.
      if (!on()) return;
      setPhase('camera');
      const opened = await deps.openCamera(video.current!);
      cam = opened;
      if (!on()) return;
      session.current = cam;
      setPhase('capturing');
      const frames = await captureSequence(ch.items, {
        onPrompt: (item, i) => on() && setPrompt({ item, n: i + 1, of: ch.items.length }),
        onHint: (h) => on() && setHint(h),
        assess: (item) => opened.assess(item),
        grab: () => opened.grab(),
        sleep: deps.sleep,
        aborted: () => !on(),
      });
      cam.stop();
      session.current = null;
      if (!on()) return;
      setPhase('sending');
      const res = await client.checkin({
        challengeId: ch.id,
        frames,
        location: { lat: fix.lat, lng: fix.lng, accuracy_m: fix.accuracy_m, mock: fix.mock, source: fix.source },
        device: `${fix.source}:${(typeof navigator === 'undefined' ? '' : navigator.userAgent).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 200)}`,
      });
      if (!on()) return;
      setDone(res);
      onDone?.();
    } catch (e) {
      const came = alreadyAt(e);
      if (on() && came) {
        setAlready(came);
        onDone?.();
      } else if (on()) {
        setProblem(refusalText(lang, e));
        setFix(fixFor(e));
      }
    } finally {
      running--;
      cam?.stop();
      if (on()) {
        session.current = null;
        idle();
      }
    }
  }

  function idle() {
    setPhase('idle');
    setPrompt(null);
    setHint(null);
  }
  /** Back during an attempt: it stops, camera included. Not once the frames are on their way: the server may already have them. */
  function cancel() {
    if (phase === 'sending') return;
    run.current++;
    session.current?.stop();
    session.current = null;
    idle();
  }

  return { phase, busy: phase !== 'idle', prompt, hint, problem, fix, done, already, video, start, cancel };
}

/** The live part of a check-in: the mirrored preview, the head-pose prompt, the step, the refusal with its fix. */
export function CheckinLive({ flow, lang }: { flow: ReturnType<typeof useCheckinFlow>; lang: Lang }) {
  const { phase, prompt, hint, problem, fix } = flow;
  return (
    <>
      {/* The preview is mirrored like a mirror; the frames sent are not. */}
      <video ref={flow.video as RefObject<HTMLVideoElement>} className="chk-video" playsInline muted hidden={phase !== 'capturing'} aria-hidden={phase !== 'capturing'} />
      {phase === 'capturing' && prompt && (
        <div role="status" aria-live="polite" className="chk-prompt">
          <strong>{t(lang, PROMPT[prompt.item] ?? 'chkPromptFront')}</strong> ({prompt.n}/{prompt.of})
          {hint && <p className="muted">{t(lang, HINT[hint])}</p>}
        </div>
      )}
      {PHASE_TEXT[phase] && <p className="muted" role="status">{t(lang, PHASE_TEXT[phase]!)}</p>}
      {problem && (
        <Alert tone="danger">
          <span className="chk-problem">
            <span>{problem}</span>
            {fix && canOpenSettings() && (
              <Button variant="secondary" size="sm" data-testid="chk-fix" onClick={() => void openSettings(fix)}>
                {t(lang, fix === 'location' ? 'chkFixLocation' : 'chkFixAppSettings')}
              </Button>
            )}
          </span>
        </Alert>
      )}
    </>
  );
}

/** Today's attendance of the signed-in employee and the one button that records the arrival. Mounted by the HR tab. */
export function CheckInPanel(props: { client: CheckinClient; lang: Lang; deps?: CheckinDeps }) {
  const today = useCheckinMe(props.client);
  return <Panel key={today.day} {...props} {...today} />; // a new date starts without yesterday's result
}

function Panel({ client, lang, deps = realDeps, me, error, reload }: Parameters<typeof CheckInPanel>[0] & ReturnType<typeof useCheckinMe>) {
  const loadFailed = !me && error !== null;
  const flow = useCheckinFlow(client, lang, deps, () => void reload());
  const { busy, problem } = flow;
  const device = deps.device();
  const arrived = me?.isEmployee ? (me.arrivedAt ?? flow.done?.at ?? flow.already) : null;
  const hours = me?.isEmployee ? hoursText(me, lang) : null;
  return (
    <section aria-labelledby="chk-title" className="adm-stack">
      <h2 id="chk-title" className="dx-sr-only">{t(lang, 'chkTitle')}</h2>
      {loadFailed && (
        <Alert tone="danger">
          <span className="chk-problem">
            <span>{refusalText(lang, error)}</span>
            <Button variant="secondary" size="sm" data-testid="chk-reload" onClick={() => void reload()}>
              {t(lang, 'chkRetry')}
            </Button>
          </span>
        </Alert>
      )}
      {!me && !loadFailed && <LoadingState label={t(lang, 'chkLoading')} />}
      {me && !me.isEmployee && <p className="muted">{t(lang, 'chkNotEmployee')}</p>}
      {me?.isEmployee && (
        <div className="chk-gate chk-gate--card">
          <h3 className="chk-gate__title">{t(lang, 'chkToday')}</h3>
          {hours && <p className="chk-gate__shift">{hours}</p>}
          <TodayEvents me={me} lang={lang} />
          {arrived ? (
            <Alert tone="success">{t(lang, flow.done ? 'chkGateDoneIn' : 'chkAlready').replace('{time}', attendanceTime(arrived, lang))}</Alert>
          ) : device !== 'ready' ? (
            <AppOnlyNotice device={device} lang={lang} />
          ) : (
            <>
              <CheckinLive flow={flow} lang={lang} />
              <ActionBar align="start">
                <Button variant="primary" size="lg" loading={busy} disabled={busy} data-testid="chk-go" onClick={() => void flow.start()}>
                  {t(lang, problem ? 'chkRetry' : 'chkGateGo')}
                </Button>
              </ActionBar>
            </>
          )}
        </div>
      )}
    </section>
  );
}

type Employee = Extract<CheckinMe, { isEmployee: true }>;
/** "Working hours: 09:00–18:00" of today's plan, null without one. */
export function hoursText(me: Employee, lang: Lang): string | null {
  const plan = me.today.plan;
  return plan?.start && plan.end ? t(lang, 'chkGateShift').replace('{start}', attendanceTime(plan.start, lang)).replace('{end}', attendanceTime(plan.end, lang)) : null;
}

/** Today's arrival: the time, how it compares with the schedule. */
export function TodayEvents({ me, lang }: { me: Employee; lang: Lang }) {
  if (me.today.events.length === 0) return <p className="muted">{t(lang, 'chkNoEvents')}</p>;
  return (
    <ul className="chk-events">
      {me.today.events.map((e) => (
        <li key={e.id}>
          {t(lang, 'chkKindIn')} {attendanceTime(e.at, lang)}
          {e.scheduleStatus ? `, ${t(lang, STATUS[e.scheduleStatus]!)}` : ''}
          {e.outsideZone ? `, ${t(lang, 'chkRemoteTag')}` : ''}
        </li>
      ))}
    </ul>
  );
}
