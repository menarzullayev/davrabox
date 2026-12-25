import { useEffect, useRef, useState } from 'react';
import { t, type Key, type Lang } from '../i18n';
import { EmptyState, LoadingState, Alert, Badge, Button, Dialog, IconCalendar, Select } from '../ui';
import { dateText } from '../ui/dates';
import { Panel } from './Board';
import { LoadError } from './LoadError';
import type { BalanceType, HrClient, HrRequest, LedgerEntry, MyBalances, TeamBalances } from './hrApi';

const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ''));
const TZ = 'Asia/Tashkent';
export const KIND: Record<LedgerEntry['kind'], Key> = { accrual: 'balKindAccrual', deduction: 'balKindDeduction', adjustment: 'balKindAdjustment', expiry: 'balKindExpiry' };
/** At most two decimals, with the decimal comma of Uzbek and Russian. */
export const num = (n: number, lang: Lang) => (lang === 'en' ? String : (x: number) => String(x).replace('.', ','))(Number(n.toFixed(2)));
/** Days with at most two decimals, a trailing ",00" never shown. */
export const days = (n: number, lang: Lang) => fill(t(lang, 'balDaysN'), { n: num(n, lang) });

/**
 * Loads once per key; a failure is reported as text by the caller (failed = true). `version` or retry() loads the same thing again:
 * what is shown stays until the new answer.
 */
function useLoaded<T>(fn: () => Promise<T>, key: unknown[], version = 0) {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  const shown = useRef<unknown[]>(key);
  useEffect(() => {
    let live = true;
    if (key.some((k, i) => k !== shown.current[i])) setData(null);
    shown.current = key;
    setFailed(false);
    fn().then((d) => live && setData(d), () => live && setFailed(true));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...key, version, tries]);
  return { data, failed, retry: () => setTries((n) => n + 1) };
}

const FACTS: Array<[Key, 'carriedIn' | 'accrued' | 'used' | 'adjusted' | 'pending']> = [['balCarried', 'carriedIn'], ['balAccrued', 'accrued'], ['balUsed', 'used'], ['balAdjusted', 'adjusted'], ['balPending', 'pending']];

