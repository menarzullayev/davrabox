import { useCallback, useEffect, useRef, useState } from 'react';
import { t, type Key, type Lang } from '../i18n';
import { ApiError } from '../api';
import { Alert, Button, Logo, LogoMark, Spinner, type ThemeChoice } from '../ui';
import { AppearanceControls } from './AppearanceControls';
import { tx } from './text';

export interface PersonalSetupProps {
  lang: Lang;
  onLang: (l: Lang) => void;
  theme: ThemeChoice;
  onTheme: (v: ThemeChoice) => void;
  email: string;
  /** Opens (or finds) the account's personal workspace: POST /v1/onboarding/personal, then a fresh token. Rejects with ApiError. */
  onEnsure: () => Promise<void>;
  onSignOut: () => void;
}

/** Maps the refusals of the personal set-up to the sign-up form's messages (same causes, same words). */
export function setupErrorKey(e: unknown): Key {
  if (!(e instanceof ApiError)) return 'lnSuErrUnavailable';
  if (e.status === 409) return 'obErrEmailTaken';
  if (e.status === 422) return 'lnSuErrDisposable';
  if (e.status === 429) return 'lnSuErrRate';
  if (e.status === 503 && e.code === 'daily_cap') return 'lnSuErrCap';
  if (e.status === 503) return 'lnSuErrUnavailable';
  if (e.status === 401 || e.status === 403) return 'obErrNotAllowed';
  return 'lnSuErrGeneric';
}

/**
 * An account without any workspace (a first sign-in through Google or Microsoft): there is nothing to ask (owner decision
 * 2026-12-22, no organisation step), so the personal workspace is opened at once and the person lands on the meetings home.
 * Only a refusal is shown, with "try again" and "use another account".
 */
export function PersonalSetupScreen({ lang, onLang, theme, onTheme, email, onEnsure, onSignOut }: PersonalSetupProps) {
  const [error, setError] = useState<Key | null>(null);
  const [busy, setBusy] = useState(false);
  const started = useRef(false);

  const run = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      await onEnsure();
    } catch (e) {
      setError(setupErrorKey(e));
    } finally {
      setBusy(false);
    }
  }, [onEnsure]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void run();
  }, [run]);

  return (
    <div className="si">
      <header className="si__bar">
        <span className="si__logo si__logo--full">
          <Logo height={26} title={t(lang, 'appName')} />
        </span>
        <span className="si__logo si__logo--mark">
          <LogoMark size={30} title={t(lang, 'appName')} />
        </span>
        <div className="si__tools">
          <AppearanceControls lang={lang} onLang={onLang} theme={theme} onTheme={onTheme} />
        </div>
      </header>
      <main className="si__main" data-testid="personal-setup">
        <div className="si__copy">
          <section className="si__card" aria-labelledby="ob-setup-h" aria-busy={busy}>
            <h1 className="si__card-title" id="ob-setup-h">
              {tx(lang, 'obSetupTitle')}
            </h1>
            <p className="si__card-text">{tx(lang, 'obSetupText', { email })}</p>
            {error ? (
              <div className="si__join">
                <Alert tone="danger">{tx(lang, error)}</Alert>
                <Button variant="primary" size="lg" fullWidth onClick={() => void run()} loading={busy} data-testid="ob-retry">
                  {tx(lang, 'obSetupRetry')}
                </Button>
                <Button variant="ghost" size="md" fullWidth onClick={onSignOut} disabled={busy} data-testid="ob-signout">
                  {tx(lang, 'obSetupOther')}
                </Button>
              </div>
            ) : (
              <p className="si__hint" role="status">
                <Spinner size={16} /> {tx(lang, 'obSetupWorking')}
              </p>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
