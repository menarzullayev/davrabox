import { QueryClientContext, useQuery } from '@tanstack/react-query';
import { useContext, useEffect } from 'react';
import { api } from '../api';
import { isActiveOrgAdmin } from '../admin/helpers';
import { freshToken } from '../auth';
import { FRESH } from '../data/freshness';
import { t, type Lang } from '../i18n';
import { managedOrg } from '../platform/manage';
import { IconChevronLeft } from '../ui';
import { navigate, onLinkClick } from './nav';
import { PLATFORM_PATH, PlatformOwner } from './platform-owner';

const useOwnOrgs = () => useQuery({ queryKey: ['orgs'], queryFn: async () => (await api.orgs(await freshToken())).items, ...FRESH.quiet, retry: false });

function Name() {
  const own = useOwnOrgs().data?.find((o) => o.active && o.kind !== 'personal');
  const name = managedOrg()?.name ?? own?.name;
  return name ? <span className="sh-orgname" data-testid="org-name">{name}</span> : null;
}

/** Whose HR and administration this is, under the panel's title. The platform administrator reads it in the path above the page. */
export function OrgName() {
  const platform = useContext(PlatformOwner);
  return useContext(QueryClientContext) && !platform ? <Name /> : null;
}

/**
 * The platform administrator finds an organisation in the table of organisations and opens it there; inside it, the path says
 * where they are and leads back (owner decision 2026-12-23: no picker on top). With no organisation open there is nothing to
 * show here, so they are taken to the table.
 */
function Path({ lang }: { lang: Lang }) {
  const own = useOwnOrgs();
  const none = managedOrg() === null && !own.isPending && !isActiveOrgAdmin(own.data);
  useEffect(() => {
    if (none) navigate(PLATFORM_PATH, { replace: true });
  }, [none]);
  if (none) return null;
  return (
    <nav className="sh-path" aria-label={t(lang, 'shPath')} data-testid="org-bar">
      <a href={PLATFORM_PATH} onClick={(e) => onLinkClick(e, PLATFORM_PATH)} data-testid="org-bar-back">
        <IconChevronLeft size={16} />
        {t(lang, 'saTitle')}
      </a>
      <span aria-hidden="true">/</span>
      <Name />
    </nav>
  );
}

export function OrgBar({ lang }: { lang: Lang }) {
  const platform = useContext(PlatformOwner);
  const data = useContext(QueryClientContext);
  if (!data) return null;
  // Phones have no side panel, so the name stands above the page there.
  return platform ? <Path lang={lang} /> : <p className="sh-orgline"><Name /></p>;
}
