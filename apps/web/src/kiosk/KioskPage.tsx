import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../http';
import { t, type Key, type Lang } from '../i18n';
import { usePrefs } from '../prefs';
import { alreadyAt, attendanceTime, refusalText } from '../attendance/CheckInPanel';
import { openCamera, type CameraSession } from '../attendance/camera';
import { captureSequence } from '../attendance/capture';
import type { FrameIssue } from '../attendance/face-guide';
import { Alert, Button, LanguageMenu, Spinner, TextField } from '../ui';
import { createKioskClient, kioskToken, type Candidate, type KioskClient, type KioskInfo, type KioskResult } from './api';
import './kiosk.css';

export interface KioskDeps {
  openCamera(video: HTMLVideoElement): Promise<CameraSession>;
  sleep(ms: number): Promise<void>;
  /** How long the name stays on screen after a check-in. */
  resultMs: number;
  /** How long the "who are you" screen stays, counted from when the answer arrived (the server keeps it CONFIRM_TTL_MS, 60 s). */
  confirmMs?: number;
  /** How long one person's refusal stays on the start screen, so the next person does not read it. */
  problemMs?: number;
  /** Waits before the automatic retries of a start that failed (the last one repeats). */
  bootRetryMs?: number[];
}
const realDeps: KioskDeps = { openCamera, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), resultMs: 3000 };
const CONFIRM_MS = 55_000; // a little under the server's 60 s, measured on this device's clock only, so a skewed tablet clock does not matter
const PROBLEM_MS = 10_000;
const BOOT_RETRY_MS = [5_000, 15_000, 60_000];
const MAX_TIMEOUT = 2 ** 31 - 1; // setTimeout fires at once past this

const PROMPT: Record<string, Key> = { front: 'chkPromptFront', left: 'chkPromptLeft', right: 'chkPromptRight', up: 'chkPromptUp' };
const HINT: Record<FrameIssue, Key> = { no_face: 'chkHintNoFace', many_faces: 'chkHintMany', too_small: 'chkHintSmall', too_dark: 'chkHintDark', too_bright: 'chkHintBright', look_straight: 'chkHintStraight', turn_more: 'chkHintTurnMore', hold_still: 'chkHintStill' };
const STATUS: Record<string, Key> = { on_time: 'chkOnTime', late: 'chkLate', unscheduled: 'chkUnscheduled' };
const KIOSK_ERR: Record<string, Key> = {
  no_reference_photo: 'kioErrEmpty',
  confirmation_expired: 'kioErrExpired',
  confirmation_used: 'kioErrExpired',
  confirmation_invalid: 'kioErrExpired',
  not_offered: 'kioErrExpired',
  frames_changed: 'kioErrExpired',
  gallery_too_large: 'kioErrBusy',
  zone_missing: 'kioErrZone',
};

/** fetch() rejects with a TypeError when the request never reached the server (Chrome, Firefox and Safari each word it their way), and with an AbortError when the time limit of kiosk/api.ts ran out. */
const isNetworkError = (e: unknown) => (e instanceof TypeError && /fetch|network|load failed/i.test(e.message)) || (e as { name?: string } | null)?.name === 'AbortError';
const codeOf = (e: unknown) => (e instanceof ApiError ? (e.code ?? (typeof e.extra?.['code'] === 'string' ? (e.extra['code'] as string) : '')) : '');
const fill = (s: string, v: Record<string, string>) => s.replace(/\{(\w+)\}/g, (_, k: string) => v[k] ?? '');
const fmtTime = (iso: string, lang: Lang) => attendanceTime(iso, lang);

type Screen =
  | { k: 'boot' }
  | { k: 'pair' }
  | { k: 'ready' }
  | { k: 'scan'; step: 'challenge' | 'camera' | 'capturing' | 'sending' }
  | { k: 'confirm'; confirmationId: string; receivedAt: number; candidates: Candidate[] }
  /** `status` null: the person had come earlier today, nothing new was recorded. */
  | { k: 'result'; name: string; at: string; status: string | null };

