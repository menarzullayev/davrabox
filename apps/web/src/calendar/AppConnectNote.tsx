import { useEffect, useState } from 'react';
import { t, type Lang } from '../i18n';
import { desktopShell } from '../platform/capacitor';
import { Alert, Button } from '../ui';

/**
 * In the installed apps the provider's consent page opens in the ordinary browser, which does not have the app's session, so
 * the connection made there could never be tied to the person. They connect on the website instead; the account is the same,
 * so the app sees it. `onReturn` re-reads the state when the person comes back to the app.
 */
export function AppConnectNote({ lang, onReturn }: { lang: Lang; onReturn: () => void }) {
  const [copied, setCopied] = useState(false);
  const address = `${location.origin}/profile`;
  useEffect(() => {
    const back = () => document.visibilityState === 'visible' && onReturn();
    document.addEventListener('visibilitychange', back);
    window.addEventListener('focus', back);
    return () => {
      document.removeEventListener('visibilitychange', back);
      window.removeEventListener('focus', back);
    };
  }, [onReturn]);
  const copy = () => void navigator.clipboard?.writeText(address).then(() => setCopied(true), () => undefined);
  return (
    <div data-testid="cal-app-note">
      <Alert tone="info">{t(lang, 'calAppNote').replace('{address}', address.replace(/^https?:\/\//, ''))}</Alert>
      {desktopShell() ? (
        <Button variant="secondary" size="sm" onClick={() => window.open(address, '_blank', 'noopener')}>
          {t(lang, 'calAppOpen')}
        </Button>
      ) : (
        <Button variant="secondary" size="sm" onClick={copy}>
          {t(lang, copied ? 'calAppCopied' : 'calAppCopy')}
        </Button>
      )}
    </div>
  );
}
