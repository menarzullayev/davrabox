import { useEffect, useId, useState } from 'react';
import { desktopShell } from '../platform/capacitor';
import { t, type Lang } from '../i18n';
import { Button, Dialog, IconGlobe, IconMonitor, IconWarning, Switch } from '../ui';

export type ShareChoice = 'browser' | 'window' | 'monitor';

/**
 * Asked before the browser's own picker: a tab or one window is the safe default (incoming Telegram and other
 * notifications are never in the picture); the entire screen is still possible, with the warning said up front.
 */
export function ShareDialog({ lang, open, onClose, onStart, initial = 'browser' }: { lang: Lang; open: boolean; onClose(): void; onStart(c: ShareChoice, motion: boolean, sound?: boolean): void; initial?: ShareChoice }) {
  // The desktop app has no browser tabs, and its only sound is that of the whole computer: asked for separately, off by default.
  const desktop = desktopShell();
  const first: ShareChoice = desktop && initial === 'browser' ? 'window' : initial;
  const [choice, setChoice] = useState<ShareChoice>(first);
  const [sound, setSound] = useState(false);
  const [motion, setMotion] = useState(false);
  const name = useId();
  useEffect(() => {
    if (!open) return;
    setChoice(first);
    setMotion(false);
    setSound(false);
  }, [open, first]);
  const opts: Array<{ id: ShareChoice; title: string; note: string; icon: React.ReactNode; warn?: boolean }> = [
    ...(desktop ? [] : [{ id: 'browser' as const, title: t(lang, 'shTab'), note: t(lang, 'shTabNote'), icon: <IconGlobe size={22} /> }]),
    { id: 'window', title: t(lang, 'shWindow'), note: t(lang, 'shWindowNote'), icon: <IconMonitor size={22} /> },
    { id: 'monitor', title: t(lang, 'shScreen'), note: t(lang, 'shScreenNote'), icon: <IconWarning size={22} />, warn: true },
  ];
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t(lang, 'shTitle')}
      closeLabel={t(lang, 'cancel')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t(lang, 'cancel')}</Button>
          <Button variant="primary" onClick={() => (desktop ? onStart(choice, motion, sound) : onStart(choice, motion))} data-testid="share-start">{t(lang, 'shStart')}</Button>
        </>
      }
    >
      <p className="dv-sharepick__lead">{t(lang, 'shBody')}</p>
      <div className="dv-sharepick" role="radiogroup" aria-label={t(lang, 'shTitle')}>
        {opts.map((o) => (
          <label key={o.id} className="dv-sharepick__opt" data-warn={o.warn ? '' : undefined} data-testid={`share-choice-${o.id}`}>
            <input type="radio" name={name} value={o.id} checked={choice === o.id} onChange={() => setChoice(o.id)} className="dv-sharepick__input" />
            <span className="dv-sharepick__icon" aria-hidden="true">{o.icon}</span>
            <span className="dv-sharepick__text">
              <strong>{o.title}</strong>
              <span>{o.note}</span>
            </span>
          </label>
        ))}
      </div>
      <Switch label={t(lang, 'shMotion')} hint={t(lang, 'shMotionNote')} checked={motion} onChange={(e) => setMotion(e.target.checked)} data-testid="share-motion" />
      {desktop?.platform === 'win32' ? <Switch label={t(lang, 'shSound')} hint={t(lang, 'shSoundNote')} checked={sound} onChange={(e) => setSound(e.target.checked)} data-testid="share-sound" /> : null}
    </Dialog>
  );
}

/**
 * getDisplayMedia options for a choice. For a tab or a window the "Entire screen" option is left out of Chrome's picker
 * (monitorTypeSurfaces), and this tab itself is not offered (it would show the call inside the call).
 */
export function displayMediaOptions(choice: ShareChoice, motion = false, sound = choice === 'browser'): DisplayMediaStreamOptions & Record<string, unknown> {
  return {
    video: { displaySurface: choice, frameRate: { ideal: motion ? 30 : 15, max: 30 } },
    audio: sound,
    selfBrowserSurface: 'exclude',
    surfaceSwitching: 'include',
    systemAudio: 'exclude',
    ...(choice === 'monitor' ? {} : { monitorTypeSurfaces: 'exclude' }),
  };
}
