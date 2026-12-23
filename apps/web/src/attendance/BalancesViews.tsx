import { useEffect, useState } from 'react';
import { t, type Key, type Lang } from '../i18n';
import { EmptyState, ActionBar, Alert, Badge, Button, Dialog, Select } from '../ui';
import { dateText } from '../ui/dates';
import { Panel } from './Board';
import type { BalanceLine, BalanceType, HrClient, HrRequest, LedgerEntry, MyBalances, TeamBalances } from './hrApi';

const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ''));
const TZ = 'Asia/Tashkent';
export const KIND: Record<LedgerEntry['kind'], Key> = { accrual: 'balKindAccrual', deduction: 'balKindDeduction', adjustment: 'balKindAdjustment', expiry: 'balKindExpiry' };
/** Days with at most two decimals, a trailing ",00" never shown. */
export const days = (n: number, lang: Lang) => fill(t(lang, 'balDaysN'), { n: Number(n.toFixed(2)) });

/** Loads once per key; a failure is reported as text by the caller (null data and failed = true). */
function useLoaded<T>(fn: () => Promise<T>, key: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    setData(null);
    setFailed(false);
    fn().then((d) => live && setData(d), () => live && setFailed(true));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, key);
  return { data, failed };
}

function LineFacts({ l, lang }: { l: BalanceLine; lang: Lang }) {
  const facts: Array<[Key, number]> = [['balCarried', l.carriedIn], ['balAccrued', l.accrued], ['balUsed', l.used], ['balAdjusted', l.adjusted], ['balPending', l.pending]];
  return (
    <dl className="hr-facts">
      {facts.map(([k, v]) => (
        <div key={k}>
          <dt>{t(lang, k)}</dt>
          <dd>{days(v, lang)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The employee's own balances: available, used, accrued and pending days per tracked leave type. */
export function MyBalancesPanel({ client, lang, version = 0 }: { client: HrClient; lang: Lang; version?: number }) {
  const r = useLoaded<MyBalances>(() => client.balances(), [client, version]);
  return (
    <section aria-labelledby="bal-mine" className="adm-stack" data-testid="bal-mine">
      <h3 id="bal-mine">{t(lang, 'balTitle')}{r.data ? `, ${r.data.year}` : ''}</h3>
      {r.failed && <Alert tone="danger">{t(lang, 'balLoadFailed')}</Alert>}
      {r.data && r.data.types.length === 0 && <p className="muted">{t(lang, 'balNone')}</p>}
      {r.data && r.data.types.length > 0 && (
        <div className="hr-bal-grid">
          {r.data.types.map((ty) => {
            const l = r.data!.balances.find((b) => b.typeId === ty.typeId);
            return (
              <div key={ty.typeId} className="hr-bal" data-testid="bal-type">
                <strong>{ty.name}</strong>: {t(lang, 'balAvailable')} <Badge tone={l && l.balance < 0 ? 'danger' : 'success'}>{days(l?.balance ?? 0, lang)}</Badge>
                {l && <LineFacts l={l} lang={lang} />}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

/** Before sending: how many days the request takes and whether it goes over the balance (never blocks sending). */
export function RequestBalanceHint({ client, lang, absenceTypeId, from, to, version = 0 }: { client: HrClient; lang: Lang; absenceTypeId: string; from: string; to: string; version?: number }) {
  const r = useLoaded(() => client.previewBalance(absenceTypeId, from, to), [client, absenceTypeId, from, to, version]);
  if (!r.data || !r.data.tracked) return null;
  const p = r.data;
  return p.over > 0 ? (
    <Alert tone="warning"><span data-testid="bal-over">{fill(t(lang, 'balOver'), { n: Number(p.over.toFixed(2)) })}</span> {fill(t(lang, 'balPreview'), { days: p.days, balance: Number(p.balance.toFixed(2)) })}</Alert>
  ) : (
    <p className="muted" data-testid="bal-fits">{fill(t(lang, 'balPreview'), { days: p.days, balance: Number(p.balance.toFixed(2)) })}</p>
  );
}

/** The same warning for the manager, on a pending request (shown only for absence types that keep a balance). */
export function RequestBalanceNote({ r, lang }: { r: HrRequest; lang: Lang }) {
  const b = r.balance;
  if (!b) return null;
  const text = fill(t(lang, b.over > 0 ? 'balRequestOver' : 'balRequestFits'), { balance: Number(b.balance.toFixed(2)), days: b.days, n: Number(b.over.toFixed(2)) });
  return b.over > 0 ? <Alert tone="warning"><span data-testid="bal-request-over">{text}</span></Alert> : <p className="muted">{text}</p>;
}

export function LedgerList({ items, lang }: { items: LedgerEntry[]; lang: Lang }) {
  if (!items.length) return <p className="muted">{t(lang, 'balNoEntries')}</p>;
  return (
    <ul data-testid="bal-ledger">
      {items.map((e) => (
        <li key={e.id}>
          {dateText(lang, new Date(e.createdAt), { timeZone: TZ })}: {t(lang, KIND[e.kind])} <strong>{e.days > 0 ? '+' : ''}{Number(e.days.toFixed(2))}</strong>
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

/** Managers see the balances of their departments (administrators: everyone); a row opens the employee's ledger for one type. */
export function TeamBalancesView({ client, lang }: { client: HrClient; lang: Lang }) {
  const r = useLoaded<TeamBalances>(() => client.teamBalances(), [client]);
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
      {r.failed && <Alert tone="danger">{t(lang, 'balLoadFailed')}</Alert>}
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
                    <td className="board-acts"><Button size="sm" variant="secondary" onClick={() => setOpen({ id: e.employeeId, name: e.name })} data-testid="bal-open">{t(lang, 'balHistory')}</Button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <Dialog open={open !== null} onClose={() => setOpen(null)} title={open ? fill(t(lang, 'balHistoryOf'), { name: open.name }) : ''} closeLabel={t(lang, 'uiClose')}>
        {ledger.failed && <Alert tone="danger">{t(lang, 'balLoadFailed')}</Alert>}
        {open && ledger.data && <LedgerList items={ledger.data.items} lang={lang} />}
      </Dialog>
    </Panel>
  );
}
