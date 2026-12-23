import { memo, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { saveBlob } from '../admin/download';
import { t, type Key, type Lang } from '../i18n';
import { EmptyState, ActionBar, Alert, Badge, Button, ConfirmDialog, DateTimePicker, Dialog, FileField, IconDownload, Select, TextField, type Tone } from '../ui';
import type { HolidayKind, HrClient, ImportResult, PlanDay, RosterEmployee, ShiftAssignment, ShiftPattern, ShiftSettings, ShiftType, Swap, SwapState } from './hrApi';
import { day, fill, Loading, thisMonth, time, useLoad } from './HrViews';
import './roster.css';

const monthDates = (month: string): string[] => {
  const n = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
};
const prevDay = (d: string): string => new Date(Date.parse(`${d}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
const HOLIDAY: Record<HolidayKind, Key> = { holiday: 'roKindHoliday', transferred_day_off: 'roKindTransferred', working_day: 'roKindWorking' };

/** What a day's plan says in a few characters: the shift name, the hours, "off" or a dash. */
function planText(p: PlanDay, lang: Lang): string {
  if (p.off) return t(lang, 'roOff');
  if (p.shiftName) return p.shiftName;
  return p.start && p.end ? `${time(p.start, lang)}–${time(p.end, lang)}` : t(lang, 'roNoPlan');
}

function Msg({ lang, ok, failed, okKey, failKey }: { lang: Lang; ok: boolean; failed: boolean; okKey: Key; failKey: Key }) {
  return (
    <div role="status">
      {ok && <Alert tone="success">{t(lang, okKey)}</Alert>}
      {failed && <Alert tone="danger">{t(lang, failKey)}</Alert>}
    </div>
  );
}

/** Asks before a delete that cannot be undone. `target` is what is about to go (null: closed). */
function ConfirmDelete({ lang, target, onCancel, onConfirm }: { lang: Lang; target: { name: string } | null; onCancel: () => void; onConfirm: () => void }) {
  return (
    <ConfirmDialog
      open={target !== null}
      onCancel={onCancel}
      onConfirm={onConfirm}
      title={t(lang, 'roDeleteTitle')}
      message={target ? fill(t(lang, 'roDeleteConfirm'), { name: target.name }) : ''}
      confirmLabel={t(lang, 'roDelete')}
      cancelLabel={t(lang, 'roCancel')}
      closeLabel={t(lang, 'roClose')}
      danger
      confirmTestId="confirm-delete"
    />
  );
}

// --- the manager's roster ------------------------------------------------------------------------------------

/** Month x employee grid for a department: edit a day, publish, assign a pattern, Excel in and out. */
export function RosterView({ client, lang, isAdmin }: { client: HrClient; lang: Lang; isAdmin: boolean }) {
  const [month, setMonth] = useState(thisMonth());
  const [dept, setDept] = useState('');
  const grid = useLoad(() => client.roster(month, dept || undefined), [client, month, dept]);
  const types = useLoad(() => client.shiftTypes(), [client]);
  const patterns = useLoad(() => client.patterns(), [client]);
  const g = grid.data;
  // A manager works one department at a time: publishing "all" is for administrators.
  useEffect(() => {
    if (!isAdmin && !dept && g?.departments[0]) setDept(g.departments[0].id);
  }, [isAdmin, dept, g]);
  const [edit, setEdit] = useState<{ emp: RosterEmployee; day: PlanDay } | null>(null);
  const [choice, setChoice] = useState('');
  const [state, setState] = useState<'idle' | 'saved' | 'failed'>('idle');
  const [pubFailed, setPubFailed] = useState(false);
  const [pubBusy, setPubBusy] = useState(false);
  const pubInFlight = useRef(false); // a double click lands before the re-render that disables the button
  const [imp, setImp] = useState<ImportResult | 'failed' | null>(null);
  const [busy, setBusy] = useState(false);

  const pubs = g?.publications ?? [];
  const published = !g ? false : dept ? pubs.some((p) => p.departmentId === dept) : g.departments.every((d) => pubs.some((p) => p.departmentId === d.id)) && pubs.some((p) => p.departmentId === null);
  const target = dept || (isAdmin ? 'all' : '');

  async function togglePublish() {
    if (pubInFlight.current) return;
    pubInFlight.current = true;
    setPubBusy(true);
    setPubFailed(false);
    try {
      await (published ? client.unpublish(month, target) : client.publish(month, target));
    } catch {
      setPubFailed(true);
    }
    try {
      await grid.load();
    } finally {
      pubInFlight.current = false;
      setPubBusy(false);
    }
  }

  // Stable, so the memoised grid does not redraw every cell when only the dialog changes.
  const open = useCallback((emp: RosterEmployee, d: PlanDay) => {
    setEdit({ emp, day: d });
    setChoice(d.off ? 'off' : (d.shiftTypeId ?? ''));
    setState('idle');
  }, []);
  async function save() {
    if (!edit || !choice) return;
    try {
      await client.setOverride({ employeeId: edit.emp.id, day: edit.day.date, shiftTypeId: choice === 'off' ? null : choice });
      setEdit(null);
      await grid.load();
    } catch {
      setState('failed');
    }
  }
  async function clearOverride() {
    if (!edit) return;
    try {
      const o = (await client.overrides(month, edit.emp.id)).items.find((x) => x.day === edit.day.date);
      if (o) await client.deleteOverride(o.id);
      setEdit(null);
      await grid.load();
    } catch {
      setState('failed');
    }
  }

  async function exportXlsx() {
    setBusy(true);
    try {
      const f = await client.exportRoster(month, dept);
      saveBlob(f.blob, f.filename);
    } catch {
      setImp('failed');
    } finally {
      setBusy(false);
    }
  }
  async function importXlsx(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setImp(null);
    try {
      const r = await client.importRoster(month, dept, file);
      setImp(r);
      if (r.applied) await grid.load();
    } catch {
      setImp('failed');
    } finally {
      setBusy(false);
    }
  }

  const dates = useMemo(() => monthDates(month), [month]);
  const emps = useMemo(() => g?.employees ?? [], [g]);
  const typeList = types.data?.items ?? [];
  return (
    <section aria-labelledby="ro-title" className="adm-stack" data-testid="roster-view">
      <h3 id="ro-title" className="dx-sr-only">{t(lang, 'roTabRoster')}</h3>
      <ActionBar context="form" align="start">
        <DateTimePicker label={t(lang, 'hrMonth')} mode="month" lang={lang} value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} data-testid="roster-month" />
        <Select label={t(lang, 'roDepartment')} value={dept} onChange={(e) => setDept(e.target.value)} data-testid="roster-dept">
          {isAdmin && <option value="">{t(lang, 'roAllDepartments')}</option>}
          {g?.departments.map((d) => (
            <option key={d.id} value={d.id}>{d.name}</option>
          ))}
        </Select>
        {g && <Badge tone={published ? 'success' : 'warning'} data-testid="roster-state">{t(lang, published ? 'roPublished' : 'roDraft')}</Badge>}
        <Button variant={published ? 'secondary' : 'primary'} disabled={!g || !target || pubBusy} loading={pubBusy} onClick={() => void togglePublish()} data-testid="roster-publish">
          {t(lang, published ? 'roUnpublish' : 'roPublish')}
        </Button>
      </ActionBar>
      {pubFailed && <Alert tone="danger">{t(lang, 'roPublishFailed')}</Alert>}
      <Loading lang={lang} failed={grid.failed} ready={g !== null} />
      {g && emps.length === 0 && <p className="muted">{t(lang, 'roEmpty')}</p>}
      {emps.length > 0 && <RosterGrid lang={lang} dates={dates} emps={emps} onOpen={open} />}
      <Dialog
        open={edit !== null}
        onClose={() => setEdit(null)}
        title={t(lang, 'roEditCell')}
        closeLabel={t(lang, 'roClose')}
        footer={
          <>
            {edit?.day.source === 'override' && <Button variant="secondary" onClick={() => void clearOverride()} data-testid="roster-clear">{t(lang, 'roClearOverride')}</Button>}
            <Button variant="secondary" onClick={() => setEdit(null)}>{t(lang, 'roCancel')}</Button>
            <Button variant="primary" disabled={!choice} onClick={() => void save()} data-testid="roster-save">{t(lang, 'roSave')}</Button>
          </>
        }
      >
        {edit && (
          <div className="form">
            <p>{edit.emp.name}, {day(edit.day.date, lang)}</p>
            <Select label={t(lang, 'roShiftType')} value={choice} onChange={(e) => setChoice(e.target.value)} data-testid="roster-choice">
              <option value="">–</option>
              <option value="off">{t(lang, 'roDayOff')}</option>
              {typeList.map((x) => (
                <option key={x.id} value={x.id}>{x.name} ({x.start}–{x.end})</option>
              ))}
            </Select>
            {state === 'failed' && <Alert tone="danger">{t(lang, 'roSaveFailed')}</Alert>}
          </div>
        )}
      </Dialog>
      <div className="ro-excel">
        {!dept && <p className="muted">{t(lang, 'roImportNeedDept')}</p>}
        <ActionBar context="form" align="start">
          <FileField label={`${t(lang, 'roImport')} (.xlsx)`} accept=".xlsx" disabled={!dept || busy} data-testid="roster-import" clearAfterPick onFile={(f) => void importXlsx(f)} />
          <Button variant="secondary" icon={<IconDownload size={18} />} disabled={!dept || busy} onClick={() => void exportXlsx()} data-testid="roster-export">{t(lang, 'roExport')}</Button>
        </ActionBar>
      </div>
      <div role="status">
        {imp === 'failed' && <Alert tone="danger">{t(lang, 'roImportFailed')}</Alert>}
        {imp && imp !== 'failed' && imp.applied && <Alert tone="success">{fill(t(lang, 'roImported'), { changed: imp.changed, unchanged: imp.unchanged })}</Alert>}
        {imp && imp !== 'failed' && !imp.applied && (
          <Alert tone="danger">
            {t(lang, 'roImportErrors')}
            <ul data-testid="roster-import-errors">
              {imp.errors.map((er, i) => (
                <li key={i}>{fill(t(lang, 'roImportErr'), { row: er.row, col: er.col, code: errText(er.code, lang) })}</li>
              ))}
            </ul>
          </Alert>
        )}
      </div>
      <AssignPattern client={client} lang={lang} emps={emps} patterns={patterns.data?.items ?? []} onDone={() => void grid.load()} />
    </section>
  );
}

/** The month x employee grid. Memoised: typing in the edit dialog must not redraw a few hundred cells. */
const RosterGrid = memo(function RosterGrid({ lang, dates, emps, onOpen }: { lang: Lang; dates: string[]; emps: RosterEmployee[]; onOpen: (emp: RosterEmployee, d: PlanDay) => void }) {
  return (
    <div className="ro-scroll" role="region" aria-label={t(lang, 'roGridLabel')} tabIndex={0}>
      <table className="data ro-grid">
        <thead>
          <tr>
            <th scope="col">{t(lang, 'roEmployee')}</th>
            {dates.map((d) => (
              <th key={d} scope="col" title={d} className={weekendDate(d) ? 'ro-we' : undefined}>{d.slice(8)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {emps.map((e) => (
            <tr key={e.id}>
              <th scope="row">{e.name}</th>
              {e.days.map((p) => (
                <td key={p.date}>
                  <Button
                    variant="ghost"
                    size="sm"
                    className={`ro-cell${p.off ? ' ro-off' : ''}${p.holidayKind === 'holiday' ? ' ro-holiday' : ''}`}
                    aria-label={fill(t(lang, 'roCellTitle'), { name: e.name, date: p.date, plan: `${planText(p, lang)}${p.source === 'override' ? `, ${t(lang, 'roOverrideMark')}` : ''}${p.holidayKind ? `, ${t(lang, HOLIDAY[p.holidayKind])}` : ''}` })}
                    onClick={() => onOpen(e, p)}
                    data-testid="roster-cell"
                  >
                    {planText(p, lang)}
                    {p.source === 'override' ? ' •' : ''}
                  </Button>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
});

/** Saturday or Sunday ("2026-12-26"): the grid shades those columns so the weeks read at a glance. */
export function weekendDate(iso: string): boolean {
  const wd = new Date(`${iso}T00:00:00Z`).getUTCDay();
  return wd === 0 || wd === 6;
}

const ERR: Record<string, Key> = {
  bad_file: 'roErrBadFile',
  bad_header: 'roErrBadHeader',
  too_many_rows: 'roErrTooManyRows',
  bad_employee_id: 'roErrBadEmployeeId',
  duplicate_employee: 'roErrDuplicateEmployee',
  unknown_employee: 'roErrUnknownEmployee',
  unknown_shift: 'roErrUnknownShift',
};
const errText = (code: string, lang: Lang) => (ERR[code] ? t(lang, ERR[code]!) : code);

/**
 * Assigns a rotating pattern to an employee from a date. An earlier assignment still running then is ended the day before; one
 * starting that very day is replaced in place (one request, so the person is never left without a pattern); a later one is kept and
 * the new assignment ends the day before it (the API refuses overlapping assignments).
 */
function AssignPattern({ client, lang, emps, patterns, onDone }: { client: HrClient; lang: Lang; emps: RosterEmployee[]; patterns: ShiftPattern[]; onDone: () => void }) {
  const [emp, setEmp] = useState('');
  const [pattern, setPattern] = useState('');
  const [start, setStart] = useState('');
  const [res, setRes] = useState<'ok' | 'failed' | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setRes(null);
    setBusy(true);
    const ended: ShiftAssignment[] = [];
    try {
      const all = (await client.assignments(emp)).items;
      const later = all.filter((a) => a.startDate > start).map((a) => a.startDate).sort()[0];
      const endDate = later ? prevDay(later) : null;
      const sameDay = all.find((a) => a.startDate === start);
      if (sameDay) {
        await client.updateAssignment(sameDay.id, { patternId: pattern, startDate: start, endDate });
      } else {
        for (const a of all.filter((x) => x.startDate < start && (x.endDate === null || x.endDate >= start))) {
          await client.updateAssignment(a.id, { patternId: a.patternId, startDate: a.startDate, endDate: prevDay(start) });
          ended.push(a);
        }
        try {
          await client.createAssignment({ employeeId: emp, patternId: pattern, startDate: start, endDate });
        } catch (err) {
          // Put back what was shortened, so a failed assignment does not leave the person without a pattern from `start`.
          for (const a of ended) await client.updateAssignment(a.id, { patternId: a.patternId, startDate: a.startDate, endDate: a.endDate }).catch(() => undefined);
          throw err;
        }
      }
      setRes('ok');
      onDone();
    } catch {
      setRes('failed');
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={(e) => void submit(e)} className="form ro-form" aria-labelledby="ro-assign" data-testid="roster-assign-form">
      <h4 id="ro-assign">{t(lang, 'roAssignTitle')}</h4>
      <Select label={t(lang, 'roEmployee')} required value={emp} onChange={(e) => setEmp(e.target.value)} data-testid="roster-assign-emp">
        <option value="">–</option>
        {emps.map((x) => (
          <option key={x.id} value={x.id}>{x.name}</option>
        ))}
      </Select>
      <Select label={t(lang, 'roPattern')} required value={pattern} onChange={(e) => setPattern(e.target.value)} data-testid="roster-assign-pattern">
        <option value="">–</option>
        {patterns.map((x) => (
          <option key={x.id} value={x.id}>{x.name}</option>
        ))}
      </Select>
      <DateTimePicker label={t(lang, 'roStartDate')} mode="date" lang={lang} required value={start} onChange={(e) => setStart(e.target.value)} data-testid="roster-assign-start" />
      <ActionBar>
        <Button type="submit" variant="primary" loading={busy} disabled={busy || !emp || !pattern || !start} data-testid="roster-assign">{t(lang, 'roAssign')}</Button>
      </ActionBar>
      <Msg lang={lang} ok={res === 'ok'} failed={res === 'failed'} okKey="roAssigned" failKey="roAssignFailed" />
    </form>
  );
}

// --- the employee's own roster -------------------------------------------------------------------------------

/** The employee's published plan for a month. */
export function MyRoster({ client, lang }: { client: HrClient; lang: Lang }) {
  const [month, setMonth] = useState(thisMonth());
  const plan = useLoad(() => {
    const d = monthDates(month);
    return client.myPlan(d[0]!, d[d.length - 1]!);
  }, [client, month]);
  return (
    <section aria-labelledby="ro-my" className="adm-stack" data-testid="my-roster">
      <h3 id="ro-my">{t(lang, 'roMyPlan')}</h3>
      <DateTimePicker label={t(lang, 'hrMonth')} mode="month" lang={lang} value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} data-testid="my-roster-month" />
      <Loading lang={lang} failed={plan.failed} ready={plan.data !== null} />
      {plan.data && (
        <div className="ro-wrap">
          <table className="data hr-plan">
            <thead>
              <tr>
                <th scope="col">{t(lang, 'hrColDate')}</th>
                <th scope="col">{t(lang, 'roColPlan')}</th>
              </tr>
            </thead>
            <tbody>
              {plan.data.days.map((p) => (
                <tr key={p.date} data-testid="my-roster-day">
                  <th scope="row">{day(p.date, lang)}</th>
                  <td>
                    {p.source === 'override' || p.source === 'pattern' || p.source === 'weekly' ? planText(p, lang) : t(lang, 'roNoPlan')}
                    {p.shiftName && p.start && p.end ? `, ${time(p.start, lang)}–${time(p.end, lang)}` : ''}
                    {p.isNight && <Badge>{t(lang, 'roNightBadge')}</Badge>}
                    {p.holidayKind && <Badge tone="accent">{t(lang, HOLIDAY[p.holidayKind])}</Badge>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

// --- swaps ---------------------------------------------------------------------------------------------------

const SWAP: Record<SwapState, { key: Key; tone: Tone }> = {
  pending_partner: { key: 'roStPendingPartner', tone: 'warning' },
  pending_manager: { key: 'roStPendingManager', tone: 'warning' },
  approved: { key: 'roStApproved', tone: 'success' },
  declined: { key: 'roStDeclined', tone: 'danger' },
  rejected: { key: 'roStRejected', tone: 'danger' },
  cancelled: { key: 'roStCancelled', tone: 'neutral' },
  expired: { key: 'roStExpired', tone: 'neutral' },
};

function SwapLine({ s, lang, children }: { s: Swap; lang: Lang; children?: React.ReactNode }) {
  return (
    <li data-testid="swap-line">
      {fill(t(lang, 'roSwapLine'), { a: s.requester.name, ad: day(s.requesterDay, lang), b: s.partner.name, bd: day(s.partnerDay, lang) })}{' '}
      <Badge tone={SWAP[s.state].tone}>{t(lang, SWAP[s.state].key)}</Badge>
      {s.reason && <p className="muted">{s.reason}</p>}
      {s.note && <p className="muted">{s.note}</p>}
      {children}
    </li>
  );
}

/** Ask a colleague of the department for a swap; answer requests made of you; follow your own. */
export function SwapsView({ client, lang }: { client: HrClient; lang: Lang }) {
  const list = useLoad(() => client.swaps(), [client]);
  const colleagues = useLoad(() => client.swapColleagues(), [client]);
  const [partner, setPartner] = useState('');
  const [mine, setMine] = useState('');
  const [theirs, setTheirs] = useState('');
  const [reason, setReason] = useState('');
  const [res, setRes] = useState<'ok' | 'failed' | null>(null);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setRes(null);
    try {
      await client.createSwap({ partnerId: partner, requesterDay: mine, partnerDay: theirs, reason: reason.trim() });
      setRes('ok');
      setReason('');
    } catch {
      setRes('failed');
    }
    await list.load();
  }
  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch {
      setRes('failed');
    }
    await list.load();
  };
  const items = list.data?.items ?? [];
  const incoming = items.filter((s) => s.incoming);
  const own = items.filter((s) => s.mine);
  return (
    <section aria-labelledby="ro-swaps" className="adm-stack" data-testid="swaps-view">
      <h3 id="ro-swaps">{t(lang, 'roSwaps')}</h3>
      <form onSubmit={(e) => void submit(e)} className="form ro-form" aria-label={t(lang, 'roNewSwap')} data-testid="swap-form">
        <Select label={t(lang, 'roColleague')} required value={partner} onChange={(e) => setPartner(e.target.value)} data-testid="swap-partner">
          <option value="">–</option>
          {colleagues.data?.items.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </Select>
        <DateTimePicker label={t(lang, 'roMyDay')} mode="date" lang={lang} required value={mine} onChange={(e) => setMine(e.target.value)} data-testid="swap-mine" />
        <DateTimePicker label={t(lang, 'roTheirDay')} mode="date" lang={lang} required value={theirs} onChange={(e) => setTheirs(e.target.value)} data-testid="swap-theirs" />
        <TextField label={t(lang, 'roSwapReason')} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
        <ActionBar>
          <Button type="submit" variant="primary" disabled={!partner || !mine || !theirs} data-testid="swap-send">{t(lang, 'roSwapSend')}</Button>
        </ActionBar>
      </form>
      <Msg lang={lang} ok={res === 'ok'} failed={res === 'failed'} okKey="roSwapSent" failKey="roSwapFailed" />
      <Loading lang={lang} failed={list.failed} ready={list.data !== null} />
      <h4>{t(lang, 'roIncomingSwaps')}</h4>
      {list.data && incoming.length === 0 && <p className="muted">{t(lang, 'roNoSwaps')}</p>}
      <ul className="hr-list">
        {incoming.map((s) => (
          <SwapLine key={s.id} s={s} lang={lang}>
            <ActionBar align="start">
              <Button variant="secondary" onClick={() => void act(() => client.answerSwap(s.id, 'decline'))} data-testid="swap-decline">{t(lang, 'roDecline')}</Button>
              <Button variant="primary" onClick={() => void act(() => client.answerSwap(s.id, 'accept'))} data-testid="swap-accept">{t(lang, 'roAccept')}</Button>
            </ActionBar>
          </SwapLine>
        ))}
      </ul>
      <h4>{t(lang, 'roMySwaps')}</h4>
      {list.data && own.length === 0 && <p className="muted">{t(lang, 'roNoSwaps')}</p>}
      <ul className="hr-list">
        {own.map((s) => (
          <SwapLine key={s.id} s={s} lang={lang}>
            {(s.state === 'pending_partner' || s.state === 'pending_manager') && (
              <ActionBar align="start">
                <Button variant="secondary" onClick={() => void act(() => client.cancelSwap(s.id))} data-testid="swap-cancel">{t(lang, 'roCancelSwap')}</Button>
              </ActionBar>
            )}
          </SwapLine>
        ))}
      </ul>
    </section>
  );
}

/** Swaps waiting for the manager's (or administrator's) decision; a separate section from the other requests. */
export function SwapApprovals({ client, lang }: { client: HrClient; lang: Lang }) {
  const list = useLoad(() => client.swaps(), [client]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<'ok' | 'failed' | null>(null);
  const decide = async (s: Swap, decision: 'approve' | 'reject') => {
    try {
      await client.decideSwap(s.id, decision, (notes[s.id] ?? '').trim());
      setMsg('ok');
    } catch {
      setMsg('failed');
    }
    await list.load();
  };
  const items = list.data?.items.filter((s) => s.canDecide) ?? [];
  return (
    <section aria-labelledby="ro-appr" className="adm-stack" data-testid="swap-approvals">
      <h3 id="ro-appr">{t(lang, 'roSwapApprovals')}</h3>
      <Loading lang={lang} failed={list.failed} ready={list.data !== null} />
      <Msg lang={lang} ok={msg === 'ok'} failed={msg === 'failed'} okKey="hrDecided" failKey="hrDecideFailed" />
      {list.data && items.length === 0 && <EmptyState compact as="h4" title={t(lang, 'roNoSwapApprovals')} />}
      <ul className="hr-list">
        {items.map((s) => (
          <SwapLine key={s.id} s={s} lang={lang}>
            <TextField label={t(lang, 'hrNote')} maxLength={500} value={notes[s.id] ?? ''} onChange={(e) => setNotes({ ...notes, [s.id]: e.target.value })} />
            <ActionBar align="start">
              <Button variant="secondary" onClick={() => void decide(s, 'reject')} data-testid="swap-reject">{t(lang, 'hrReject')}</Button>
              <Button variant="primary" onClick={() => void decide(s, 'approve')} data-testid="swap-approve">{t(lang, 'hrApprove')}</Button>
            </ActionBar>
          </SwapLine>
        ))}
      </ul>
    </section>
  );
}

// --- setup (administrators) ----------------------------------------------------------------------------------

const num = (v: string) => (v === '' ? NaN : Number(v));

function SettingsEditor({ client, lang }: { client: HrClient; lang: Lang }) {
  const s = useLoad(() => client.shiftSettings(), [client]);
  const [v, setV] = useState<ShiftSettings | null>(null);
  const [res, setRes] = useState<'ok' | 'failed' | null>(null);
  useEffect(() => {
    if (s.data) setV(s.data);
  }, [s.data]);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!v) return;
    try {
      await client.putShiftSettings(v);
      setRes('ok');
    } catch {
      setRes('failed');
    }
  }
  return (
    <section aria-labelledby="ro-set" className="adm-stack">
      <h3 id="ro-set">{t(lang, 'roSettings')}</h3>
      <Loading lang={lang} failed={s.failed} ready={v !== null} />
      {v && (
        <form onSubmit={(e) => void submit(e)} className="form ro-form" data-testid="shift-settings">
          <DateTimePicker label={t(lang, 'roNightStart')} mode="time" lang={lang} required value={v.nightStart} onChange={(e) => setV({ ...v, nightStart: e.target.value })} />
          <DateTimePicker label={t(lang, 'roNightEnd')} mode="time" lang={lang} required value={v.nightEnd} onChange={(e) => setV({ ...v, nightEnd: e.target.value })} />
          <TextField label={t(lang, 'roBefore')} type="number" min={0} max={720} required value={String(v.checkinBeforeMin)} onChange={(e) => setV({ ...v, checkinBeforeMin: num(e.target.value) })} />
          <TextField label={t(lang, 'roAfter')} type="number" min={0} max={720} required value={String(v.checkinAfterMin)} onChange={(e) => setV({ ...v, checkinAfterMin: num(e.target.value) })} />
          <ActionBar>
            <Button type="submit" variant="primary" data-testid="shift-settings-save">{t(lang, 'roSave')}</Button>
          </ActionBar>
          <Msg lang={lang} ok={res === 'ok'} failed={res === 'failed'} okKey="roSaved" failKey="roSetupFailed" />
        </form>
      )}
    </section>
  );
}

const emptyType = { name: '', start: '08:00', end: '17:00', breakMinutes: 60, graceMinutes: 10 };

function TypesEditor({ client, lang }: { client: HrClient; lang: Lang }) {
  const list = useLoad(() => client.shiftTypes(), [client]);
  const [form, setForm] = useState<{ id: string | null } & Omit<ShiftType, 'id'>>({ id: null, ...emptyType });
  const [failed, setFailed] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const { id, ...body } = form;
    try {
      await (id ? client.updateShiftType(id, body) : client.createShiftType(body));
      setForm({ id: null, ...emptyType });
      setFailed(false);
    } catch {
      setFailed(true);
    }
    await list.load();
  }
  const [doomed, setDoomed] = useState<{ id: string; name: string } | null>(null);
  const remove = async (id: string) => {
    setDoomed(null);
    try {
      await client.deleteShiftType(id);
      setFailed(false);
    } catch {
      setFailed(true);
    }
    await list.load();
  };
  return (
    <section aria-labelledby="ro-types" className="adm-stack">
      <h3 id="ro-types">{t(lang, 'roTypes')}</h3>
      <Loading lang={lang} failed={list.failed} ready={list.data !== null} />
      <ul className="hr-list">
        {list.data?.items.map((x) => (
          <li key={x.id} data-testid="shift-type">
            <strong>{x.name}</strong>
            <span>{x.start}–{x.end}, {fill(t(lang, 'roTypeNote'), { b: x.breakMinutes, g: x.graceMinutes })}</span>
            <ActionBar context="row" align="start">
              <Button variant="secondary" size="sm" onClick={() => setForm({ id: x.id, name: x.name, start: x.start, end: x.end, breakMinutes: x.breakMinutes, graceMinutes: x.graceMinutes })}>{t(lang, 'roEdit')}</Button>
              <Button variant="danger-ghost" size="sm" onClick={() => setDoomed({ id: x.id, name: x.name })}>{t(lang, 'roDelete')}</Button>
            </ActionBar>
          </li>
        ))}
      </ul>
      <form onSubmit={(e) => void submit(e)} className="form ro-form" aria-label={t(lang, 'roTypes')} data-testid="shift-type-form">
        <TextField label={t(lang, 'roName')} required maxLength={80} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} data-testid="shift-type-name" />
        <DateTimePicker label={t(lang, 'roStart')} mode="time" lang={lang} required value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} />
        <DateTimePicker label={t(lang, 'roEnd')} mode="time" lang={lang} required value={form.end} onChange={(e) => setForm({ ...form, end: e.target.value })} />
        <TextField label={t(lang, 'roBreak')} type="number" min={0} max={600} value={String(form.breakMinutes)} onChange={(e) => setForm({ ...form, breakMinutes: num(e.target.value) })} />
        <TextField label={t(lang, 'roGrace')} type="number" min={0} max={240} value={String(form.graceMinutes)} onChange={(e) => setForm({ ...form, graceMinutes: num(e.target.value) })} />
        <ActionBar>
          {form.id && <Button variant="secondary" onClick={() => setForm({ id: null, ...emptyType })} data-testid="shift-type-cancel">{t(lang, 'roCancel')}</Button>}
          <Button type="submit" variant="primary" disabled={!form.name.trim()} data-testid="shift-type-save">{t(lang, form.id ? 'roSave' : 'roAdd')}</Button>
        </ActionBar>
      </form>
      {failed && <Alert tone="danger">{t(lang, 'roSetupFailed')}</Alert>}
      <ConfirmDelete lang={lang} target={doomed} onCancel={() => setDoomed(null)} onConfirm={() => doomed && void remove(doomed.id)} />
    </section>
  );
}

function PatternsEditor({ client, lang }: { client: HrClient; lang: Lang }) {
  const list = useLoad(() => client.patterns(), [client]);
  const types = useLoad(() => client.shiftTypes(), [client]);
  const [form, setForm] = useState<{ id: string | null; name: string; days: Array<string | null> }>({ id: null, name: '', days: [null, null] });
  const [failed, setFailed] = useState(false);
  const typeName = (id: string | null) => (id ? (types.data?.items.find((x) => x.id === id)?.name ?? '?') : t(lang, 'roOff'));
  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      await (form.id ? client.updatePattern(form.id, { name: form.name, days: form.days }) : client.createPattern({ name: form.name, days: form.days }));
      setForm({ id: null, name: '', days: [null, null] });
      setFailed(false);
    } catch {
      setFailed(true);
    }
    await list.load();
  }
  const [doomed, setDoomed] = useState<{ id: string; name: string } | null>(null);
  const remove = async (id: string) => {
    setDoomed(null);
    try {
      await client.deletePattern(id);
      setFailed(false);
    } catch {
      setFailed(true);
    }
    await list.load();
  };
  return (
    <section aria-labelledby="ro-pat" className="adm-stack">
      <h3 id="ro-pat">{t(lang, 'roPatterns')}</h3>
      <Loading lang={lang} failed={list.failed} ready={list.data !== null} />
      <ul className="hr-list">
        {list.data?.items.map((p) => (
          <li key={p.id} data-testid="shift-pattern">
            <strong>{p.name}</strong><span className="dx-sr-only">: </span>
            <span>{p.days.map(typeName).join(', ')}</span>
            <ActionBar context="row" align="start">
              <Button variant="secondary" size="sm" onClick={() => setForm({ id: p.id, name: p.name, days: p.days })}>{t(lang, 'roEdit')}</Button>
              <Button variant="danger-ghost" size="sm" onClick={() => setDoomed({ id: p.id, name: p.name })}>{t(lang, 'roDelete')}</Button>
            </ActionBar>
          </li>
        ))}
      </ul>
      <form onSubmit={(e) => void submit(e)} className="form ro-form" aria-label={t(lang, 'roPatterns')} data-testid="shift-pattern-form">
        <TextField label={t(lang, 'roName')} required maxLength={80} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} data-testid="shift-pattern-name" />
        {form.days.map((d, i) => (
          <Select key={i} label={fill(t(lang, 'roCycleDay'), { n: i + 1 })} value={d ?? 'off'} onChange={(e) => setForm({ ...form, days: form.days.map((x, j) => (j === i ? (e.target.value === 'off' ? null : e.target.value) : x)) })}>
            <option value="off">{t(lang, 'roOff')}</option>
            {types.data?.items.map((x) => (
              <option key={x.id} value={x.id}>{x.name}</option>
            ))}
          </Select>
        ))}
        <ActionBar context="inline" align="start">
          <Button variant="secondary" disabled={form.days.length >= 62} onClick={() => setForm({ ...form, days: [...form.days, null] })}>{t(lang, 'roAddDay')}</Button>
          <Button variant="secondary" disabled={form.days.length <= 1} onClick={() => setForm({ ...form, days: form.days.slice(0, -1) })}>{t(lang, 'roRemoveDay')}</Button>
        </ActionBar>
        <ActionBar>
          {form.id && <Button variant="secondary" onClick={() => setForm({ id: null, name: '', days: [null, null] })} data-testid="shift-pattern-cancel">{t(lang, 'roCancel')}</Button>}
          <Button type="submit" variant="primary" disabled={!form.name.trim()} data-testid="shift-pattern-save">{t(lang, form.id ? 'roSave' : 'roAdd')}</Button>
        </ActionBar>
      </form>
      {failed && <Alert tone="danger">{t(lang, 'roSetupFailed')}</Alert>}
      <ConfirmDelete lang={lang} target={doomed} onCancel={() => setDoomed(null)} onConfirm={() => doomed && void remove(doomed.id)} />
    </section>
  );
}

function HolidaysEditor({ client, lang }: { client: HrClient; lang: Lang }) {
  const [year, setYear] = useState(new Date().getFullYear());
  const [yearText, setYearText] = useState(String(year)); // what is typed; the list loads only for a whole year (four digits)
  const list = useLoad(() => client.holidays(year), [client, year]);
  const [form, setForm] = useState<{ id: string | null; day: string; name: string; kind: HolidayKind }>({ id: null, day: '', name: '', kind: 'holiday' });
  const [failed, setFailed] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const { id, ...body } = form;
    try {
      await (id ? client.updateHoliday(id, body) : client.createHoliday(body));
      setForm({ id: null, day: '', name: '', kind: 'holiday' });
      setFailed(false);
    } catch {
      setFailed(true);
    }
    await list.load();
  }
  const [doomed, setDoomed] = useState<{ id: string; name: string } | null>(null);
  const remove = async (id: string) => {
    setDoomed(null);
    try {
      await client.deleteHoliday(id);
      setFailed(false);
    } catch {
      setFailed(true);
    }
    await list.load();
  };
  return (
    <section aria-labelledby="ro-hol" className="adm-stack">
      <h3 id="ro-hol">{t(lang, 'roHolidays')}</h3>
      <TextField
        label={t(lang, 'roYear')}
        type="number"
        min={2000}
        max={2100}
        value={yearText}
        onChange={(e) => {
          setYearText(e.target.value);
          if (/^\d{4}$/.test(e.target.value)) setYear(Number(e.target.value));
        }}
        data-testid="holiday-year"
      />
      <Loading lang={lang} failed={list.failed} ready={list.data !== null} />
      <ul className="hr-list">
        {list.data?.items.map((h) => (
          <li key={h.id} data-testid="holiday">
            <span>{day(h.day, lang)}: {h.name} <Badge tone="accent">{t(lang, HOLIDAY[h.kind])}</Badge></span>
            <ActionBar context="row" align="start">
              <Button variant="secondary" size="sm" onClick={() => setForm({ id: h.id, day: h.day, name: h.name, kind: h.kind })}>{t(lang, 'roEdit')}</Button>
              <Button variant="danger-ghost" size="sm" onClick={() => setDoomed({ id: h.id, name: `${day(h.day, lang)}: ${h.name}` })}>{t(lang, 'roDelete')}</Button>
            </ActionBar>
          </li>
        ))}
      </ul>
      <form onSubmit={(e) => void submit(e)} className="form ro-form" aria-label={t(lang, 'roHolidays')} data-testid="holiday-form">
        <DateTimePicker label={t(lang, 'roHolidayDate')} mode="date" lang={lang} required value={form.day} onChange={(e) => setForm({ ...form, day: e.target.value })} data-testid="holiday-date" />
        <TextField label={t(lang, 'roName')} required maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} data-testid="holiday-name" />
        <Select label={t(lang, 'roKind')} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as HolidayKind })}>
          {(Object.keys(HOLIDAY) as HolidayKind[]).map((k) => (
            <option key={k} value={k}>{t(lang, HOLIDAY[k])}</option>
          ))}
        </Select>
        <ActionBar>
          {form.id && <Button variant="secondary" onClick={() => setForm({ id: null, day: '', name: '', kind: 'holiday' })} data-testid="holiday-cancel">{t(lang, 'roCancel')}</Button>}
          <Button type="submit" variant="primary" disabled={!form.day || !form.name.trim()} data-testid="holiday-save">{t(lang, form.id ? 'roSave' : 'roAdd')}</Button>
        </ActionBar>
      </form>
      {failed && <Alert tone="danger">{t(lang, 'roSetupFailed')}</Alert>}
      <ConfirmDelete lang={lang} target={doomed} onCancel={() => setDoomed(null)} onConfirm={() => doomed && void remove(doomed.id)} />
    </section>
  );
}

/** Shift types, patterns, holiday calendar and the night and check-in windows (administrators). */
export function RosterSetup({ client, lang }: { client: HrClient; lang: Lang }) {
  return (
    <div className="adm-stack" data-testid="roster-setup">
      <SettingsEditor client={client} lang={lang} />
      <TypesEditor client={client} lang={lang} />
      <PatternsEditor client={client} lang={lang} />
      <HolidaysEditor client={client} lang={lang} />
    </div>
  );
}
