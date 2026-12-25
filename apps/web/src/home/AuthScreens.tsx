import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { t, type Lang } from '../i18n';
import { Alert, Button, ConnectingRing, Davra, IconCamera, IconClock, LanguageMenu, Logo, LogoMark, TextField, type ThemeChoice } from '../ui';
import { ButtonLink } from '../ui/ButtonLink';
import { extractKeyFromText, storeKey } from '../e2ee/keys';
import { appUrl } from '../routes';
import { appErrorKey, errorField } from '../errors';
import { LegalLinks } from '../privacy/LegalLinks';
import { AppearanceControls } from './AppearanceControls';
import { passcodeFromText } from './link-passcode';
import { formatCode, parseJoinInput } from './logic';
import { tx } from './text';
import { AssistantLauncher } from '../help/AssistantLauncher';

export interface SignInScreenProps {
  lang: Lang;
  /** A one-off notice above the card (a guest whose meeting the host ended). */
  notice?: string | null;
  onLang: (l: Lang) => void;
  theme: ThemeChoice;
  onTheme: (v: ThemeChoice) => void;
  onSignIn: () => void;
  /** Remembers the meeting code (and an E2EE key from a pasted link), then starts the sign-in; the home screen joins after it. */
  onSignInToJoin?: (code: string) => void;
  /** Joins as a guest (no account): code, display name and an optional passcode. Rejects with the API error. */
  onGuestJoin?: (code: string, name: string, passcode?: string) => Promise<void>;
  /** A code from a meeting link (?join=): the field starts filled. */
  initialCode?: string;
  /** The passcode that came in the same link: the guest is not asked for it again. */
  initialPasscode?: string;
}

/**
 * Sign-in in two steps. Step one says what the system is (owner decision 2026-12-20: "video meetings and employee
 * attendance system", the same words as the landing page) with its two modules on the left, and the sign-in card on the
 * right: the primary "Sign in" and "Sign up" (creates an organisation). Step two (code, name, passcode) opens from a meeting link
 * (?join=) in its own view with a Back button.
 * Since 2026-12-21 /app opens the identity provider's sign-in page directly (App.tsx, autoSignIn), so step one shows only when
 * there is something to say first: a failed sign-in, an ended session or meeting, or Back from the join view.
 */
