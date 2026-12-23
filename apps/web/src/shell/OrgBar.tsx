import { QueryClientContext, useQuery } from '@tanstack/react-query';
import { useContext } from 'react';
import { api } from '../api';
import { isActiveOrgAdmin } from '../admin/helpers';
import { freshToken } from '../auth';
import { FRESH } from '../data/freshness';
import { t, type Lang } from '../i18n';
import { managedOrg, setManagedOrg } from '../platform/manage';
import { ButtonLink, IconChevronLeft, Select } from '../ui';
import { PLATFORM_PATH, PlatformOwner } from './platform-owner';

const useOwnOrgs = () => useQuery({ queryKey: ['orgs'], queryFn: async () => (await api.orgs(await freshToken())).items, ...FRESH.quiet, retry: false });

function Name() {
  const own = useOwnOrgs().data?.find((o) => o.active && o.kind !== 'personal');
  const name = managedOrg()?.name ?? own?.name;
  return name ? <span className="sh-orgname" data-testid="org-name">{name}</span> : null;
}

/** Whose HR and administration this is, under the panel's title. */
export function OrgName() {
  return useContext(QueryClientContext) ? <Name /> : null;
}

/**
 * The platform administrator chooses the organisation whose HR and administration are shown. Choosing reloads the page, so
 * nothing of the previous organisation stays on the screen or in a cache. "All organisations" is the platform's own overview.
 */
function Picker({ lang }: { lang: Lang }) {
  const own = useOwnOrgs().data;
  const orgs = useQuery({ queryKey: ['platform', 'orgs'], queryFn: async () => (await api.platformOrgs(await freshToken())).items, retry: false }).data;
  if (!orgs) return null;
  const home = own?.find((o) => o.active && o.kind !== 'personal')?.slug ?? '';
  const current = managedOrg()?.slug ?? (isActiveOrgAdmin(own) ? home : '');
  return (
    <div className="sh-orgbar" data-testid="org-bar">
      <ButtonLink variant="secondary" href={PLATFORM_PATH} icon={<IconChevronLeft size={18} />}>
        {t(lang, 'saTitle')}
      </ButtonLink>
      <Select
        label={t(lang, 'shOrg')}
        value={current}
        data-testid="org-bar-select"
        onChange={(e) => {
          const slug = e.target.value;
          if (slug === '*') return location.assign(PLATFORM_PATH);
          const o = orgs.find((x) => x.slug === slug);
          if (!o || slug === current) return;
          // Their own organisation, where they are an administrator, needs no special access.
          setManagedOrg(slug === home && isActiveOrgAdmin(own) ? null : o);
          location.reload();
        }}
      >
        {current ? null : <option value="">{t(lang, 'shOrgPick')}</option>}
        <option value="*">{t(lang, 'shOrgAll')}</option>
        {orgs.map((o) => (
          <option key={o.slug} value={o.slug}>
            {o.name}
          </option>
        ))}
      </Select>
      <p className="muted">{t(lang, 'shOrgNote')}</p>
    </div>
  );
}

export function OrgBar({ lang }: { lang: Lang }) {
  const platform = useContext(PlatformOwner);
  const data = useContext(QueryClientContext);
  if (!data) return null;
  // Phones have no side panel, so the name stands above the page there.
  return platform ? <Picker lang={lang} /> : <p className="sh-orgline"><Name /></p>;
}
