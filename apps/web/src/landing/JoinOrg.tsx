import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AppearanceControls } from '../home/AppearanceControls';
import { tx } from '../home/text';
import type { Key } from '../i18n';
import { Alert, Button, Logo, Spinner, TextField } from '../ui';
import { weakPassword } from './passwordRules';
import { usePrefs } from './usePrefs';
import './landing.css';

// "/app/join-org#<token>": a person opens the link an organization administrator sent. Only the organization name and the
// email of the invitation are shown; they choose a name and a password, and the account is created on submit (decisions 25-31).

export interface PostResult {
  status: number;
  body: unknown;
}
export interface JoinOrgDeps {
  /** POST to the public API (path below /api). Rejects on a network failure. */
  post: (path: string, body: unknown) => Promise<PostResult>;
  /** Starts the sign-in of the account that was just created (email prefilled). */
  signIn: (email: string) => void;
  /** The invitation token (the part after "#" of the link). */
  token: () => string;
}

const defaultDeps: JoinOrgDeps = {
  post: async (path, body) => {
    const res = await fetch(`/api${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  },
  signIn: (email) => void import('../auth').then((m) => m.signIn({ loginHint: email })),
  token: () => location.hash.replace(/^#/, ''),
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

type Phase = 'checking' | 'ready' | 'invalid' | 'sending' | 'done';
type FieldErrors = { name?: Key; password?: Key };

export default function JoinOrg({ deps = defaultDeps }: { deps?: JoinOrgDeps }) {
  const { lang, setLang, theme, setTheme } = usePrefs('lnJoTitle');
  const [phase, setPhase] = useState<Phase>('checking');
  const [invite, setInvite] = useState<{ orgName: string; email: string } | null>(null);
  const [values, setValues] = useState({ first: '', last: '', password: '' });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<Key | null>(null);
  const busy = useRef(false);
  const token = useRef(deps.token());

  useEffect(() => {
    let live = true;
    deps
      .post('/v1/public/invitations/peek', { token: token.current })
      .then((r) => {
        if (!live) return;
        const b = r.body as { orgName?: string; email?: string };
        if (r.status === 200 && b.orgName && b.email) {
          setInvite({ orgName: b.orgName, email: b.email });
          setPhase('ready');
        } else if (r.status === 404 || r.status === 400) setPhase('invalid');
        else {
          setError('lnSuErrUnavailable');
          setPhase('ready');
        }
      })
      .catch(() => {
        if (!live) return;
        setError('lnSuErrUnavailable');
        setPhase('ready');
      });
    return () => {
      live = false;
    };
  }, [deps]);

  const set = (k: keyof typeof values) => (e: { target: { value: string } }) => {
    setValues((v) => ({ ...v, [k]: e.target.value }));
    setError(null);
    setErrors({});
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy.current || !invite) return;
    const v = { first: values.first.trim(), last: values.last.trim(), password: values.password };
    const errs: FieldErrors = {};
    if (!v.first || !v.last) errs.name = 'lnJoErrName';
    if (v.password.length < 12) errs.password = 'lnSuPasswordRule';
    else if (v.password.length > 128) errs.password = 'lnSuPasswordMax';
    else if (v.password.toLowerCase() === invite.email.toLowerCase()) errs.password = 'lnSuPasswordNotEmail';
    else if (weakPassword(v.password)) errs.password = 'lnSuPasswordWeak';
    setErrors(errs);
    if (Object.keys(errs).length) return;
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

  const working = phase === 'sending' || phase === 'done';
  return (
    <div className="ln-page ln-su">
      <header className="ln-header">
        <div className="ln-header__in">
          <a className="ln-brand" href="/" aria-label="DavraBox">
            <Logo height={30} />
          </a>
          <span className="ln-spacer" />
          <AppearanceControls lang={lang} onLang={setLang} theme={theme} onTheme={setTheme} />
        </div>
      </header>
      <main className="ln-su__main" id="ln-main">
        <section className="ln-su__card" aria-labelledby="ln-jo-h" data-testid="join-org">
          {phase === 'checking' ? (
            <p className="ln-su__status" role="status">
              <Spinner size={16} />
              {tx(lang, 'lnJoChecking')}
            </p>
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
              <form className="ln-su__form" onSubmit={submit} noValidate>
                <TextField label={tx(lang, 'lnJoEmail')} type="email" value={invite?.email ?? ''} readOnly disabled data-testid="jo-email" />
                <TextField label={tx(lang, 'lnJoFirst')} value={values.first} onChange={set('first')} autoComplete="given-name" maxLength={80} required disabled={working} error={errors.name ? tx(lang, errors.name) : undefined} data-testid="jo-first" />
                <TextField label={tx(lang, 'lnJoLast')} value={values.last} onChange={set('last')} autoComplete="family-name" maxLength={80} required disabled={working} data-testid="jo-last" />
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
                </div>
              </form>
            </>
          )}
        </section>
      </main>
    </div>
  );
}
