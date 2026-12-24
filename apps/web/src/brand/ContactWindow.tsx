import { useState } from 'react';
import { tx } from '../home/text';
import { t, type Lang } from '../i18n';
import { Button, Dialog, IconCheck, IconCopy, IconMail } from '../ui';
import { ButtonLink } from '../ui/ButtonLink';
import { CONTACT_EMAIL } from './contact';

/** The window itself: a chunk of its own, loaded on the first click on a contact link (ContactDialog.tsx). */
export default function ContactWindow({ lang, subject, onClose }: { lang: Lang; subject: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const about = subject ? `&su=${encodeURIComponent(subject)}` : '';
  return (
    <Dialog open onClose={onClose} title={tx(lang, 'lnCtTitle')} closeLabel={t(lang, 'uiClose')}>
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
