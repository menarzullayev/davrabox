import { useEffect, useState, type ReactNode } from 'react';
import { tx } from '../../home/text';
import type { Key, Lang } from '../../i18n';
import {
  Button, IconCheck, IconCopy, IconDownload, IconGlobe, IconMonitor, IconSmartphone, IconWarning,
  type IconComponent,
} from '../../ui';
import { ButtonLink } from '../../ui/ButtonLink';
import { CONTACT_EMAIL } from './Footer';
import { MANIFEST_URL, parseManifest, sizeMb, type DownloadItem, type Platform } from '../downloads';

interface Props {
  lang: Lang;
}

function Head({ id, title, lead }: { id: string; title: ReactNode; lead?: ReactNode }) {
  return (
    <div className="ln-head">
      <h2 className="ln-h2" id={id}>
        {title}
      </h2>
      {lead ? <p className="ln-lead">{lead}</p> : null}
    </div>
  );
}

const mailto = (lang: Lang, plan: string) => `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(`${tx(lang, 'lnPriceMailSubject')}: ${plan}`)}`;

/** Trial limits are the real ones from the code (apps/api/src/signup/limits.ts TRIAL, files/policy.ts); paid plans list features only. */
export function Pricing({ lang }: Props) {
  const plans = [
    { id: 'trial', name: tx(lang, 'lnPriceTrialName'), price: tx(lang, 'lnPriceTrialPrice'), note: tx(lang, 'lnPriceTrialNote'), items: [1, 2, 3, 4, 5].map((n) => tx(lang, `lnPriceTrial${n}` as Key)), cta: <ButtonLink href="/signup" variant="primary">{tx(lang, 'lnStartFree')}</ButtonLink> },
    { id: 'business', name: tx(lang, 'lnPriceBizName'), price: tx(lang, 'lnPriceAgreed'), note: tx(lang, 'lnPriceBizNote'), items: [1, 2, 3, 4, 5].map((n) => tx(lang, `lnPriceBiz${n}` as Key)), cta: <ButtonLink href={mailto(lang, tx(lang, 'lnPriceBizName'))} data-org-request="business" variant="secondary">{tx(lang, 'lnPriceContact')}</ButtonLink> },
    { id: 'enterprise', name: tx(lang, 'lnPriceEntName'), price: tx(lang, 'lnPriceAgreed'), note: tx(lang, 'lnPriceEntNote'), items: [1, 2, 3, 4, 5].map((n) => tx(lang, `lnPriceEnt${n}` as Key)), cta: <ButtonLink href={mailto(lang, tx(lang, 'lnPriceEntName'))} data-org-request="enterprise" variant="secondary">{tx(lang, 'lnPriceContact')}</ButtonLink> },
  ];
  return (
    <section className="ln-section" id="pricing" aria-labelledby="ln-price-h">
      <Head id="ln-price-h" title={tx(lang, 'lnPriceTitle')} lead={tx(lang, 'lnPriceLead')} />
      <ul className="ln-plans">
        {plans.map((p) => (
          <li key={p.id} className="ln-tile ln-plan" data-plan={p.id} data-testid="plan">
            <h3 className="ln-plan__name">{p.name}</h3>
            <p className="ln-plan__price">{p.price}</p>
            <p className="ln-plan__note">{p.note}</p>
            <ul className="ln-plan__list">
              {p.items.map((it) => (
                <li key={it}>
                  <IconCheck size={18} className="ln-plan__tick" />
                  <span>{it}</span>
                </li>
              ))}
            </ul>
            <div className="ln-plan__cta">{p.cta}</div>
          </li>
        ))}
      </ul>
      <p className="ln-plan__limits">{tx(lang, 'lnPriceLimits')}</p>
    </section>
  );
}

function CopySha({ lang, sha }: { lang: Lang; sha: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      variant="ghost"
      size="sm"
      icon={done ? <IconCheck size={16} /> : <IconCopy size={16} />}
      onClick={() => {
        void navigator.clipboard?.writeText(sha).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 2000);
        }, () => undefined);
      }}
    >
      {tx(lang, done ? 'lnDlCopied' : 'lnDlCopy')}
    </Button>
  );
}

