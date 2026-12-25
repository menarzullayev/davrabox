import { useEffect, useRef, useState, type FormEvent } from 'react';
import { send } from '../http';
import { tx } from '../home/text';
import type { Key, Lang } from '../i18n';
import { TERMS_VERSION } from '../privacy/version';
import { Alert, Button, Checkbox, Logo, Segmented, Spinner, TextField } from '../ui';
import { solveInWorker, solveWithTimeout, SolveTimeoutError, type AltchaChallenge, type Solver } from './altcha';
import { usePrefs } from './usePrefs';
import { weakPassword } from './passwordRules';
import './landing.css';

export interface PostResult {
  status: number;
  body: unknown;
}

const codeOf = (body: unknown): string | undefined => {
  const c = (body as { code?: unknown } | null)?.code;
  return typeof c === 'string' ? c : undefined;
};

/** External sign-in providers the realm may offer (decision 4 of 2026-11-27). */
export type SocialProvider = 'google' | 'microsoft';

export interface SignupDeps {
  /** POST to the public API (path below /api), resolves with status and parsed body. Rejects on a network failure. */
  post: (path: string, body?: unknown) => Promise<PostResult>;
  /** Proof-of-work solver. Rejects with SolveTimeoutError when it runs out of time. */
  solve: Solver;
  /** Starts the sign-in of the account that was just created (email prefilled). */
  signIn: (email: string) => void;
  /** Which "Continue with ..." buttons to show; resolves to [] when none is configured or the API cannot say. */
  providers?: () => Promise<SocialProvider[]>;
  /** Starts the sign-in through an external provider (Keycloak's kc_idp_hint). */
  social?: (provider: SocialProvider, lang: Lang) => void;
}

const defaultDeps: SignupDeps = {
  post: async (path, body) => {
    const res = await send(path, { method: 'POST', body });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  },
  solve: solveInWorker,
  // The authorization-code flow needs the OIDC client; it is loaded only now, so the form itself stays light.
  // If the client fails to load (offline, new deploy) the app's own sign-in page takes over.
  signIn: (email) => void import('../auth').then((m) => m.signIn({ loginHint: email })).catch(() => location.assign('/app')),
  providers: async () => {
    try {
      const res = await send('/v1/public/signin-options');
      if (!res.ok) return [];
      const list = ((await res.json()) as { providers?: unknown }).providers;
      return Array.isArray(list) ? list.filter((p): p is SocialProvider => p === 'google' || p === 'microsoft') : [];
    } catch {
      return [];
    }
  },
  social: (provider, lang) => void import('../auth').then((m) => m.signIn({ idpHint: provider, lang })).catch(() => location.assign('/app')),
};

/** Maps an API answer (status and stable `code`) to the message shown to the user. */
export function signupErrorKey(status: number, code?: string): Key {
  if (status === 400 && code === 'invalid_input') return 'lnSuErrInvalid';
  if (status === 400 && code === 'terms_required') return 'lnSuErrTerms';
  if (status === 400 && code === 'weak_password') return 'lnSuPasswordWeak';
  if (status === 400 && code?.startsWith('captcha_')) return 'lnSuErrCaptcha';
  if (status === 409) return 'lnSuErrTaken';
  if (status === 422 && code === 'disposable_email') return 'lnSuErrDisposable';
  if (status === 422) return 'lnSuErrRejected';
  if (status === 429) return 'lnSuErrRate';
  if (status === 503 && code === 'daily_cap') return 'lnSuErrCap';
  if (status === 503) return 'lnSuErrUnavailable';
  return 'lnSuErrGeneric';
}

/** The language switch in the card's head, in the product's order (uz, en, ru), the same as the sign-in page. */
const LANGS: Lang[] = ['uz', 'en', 'ru'];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
type Phase = 'idle' | 'solving' | 'sending' | 'done';
type FieldErrors = Partial<Record<'name' | 'email' | 'password' | 'terms', Key>>;

/**
 * Sign-up of a personal account (owner decision 2026-12-22, "like Zoom"): one page, name / email / password, plus Google and
 * Microsoft. No organisation is created here: organisations are opened only by the platform administrator. Laid out like the sign-in page (owner decision
 * 2026-12-21): the logo above one centred card, the language switch in the card's head, the form first, the providers under it,
 * "Have an account? Sign in" in the card's foot and the way back to the home page under the card.
 */
