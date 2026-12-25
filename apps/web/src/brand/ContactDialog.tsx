import { Suspense, lazy, useEffect, useState } from 'react';
import type { Lang } from '../i18n';
import { CONTACT_EMAIL } from './contact';

const ContactWindow = lazy(() => import('./ContactWindow'));
const OrgRequestWindow = lazy(() => import('../landing/OrgRequestWindow'));

/** The subject of a click on one of our own mail links; null for any other click. */
export function contactSubject(target: EventTarget | null): string | null {
  const a = (target as Element | null)?.closest?.('a[href^="mailto:"]:not([data-mail-app])');
  const href = a?.getAttribute('href') ?? '';
  if (!href.startsWith(`mailto:${CONTACT_EMAIL}`)) return null;
  return new URLSearchParams(href.split('?')[1] ?? '').get('subject') ?? '';
}

/**
 * "Contact us": the address with a copy button, Gmail, or the computer's mail program. A bare mailto link opened Windows'
 * "Select an app" window on a computer without a mail program (owner, 2026-12-24). The links stay ordinary mailto links; this
 * catches their clicks for the page it stands on.
 */
export function ContactDialog({ lang }: { lang: Lang }) {
  const [subject, setSubject] = useState<string | null>(null);
  // A link with data-org-request ("Contact us" of the organisation plans) opens the short request form instead of the address.
  const [request, setRequest] = useState<string | null>(null);
  useEffect(() => {
    const on = (e: MouseEvent) => {
      const s = contactSubject(e.target);
      if (s === null) return;
      e.preventDefault();
      setSubject(s);
      setRequest((e.target as Element).closest('a')?.getAttribute('data-org-request') ?? null);
    };
    document.addEventListener('click', on);
    return () => document.removeEventListener('click', on);
  }, []);
  return subject === null ? null : (
    <Suspense fallback={null}>
      {request === null ? (
        <ContactWindow lang={lang} subject={subject} onClose={() => setSubject(null)} />
      ) : (
        <OrgRequestWindow lang={lang} plan={request === 'business' || request === 'enterprise' ? request : undefined} subject={subject} onClose={() => setSubject(null)} />
      )}
    </Suspense>
  );
}