const PLATFORM: Record<Platform, { icon: IconComponent; title: Key; desc: Key }> = {
  android: { icon: IconSmartphone, title: 'lnDlAndroidT', desc: 'lnDlAndroidD' },
  windows: { icon: IconMonitor, title: 'lnDlWindowsT', desc: 'lnDlWindowsD' },
};

function AppCard({ lang, platform, item, state }: { lang: Lang; platform: Platform; item: DownloadItem | undefined; state: 'loading' | 'ready' }) {
  const P = PLATFORM[platform];
  return (
    <li className="ln-tile ln-app" data-testid={`download-${platform}`}>
      <span className="ln-tile__icon">
        <P.icon size={22} />
      </span>
      <h3 className="ln-tile__title">
        {tx(lang, P.title)} <span className="ln-soon ln-beta">{tx(lang, 'lnDlBeta')}</span>
      </h3>
      <p className="ln-tile__text">{tx(lang, P.desc)}</p>
      {item ? (
        <>
          <ButtonLink href={item.url} variant="primary" download={item.file} iconEnd={<IconDownload size={18} />} data-testid={`download-link-${platform}`}>
            {tx(lang, 'lnDlButton')}
          </ButtonLink>
          <p className="ln-app__meta">
            {[item.version ? tx(lang, 'lnDlVersion', { v: item.version }) : null, tx(lang, 'lnDlSize', { size: sizeMb(item.size, lang) })].filter(Boolean).join(' · ')}
          </p>
          <details className="ln-app__sha">
            <summary className="ln-app__sha-label">{tx(lang, 'lnDlSha')}</summary>
            <code className="ln-app__sha-value" data-testid={`sha-${platform}`}>
              {item.sha256}
            </code>
            <CopySha lang={lang} sha={item.sha256} />
          </details>
        </>
      ) : (
        <p className="ln-app__none" role="status">
          {tx(lang, state === 'loading' ? 'lnDlLoading' : 'lnDlUnavailable')}
        </p>
      )}
    </li>
  );
}

export function Downloads({ lang, fetchManifest = defaultFetch }: Props & { fetchManifest?: () => Promise<unknown> }) {
  const [state, setState] = useState<{ status: 'loading' | 'ready'; items: DownloadItem[] }>({ status: 'loading', items: [] });
  useEffect(() => {
    let live = true;
    fetchManifest().then(
      (raw) => live && setState({ status: 'ready', items: parseManifest(raw) }),
      () => live && setState({ status: 'ready', items: [] }),
    );
    return () => {
      live = false;
    };
  }, [fetchManifest]);
  const byPlatform = (p: Platform) => state.items.find((i) => i.platform === p);
  return (
    <section className="ln-section" id="download" aria-labelledby="ln-dl-h">
      <Head id="ln-dl-h" title={tx(lang, 'lnDlTitle')} lead={tx(lang, 'lnDlLead')} />
      <ul className="ln-grid ln-grid--three">
        <li className="ln-tile ln-app" data-testid="download-browser">
          <span className="ln-tile__icon">
            <IconGlobe size={22} />
          </span>
          <h3 className="ln-tile__title">{tx(lang, 'lnDlBrowserT')}</h3>
          <p className="ln-tile__text">{tx(lang, 'lnDlBrowserD')}</p>
          <ButtonLink href="/app" variant="secondary">
            {tx(lang, 'lnDlBrowserCta')}
          </ButtonLink>
        </li>
        <AppCard lang={lang} platform="android" item={byPlatform('android')} state={state.status} />
        <AppCard lang={lang} platform="windows" item={byPlatform('windows')} state={state.status} />
      </ul>
      <p className="ln-dl-warn" role="note" data-testid="beta-warning">
        <IconWarning size={18} className="ln-dl-warn__icon" />
        <span>
          {tx(lang, 'lnDlWarn')} <a href="/help#guide-android-install">{tx(lang, 'lnDlGuide')}</a> · <a href="/help#faq-checksum">{tx(lang, 'lnDlVerify')}</a>
        </span>
      </p>
    </section>
  );
}

async function defaultFetch(): Promise<unknown> {
  const r = await fetch(MANIFEST_URL, { cache: 'no-cache', credentials: 'omit' });
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
}