/** The employee's own balances: available, used, accrued and pending days per tracked leave type. */
export function MyBalancesPanel({ client, lang, version = 0 }: { client: HrClient; lang: Lang; version?: number }) {
  const r = useLoaded<MyBalances>(() => client.balances(), [client], version);
  return (
    <Panel title={`${t(lang, 'balTitle')}${r.data ? `, ${r.data.year}` : ''}`} icon={<IconCalendar size={20} />} testId="bal-mine">
      {r.failed && <div className="board__body"><LoadError lang={lang} text={t(lang, 'balLoadFailed')} retry={r.retry} /></div>}
      {!r.data && !r.failed && <div className="board__body board__wait"><LoadingState label={t(lang, 'hrLoading')} /></div>}
      {r.data && r.data.types.length === 0 && <EmptyState compact as="h3" title={t(lang, 'balNone')} />}
      {r.data && r.data.types.length > 0 && (
        <div className="hr-scroll">
          <table className="data board-table">
            <thead>
              <tr>
                <th scope="col">{t(lang, 'balType')}</th>
                <th scope="col">{t(lang, 'balAvailable')}</th>
                {FACTS.map(([k]) => <th key={k} scope="col">{t(lang, k)}</th>)}
              </tr>
            </thead>
            <tbody>
              {r.data.types.map((ty) => {
                const l = r.data!.balances.find((b) => b.typeId === ty.typeId);
                return (
                  <tr key={ty.typeId} data-testid="bal-type">
                    <th scope="row">{ty.name}</th>
                    <td data-label={t(lang, 'balAvailable')}><Badge tone={l && l.balance < 0 ? 'danger' : 'success'}>{days(l?.balance ?? 0, lang)}</Badge></td>
                    {FACTS.map(([k, f]) => <td key={k} data-label={t(lang, k)}>{days(l?.[f] ?? 0, lang)}</td>)}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

/** Before sending: how many days the request takes and whether it goes over the balance (never blocks sending). */
export function RequestBalanceHint({ client, lang, absenceTypeId, from, to, version = 0 }: { client: HrClient; lang: Lang; absenceTypeId: string; from: string; to: string; version?: number }) {
  const r = useLoaded(() => client.previewBalance(absenceTypeId, from, to), [client, absenceTypeId, from, to], version);
  if (!r.data || !r.data.tracked) return null;
  const p = r.data;
  return p.over > 0 ? (
    <Alert tone="warning"><span data-testid="bal-over">{fill(t(lang, 'balOver'), { n: num(p.over, lang) })}</span> {fill(t(lang, 'balPreview'), { days: num(p.days, lang), balance: num(p.balance, lang) })}</Alert>
  ) : (
    <p className="muted" data-testid="bal-fits">{fill(t(lang, 'balPreview'), { days: num(p.days, lang), balance: num(p.balance, lang) })}</p>
  );
}

/** The same warning for the manager, on a pending request (shown only for absence types that keep a balance). */
export function RequestBalanceNote({ r, lang }: { r: HrRequest; lang: Lang }) {
  const b = r.balance;
  if (!b) return null;
  const text = fill(t(lang, b.over > 0 ? 'balRequestOver' : 'balRequestFits'), { balance: num(b.balance, lang), days: num(b.days, lang), n: num(b.over, lang) });
  return b.over > 0 ? <Alert tone="warning"><span data-testid="bal-request-over">{text}</span></Alert> : <p className="muted">{text}</p>;
}

export function LedgerList({ items, lang }: { items: LedgerEntry[]; lang: Lang }) {
  if (!items.length) return <p className="muted">{t(lang, 'balNoEntries')}</p>;
  return (
    <ul data-testid="bal-ledger">
      {items.map((e) => (
        <li key={e.id}>
          {dateText(lang, new Date(e.createdAt), { timeZone: TZ })}: {t(lang, e.kind === 'adjustment' && !e.by && /^\d{4}$/u.test(e.note ?? '') ? 'balKindReturned' : KIND[e.kind])} <strong>{e.days > 0 ? '+' : ''}{num(e.days, lang)}</strong>
          {e.period ? ` (${e.period})` : ''}
          {e.note ? ` ${e.note}` : ''}
          {e.by ? ` - ${e.by}` : ''}
        </li>
      ))}
    </ul>
  );
}

function TypePicker({ types, lang, value, onChange }: { types: BalanceType[]; lang: Lang; value: string; onChange: (id: string) => void }) {
  return (
    <Select label={t(lang, 'balType')} value={value} onChange={(e) => onChange(e.target.value)} data-testid="bal-type-pick">
      {types.map((x) => (
        <option key={x.typeId} value={x.typeId}>{x.name}</option>
      ))}
    </Select>
  );
}

/** Managers see the balances of their departments (administrators: everyone); a row opens the employee's ledger for one type. `version` grows when a decision changed them. */
export function TeamBalancesView({ client, lang, version = 0 }: { client: HrClient; lang: Lang; version?: number }) {
  const r = useLoaded<TeamBalances>(() => client.teamBalances(), [client], version);
  const [typeId, setTypeId] = useState('');
  const [open, setOpen] = useState<{ id: string; name: string } | null>(null);
  const types = r.data?.types ?? [];
  const current = types.find((x) => x.typeId === typeId) ?? types[0];
  const ledger = useLoaded(() => (open && current ? client.ledger(current.typeId, open.id) : Promise.resolve(null)), [client, open?.id, current?.typeId]);
  return (
    <Panel
      title={t(lang, 'balTeam')}
      count={r.data?.items.length}
      tools={current ? <TypePicker types={types} lang={lang} value={current.typeId} onChange={setTypeId} /> : undefined}
      testId="bal-team"
    >
      {r.failed && <div className="board__body"><LoadError lang={lang} text={t(lang, 'balLoadFailed')} retry={r.retry} /></div>}
      {!r.data && !r.failed && <div className="board__body board__wait"><LoadingState label={t(lang, 'hrLoading')} /></div>}
      {r.data && !current && <EmptyState compact as="h3" title={t(lang, 'balNone')} />}
      {r.data && current && r.data.items.length === 0 && <EmptyState compact as="h3" title={t(lang, 'balNoTeam')} />}
      {r.data && current && r.data.items.length > 0 && (
        <div className="hr-scroll">
          <table className="data board-table">
            <thead>
              <tr>
                <th scope="col">{t(lang, 'balEmployee')}</th>
                <th scope="col">{t(lang, 'balAvailable')}</th>
                <th scope="col">{t(lang, 'balUsed')}</th>
                <th scope="col">{t(lang, 'balPending')}</th>
                <th scope="col" className="board-acts">{t(lang, 'admActions')}</th>
              </tr>
            </thead>
            <tbody>
              {r.data.items.map((e) => {
                const l = e.balances.find((b) => b.typeId === current.typeId);
                return (
                  <tr key={e.employeeId} data-testid="bal-team-row">
                    <th scope="row">{e.name}</th>
                    <td data-label={t(lang, 'balAvailable')}><Badge tone={l && l.balance < 0 ? 'danger' : 'success'}>{days(l?.balance ?? 0, lang)}</Badge></td>
                    <td data-label={t(lang, 'balUsed')}>{days(l?.used ?? 0, lang)}</td>
                    <td data-label={t(lang, 'balPending')}>{days(l?.pending ?? 0, lang)}</td>
                    <td className="board-acts board-acts--row"><Button size="sm" variant="secondary" onClick={() => setOpen({ id: e.employeeId, name: e.name })} data-testid="bal-open">{t(lang, 'balHistory')}</Button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <Dialog open={open !== null} onClose={() => setOpen(null)} title={open ? fill(t(lang, 'balHistoryOf'), { name: open.name }) : ''} closeLabel={t(lang, 'uiClose')}>
        {ledger.failed && <LoadError lang={lang} text={t(lang, 'balLoadFailed')} retry={ledger.retry} />}
        {open && ledger.data && <LedgerList items={ledger.data.items} lang={lang} />}
      </Dialog>
    </Panel>
  );
}
