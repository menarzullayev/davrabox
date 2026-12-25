// The Android app is given out on the site, not in a store, so nothing tells people about a new one. This compares the build of the
// installed app with the one on offer. A chunk of its own: only the Android app loads it.
import { useEffect, useState } from 'react';
import type { Lang } from '../i18n';
import { MANIFEST_URL, parseManifest } from '../landing/downloads';
import { Alert, ButtonLink } from '../ui';

const T = {
  uz: { text: 'SamMeet ilovasining yangi versiyasi bor.', get: 'Yuklab olish', close: 'Yopish' },
  ru: { text: 'Вышла новая версия приложения SamMeet.', get: 'Скачать', close: 'Закрыть' },
  en: { text: 'A new version of the SamMeet app is available.', get: 'Download', close: 'Close' },
} satisfies Record<Lang, object>;
const SEEN = 'davra.appUpdate';

interface Shell {
  Capacitor?: { Plugins?: { App?: { getInfo?: () => Promise<{ build?: string }> } } };
}

/** The address of a newer app than the installed one; null when there is none, or it cannot be told (a list without build numbers). */
export async function newerApp(win: Shell = window as unknown as Shell, get: typeof fetch = fetch): Promise<{ build: number; url: string } | null> {
  try {
    const mine = Number((await win.Capacitor?.Plugins?.App?.getInfo?.())?.build);
    const raw = (await (await get(MANIFEST_URL)).json()) as { items?: Array<{ platform?: unknown; build?: unknown }> };
    const build = Number(raw.items?.find((i) => i.platform === 'android')?.build);
    const item = parseManifest(raw).find((i) => i.platform === 'android');
    return item && mine > 0 && build > mine ? { build, url: item.url } : null;
  } catch {
    return null;
  }
}

export default function AppUpdate({ lang }: { lang: Lang }) {
  const [found, setFound] = useState<{ build: number; url: string } | null>(null);
  useEffect(() => {
    void newerApp().then((n) => n && localStorage.getItem(SEEN) !== String(n.build) && setFound(n));
  }, []);
  if (!found) return null;
  const close = () => {
    localStorage.setItem(SEEN, String(found.build)); // said once per version
    setFound(null);
  };
  return (
    <Alert tone="info" onDismiss={close} dismissLabel={T[lang].close}>
      <span className="chk-problem" data-testid="app-update">
        <span>{T[lang].text}</span>
        {/* A WebView cannot download: the www name is not the app's own host, so the shell gives it to the phone's browser. */}
        <ButtonLink variant="secondary" size="sm" href={`https://www.${location.host}${found.url}`}>{T[lang].get}</ButtonLink>
      </span>
    </Alert>
  );
}
