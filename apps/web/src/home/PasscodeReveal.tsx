import { useEffect, useRef, useState } from 'react';
import type { Lang } from '../i18n';
import { IconButton, IconCheck, IconCopy, IconEye, IconEyeOff, IconShield } from '../ui';
import { copyText } from './copyLink';
import { tx } from './text';

export interface PasscodeRevealProps {
  lang: Lang;
  /** The meeting's passcode, as the server gives it to the host and co-hosts only. */
  passcode: string;
  /** Called after a copy attempt (true on success), e.g. for a toast. */
  onCopied?: (ok: boolean) => void;
  testId?: string;
}

/** The host's passcode, hidden until asked for, with a copy button (like the passcode line of other meeting apps). */
export function PasscodeReveal({ lang, passcode, onCopied, testId = 'passcode' }: PasscodeRevealProps) {
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async () => {
    const ok = await copyText(passcode);
    onCopied?.(ok);
    if (!ok) return;
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1800);
  };

  return (
    <span className="hm-pass" data-testid={testId}>
      <IconShield size={14} />
      <span className="hm-pass__label">{tx(lang, 'hPasscodeLabel')}</span>
      <span className="hm-pass__value dx-tabular" data-testid={`${testId}-value`} aria-live="polite">
        {shown ? passcode : '•'.repeat(Math.min(passcode.length, 8))}
      </span>
      <IconButton
        size="sm"
        label={tx(lang, shown ? 'hPasscodeHide' : 'hPasscodeShow')}
        icon={shown ? <IconEyeOff size={14} /> : <IconEye size={14} />}
        aria-pressed={shown}
        data-testid={`${testId}-toggle`}
        onClick={() => setShown((v) => !v)}
      />
      <IconButton
        size="sm"
        label={tx(lang, copied ? 'hPasscodeCopied' : 'hPasscodeCopy')}
        icon={copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
        data-testid={`${testId}-copy`}
        onClick={() => void copy()}
      />
    </span>
  );
}
