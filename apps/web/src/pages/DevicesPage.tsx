import { useCallback, useEffect, useRef, useState } from 'react';
import type { Lang } from '../i18n';
import { t } from '../i18n';
import { Card, Alert, Badge, Button, IconCamera, IconMic, IconRefresh, IconVolume, IconGlobe, Select, Switch, type Tone } from '../ui';
import { mediaErrorText } from '../platform/capacitor';
import { holdUpdates } from '../platform/update-check';
import { nextCameraId, readMirror, shouldMirror, writeMirror } from '../platform/camera';
import { writeDevice } from '../call/device-choice';
import type { HomeApi } from '../home/homeApi';
import { tx } from '../home/text';
import { SettingsHead } from './SettingsHead';
import { readSkipPreJoin, writeSkipPreJoin } from '../home/PreJoin';

type Kind = 'videoinput' | 'audioinput' | 'audiooutput';
type Result = 'pending' | 'running' | 'pass' | 'warn' | 'fail' | 'skipped';

/** One network check of the media server, in the order they run. */
export const CHECKS = [
  { id: 'ws', label: 'dvCheckWs', run: 'checkWebsocket' },
  { id: 'rtc', label: 'dvCheckRtc', run: 'checkWebRTC' },
  { id: 'turn', label: 'dvCheckTurn', run: 'checkTURN' },
  { id: 'proto', label: 'dvCheckProto', run: 'checkConnectionProtocol' },
  { id: 'audio', label: 'dvCheckAudio', run: 'checkPublishAudio' },
  { id: 'video', label: 'dvCheckVideo', run: 'checkPublishVideo' },
] as const;
type CheckId = (typeof CHECKS)[number]['id'];

/** LiveKit's CheckStatus (IDLE 0, RUNNING 1, SKIPPED 2, SUCCESS 3, FAILED 4) plus warnings in the logs. */
export function resultOf(info: { status: number; logs: Array<{ level: string }> }): Result {
  if (info.status === 1) return 'running';
  if (info.status === 2) return 'skipped';
  if (info.status === 4) return 'fail';
  if (info.status === 3) return info.logs.some((l) => l.level === 'warning' || l.level === 'error') ? 'warn' : 'pass';
  return 'pending';
}

export { nextCameraId, shouldMirror }; // kept here for the callers and tests that import them from this page

/** What LiveKit logged for a check, worst first, so a "Problem" can say why (the summary promised "Details below" and showed none). */
export function detailsOf(info: { logs: Array<{ level: string; message: string }> }): string[] {
  const rank = (l: string) => (l === 'error' ? 0 : l === 'warning' ? 1 : 2);
  return info.logs
    .filter((l) => l.level === 'error' || l.level === 'warning')
    .sort((a, b) => rank(a.level) - rank(b.level))
    .map((l) => String(l.message).replace(/\s+/g, ' ').trim().slice(0, 200))
    .filter((m, i, all) => m && all.indexOf(m) === i)
    .slice(0, 3);
}

const TONE: Record<Result, Tone> = { pending: 'neutral', running: 'accent', pass: 'success', warn: 'warning', fail: 'danger', skipped: 'neutral' };
const LABEL: Record<Result, 'dvPending' | 'dvNetRunning' | 'dvPass' | 'dvWarn' | 'dvFail' | 'dvSkipped'> = {
  pending: 'dvPending',
  running: 'dvNetRunning',
  pass: 'dvPass',
  warn: 'dvWarn',
  fail: 'dvFail',
  skipped: 'dvSkipped',
};

/** Root-mean-square level of one analyser frame, 0..1. */
export function rmsLevel(samples: Uint8Array): number {
  let sum = 0;
  for (const v of samples) {
    const x = (v - 128) / 128;
    sum += x * x;
  }
  return samples.length ? Math.min(1, Math.sqrt(sum / samples.length) * 3) : 0;
}

async function listDevices(): Promise<MediaDeviceInfo[]> {
  try {
    return (await navigator.mediaDevices?.enumerateDevices?.()) ?? [];
  } catch {
    return [];
  }
}

export interface DevicesPageProps {
  lang: Lang;
  api: Pick<HomeApi, 'connectionTest'>;
  /** The person finished the check ("Get started" step). */
  onDone: () => void;
}

/**
 * "Test your devices" (owner decision 6): camera with a choice of device, microphone level, a speaker test tone, and a real
 * connection to the media server (signalling, WebRTC over UDP and TCP, TURN, publishing). Linked from home and the checklist.
 */
