import { useEffect, useState } from 'react';
import { t, type Lang } from '../i18n';
import { Avatar, Button } from '../ui';
import { fmt } from './announcer';
import type { RemovedPerson } from './types';

/** Who the host side removed from this meeting and may not come back, with the way to let them (nothing while there is nobody). */
export function RemovedPeople({ lang, people, list, onAllow }: { lang: Lang; /** How many are in the meeting: the list is read again when it changes. */ people: number; list(): Promise<RemovedPerson[]>; onAllow(id: string): Promise<boolean> }) {
  const [items, setItems] = useState<RemovedPerson[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    list().then((r) => live && setItems(r), () => undefined);
    return () => void (live = false);
  }, [people, list]);
  if (items.length === 0) return null;
  return (
    <section className="dv-roster__requests" aria-label={t(lang, 'hcRemovedTitle')} data-testid="removed-people">
      <h3>{t(lang, 'hcRemovedTitle')} ({items.length})</h3>
      {items.map((r) => (
        <div className="dv-request" key={r.id}>
          <Avatar name={r.name} id={r.id} size={28} decorative />
          <span className="dv-request__name">{r.guest ? `${r.name} (${t(lang, 'hGuestLabel')})` : r.name}</span>
          <Button
            variant="secondary"
            size="sm"
            loading={busy === r.id}
            aria-label={fmt(t(lang, 'hcRemovedAllowAria'), { name: r.name })}
            onClick={() => {
              setBusy(r.id);
              void onAllow(r.id).then((ok) => {
                setBusy(null);
                if (ok) setItems((l) => l.filter((x) => x.id !== r.id));
              });
            }}
          >
            {t(lang, 'hcRemovedAllow')}
          </Button>
        </div>
      ))}
    </section>
  );
}
