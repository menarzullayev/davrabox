import { memo, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { saveBlob } from '../admin/download';
import { t, type Key, type Lang } from '../i18n';
import { EmptyState, ActionBar, Alert, Badge, Button, ConfirmDialog, DateTimePicker, Dialog, FileField, IconCalendar, IconDownload, IconRefresh, IconUsers, Select, TextField, type Tone } from '../ui';
import { ApiError } from '../http';
import type { HrClient, ImportResult, PlanDay, RosterEmployee, ShiftAssignment, ShiftPattern, Swap, SwapShift, SwapState } from './hrApi';
import { day, fill, Loading, thisMonth, time, useLoad } from './HrViews';
import { Panel } from './Board';
import { rt } from './i18n-requests';
import { HOLIDAY } from './ShiftSetup';
import { useShowToday, zoneToday } from './useShowToday';
import './roster.css';

const monthDates = (month: string): string[] => {
  const n = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
};
const prevDay = (d: string): string => new Date(Date.parse(`${d}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/** What a day's plan says in a few characters: the shift name, the hours, "off" or a dash. */
function planText(p: PlanDay, lang: Lang): string {
  if (p.off) return t(lang, 'roOff');
  if (p.shiftName) return p.shiftName;
  return p.start && p.end ? `${time(p.start, lang)}–${time(p.end, lang)}` : t(lang, 'roNoPlan');
}

/** A manager may not plan their own shifts: say so instead of "try again". */
const refusal = (e: unknown) => (e instanceof ApiError && e.code === 'own_roster' ? 'own' : 'failed');

function Msg({ lang, ok, failed, okKey, failKey }: { lang: Lang; ok: boolean; failed: boolean; okKey: Key; failKey: Key }) {
  return (
    <div role="status">
      {ok && <Alert tone="success">{t(lang, okKey)}</Alert>}
      {failed && <Alert tone="danger">{t(lang, failKey)}</Alert>}
    </div>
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
  const [state, setState] = useState<'idle' | 'failed' | 'own'>('idle');
  const [pubFailed, setPubFailed] = useState(false);
  const [pubBusy, setPubBusy] = useState(false);
  const [askUnpublish, setAskUnpublish] = useState(false);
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
    } catch (e) {
      setState(refusal(e));
    }
  }
  async function clearOverride() {
    if (!edit) return;
    try {
      const o = (await client.overrides(month, edit.emp.id)).items.find((x) => x.day === edit.day.date);
      if (o) await client.deleteOverride(o.id);
      setEdit(null);
      await grid.load();
    } catch (e) {
      setState(refusal(e));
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
        <Button variant={published ? 'secondary' : 'primary'} disabled={!g || !target || pubBusy} loading={pubBusy} onClick={() => (published ? setAskUnpublish(true) : void togglePublish())} data-testid="roster-publish">
          {t(lang, published ? 'roUnpublish' : 'roPublish')}
        </Button>
      </ActionBar>
      <ConfirmDialog
        open={askUnpublish}
        onCancel={() => setAskUnpublish(false)}
        onConfirm={() => {
          setAskUnpublish(false);
          void togglePublish();
        }}
        title={t(lang, 'roUnpublishTitle')}
        message={fill(t(lang, 'roUnpublishAsk'), { dept: dept ? (g?.departments.find((d) => d.id === dept)?.name ?? '') : t(lang, 'roAllDepartments'), month })}
        confirmLabel={t(lang, 'roUnpublish')}
        cancelLabel={t(lang, 'roCancel')}
        closeLabel={t(lang, 'roClose')}
        danger
        confirmTestId="roster-unpublish-yes"
      />
      {pubFailed && <Alert tone="danger">{t(lang, 'roPublishFailed')}</Alert>}
      <Loading lang={lang} failed={grid.failed} ready={g !== null} retry={grid.load} />
      {g && emps.length === 0 && <div className="board"><EmptyState compact title={t(lang, 'roEmpty')} /></div>}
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
            {state !== 'idle' && <Alert tone="danger">{t(lang, state === 'own' ? 'roOwnRoster' : 'roSaveFailed')}</Alert>}
          </div>
        )}
      </Dialog>
      <div className="ro-pair">
        <AssignPattern client={client} lang={lang} emps={emps} patterns={patterns.data?.items ?? []} onDone={() => void grid.load()} />
        <Panel title="Excel" icon={<IconDownload size={20} />} tools={<Button size="sm" variant="secondary" icon={<IconDownload size={16} />} disabled={!dept || busy} onClick={() => void exportXlsx()} data-testid="roster-export">{t(lang, 'roExport')}</Button>}>
          <div className="board__body">
            {dept ? <FileField label={`${t(lang, 'roImport')} (.xlsx)`} accept=".xlsx" disabled={busy} data-testid="roster-import" clearAfterPick onFile={(f) => void importXlsx(f)} /> : <p className="muted">{t(lang, 'roImportNeedDept')}</p>}
      <div role="status">
        {imp === 'failed' && <Alert tone="danger">{t(lang, 'roImportFailed')}</Alert>}
        {imp && imp !== 'failed' && imp.applied && <Alert tone="success">{fill(t(lang, 'roImported'), { changed: imp.changed, unchanged: imp.unchanged })}{imp.published === false ? ` ${t(lang, 'roImportedDraft')}` : ''}</Alert>}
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
          </div>
        </Panel>
      </div>
    </section>
  );
}

/** The month x employee grid. Memoised: typing in the edit dialog must not redraw a few hundred cells. */
const RosterGrid = memo(function RosterGrid({ lang, dates, emps, onOpen }: { lang: Lang; dates: string[]; emps: RosterEmployee[]; onOpen: (emp: RosterEmployee, d: PlanDay) => void }) {
  const box = useShowToday<HTMLDivElement>(dates[0] ?? '');
  const today = zoneToday();
  return (
    <div ref={box} className="ro-scroll" role="region" aria-label={t(lang, 'roGridLabel')} tabIndex={0}>
      <table className="data ro-grid">
        <thead>
          <tr>
            <th scope="col">{t(lang, 'roEmployee')}</th>
            {dates.map((d) => (
              <th key={d} scope="col" title={d} className={weekendDate(d) ? 'ro-we' : undefined} data-today={d === today ? '' : undefined}>{d.slice(8)}</th>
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
                    className={`ro-cell${p.off ? ' ro-off' : p.isNight ? ' ro-night' : p.shiftName ? ' ro-shift' : ''}${p.holidayKind === 'holiday' ? ' ro-holiday' : ''}`}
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
  own_roster: 'roErrOwnRoster',
};
const errText = (code: string, lang: Lang) => (ERR[code] ? t(lang, ERR[code]!) : code);

/**
 * Assigns a rotating pattern to an employee from a date. An earlier assignment still running then is ended the day before; one
 * starting that very day is replaced in place (one request, so the person is never left without a pattern); a later one is kept and
 * the new assignment ends the day before it (the API refuses overlapping assignments). What the person has already is listed under
 * the form, where an assignment is given an end date or taken away.
 */
function AssignPattern({ client, lang, emps, patterns, onDone }: { client: HrClient; lang: Lang; emps: RosterEmployee[]; patterns: ShiftPattern[]; onDone: () => void }) {
  const [emp, setEmp] = useState('');
  const [pattern, setPattern] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const now = useLoad(() => (emp ? client.assignments(emp) : Promise.resolve({ items: [] as ShiftAssignment[] })), [client, emp]);
  const [edit, setEdit] = useState<ShiftAssignment | null>(null);
  const [gone, setGone] = useState<ShiftAssignment | null>(null);
  const [res, setRes] = useState<'ok' | 'failed' | 'own' | null>(null);
  const [busy, setBusy] = useState(false);
  const endFirst = Boolean(start && end && end < start);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setRes(null);
    setBusy(true);
    const ended: ShiftAssignment[] = [];
    try {
      const all = (await client.assignments(emp)).items;
      const later = all.filter((a) => a.startDate > start).map((a) => a.startDate).sort()[0];
      const endDate = [end, later ? prevDay(later) : ''].filter(Boolean).sort()[0] ?? null;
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
    } catch (err) {
      setRes(refusal(err));
    } finally {
      setBusy(false);
      void now.load();
    }
  }
  const change = async (fn: () => Promise<unknown>) => {
    if (busy) return;
    setRes(null);
    setBusy(true);
    try {
      await fn();
      setRes('ok');
      onDone();
    } catch (err) {
      setRes(refusal(err));
    } finally {
      setEdit(null);
      setGone(null);
      setBusy(false);
      void now.load();
    }
  };
  const nameOf = (a: ShiftAssignment) => patterns.find((p) => p.id === a.patternId)?.name ?? '';
  return (
    <Panel title={t(lang, 'roAssignTitle')} icon={<IconUsers size={20} />}>
    <div className="board__body">
    <form onSubmit={(e) => void submit(e)} className="board-form" aria-label={t(lang, 'roAssignTitle')} data-testid="roster-assign-form">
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
      <DateTimePicker label={t(lang, 'roEndDate')} mode="date" lang={lang} error={endFirst ? rt(lang, 'endFirst') : undefined} value={end} onChange={(e) => setEnd(e.target.value)} data-testid="roster-assign-end" />
      <Button type="submit" variant="secondary" loading={busy} disabled={busy || !emp || !pattern || !start || endFirst} data-testid="roster-assign">{t(lang, 'roAssign')}</Button>
    </form>
      <Msg lang={lang} ok={res === 'ok'} failed={res === 'failed' || res === 'own'} okKey="roAssigned" failKey={res === 'own' ? 'roOwnRoster' : 'roAssignFailed'} />
      {emp && now.data && now.data.items.length > 0 && (
        <ul className="ro-assigned" aria-label={t(lang, 'roAssignedNow')}>
          {now.data.items.map((a) => (
            <li key={a.id} data-testid="roster-assignment">
              <span>{nameOf(a)}: {day(a.startDate, lang)} – {a.endDate ? day(a.endDate, lang) : t(lang, 'roNoEnd')}</span>
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => setEdit(a)} data-testid="roster-assignment-end">{t(lang, 'roEndDate')}</Button>
              <Button size="sm" variant="danger-ghost" disabled={busy} onClick={() => setGone(a)} data-testid="roster-assignment-delete">{t(lang, 'roDelete')}</Button>
            </li>
          ))}
        </ul>
      )}
      <Dialog
        open={edit !== null}
        onClose={() => setEdit(null)}
        title={t(lang, 'roEndDate')}
        closeLabel={t(lang, 'roClose')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEdit(null)}>{t(lang, 'roCancel')}</Button>
            <Button variant="primary" loading={busy} disabled={!edit || (edit.endDate !== null && edit.endDate < edit.startDate)} onClick={() => edit && void change(() => client.updateAssignment(edit.id, { patternId: edit.patternId, startDate: edit.startDate, endDate: edit.endDate }))} data-testid="roster-assignment-save">{t(lang, 'roSave')}</Button>
          </>
        }
      >
        {edit && <DateTimePicker label={`${nameOf(edit)}: ${t(lang, 'roEndDate')}`} mode="date" lang={lang} error={edit.endDate !== null && edit.endDate < edit.startDate ? rt(lang, 'endFirst') : undefined} value={edit.endDate ?? ''} onChange={(e) => setEdit({ ...edit, endDate: e.target.value || null })} data-testid="roster-assignment-date" />}
      </Dialog>
      <ConfirmDialog
        open={gone !== null}
        onCancel={() => setGone(null)}
        onConfirm={() => gone && void change(() => client.deleteAssignment(gone.id))}
        title={t(lang, 'roDeleteTitle')}
        message={gone ? fill(t(lang, 'roDeleteConfirm'), { name: `${nameOf(gone)}, ${day(gone.startDate, lang)}` }) : ''}
        confirmLabel={t(lang, 'roDelete')}
        cancelLabel={t(lang, 'roCancel')}
        closeLabel={t(lang, 'roClose')}
        danger
        confirmTestId="roster-assignment-delete-yes"
      />
    </div>
    </Panel>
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
    <Panel
      title={t(lang, 'roMyPlan')}
      icon={<IconCalendar size={20} />}
      tools={<DateTimePicker label={t(lang, 'hrMonth')} mode="month" lang={lang} value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} data-testid="my-roster-month" />}
      testId="my-roster"
    >
      {(plan.data === null || plan.failed) && <div className="board__body"><Loading lang={lang} failed={plan.failed} ready={plan.data !== null} retry={plan.load} /></div>}
      {plan.data && plan.data.days.length === 0 && <EmptyState compact as="h3" title={t(lang, 'roNoPlan')} />}
      {plan.data && plan.data.days.length > 0 && (
        <div className="hr-scroll">
          <table className="data hr-plan">
            <thead>
              <tr>
                <th scope="col">{t(lang, 'hrColDate')}</th>
                <th scope="col">{t(lang, 'roColPlan')}</th>
                <th scope="col">{t(lang, 'roColHours')}</th>
              </tr>
            </thead>
            <tbody>
              {plan.data.days.map((p) => (
                <tr key={p.date} data-testid="my-roster-day">
                  <th scope="row">{day(p.date, lang)}</th>
                  <td>
                    {p.source === 'override' || p.source === 'pattern' || p.source === 'weekly' ? planText(p, lang) : t(lang, 'roNoPlan')}
                    {p.isNight && !p.shiftName?.toLowerCase().includes(t(lang, 'roNightBadge').toLowerCase()) && <> <Badge>{t(lang, 'roNightBadge')}</Badge></>}
                    {p.holidayKind && <> <Badge tone="accent">{t(lang, HOLIDAY[p.holidayKind])}</Badge></>}
                  </td>
                  <td>{p.shiftName && !p.off && p.start && p.end ? `${time(p.start, lang)}–${time(p.end, lang)}` : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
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

/** One side of a swap: who, which day, and the shift they agreed on. */
function SwapSide({ name, date, shift, lang }: { name: string; date: string; shift?: SwapShift | null; lang: Lang }) {
  return <>{name}, {day(date, lang)}{shift ? <><br /><small className="muted">{shift.name} {time(shift.start, lang)}–{time(shift.end, lang)}</small></> : null}</>;
}

/** Runs one action at a time: a second click lands before the re-render that disables the buttons. */
function useOneAtATime() {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      await fn();
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return { busy, run };
}

/** A table of swaps: whose day for whose, the state, and the row's own buttons. */
function SwapTable({ items, lang, actions }: { items: Swap[]; lang: Lang; actions: (s: Swap) => React.ReactNode }) {
  return (
    <div className="hr-scroll">
      <table className="data board-table">
        <thead>
          <tr>
            <th scope="col">{t(lang, 'hrRecEmployee')}</th>
            <th scope="col">{t(lang, 'roColleague')}</th>
            <th scope="col">{t(lang, 'hrColStatus')}</th>
            <th scope="col">{t(lang, 'roSwapReason')}</th>
            <th scope="col">{t(lang, 'hrNoteGiven')}</th>
            <th scope="col" className="board-acts">{t(lang, 'admActions')}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((s) => (
            <tr key={s.id} data-testid="swap-line">
              <th scope="row"><SwapSide name={s.requester.name} date={s.requesterDay} shift={s.requesterShift} lang={lang} /></th>
              <td data-label={t(lang, 'roColleague')}><SwapSide name={s.partner.name} date={s.partnerDay} shift={s.partnerShift} lang={lang} /></td>
              <td data-label={t(lang, 'hrColStatus')}><Badge tone={SWAP[s.state].tone}>{t(lang, SWAP[s.state].key)}</Badge></td>
              <td data-label={s.reason ? t(lang, 'roSwapReason') : undefined}>{s.reason}</td>
              <td data-label={s.note ? t(lang, 'hrNoteGiven') : undefined}>{s.note}</td>
              <td className="board-acts">{actions(s)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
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
  const [res, setRes] = useState<'ok' | 'failed' | 'answered' | 'notAnswered' | null>(null); // the last two: accept, decline or cancel
  const { busy, run } = useOneAtATime();
  const send = async () => {
    setRes(null);
    try {
      await client.createSwap({ partnerId: partner, requesterDay: mine, partnerDay: theirs, reason: reason.trim() });
      setRes('ok');
      setReason('');
    } catch {
      setRes('failed');
    }
    await list.load();
  };
  const act = (fn: () => Promise<unknown>) =>
    run(async () => {
      setRes(null);
      try {
        await fn();
        setRes('answered');
      } catch {
        setRes('notAnswered');
      }
      await list.load();
    });
  const items = list.data?.items ?? [];
  const incoming = items.filter((s) => s.incoming);
  const own = items.filter((s) => s.mine);
  return (
    <section aria-label={t(lang, 'roSwaps')} className="adm-stack" data-testid="swaps-view">
      <Panel title={t(lang, 'roSwaps')} icon={<IconRefresh size={20} />}>
        <div className="board__body">
          <form onSubmit={(e) => { e.preventDefault(); void run(send); }} className="board-form" aria-label={t(lang, 'roNewSwap')} data-testid="swap-form">
            <Select label={t(lang, 'roColleague')} required value={partner} onChange={(e) => setPartner(e.target.value)} data-testid="swap-partner">
              <option value="">–</option>
              {colleagues.data?.items.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </Select>
            <DateTimePicker label={t(lang, 'roMyDay')} mode="date" lang={lang} required value={mine} onChange={(e) => setMine(e.target.value)} data-testid="swap-mine" />
            <DateTimePicker label={t(lang, 'roTheirDay')} mode="date" lang={lang} required value={theirs} onChange={(e) => setTheirs(e.target.value)} data-testid="swap-theirs" />
            <TextField label={t(lang, 'roSwapReason')} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
            <Button type="submit" variant="primary" disabled={busy || !partner || !mine || !theirs} data-testid="swap-send">{t(lang, 'roSwapSend')}</Button>
          </form>
          <Msg lang={lang} ok={res === 'ok' || res === 'answered'} failed={res === 'failed' || res === 'notAnswered'} okKey={res === 'ok' ? 'roSwapSent' : 'roSaved'} failKey={res === 'failed' ? 'roSwapFailed' : 'roSaveFailed'} />
          <Loading lang={lang} failed={list.failed} ready={list.data !== null} retry={list.load} />
        </div>
      </Panel>
      {incoming.length > 0 && (
        <Panel title={t(lang, 'roIncomingSwaps')} count={incoming.length}>
          <SwapTable
            items={incoming}
            lang={lang}
            actions={(s) => (
              <>
                <Button size="sm" variant="danger-ghost" disabled={busy} onClick={() => void act(() => client.answerSwap(s.id, 'decline'))} data-testid="swap-decline">{t(lang, 'roDecline')}</Button>
                <Button size="sm" variant="primary" disabled={busy} onClick={() => void act(() => client.answerSwap(s.id, 'accept'))} data-testid="swap-accept">{t(lang, 'roAccept')}</Button>
              </>
            )}
          />
        </Panel>
      )}
      {list.data && (
        <Panel title={t(lang, 'roMySwaps')} count={own.length}>
          {own.length === 0 && <EmptyState compact as="h3" title={t(lang, 'roNoSwaps')} />}
          {own.length > 0 && (
            <SwapTable
              items={own}
              lang={lang}
              actions={(s) =>
                s.state === 'pending_partner' || s.state === 'pending_manager' ? (
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => void act(() => client.cancelSwap(s.id))} data-testid="swap-cancel">{t(lang, 'roCancelSwap')}</Button>
                ) : null
              }
            />
          )}
        </Panel>
      )}
    </section>
  );
}

/** Swaps waiting for the manager's (or administrator's) decision; a separate section from the other requests. */
export function SwapApprovals({ client, lang }: { client: HrClient; lang: Lang }) {
  const list = useLoad(() => client.swaps(), [client]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<'ok' | 'failed' | 'changed' | null>(null);
  const { busy, run } = useOneAtATime();
  const decide = async (s: Swap, decision: 'approve' | 'reject') => {
    try {
      await client.decideSwap(s.id, decision, (notes[s.id] ?? '').trim());
      setMsg('ok');
    } catch (e) {
      setMsg(e instanceof ApiError && e.code === 'plan_changed' ? 'changed' : 'failed');
    }
    await list.load();
  };
  const items = list.data?.items.filter((s) => s.canDecide) ?? [];
  return (
    <Panel title={t(lang, 'roSwapApprovals')} icon={<IconRefresh size={20} />} count={items.length} testId="swap-approvals">
      {(list.data === null || list.failed) && <div className="board__body board__wait"><Loading lang={lang} failed={list.failed} ready={list.data !== null} retry={list.load} /></div>}
      <div className={msg ? 'board__body' : undefined}><Msg lang={lang} ok={msg === 'ok'} failed={msg === 'failed' || msg === 'changed'} okKey="hrDecided" failKey={msg === 'changed' ? 'roSwapChanged' : 'hrDecideFailed'} /></div>
      {list.data && items.length === 0 && <EmptyState compact as="h3" title={t(lang, 'roNoSwapApprovals')} />}
      {items.length > 0 && (
        <div className="hr-scroll">
          <table className="data board-table">
            <thead>
              <tr>
                <th scope="col">{t(lang, 'hrRecEmployee')}</th>
                <th scope="col">{t(lang, 'roColleague')}</th>
                <th scope="col">{t(lang, 'roSwapReason')}</th>
                <th scope="col">{t(lang, 'hrNote')}</th>
                <th scope="col" className="board-acts">{t(lang, 'admActions')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((s) => (
                <tr key={s.id} data-testid="swap-line">
                  <th scope="row"><SwapSide name={s.requester.name} date={s.requesterDay} shift={s.requesterShift} lang={lang} /></th>
                  <td data-label={t(lang, 'roColleague')}><SwapSide name={s.partner.name} date={s.partnerDay} shift={s.partnerShift} lang={lang} /></td>
                  <td data-label={s.reason ? t(lang, 'roSwapReason') : undefined}>{s.reason}</td>
                  <td className="board-note"><TextField label={t(lang, 'hrNote')} placeholder={t(lang, 'hrNote')} maxLength={500} value={notes[s.id] ?? ''} onChange={(e) => setNotes({ ...notes, [s.id]: e.target.value })} /></td>
                  <td className="board-acts">
                    <Button size="sm" variant="danger-ghost" disabled={busy} onClick={() => void run(() => decide(s, 'reject'))} data-testid="swap-reject">{t(lang, 'hrReject')}</Button>
                    <Button size="sm" variant="primary" disabled={busy} onClick={() => void run(() => decide(s, 'approve'))} data-testid="swap-approve">{t(lang, 'hrApprove')}</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
