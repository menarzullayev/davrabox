import { useEffect, useState } from 'react';
import { tx } from '../home/text';
import type { Lang } from '../i18n';
import { t } from '../i18n';
import { Button, Dialog, IconCheck, IconCopy, IconMail } from '../ui';
import { ButtonLink } from '../ui/ButtonLink';
import { CONTACT_EMAIL } from './contact';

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
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const on = (e: MouseEvent) => {
      const s = contactSubject(e.target);
      if (s === null) return;
      e.preventDefault();
      setCopied(false);
      setSubject(s);
    };
    document.addEventListener('click', on);
    return () => document.removeEventListener('click', on);
  }, []);
  const about = subject ? `&su=${encodeURIComponent(subject)}` : '';
  return (
    <Dialog open={subject !== null} onClose={() => setSubject(null)} title={tx(lang, 'lnCtTitle')} closeLabel={t(lang, 'uiClose')}>
      <div className="ct" data-testid="contact-dialog">
        <p className="ct__mail">{CONTACT_EMAIL}</p>
        <Button
          variant="primary"
          fullWidth
          icon={copied ? <IconCheck size={18} /> : <IconCopy size={18} />}
          data-testid="contact-copy"
          onClick={() => void navigator.clipboard?.writeText(CONTACT_EMAIL).then(() => setCopied(true), () => undefined)}
        >
          {tx(lang, copied ? 'lnCtCopied' : 'lnCtCopy')}
        </Button>
        <ButtonLink variant="secondary" fullWidth href={`https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(CONTACT_EMAIL)}${about}`} target="_blank" rel="noopener noreferrer" data-testid="contact-gmail">
          {tx(lang, 'lnCtGmail')}
        </ButtonLink>
        <ButtonLink variant="ghost" fullWidth icon={<IconMail size={18} />} href={`mailto:${CONTACT_EMAIL}${subject ? `?subject=${encodeURIComponent(subject)}` : ''}`} data-mail-app="">
          {tx(lang, 'lnCtApp')}
        </ButtonLink>
      </div>
    </Dialog>
  );
}