/** The platform suspended the organisation: the network is fine, so do not say it is down. */
const suspended = (e: unknown) => e instanceof ApiError && e.status === 403 && e.detail === 'organization suspended';

/**
 * The office kiosk (/kiosk, no user sign-in). A device pairs once with the administrator's code and keeps a kiosk token that can only
 * record check-ins. The server recognises the person; the kiosk captures frames and shows the answer. When the server is not sure it
 * offers two names, and the frames are sent again with the pick so the server can verify exactly that person.
 */
export default function KioskPage({ client: injected, deps = realDeps }: { client?: KioskClient; deps?: KioskDeps }) {
  const { lang, setLang } = usePrefs();
  const client = useRef(injected ?? createKioskClient()).current;
  const [screen, setScreen] = useState<Screen>({ k: 'boot' });
  const [info, setInfo] = useState<KioskInfo | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [prompt, setPrompt] = useState<{ item: string; n: number; of: number } | null>(null);
  const [hint, setHint] = useState<FrameIssue | null>(null);
  const token = useRef<string | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const session = useRef<CameraSession | null>(null);
  const frames = useRef<string[]>([]); // kept only while a confirmation is open
  const alive = useRef(true);
  const booting = useRef(false);
  const [bootFails, setBootFails] = useState(0);

  useEffect(() => {
    document.title = t(lang, 'kioTitle');
  }, [lang]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      session.current?.stop();
    };
  }, []);

  /** The kiosk token no longer works (revoked or unknown): forget it and ask for a new code. */
  const lost = useCallback(() => {
    kioskToken.clear();
    token.current = null;
    frames.current = [];
    setInfo(null);
    setProblem(t(lang, 'kioRevoked'));
    setScreen({ k: 'pair' });
  }, [lang]);

  const boot = useCallback(async () => {
    if (booting.current) return;
    const saved = kioskToken.get();
    if (!saved) return setScreen({ k: 'pair' });
    token.current = saved;
    booting.current = true;
    try {
      const me = await client.me(saved);
      if (!alive.current) return;
      setInfo(me.kiosk);
      setProblem(null);
      setBootFails(0);
      setScreen({ k: 'ready' });
    } catch (e) {
      if (!alive.current) return;
      if (e instanceof ApiError && e.status === 401) return lost();
      setProblem(t(lang, suspended(e) ? 'kioSuspended' : 'kioOffline')); // keep the token: the network may simply be down
      setBootFails((n) => n + 1);
      setScreen({ k: 'boot' });
    } finally {
      booting.current = false;
    }
  }, [client, lang, lost]);
  useEffect(() => {
    void boot();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // A start that failed (the office network is often down at opening time) retries by itself: after 5 s, 15 s, then every
  // minute, and at once when the browser says the network is back. Nobody has to walk to the tablet.
  const onBootScreen = screen.k === 'boot';
  useEffect(() => {
    if (!onBootScreen || bootFails === 0) return;
    const waits = deps.bootRetryMs ?? BOOT_RETRY_MS;
    const id = setTimeout(() => void boot(), Math.min(waits[Math.min(bootFails, waits.length) - 1]!, MAX_TIMEOUT));
    const online = () => void boot();
    window.addEventListener('online', online);
    return () => {
      clearTimeout(id);
      window.removeEventListener('online', online);
    };
  }, [onBootScreen, bootFails, boot, deps.bootRetryMs]);

  const fail = (e: unknown) => {
    if (!alive.current) return;
    if (e instanceof ApiError && e.status === 401) return lost();
    const c = codeOf(e);
    frames.current = [];
    const came = alreadyAt(e);
    if (came) return setScreen({ k: 'result', name: String((e as ApiError).extra?.['name'] ?? ''), at: came, status: null });
    setProblem(isNetworkError(e) ? t(lang, 'kioOffline') : suspended(e) ? t(lang, 'kioSuspended') : KIOSK_ERR[c] ? t(lang, KIOSK_ERR[c]!) : refusalText(lang, e));
    setScreen({ k: 'ready' });
  };

  const done = (r: KioskResult) => {
    if (!alive.current) return;
    if (r.status === 'ok') {
      frames.current = [];
      setScreen({ k: 'result', name: r.employee.name, at: r.at, status: r.scheduleStatus });
    } else {
      setScreen({ k: 'confirm', confirmationId: r.confirmationId, receivedAt: Date.now(), candidates: r.candidates });
    }
  };

  async function scan() {
    const tk = token.current;
    if (!tk) return;
    setProblem(null);
    setScreen({ k: 'scan', step: 'challenge' });
    try {
      const ch = await client.challenge(tk);
      if (!alive.current) return; // the page went while the challenge was on its way: do not open the camera
      setScreen({ k: 'scan', step: 'camera' });
      const cam = await deps.openCamera(video.current!);
      session.current = cam;
      setScreen({ k: 'scan', step: 'capturing' });
      const taken = await captureSequence(ch.items, {
        onPrompt: (item, i) => setPrompt({ item, n: i + 1, of: ch.items.length }),
        onHint: setHint,
        assess: (item) => cam.assess(item),
        grab: () => cam.grab(),
        sleep: deps.sleep,
        aborted: () => !alive.current,
      });
      cam.stop();
      session.current = null;
      frames.current = taken;
      setScreen({ k: 'scan', step: 'sending' });
      done(await client.checkin(tk, { challengeId: ch.id, frames: taken }));
    } catch (e) {
      fail(e);
    } finally {
      session.current?.stop();
      session.current = null;
      if (alive.current) {
        setPrompt(null);
        setHint(null);
      }
    }
  }

  async function pick(c: Confirm, employeeId: string) {
    const tk = token.current;
    if (!tk) return;
    setScreen({ k: 'scan', step: 'sending' });
    try {
      done(await client.confirm(tk, { confirmationId: c.confirmationId, employeeId, frames: frames.current }));
    } catch (e) {
      fail(e);
    }
  }

  // The name stays for a few seconds, then the kiosk is ready for the next person.
  useEffect(() => {
    if (screen.k !== 'result') return;
    const id = setTimeout(() => setScreen({ k: 'ready' }), deps.resultMs);
    return () => clearTimeout(id);
  }, [screen, deps.resultMs]);
  useEffect(() => {
    // No network or a suspended organisation is true for everybody: that stays.
    if (screen.k !== 'ready' || !problem || problem === t(lang, 'kioOffline') || problem === t(lang, 'kioSuspended')) return;
    const id = setTimeout(() => setProblem(null), deps.problemMs ?? PROBLEM_MS);
    return () => clearTimeout(id);
  }, [screen, problem, lang, deps.problemMs]);
  // An unanswered "who are you" screen goes away before the server's confirmation expires. Counted from when the answer arrived on
  // this device, not from the server's expiresAt: a tablet whose clock is off would otherwise close it at once or keep it for hours.
  useEffect(() => {
    if (screen.k !== 'confirm') return;
    const left = Math.min(MAX_TIMEOUT, Math.max(0, (deps.confirmMs ?? CONFIRM_MS) - (Date.now() - screen.receivedAt)));
    const id = setTimeout(() => {
      frames.current = [];
      setProblem(t(lang, 'kioErrExpired'));
      setScreen({ k: 'ready' });
    }, left);
    return () => clearTimeout(id);
  }, [screen, lang, deps.confirmMs]);

  const stepText: Record<string, Key> = { challenge: 'kioStepChallenge', camera: 'kioStepCamera', sending: 'kioStepSending' };

  return (
    <div className="ks-page">
      <header className="ks-top">
        <h1 className="ks-title">{info ? `${info.name} · ${t(lang, 'kioZone')}: ${info.zone.name}` : t(lang, 'kioTitle')}</h1>
        <LanguageMenu lang={lang} onLang={setLang} />
      </header>
      <main className="ks-main" id="ks-main">
        {problem && <Alert tone="danger">{problem}</Alert>}
        {screen.k === 'boot' && (problem ? <Button variant="primary" size="lg" onClick={() => { setProblem(null); void boot(); }}>{t(lang, 'kioRetry')}</Button> : <p className="muted" role="status"><Spinner /> {t(lang, 'kioLoading')}</p>)}
        {screen.k === 'pair' && <Pairing lang={lang} client={client} onPaired={(tk, k) => { kioskToken.set(tk); token.current = tk; setInfo(k); setProblem(null); setScreen({ k: 'ready' }); }} />}
        {screen.k === 'ready' && (
          <section className="ks-choice" aria-labelledby="ks-choose">
            <h2 id="ks-choose" className="ks-lead">{t(lang, 'kioChoose')}</h2>
            <div className="ks-actions">
              <Button variant="primary" size="lg" onClick={() => void scan()} data-testid="kiosk-in">{t(lang, 'kioIn')}</Button>
            </div>
          </section>
        )}
        {screen.k === 'scan' && (
          <section className="ks-scan" aria-label={t(lang, 'kioIn')}>
            {/* The preview is mirrored like a mirror; the frames sent are not. */}
            <video ref={video} className="ks-video" playsInline muted hidden={screen.step !== 'capturing'} aria-hidden={screen.step !== 'capturing'} />
            {screen.step === 'capturing' && prompt && (
              <div role="status" aria-live="polite" className="ks-prompt">
                <strong>{t(lang, PROMPT[prompt.item] ?? 'chkPromptFront')}</strong> ({prompt.n}/{prompt.of})
                {hint && <p className="muted">{t(lang, HINT[hint])}</p>}
              </div>
            )}
            {stepText[screen.step] && <p className="muted ks-lead" role="status"><Spinner /> {t(lang, stepText[screen.step]!)}</p>}
          </section>
        )}
        {screen.k === 'confirm' && (
          <section className="ks-choice" aria-labelledby="ks-who">
            <h2 id="ks-who" className="ks-lead">{t(lang, 'kioConfirmTitle')}</h2>
            <p className="muted">{t(lang, 'kioConfirmLead')}</p>
            <div className="ks-actions">
              {screen.candidates.map((c) => (
                <Button key={c.id} variant="primary" size="lg" onClick={() => void pick(screen, c.id)} data-testid="kiosk-candidate">{c.name}</Button>
              ))}
              <Button size="lg" onClick={() => { frames.current = []; setScreen({ k: 'ready' }); }} data-testid="kiosk-none">{t(lang, 'kioConfirmNone')}</Button>
            </div>
          </section>
        )}
        {screen.k === 'result' && (
          <section className="ks-result" role="status" aria-live="assertive" data-testid="kiosk-result">
            <p className="ks-name">{fill(t(lang, screen.status ? 'kioWelcomeIn' : 'kioAlready'), { name: screen.name })}</p>
            <p className="ks-lead">
              {t(lang, screen.status ? 'kioRecorded' : 'chkKindIn')}: {fmtTime(screen.at, lang)}
              {screen.status ? `, ${t(lang, STATUS[screen.status] ?? 'chkUnscheduled')}` : ''}
            </p>
          </section>
        )}
      </main>
    </div>
  );
}
type Confirm = Extract<Screen, { k: 'confirm' }>;

function Pairing({ lang, client, onPaired }: { lang: Lang; client: KioskClient; onPaired: (token: string, kiosk: KioskInfo) => void }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const r = await client.pair(code.trim());
      onPaired(r.token, r.kiosk);
    } catch (x) {
      setErr(t(lang, x instanceof ApiError && x.status === 429 ? 'kioPairRate' : x instanceof ApiError && x.status < 500 ? 'kioPairBad' : 'kioOffline'));
      setBusy(false);
    }
  };
  return (
    <form className="ks-pair" onSubmit={(e) => void submit(e)} aria-labelledby="ks-pair-title">
      <h2 id="ks-pair-title" className="ks-lead">{t(lang, 'kioPairTitle')}</h2>
      <p className="muted">{t(lang, 'kioPairLead')}</p>
      <TextField label={t(lang, 'kioCode')} value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={20} required autoFocus data-testid="kiosk-code" />
      <Button type="submit" variant="primary" size="lg" loading={busy} disabled={busy || code.trim().length < 6} data-testid="kiosk-pair">{t(lang, 'kioPair')}</Button>
      {err && <Alert tone="danger">{err}</Alert>}
    </form>
  );
}
