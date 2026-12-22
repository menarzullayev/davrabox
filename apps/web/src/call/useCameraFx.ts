import { useEffect, useRef, useState } from 'react';
import { Track, type LocalVideoTrack, type Room } from 'livekit-client';
import { t, type Lang } from '../i18n';
import { addCustom, builtInUrl, listCustom, loadFx, removeCustom, saveFx, type BgChoice, type BuiltInBackground, type CamFx } from './effects/backgrounds';
import type { BgMode } from './effects/camera-fx';
import { cameraFxSupport } from './effects/fx-support';
import { pickImageFile } from './effects/BackgroundPicker';

/**
 * Camera effects (virtual background, blur, low light): the choice is remembered on this device and re-applied to every new
 * camera track. They run in the browser (MediaPipe segmentation, our own origin); low light is a GPU pass. See call/effects.
 */
export function useCameraFx(room: Room | null, cam: boolean, lang: Lang, fail: (message: string) => void) {
  const [fx, setFxState] = useState<CamFx>(loadFx);
  const [bgOpen, setBgOpen] = useState(false);
  const [customs, setCustoms] = useState<Array<{ id: string; url: string }>>([]);
  const [support] = useState(cameraFxSupport); // probed once (it creates a throw-away WebGL context)
  // Every object URL made here and not yet revoked: the ones dropped are revoked at once, the rest when the call screen goes.
  const urls = useRef(new Map<string, string>());
  const revoke = (keep: (id: string) => boolean) =>
    urls.current.forEach((url, id) => {
      if (keep(id)) return;
      URL.revokeObjectURL(url);
      urls.current.delete(id);
    });

  // The person's own background images: decoded once from this browser's storage into object URLs (never uploaded).
  useEffect(() => {
    let stop = false;
    void listCustom().then((list) => {
      if (stop) return;
      const made = list.map((c) => ({ id: c.id, url: URL.createObjectURL(c.blob) }));
      made.forEach((c) => urls.current.set(c.id, c.url));
      setCustoms(made);
    });
    const held = urls.current;
    return () => {
      stop = true;
      held.forEach((u) => URL.revokeObjectURL(u));
      held.clear();
    };
  }, []);

  // Applies the effects to the live camera track whenever the choice, the camera or the connection changes.
  useEffect(() => {
    if (!room || !cam) return;
    const track = room.localParticipant.getTrackPublication(Track.Source.Camera)?.videoTrack as LocalVideoTrack | undefined;
    if (!track) return;
    const bg: BgMode =
      fx.bg === 'blur'
        ? { kind: 'blur' }
        : fx.bg.startsWith('img:')
          ? { kind: 'image', url: builtInUrl(fx.bg.slice(4) as BuiltInBackground) }
          : fx.bg.startsWith('custom:')
            ? (() => {
                const c = customs.find((x) => `custom:${x.id}` === fx.bg);
                return c ? ({ kind: 'image', url: c.url } as const) : ({ kind: 'none' } as const);
              })()
            : { kind: 'none' };
    const wanted = { bg: support.background ? bg : ({ kind: 'none' } as const), lowLight: fx.lowLight && support.lowLight };
    // The effects code (track processors, MediaPipe) is a chunk of its own, loaded the first time an effect is on.
    const needed = wanted.bg.kind !== 'none' || wanted.lowLight;
    const run = needed || track.getProcessor() ? import('./effects/camera-fx').then((m) => m.applyCameraFx(track, wanted)) : Promise.resolve();
    run.catch(() => {
      fail(t(lang, 'errBlur'));
      setFxState((f) => ({ ...f, bg: 'none' }));
    });
  }, [room, cam, fx, customs, support, lang, fail]);

  const setFx = (next: CamFx) => {
    setFxState(next);
    saveFx(next);
  };
  const chooseBg = (bg: BgChoice) => {
    if (bg !== 'none' && !support.background) {
      fail(t(lang, 'errBlur'));
      return;
    }
    setFx({ ...fx, bg });
  };
  return {
    fx,
    support,
    bgOpen,
    openBackground: () => setBgOpen(true),
    closeBackground: () => setBgOpen(false),
    customs,
    chooseBg,
    toggleBlur: () => chooseBg(fx.bg === 'blur' ? 'none' : 'blur'),
    toggleLowLight: () => setFx({ ...fx, lowLight: !fx.lowLight }),
    uploadBg: async () => {
      const file = await pickImageFile();
      if (!file) return;
      try {
        const c = await addCustom(file);
        const url = URL.createObjectURL(c.blob);
        const kept = await listCustom();
        revoke((id) => id === c.id || kept.some((k) => k.id === id)); // the oldest may have made room for this one
        const old = urls.current.get(c.id);
        if (old) URL.revokeObjectURL(old);
        urls.current.set(c.id, url);
        setCustoms((list) => [...list.filter((x) => x.id !== c.id && kept.some((k) => k.id === x.id)), { id: c.id, url }]);
        chooseBg(`custom:${c.id}`);
      } catch {
        fail(t(lang, 'fxErrImage'));
      }
    },
    dropCustom: async (id: string) => {
      await removeCustom(id).catch(() => undefined);
      setCustoms((list) => list.filter((x) => x.id !== id));
      revoke((x) => x !== id);
      if (fx.bg === `custom:${id}`) setFx({ ...fx, bg: 'none' });
    },
  };
}
