import { QueryClientContext, useQuery } from '@tanstack/react-query';
import { useContext } from 'react';
import { freshToken } from '../auth';
import { FRESH } from '../data/freshness';
import { activeOrg, setActiveOrg } from '../platform/org';
import { t, type Lang } from '../i18n';
import { api, type OrgMembership } from '../api';
import { Select } from '../ui';

/**
 * "Organisation" of a person who belongs to several (decision 91): shown only with two or more. Choosing one remembers it in
 * this browser and reloads, so nothing of the previous organisation stays on the screen or in a cache. The account's personal
 * workspace (migration 049) is listed as "Personal account", never under its internal name.
 */
export function OrgSwitcher({ lang, orgs }: { lang: Lang; orgs: readonly OrgMembership[] }) {
  const usable = orgs.filter((o) => !o.disabled);
  if (usable.length < 2) return null;
  const current = usable.find((o) => o.active)?.slug ?? activeOrg() ?? usable[0]!.slug;
  return (
    <Select
      label={t(lang, 'shOrg')}
      value={current}
      onChange={(e) => {
        if (e.target.value === current) return;
        setActiveOrg(e.target.value);
        location.assign('/');
      }}
      className="hm-org"
      data-testid="org-switcher"
    >
      {usable.map((o) => (
        <option key={o.slug} value={o.slug}>
          {o.kind === 'personal' ? t(lang, 'orgPersonal') : o.role === 'org_admin' ? `${o.name} (${t(lang, 'orgAdminMark')})` : o.name}
        </option>
      ))}
    </Select>
  );
}

function OrgList({ lang }: { lang: Lang }) {
  const q = useQuery({ queryKey: ['orgs'], queryFn: async () => (await api.orgs(await freshToken())).items, ...FRESH.quiet, retry: false });
  return q.data ? <OrgSwitcher lang={lang} orgs={q.data} /> : null;
}

/** In the page header of the signed-in shell; renders nothing outside the app's data layer (tests, labs) or for one organisation. */
export function OrgSwitcherSlot({ lang }: { lang: Lang }) {
  return useContext(QueryClientContext) ? <OrgList lang={lang} /> : null;
}
