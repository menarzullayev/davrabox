import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { ApiError } from '../http';
import { t, type Lang } from '../i18n';
import { PageHead } from '../pages/PageHead';
import { isCapacitorShell } from '../platform/capacitor';
import { Alert, Badge, Button, ConfirmDialog, DateTimePicker, Dialog, EmptyState, IconFile, IconPlus, LoadingState, Select, TextArea, TextField } from '../ui';
import { monthYearText } from '../ui/dates';
import { Panel } from './Board';
import type { HrClient, HrOrder, NewOrder, OrderKind, OrdersPage } from './hrApi';
import { day, thisMonth } from './HrViews';
import { kindName, ot, type OrdKey } from './i18n-orders';
import { norm } from './TodayPeople';
import './attendance.css';
import './orders.css';

const KINDS: OrderKind[] = ['hire', 'dismiss', 'transfer', 'leave', 'trip', 'reward', 'reprimand', 'other'];
/** Which dates an order of a kind has: a period, one day (its label), or none. */
const START: Partial<Record<OrderKind, OrdKey>> = { hire: 'startHire', dismiss: 'startDismiss', transfer: 'startTransfer' };
const isAway = (k: OrderKind) => k === 'leave' || k === 'trip';
const todayYmd = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Tashkent' });

const ERRORS: Record<string, OrdKey> = { number_taken: 'errTaken', absence_overlap: 'errOverlap', own_request: 'errOwn', bad_dates: 'errDates' };
function errorText(lang: Lang, e: unknown): string {
  const code = e instanceof ApiError ? e.code : undefined;
  const month = e instanceof ApiError ? /^(\d{4})-(\d{2})$/u.exec(String(e.extra?.month)) : null;
  if (code === 'month_closed' && month) return ot(lang, 'errClosed', { m: monthYearText(lang, new Date(Number(month[1]), Number(month[2]) - 1, 1)) });
  return ot(lang, (code && ERRORS[code]) || 'errFailed');
}

const period = (o: HrOrder, lang: Lang) => (o.from ? (o.to && o.to !== o.from ? `${day(o.from, lang)} – ${day(o.to, lang)}` : day(o.from, lang)) : '–');

