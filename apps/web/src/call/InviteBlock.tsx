import { useRef, useState } from 'react';
import { t, type Lang } from '../i18n';
import { Button, IconButton, IconLink, IconX } from '../ui';

export interface InviteInfo {
  /** The code as people read it aloud ("764 0668 6468"). */
  code: string;
  /** The meeting's title, for the line that goes with a shared link. */
  title?: string;
  /** The join link as "Copy link" copies it (key and passcode in the fragment when this tab holds them). */
  link(): string;
  /** Copies the join link (with the encryption key after the # in an encrypted meeting); true on success. */
  copyLink(): Promise<boolean>;
  copyCode(): Promise<boolean>;
}

type Done = 'link' | 'fail' | null;

/**
 * "Invite people" inside the call (decision 57, owner request 2026-12-09): the code to read out and one button that copies
 * the link, to paste into Telegram or any chat. Nothing else, so there is no choice to make.
 */
export function InviteBlock({ lang, invite, compact = false }: { lang: Lang; invite: InviteInfo; compact?: boolean }) {
  const [state, setState] = useState<Done>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copy = async () => {
    const ok = await invite.copyLink();
    setState(ok ? 'link' : 'fail');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setState(null), 2500);
  };
  const said = state === 'fail' ? t(lang, 'clInviteFail') : state ? t(lang, 'clInviteCopied') : '';
  return (
    <div className={compact ? 'dv-invite dv-invite--compact' : 'dv-invite'} data-testid="invite">
      <p className="dv-pop__note">
        {t(lang, 'clInviteCode')}: <strong className="dx-tabular" data-testid="invite-code">{invite.code}</strong>
      </p>
      <Button variant="primary" icon={<IconLink size={18} />} fullWidth={!compact} onClick={() => void copy()} data-testid="invite-copy-link">
        {state === 'link' ? t(lang, 'clInviteCopied') : t(lang, 'clInviteCopyLink')}
      </Button>
      <span className="dx-sr-only" role="status" aria-live="polite" data-testid="invite-status">{said}</span>
      {state === 'fail' ? <p className="dv-pop__note" aria-hidden="true">{said}</p> : null}
    </div>
  );
}

/**
 * "Your meeting has started" (owner request 2026-12-09): while the person who started the meeting is alone in it, a slim
 * row above the stage (never over the video) offers the link; it goes away when someone arrives, or when closed.
 */
export function ReadyCard({ lang, invite, onClose }: { lang: Lang; invite: InviteInfo; onClose: () => void }) {
  return (
    <section className="dv-ready" aria-labelledby="dv-ready-h" data-testid="ready-card">
      <div className="dv-ready__text">
        <h2 id="dv-ready-h" className="dv-ready__title">{t(lang, 'clReadyTitle')}</h2>
        <p className="dv-ready__lead">{t(lang, 'clReadyLead')}</p>
      </div>
      <InviteBlock lang={lang} invite={invite} compact />
      <IconButton label={t(lang, 'uiClose')} icon={<IconX size={16} />} onClick={onClose} data-testid="ready-close" />
    </section>
  );
}
