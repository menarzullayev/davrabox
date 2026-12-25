import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { saveBlob } from '../admin/download';
import { t, type Lang } from '../i18n';
import { PageHead } from '../pages/PageHead';
import { isCapacitorShell } from '../platform/capacitor';
import { Alert, Badge, Button, ConfirmDialog, Dialog, EmptyState, FileField, IconDownload, IconFile, IconPlus, LoadingState, Select, Tabs, TextField } from '../ui';
import { Panel } from './Board';
import type { HrClient, HrOrder, OrderKind, OrderTemplate, OrdersPage } from './hrApi';
import { day, thisMonth } from './HrViews';
import { kindName, ot } from './i18n-orders';
import { errorText, uploadErrorText } from './order-errors';
import { ORDER_KINDS } from './order-places';
import { OrderDoc, period } from './OrderDoc';
import { OrderForm } from './OrderForm';
import { OrderTemplates } from './OrderTemplates';
import { norm } from './TodayPeople';
import './attendance.css';
import './orders.css';

const MAX_SCAN = 15 * 1024 * 1024;

/** The organisation's HR orders: the register of a year (new, read, print, cancel) and the templates they are composed from. */
export function OrdersView({ client, lang, start = 'orders' }: { client: HrClient; lang: Lang; /** The tab to open first: the settings page leads to the templates. */ start?: 'orders' | 'templates' }) {
  const thisYear = Number(thisMonth().slice(0, 4));
  const [year, setYear] = useState(thisYear);
  const [page, setPage] = useState<OrdersPage | null>(null);
  const [failed, setFailed] = useState(false);
  const [kind, setKind] = useState<OrderKind | ''>('');
  const [q, setQ] = useState('');
  const [tab, setTab] = useState<'orders' | 'templates'>(start);
  const [templates, setTemplates] = useState<OrderTemplate[] | null>(null);
  const [noTemplates, setNoTemplates] = useState(false);
  const [adding, setAdding] = useState(false);
  const [newTemplate, setNewTemplate] = useState(false);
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

  const loadTemplates = useCallback(async () => {
    setNoTemplates(false);
    try {
      setTemplates((await client.orderTemplates()).items);
    } catch {
      setNoTemplates(true);
    }
  }, [client]);
  useEffect(() => void loadTemplates(), [loadTemplates]);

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
  const shown = page?.items.filter((o) => (!kind || o.kind === kind) && norm(`${o.number} ${o.employee ?? ''} ${o.title ?? ''}`).includes(norm(q.trim()))) ?? [];
  const organization = page?.organization ?? '';

  const register = () => (
    <div className="adm-stack">
      <div className="hr-filters">
        <Select label={ot(lang, 'year')} value={String(year)} onChange={(e) => setYear(Number(e.target.value))} data-testid="order-year">
          {Array.from({ length: 6 }, (_, i) => thisYear + 1 - i).map((y) => <option key={y} value={y}>{y}</option>)}
        </Select>
        <Select label={ot(lang, 'kind')} value={kind} onChange={(e) => setKind(e.target.value as OrderKind | '')} data-testid="order-filter">
          <option value="">{ot(lang, 'all')}</option>
          {ORDER_KINDS.map((k) => <option key={k} value={k}>{kindName(lang, k)}</option>)}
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
                      <td data-label={ot(lang, 'kind')}><span>{kindName(lang, o.kind)}{o.title ? <span className="ord-sub">{o.title}</span> : null}</span></td>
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
    </div>
  );

  return (
    <section aria-labelledby="hr-orders" className="adm-stack hr-view">
      <PageHead
        title={t(lang, 'hrTabOrders')}
        titleId="hr-orders"
        lead={ot(lang, 'lead')}
        actions={
          tab === 'orders' ? (
            <Button key="order" variant="primary" icon={<IconPlus size={18} />} disabled={!page} onClick={() => setAdding(true)} data-testid="order-add">{ot(lang, 'add')}</Button>
          ) : (
            <Button key="template" variant="primary" icon={<IconPlus size={18} />} disabled={!templates} onClick={() => setNewTemplate(true)} data-testid="order-tpl-add">{ot(lang, 'tplAdd')}</Button>
          )
        }
      />
      <Tabs label={ot(lang, 'tabs')} value={tab} onChange={(id) => setTab(id as typeof tab)} tabs={[{ id: 'orders', label: t(lang, 'hrTabOrders'), panel: register() }, { id: 'templates', label: ot(lang, 'tabTemplates'), count: templates?.length || undefined, panel: <OrderTemplates client={client} lang={lang} items={templates} failed={noTemplates} reload={loadTemplates} letterhead={page?.letterhead} onLetterhead={() => void load()} adding={newTemplate} onAdded={() => setNewTemplate(false)} /> }]} />
      {adding && page ? (
        <OrderForm
          client={client}
          lang={lang}
          page={page}
          year={year}
          templates={templates}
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
        {open ? (
          <>
            <div data-testid="order-doc"><OrderDoc o={open} organization={organization} letterhead={page?.letterhead} lang={lang} /></div>
            {open.employeeId ? <SignedCopy key={open.id} client={client} lang={lang} o={open} employeeId={open.employeeId} onUploaded={(id) => { setOpen((x) => (x?.id === open.id ? { ...x, signedDocumentId: id } : x)); void load(); }} /> : null}
          </>
        ) : null}
      </Dialog>
      {open ? createPortal(<div className="ord-print" data-testid="order-paper"><OrderDoc o={open} organization={organization} letterhead={page?.letterhead} lang={lang} /></div>, document.body) : null}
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

/** The scan of the order with its signatures: it is kept with the employee's documents. */
function SignedCopy({ client, lang, o, employeeId, onUploaded }: { client: HrClient; lang: Lang; o: HrOrder; employeeId: string; onUploaded: (documentId: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async (work: () => Promise<void>, why: (e: unknown) => string) => {
    setBusy(true);
    setErr(null);
    try {
      await work();
    } catch (e) {
      setErr(why(e));
    } finally {
      setBusy(false);
    }
  };
  const upload = (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_SCAN) return setErr(ot(lang, 'signedBig'));
    void run(async () => onUploaded(await client.addSignedOrder(employeeId, o.id, file)), (e) => uploadErrorText(lang, e));
  };
  const download = (id: string) =>
    run(async () => {
      const f = await client.signedOrder(employeeId, id, `${o.date}_${o.number.replace(/[^\p{L}\p{N}-]+/gu, '_')}`);
      saveBlob(f.blob, f.filename);
    }, () => ot(lang, 'signedGetErr'));
  return (
    <section className="ord-signed" aria-label={ot(lang, 'signed')} data-testid="order-signed">
      {o.signedDocumentId ? (
        <>
          <strong>{ot(lang, 'signed')}</strong>
          <Button size="sm" variant="secondary" icon={<IconDownload size={16} />} loading={busy} onClick={() => void download(o.signedDocumentId!)} data-testid="order-signed-get">{ot(lang, 'signedGet')}</Button>
        </>
      ) : (
        <div className="ord-signed__up">
          <FileField label={ot(lang, 'signedAdd')} hint={busy ? ot(lang, 'signedSending') : ot(lang, 'signedHint')} accept=".pdf,.jpg,.jpeg,.png,.webp,.heic,.doc,.docx" disabled={busy} lang={lang} onFile={upload} clearAfterPick data-testid="order-signed-file" />
        </div>
      )}
      {err ? <Alert tone="danger">{err}</Alert> : null}
    </section>
  );
}
