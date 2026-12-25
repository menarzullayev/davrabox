import { useEffect, useRef, useState } from 'react';
import type { Lang } from '../i18n';
import { Button, Checkbox, IconRefresh, Switch } from '../ui';
import { mediaErrorText } from '../platform/capacitor';
import { idealDevice, writeDevice } from '../call/device-choice';
import { nextCameraId, readMirror, shouldMirror, writeMirror } from '../platform/camera';
import { holdUpdates } from '../platform/update-check';
import { tx } from './text';

export interface MediaChoice {
  mic: boolean;
  cam: boolean;
}

/** The "do not show this again" choice, kept in this browser only. */
export const SKIP_PREJOIN_KEY = 'skipPreJoin';
export function readSkipPreJoin(): boolean {
  try {
    return localStorage.getItem(SKIP_PREJOIN_KEY) === '1';
  } catch {
    return false;
  }
}
export function writeSkipPreJoin(on: boolean): void {
  try {
    if (on) localStorage.setItem(SKIP_PREJOIN_KEY, '1');
    else localStorage.removeItem(SKIP_PREJOIN_KEY);
  } catch {
    /* storage unavailable: the choice lasts for this visit only */
  }
}

/** What the person left switched on or off last time on this device (decision 42); the first time both are on. */
export const MEDIA_CHOICE_KEY = 'preJoinMedia';
export function readMediaChoice(): MediaChoice {
  try {
    const v = JSON.parse(localStorage.getItem(MEDIA_CHOICE_KEY) ?? 'null') as { mic?: unknown; cam?: unknown } | null;
    return { mic: typeof v?.mic === 'boolean' ? v.mic : true, cam: typeof v?.cam === 'boolean' ? v.cam : true };
  } catch {
    return { mic: true, cam: true };
  }
}
function writeMediaChoice(c: MediaChoice): void {
  try {
    localStorage.setItem(MEDIA_CHOICE_KEY, JSON.stringify(c));
  } catch {
    /* storage unavailable: the choice lasts for this visit only */
  }
}

/** Opens the camera and microphone for the preview; each one separately, so a missing microphone does not hide the camera. */
async function openPreview(): Promise<{ stream: MediaStream | null; failed: boolean; error?: unknown }> {
  if (!navigator.mediaDevices?.getUserMedia) return { stream: null, failed: true };
  // The devices picked last time, as the call will open them.
  const wish = (kind: 'videoinput' | 'audioinput') => {
    const c = idealDevice(kind);
    return c.deviceId ? c : true;
  };
  const video = wish('videoinput');
  const audio = wish('audioinput');
  try {
    return { stream: await navigator.mediaDevices.getUserMedia({ video, audio }), failed: false };
  } catch {
    /* try them one by one below */
  }
  const tracks: MediaStreamTrack[] = [];
  let error: unknown;
  for (const c of [{ video }, { audio }]) {
    try {
      tracks.push(...(await navigator.mediaDevices.getUserMedia(c)).getTracks());
    } catch (e) {
      error = e; // kept so the message can say "not found" or "busy" instead of always "denied"
    }
  }
  return tracks.length ? { stream: new MediaStream(tracks), failed: false } : { stream: null, failed: true, error };
}

/**
 * Shown between "admitted" and the call itself, for members and guests alike: the person sees their own camera, chooses
 * whether the microphone and camera start on, and joins. The preview tracks are released before the call opens its own.
 */
