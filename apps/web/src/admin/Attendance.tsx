import { useCallback, useEffect, useRef, useState } from 'react';
import { PageHead } from '../pages/PageHead';
import { settingsBack } from './settings-back';
import { ApiError } from '../http';
import { t, type Key, type Lang } from '../i18n';
import { Alert, Badge, EmptyState, LoadingState, Button, IconButton, IconPlus, IconX, Checkbox, DateTimePicker, FileField, Select, Tabs, TextField, IconImage, IconLock, IconTrash } from '../ui';
import { RowMenu } from '../attendance/RowMenu';
import { SaveBar } from '../settings/SaveBar';
import { days as dayText, LedgerList } from '../attendance/BalancesViews';
import type { TeamBalances } from '../attendance/hrApi';
import type { AdminUser, AttAbsenceRule, AttAbsenceType, AttEmployee, AttKiosk, AttKioskCreated, AttPhoto, AttSchedule, AttSettings, AttZone, Department } from './client';
import { everyUser, personName } from './helpers';
import { attendanceToday } from './employee-helpers';
import { ConfirmDialog, ErrorBox, Modal, Status, TableWrap, tf, useAdmin, useAskDelete } from './ui';
import { dateText, weekdayShort } from '../ui/dates';
import { Panel } from '../attendance/Board';
import { Zones } from './zones/Zones';

export const TABS = ['employees', 'zones', 'kiosks', 'schedules', 'absence', 'balances', 'managers', 'settings'] as const;
type Tab = (typeof TABS)[number];
const TAB_LABEL = { employees: 'attTabEmployees', zones: 'attTabZones', kiosks: 'attTabKiosks', schedules: 'attTabSchedules', absence: 'attTabAbsence', balances: 'balTabBalances', managers: 'attTabManagers', settings: 'attTabSettings' } as const;
/** The consent text the admin confirms for the employee; stored with every photo so a later text change can be told apart. */
export const CONSENT_VERSION = 'v1';
const NONE = '';

export { zoneInputError } from './zones/Zones';

function photoErrorKey(e: unknown): Key {
  if (e instanceof ApiError) {
    const reason = e.extra?.['reason'];
    if (e.status === 422) return reason === 'many_faces' ? 'attPhotoManyFaces' : reason === 'low_quality' ? 'attPhotoLowQuality' : 'attPhotoNoFace';
    if (e.status === 415) return 'attPhotoType';
    if (e.status === 413) return 'attPhotoSize';
    if (e.status === 503 || e.status === 502) return 'attFaceDown';
  }
  return 'errGeneric';
}

export function Attendance({ tab: named, onTab }: { tab?: string; onTab?: (tab: string) => void } = {}) {
  const { lang } = useAdmin();
  // In HR the address names the tab (/hr/settings/zones); on its own the component keeps the choice.
  const [local, setLocal] = useState<Tab>('employees');
  const tab = onTab ? (TABS.find((x) => x === named) ?? 'employees') : local;
  const setTab = (x: Tab) => (onTab ? onTab(x) : setLocal(x));
  return (
    <section aria-labelledby="sec-att" data-testid="admin-attendance">
      <PageHead title={t(lang, 'hrTabSettings')} titleId="sec-att" back={settingsBack(lang)} />
      <Tabs label={t(lang, 'hrTabSettings')} value={tab} onChange={(id) => setTab(id as Tab)} tabs={TABS.map((id) => ({ id, label: t(lang, TAB_LABEL[id]), panel: tab === id ? panelOf(id) : null }))} />
    </section>
  );
}
function panelOf(id: Tab) {
  return id === 'employees' ? <Employees /> : id === 'zones' ? <Zones /> : id === 'kiosks' ? <Kiosks /> : id === 'schedules' ? <Schedules /> : id === 'absence' ? <Absence /> : id === 'balances' ? <Balances /> : id === 'managers' ? <Managers /> : <Settings />;
}

