import { useMemo, useState } from 'react';
import type { PlatformToday } from '../api';
import { rowsOf, TodayPeople } from '../attendance/TodayPeople';
import { t, type Lang } from '../i18n';
import { Select } from '../ui';

/** Today's people of every organisation in one table, or of the chosen organisation. */
export function AllPeople({ lang, items }: { lang: Lang; items: PlatformToday['items'] }) {
  const [org, setOrg] = useState('');
  const rows = useMemo(() => items.filter((o) => !org || o.slug === org).flatMap((o) => rowsOf(o.lists, o.name)), [items, org]);
  return (
    <div data-testid="sa-today">
      <TodayPeople
        key={org}
        rows={rows}
        lang={lang}
        orgs
        tools={
          <Select label={t(lang, 'saColName')} value={org} onChange={(e) => setOrg(e.target.value)} data-testid="sa-today-org">
            <option value="">{t(lang, 'shOrgAll')}</option>
            {items.map((o) => (
              <option key={o.slug} value={o.slug}>{o.name}</option>
            ))}
          </Select>
        }
      />
    </div>
  );
}
