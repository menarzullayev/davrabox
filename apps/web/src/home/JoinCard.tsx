import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState, type FormEvent } from 'react';
import { Card, Button, IconCheckCircle, TextField } from '../ui';
import type { Lang } from '../i18n';
import { extractKeyFromText, storeKey } from '../e2ee/keys';
import { passcodeFromText } from './link-passcode';
import { formatCode, parseJoinInput, type JoinInvalidReason } from './logic';
import { tx } from './text';

export interface JoinCardHandle {
  /** Fills the code field and moves focus to the passcode field with an explanation (a protected meeting). */
  askPasscode: (code: string) => void;
}

export interface JoinCardProps {
  lang: Lang;
  initialCode?: string;
  onJoin: (code: string, passcode?: string) => Promise<void>;
  /** The server answered that a passcode is required or wrong: the field is shown (and focused) without being asked for. */
  passcodeNeeded?: boolean;
  /** A passcode carried by the link (host setting "put the passcode in the link"). */
  initialPasscode?: string;
  /** The person just opened the form: the code field takes the focus. */
  autoFocus?: boolean;
}

const REASON_KEY = { notCode: 'hJoinErrNotCode', tooLong: 'hJoinErrTooLong', noCodeInLink: 'hJoinErrNoCode' } as const satisfies Record<JoinInvalidReason, string>;

/**
 * The primary area of the home screen: join by code or by pasted link, with instant validation.
 * The form keeps exactly one button and one numeric input (apps/e2e drives it by `form[data-testid=join-form]`).
 */
export const JoinCard = forwardRef<JoinCardHandle, JoinCardProps>(function JoinCard({ lang, initialCode = '', initialPasscode = '', onJoin, passcodeNeeded = false, autoFocus = false }, ref) {
  const [value, setValue] = useState(() => (initialCode ? formatCode(initialCode) : ''));
  const [pass, setPass] = useState(initialPasscode);
  const [touched, setTouched] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [fromLink, setFromLink] = useState(false);
  const [passNote, setPassNote] = useState(false);
  const [busy, setBusy] = useState(false);
  // The passcode field stays hidden until the meeting asks for it (server answer, protected row, link with a passcode).
  const [passOpen, setPassOpen] = useState(Boolean(initialPasscode));
  const [focusPass, setFocusPass] = useState(0);
  const showPass = passOpen;
  const passRef = useRef<HTMLInputElement>(null);

  const codeRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (autoFocus) codeRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when it opens
  }, []);
  useEffect(() => {
    if (focusPass > 0) passRef.current?.focus();
  }, [focusPass]);
  useEffect(() => {
    if (passcodeNeeded) {
      setPassOpen(true);
      setFocusPass((n) => n + 1);
    }
  }, [passcodeNeeded]);

  useImperativeHandle(ref, () => ({
    askPasscode: (code) => {
      setValue(formatCode(code));
      setFromLink(false);
      setPassNote(true);
      setTouched(true);
      setPassOpen(true);
      setFocusPass((n) => n + 1);
    },
  }));

  const parsed = useMemo(() => parseJoinInput(value), [value]);

  const errorText = (() => {
    if (parsed.status === 'invalid') {
      // Clearly wrong input is flagged at once; a half-typed link only once the field is left or submitted.
      if (parsed.reason !== 'noCodeInLink' || touched || attempted) return tx(lang, REASON_KEY[parsed.reason]);
      return null;
    }
    if (attempted && parsed.status === 'empty') return tx(lang, 'hJoinErrEmpty');
    if (attempted && parsed.status === 'incomplete') return tx(lang, 'hJoinErrShort');
    return null;
  })();

  const okText = parsed.status === 'valid' ? tx(lang, fromLink ? 'hJoinFromLink' : 'hJoinOk', { code: formatCode(parsed.code) }) : null;
  const hint = parsed.status === 'incomplete' ? tx(lang, 'hJoinIncomplete', { n: parsed.missing }) : tx(lang, 'hJoinHint');

  const onChange = (raw: string) => {
    if (raw.trim() === '') setAttempted(false);
    const p = parseJoinInput(raw);
    // A pasted link is replaced by the code it contains, so people see what will be joined.
    if (p.status === 'valid' && p.fromLink) {
      // A pasted E2EE share link carries the meeting key after the #: keep it for this meeting (tab only) and show only the code.
      const key = extractKeyFromText(raw);
      if (key) storeKey(p.code, key);
      // The passcode of the link goes into its field; one left from an earlier link never goes with this meeting.
      const pwd = passcodeFromText(raw);
      setPass(pwd ?? '');
      if (pwd) setPassOpen(true);
      setValue(formatCode(p.code));
      setFromLink(true);
    } else {
      setValue(raw);
      setFromLink(false);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setAttempted(true);
    if (parsed.status !== 'valid' || busy) return;
    setBusy(true);
    try {
      await onJoin(parsed.code, showPass && pass ? pass : undefined);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card as="section" className="hm-join" aria-labelledby="hm-join-h">
      <h2 className="hm-card__title" id="hm-join-h">
        {tx(lang, 'hJoinTitle')}
      </h2>
      <form className="hm-join__form" data-testid="join-form" noValidate onSubmit={(e) => void submit(e)}>
        <TextField
          ref={codeRef}
          label={tx(lang, 'hJoinLabel')}
          code
          required
          inputMode="numeric"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          placeholder={tx(lang, 'hJoinPlaceholder')}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={() => setTouched(true)}
          hint={hint}
          error={errorText}
        />
        {/* No "I have a passcode" toggle: the field appears by itself when the meeting asks for its passcode (the server's
            answer, a protected row in the list or a link that carries it), as in other meeting apps. */}
        {showPass ? (
          <TextField
            ref={passRef}
            label={tx(lang, 'passcodeRequired')}
            secret
            reveal={false} /* the join form keeps exactly one button (e2e contract) */
            autoComplete="off"
            value={pass}
            onChange={(e) => setPass(e.target.value)}
            hint={passNote || passcodeNeeded ? tx(lang, 'hPasscodeNeeded') : tx(lang, 'hPasscodeHint')}
          />
        ) : null}
        <div className="hm-join__foot">
          <div className="hm-join__live" aria-live="polite">
            {okText ? (
              <span className="hm-join__ok">
                <IconCheckCircle size={16} />
                {okText}
              </span>
            ) : errorText ? (
              <span className="dx-sr-only">{errorText}</span>
            ) : null}
          </div>
          <Button type="submit" variant="primary" size="lg" loading={busy}>
            {tx(lang, 'join')}
          </Button>
        </div>
        {busy ? (
          <span className="dx-sr-only" role="status">
            {tx(lang, 'hJoining')}
          </span>
        ) : null}
      </form>
    </Card>
  );
});
