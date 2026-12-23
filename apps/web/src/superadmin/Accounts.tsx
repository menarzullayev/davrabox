import { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type Plan, type PlatformAccount } from '../api';
import { fmt } from '../admin/helpers';
import { Panel } from '../attendance/Board';
import { t, type Lang } from '../i18n';
import { Alert, Button, EmptyState, IconUsers, LoadingState, Select, TextField, useToast } from '../ui';
import { dateText } from '../ui/dates';

const PAGE = 50;
const SEARCH_PAUSE_MS = 300;

/** Changes the plan of an organisation or an account and refreshes what the console shows. */
export function useSetPlan(lang: Lang, getToken: () => Promise<string>) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: async (v: { id: string; name: string; plan: Plan }) => api.platformSetPlan(await getToken(), v.id, v.plan),
    onSuccess: (_r, v) => {
      toast({ tone: 'success', title: fmt(t(lang, v.plan === 'max' ? 'saPlanMaxGiven' : 'saPlanStdGiven'), { name: v.name }) });
      return qc.invalidateQueries({ queryKey: ['platform'] });
    },
    onError: () => toast({ tone: 'danger', title: t(lang, 'saErrGeneric') }),
  });
}

/** Personal accounts: who opened one, and which plan their meetings run on. */
export function Accounts({ lang, getToken }: { lang: Lang; getToken: () => Promise<string> }) {
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);
  useEffect(() => {
    const id = setTimeout(() => {
      setQ(text.trim());
      setPage(0);
    }, SEARCH_PAUSE_MS);
    return () => clearTimeout(id);
  }, [text]);
  const list = useQuery({ queryKey: ['platform', 'accounts', q, page], queryFn: async () => api.platformAccounts(await getToken(), q, page * PAGE), placeholderData: keepPreviousData, retry: false });
  const set = useSetPlan(lang, getToken);
  const row = (a: PlatformAccount, i: number) => {
    const saving = set.isPending && set.variables.id === a.id;
    return (
      <tr key={a.id} data-testid="sa-account">
        <td className="board-table__n">{page * PAGE + i + 1}</td>
        <th scope="row">{a.name}</th>
        <td data-label={t(lang, 'saColEmail')}>{a.email}</td>
        <td data-label={t(lang, 'saColCreated')}>{dateText(lang, new Date(a.createdAt))}</td>
        <td data-label={t(lang, 'saPlan')}>
          <Select aria-label={`${t(lang, 'saPlan')}: ${a.name}`} value={saving ? set.variables.plan : a.plan} disabled={saving} onChange={(e) => set.mutate({ id: a.id, name: a.name, plan: e.target.value as Plan })} data-testid="sa-account-plan">
            <option value="standard">{t(lang, 'saPlanStd')}</option>
            <option value="max">{t(lang, 'saPlanMax')}</option>
          </Select>
        </td>
      </tr>
    );
  };
  const total = list.data?.total ?? 0;
  return (
    <Panel
      title={t(lang, 'saTabAccounts')}
      count={list.data ? total : undefined}
      icon={<IconUsers size={20} />}
      tools={<TextField type="search" label={t(lang, 'saAccountSearch')} placeholder={t(lang, 'saAccountSearch')} value={text} maxLength={100} onChange={(e) => setText(e.target.value)} autoComplete="off" data-testid="sa-account-search" />}
    >
      {list.isPending ? (
        <LoadingState label={t(lang, 'saLoading')} />
      ) : list.isError ? (
        <Alert tone="danger" title={t(lang, 'saLoadFailed')}>
          <Button onClick={() => void list.refetch()}>{t(lang, 'saRetry')}</Button>
        </Alert>
      ) : list.data.items.length === 0 ? (
        <div role="status">
          <EmptyState compact title={t(lang, 'saNoAccounts')} />
        </div>
      ) : (
        <>
          <div className="hr-scroll">
            <table className="data board-table" data-testid="sa-accounts">
              <thead>
                <tr>
                  <th scope="col" className="board-table__n">#</th>
                  <th scope="col">{t(lang, 'saColPerson')}</th>
                  <th scope="col">{t(lang, 'saColEmail')}</th>
                  <th scope="col">{t(lang, 'saColCreated')}</th>
                  <th scope="col">{t(lang, 'saPlan')}</th>
                </tr>
              </thead>
              <tbody>{list.data.items.map(row)}</tbody>
            </table>
          </div>
          {total > PAGE ? (
            <div className="sa__pages">
              <Button size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>{t(lang, 'saPrev')}</Button>
              <Button size="sm" disabled={(page + 1) * PAGE >= total} onClick={() => setPage(page + 1)}>{t(lang, 'saNext')}</Button>
            </div>
          ) : null}
        </>
      )}
    </Panel>
  );
}
