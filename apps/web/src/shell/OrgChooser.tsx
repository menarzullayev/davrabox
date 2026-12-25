import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { freshToken } from '../auth';
import { t, type Lang } from '../i18n';
import { PageHead } from '../pages/PageHead';
import { setManagedOrg } from '../platform/manage';
import { Alert, Button, EmptyState, LoadingState } from '../ui';

/**
 * Attendance, orders and settings belong to one organisation. The platform administrator who opens one of them with no
 * organisation open names it here and stays on the page they asked for.
 */
export default function OrgChooser({ lang }: { lang: Lang }) {
  const orgs = useQuery({ queryKey: ['platform', 'orgs'], queryFn: async () => (await api.platformOrgs(await freshToken())).items, retry: false });
  const items = orgs.data?.filter((o) => !o.suspended);
  return (
    <main id="hm-main" className="home hm-main" tabIndex={-1} data-testid="org-chooser">
      <PageHead title={t(lang, 'shPickOrg')} lead={t(lang, 'shPickOrgLead')} />
      {orgs.isError ? (
        <Alert tone="danger" title={t(lang, 'saLoadFailed')}>
          <Button onClick={() => void orgs.refetch()}>{t(lang, 'saRetry')}</Button>
        </Alert>
      ) : !items ? (
        <LoadingState label={t(lang, 'saLoading')} />
      ) : items.length === 0 ? (
        <EmptyState title={t(lang, 'saEmpty')} />
      ) : (
        <ul className="sh-orgs">
          {items.map((o) => (
            <li key={o.id}>
              <Button
                variant="secondary"
                data-testid="org-choice"
                onClick={() => {
                  setManagedOrg(o);
                  location.reload(); // a fresh page, so nothing of another organisation stays in a cache
                }}
              >
                {o.name}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
