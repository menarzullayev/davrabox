import { Alert, Button } from '../ui';
import { t, type Lang } from '../i18n';

/** A meeting link arrived from the app shell during a call: asks before leaving, never takes over the screen. */
export function JoinLinkPrompt({ lang, code, onConfirm, onDismiss }: { lang: Lang; code: string; onConfirm: () => void; onDismiss: () => void }) {
  return (
    <div style={{ position: 'fixed', insetInline: 12, bottom: 12, zIndex: 1000, maxWidth: 520, marginInline: 'auto' }} data-testid="join-link-prompt">
      <Alert tone="warning">
        <div>{t(lang, 'joinLinkAsk').replace('{code}', code)}</div>
        <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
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
