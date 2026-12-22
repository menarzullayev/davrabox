import { Alert, Button } from '../ui';
import { t, type Lang } from '../i18n';
import './joinLinkPrompt.css';

/**
 * A meeting link arrived from the app shell during a call: asks before leaving, never takes over the screen. It sits under the
 * call's top bar (it used to cover the control bar, Leave included, at the bottom of the screen).
 */
export function JoinLinkPrompt({ lang, code, onConfirm, onDismiss }: { lang: Lang; code: string; onConfirm: () => void; onDismiss: () => void }) {
  return (
    <div className="dv-joinlink" role="region" aria-label={t(lang, 'joinLinkGo')} data-testid="join-link-prompt">
      <Alert tone="warning">
        <div>{t(lang, 'joinLinkAsk').replace('{code}', code)}</div>
        <div className="dv-joinlink__actions">
          <Button size="sm" onClick={onConfirm} data-testid="join-link-go">
            {t(lang, 'joinLinkGo')}
          </Button>
          <Button size="sm" variant="secondary" onClick={onDismiss}>
            {t(lang, 'joinLinkStay')}
          </Button>
        </div>
      </Alert>
    </div>
  );
}