export function DevicesPage({ lang, api, onDone }: DevicesPageProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const camStream = useRef<MediaStream | null>(null);
  const micStream = useRef<MediaStream | null>(null);
  const audioCtx = useRef<AudioContext | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [cam, setCam] = useState('');
  const [mic, setMic] = useState('');
  const [out, setOut] = useState('');
  const [preJoin, setPreJoin] = useState(() => !readSkipPreJoin());
  const [camOk, setCamOk] = useState<boolean | null>(null);
  const [micOk, setMicOk] = useState<boolean | null>(null);
  // The level meter is written straight to the DOM (60 times a second); a state update per frame re-rendered the whole page.
  const meterRef = useRef<HTMLDivElement | null>(null);
  const meterBarRef = useRef<HTMLSpanElement | null>(null);
  const [heardMic, setHeardMic] = useState(false);
  const [silent, setSilent] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [heard, setHeard] = useState(false);
  const [details, setDetails] = useState<Partial<Record<CheckId, string[]>>>({});
  // The preview holds the camera, and a phone refuses a second open with other settings ("Could not start video source" made the
  // video check fail on Android, device test 2026-12-02): the preview is released while the connection is tested, then reopened.
  const lastGoodCam = useRef('');
  const [facing, setFacing] = useState<string | undefined>();
  const [mirror, setMirror] = useState(readMirror);
  const [camPaused, setCamPaused] = useState(false);
  const [camKey, setCamKey] = useState(0);
  const [checks, setChecks] = useState<Record<CheckId, Result>>(() => Object.fromEntries(CHECKS.map((c) => [c.id, 'pending'])) as Record<CheckId, Result>);
  const [netState, setNetState] = useState<'idle' | 'running' | 'done' | 'failed'>('idle');
  // Camera and microphone errors are kept apart (the camera opening fine must not wipe the microphone's error) and kept as the
  // raw error, so the text follows a language change without reopening the devices.
  const [camErr, setCamErr] = useState<{ e: unknown } | null>(null);
  const [micErr, setMicErr] = useState<{ e: unknown } | null>(null);
  useEffect(() => holdUpdates(), []);

  const refreshDevices = useCallback(async () => setDevices(await listDevices()), []);
  useEffect(() => {
    void refreshDevices();
    navigator.mediaDevices?.addEventListener?.('devicechange', refreshDevices);
    return () => navigator.mediaDevices?.removeEventListener?.('devicechange', refreshDevices);
  }, [refreshDevices]);

  // Camera: (re)opened whenever the choice changes.
  useEffect(() => {
    let stop = false;
    void (async () => {
      // A phone opens one camera at a time: the old stream is released BEFORE the new one is requested (it used to be released
      // after, so switching to the back camera failed with NotReadableError and left the preview off, device test 2026-12-02).
      camStream.current?.getTracks().forEach((x) => x.stop());
      camStream.current = null;
      if (videoRef.current) videoRef.current.srcObject = null;
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: cam ? { deviceId: { exact: cam } } : true });
        if (stop) return s.getTracks().forEach((x) => x.stop());
        camStream.current = s;
        lastGoodCam.current = s.getVideoTracks()[0]?.getSettings().deviceId ?? cam;
        setFacing(s.getVideoTracks()[0]?.getSettings().facingMode);
        if (videoRef.current) videoRef.current.srcObject = s;
        setCamOk(true);
        setCamErr(null);
        void refreshDevices(); // labels appear once permission is given
      } catch (e) {
        if (!stop) {
          setCamOk(false);
          setCamErr({ e });
          // The choice goes back to the camera that worked, which reopens it (the selection must match the picture).
          if (lastGoodCam.current && lastGoodCam.current !== cam) setCam(lastGoodCam.current);
        }
      }
    })();
    return () => {
      stop = true;
    };
  }, [cam, refreshDevices, camKey]);

  // Microphone: a level meter from an analyser; "silent" after a few seconds without any sound.
  useEffect(() => {
    let stop = false;
    let raf = 0;
    let quietSince = performance.now();
    let src: MediaStreamAudioSourceNode | null = null;
    let an: AnalyserNode | null = null;
    let shown = -1;
    let loud = false;
    let quiet = false;
    const show = (pct: number) => {
      if (pct === shown) return;
      shown = pct;
      if (meterBarRef.current) meterBarRef.current.style.inlineSize = `${pct}%`;
      meterRef.current?.setAttribute('aria-valuenow', String(pct));
    };
    void (async () => {
      // Like the camera, the old microphone is released before the new one is requested (one capture device at a time on phones).
      micStream.current?.getTracks().forEach((x) => x.stop());
      micStream.current = null;
      show(0);
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: mic ? { deviceId: { exact: mic } } : true });
        if (stop) return s.getTracks().forEach((x) => x.stop());
        micStream.current = s;
        setMicOk(true);
        setMicErr(null);
        void refreshDevices();
        const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctx) return;
        const ctx = audioCtx.current ?? new Ctx();
        audioCtx.current = ctx;
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        src = ctx.createMediaStreamSource(s);
        an = analyser;
        src.connect(analyser);
        const buf = new Uint8Array(analyser.fftSize);
        const tick = () => {
          analyser.getByteTimeDomainData(buf);
          const v = rmsLevel(buf);
          show(Math.round(v * 100));
          // State changes only when the answer changes, not every frame.
          if (v > 0.08) {
            quietSince = performance.now();
            if (!loud || quiet) {
              loud = true;
              quiet = false;
              setHeardMic(true);
              setSilent(false);
            }
          } else if (!quiet && performance.now() - quietSince > 6000) {
            quiet = true;
            setSilent(true);
          }
          raf = requestAnimationFrame(tick);
        };
        tick();
      } catch (e) {
        if (!stop) {
          setMicOk(false);
          setMicErr({ e });
        }
      }
    })();
    return () => {
      stop = true;
      cancelAnimationFrame(raf);
      // The old source and analyser stay attached to the shared AudioContext unless disconnected.
      src?.disconnect();
      an?.disconnect();
    };
  }, [mic, refreshDevices]);

  // Release everything on leave.
  useEffect(
    () => () => {
      camStream.current?.getTracks().forEach((x) => x.stop());
      micStream.current?.getTracks().forEach((x) => x.stop());
      void audioCtx.current?.close().catch(() => undefined);
    },
    [],
  );

  const canPickOutput = typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;

  const playTone = async () => {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx || playing) return;
    setPlaying(true);
    try {
      const ctx = audioCtx.current ?? new Ctx();
      audioCtx.current = ctx;
      await ctx.resume();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 523.25;
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + 0.05);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 1.4);
      osc.connect(gain);
      // Through an <audio> element, so the chosen output device (setSinkId) is the one that plays it.
      const dest = ctx.createMediaStreamDestination();
      gain.connect(dest);
      const el = new Audio();
      el.srcObject = dest.stream;
      if (out && canPickOutput) await (el as HTMLAudioElement & { setSinkId: (id: string) => Promise<void> }).setSinkId(out).catch(() => undefined);
      await el.play().catch(() => gain.connect(ctx.destination));
      osc.start();
      osc.stop(ctx.currentTime + 1.5);
      await new Promise((r) => setTimeout(r, 1600));
      el.srcObject = null;
    } finally {
      setPlaying(false);
    }
  };

  const runNetwork = async () => {
    camStream.current?.getTracks().forEach((x) => x.stop());
    camStream.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCamPaused(true);
    setCamOk(false);
    try {
      await runChecks();
    } finally {
      setCamPaused(false);
      setCamKey((k) => k + 1); // reopens the preview
    }
  };

  const runChecks = async () => {
    setNetState('running');
    setChecks(Object.fromEntries(CHECKS.map((c) => [c.id, 'pending'])) as Record<CheckId, Result>);
    setDetails({});
    let ticket: { url: string; token: string };
    try {
      ticket = await api.connectionTest();
    } catch {
      setNetState('failed');
      return;
    }
    try {
      // The call SDK is loaded only when the check runs: Home and check-in must not download it (perf: ~75 kB gzip).
      const { ConnectionCheck } = await import('livekit-client');
      const cc = new ConnectionCheck(ticket.url, ticket.token);
      for (const c of CHECKS) {
        setChecks((s) => ({ ...s, [c.id]: 'running' }));
        let r: Result;
        try {
          const info = await cc[c.run]();
          r = resultOf(info);
          const d = detailsOf(info);
          if (d.length) setDetails((x) => ({ ...x, [c.id]: d }));
        } catch (e) {
          r = 'fail';
          setDetails((x) => ({ ...x, [c.id]: [e instanceof Error ? `${e.name}: ${e.message}`.slice(0, 200) : 'check could not run'] }));
        }
        setChecks((s) => ({ ...s, [c.id]: r }));
      }
      setNetState('done');
    } catch {
      setNetState('failed');
    }
  };

  const opts = (kind: Kind) => devices.filter((d) => d.kind === kind && d.deviceId);
  const label = (d: MediaDeviceInfo, i: number) => d.label || `${t(lang, d.kind === 'videoinput' ? 'dvCamera' : d.kind === 'audioinput' ? 'dvMic' : 'dvSpeaker')} ${i + 1}`;
  const results = Object.values(checks);
  const allGood = netState === 'done' && results.every((r) => r === 'pass' || r === 'skipped');
  // After a failed test the rows still "Waiting" say nothing: only the checks that ran are listed.
  const shownChecks = netState === 'failed' ? CHECKS.filter((c) => checks[c.id] !== 'pending') : CHECKS;
  const problems = [camErr, micErr]
    .filter((x): x is { e: unknown } => x !== null)
    .map((x) => mediaErrorText(lang, undefined, x.e))
    .filter((m, i, all) => all.indexOf(m) === i);

  return (
    <main id="hm-main" className="home hm-main dv-page" tabIndex={-1} data-testid="devices-page">
      <SettingsHead lang={lang} tab="devices" />
      {problems.length ? (
        <div className="hm-error" data-testid="dv-problem">
          <Alert tone="warning">
            <span className="dvp-problem">
              {problems.map((m) => (
                <span key={m}>{m}</span>
              ))}
              <span>{tx(lang, 'dvPermission')}</span>
            </span>
          </Alert>
        </div>
      ) : null}
      <div className="dvp-grid">
        {/* The pre-join check can be turned off from its own screen ("Do not show again"); this brings it back. */}
        <Card as="section" className="dvp-card dvp-wide" aria-labelledby="dv-pre-h">
          <h2 className="hm-card__title dvp-h" id="dv-pre-h">{tx(lang, 'dvPreTitle')}</h2>
          <Switch label={tx(lang, 'dvPreShow')} hint={tx(lang, 'dvPreShowHint')} checked={preJoin} data-testid="dv-prejoin" onChange={(e) => { setPreJoin(e.target.checked); writeSkipPreJoin(!e.target.checked); }} />
        </Card>
        <Card as="section" className="dvp-card" aria-labelledby="dv-cam-h">
          <h2 className="hm-card__title dvp-h" id="dv-cam-h">
            <IconCamera size={20} />
            {tx(lang, 'dvCamera')}
          </h2>
          <div className="dvp-preview">
            <video ref={videoRef} autoPlay muted playsInline className={camOk ? 'dvp-video' : 'dvp-video dvp-video--off'} data-mirror={shouldMirror(facing, mirror) ? '' : undefined} data-testid="dv-video" />
            {!camOk ? <p className="dvp-off">{tx(lang, camPaused ? 'dvCamPaused' : 'hPreCamOff')}</p> : null}
          </div>
          {opts('videoinput').length ? (
            <div className="dvp-camtools">
              <Switch
                label={tx(lang, 'dvMirror')}
                checked={mirror}
                disabled={facing === 'environment'}
                data-testid="dv-mirror"
                onChange={(e) => {
                  setMirror(e.target.checked);
                  writeMirror(e.target.checked);
                }}
              />
              {opts('videoinput').length > 1 ? (
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<IconRefresh size={18} />}
                  data-testid="dv-flip"
                  onClick={() => {
                    const next = nextCameraId(opts('videoinput').map((d) => d.deviceId), cam || lastGoodCam.current || opts('videoinput')[0]!.deviceId);
                    if (next) setCam(next);
                  }}
                >
                  {tx(lang, 'dvFlip')}
                </Button>
              ) : null}
            </div>
          ) : null}
          {opts('videoinput').length ? (
            <Select label={tx(lang, 'dvDevice')} value={cam || opts('videoinput')[0]!.deviceId} data-testid="dv-cam-select" onChange={(e) => (writeDevice('videoinput', e.target.value), setCam(e.target.value))}>
              {opts('videoinput').map((d, i) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {label(d, i)}
                </option>
              ))}
            </Select>
          ) : (
            <p className="pg-item__meta">{tx(lang, 'dvNoDevices')}</p>
          )}
        </Card>

        <Card as="section" className="dvp-card" aria-labelledby="dv-mic-h">
          <h2 className="hm-card__title dvp-h" id="dv-mic-h">
            <IconMic size={20} />
            {tx(lang, 'dvMic')}
          </h2>
          <p className="hm-card__lead">{tx(lang, 'dvSpeak')}</p>
          {/* The starting values below are constant props, so React never rewrites them; the microphone effect updates them in place. */}
          <div ref={meterRef} className="dvp-meter" role="meter" aria-label={tx(lang, 'dvLevel')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={0} data-testid="dv-level" data-heard={heardMic ? '' : undefined}>
            <span ref={meterBarRef} style={{ inlineSize: '0%' }} />
          </div>
          {silent && micOk ? <p className="pj__problem">{tx(lang, 'dvMicSilent')}</p> : null}
          {opts('audioinput').length ? (
            <Select label={tx(lang, 'dvDevice')} value={mic || opts('audioinput')[0]!.deviceId} data-testid="dv-mic-select" onChange={(e) => (writeDevice('audioinput', e.target.value), setMic(e.target.value))}>
              {opts('audioinput').map((d, i) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {label(d, i)}
                </option>
              ))}
            </Select>
          ) : (
            <p className="pg-item__meta">{tx(lang, 'dvNoDevices')}</p>
          )}
        </Card>

        <Card as="section" className="dvp-card" aria-labelledby="dv-spk-h">
          <h2 className="hm-card__title dvp-h" id="dv-spk-h">
            <IconVolume size={20} />
            {tx(lang, 'dvSpeaker')}
          </h2>
          {canPickOutput && opts('audiooutput').length ? (
            <Select label={tx(lang, 'dvDevice')} value={out || opts('audiooutput')[0]!.deviceId} data-testid="dv-out-select" onChange={(e) => (writeDevice('audiooutput', e.target.value), setOut(e.target.value))}>
              {opts('audiooutput').map((d, i) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {label(d, i)}
                </option>
              ))}
            </Select>
          ) : (
            <p className="pg-item__meta">{tx(lang, 'dvNoOutputChoice')}</p>
          )}
          <div className="pg-actions">
            <Button variant="secondary" loading={playing} data-testid="dv-play" onClick={() => void playTone()}>
              {tx(lang, playing ? 'dvPlaying' : 'dvPlay')}
            </Button>
            <Button variant={heard ? 'primary' : 'ghost'} aria-pressed={heard} data-testid="dv-heard" onClick={() => setHeard(true)}>
              {tx(lang, 'dvHeard')}
            </Button>
          </div>
        </Card>

        <Card as="section" className="dvp-card dvp-net" aria-labelledby="dv-net-h">
          <h2 className="hm-card__title dvp-h" id="dv-net-h">
            <IconGlobe size={20} />
            {tx(lang, 'dvNet')}
          </h2>
          <p className="hm-card__lead">{tx(lang, 'dvNetLead')}</p>
          {/* Idle: six "Waiting" rows said nothing and made the card 632px tall on a phone; they appear when the check starts. */}
          {netState !== 'idle' && shownChecks.length ? (
          <ul className="pg-list" data-testid="dv-checks">
            {shownChecks.map((c) => (
              <li key={c.id} className="dvp-check" data-testid={`dv-check-${c.id}`} data-result={checks[c.id]}>
                <span>{tx(lang, c.label)}</span>
                <Badge tone={TONE[checks[c.id]]}>{tx(lang, LABEL[checks[c.id]])}</Badge>
                {details[c.id] && (checks[c.id] === 'fail' || checks[c.id] === 'warn') ? (
                  <ul className="dvp-detail" data-testid={`dv-detail-${c.id}`}>
                    {details[c.id]!.map((m) => (
                      <li key={m}>{m}</li>
                    ))}
                  </ul>
                ) : null}
              </li>
            ))}
          </ul>
          ) : null}
          {netState === 'failed' ? <Alert tone="danger">{tx(lang, 'dvNetFailed')}</Alert> : null}
          {netState === 'done' ? (
            <div role="status" data-testid="dv-net-summary">
              <Alert tone={allGood ? 'success' : 'warning'}>{tx(lang, allGood ? 'dvAllGood' : 'dvSomeIssues')}</Alert>
            </div>
          ) : null}
          <div className="pg-actions">
            <Button variant="secondary" loading={netState === 'running'} data-testid="dv-net-run" onClick={() => void runNetwork()}>
              {tx(lang, netState === 'idle' ? 'dvNetRun' : netState === 'running' ? 'dvNetRunning' : 'dvNetAgain')}
            </Button>
          </div>
        </Card>
      </div>
      <div className="pg-actions dvp-foot">
        <Button variant="primary" size="lg" data-testid="dv-done" onClick={onDone}>
          {tx(lang, 'dvDone')}
        </Button>
      </div>
      <a className="dvp-help" href="/help#guide-devices" target="_blank" rel="noopener">
        {tx(lang, 'asCameraHelp')}
      </a>
    </main>
  );
}
