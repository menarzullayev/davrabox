import { useRef, useState } from 'react';
import { t, type Lang } from '../i18n';
import { telegramShareUrl } from '../home/copyLink';
import { Button, IconButton, IconCopy, IconLink, IconSend, IconX } from '../ui';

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

type Done = 'link' | 'code' | 'fail' | null;

/**
 * "Invite people" inside the call (decision 57, owner request 2026-12-09): copy the link, send it to Telegram, or use the
 * phone's own share sheet; the code to read out; no need to leave the meeting.
 */
export function InviteBlock({ lang, invite, compact = false }: { lang: Lang; invite: InviteInfo; compact?: boolean }) {
  const [state, setState] = useState<Done>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = (v: Done) => {
    setState(v);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setState(null), 2500);
  };
  const run = async (kind: 'link' | 'code') => {
    const ok = await (kind === 'link' ? invite.copyLink() : invite.copyCode());
    show(ok ? kind : 'fail');
  };
  const text = invite.title ? `${t(lang, 'clInviteText')}: ${invite.title}` : t(lang, 'clInviteText');
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const share = async () => {
    try {
      await navigator.share({ title: invite.title ?? 'DavraBox', text, url: invite.link() });
    } catch {
      /* closed by the person, or not allowed here: nothing to say */
    }
  };
  return (
    <div className={compact ? 'dv-invite dv-invite--compact' : 'dv-invite'} data-testid="invite">
      <p className="dv-pop__note">
        {t(lang, 'clInviteCode')}: <strong className="dx-tabular" data-testid="invite-code">{invite.code}</strong>
      </p>
      <Button variant="primary" icon={<IconLink size={18} />} fullWidth onClick={() => void run('link')} data-testid="invite-copy-link">
        {t(lang, 'clInviteCopyLink')}
      </Button>
      {/* The link is built on the press: an encrypted meeting's key never sits in the page (no href with it). */}
      <Button variant="secondary" icon={<IconSend size={18} />} fullWidth onClick={() => window.open(telegramShareUrl(invite.link(), text), '_blank', 'noopener,noreferrer')} data-testid="invite-telegram">
        {t(lang, 'clInviteTelegram')}
      </Button>
      {canShare ? (
        <Button variant="secondary" fullWidth onClick={() => void share()} data-testid="invite-share">
          {t(lang, 'clInviteShare')}
        </Button>
      ) : null}
      {compact ? null : (
        <Button variant="ghost" icon={<IconCopy size={18} />} fullWidth onClick={() => void run('code')} data-testid="invite-copy-code">
          {t(lang, 'clInviteCopyCode')}
        </Button>
      )}
      <span className="dx-sr-only" role="status" aria-live="polite" data-testid="invite-status">
        {state === 'fail' ? t(lang, 'clInviteFail') : state ? t(lang, 'clInviteCopied') : ''}
      </span>
      {state ? <p className="dv-pop__note" aria-hidden="true">{state === 'fail' ? t(lang, 'clInviteFail') : t(lang, 'clInviteCopied')}</p> : null}
    </div>
  );
}

/**
 * "Your meeting is ready" (owner request 2026-12-09): while the person who started the meeting is alone in it, the invite
 * waits on screen so the link can go to colleagues at once; it goes away by itself when someone arrives, or when closed.
 */
export function ReadyCard({ lang, invite, onClose }: { lang: Lang; invite: InviteInfo; onClose: () => void }) {
  return (
    <section className="dv-ready" aria-labelledby="dv-ready-h" data-testid="ready-card">
      <div className="dv-ready__head">
        <h2 id="dv-ready-h" className="dv-ready__title">{t(lang, 'clReadyTitle')}</h2>
        <IconButton label={t(lang, 'uiClose')} icon={<IconX size={16} />} onClick={onClose} data-testid="ready-close" />
      </div>
      <p className="dv-ready__lead">{t(lang, 'clReadyLead')}</p>
      <InviteBlock lang={lang} invite={invite} compact />
    </section>
  );
}