export function SignInScreen({ lang, notice, onLang, theme, onTheme, onSignIn, onSignInToJoin, onGuestJoin, initialCode = '', initialPasscode = '' }: SignInScreenProps) {
  const canJoin = Boolean(onSignInToJoin || onGuestJoin);
  const [view, setView] = useState<'start' | 'join'>(() => (initialCode && canJoin ? 'join' : 'start'));
  const [value, setValue] = useState(() => (initialCode ? formatCode(initialCode) : ''));
  const [touched, setTouched] = useState(false);
  const [guestName, setGuestName] = useState('');
  const [guestPass, setGuestPass] = useState(initialPasscode);
  /** A failed join, tied to the field it is about so it shows under that field, like the validation errors do. */
  const [guestErr, setGuestErr] = useState<{ field: 'code' | 'name' | 'pass' | 'form'; msg: string } | undefined>();
  const clearErr = (f: 'code' | 'name' | 'pass') => setGuestErr((e) => (e?.field === f ? undefined : e));
  const joinFormRef = useRef<HTMLFormElement>(null);
  const [attempt, setAttempt] = useState(0);
  // Errors show under their field without an alert: after a try, the focus moves to the first wrong field so screen readers read the error with the label.
  useEffect(() => {
    if (attempt) joinFormRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [attempt, guestErr]);
  const [busy, setBusy] = useState(false);
  const parsed = useMemo(() => parseJoinInput(value), [value]);
  const error =
    !touched || parsed.status === 'valid'
      ? undefined
      : parsed.status === 'invalid'
        ? tx(lang, parsed.reason === 'notCode' ? 'hJoinErrNotCode' : parsed.reason === 'tooLong' ? 'hJoinErrTooLong' : 'hJoinErrNoCode')
        : parsed.status === 'incomplete'
          ? tx(lang, 'hJoinErrShort')
          : tx(lang, 'hJoinErrEmpty');

  /** The validated code (and an E2EE key from a pasted link, kept in this tab), or null with the error shown. */
  const takeCode = (): string | null => {
    setTouched(true);
    if (parsed.status !== 'valid') return null;
    const key = extractKeyFromText(value);
    if (key) storeKey(parsed.code, key);
    return parsed.code;
  };
  const asGuest = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setAttempt((n) => n + 1);
    const code = takeCode();
    if (!code) return;
    if (!onGuestJoin) {
      onSignInToJoin?.(code);
      return;
    }
    const name = guestName.trim().replace(/\s+/g, ' ');
    if (name.length < 1 || name.length > 60) {
      setGuestErr({ field: 'name', msg: tx(lang, 'hGuestErrName') });
      return;
    }
    setGuestErr(undefined);
    setBusy(true);
    onGuestJoin(code, name, guestPass || undefined)
      .catch((err: unknown) => {
        const base = appErrorKey(err);
        const k = base === 'errNotFound' ? 'errGuestNotFound' : base; // an unknown code ("only my organisation" has its own answer, errOrgOnly)
        setGuestErr({ field: errorField(k), msg: t(lang, k) });
      })
      .finally(() => setBusy(false));
  };
  const withAccount = () => {
    const code = takeCode();
    if (code && onSignInToJoin) onSignInToJoin(code);
  };
  const leaveJoin = () => {
    setView('start');
    setGuestErr(undefined);
    setTouched(false);
  };
  // The join step opens only from a meeting link (owner decision 2026-12-07: no joining by a typed code without an account
  // from the first screen), so it has no history entry of its own: Back in the card returns to the start view.
  const back = leaveJoin;

  return (
    <div className="si" data-view={view}>
      <header className="si__bar">
        {/* The wordmark gives way to the mark alone on very narrow phones, where 48 px language buttons need the room. */}
        <span className="si__logo si__logo--full">
          <Logo height={26} title={t(lang, 'appName')} />
        </span>
        <span className="si__logo si__logo--mark">
          <LogoMark size={30} title={t(lang, 'appName')} />
        </span>
        <div className="si__tools">
          <a className="si__home" href="/">
            {tx(lang, 'hSiHome')}
          </a>
          <LanguageMenu lang={lang} onLang={onLang} />
          <AppearanceControls lang={lang} onLang={onLang} theme={theme} onTheme={onTheme} />
        </div>
      </header>
      <main className="si__main" data-testid="signin">
        <div className="si__copy">
          {notice ? (
            <div data-testid="signin-notice">
              <Alert tone="info">{notice}</Alert>
            </div>
          ) : null}
          <p className="si__kicker">{tx(lang, 'hSiKicker')}</p>
          <h1 className="si__statement">{tx(lang, 'hSiTitle')}</h1>
          {view === 'start' ? (
            <>
              <p className="si__lead">{tx(lang, 'hSiLead')}</p>
              <ul className="si__mods">
                {([['hSiMeetT', 'hSiMeetD', IconCamera], ['hSiAttT', 'hSiAttD', IconClock]] as const).map(([title, desc, Icon]) => (
                  <li key={title} className="si__mod">
                    <span className="si__mod-icon" aria-hidden="true">
                      <Icon size={22} />
                    </span>
                    <span className="si__mod-text">
                      <strong>{tx(lang, title)}</strong>
                      <span>{tx(lang, desc)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </div>
        <div className="si__side">
          {view === 'start' ? (
            <section className="si__card" aria-labelledby="si-card-h">
              <h2 className="si__card-title" id="si-card-h">
                {tx(lang, 'hSignInTitle')}
              </h2>
              <p className="si__card-text">{tx(lang, 'hSignInText')}</p>
              <div className="si__pair">
                <Button variant="primary" size="lg" onClick={onSignIn}>
                  {t(lang, 'signIn')}
                </Button>
                <ButtonLink className="si__new" href="/signup" variant="secondary" size="lg" aria-describedby="si-new-hint">
                  {tx(lang, 'hSignInNewOrg')}
                </ButtonLink>
              </div>
              <p className="si__new-hint" id="si-new-hint">{tx(lang, 'hSiNewHint')}</p>
            </section>
          ) : (
            <section className="si__card" aria-labelledby="si-join-h" data-testid="signin-join-form-card">
              <h2 className="si__card-title" id="si-join-h">
                {tx(lang, 'hJoinTitle')}
              </h2>
              <form ref={joinFormRef} className="si__join" onSubmit={asGuest} noValidate data-testid="signin-join-form">
                <TextField
                  label={tx(lang, 'hJoinLabel')}
                  code
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder={tx(lang, 'hJoinPlaceholder')}
                  value={value}
                  onChange={(e) => {
                    const v = e.target.value;
                    setValue(/^[\d\s.-]*$/.test(v) ? formatCode(v) : v);
                    clearErr('code');
                    const pwd = passcodeFromText(v);
                    if (pwd) setGuestPass(pwd);
                  }}
                  onBlur={() => setTouched(value.trim() !== '')}
                  error={error ?? (guestErr?.field === 'code' ? guestErr.msg : undefined)}
                />
                {onGuestJoin ? (
                  <>
                    <TextField
                      label={tx(lang, 'hGuestName')}
                      autoComplete="name"
                      maxLength={60}
                      data-testid="guest-name"
                      value={guestName}
                      error={guestErr?.field === 'name' ? guestErr.msg : undefined}
                      onChange={(e) => {
                        setGuestName(e.target.value);
                        clearErr('name');
                      }}
                    />
                    <TextField
                      label={tx(lang, 'hGuestPass')}
                      secret
                      autoComplete="off"
                      maxLength={64}
                      value={guestPass}
                      error={guestErr?.field === 'pass' ? guestErr.msg : undefined}
                      onChange={(e) => {
                        setGuestPass(e.target.value);
                        clearErr('pass');
                      }}
                    />
                  </>
                ) : null}
                {onGuestJoin ? <p className="si__hint">{tx(lang, 'hGuestNote')}</p> : null}
                {guestErr?.field === 'form' ? <p className="si__err" role="alert">{guestErr.msg}</p> : null}
                {onGuestJoin ? (
                  <Button variant="primary" size="lg" fullWidth type="submit" loading={busy} data-testid="guest-go">
                    {tx(lang, 'hGuestJoinBtn')}
                  </Button>
                ) : null}
                {onSignInToJoin ? (
                  <Button variant={onGuestJoin ? 'secondary' : 'primary'} size="lg" fullWidth type={onGuestJoin ? 'button' : 'submit'} onClick={onGuestJoin ? withAccount : undefined}>
                    {tx(lang, 'hSignInJoinBtn')}
                  </Button>
                ) : null}
                <Button variant="ghost" size="md" fullWidth onClick={back} data-testid="join-back">
                  {tx(lang, 'hJoinBack')}
                </Button>
              </form>
            </section>
          )}
          {view === 'start' ? (
            <div className="si__art" aria-hidden="true">
              <Davra size={560} rings={4} petals={12} rotation={8} />
            </div>
          ) : null}
        </div>
      </main>
      <LegalLinks lang={lang} />
      <AssistantLauncher lang={lang} page="signin" />
    </div>
  );
}

/** Shown while the sign-in state is being resolved (the OIDC callback or a silent renewal). */
export function LoadingScreen({ lang }: { lang: Lang }) {
  return (
    <main className="hm-center" data-testid="loading">
      <h1 className="dx-sr-only">{t(lang, 'appName')}</h1>
      <ConnectingRing label={t(lang, 'signingIn')} size={112} />
    </main>
  );
}

/** Shown while a reloaded tab, or a call that lost its connection, asks the server for its place in the meeting again (decision 72). */
export function ReconnectingScreen({ lang, onCancel }: { lang: Lang; onCancel: () => void }) {
  return (
    <main className="hm-center" data-testid="reconnecting">
      <h1 className="dx-sr-only">{t(lang, 'appName')}</h1>
      <ConnectingRing label={t(lang, 'reconnecting')} size={112} />
      <Button variant="secondary" onClick={onCancel} data-testid="reconnect-cancel">{t(lang, 'cancel')}</Button>
    </main>
  );
}

/** The phone's browser after a Google sign-in of the Android app: back to the app at once, or by the button where the browser asks for a tap. */
export function AppReturnScreen({ lang, url, onStay }: { lang: Lang; url: string; onStay: () => void }) {
  useEffect(() => {
    location.assign(url);
  }, [url]);
  return (
    <main className="hm-center" data-testid="app-return">
      <h1 className="hm-wait__title">{t(lang, 'appReturnTitle')}</h1>
      <p className="hm-wait__text">{t(lang, 'appReturnText')}</p>
      <ButtonLink variant="primary" size="lg" href={url} data-testid="app-return-open">{t(lang, 'appReturnOpen')}</ButtonLink>
      <Button variant="ghost" onClick={onStay} data-testid="app-return-stay">{t(lang, 'appReturnStay')}</Button>
    </main>
  );
}

export interface WaitingViewProps {
  lang: Lang;
  code: string;
  /** The meeting's name (shown above the code when known). */
  title?: string;
  onCancel: () => void;
}

/** Waiting-room screen: the connecting ring with calm copy and a way out. Polling lives in <Waiting>. */
export function WaitingView({ lang, code, title, onCancel }: WaitingViewProps) {
  return (
    <main className="hm-center hm-wait" data-testid="waiting">
      <h1 className="hm-wait__title">{tx(lang, 'hWaitTitle')}</h1>
      {title ? <p className="hm-wait__meeting" data-testid="waiting-title">{title}</p> : null}
      <ConnectingRing label={tx(lang, 'hWaitStatus')} size={176} />
      <p className="hm-wait__text">{tx(lang, 'hWaitText')}</p>
      <p className="hm-wait__code">
        <span>{tx(lang, 'hWaitCode')}</span>
        <strong className="code dx-tabular">{formatCode(code)}</strong>
      </p>
      <Button variant="secondary" size="lg" onClick={onCancel}>
        {t(lang, 'cancel')}
      </Button>
    </main>
  );
}