/** Shared by the tabs: load once, keep the error, reload on demand. */
function useLoad<T>(fn: () => Promise<T>) {
  const { lang, report } = useAdmin();
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setData(await fn());
      setErr(null);
    } catch (e) {
      setErr(t(lang, report(e)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  return { data, err, setErr, load };
}

// ---- Employees ---------------------------------------------------------------------------------------------------

function Employees() {
  const { client, lang, report } = useAdmin();
  const a = client.attendance;
  const emps = useLoad(async () => {
    const [e, d, s, u] = await Promise.all([a.listEmployees(), client.listDepartments(), a.listSchedules(), everyUser(client)]);
    return { employees: e.items, departments: d as Department[], schedules: s.items as AttSchedule[], users: u };
  });
  const [notice, setNotice] = useState('');
  const [member, setMember] = useState(NONE);
  const [photosOf, setPhotosOf] = useState<AttEmployee | null>(null);
  const [editing, setEditing] = useState<AttEmployee | null>(null);
  const [removing, setRemoving] = useState<AttEmployee | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      await emps.load();
    } catch (e) {
      emps.setErr(t(lang, report(e, { conflict: 'admErrConflict' })));
    } finally {
      setBusy(false);
    }
  };
  const d = emps.data;
  const taken = new Set(d?.employees.map((e) => e.userId));

  return (
    <div className="adm-stack">
      <Status text={notice} />
      <ErrorBox text={emps.err} />
      <Panel title={t(lang, 'attTabEmployees')} count={d?.employees.length} tools={<>
        <Select label={t(lang, 'attPickMember')} search={t(lang, 'admSearch')} value={member} onChange={(e) => setMember(e.target.value)}>
          <option value={NONE}>{t(lang, 'attPickMember')}</option>
          {d?.users.filter((u) => !taken.has(u.id) && !u.disabled).map((u) => (
            <option key={u.id} value={u.id}>{personName(u)}</option>
          ))}
        </Select>
        <Button variant="primary" disabled={!member || busy} data-testid="att-add-member" onClick={() => void run(async () => { const e = await a.addMember(member); setMember(NONE); setNotice(tf(lang, 'attAdded', { name: e.displayName })); })}>{t(lang, 'attAddMember')}</Button></>}>
      {d === null && !emps.err && <LoadingState label={t(lang, 'admLoading')} />}
      {d && d.employees.length === 0 && <EmptyState compact title={t(lang, 'admNoItems')} />}
      {d && d.employees.length > 0 && (
        <TableWrap label={t(lang, 'admTableScroll')}>
          <table className="data board-table att-emp">
            <thead>
              <tr>
                <th scope="col">{t(lang, 'attName')}</th>
                <th scope="col">{t(lang, 'attDepartment')}</th>
                <th scope="col">{t(lang, 'attSchedule')}</th>
                <th scope="col">{t(lang, 'attWorkplace')}</th>
                <th scope="col">{t(lang, 'attState')}</th>
                <th scope="col" className="board-acts">{t(lang, 'admActions')}</th>
              </tr>
            </thead>
            <tbody>
              {d.employees.map((e) => (
                <tr key={e.id} data-testid="att-employee">
                  <th scope="row">{e.displayName}{e.userId ? '' : ` (${t(lang, 'attAccountless')})`}</th>
                  <td data-label={t(lang, 'attDepartment')}>{d.departments.find((p) => p.id === e.departmentId)?.name ?? t(lang, 'attNone')}</td>
                  <td data-label={t(lang, 'attSchedule')}>{d.schedules.find((s) => s.id === e.scheduleId)?.name ?? t(lang, 'attFollowOrg')}</td>
                  <td data-label={t(lang, 'attWorkplace')}>{t(lang, e.remoteAllowed ? 'attRemote' : 'attOffice')}</td>
                  <td data-label={t(lang, 'attState')}>
                    <span className="att-emp__state">
                      <Badge tone={e.active ? 'success' : 'neutral'} dot>{t(lang, e.active ? 'attActive' : 'attPaused')}</Badge>
                      {e.photoCount === 0 && e.active && <Badge tone="warning">{t(lang, 'attNoPhoto')}</Badge>}
                    </span>
                  </td>
                  <td className="board-acts board-acts--row">
                    <Button size="sm" onClick={() => setEditing(e)} data-testid="att-emp-edit">{t(lang, 'attEdit')}</Button>
                    <RowMenu
                      lang={lang}
                      name={e.displayName}
                      items={[
                        { id: 'photos', label: `${t(lang, 'attPhotos')} (${e.photoCount})`, icon: <IconImage size={16} />, testId: 'att-photos-open', onSelect: () => setPhotosOf(e) },
                        { id: 'delete', label: t(lang, 'attRemoveEmployee'), icon: <IconTrash size={16} />, tone: 'danger', testId: 'att-emp-delete', onSelect: () => setRemoving(e) },
                      ]}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      </Panel>
      {editing && d && <EmployeeDialog employee={editing} departments={d.departments} schedules={d.schedules} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); setNotice(t(lang, 'attSaved')); void emps.load(); }} />}
      {photosOf && <Photos employee={photosOf} onClose={() => { setPhotosOf(null); void emps.load(); }} />}
      {removing && (
        <ConfirmDialog
          title={t(lang, 'attRemoveEmployee')}
          message={tf(lang, 'attConfirmRemove', { name: removing.displayName })}
          confirmLabel={t(lang, 'attDelete')}
          danger
          busy={busy}
          error={null}
          onConfirm={() => void run(() => a.deleteEmployee(removing.id)).then(() => setRemoving(null))}
          onCancel={() => setRemoving(null)}
        />
      )}
    </div>
  );
}

/** Department, schedule, workplace and state of one employee; nothing is sent before Save, and only what changed. */
function EmployeeDialog({ employee: e, departments, schedules, onClose, onSaved }: { employee: AttEmployee; departments: Department[]; schedules: AttSchedule[]; onClose: () => void; onSaved: () => void }) {
  const { client, lang, report } = useAdmin();
  const [f, setF] = useState({ departmentId: e.departmentId, scheduleId: e.scheduleId, remoteAllowed: e.remoteAllowed, active: e.active });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // The last working day: for somebody made inactive here, inactive already, or whose account is blocked. Today unless changed.
  const left = !f.active || (e.active && Boolean(e.endedOn));
  const endedBefore = e.endedOn ?? attendanceToday();
  const [endedOn, setEndedOn] = useState(endedBefore);
  const changed = {
    ...(Object.fromEntries((Object.keys(f) as Array<keyof typeof f>).filter((k) => f[k] !== e[k]).map((k) => [k, f[k]])) as Partial<typeof f>),
    ...(left && endedOn && endedOn !== endedBefore ? { endedOn } : {}),
  };
  const dirty = Object.keys(changed).length > 0;
  const submit = async (x: React.FormEvent) => {
    x.preventDefault();
    if (!dirty || busy) return;
    setBusy(true);
    setErr(null);
    try {
      await client.attendance.updateEmployee(e.id, changed);
      onSaved();
    } catch (y) {
      setErr(t(lang, report(y, { conflict: 'admErrConflict' })));
      setBusy(false);
    }
  };
  return (
    <Modal title={`${t(lang, 'attEdit')}: ${e.displayName}`} onClose={onClose} escape={!busy}>
      <form className="form" onSubmit={(x) => void submit(x)} noValidate data-testid="att-emp-form">
        <Select label={t(lang, 'attDepartment')} value={f.departmentId ?? NONE} onChange={(x) => setF({ ...f, departmentId: x.target.value || null })} data-testid="att-emp-dept">
          <option value={NONE}>{t(lang, 'attNone')}</option>
          {departments.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
        <Select label={t(lang, 'attSchedule')} value={f.scheduleId ?? NONE} onChange={(x) => setF({ ...f, scheduleId: x.target.value || null })} data-testid="att-emp-sched">
          <option value={NONE}>{t(lang, 'attFollowOrg')}</option>
          {schedules.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </Select>
        <Checkbox label={t(lang, 'attRemoteAllow')} checked={f.remoteAllowed} onChange={(x) => setF({ ...f, remoteAllowed: x.target.checked })} data-testid="att-emp-remote" />
        <Checkbox label={t(lang, 'attActiveAllow')} checked={f.active} onChange={(x) => setF({ ...f, active: x.target.checked })} data-testid="att-emp-active" />
        {left ? <DateTimePicker label={t(lang, 'attEndedOn')} hint={t(lang, 'attEndedOnHint')} mode="date" lang={lang} value={endedOn} onChange={(x) => setEndedOn(x.target.value)} data-testid="att-emp-ended" /> : null}
        <ErrorBox text={err} />
        <div className="modal-actions">
          <Button type="button" onClick={onClose} disabled={busy}>{t(lang, 'cancel')}</Button>
          <Button type="submit" variant="primary" loading={busy} disabled={!dirty} data-testid="att-emp-save">{t(lang, 'attSave')}</Button>
        </div>
      </form>
    </Modal>
  );
}

/** A reference photo, fetched with the Authorization header (an <img src> cannot send it) and shown from a temporary object URL. */
function Thumb({ employeeId, photoId }: { employeeId: string; photoId: string }) {
  const { client, lang } = useAdmin();
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let url: string | null = null;
    let live = true;
    client.attendance.photoBlob(employeeId, photoId).then(
      (b) => {
        if (!live || typeof URL.createObjectURL !== 'function') return;
        url = URL.createObjectURL(b);
        setSrc(url);
      },
      () => undefined,
    );
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [client, employeeId, photoId]);
  return src ? <img src={src} alt={t(lang, 'attPhotoAlt')} width={96} height={96} style={{ objectFit: 'cover', borderRadius: 8 }} /> : <div style={{ width: 96, height: 96 }} aria-hidden />;
}

function Photos({ employee, onClose }: { employee: AttEmployee; onClose: () => void }) {
  const { client, lang, report } = useAdmin();
  const [ask, askDialog] = useAskDelete();
  const a = client.attendance;
  const photos = useLoad(async () => (await a.listPhotos(employee.id)).items as AttPhoto[]);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const upload = async () => {
    const f = file.current?.files?.[0];
    if (!f || !consent) return;
    setBusy(true);
    setErr(null);
    try {
      await a.uploadPhoto(employee.id, f, CONSENT_VERSION);
      if (file.current) file.current.value = '';
      await photos.load();
    } catch (e) {
      setErr(t(lang, photoErrorKey(e)));
    } finally {
      setBusy(false);
    }
  };
  const remove = async (p: AttPhoto) => {
    try {
      await a.deletePhoto(employee.id, p.id);
      await photos.load();
    } catch (e) {
      setErr(t(lang, report(e)));
    }
  };
  return (
    <Modal title={tf(lang, 'attPhotosOf', { name: employee.displayName })} onClose={onClose} wide escape={!busy}>
      <p className="muted">{t(lang, 'attPhotosHint')}</p>
      <ErrorBox text={err ?? photos.err} />
      {photos.data?.length === 0 && <p className="muted">{t(lang, 'attNoPhotos')}</p>}
      <ul className="row" style={{ listStyle: 'none', padding: 0, flexWrap: 'wrap', gap: 12 }}>
        {photos.data?.map((p) => (
          <li key={p.id} data-testid="att-photo">
            <Thumb employeeId={employee.id} photoId={p.id} />
            <div className="muted">{tf(lang, 'attPhotoQuality', { q: p.quality.toFixed(2) })}</div>
            <div className="muted">{tf(lang, 'attPhotoConsent', { at: p.consentAt.slice(0, 10), version: p.consentVersion })}</div>
            <Button size="sm" variant="danger-ghost" onClick={() => ask(tf(lang, 'attPhotoOf', { name: employee.displayName }), () => remove(p))}>{t(lang, 'attPhotoDelete')}</Button>
          </li>
        ))}
      </ul>
      <div className="form">
        <Checkbox label={t(lang, 'attConsent')} checked={consent} onChange={(e) => setConsent(e.target.checked)} data-testid="att-consent" />
        <FileField ref={file} label={t(lang, 'attUpload')} accept="image/jpeg,image/png" data-testid="att-file" />
        {!consent && <p className="muted">{t(lang, 'attConsentNeeded')}</p>}
        <div className="modal-actions">
          <Button onClick={onClose}>{t(lang, 'admIntClose')}</Button>
          <Button variant="primary" disabled={!consent} loading={busy} onClick={() => void upload()} data-testid="att-upload">{t(lang, 'attUpload')}</Button>
        </div>
      </div>
      {askDialog}
    </Modal>
  );
}

// ---- Schedules ---------------------------------------------------------------------------------------------------

const DAYS = ['1', '2', '3', '4', '5', '6', '7'] as const;

/** "Du–Ju 09:00–18:00, Sh 09:00–14:00": the days in a row that share their hours, together. */
export function hoursOf(weekly: AttSchedule['weekly'], lang: Lang): string {
  const name = (d: string) => weekdayShort(lang, new Date(2024, 0, Number(d))); // 1 January 2024 was a Monday
  const runs: Array<{ from: string; to: string; hours: string }> = [];
  for (const d of DAYS) {
    const w = weekly[d];
    if (!w) continue;
    const hours = `${w.start}–${w.end}`;
    const last = runs[runs.length - 1];
    if (last && last.hours === hours && Number(last.to) === Number(d) - 1) last.to = d;
    else runs.push({ from: d, to: d, hours });
  }
  return runs.map((r) => `${r.from === r.to ? name(r.from) : `${name(r.from)}–${name(r.to)}`} ${r.hours}`).join(', ');
}

/** `first`: the organisation has no working hours yet, so this schedule becomes them. */
function ScheduleDialog({ schedule, first, onClose, onSaved }: { schedule: AttSchedule | null; first: boolean; onClose: () => void; onSaved: () => void }) {
  const { client, lang, report } = useAdmin();
  const [name, setName] = useState(schedule?.name ?? (first ? t(lang, 'attHoursFirstName') : ''));
  const [days, setDays] = useState<Record<string, { on: boolean; start: string; end: string }>>(() =>
    Object.fromEntries(DAYS.map((d) => [d, { on: Boolean(schedule?.weekly[d] ?? (!schedule && Number(d) <= 5)), start: schedule?.weekly[d]?.start ?? '09:00', end: schedule?.weekly[d]?.end ?? '18:00' }])),
  );
  const [lunchStart, setLunchStart] = useState(schedule?.lunchStart ?? '');
  const [lunchEnd, setLunchEnd] = useState(schedule?.lunchEnd ?? '');
  const [grace, setGrace] = useState(String(schedule?.graceMinutes ?? 0));
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const setDay = (d: string, p: Partial<{ on: boolean; start: string; end: string }>) => setDays((s) => ({ ...s, [d]: { ...s[d]!, ...p } }));

  const copyHours = () => {
    const from = DAYS.find((d) => days[d]!.on);
    if (from) setDays((s) => Object.fromEntries(DAYS.map((d) => [d, { ...s[d]!, start: s[from]!.start, end: s[from]!.end }])));
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const weekly = Object.fromEntries(DAYS.filter((d) => days[d]!.on).map((d) => [d, { start: days[d]!.start, end: days[d]!.end }]));
    const g = Number(grace);
    const lunchOk = (lunchStart === '') === (lunchEnd === '') && (lunchStart === '' || lunchStart < lunchEnd);
    if (!name.trim() || Object.keys(weekly).length === 0 || Object.values(weekly).some((w) => !w.start || !w.end || w.start >= w.end) || !lunchOk || !Number.isInteger(g) || g < 0 || g > 240) return setErr(t(lang, 'attScheduleBad'));
    setBusy(true);
    const body = { name: name.trim(), weekly, lunchStart: lunchStart || null, lunchEnd: lunchEnd || null, graceMinutes: g };
    try {
      if (schedule) await client.attendance.updateSchedule(schedule.id, body);
      else {
        const made = await client.attendance.createSchedule(body);
        // Saved already: if only this step fails, the list shows "not chosen" and the choice is one click there.
        if (first) await client.attendance.setDefaultSchedule(made.id).catch(() => undefined);
      }
      onSaved();
    } catch (x) {
      setErr(t(lang, report(x, { conflict: 'admErrConflict' })));
      setBusy(false);
    }
  };
  return (
    <Modal title={t(lang, schedule ? 'attEdit' : first ? 'attHoursSet' : 'attScheduleAdd')} onClose={onClose} wide escape={!busy}>
      <form onSubmit={(e) => void submit(e)} className="form" noValidate>
        <TextField label={t(lang, 'attScheduleName')} required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} data-testid="att-sched-name" />
        <Button type="button" size="sm" className="att-same" onClick={copyHours} data-testid="att-sched-same">{t(lang, 'attHoursAll')}</Button>
        {DAYS.map((d) => (
          <div className="att-day" key={d}>
            <Checkbox label={t(lang, `attDay${d}` as Key)} checked={days[d]!.on} onChange={(e) => setDay(d, { on: e.target.checked })} />
            <DateTimePicker mode="time" lang={lang} label={t(lang, 'attDayStart')} value={days[d]!.start} disabled={!days[d]!.on} onChange={(e) => setDay(d, { start: e.target.value })} />
            <DateTimePicker mode="time" lang={lang} label={t(lang, 'attDayEnd')} value={days[d]!.end} disabled={!days[d]!.on} onChange={(e) => setDay(d, { end: e.target.value })} />
          </div>
        ))}
        <div className="att-pair">
          <DateTimePicker mode="time" lang={lang} label={t(lang, 'attLunchFrom')} value={lunchStart} onChange={(e) => setLunchStart(e.target.value)} />
          <DateTimePicker mode="time" lang={lang} label={t(lang, 'attLunchTo')} value={lunchEnd} onChange={(e) => setLunchEnd(e.target.value)} />
        </div>
        <TextField label={t(lang, 'attGrace')} type="number" min={0} max={240} value={grace} onChange={(e) => setGrace(e.target.value)} />
        <ErrorBox text={err} />
        <div className="modal-actions">
          <Button type="button" onClick={onClose} disabled={busy}>{t(lang, 'cancel')}</Button>
          <Button type="submit" variant="primary" loading={busy} data-testid="att-sched-save">{t(lang, 'attSave')}</Button>
        </div>
      </form>
    </Modal>
  );
}

function Schedules() {
  const { client, lang, report } = useAdmin();
  const [ask, askDialog] = useAskDelete();
  const a = client.attendance;
  const data = useLoad(async () => ({ ...(await a.listSchedules()), allDepartments: (await client.listDepartments()) as Department[] }));
  const [editing, setEditing] = useState<AttSchedule | 'new' | null>(null);
  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      await data.load();
    } catch (e) {
      data.setErr(t(lang, report(e)));
    }
  };
  const d = data.data;
  const assigned = new Map(d?.departments.map((x) => [x.departmentId, x.scheduleId]));
  return (
    <div className="adm-stack">
      <ErrorBox text={data.err} />
      <Panel
        title={t(lang, 'attSchedules')}
        count={d?.items.length}
        tools={d && d.items.length > 0 ? <Button size="sm" variant="primary" icon={<IconPlus size={16} />} onClick={() => setEditing('new')} data-testid="att-sched-add">{t(lang, 'attScheduleAdd')}</Button> : undefined}
      >
      {d === null && !data.err && <LoadingState label={t(lang, 'admLoading')} />}
      {d?.items.length === 0 && (
        <EmptyState compact title={t(lang, 'attHoursEmpty')} description={t(lang, 'attHoursEmptyHint')} action={<Button variant="primary" onClick={() => setEditing('new')} data-testid="att-sched-add">{t(lang, 'attHoursSet')}</Button>} />
      )}
      {d && d.items.length > 0 && (
        <div className="board__body att-org">
          <Select label={t(lang, 'attOrgHours')} value={d.defaultScheduleId ?? NONE} onChange={(e) => void act(() => a.setDefaultSchedule(e.target.value || null))} data-testid="att-org-hours">
            <option value={NONE}>{t(lang, 'attNone')}</option>
            {d.items.map((s) => <option key={s.id} value={s.id}>{`${s.name}: ${hoursOf(s.weekly, lang)}`}</option>)}
          </Select>
          {!d.defaultScheduleId && <Alert tone="warning">{t(lang, 'attOrgHoursNone')}</Alert>}
        </div>
      )}
      {d && d.items.length > 0 && (
        <TableWrap label={t(lang, 'admTableScroll')}>
          <table className="data board-table">
            <thead>
              <tr>
                <th scope="col">{t(lang, 'attScheduleName')}</th>
                <th scope="col">{t(lang, 'attHoursCol')}</th>
                <th scope="col">{t(lang, 'attGrace')}</th>
                <th scope="col" className="board-acts">{t(lang, 'admActions')}</th>
              </tr>
            </thead>
            <tbody>
              {d.items.map((s) => (
                <tr key={s.id} data-testid="att-schedule">
                  <th scope="row">{s.name} {s.id === d.defaultScheduleId && <Badge tone="accent">{t(lang, 'attHoursDefault')}</Badge>}</th>
                  <td data-label={t(lang, 'attHoursCol')}>{hoursOf(s.weekly, lang)}</td>
                  <td data-label={t(lang, 'attGrace')}>{s.graceMinutes}</td>
                  <td className="board-acts board-acts--row">
                    <Button size="sm" onClick={() => setEditing(s)} aria-label={`${t(lang, 'attEdit')}: ${s.name}`}>{t(lang, 'attEdit')}</Button>
                    <RowMenu lang={lang} name={s.name} items={[{ id: 'delete', label: t(lang, 'attDelete'), icon: <IconTrash size={16} />, tone: 'danger', testId: 'att-sched-delete', onSelect: () => ask(s.name, () => act(() => a.deleteSchedule(s.id))) }]} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      </Panel>
      {d && d.allDepartments.length > 0 && d.items.length > 0 && (
        <Panel title={t(lang, 'attDeptSchedules')}>
          <TableWrap label={t(lang, 'admTableScroll')}>
            <table className="data board-table att-two">
              <thead>
                <tr>
                  <th scope="col">{t(lang, 'attDepartment')}</th>
                  <th scope="col">{t(lang, 'attSchedule')}</th>
                </tr>
              </thead>
              <tbody>
                {d.allDepartments.map((p) => (
                  <tr key={p.id}>
                    <th scope="row">{p.name}</th>
                    <td data-label={t(lang, 'attSchedule')}>
                      <Select aria-label={`${t(lang, 'attSchedule')}: ${p.name}`} value={assigned.get(p.id) ?? NONE} onChange={(e) => void act(() => a.assignDepartment(p.id, e.target.value || null))}>
                        <option value={NONE}>{t(lang, 'attFollowOrg')}</option>
                        {d.items.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                      </Select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </Panel>
      )}
      {editing && <ScheduleDialog schedule={editing === 'new' ? null : editing} first={d?.items.length === 0} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void data.load(); }} />}
      {askDialog}
    </div>
  );
}

// ---- Absence types -----------------------------------------------------------------------------------------------

/** Who approves the requests of each department (the HR tab's manager role). */
function Managers() {
  const { client, lang, report } = useAdmin();
  const [ask, askDialog] = useAskDelete();
  const a = client.attendance;
  const data = useLoad(async () => {
    const [m, d, u] = await Promise.all([a.listManagers(), client.listDepartments(), everyUser(client)]);
    return { managers: m.items, departments: d as Department[], users: u };
  });
  const [pick, setPick] = useState<Record<string, string>>({});
  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      await data.load();
    } catch (e) {
      data.setErr(t(lang, report(e)));
    }
  };
  const d = data.data;
  return (
    <div className="adm-stack">
      <ErrorBox text={data.err} />
      <Panel title={t(lang, 'attTabManagers')}>
        {d === null && !data.err && <LoadingState label={t(lang, 'admLoading')} />}
        {d?.departments.length === 0 && <EmptyState compact title={t(lang, 'admNoItems')} />}
        {d && d.departments.length > 0 && (
          <>
          <p className="muted board__note">{t(lang, 'attManagersLead')}</p>
          <TableWrap label={t(lang, 'admTableScroll')}>
            <table className="data board-table att-two">
              <thead>
                <tr>
                  <th scope="col">{t(lang, 'attDepartment')}</th>
                  <th scope="col">{t(lang, 'attTabManagers')}</th>
                  <th scope="col">{t(lang, 'attAddManager')}</th>
                </tr>
              </thead>
              <tbody>
                {d.departments.map((dep) => {
                  const mine = d.managers.filter((m) => m.departmentId === dep.id);
                  const chosen = pick[dep.id] ?? NONE;
                  return (
                    <tr key={dep.id} data-testid="att-manager-dept">
                      <th scope="row">{dep.name}</th>
                      <td data-label={t(lang, 'attTabManagers')}>
                        {mine.length === 0 && <span className="muted">{t(lang, 'attNoManagers')}</span>}
                        {mine.length > 0 && (
                          <ul className="att-chips">
                            {mine.map((m) => (
                              <li key={m.userId}>
                                <span>{m.name}</span>
                                <IconButton size="sm" variant="ghost" label={`${t(lang, 'attDelete')}: ${m.name}, ${dep.name}`} icon={<IconX size={14} />} onClick={() => ask(m.name, () => act(() => a.removeManager(dep.id, m.userId)), tf(lang, 'attManagerAsk', { name: m.name, dept: dep.name }))} />
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                      <td data-label={t(lang, 'attAddManager')}>
                        <span className="att-inline">
                          <Select aria-label={`${t(lang, 'attPickManager')}: ${dep.name}`} search={t(lang, 'admSearch')} value={chosen} onChange={(e) => setPick({ ...pick, [dep.id]: e.target.value })}>
                            <option value={NONE}>{t(lang, 'attChoose')}</option>
                            {d.users.filter((u) => !u.disabled && !mine.some((m) => m.userId === u.id)).map((u) => (
                              <option key={u.id} value={u.id}>{personName(u)}</option>
                            ))}
                          </Select>
                          <Button size="sm" variant="secondary" disabled={!chosen} data-testid="att-manager-add" onClick={() => void act(async () => { await a.addManager(dep.id, chosen); setPick({ ...pick, [dep.id]: NONE }); })}>{t(lang, 'attAdd')}</Button>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableWrap>
          </>
        )}
      </Panel>
      {askDialog}
    </div>
  );
}

// ---- Kiosks ------------------------------------------------------------------------------------------------------

const KIOSK_STATE = { waiting: 'attKioskStateWaiting', paired: 'attKioskStatePaired', expired: 'attKioskStateExpired', revoked: 'attKioskStateRevoked' } as const;

function Kiosks() {
  const { client, lang, report } = useAdmin();
  const a = client.attendance;
  const list = useLoad(async () => {
    const [k, z] = await Promise.all([a.listKiosks(), a.listZones()]);
    return { kiosks: k.items as AttKiosk[], zones: z.items as AttZone[] };
  });
  const [name, setName] = useState('');
  const [zone, setZone] = useState(NONE);
  const [adding, setAdding] = useState(false);
  const [created, setCreated] = useState<AttKioskCreated | null>(null);
  const [revoking, setRevoking] = useState<AttKiosk | null>(null);
  const [ask, askDialog] = useAskDelete();
  const [busy, setBusy] = useState(false);
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      await list.load();
    } catch (e) {
      list.setErr(t(lang, report(e)));
    } finally {
      setBusy(false);
    }
  };
  const d = list.data;
  const when = (iso: string | null) => (iso ? dateText(lang, new Date(iso), { time: true }) : t(lang, 'attKioskNever'));
  return (
    <div className="adm-stack">
      <ErrorBox text={list.err} />
      <Panel
        title={t(lang, 'attTabKiosks')}
        count={d?.kiosks.length}
        tools={d && d.zones.length > 0 ? <Button size="sm" variant="primary" icon={<IconPlus size={16} />} onClick={() => { setName(''); setZone(d.zones.length === 1 ? d.zones[0]!.id : NONE); setAdding(true); }} data-testid="att-kiosk-add">{t(lang, 'attKioskCreate')}</Button> : undefined}
      >
      {d === null && !list.err && <LoadingState label={t(lang, 'admLoading')} />}
      {d?.kiosks.length === 0 && <EmptyState compact title={t(lang, 'attNoKiosks')} description={t(lang, d.zones.length === 0 ? 'attKioskNeedZone' : 'attKiosksLead')} />}
      {d && d.kiosks.length > 0 && (
        <TableWrap label={t(lang, 'admTableScroll')}>
          <table className="data board-table">
            <thead>
              <tr>
                <th scope="col">{t(lang, 'attName')}</th>
                <th scope="col">{t(lang, 'attKioskZone')}</th>
                <th scope="col">{t(lang, 'admStatus')}</th>
                <th scope="col">{t(lang, 'attKioskLastSeen')}</th>
                <th scope="col" className="board-acts">{t(lang, 'admActions')}</th>
              </tr>
            </thead>
            <tbody>
              {d.kiosks.map((k) => (
                <tr key={k.id} data-testid="att-kiosk">
                  <th scope="row">{k.name}</th>
                  <td data-label={t(lang, 'attKioskZone')}>{k.zoneName}</td>
                  <td data-label={t(lang, 'admStatus')}><Badge tone={k.state === 'paired' ? 'success' : k.state === 'waiting' ? 'warning' : 'neutral'} dot>{t(lang, KIOSK_STATE[k.state])}</Badge></td>
                  <td data-label={t(lang, 'attKioskLastSeen')}>{when(k.lastSeenAt)}</td>
                  <td className="board-acts board-acts--row">
                    <RowMenu
                      lang={lang}
                      name={k.name}
                      testId="att-kiosk-more"
                      items={[
                        ...(k.state !== 'revoked' ? [{ id: 'revoke', label: t(lang, 'attKioskRevoke'), icon: <IconLock size={16} />, testId: 'att-kiosk-revoke', onSelect: () => setRevoking(k) }] : []),
                        { id: 'delete', label: t(lang, 'attKioskDelete'), icon: <IconTrash size={16} />, tone: 'danger' as const, testId: 'att-kiosk-delete', onSelect: () => ask(k.name, () => act(() => a.deleteKiosk(k.id))) },
                      ]}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      </Panel>
      {askDialog}
      {adding && (
        <Modal title={t(lang, 'attKioskCreate')} onClose={() => setAdding(false)}>
          <form
            className="form"
            onSubmit={(e) => {
              e.preventDefault();
              const n = name.trim();
              if (n && zone) void act(async () => { setCreated(await a.createKiosk(n, zone)); setAdding(false); });
            }}
          >
            <TextField label={t(lang, 'attKioskName')} required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} data-testid="att-kiosk-name" />
            <Select label={t(lang, 'attKioskZone')} value={zone} onChange={(e) => setZone(e.target.value)} data-testid="att-kiosk-zone">
              <option value={NONE}>{t(lang, 'attChoose')}</option>
              {d?.zones.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
            </Select>
            <ErrorBox text={list.err} />
            <div className="modal-actions">
              <Button type="button" onClick={() => setAdding(false)} disabled={busy}>{t(lang, 'cancel')}</Button>
              <Button type="submit" variant="primary" loading={busy} disabled={!zone} data-testid="att-kiosk-create">{t(lang, 'attAdd')}</Button>
            </div>
          </form>
        </Modal>
      )}
      {created && (
        <Modal title={t(lang, 'attKioskCodeTitle')} onClose={() => setCreated(null)}>
          <p className="muted">{tf(lang, 'attKioskCodeHint', { url: `${location.origin}/kiosk` })}</p>
          <p><strong data-testid="att-kiosk-code" style={{ fontSize: 'var(--text-lg)', letterSpacing: '0.2em' }}>{created.pairingCode}</strong></p>
          <div className="modal-actions"><Button variant="primary" onClick={() => setCreated(null)}>{t(lang, 'attKioskCodeClose')}</Button></div>
        </Modal>
      )}
      {revoking && (
        <ConfirmDialog
          title={t(lang, 'attKioskRevoke')}
          message={tf(lang, 'attKioskRevokeConfirm', { name: revoking.name })}
          confirmLabel={t(lang, 'attKioskRevoke')}
          danger
          busy={busy}
          error={null}
          onConfirm={() => void act(() => a.revokeKiosk(revoking.id)).then(() => setRevoking(null))}
          onCancel={() => setRevoking(null)}
        />
      )}
    </div>
  );
}

function Absence() {
  const { client, lang, report } = useAdmin();
  const [ask, askDialog] = useAskDelete();
  const a = client.attendance;
  const types = useLoad(async () => (await a.listAbsenceTypes()).items as AttAbsenceType[]);
  const [editing, setEditing] = useState<AttAbsenceType | 'new' | null>(null);
  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      await types.load();
    } catch (e) {
      types.setErr(t(lang, report(e, { conflict: 'admErrConflict' })));
    }
  };
  const yes = (v: boolean | undefined) => <Badge tone={v ? 'success' : 'neutral'}>{t(lang, v ? 'attYes' : 'attNo')}</Badge>;
  return (
    <div className="adm-stack">
      <ErrorBox text={types.err} />
      <Panel
        title={t(lang, 'attTabAbsence')}
        count={types.data?.length}
        tools={<Button size="sm" variant="primary" icon={<IconPlus size={16} />} onClick={() => setEditing('new')} data-testid="att-absence-new">{t(lang, 'attAbsenceAdd')}</Button>}
      >
        {types.data === null && !types.err && <LoadingState label={t(lang, 'admLoading')} />}
        {types.data?.length === 0 && <EmptyState compact title={t(lang, 'admNoItems')} />}
        {types.data && types.data.length > 0 && (
          <TableWrap label={t(lang, 'admTableScroll')}>
            <table className="data board-table">
              <thead>
                <tr>
                  <th scope="col">{t(lang, 'attAbsenceName')}</th>
                  <th scope="col">{t(lang, 'attPaid')}</th>
                  <th scope="col">{t(lang, 'balQuota')}</th>
                  <th scope="col">{t(lang, 'balUnit')}</th>
                  <th scope="col">{t(lang, 'balAccrual')}</th>
                  <th scope="col">{t(lang, 'balCap')}</th>
                  <th scope="col" className="board-acts">{t(lang, 'admActions')}</th>
                </tr>
              </thead>
              <tbody>
                {types.data.map((x) => (
                  <tr key={x.id} data-testid="att-absence">
                    <th scope="row">{x.name}</th>
                    <td data-label={t(lang, 'attPaid')}>{yes(x.paid)}</td>
                    <td data-label={t(lang, 'balQuota')}>{x.tracksBalance ? x.quotaDays : '–'}</td>
                    <td data-label={t(lang, 'balUnit')}>{x.tracksBalance ? t(lang, x.unit === 'working' ? 'balUnitWorking' : 'balUnitCalendar') : '–'}</td>
                    <td data-label={t(lang, 'balAccrual')}>{x.tracksBalance ? t(lang, x.accrual === 'upfront' ? 'balAccrualUpfront' : 'balAccrualMonthly') : '–'}</td>
                    <td data-label={t(lang, 'balCap')}>{x.tracksBalance ? (x.carryOverCap ?? t(lang, 'attNoLimit')) : '–'}</td>
                    <td className="board-acts board-acts--row">
                      <Button size="sm" onClick={() => setEditing(x)} aria-label={`${t(lang, 'attEdit')}: ${x.name}`} data-testid="att-absence-edit">{t(lang, 'attEdit')}</Button>
                      <RowMenu lang={lang} name={x.name} items={[{ id: 'delete', label: t(lang, 'attDelete'), icon: <IconTrash size={16} />, tone: 'danger', testId: 'att-absence-delete', onSelect: () => ask(x.name, () => act(() => a.deleteAbsenceType(x.id)), tf(lang, 'attAbsenceDeleteAsk', { name: x.name })) }]} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Panel>
      {editing && <AbsenceDialog type={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void types.load(); }} />}
      {askDialog}
    </div>
  );
}

/** Yearly quota and carry-over cap: whole days or hundredths, 0 to 366 (the server checks again). */
export function dayCountOk(v: string): boolean {
  const n = Number(v);
  return v.trim() !== '' && Number.isFinite(n) && n >= 0 && n <= 366 && Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;
}

/** One absence type: its name, whether it is paid, and its leave-balance rule (yearly quota, unit, accrual, carry-over cap). */
function AbsenceDialog({ type, onClose, onSaved }: { type: AttAbsenceType | null; onClose: () => void; onSaved: () => void }) {
  const { client, lang, report } = useAdmin();
  const a = client.attendance;
  const [name, setName] = useState(type?.name ?? '');
  const [paid, setPaid] = useState(type?.paid ?? true);
  const [tracks, setTracks] = useState(type?.tracksBalance ?? false);
  const [quota, setQuota] = useState(String(type?.quotaDays ?? 21));
  const [unit, setUnit] = useState<AttAbsenceRule['unit']>(type?.unit ?? 'calendar');
  const [accrual, setAccrual] = useState<AttAbsenceRule['accrual']>(type?.accrual ?? 'monthly');
  const [unlimited, setUnlimited] = useState(type?.carryOverCap === null);
  const [cap, setCap] = useState(String(type?.carryOverCap ?? 0));
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const made = useRef<string | null>(null); // the type was created but its rule was refused: the next try changes it, not a second one
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = name.trim();
    if (!n || busy) return;
    if (tracks && !(dayCountOk(quota) && (unlimited || dayCountOk(cap)))) return setErr(t(lang, 'balRuleBad'));
    const rule = tracks ? { tracksBalance: true, quotaDays: Number(quota), unit, accrual, carryOverCap: unlimited ? null : Number(cap) } : { tracksBalance: false };
    setBusy(true);
    setErr(null);
    try {
      let id = type?.id ?? made.current;
      if (!id) id = made.current = (await a.createAbsenceType(n, paid)).id;
      if (type || tracks) await a.updateAbsenceType(id, n, paid, rule);
      onSaved();
    } catch (x) {
      setErr(t(lang, report(x, { conflict: 'admErrConflict' })));
      setBusy(false);
    }
  };
  return (
    <Modal title={type ? `${t(lang, 'attEdit')}: ${type.name}` : t(lang, 'attAbsenceAdd')} onClose={onClose} escape={!busy}>
      <form className="form" onSubmit={(e) => void submit(e)} noValidate data-testid="att-rule">
        <TextField label={t(lang, 'attAbsenceName')} required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} data-testid="att-absence-name" />
        <Checkbox label={t(lang, 'attPaid')} checked={paid} onChange={(e) => setPaid(e.target.checked)} />
        <Checkbox label={t(lang, 'balTracks')} checked={tracks} onChange={(e) => setTracks(e.target.checked)} data-testid="att-rule-tracks" />
        {tracks && (
          <>
            <div className="att-pair">
              <TextField label={t(lang, 'balQuota')} type="number" min={0} max={366} step="0.01" value={quota} onChange={(e) => setQuota(e.target.value)} data-testid="att-rule-quota" />
              <Select label={t(lang, 'balUnit')} value={unit} onChange={(e) => setUnit(e.target.value as typeof unit)} data-testid="att-rule-unit">
                <option value="calendar">{t(lang, 'balUnitCalendar')}</option>
                <option value="working">{t(lang, 'balUnitWorking')}</option>
              </Select>
              <Select label={t(lang, 'balAccrual')} value={accrual} onChange={(e) => setAccrual(e.target.value as typeof accrual)} data-testid="att-rule-accrual">
                <option value="monthly">{t(lang, 'balAccrualMonthly')}</option>
                <option value="upfront">{t(lang, 'balAccrualUpfront')}</option>
              </Select>
              <TextField label={t(lang, 'balCap')} type="number" min={0} max={366} step="0.01" disabled={unlimited} value={unlimited ? '' : cap} onChange={(e) => setCap(e.target.value)} data-testid="att-rule-cap" />
            </div>
            <Checkbox label={t(lang, 'balCapUnlimited')} checked={unlimited} onChange={(e) => setUnlimited(e.target.checked)} data-testid="att-rule-unlimited" />
          </>
        )}
        <ErrorBox text={err} />
        <div className="modal-actions">
          <Button type="button" onClick={onClose} disabled={busy}>{t(lang, 'cancel')}</Button>
          <Button type="submit" variant="primary" loading={busy} disabled={!name.trim()} data-testid="att-rule-save">{t(lang, 'attSave')}</Button>
        </div>
      </form>
    </Modal>
  );
}

// ---- Leave balances ---------------------------------------------------------------------------------------------

function Balances() {
  const { client, lang, report } = useAdmin();
  const a = client.attendance;
  const team = useLoad<TeamBalances>(() => a.balancesTeam());
  const [typeId, setTypeId] = useState('');
  const [open, setOpen] = useState<{ id: string; name: string; hiredOn: string | null } | null>(null);
  const [ledger, setLedger] = useState<Awaited<ReturnType<typeof a.balanceLedger>>['items'] | null>(null);
  const [hired, setHired] = useState('');
  const [adjDays, setAdjDays] = useState('');
  const [adjNote, setAdjNote] = useState('');
  const [adjusting, setAdjusting] = useState(false);
  const inFlight = useRef(false); // a double click lands before the re-render that disables the button, and would be written twice
  const [notice, setNotice] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const types = team.data?.types ?? [];
  const current = types.find((x) => x.typeId === typeId) ?? types[0];
  const openLedger = async (e: { id: string; name: string; hiredOn: string | null }) => {
    setOpen(e);
    setHired(e.hiredOn ?? '');
    setNotice('');
    setErr(null);
    setLedger(null);
    if (current) setLedger((await a.balanceLedger(e.id, current.typeId).catch((x) => (setErr(t(lang, report(x))), { items: [] }))).items);
  };
  if (!team.data) return <><ErrorBox text={team.err} /><LoadingState label={t(lang, 'admLoading')} /></>;
  const adjust = async (ev: React.FormEvent) => {
    ev.preventDefault();
    const n = Number(adjDays);
    if (!open || !current || !adjDays.trim() || !Number.isFinite(n) || n === 0 || !adjNote.trim()) return setErr(t(lang, 'balAdjustBad'));
    if (inFlight.current) return;
    inFlight.current = true;
    setAdjusting(true);
    try {
      await a.adjustBalance({ employeeId: open.id, absenceTypeId: current.typeId, days: n, note: adjNote.trim() });
      setAdjDays('');
      setAdjNote('');
      await team.load();
      await openLedger(open); // clears the messages: ours comes after it
      setNotice(t(lang, 'balAdjustSaved'));
    } catch (x) {
      setErr(t(lang, report(x)));
    } finally {
      inFlight.current = false;
      setAdjusting(false);
    }
  };
  const saveHired = async () => {
    if (!open) return;
    try {
      await a.setHiredOn(open.id, hired || null);
      setOpen({ ...open, hiredOn: hired || null });
      setErr(null);
      setNotice(t(lang, 'attSaved'));
      await team.load();
    } catch (x) {
      setErr(t(lang, report(x)));
    }
  };
  return (
    <div className="adm-stack" data-testid="att-balances">
      {types.length === 0 ? (
        <div className="board"><EmptyState compact title={t(lang, 'balNone')} /></div>
      ) : (
        <>
          <Panel
            title={t(lang, 'balTabBalances')}
            count={team.data.items.length}
            tools={
              <Select label={t(lang, 'balType')} value={current!.typeId} onChange={(e) => { setTypeId(e.target.value); setOpen(null); }} data-testid="att-bal-type">
                {types.map((x) => (
                  <option key={x.typeId} value={x.typeId}>{x.name}</option>
                ))}
              </Select>
            }
          >
          <TableWrap label={t(lang, 'admTableScroll')}>
            <table className="data board-table">
              <thead>
                <tr><th scope="col">{t(lang, 'balEmployee')}</th><th scope="col">{t(lang, 'balAvailable')}</th><th scope="col">{t(lang, 'balUsed')}</th><th scope="col">{t(lang, 'balPending')}</th><th scope="col" className="board-acts">{t(lang, 'admActions')}</th></tr>
              </thead>
              <tbody>
                {team.data.items.map((e) => {
                  const l = e.balances.find((b) => b.typeId === current!.typeId);
                  return (
                    <tr key={e.employeeId} data-testid="att-bal-row">
                      <th scope="row">{e.name}</th>
                      <td data-label={t(lang, 'balAvailable')}>{dayText(l?.balance ?? 0, lang)}</td>
                      <td data-label={t(lang, 'balUsed')}>{dayText(l?.used ?? 0, lang)}</td>
                      <td data-label={t(lang, 'balPending')}>{dayText(l?.pending ?? 0, lang)}</td>
                      <td className="board-acts board-acts--row"><Button size="sm" variant="secondary" onClick={() => void openLedger({ id: e.employeeId, name: e.name, hiredOn: e.hiredOn })} data-testid="att-bal-open">{t(lang, 'balHistory')}</Button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableWrap>
          </Panel>
        </>
      )}
      {open && current && (
        <Modal title={t(lang, 'balHistoryOf').replace('{name}', open.name)} onClose={() => setOpen(null)}>
          <div className="adm-stack">
          <Status text={notice} />
          <ErrorBox text={err} />
          <form className="row toolbar" onSubmit={(ev) => void adjust(ev)} noValidate>
            <TextField label={t(lang, 'balAdjustDays')} type="number" step="0.01" value={adjDays} onChange={(e) => setAdjDays(e.target.value)} data-testid="att-adj-days" />
            <TextField label={t(lang, 'balAdjustNote')} maxLength={500} value={adjNote} onChange={(e) => setAdjNote(e.target.value)} data-testid="att-adj-note" />
            <Button type="submit" variant="primary" loading={adjusting} data-testid="att-adj-save">{t(lang, 'balAdjustSave')}</Button>
          </form>
          <div className="row toolbar">
            <DateTimePicker label={t(lang, 'balHiredOn')} mode="date" lang={lang} value={hired} onChange={(e) => setHired(e.target.value)} data-testid="att-hired" />
            <Button variant="secondary" onClick={() => void saveHired()} data-testid="att-hired-save">{t(lang, 'balHiredOnSave')}</Button>
          </div>
          {ledger && <LedgerList items={ledger} lang={lang} />}
          </div>
        </Modal>
      )}
    </div>
  );
}

// ---- Settings ----------------------------------------------------------------------------------------------------

function Settings() {
  const { client, lang, report } = useAdmin();
  const s = useLoad(() => client.attendance.getSettings());
  const [draft, setDraft] = useState<AttSettings | null>(null);
  const [base, setBase] = useState<AttSettings | null>(null); // as stored: the bar below shows while the form differs from it
  const [days, setDays] = useState('');
  const [notice, setNotice] = useState('');
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (s.data) {
      setDraft(s.data);
      setBase(s.data);
      setDays(String(s.data.photoRetentionDays));
    }
  }, [s.data]);
  if (!draft || !base) return <><ErrorBox text={s.err} /><LoadingState label={t(lang, 'admLoading')} /></>;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = Number(days);
    if (!(Number.isInteger(n) && n >= 1 && n <= 3650)) return setErr(t(lang, 'admErrBadRequest'));
    try {
      const out = await client.attendance.putSettings({ ...draft, photoRetentionDays: n });
      setDraft(out);
      setBase(out);
      setDays(String(out.photoRetentionDays));
      setErr(null);
      setNotice(t(lang, 'attSaved'));
    } catch (x) {
      setErr(t(lang, report(x)));
    }
  };
  return (
    <Panel title={t(lang, 'attTabSettings')}>
      <form className="board__body" onSubmit={(e) => void save(e)} noValidate>
        <Checkbox label={t(lang, 'attFaceRequired')} checked={draft.faceRequired} onChange={(e) => { setNotice(''); setDraft({ ...draft, faceRequired: e.target.checked }); }} />
        <div className="board-form">
          <TextField label={t(lang, 'attRetentionDays')} type="number" min={1} max={3650} value={days} onChange={(e) => { setNotice(''); setDays(e.target.value); }} data-testid="att-days" />
        </div>
        <p className="muted">{t(lang, 'attRetentionHint')}</p>
        <ErrorBox text={err} />
        <SaveBar
          id="att-settings"
          dirty={draft.faceRequired !== base.faceRequired || days !== String(base.photoRetentionDays)}
          text={t(lang, 'admPolUnsaved')}
          saveLabel={t(lang, 'attSave')}
          cancelLabel={t(lang, 'cancel')}
          onCancel={() => { setDraft(base); setDays(String(base.photoRetentionDays)); setErr(null); }}
        />
        <Status text={notice} />
      </form>
    </Panel>
  );
}
