import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AppearanceControls } from '../home/AppearanceControls';
import { send } from '../http';
import { tx } from '../home/text';
import type { Key, Lang } from '../i18n';
import { Alert, Button, LanguageMenu, Logo, Spinner, TextField } from '../ui';
import { weakPassword } from './passwordRules';
import { TermsText } from './TermsText';
import { usePrefs } from './usePrefs';
import { keepInvite } from '../platform/pending-invite';
import './landing.css';

// "/join-org#<token>": a person opens the link an organization administrator sent. Only the organization name and the
// email of the invitation are shown; they choose a name and a password, and the account is created on submit (decisions 25-31).

/** Kept here, not in the shared dictionaries: only this page's own chunk needs it. */
const TERMS: Record<Lang, string> = {
  uz: 'Hisob ochsangiz, {terms} va {privacy}ga rozilik bildirasiz.',
  ru: 'Создавая аккаунт, вы принимаете {terms} и {privacy}.',
  en: 'By creating the account you agree to the {terms} and the {privacy}.',
};

export interface PostResult {
  status: number;
  body: unknown;
}
export interface JoinOrgDeps {
  /** POST to the public API (path below /api). Rejects on a network failure. */
  post: (path: string, body: unknown, bearer?: string) => Promise<PostResult>;
  /** Starts the sign-in of the account that was just created (email prefilled). */
  signIn: (email: string) => void;
  /** The invitation token (the part after "#" of the link). */
  token: () => string;
  /** The signed-in account (token and email), or null; used when the invited email already has an account. */
  user?: () => Promise<{ token: string; email: string } | null>;
  /** Goes to the sign-in and comes back to this invitation. */
  signInHere?: (token: string) => void;
  /** Leaves the account signed in now and comes back to this invitation signed in with `email`. */
  switchAccount?: (token: string, email: string) => void;
  /** The invitation was accepted: remember the organisation and open the app in it. */
  accepted?: (orgSlug: string) => void;
}

