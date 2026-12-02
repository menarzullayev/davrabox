import { useRef, useState } from 'react';
import { t, type Lang } from '../i18n';
import { Button, IconCopy, IconLink } from '../ui';

export interface InviteInfo {
  /** The code as people read it aloud ("764 0668 6468"). */
  code: string;
  /** Copies the join link (with the encryption key after the # in an encrypted meeting); true on success. */
  copyLink(): Promise<boolean>;
  copyCode(): Promise<boolean>;
}

/** "Invite people" inside the call (decision 57): the code to read out and two copy buttons; no need to leave the meeting. */
export function InviteBlock({ lang, invite }: { lang: Lang; invite: InviteInfo }) {
  const [state, setState] = useState<'link' | 'code' | 'fail' | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const run = async (kind: 'link' | 'code') => {
    const ok = await (kind === 'link' ? invite.copyLink() : invite.copyCode());
    setState(ok ? kind : 'fail');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setState(null), 2500);
  };
  return (
    <div className="dv-invite" data-testid="invite">
      <p className="dv-pop__note">
        {t(lang, 'clInviteCode')}: <strong className="dx-tabular" data-testid="invite-code">{invite.code}</strong>
      </p>
      <Button variant="secondary" icon={<IconLink size={18} />} fullWidth onClick={() => void run('link')} data-testid="invite-copy-link">
        {t(lang, 'clInviteCopyLink')}
      </Button>
      <Button variant="ghost" icon={<IconCopy size={18} />} fullWidth onClick={() => void run('code')} data-testid="invite-copy-code">
        {t(lang, 'clInviteCopyCode')}
      </Button>
      <span className="dx-sr-only" role="status" aria-live="polite" data-testid="invite-status">
        {state === 'fail' ? t(lang, 'clInviteFail') : state ? t(lang, 'clInviteCopied') : ''}
      </span>
      {state ? <p className="dv-pop__note" aria-hidden="true">{state === 'fail' ? t(lang, 'clInviteFail') : t(lang, 'clInviteCopied')}</p> : null}
    </div>
  );
}