export default function Signup({ deps = defaultDeps }: { deps?: SignupDeps }) {
  const { lang, setLang } = usePrefs('lnSuTitle');
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<Key | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [values, setValues] = useState({ name: '', email: '', password: '' });
  const [agreed, setAgreed] = useState(false);
  const [providers, setProviders] = useState<SocialProvider[]>([]);
  const busy = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  // Bumped by a refused submit: focus then moves to the first field with an error.
  const [refused, setRefused] = useState(0);
  useEffect(() => {
    if (refused) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [refused]);

  useEffect(() => {
    let live = true;
    void (deps.providers ?? (async () => []))().then((p) => live && setProviders(p));
    return () => {
      live = false;
    };
  }, [deps]);

  const set = (k: keyof typeof values) => (e: { target: { value: string } }) => {
    setValues((v) => ({ ...v, [k]: e.target.value }));
    setError(null);
    setFieldErrors((f) => ({ ...f, [k]: undefined }));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy.current) return;
    const v = { name: values.name.trim(), email: values.email.trim(), password: values.password };
    // Rules are shown only when they are broken (decision 3), next to the field that broke them.
    const errs: FieldErrors = {};
    if (v.name.length < 1) errs.name = 'lnSuErrName';
    if (!EMAIL.test(v.email)) errs.email = 'lnSuErrEmail';
    if (v.password.length < 12) errs.password = 'lnSuPasswordRule';
    else if (v.password.length > 128) errs.password = 'lnSuPasswordMax';
    else if (v.password.toLowerCase() === v.email.toLowerCase()) errs.password = 'lnSuPasswordNotEmail';
    else if (weakPassword(v.password)) errs.password = 'lnSuPasswordWeak';
    if (!agreed) errs.terms = 'lnSuErrTerms';
    setFieldErrors(errs);
    if (Object.keys(errs).length) {
      setError(null);
      setRefused((n) => n + 1);
      return;
    }
    busy.current = true;
    setError(null);
    try {
      setPhase('solving');
      const challenge = await deps.post('/v1/public/challenge');
      if (challenge.status !== 200) throw new HttpFailure(challenge.status, codeOf(challenge.body));
      const altcha = await solveWithTimeout(challenge.body as AltchaChallenge, deps.solve);
      setPhase('sending');
      const res = await deps.post('/v1/public/signup', { name: v.name, email: v.email, password: v.password, altcha, terms: TERMS_VERSION, lang });
      if (res.status !== 201) throw new HttpFailure(res.status, codeOf(res.body));
      setPhase('done');
      deps.signIn(v.email);
    } catch (err) {
      setPhase('idle');
      setError(err instanceof HttpFailure ? signupErrorKey(err.status, err.code) : err instanceof SolveTimeoutError ? 'lnSuErrSolve' : 'lnSuErrUnavailable');
    } finally {
      busy.current = false;
    }
  };

  const working = phase === 'solving' || phase === 'sending' || phase === 'done';
  const fe = (k: keyof FieldErrors) => (fieldErrors[k] ? tx(lang, fieldErrors[k]!) : undefined);
  return (
    <div className="ln-page ln-su">
      <main className="ln-su__main" id="ln-main">
        <a className="ln-su__brand" href="/" aria-label="SamMeet">
          <Logo height={34} />
        </a>
        <section className="ln-su__card" aria-labelledby="ln-su-h">
          <div className="ln-su__head">
            <h1 className="ln-su__title" id="ln-su-h">
              {tx(lang, 'lnSuTitle')}
            </h1>
            <Segmented
              className="ln-su__langs"
              label={tx(lang, 'lnSuLang')}
              mode="pressed"
              variant="pill"
              value={lang}
              onChange={setLang}
              options={LANGS.map((l) => ({ id: l, label: l.toUpperCase(), lang: l }))}
            />
          </div>
          <p className="ln-su__lead">{tx(lang, 'lnSuLead')}</p>
          <form className="ln-su__form" onSubmit={submit} noValidate ref={form}>
            <TextField label={tx(lang, 'lnSuName')} value={values.name} onChange={set('name')} autoComplete="name" maxLength={80} required disabled={working} error={fe('name')} data-testid="su-name" />
            <TextField
              label={tx(lang, 'lnSuEmail')}
              type="email"
              value={values.email}
              onChange={set('email')}
              autoComplete="email"
              inputMode="email"
              maxLength={254}
              required
              disabled={working}
              error={fe('email')}
              data-testid="su-email"
            />
            <TextField
              label={tx(lang, 'lnSuPassword')}
              type="password"
              value={values.password}
              onChange={set('password')}
              autoComplete="new-password"
              hint={fieldErrors.password ? undefined : tx(lang, 'lnSuPasswordHint')}
              minLength={12}
              maxLength={128}
              required
              disabled={working}
              error={fe('password')}
              data-testid="su-password"
            />
            <div className="ln-su__terms">
              <Checkbox
                label={<TermsText lang={lang} text="lnSuTerms" />}
                checked={agreed}
                onChange={(e) => {
                  setAgreed(e.target.checked);
                  setFieldErrors((f) => ({ ...f, terms: undefined }));
                }}
                required
                disabled={working}
                aria-invalid={fieldErrors.terms ? true : undefined}
                aria-describedby={fieldErrors.terms ? 'su-terms-err' : undefined}
                data-testid="su-terms"
              />
              {fieldErrors.terms ? (
                <p className="dx-field__error" id="su-terms-err" role="alert">
                  {fe('terms')}
                </p>
              ) : null}
            </div>
            <div className="ln-su__actions">
              {error ? (
                <Alert tone="danger">
                  {tx(lang, error)}
                  {error === 'lnSuErrTaken' ? (
                    <>
                      {' '}
                      <a href="/app">{tx(lang, 'lnSignIn')}</a>
                    </>
                  ) : null}
                </Alert>
              ) : null}
              <p className="ln-su__status" role="status">
                {phase === 'solving' ? (
                  <>
                    <Spinner size={16} />
                    {tx(lang, 'lnSuSolving')}
                  </>
                ) : phase === 'sending' ? (
                  <>
                    <Spinner size={16} />
                    {tx(lang, 'lnSuCreating')}
                  </>
                ) : phase === 'done' ? (
                  tx(lang, 'lnSuDone')
                ) : null}
              </p>
              <Button type="submit" variant="primary" size="lg" fullWidth loading={working} disabled={phase === 'done'} data-testid="su-submit">
                {tx(lang, 'lnSuSubmit')}
              </Button>
            </div>
          </form>
          {providers.length ? (
            <div className="ln-su__social" data-testid="su-social">
              <p className="ln-su__or" aria-hidden="true">
                <span>{tx(lang, 'lnSuOr')}</span>
              </p>
              {providers.map((p) => (
                <Button
                  key={p}
                  variant="secondary"
                  size="lg"
                  fullWidth
                  disabled={working}
                  data-testid={`su-social-${p}`}
                  icon={<img src={p === 'google' ? '/brand/google-g.svg' : '/brand/microsoft.svg'} alt="" width={20} height={20} />}
                  aria-label={tx(lang, p === 'google' ? 'lnSuGoogle' : 'lnSuMicrosoft')}
                  onClick={() => (deps.social ?? defaultDeps.social!)(p, lang)}
                >
                  {/* The provider's name is the visible label, so both buttons fit side by side; the full phrase is the accessible name. */}
                  {p === 'google' ? 'Google' : 'Microsoft'}
                </Button>
              ))}
              <p className="ln-su__note">
                <TermsText lang={lang} text="lnSuTermsSocial" />
              </p>
            </div>
          ) : null}
          <p className="ln-su__foot">
            {tx(lang, 'lnSuHave')} <a href="/app">{tx(lang, 'lnSignIn')}</a>
          </p>
        </section>
        <a className="ln-su__home" href="/">
          ← {tx(lang, 'lnSuBack')}
        </a>
      </main>
    </div>
  );
}

/** A sentence that names the terms and the privacy notice, with both as links that open beside the half-filled form. */
function TermsText({ lang, text }: { lang: Lang; text: 'lnSuTerms' | 'lnSuTermsSocial' }) {
  const link = { terms: ['/terms', 'lnSuTermsLink'], privacy: ['/privacy', 'lnSuPrivacyLink'] } as const;
  return tx(lang, text)
    .split(/\{(terms|privacy)\}/)
    .map((part, i) => {
      if (i % 2 === 0) return part;
      const [href, key] = link[part as keyof typeof link];
      return (
        <a key={part} href={href} target="_blank" rel="noopener">
          {tx(lang, key)}
        </a>
      );
    });
}

class HttpFailure extends Error {
  constructor(
    public readonly status: number,
    public readonly code?: string,
  ) {
    super(`http ${status}`);
  }
}
