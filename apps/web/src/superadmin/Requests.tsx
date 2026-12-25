import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type PlatformOrgRequest } from '../api';
import { Panel } from '../attendance/Board';
import { t, type Lang } from '../i18n';
import { Alert, Button, EmptyState, IconMail, LoadingState, useToast } from '../ui';
import { dateText } from '../ui/dates';

export const REQUESTS_KEY = ['platform', 'org-requests'];
export const useOrgRequests = (getToken: () => Promise<string>, enabled = true) => useQuery({ queryKey: REQUESTS_KEY, queryFn: async () => api.platformOrgRequests(await getToken()), retry: false, enabled });

const contactHref = (c: string) => (c.startsWith('@') ? `https://t.me/${c.slice(1)}` : `tel:${c.replace(/[^\d+]/g, '')}`);

/** What organisations asked for through the "Contact us" form of the public page; the waiting ones first. */
export function Requests({ lang, getToken }: { lang: Lang; getToken: () => Promise<string> }) {
  const qc = useQueryClient();
  const toast = useToast();
  const list = useOrgRequests(getToken);
  const set = useMutation({
    mutationFn: async (v: { id: string; handled: boolean }) => api.platformSetRequestHandled(await getToken(), v.id, v.handled),
    onSuccess: () => qc.invalidateQueries({ queryKey: REQUESTS_KEY }),
    onError: () => toast({ tone: 'danger', title: t(lang, 'saErrGeneric') }),
  });
  const row = (r: PlatformOrgRequest, i: number) => (
    <tr key={r.id} data-testid="sa-request">
      <td className="board-table__n">{i + 1}</td>
      <th scope="row">{r.orgName}</th>
      <td data-label={t(lang, 'saColPerson')}>{r.name}</td>
      <td data-label={t(lang, 'saReqContact')}>
        <a href={contactHref(r.contact)} {...(r.contact.startsWith('@') ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>{r.contact}</a>
      </td>
      <td data-label={t(lang, 'saReqEmployees')}>{r.employees}</td>
      <td data-label={t(lang, 'saPlan')}>{r.plan === 'business' ? 'Business' : r.plan === 'enterprise' ? 'Enterprise' : '–'}</td>
      <td data-label={t(lang, 'saReqDate')}>{dateText(lang, new Date(r.createdAt))}</td>
      <td>
        <Button size="sm" variant={r.handled ? 'ghost' : 'secondary'} loading={set.isPending && set.variables.id === r.id} onClick={() => set.mutate({ id: r.id, handled: !r.handled })} data-testid="sa-request-handled">
          {t(lang, r.handled ? 'saReqReopen' : 'saReqDone')}
        </Button>
      </td>
    </tr>
  );
  return (
    <Panel title={t(lang, 'saTabRequests')} count={list.data?.items.length} icon={<IconMail size={20} />}>
      {list.isPending ? (
        <LoadingState label={t(lang, 'saLoading')} />
      ) : list.isError ? (
        <Alert tone="danger" title={t(lang, 'saLoadFailed')}>
          <Button onClick={() => void list.refetch()}>{t(lang, 'saRetry')}</Button>
        </Alert>
      ) : list.data.items.length === 0 ? (
        <EmptyState compact title={t(lang, 'saNoRequests')} description={t(lang, 'saNoRequestsHint')} />
      ) : (
        <div className="hr-scroll">
          <table className="data board-table" data-testid="sa-requests">
            <thead>
              <tr>
                <th scope="col" className="board-table__n">#</th>
                <th scope="col">{t(lang, 'saReqOrg')}</th>
                <th scope="col">{t(lang, 'saColPerson')}</th>
                <th scope="col">{t(lang, 'saReqContact')}</th>
                <th scope="col">{t(lang, 'saReqEmployees')}</th>
                <th scope="col">{t(lang, 'saPlan')}</th>
                <th scope="col">{t(lang, 'saReqDate')}</th>
                <th scope="col">{t(lang, 'saReqState')}</th>
              </tr>
            </thead>
            <tbody>{list.data.items.map(row)}</tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