export function PreJoin({ lang, title, onJoin, onCancel, mode = 'join' }: { lang: Lang; title: string; onJoin: (m: MediaChoice) => void; onCancel: () => void; mode?: 'join' | 'test' }) {
  const test = mode === 'test'; // the home "Get started" device check: same preview, no meeting behind it
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [mic, setMic] = useState(() => (test ? true : readMediaChoice().mic));
  const [cam, setCam] = useState(() => (test ? true : readMediaChoice().cam));
  // Only a switch the person touched is remembered: a camera that is missing or refused is not their choice.
  const choose = (next: Partial<MediaChoice>) => {
    if (!test) writeMediaChoice({ mic, cam, ...next });
  };
  const [hasMic, setHasMic] = useState(false);
  const [hasCam, setHasCam] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [mirror, setMirror] = useState(readMirror);
  const [facing, setFacing] = useState<string | undefined>(undefined);
  const [cameras, setCameras] = useState<string[]>([]);
  const [flipping, setFlipping] = useState(false);
  const [opening, setOpening] = useState(true); // until the devices have answered: the switches show the person's choice, not a false "off" (decision 45)
  const camId = useRef<string | undefined>(undefined);
  const [skip, setSkip] = useState(readSkipPreJoin());
  /** Bumped by "Try again" after a camera or microphone problem: the preview asks for the devices once more. */
  const [attempt, setAttempt] = useState(0);
  useEffect(() => holdUpdates(), []);

  useEffect(() => {
    let stopped = false;
    setOpening(true);
    setProblem(null);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    void openPreview().then(({ stream, failed, error }) => {
      if (stopped) {
        stream?.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      setOpening(false);
      setHasMic((stream?.getAudioTracks().length ?? 0) > 0);
      setHasCam((stream?.getVideoTracks().length ?? 0) > 0);
      if (failed) {
        setProblem(mediaErrorText(lang, undefined, error));
        setMic(false);
        setCam(false);
      } else if (attempt > 0) {
        // Back after a fix: the person's own choice comes back (it was switched off only because nothing worked).
        const c = readMediaChoice();
        setMic(c.mic);
        setCam(c.cam);
      }
      if (videoRef.current && stream) videoRef.current.srcObject = stream;
      const vt = stream?.getVideoTracks()[0];
      camId.current = vt?.getSettings?.().deviceId;
      setFacing(vt?.getSettings?.().facingMode);
      // Labels and ids appear once permission is given: list the cameras only now (for "Flip camera").
      void navigator.mediaDevices?.enumerateDevices?.().then((all) => !stopped && setCameras(all.filter((d) => d.kind === 'videoinput' && d.deviceId).map((d) => d.deviceId)));
    });
    return () => {
      stopped = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  useEffect(() => {
    streamRef.current?.getVideoTracks().forEach((t) => (t.enabled = cam));
    streamRef.current?.getAudioTracks().forEach((t) => (t.enabled = mic));
  }, [cam, mic, hasCam, hasMic]);

  /** Puts a camera track into the preview next to the microphone track the person already has. */
  const adopt = (v: MediaStreamTrack) => {
    v.enabled = cam;
    const next = new MediaStream([...(streamRef.current?.getAudioTracks() ?? []), v]);
    streamRef.current = next;
    camId.current = v.getSettings?.().deviceId ?? camId.current;
    setFacing(v.getSettings?.().facingMode);
    setHasCam(true);
    if (videoRef.current) videoRef.current.srcObject = next;
  };

  /** Next camera. A phone opens one camera at a time, so the old one is released BEFORE the new one is requested (as in the device check); if the new one fails the old one is reopened. */
  const flip = async () => {
    const target = nextCameraId(cameras, camId.current ?? cameras[0] ?? '');
    if (!target || flipping || !navigator.mediaDevices?.getUserMedia) return;
    setFlipping(true);
    const previous = camId.current;
    streamRef.current?.getVideoTracks().forEach((t) => t.stop());
    try {
      adopt((await navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: target } } })).getVideoTracks()[0]!);
      writeDevice('videoinput', target); // the call opens the camera chosen here
    } catch {
      try {
        adopt((await navigator.mediaDevices.getUserMedia({ video: previous ? { deviceId: { exact: previous } } : true })).getVideoTracks()[0]!);
      } catch {
        setHasCam(false);
      }
    } finally {
      setFlipping(false);
    }
  };

  const join = () => {
    if (!test) writeSkipPreJoin(skip);
    streamRef.current?.getTracks().forEach((t) => t.stop()); // release the devices before the call asks for them
    streamRef.current = null;
    // Pressed before the devices answered: the switches show the choice, so that is what the call gets (it says so itself if a device fails).
    onJoin({ mic: mic && (hasMic || opening), cam: cam && (hasCam || opening) });
  };

  return (
    <main className="hm-center pj" data-testid="prejoin" data-mode={mode} data-picture={opening || (cam && hasCam) ? '' : undefined}>
      <h1 className="pj__title">{tx(lang, test ? 'obDeviceTestTitle' : 'hPreTitle')}</h1>
      <p className="pj__meeting">{title}</p>
      <div className="pj__preview">
        <video ref={videoRef} autoPlay muted playsInline className={cam && hasCam ? 'pj__video' : 'pj__video pj__video--off'} data-mirror={shouldMirror(facing, mirror) ? '' : undefined} data-testid="prejoin-video" />
        {opening ? <p className="pj__off" role="status">{tx(lang, 'hPreStarting')}</p> : !(cam && hasCam) ? <p className="pj__off">{tx(lang, 'hPreCamOff')}</p> : null}
      </div>
      {problem ? (
        <div className="pj__problem" role="alert">
          <p>{problem}</p>
          <Button variant="secondary" size="sm" icon={<IconRefresh size={16} />} onClick={() => setAttempt((n) => n + 1)} data-testid="prejoin-retry">
            {tx(lang, 'hRetry')}
          </Button>
        </div>
      ) : null}
      <div className="pj__toggles">
        <Switch label={tx(lang, 'hPreMic')} checked={mic && (hasMic || opening)} disabled={opening || !hasMic} data-testid="prejoin-mic" onChange={(e) => {
          setMic(e.target.checked);
          choose({ mic: e.target.checked });
        }} />
        <Switch label={tx(lang, 'hPreCam')} checked={cam && (hasCam || opening)} disabled={opening || !hasCam} data-testid="prejoin-cam" onChange={(e) => {
          setCam(e.target.checked);
          choose({ cam: e.target.checked });
        }} />
        {hasCam ? (
          <Switch
            label={tx(lang, 'hPreMirror')}
            aria-label={tx(lang, 'dvMirror')}
            checked={mirror}
            disabled={facing === 'environment'}
            data-testid="prejoin-mirror"
            onChange={(e) => {
              setMirror(e.target.checked);
              writeMirror(e.target.checked);
            }}
          />
        ) : null}
        {cameras.length > 1 ? (
          <Button variant="secondary" size="sm" icon={<IconRefresh size={18} />} loading={flipping} aria-label={tx(lang, 'dvFlip')} data-testid="prejoin-flip" onClick={() => void flip()}>
            {tx(lang, 'hPreFlip')}
          </Button>
        ) : null}
      </div>
      {/* Checkbox puts className on the input itself, so the layout class sits on a wrapper. */}
      {!test ? (
        <div className="pj__skip">
          <Checkbox label={tx(lang, 'hPreSkip')} checked={skip} data-testid="prejoin-skip" onChange={(e) => setSkip(e.target.checked)} />
        </div>
      ) : null}
      <div className="pj__actions">
        <Button variant="primary" size="lg" fullWidth onClick={join} data-testid="prejoin-join">
          {tx(lang, test ? 'obDeviceTestDone' : 'hPreJoin')}
        </Button>
        <Button variant="ghost" size="md" fullWidth onClick={onCancel} data-testid="prejoin-cancel">
          {tx(lang, 'cancel')}
        </Button>
      </div>
      {/* Decision 5e: no assistant in the call path, only a small link to the help page for device problems. */}
      <a className="pj__help" href="/help#guide-devices" target="_blank" rel="noopener" data-testid="prejoin-help">
        {tx(lang, 'asCameraHelp')}
      </a>
    </main>
  );
}
