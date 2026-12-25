import { useState } from 'react';
import type { Lang } from '../i18n';
import { Alert, Button } from '../ui';
import { rt } from './i18n-requests';

/** A list that did not load, with the way to try again: the Android app has no reload button. */
export function LoadError({ lang, text, retry }: { lang: Lang; text: string; retry: () => Promise<unknown> | void }) {
  const [busy, setBusy] = useState(false);
  const again = async () => {
    setBusy(true);
    await retry();
    setBusy(false);
  };
  return (
    <Alert tone="danger" title={text}>
      <Button size="sm" variant="secondary" loading={busy} onClick={() => void again()} data-testid="hr-retry">{rt(lang, 'retry')}</Button>
    </Alert>
  );
}
