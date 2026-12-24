import type { PlatformToday } from '../api';
import { NumberTiles, rowsOf, ShareLine, TodayPeople, type Filter } from '../attendance/TodayPeople';
import { t, type Lang } from '../i18n';
import { Select } from '../ui';
import { sumCounts } from './OrgsTable';

const rowsIn = (items: PlatformToday['items'], org: string) => items.filter((o) => !org || o.slug === org).flatMap((o) => rowsOf(o.lists, o.name));

/** The numbers of every organisation (or of the chosen one) above the tabs; a number opens its people. */
export function AllNumbers({ lang, items, org, filter, onFilter }: { lang: Lang; items: PlatformToday['items']; org: string; filter: Filter | null; onFilter: (f: Filter) => void }) {
  return (
    <div className="day-top" data-testid="sa-totals">
      <ShareLine c={sumCounts(items.filter((o) => !org || o.slug === org).map((o) => o.totals))} lang={lang} />
      <NumberTiles rows={rowsIn(items, org)} lang={lang} value={filter} onChange={onFilter} />
    </div>
  );
}

/** Today's people of every organisation in one table, or of the chosen organisation. */
export function AllPeople({ lang, items, org, onOrg, filter }: { lang: Lang; items: PlatformToday['items']; org: string; onOrg: (slug: string) => void; filter: Filter }) {
  return (
    <div data-testid="sa-today">
      <TodayPeople
        key={org}
        rows={rowsIn(items, org)}
        lang={lang}
        filter={filter}
        orgs
        tools={
          <Select label={t(lang, 'saColName')} value={org} onChange={(e) => onOrg(e.target.value)} data-testid="sa-today-org">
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