const defaultDeps: JoinOrgDeps = {
  post: async (path, body, token) => {
    const res = await send(path, { method: 'POST', body, token, unauthorized: 'throw' });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  },
  // The OIDC client failed to load (offline, new deploy): the app's own sign-in page takes over.
  signIn: (email) => void import('../auth').then((m) => m.signIn({ loginHint: email })).catch(() => location.assign('/app')),
  token: () => location.hash.replace(/^#/, ''),
  user: async () => {
    const u = await import('../auth').then((m) => m.currentUser()).catch(() => null);
    const email = (u?.profile as { email?: string } | undefined)?.email;
    return u && !u.expired && email ? { token: u.access_token, email } : null;
  },
  signInHere: (token) => {
    keepInvite({ token }); // the app brings the person back here after the sign-in
    void import('../auth').then((m) => m.signIn()).catch(() => location.assign('/app'));
  },
  switchAccount: (token, email) => {
    keepInvite({ token, switchTo: email });
    void import('../auth').then((m) => m.manager.signoutRedirect()).catch(() => location.assign('/app'));
  },
  accepted: (slug) => {
    void import('../platform/org').then((m) => m.setActiveOrg(slug));
    location.assign('/app');
  },
};

const codeOf = (body: unknown): string | undefined => {
  const c = (body as { code?: unknown } | null)?.code;
  return typeof c === 'string' ? c : undefined;
};

/** Maps an API answer to the message shown. 404 (used, revoked, expired) is handled by the caller as an "invalid link" page. */
export function joinErrorKey(status: number, code?: string): Key {
  if (status === 400 && code === 'weak_password') return 'lnSuPasswordWeak';
  if (status === 409 && code === 'email_taken') return 'lnJoErrTaken';
  if (status === 409 && code === 'seat_limit') return 'lnJoErrSeat';
  return 'lnSuErrUnavailable';
}

type Phase = 'checking' | 'unchecked' | 'ready' | 'invalid' | 'sending' | 'done' | 'existing' | 'declined';
type FieldErrors = { first?: Key; last?: Key; password?: Key };

export default function JoinOrg({ deps = defaultDeps }: { deps?: JoinOrgDeps }) {
  const { lang, setLang, theme, setTheme } = usePrefs('lnJoTitle');
  const [phase, setPhase] = useState<Phase>('checking');
  const [invite, setInvite] = useState<{ orgName: string; email: string } | null>(null);
  const [values, setValues] = useState({ first: '', last: '', password: '' });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<Key | null>(null);
  /** The check of the link, counted: "Try again" makes the next one. */
  const [attempt, setAttempt] = useState(0);
  const busy = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  // Bumped by a refused submit: focus then moves to the first field with an error.
  const [refused, setRefused] = useState(0);
  useEffect(() => {
    if (refused) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [refused]);
  const token = useRef(deps.token());
  // The invited email already has an account: the person signs in and answers (decisions 88-90).
  const [account, setAccount] = useState<{ token: string; email: string } | null>(null);

  useEffect(() => {
    let live = true;
    deps
      .post('/v1/public/invitations/peek', { token: token.current })
      .then((r) => {
        if (!live) return;
        const b = r.body as { orgName?: string; email?: string; existingAccount?: boolean };
        if (r.status === 200 && b.orgName && b.email) {
          setInvite({ orgName: b.orgName, email: b.email });
          // Signed in already, or the email has an account: answer the invitation. Otherwise the person creates an account.
          void (deps.user?.() ?? Promise.resolve(null)).then((u) => {
            if (!live) return;
            setAccount(u);
            setPhase(u || b.existingAccount === true ? 'existing' : 'ready');
          });
        } else if (r.status === 404 || r.status === 400) setPhase('invalid');
        else setPhase('unchecked');
      })
      .catch(() => live && setPhase('unchecked'));
    return () => {
      live = false;
    };
  }, [deps, attempt]);

  const set = (k: keyof typeof values) => (e: { target: { value: string } }) => {
    setValues((v) => ({ ...v, [k]: e.target.value }));
    setError(null);
    setErrors((f) => ({ ...f, [k]: undefined }));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy.current || !invite) return;
    const v = { first: values.first.trim(), last: values.last.trim(), password: values.password };
    const errs: FieldErrors = {};
    if (!v.first) errs.first = 'lnJoErrFirst';
    if (!v.last) errs.last = 'lnJoErrLast';
    if (v.password.length < 12) errs.password = 'lnSuPasswordRule';
    else if (v.password.length > 128) errs.password = 'lnSuPasswordMax';
    else if (v.password.toLowerCase() === invite.email.toLowerCase()) errs.password = 'lnSuPasswordNotEmail';
    else if (weakPassword(v.password)) errs.password = 'lnSuPasswordWeak';
    setErrors(errs);
    if (Object.keys(errs).length) {
      setRefused((n) => n + 1);
      return;
    }
    busy.current = true;
    setError(null);
    setPhase('sending');
    try {
      const r = await deps.post('/v1/public/invitations/accept', { token: token.current, firstName: v.first, lastName: v.last, password: v.password });
      if (r.status === 201) {
        setPhase('done');
        deps.signIn(invite.email);
        return;
      }
      if (r.status === 404) {
        setPhase('invalid');
        return;
      }
      setError(joinErrorKey(r.status, codeOf(r.body)));
      setPhase('ready');
    } catch {
      setError('lnSuErrUnavailable');
      setPhase('ready');
    } finally {
      busy.current = false;
    }
  };

  // Which answer is being sent (its button spins, the other waits); declining asks once more first.
  const [answering, setAnswering] = useState<'accept' | 'decline' | null>(null);
  const [confirmDecline, setConfirmDecline] = useState(false);
  const answer = async (what: 'accept' | 'decline') => {
    if (busy.current || !account) return;
    busy.current = true;
    setAnswering(what);
    setError(null);
    try {
      const r = await deps.post(`/v1/me/invitations/${what}`, { token: token.current }, account.token);
      const code = codeOf(r.body);
      if (r.status === 201 && what === 'accept') {
        deps.accepted?.((r.body as { orgSlug?: string }).orgSlug ?? '');
        return;
      }
      if (r.status === 200 && what === 'decline') {
        setPhase('declined');
        return;
      }
      if (r.status === 409 && code === 'already_member') deps.accepted?.('');
      else if (r.status === 404) setPhase('invalid');
      else if (code === 'wrong_email') setError('lnJoWrongEmail');
      else if (code === 'email_not_verified') setError('lnJoNotVerified');
      else if (code === 'seat_limit') setError('lnJoErrSeat');
      else setError('lnSuErrUnavailable');
    } catch {
      setError('lnSuErrUnavailable');
    } finally {
      busy.current = false;
      setAnswering(null);
      setConfirmDecline(false);
    }
  };
  const wrongAccount = Boolean(account && invite && account.email.toLowerCase() !== invite.email.toLowerCase());

  const working = phase === 'sending' || phase === 'done';
  return (
    <div className="ln-page ln-su">
      <header className="ln-header">
        <div className="ln-header__in">
          <a className="ln-brand" href="/" aria-label="SamMeet">
            <Logo height={30} />
          </a>
          <span className="ln-spacer" />
          <LanguageMenu lang={lang} onLang={setLang} />
          <AppearanceControls lang={lang} onLang={setLang} theme={theme} onTheme={setTheme} />
        </div>
      </header>
      <main className="ln-su__main" id="ln-main">
        {/* While the link is checked there is no heading yet: the card is named by its status line instead. */}
        <section className="ln-su__card" aria-labelledby={phase === 'checking' ? 'ln-jo-status' : 'ln-jo-h'} data-testid="join-org">
          {phase === 'checking' ? (
            <p className="ln-su__status" role="status" id="ln-jo-status">
              <Spinner size={16} />
              {tx(lang, 'lnJoChecking')}
            </p>
          ) : phase === 'unchecked' ? (
            <>
              <h1 className="ln-su__title" id="ln-jo-h">
                {tx(lang, 'lnJoTitle')}
              </h1>
              <Alert tone="danger">{tx(lang, 'lnJoUnchecked')}</Alert>
              <div className="ln-su__actions">
                <Button
                  variant="primary"
                  size="lg"
                  fullWidth
                  data-testid="jo-retry"
                  onClick={() => {
                    setPhase('checking');
                    setAttempt((n) => n + 1);
                  }}
                >
                  {tx(lang, 'hRetry')}
                </Button>
              </div>
            </>
          ) : phase === 'existing' || phase === 'declined' ? (
            <>
              <h1 className="ln-su__title" id="ln-jo-h">
                {tx(lang, 'lnJoTitle')}
              </h1>
              {phase === 'declined' ? (
                <>
                  <p className="ln-su__lead" data-testid="join-declined">{tx(lang, 'lnJoDeclined')}</p>
                  <p className="ln-su__foot">
                    <a href="/app">{tx(lang, 'lnSignIn')}</a>
                  </p>
                </>
              ) : (
                <>
                  <p className="ln-su__lead" data-testid="join-existing">{tx(lang, 'lnJoExLead', { org: invite?.orgName ?? '' })}</p>
                  {account ? <p className="ln-su__status">{tx(lang, 'lnJoExAs', { email: account.email })}</p> : null}
                  {error || wrongAccount ? (
                    <Alert tone="danger">{tx(lang, wrongAccount ? 'lnJoWrongEmail' : error!, { email: invite?.email ?? '' })}</Alert>
                  ) : null}
                  {account && !wrongAccount && confirmDecline ? (
                    <div className="ln-su__actions" role="group" aria-labelledby="jo-decline-q">
                      <p className="ln-su__status" id="jo-decline-q">{tx(lang, 'lnJoDeclineAsk', { org: invite?.orgName ?? '' })}</p>
                      <Button variant="danger" size="lg" fullWidth loading={answering === 'decline'} onClick={() => void answer('decline')} data-testid="jo-decline-confirm">
                        {tx(lang, 'lnJoDeclineYes')}
                      </Button>
                      <Button variant="secondary" size="lg" fullWidth disabled={answering !== null} onClick={() => setConfirmDecline(false)} data-testid="jo-decline-back">
                        {tx(lang, 'lnJoDeclineBack')}
                      </Button>
                    </div>
                  ) : account && !wrongAccount ? (
                    <div className="ln-su__actions">
                      <Button variant="primary" size="lg" fullWidth loading={answering === 'accept'} disabled={answering === 'decline'} onClick={() => void answer('accept')} data-testid="jo-accept">
                        {tx(lang, 'lnJoAccept')}
                      </Button>
                      <Button variant="secondary" size="lg" fullWidth disabled={answering !== null} onClick={() => setConfirmDecline(true)} data-testid="jo-decline">
                        {tx(lang, 'lnJoDecline')}
                      </Button>
                    </div>
                  ) : (
                    <div className="ln-su__actions">
                      <Button variant="primary" size="lg" fullWidth onClick={() => (wrongAccount && deps.switchAccount ? deps.switchAccount(token.current, invite!.email) : deps.signInHere?.(token.current))} data-testid="jo-signin">
                        {wrongAccount ? tx(lang, 'lnJoSwitch', { email: invite!.email }) : tx(lang, 'lnJoExSignIn')}
                      </Button>
                    </div>
                  )}
                </>
              )}
            </>
          ) : phase === 'invalid' ? (
            <>
              <h1 className="ln-su__title" id="ln-jo-h">
                {tx(lang, 'lnJoInvalidTitle')}
              </h1>
              <p className="ln-su__lead" data-testid="join-invalid">{tx(lang, 'lnJoInvalidText')}</p>
              <p className="ln-su__foot">
                <a href="/app">{tx(lang, 'lnSignIn')}</a> · <a href="/">{tx(lang, 'lnSuBack')}</a>
              </p>
            </>
          ) : (
            <>
              <h1 className="ln-su__title" id="ln-jo-h">
                {tx(lang, 'lnJoTitle')}
              </h1>
              {invite ? <p className="ln-su__lead">{tx(lang, 'lnJoLead', { org: invite.orgName })}</p> : null}
              <form className="ln-su__form" onSubmit={submit} noValidate ref={form}>
                <TextField label={tx(lang, 'lnJoEmail')} type="email" value={invite?.email ?? ''} readOnly disabled data-testid="jo-email" />
                <TextField label={tx(lang, 'lnJoFirst')} value={values.first} onChange={set('first')} autoComplete="given-name" maxLength={80} required disabled={working} error={errors.first ? tx(lang, errors.first) : undefined} data-testid="jo-first" />
                <TextField label={tx(lang, 'lnJoLast')} value={values.last} onChange={set('last')} autoComplete="family-name" maxLength={80} required disabled={working} error={errors.last ? tx(lang, errors.last) : undefined} data-testid="jo-last" />
                <TextField
                  label={tx(lang, 'lnSuPassword')}
                  type="password"
                  value={values.password}
                  onChange={set('password')}
                  autoComplete="new-password"
                  minLength={12}
                  maxLength={128}
                  required
                  disabled={working}
                  error={errors.password ? tx(lang, errors.password) : undefined}
                  data-testid="jo-password"
                />
                <div className="ln-su__actions">
                  {deps.signInHere ? (
                    <p className="ln-su__foot">
                      <a
                        href="#sign-in"
                        onClick={(e) => {
                          e.preventDefault();
                          deps.signInHere?.(token.current);
                        }}
                        data-testid="jo-have-account"
                      >
                        {tx(lang, 'lnJoHaveAccount')}
                      </a>
                    </p>
                  ) : null}
                  {error ? (
                    <Alert tone="danger">
                      {tx(lang, error)}
                      {error === 'lnJoErrTaken' ? (
                        <>
                          {' '}
                          <a href="/app">{tx(lang, 'lnSignIn')}</a>
                        </>
                      ) : null}
                    </Alert>
                  ) : null}
                  <p className="ln-su__status" role="status">
                    {phase === 'sending' ? (
                      <>
                        <Spinner size={16} />
                        {tx(lang, 'lnSuCreating')}
                      </>
                    ) : phase === 'done' ? (
                      tx(lang, 'lnJoDone')
                    ) : null}
                  </p>
                  <Button type="submit" variant="primary" size="lg" fullWidth loading={phase === 'sending'} disabled={!invite || phase === 'done'} data-testid="jo-submit">
                    {tx(lang, 'lnJoSubmit')}
                  </Button>
                  <p className="ln-su__note" data-testid="jo-terms">
                    <TermsText lang={lang} text={TERMS[lang]} />
                  </p>
                </div>
              </form>
            </>
          )}
        </section>
      </main>
    </div>
  );
}