/** The organisation's register of HR orders: a year's list, a new order, one order to read and print, cancelling one. */
export function OrdersView({ client, lang }: { client: HrClient; lang: Lang }) {
  const thisYear = Number(thisMonth().slice(0, 4));
  const [year, setYear] = useState(thisYear);
  const [page, setPage] = useState<OrdersPage | null>(null);
  const [failed, setFailed] = useState(false);
  const [kind, setKind] = useState<OrderKind | ''>('');
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<HrOrder | null>(null);
  const [doomed, setDoomed] = useState<HrOrder | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const seq = useRef(0); // an answer to an older year is dropped

  const load = useCallback(async () => {
    const n = ++seq.current;
    setFailed(false);
    try {
      const r = await client.orders(year);
      if (n === seq.current) setPage(r);
    } catch {
      if (n === seq.current) setFailed(true);
    }
  }, [client, year]);
  useEffect(() => {
    setPage(null);
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  const revoke = async () => {
    if (!doomed) return;
    setBusy(true);
    setErr(null);
    try {
      await client.cancelOrder(doomed.id);
      setDoomed(null);
      await load();
    } catch (e) {
      setErr(errorText(lang, e));
    } finally {
      setBusy(false);
    }
  };
  const shown = page?.items.filter((o) => (!kind || o.kind === kind) && norm(`${o.number} ${o.employee ?? ''}`).includes(norm(q.trim()))) ?? [];

  return (
    <section aria-labelledby="hr-orders" className="adm-stack hr-view">
      <PageHead
        title={t(lang, 'hrTabOrders')}
        titleId="hr-orders"
        lead={ot(lang, 'lead')}
        actions={<Button variant="primary" icon={<IconPlus size={18} />} disabled={!page} onClick={() => setAdding(true)} data-testid="order-add">{ot(lang, 'add')}</Button>}
      />
      <div className="hr-filters">
        <Select label={ot(lang, 'year')} value={String(year)} onChange={(e) => setYear(Number(e.target.value))} data-testid="order-year">
          {Array.from({ length: 6 }, (_, i) => thisYear + 1 - i).map((y) => <option key={y} value={y}>{y}</option>)}
        </Select>
        <Select label={ot(lang, 'kind')} value={kind} onChange={(e) => setKind(e.target.value as OrderKind | '')} data-testid="order-filter">
          <option value="">{ot(lang, 'all')}</option>
          {KINDS.map((k) => <option key={k} value={k}>{kindName(lang, k)}</option>)}
        </Select>
        <TextField type="search" label={ot(lang, 'search')} value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
      </div>
      {failed ? (
        <Alert tone="danger" title={ot(lang, 'loadFailed')}>
          <Button onClick={() => void load()}>{ot(lang, 'retry')}</Button>
        </Alert>
      ) : !page ? (
        <LoadingState label={ot(lang, 'loading')} />
      ) : (
        <Panel title={t(lang, 'hrTabOrders')} icon={<IconFile size={20} />} count={shown.length}>
          {shown.length === 0 ? (
            <EmptyState compact title={page.items.length ? ot(lang, 'noMatch') : ot(lang, 'empty', { y: String(year) })} description={page.items.length ? undefined : ot(lang, 'emptyHint')} />
          ) : (
            <div className="hr-scroll">
              <table className="data board-table ord-table">
                <thead>
                  <tr>
                    {(['number', 'date', 'kind', 'employee', 'period', 'state'] as const).map((k) => <th key={k} scope="col">{ot(lang, k)}</th>)}
                    <th scope="col"><span className="dx-sr-only">{ot(lang, 'open')}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((o) => (
                    <tr key={o.id} data-testid="order-row">
                      <th scope="row">№ {o.number}</th>
                      <td data-label={ot(lang, 'date')}>{day(o.date, lang)}</td>
                      <td data-label={ot(lang, 'kind')}>{kindName(lang, o.kind)}</td>
                      <td data-label={ot(lang, 'employee')}>{o.employee ?? '–'}</td>
                      <td data-label={ot(lang, 'period')}>{period(o, lang)}</td>
                      <td data-label={ot(lang, 'state')}>
                        <span className="ord-state">
                          <Badge tone={o.cancelledAt ? 'neutral' : 'success'} dot>{ot(lang, o.cancelledAt ? 'cancelled' : 'active')}</Badge>
                          {o.inTimesheet && !o.cancelledAt ? <Badge>{ot(lang, 'inTimesheet')}</Badge> : null}
                        </span>
                      </td>
                      <td className="board-acts">
                        <Button size="sm" variant="secondary" onClick={() => setOpen(o)} aria-label={`${ot(lang, 'open')}: № ${o.number}`} data-testid="order-open">{ot(lang, 'open')}</Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}
      {adding && page ? (
        <OrderForm
          client={client}
          lang={lang}
          page={page}
          year={year}
          onClose={() => setAdding(false)}
          onSaved={(y) => {
            setAdding(false);
            if (y === year) void load();
            else setYear(y); // the order is in the year of its date
          }}
        />
      ) : null}
      <Dialog
        open={open !== null}
        onClose={() => setOpen(null)}
        wide
        title={open ? ot(lang, 'docTitle', { n: open.number }) : ''}
        closeLabel={ot(lang, 'close')}
        footer={
          <>
            {open && !open.cancelledAt ? (
              <Button variant="danger-ghost" onClick={() => { setErr(null); setDoomed(open); setOpen(null); }} data-testid="order-revoke">{ot(lang, 'revoke')}</Button>
            ) : null}
            {/* The Android app's web view cannot print. */}
            {isCapacitorShell() ? <p className="muted ord-app">{ot(lang, 'printApp')}</p> : <Button variant="primary" onClick={() => window.print()} data-testid="order-print">{ot(lang, 'print')}</Button>}
          </>
        }
      >
        {open ? <div data-testid="order-doc"><OrderDoc o={open} organization={page?.organization ?? ''} lang={lang} /></div> : null}
      </Dialog>
      {open ? createPortal(<div className="ord-print" data-testid="order-paper"><OrderDoc o={open} organization={page?.organization ?? ''} lang={lang} /></div>, document.body) : null}
      <ConfirmDialog
        open={doomed !== null}
        title={ot(lang, 'revokeTitle')}
        message={doomed ? `${ot(lang, 'revokeAsk', { n: doomed.number })}${doomed.inTimesheet ? ` ${ot(lang, 'revokeTimesheet')}` : ''}` : ''}
        confirmLabel={ot(lang, 'revoke')}
        cancelLabel={ot(lang, 'keep')}
        closeLabel={ot(lang, 'close')}
        danger
        busy={busy}
        error={err}
        onConfirm={() => void revoke()}
        onCancel={() => setDoomed(null)}
        confirmTestId="order-revoke-yes"
      />
    </section>
  );
}

/** The order as a sheet of paper: read in the dialog, and once more at the end of the page for the printer (orders.css). */
function OrderDoc({ o, organization, lang }: { o: HrOrder; organization: string; lang: Lang }) {
  const lines: Array<[OrdKey, string | null]> = [['employee', o.employee], ['department', o.department], ['period', o.from ? period(o, lang) : null]];
  return (
    <article className="ord-doc">
      <p className="ord-doc__org">{organization}</p>
      <p className="ord-doc__title">{ot(lang, 'docTitle', { n: o.number })}</p>
      <p className="ord-doc__date">{day(o.date, lang)}</p>
      {o.cancelledAt ? <p className="ord-doc__void">{ot(lang, 'cancelled')}: {day(o.cancelledAt, lang)}</p> : null}
      <p className="ord-doc__kind">{kindName(lang, o.kind)}</p>
      <dl>
        {lines.map(([k, v]) => (v ? <div key={k}><dt>{ot(lang, k)}</dt><dd>{v}</dd></div> : null))}
      </dl>
      {o.body ? <p className="ord-doc__body">{o.body}</p> : null}
      <div className="ord-doc__sign">
        <span>{ot(lang, 'docHead')}</span>
        {o.employee ? <span>{ot(lang, 'docSeen')}</span> : null}
      </div>
    </article>
  );
}

function OrderForm({ client, lang, page, year, onClose, onSaved }: { client: HrClient; lang: Lang; page: OrdersPage; year: number; onClose: () => void; onSaved: (year: number) => void }) {
  const today = todayYmd();
  const [first] = useState<NewOrder>({ number: page.nextNumber, date: today.startsWith(String(year)) ? today : '', kind: 'leave', employeeId: null, from: null, to: null, body: '', absenceTypeId: null });
  const [f, setF] = useState(first);
  const [numbered, setNumbered] = useState({ year, own: false }); // the year the suggested number is of; own: typed by the person
  const [leaving, setLeaving] = useState(false);
  const asked = useRef(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const change = (p: Partial<NewOrder>) => setF((x) => ({ ...x, ...p }));
  const away = isAway(f.kind);
  const start = START[f.kind];
  const backwards = Boolean(away && f.from && f.to && f.to < f.from);
  // Numbers start again every year: a date in another year gets that year's next number, unless the person typed one.
  const pickDate = async (date: string) => {
    const y = Number(date.slice(0, 4));
    change({ date });
    if (!y || numbered.own || y === numbered.year) return;
    const n = ++asked.current;
    setNumbered({ year: y, own: false });
    change({ number: '' });
    const next = await client.orders(y).then((r) => r.nextNumber, () => ''); // unknown: the person writes it
    if (n === asked.current) change({ number: next });
  };
  const typed = numbered.own || (Object.keys(first) as Array<keyof NewOrder>).some((k) => k !== 'number' && f[k] !== first[k]);
  const close = () => (typed ? setLeaving(true) : onClose());
  const ready = Boolean(f.number.trim() && f.date && (f.employeeId || f.kind === 'other') && (!away || (f.from && f.to && f.to >= f.from)));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setErr(null);
    try {
      await client.createOrder({ ...f, number: f.number.trim(), from: away || start ? f.from : null, to: away ? f.to : null, absenceTypeId: away ? f.absenceTypeId : null });
      onSaved(Number(f.date.slice(0, 4)));
    } catch (x) {
      setErr(errorText(lang, x));
      setBusy(false);
    }
  };
  return (
    <>
    <Dialog
      open
      onClose={close}
      dismissible={!busy}
      dismissOnBackdrop={false}
      title={ot(lang, 'add')}
      closeLabel={ot(lang, 'close')}
      footer={
        <>
          <Button variant="secondary" onClick={close} disabled={busy}>{ot(lang, 'cancel')}</Button>
          <Button type="submit" form="order-f" variant="primary" loading={busy} disabled={!ready} data-testid="order-save">{ot(lang, 'save')}</Button>
        </>
      }
    >
      <form id="order-f" className="form ord-form" onSubmit={(e) => void submit(e)} data-testid="order-form">
        <Select label={ot(lang, 'kind')} value={f.kind} onChange={(e) => change({ kind: e.target.value as OrderKind })} data-testid="order-kind">
          {KINDS.map((k) => <option key={k} value={k}>{kindName(lang, k)}</option>)}
        </Select>
        <Select label={ot(lang, 'employee')} value={f.employeeId ?? ''} onChange={(e) => change({ employeeId: e.target.value || null })} data-testid="order-employee">
          <option value="">{ot(lang, f.kind === 'other' ? 'noEmployee' : 'pick')}</option>
          {page.employees.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
        <div className="ord-form__two">
          <TextField label={ot(lang, 'number')} required maxLength={30} value={f.number} onChange={(e) => { asked.current++; setNumbered({ ...numbered, own: true }); change({ number: e.target.value }); }} autoComplete="off" data-testid="order-number" />
          <DateTimePicker label={ot(lang, 'date')} mode="date" lang={lang} required value={f.date} onChange={(e) => void pickDate(e.target.value)} data-testid="order-date" />
        </div>
        {away ? (
          <>
            <div className="ord-form__two">
              <DateTimePicker label={ot(lang, 'from')} mode="date" lang={lang} required value={f.from ?? ''} onChange={(e) => change({ from: e.target.value || null })} data-testid="order-from" />
              <DateTimePicker label={ot(lang, 'to')} mode="date" lang={lang} required min={f.from ?? undefined} error={backwards ? ot(lang, 'errEnd') : undefined} value={f.to ?? ''} onChange={(e) => change({ to: e.target.value || null })} data-testid="order-to" />
            </div>
            {page.absenceTypes.length ? (
              <Select label={ot(lang, 'timesheet')} hint={ot(lang, f.absenceTypeId ? 'timesheetHint' : 'timesheetPaper')} value={f.absenceTypeId ?? ''} onChange={(e) => change({ absenceTypeId: e.target.value || null })} data-testid="order-absence">
                <option value="">{ot(lang, 'timesheetNone')}</option>
                {page.absenceTypes.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </Select>
            ) : null}
          </>
        ) : start ? (
          <DateTimePicker label={ot(lang, start)} mode="date" lang={lang} value={f.from ?? ''} onChange={(e) => change({ from: e.target.value || null })} data-testid="order-from" />
        ) : null}
        <TextArea label={ot(lang, 'text')} hint={ot(lang, 'textHint')} rows={5} maxLength={4000} value={f.body} onChange={(e) => change({ body: e.target.value })} data-testid="order-text" />
        {err ? <Alert tone="danger">{err}</Alert> : null}
      </form>
    </Dialog>
    <ConfirmDialog open={leaving} title={ot(lang, 'add')} message={ot(lang, 'leaveAsk')} confirmLabel={ot(lang, 'close')} cancelLabel={ot(lang, 'leaveStay')} closeLabel={ot(lang, 'close')} danger onConfirm={onClose} onCancel={() => setLeaving(false)} confirmTestId="order-leave" />
    </>
  );
}
