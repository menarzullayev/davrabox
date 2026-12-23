import { useEffect, useState } from 'react';
import { t, type Key, type Lang } from '../i18n';
import { MANIFEST_URL, parseManifest } from '../landing/downloads';
import { Alert, ButtonLink, IconDownload } from '../ui';
import type { CheckinDevice } from './location';

const TEXT: Record<Exclude<CheckinDevice, 'ready'>, Key> = { computer: 'chkOnlyComputer', android: 'chkOnlyAndroid', iphone: 'chkOnlyIphone', update: 'chkOnlyUpdate' };

/** Where check-in does not work: why, and what to do here. An Android phone gets the app itself. */
export function AppOnlyNotice({ device, lang }: { device: Exclude<CheckinDevice, 'ready'>; lang: Lang }) {
  const [apk, setApk] = useState<string | null>(null);
  useEffect(() => {
    if (device !== 'android') return;
    let live = true;
    fetch(MANIFEST_URL)
      .then((r) => (r.ok ? r.json() : null))
      .then((m) => live && setApk(parseManifest(m).find((i) => i.platform === 'android')?.url ?? null))
      .catch(() => undefined); // no list of builds: the text alone still says what to do
    return () => {
      live = false;
    };
  }, [device]);
  return (
    <Alert tone="info">
      <span className="chk-problem" data-testid="chk-app-only" data-device={device}>
        <span>{t(lang, TEXT[device])}</span>
        {apk && (
          <ButtonLink href={apk} download variant="primary" icon={<IconDownload size={18} />} data-testid="chk-get-app">
            {t(lang, 'chkGetApp')}
          </ButtonLink>
        )}
      </span>
    </Alert>
  );
}
