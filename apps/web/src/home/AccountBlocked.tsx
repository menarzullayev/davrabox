import { t, type Key, type Lang } from '../i18n';
import { ApiError, type UsableOrg } from '../api';
import { fmt } from '../call/announcer';
import { Alert, Button, Logo, LogoMark, type ThemeChoice } from '../ui';
import { AppearanceControls } from './AppearanceControls';

/** The refusals of AuthGuard that close the whole account, by the message the API sends with its 403. */
const REASONS: Readonly<Record<string, Key>> = {
  'organization suspended': 'acSuspended',
  'organization closed': 'acClosed',
  'account is disabled': 'acDisabled',
  'seat limit reached': 'acSeats',
};

/** Why nothing works for this account, or null when the error is about something else (network, one refused call). */
export function blockedKey(e: unknown): Key | null {
  return e instanceof ApiError && e.status === 403 ? (REASONS[e.detail] ?? null) : null;
}

export interface AccountBlockedProps {
  lang: Lang;
  onLang: (l: Lang) => void;
  theme: ThemeChoice;
  onTheme: (v: ThemeChoice) => void;
  reason: Key;
  busy: boolean;
  onRetry: () => void;
  onSignOut: () => void;
  /** The account's other organisations (its personal account included), where it still works. */
  others?: readonly UsableOrg[];
  onOrg?: (slug: string) => void;
}

/** Signed in, but the organisation is suspended or closed, or the account is blocked: the reason, "try again" and another account. */
export function AccountBlockedScreen({ lang, onLang, theme, onTheme, reason, busy, onRetry, onSignOut, others = [], onOrg }: AccountBlockedProps) {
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
      <main className="si__main" data-testid="account-blocked">
        <div className="si__copy">
          <section className="si__card" aria-labelledby="ac-blocked-h">
            <h1 className="si__card-title" id="ac-blocked-h">
              {t(lang, 'acBlockedTitle')}
            </h1>
            <div className="si__join">
              <Alert tone="warning">{t(lang, reason)}</Alert>
              {onOrg
                ? others.map((o) => (
                    <Button key={o.slug} variant="primary" size="lg" fullWidth onClick={() => onOrg(o.slug)} data-testid="ac-org">
                      {fmt(t(lang, 'acContinueIn'), { name: o.kind === 'personal' ? t(lang, 'orgPersonal') : o.name })}
                    </Button>
                  ))
                : null}
              <div className="si__pair">
                <Button variant={onOrg && others.length ? 'secondary' : 'primary'} size="lg" fullWidth onClick={onRetry} loading={busy} data-testid="ac-retry">
                  {t(lang, 'obSetupRetry')}
                </Button>
                <Button variant="ghost" size="md" fullWidth onClick={onSignOut} data-testid="ac-signout">
                  {t(lang, 'obSetupOther')}
                </Button>
              </div>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
