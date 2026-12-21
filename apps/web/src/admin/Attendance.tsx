import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../http';
import { t, type Key } from '../i18n';
import { Button, Checkbox, DateTimePicker, FileField, Select, Tabs, TextField } from '../ui';
import { days as dayText, LedgerList } from '../attendance/BalancesViews';
import type { TeamBalances } from '../attendance/hrApi';
import type { AdminUser, AttAbsenceRule, AttAbsenceType, AttEmployee, AttKiosk, AttKioskCreated, AttPhoto, AttSchedule, AttSettings, AttZone, Department } from './client';
import { saveBlob } from './download';
import { ConfirmDialog, ErrorBox, Modal, Status, TableWrap, tf, useAdmin } from './ui';
import { dateText } from '../ui/dates';

const TABS = ['employees', 'zones', 'kiosks', 'schedules', 'absence', 'balances', 'managers', 'settings'] as const;
type Tab = (typeof TABS)[number];
const TAB_LABEL = { employees: 'attTabEmployees', zones: 'attTabZones', kiosks: 'attTabKiosks', schedules: 'attTabSchedules', absence: 'attTabAbsence', balances: 'balTabBalances', managers: 'attTabManagers', settings: 'attTabSettings' } as const;
/** The consent text the admin confirms for the employee; stored with every photo so a later text change can be told apart. */
export const CONSENT_VERSION = 'v1';
const NONE = '';

/** "203.0.113.0/24", "2001:db8::/32": an address and a prefix (the server checks it again and refuses host bits set to the right of the mask). */
export function isCidr(s: string): boolean {
  const m = /^([0-9a-fA-F:.]+)\/(\d{1,3})$/.exec(s);
  if (!m) return false;
  const bits = Number(m[2]);
  if (m[1]!.includes(':')) return bits <= 128 && /^[0-9a-fA-F:]*:[0-9a-fA-F:]*$/.test(m[1]!);
  const o = m[1]!.split('.');
  return bits <= 32 && o.length === 4 && o.every((x) => /^\d{1,3}$/.test(x) && Number(x) <= 255);
}

export function zoneInputError(z: { lat: number; lng: number; radiusM: number }): boolean {
  return !(Number.isFinite(z.lat) && Number.isFinite(z.lng) && z.lat >= -90 && z.lat <= 90 && z.lng >= -180 && z.lng <= 180 && Number.isInteger(z.radiusM) && z.radiusM >= 20 && z.radiusM <= 5000);
}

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

export function Attendance() {
  const { lang } = useAdmin();
  const [tab, setTab] = useState<Tab>('employees');
  return (
    <section aria-labelledby="sec-att" data-testid="admin-attendance">
      <h2 id="sec-att" className="sec-title">{t(lang, 'admAttendance')}</h2>
      <p className="muted sec-lead">{t(lang, 'attLead')}</p>
      <TimesheetDownload />
      <Tabs label={t(lang, 'admAttendance')} value={tab} onChange={(id) => setTab(id as Tab)} tabs={TABS.map((id) => ({ id, label: t(lang, TAB_LABEL[id]), panel: tab === id ? panelOf(id) : null }))} />
    </section>
  );
}
/** Monthly timesheet (Excel or CSV) for one calendar month. The server audits every download. */
function TimesheetDownload() {
  const { client, lang, report } = useAdmin();
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [format, setFormat] = useState<'csv' | 'xlsx' | 'pdf'>('xlsx');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const download = async () => {
    setBusy(true);
    setErr(null);
    try {
      const { blob, filename } = await client.attendance.exportTimesheet(month, format, lang);
      saveBlob(blob, filename);
    } catch (e) {
      setErr(t(lang, report(e)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="adm-stack">
      <div className="row toolbar">
        <DateTimePicker label={t(lang, 'attTimesheetMonth')} mode="month" lang={lang} required value={month} onChange={(e) => setMonth(e.target.value)} data-testid="att-timesheet-month" />
        <Select label={t(lang, 'attTimesheetFormat')} value={format} onChange={(e) => setFormat(e.target.value as 'csv' | 'xlsx' | 'pdf')} data-testid="att-timesheet-format">
          <option value="xlsx">Excel (.xlsx)</option>
          <option value="csv">CSV</option>
          <option value="pdf">{t(lang, 'attTimesheetPdf')}</option>
        </Select>
        <Button variant="primary" disabled={busy || !month} loading={busy} data-testid="att-timesheet-download" onClick={() => void download()}>{t(lang, 'attTimesheetDownload')}</Button>
      </div>
      <ErrorBox text={err} />
    </div>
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
    const [e, d, s, u] = await Promise.all([a.listEmployees(), client.listDepartments(), a.listSchedules(), client.listUsers({ limit: 100 })]);
    return { employees: e.items, departments: d as Department[], schedules: s.items as AttSchedule[], users: u.items as AdminUser[] };
  });
  const [notice, setNotice] = useState('');
  const [member, setMember] = useState(NONE);
  const [photosOf, setPhotosOf] = useState<AttEmployee | null>(null);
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
  const patch = (e: AttEmployee, p: Parameters<typeof a.updateEmployee>[1]) => void run(() => a.updateEmployee(e.id, p));

  return (
    <div className="adm-stack">
      <div className="row toolbar">
        <Select label={t(lang, 'attPickMember')} value={member} onChange={(e) => setMember(e.target.value)}>
          <option value={NONE}>{t(lang, 'attPickMember')}</option>
          {d?.users.filter((u) => !taken.has(u.id) && !u.disabled).map((u) => (
            <option key={u.id} value={u.id}>{u.displayName || u.email}</option>
          ))}
        </Select>
        <Button variant="primary" disabled={!member || busy} data-testid="att-add-member" onClick={() => void run(async () => { const e = await a.addMember(member); setMember(NONE); setNotice(tf(lang, 'attAdded', { name: e.displayName })); })}>{t(lang, 'attAddMember')}</Button>
      </div>
      <Status text={notice} />
      <ErrorBox text={emps.err} />
      {d === null && !emps.err && <p className="muted" role="status">{t(lang, 'admLoading')}</p>}
      {d && d.employees.length === 0 && <p className="muted">{t(lang, 'admNoItems')}</p>}
      {d && d.employees.length > 0 && (
        <TableWrap label={t(lang, 'admTableScroll')}>
          <table className="data data--cards">
            <thead>
              <tr>
                <th scope="col">{t(lang, 'attName')}</th>
                <th scope="col">{t(lang, 'attDepartment')}</th>
                <th scope="col">{t(lang, 'attSchedule')}</th>
                <th scope="col">{t(lang, 'attRemote')}</th>
                <th scope="col">{t(lang, 'attActive')}</th>
                <th scope="col">{t(lang, 'admActions')}</th>
              </tr>
            </thead>
            <tbody>
              {d.employees.map((e) => (
                <tr key={e.id} data-testid="att-employee">
                  <td data-label={t(lang, 'attName')}>{e.displayName}{e.userId ? '' : ` (${t(lang, 'attAccountless')})`}</td>
                  <td data-label={t(lang, 'attDepartment')}>
                    <Select aria-label={`${t(lang, 'attDepartment')}: ${e.displayName}`} value={e.departmentId ?? NONE} onChange={(x) => patch(e, { departmentId: x.target.value || null })}>
                      <option value={NONE}>{t(lang, 'attNone')}</option>
                      {d.departments.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </Select>
                  </td>
                  <td data-label={t(lang, 'attSchedule')}>
                    <Select aria-label={`${t(lang, 'attSchedule')}: ${e.displayName}`} value={e.scheduleId ?? NONE} onChange={(x) => patch(e, { scheduleId: x.target.value || null })}>
                      <option value={NONE}>{t(lang, 'attNone')}</option>
                      {d.schedules.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </Select>
                  </td>
                  <td data-label={t(lang, 'attRemote')}><Checkbox label={t(lang, 'attRemote')} checked={e.remoteAllowed} onChange={(x) => patch(e, { remoteAllowed: x.target.checked })} /></td>
                  <td data-label={t(lang, 'attActive')}><Checkbox label={t(lang, 'attActive')} checked={e.active} onChange={(x) => patch(e, { active: x.target.checked })} /></td>
                  <td className="actions">
                    <Button size="sm" onClick={() => setPhotosOf(e)} data-testid="att-photos-open">{t(lang, 'attPhotos')} ({e.photoCount})</Button>
                    <Button size="sm" variant="danger-ghost" aria-label={`${t(lang, 'attRemoveEmployee')}: ${e.displayName}`} onClick={() => setRemoving(e)}>{t(lang, 'attDelete')}</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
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
            <Button size="sm" variant="danger-ghost" onClick={() => void remove(p)}>{t(lang, 'attPhotoDelete')}</Button>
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
    </Modal>
  );
}

// ---- Zones -------------------------------------------------------------------------------------------------------

function ZoneDialog({ zone, onClose, onSaved }: { zone: AttZone | null; onClose: () => void; onSaved: () => void }) {
  const { client, lang, report } = useAdmin();
  const [name, setName] = useState(zone?.name ?? '');
  const [lat, setLat] = useState(zone ? String(zone.lat) : '');
  const [lng, setLng] = useState(zone ? String(zone.lng) : '');
  const [radius, setRadius] = useState(zone ? String(zone.radiusM) : '100');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const body = { name: name.trim(), lat: lat.trim() === '' ? NaN : Number(lat), lng: lng.trim() === '' ? NaN : Number(lng), radiusM: Number(radius) };
    if (!body.name || zoneInputError(body)) return setErr(t(lang, 'attZoneBad'));
    setBusy(true);
    try {
      await (zone ? client.attendance.updateZone(zone.id, body) : client.attendance.createZone(body));
      onSaved();
    } catch (x) {
      setErr(t(lang, report(x, { conflict: 'admErrConflict' })));
      setBusy(false);
    }
  };
  return (
    <Modal title={t(lang, zone ? 'attEdit' : 'attZoneAdd')} onClose={onClose} escape={!busy}>
      <form onSubmit={(e) => void submit(e)} className="form" noValidate>
        <TextField label={t(lang, 'attZoneName')} required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} data-testid="att-zone-name" />
        <TextField label={t(lang, 'attLat')} type="number" step="any" min={-90} max={90} required value={lat} onChange={(e) => setLat(e.target.value)} data-testid="att-zone-lat" />
        <TextField label={t(lang, 'attLng')} type="number" step="any" min={-180} max={180} required value={lng} onChange={(e) => setLng(e.target.value)} data-testid="att-zone-lng" />
        <TextField label={t(lang, 'attRadius')} type="number" min={20} max={5000} required value={radius} onChange={(e) => setRadius(e.target.value)} data-testid="att-zone-radius" />
        <ErrorBox text={err} />
        <div className="modal-actions">
          <Button type="button" onClick={onClose} disabled={busy}>{t(lang, 'cancel')}</Button>
          <Button type="submit" variant="primary" loading={busy} data-testid="att-zone-save">{t(lang, 'attSave')}</Button>
        </div>
      </form>
    </Modal>
  );
}

function Zones() {
  const { client, lang, report } = useAdmin();
  const zones = useLoad(async () => (await client.attendance.listZones()).items);
  const [editing, setEditing] = useState<AttZone | 'new' | null>(null);
  const del = async (z: AttZone) => {
    try {
      await client.attendance.deleteZone(z.id);
      await zones.load();
    } catch (e) {
      zones.setErr(t(lang, report(e)));
    }
  };
  return (
    <div className="adm-stack">
      <div className="row toolbar">
        <h3 className="sec-title">{t(lang, 'attZones')}</h3>
        <Button variant="primary" onClick={() => setEditing('new')} data-testid="att-zone-add">{t(lang, 'attZoneAdd')}</Button>
      </div>
      <ErrorBox text={zones.err} />
      {zones.data?.length === 0 && <p className="muted">{t(lang, 'admNoItems')}</p>}
      {zones.data && zones.data.length > 0 && (
        <TableWrap label={t(lang, 'admTableScroll')}>
          <table className="data data--cards">
            <thead>
              <tr>
                <th scope="col">{t(lang, 'attZoneName')}</th>
                <th scope="col">{t(lang, 'attLat')}</th>
                <th scope="col">{t(lang, 'attLng')}</th>
                <th scope="col">{t(lang, 'attRadius')}</th>
                <th scope="col">{t(lang, 'admActions')}</th>
              </tr>
            </thead>
            <tbody>
              {zones.data.map((z) => (
                <tr key={z.id} data-testid="att-zone">
                  <td data-label={t(lang, 'attZoneName')}>{z.name}</td>
                  <td data-label={t(lang, 'attLat')}>{z.lat}</td>
                  <td data-label={t(lang, 'attLng')}>{z.lng}</td>
                  <td data-label={t(lang, 'attRadius')}>{z.radiusM}</td>
                  <td className="actions">
                    <Button size="sm" onClick={() => setEditing(z)}>{t(lang, 'attEdit')}</Button>
                    <Button size="sm" variant="danger-ghost" onClick={() => void del(z)} aria-label={`${t(lang, 'attDelete')}: ${z.name}`}>{t(lang, 'attDelete')}</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      {editing && <ZoneDialog zone={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void zones.load(); }} />}
    </div>
  );
}

// ---- Schedules ---------------------------------------------------------------------------------------------------

const DAYS = ['1', '2', '3', '4', '5', '6', '7'] as const;

function ScheduleDialog({ schedule, onClose, onSaved }: { schedule: AttSchedule | null; onClose: () => void; onSaved: () => void }) {
  const { client, lang, report } = useAdmin();
  const [name, setName] = useState(schedule?.name ?? '');
  const [days, setDays] = useState<Record<string, { on: boolean; start: string; end: string }>>(() =>
    Object.fromEntries(DAYS.map((d) => [d, { on: Boolean(schedule?.weekly[d] ?? (!schedule && Number(d) <= 5)), start: schedule?.weekly[d]?.start ?? '09:00', end: schedule?.weekly[d]?.end ?? '18:00' }])),
  );
  const [lunchStart, setLunchStart] = useState(schedule?.lunchStart ?? '');
  const [lunchEnd, setLunchEnd] = useState(schedule?.lunchEnd ?? '');
  const [grace, setGrace] = useState(String(schedule?.graceMinutes ?? 0));
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const setDay = (d: string, p: Partial<{ on: boolean; start: string; end: string }>) => setDays((s) => ({ ...s, [d]: { ...s[d]!, ...p } }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const weekly = Object.fromEntries(DAYS.filter((d) => days[d]!.on).map((d) => [d, { start: days[d]!.start, end: days[d]!.end }]));
    const g = Number(grace);
    const lunchOk = (lunchStart === '') === (lunchEnd === '') && (lunchStart === '' || lunchStart < lunchEnd);
    if (!name.trim() || Object.keys(weekly).length === 0 || Object.values(weekly).some((w) => !w.start || !w.end || w.start >= w.end) || !lunchOk || !Number.isInteger(g) || g < 0 || g > 240) return setErr(t(lang, 'attScheduleBad'));
    setBusy(true);
    const body = { name: name.trim(), weekly, lunchStart: lunchStart || null, lunchEnd: lunchEnd || null, graceMinutes: g };
    try {
      await (schedule ? client.attendance.updateSchedule(schedule.id, body) : client.attendance.createSchedule(body));
      onSaved();
    } catch (x) {
      setErr(t(lang, report(x, { conflict: 'admErrConflict' })));
      setBusy(false);
    }
  };
  return (
    <Modal title={t(lang, schedule ? 'attEdit' : 'attScheduleAdd')} onClose={onClose} wide escape={!busy}>
      <form onSubmit={(e) => void submit(e)} className="form" noValidate>
        <TextField label={t(lang, 'attScheduleName')} required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} data-testid="att-sched-name" />
        {DAYS.map((d) => (
          <div className="row toolbar" key={d}>
            <Checkbox label={t(lang, `attDay${d}` as Key)} checked={days[d]!.on} onChange={(e) => setDay(d, { on: e.target.checked })} />
            <DateTimePicker mode="time" lang={lang} label={t(lang, 'attDayStart')} value={days[d]!.start} disabled={!days[d]!.on} onChange={(e) => setDay(d, { start: e.target.value })} />
            <DateTimePicker mode="time" lang={lang} label={t(lang, 'attDayEnd')} value={days[d]!.end} disabled={!days[d]!.on} onChange={(e) => setDay(d, { end: e.target.value })} />
          </div>
        ))}
        <div className="row toolbar">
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
      <div className="row toolbar">
        <h3 className="sec-title">{t(lang, 'attSchedules')}</h3>
        <Button variant="primary" onClick={() => setEditing('new')} data-testid="att-sched-add">{t(lang, 'attScheduleAdd')}</Button>
      </div>
      <ErrorBox text={data.err} />
      {d?.items.length === 0 && <p className="muted">{t(lang, 'admNoItems')}</p>}
      {d && d.items.length > 0 && (
        <TableWrap label={t(lang, 'admTableScroll')}>
          <table className="data data--cards">
            <thead>
              <tr>
                <th scope="col">{t(lang, 'attScheduleName')}</th>
                <th scope="col">{t(lang, 'attGrace')}</th>
                <th scope="col">{t(lang, 'admActions')}</th>
              </tr>
            </thead>
            <tbody>
              {d.items.map((s) => (
                <tr key={s.id} data-testid="att-schedule">
                  <td data-label={t(lang, 'attScheduleName')}>{s.name}</td>
                  <td data-label={t(lang, 'attGrace')}>{s.graceMinutes}</td>
                  <td className="actions">
                    <Button size="sm" onClick={() => setEditing(s)}>{t(lang, 'attEdit')}</Button>
                    <Button size="sm" variant="danger-ghost" onClick={() => void act(() => a.deleteSchedule(s.id))} aria-label={`${t(lang, 'attDelete')}: ${s.name}`}>{t(lang, 'attDelete')}</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      {d && d.allDepartments.length > 0 && d.items.length > 0 && (
        <div className="adm-stack">
          <h3 className="sec-title">{t(lang, 'attDeptSchedules')}</h3>
          <p className="muted">{t(lang, 'attDeptSchedulesHint')}</p>
          {d.allDepartments.map((p) => (
            <Select key={p.id} label={p.name} value={assigned.get(p.id) ?? NONE} onChange={(e) => void act(() => a.assignDepartment(p.id, e.target.value || null))}>
              <option value={NONE}>{t(lang, 'attNone')}</option>
              {d.items.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          ))}
        </div>
      )}
      {editing && <ScheduleDialog schedule={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void data.load(); }} />}
    </div>
  );
}

// ---- Absence types -----------------------------------------------------------------------------------------------

/** Who approves the requests of each department (the HR tab's manager role). */
function Managers() {
  const { client, lang, report } = useAdmin();
  const a = client.attendance;
  const data = useLoad(async () => {
    const [m, d, u] = await Promise.all([a.listManagers(), client.listDepartments(), client.listUsers({ limit: 100 })]);
    return { managers: m.items, departments: d as Department[], users: u.items as AdminUser[] };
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
      <p className="muted">{t(lang, 'attManagersLead')}</p>
      <ErrorBox text={data.err} />
      {d?.departments.length === 0 && <p className="muted">{t(lang, 'admNoItems')}</p>}
      {d?.departments.map((dep) => {
        const mine = d.managers.filter((m) => m.departmentId === dep.id);
        const chosen = pick[dep.id] ?? NONE;
        return (
          <section key={dep.id} aria-label={dep.name} data-testid="att-manager-dept">
            <h3>{dep.name}</h3>
            {mine.length === 0 && <p className="muted">{t(lang, 'attNoManagers')}</p>}
            <ul style={{ listStyle: 'none', padding: 0 }}>
              {mine.map((m) => (
                <li className="row toolbar" key={m.userId}>
                  <span>{m.name}</span>
                  <Button size="sm" variant="danger-ghost" onClick={() => void act(() => a.removeManager(dep.id, m.userId))} aria-label={`${t(lang, 'attDelete')}: ${m.name}`}>{t(lang, 'attDelete')}</Button>
                </li>
              ))}
            </ul>
            <div className="row toolbar">
              <Select label={t(lang, 'attPickManager')} value={chosen} onChange={(e) => setPick({ ...pick, [dep.id]: e.target.value })}>
                <option value={NONE}>{t(lang, 'attPickManager')}</option>
                {d.users.filter((u) => !u.disabled && !mine.some((m) => m.userId === u.id)).map((u) => (
                  <option key={u.id} value={u.id}>{u.displayName || u.email}</option>
                ))}
              </Select>
              <Button variant="primary" disabled={!chosen} data-testid="att-manager-add" onClick={() => void act(async () => { await a.addManager(dep.id, chosen); setPick({ ...pick, [dep.id]: NONE }); })}>{t(lang, 'attAddManager')}</Button>
            </div>
          </section>
        );
      })}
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
  const [created, setCreated] = useState<AttKioskCreated | null>(null);
  const [revoking, setRevoking] = useState<AttKiosk | null>(null);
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
      <p className="muted">{t(lang, 'attKiosksLead')}</p>
      {d && d.zones.length === 0 ? (
        <p className="muted">{t(lang, 'attKioskNeedZone')}</p>
      ) : (
        <form
          className="row toolbar"
          onSubmit={(e) => {
            e.preventDefault();
            const n = name.trim();
            if (n && zone) void act(async () => { setCreated(await a.createKiosk(n, zone)); setName(''); });
          }}
        >
          <TextField label={t(lang, 'attKioskName')} required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} data-testid="att-kiosk-name" />
          <Select label={t(lang, 'attKioskZone')} value={zone} onChange={(e) => setZone(e.target.value)} data-testid="att-kiosk-zone">
            <option value={NONE}>{t(lang, 'attKioskZone')}</option>
            {d?.zones.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
          </Select>
          <Button type="submit" variant="primary" disabled={busy || !zone} data-testid="att-kiosk-create">{t(lang, 'attKioskCreate')}</Button>
        </form>
      )}
      <ErrorBox text={list.err} />
      {d === null && !list.err && <p className="muted" role="status">{t(lang, 'admLoading')}</p>}
      {d?.kiosks.length === 0 && <p className="muted">{t(lang, 'attNoKiosks')}</p>}
      {d && d.kiosks.length > 0 && (
        <TableWrap label={t(lang, 'admTableScroll')}>
          <table className="data data--cards">
            <thead>
              <tr>
                <th scope="col">{t(lang, 'attName')}</th>
                <th scope="col">{t(lang, 'attKioskZone')}</th>
                <th scope="col">{t(lang, 'admStatus')}</th>
                <th scope="col">{t(lang, 'attKioskLastSeen')}</th>
                <th scope="col">{t(lang, 'admActions')}</th>
              </tr>
            </thead>
            <tbody>
              {d.kiosks.map((k) => (
                <tr key={k.id} data-testid="att-kiosk">
                  <td data-label={t(lang, 'attName')}>{k.name}</td>
                  <td data-label={t(lang, 'attKioskZone')}>{k.zoneName}</td>
                  <td data-label={t(lang, 'admStatus')}>{t(lang, KIOSK_STATE[k.state])}</td>
                  <td data-label={t(lang, 'attKioskLastSeen')}>{when(k.lastSeenAt)}</td>
                  <td className="actions">
                    {k.state !== 'revoked' && <Button size="sm" variant="danger-ghost" aria-label={`${t(lang, 'attKioskRevoke')}: ${k.name}`} data-testid="att-kiosk-revoke" onClick={() => setRevoking(k)}>{t(lang, 'attKioskRevoke')}</Button>}
                    <Button size="sm" variant="danger-ghost" aria-label={`${t(lang, 'attKioskDelete')}: ${k.name}`} data-testid="att-kiosk-delete" onClick={() => void act(() => a.deleteKiosk(k.id))}>{t(lang, 'attDelete')}</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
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
  const a = client.attendance;
  const types = useLoad(async () => (await a.listAbsenceTypes()).items as AttAbsenceType[]);
  const [name, setName] = useState('');
  const [paid, setPaid] = useState(true);
  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      await types.load();
    } catch (e) {
      types.setErr(t(lang, report(e, { conflict: 'admErrConflict' })));
    }
  };
  return (
    <div className="adm-stack">
      <form
        className="row toolbar"
        onSubmit={(e) => {
          e.preventDefault();
          const n = name.trim();
          if (n) void act(async () => { await a.createAbsenceType(n, paid); setName(''); });
        }}
      >
        <TextField label={t(lang, 'attAbsenceName')} required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} data-testid="att-absence-name" />
        <Checkbox label={t(lang, 'attPaid')} checked={paid} onChange={(e) => setPaid(e.target.checked)} />
        <Button type="submit" variant="primary" data-testid="att-absence-add">{t(lang, 'attAbsenceAdd')}</Button>
      </form>
      <ErrorBox text={types.err} />
      {types.data?.length === 0 && <p className="muted">{t(lang, 'admNoItems')}</p>}
      {types.data && types.data.length > 0 && (
        <ul className="adm-stack" style={{ listStyle: 'none', padding: 0 }}>
          {types.data.map((x) => (
            <li className="adm-stack" key={x.id} data-testid="att-absence">
              <div className="row toolbar">
                <span>{x.name}</span>
                <Checkbox label={t(lang, 'attPaid')} checked={x.paid} onChange={(e) => void act(() => a.updateAbsenceType(x.id, x.name, e.target.checked))} />
                <Button size="sm" variant="danger-ghost" onClick={() => void act(() => a.deleteAbsenceType(x.id))} aria-label={`${t(lang, 'attDelete')}: ${x.name}`}>{t(lang, 'attDelete')}</Button>
              </div>
              <RuleEditor type={x} save={(rule) => act(() => a.updateAbsenceType(x.id, x.name, x.paid, rule))} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Yearly quota and carry-over cap: whole days or hundredths, 0 to 366 (the server checks again). */
export function dayCountOk(v: string): boolean {
  const n = Number(v);
  return v.trim() !== '' && Number.isFinite(n) && n >= 0 && n <= 366 && Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;
}

/** The leave-balance rule of one absence type: whether it keeps a balance, the yearly quota, the unit, the accrual and the carry-over cap. */
function RuleEditor({ type, save }: { type: AttAbsenceType; save: (rule: Partial<AttAbsenceRule>) => Promise<void> }) {
  const { lang } = useAdmin();
  const [tracks, setTracks] = useState(type.tracksBalance ?? false);
  const [quota, setQuota] = useState(String(type.quotaDays ?? 21));
  const [unit, setUnit] = useState<AttAbsenceRule['unit']>(type.unit ?? 'calendar');
  const [accrual, setAccrual] = useState<AttAbsenceRule['accrual']>(type.accrual ?? 'monthly');
  const [unlimited, setUnlimited] = useState(type.carryOverCap === null);
  const [cap, setCap] = useState(String(type.carryOverCap ?? 0));
  const [bad, setBad] = useState(false);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (tracks && !(dayCountOk(quota) && (unlimited || dayCountOk(cap)))) return setBad(true);
    setBad(false);
    void save(tracks ? { tracksBalance: true, quotaDays: Number(quota), unit, accrual, carryOverCap: unlimited ? null : Number(cap) } : { tracksBalance: false });
  };
  return (
    <form className="row toolbar" onSubmit={submit} noValidate data-testid="att-rule">
      <Checkbox label={t(lang, 'balTracks')} checked={tracks} onChange={(e) => setTracks(e.target.checked)} data-testid="att-rule-tracks" />
      {tracks && (
        <>
          <TextField label={t(lang, 'balQuota')} type="number" min={0} max={366} step="0.01" value={quota} onChange={(e) => setQuota(e.target.value)} data-testid="att-rule-quota" />
          <Select label={t(lang, 'balUnit')} value={unit} onChange={(e) => setUnit(e.target.value as typeof unit)} data-testid="att-rule-unit">
            <option value="calendar">{t(lang, 'balUnitCalendar')}</option>
            <option value="working">{t(lang, 'balUnitWorking')}</option>
          </Select>
          <Select label={t(lang, 'balAccrual')} value={accrual} onChange={(e) => setAccrual(e.target.value as typeof accrual)} data-testid="att-rule-accrual">
            <option value="monthly">{t(lang, 'balAccrualMonthly')}</option>
            <option value="upfront">{t(lang, 'balAccrualUpfront')}</option>
          </Select>
          <Checkbox label={t(lang, 'balCapUnlimited')} checked={unlimited} onChange={(e) => setUnlimited(e.target.checked)} data-testid="att-rule-unlimited" />
          {!unlimited && <TextField label={t(lang, 'balCap')} type="number" min={0} max={366} step="0.01" value={cap} onChange={(e) => setCap(e.target.value)} data-testid="att-rule-cap" />}
        </>
      )}
      <Button type="submit" size="sm" variant="secondary" data-testid="att-rule-save">{t(lang, 'balRuleSave')}</Button>
      {bad && <span role="alert" className="muted">{t(lang, 'balRuleBad')}</span>}
    </form>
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
  if (!team.data) return <><ErrorBox text={team.err} /><p className="muted" role="status">{t(lang, 'admLoading')}</p></>;
  const adjust = async (ev: React.FormEvent) => {
    ev.preventDefault();
    const n = Number(adjDays);
    if (!open || !current || !adjDays.trim() || !Number.isFinite(n) || n === 0 || !adjNote.trim()) return setErr(t(lang, 'balAdjustBad'));
    try {
      await a.adjustBalance({ employeeId: open.id, absenceTypeId: current.typeId, days: n, note: adjNote.trim() });
      setErr(null);
      setNotice(t(lang, 'balAdjustSaved'));
      setAdjDays('');
      setAdjNote('');
      await team.load();
      await openLedger(open);
    } catch (x) {
      setErr(t(lang, report(x)));
    }
  };
  const saveHired = async () => {
    if (!open) return;
    try {
      await a.setHiredOn(open.id, hired || null);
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
        <p className="muted">{t(lang, 'balNone')}</p>
      ) : (
        <>
          <Select label={t(lang, 'balType')} value={current!.typeId} onChange={(e) => { setTypeId(e.target.value); setOpen(null); }} data-testid="att-bal-type">
            {types.map((x) => (
              <option key={x.typeId} value={x.typeId}>{x.name}</option>
            ))}
          </Select>
          <TableWrap label={t(lang, 'admTableScroll')}>
            <table className="adm-table">
              <thead>
                <tr><th>{t(lang, 'balEmployee')}</th><th>{t(lang, 'balAvailable')}</th><th>{t(lang, 'balUsed')}</th><th>{t(lang, 'balPending')}</th><th /></tr>
              </thead>
              <tbody>
                {team.data.items.map((e) => {
                  const l = e.balances.find((b) => b.typeId === current!.typeId);
                  return (
                    <tr key={e.employeeId} data-testid="att-bal-row">
                      <td>{e.name}</td>
                      <td>{dayText(l?.balance ?? 0, lang)}</td>
                      <td>{dayText(l?.used ?? 0, lang)}</td>
                      <td>{dayText(l?.pending ?? 0, lang)}</td>
                      <td><Button size="sm" variant="secondary" onClick={() => void openLedger({ id: e.employeeId, name: e.name, hiredOn: e.hiredOn })} data-testid="att-bal-open">{t(lang, 'balHistory')}</Button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableWrap>
        </>
      )}
      {open && current && (
        <div className="adm-stack">
          <h4>{t(lang, 'balHistoryOf').replace('{name}', open.name)}</h4>
          <Status text={notice} />
          <ErrorBox text={err} />
          <form className="row toolbar" onSubmit={(ev) => void adjust(ev)} noValidate>
            <TextField label={t(lang, 'balAdjustDays')} type="number" step="0.01" value={adjDays} onChange={(e) => setAdjDays(e.target.value)} data-testid="att-adj-days" />
            <TextField label={t(lang, 'balAdjustNote')} maxLength={500} value={adjNote} onChange={(e) => setAdjNote(e.target.value)} data-testid="att-adj-note" />
            <Button type="submit" variant="primary" data-testid="att-adj-save">{t(lang, 'balAdjustSave')}</Button>
          </form>
          <div className="row toolbar">
            <DateTimePicker label={t(lang, 'balHiredOn')} mode="date" lang={lang} value={hired} onChange={(e) => setHired(e.target.value)} data-testid="att-hired" />
            <Button variant="secondary" onClick={() => void saveHired()} data-testid="att-hired-save">{t(lang, 'balHiredOnSave')}</Button>
          </div>
          {ledger && <LedgerList items={ledger} lang={lang} />}
        </div>
      )}
    </div>
  );
}

// ---- Settings ----------------------------------------------------------------------------------------------------

function Settings() {
  const { client, lang, report } = useAdmin();
  const s = useLoad(() => client.attendance.getSettings());
  const [draft, setDraft] = useState<AttSettings | null>(null);
  const [days, setDays] = useState('');
  const [cidrs, setCidrs] = useState('');
  const [notice, setNotice] = useState('');
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (s.data) {
      setDraft(s.data);
      setDays(s.data.photoRetentionDays === null ? '' : String(s.data.photoRetentionDays));
      setCidrs(s.data.officeCidrs.join('\n'));
    }
  }, [s.data]);
  if (!draft) return <><ErrorBox text={s.err} /><p className="muted" role="status">{t(lang, 'admLoading')}</p></>;
  const keep = draft.photoRetentionDays === null;
  const cidrList = cidrs.split(/[\s,;]+/).filter(Boolean);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = Number(days);
    if (!keep && !(Number.isInteger(n) && n >= 1 && n <= 3650)) return setErr(t(lang, 'admErrBadRequest'));
    if (cidrList.some((c) => !isCidr(c))) return setErr(t(lang, 'attOfficeCidrsBad'));
    try {
      const out = await client.attendance.putSettings({ ...draft, photoRetentionDays: keep ? null : n, officeCidrs: cidrList });
      setDraft(out);
      setCidrs(out.officeCidrs.join('\n'));
      setErr(null);
      setNotice(t(lang, 'attSaved'));
    } catch (x) {
      setErr(t(lang, report(x)));
    }
  };
  return (
    <form className="form narrow" onSubmit={(e) => void save(e)} noValidate>
      <Checkbox label={t(lang, 'attFaceRequired')} checked={draft.faceRequired} onChange={(e) => setDraft({ ...draft, faceRequired: e.target.checked })} />
      <Checkbox label={t(lang, 'attComputerCheckin')} checked={draft.computerCheckin} onChange={(e) => setDraft({ ...draft, computerCheckin: e.target.checked })} />
      {draft.computerCheckin && (
        <div className="dx-field">
          <label className="dx-field__label" htmlFor="att-cidrs">{t(lang, 'attOfficeCidrs')}</label>
          <textarea id="att-cidrs" className="dx-input" rows={3} spellCheck={false} autoComplete="off" value={cidrs} onChange={(e) => setCidrs(e.target.value)} aria-describedby="att-cidrs-hint" data-testid="att-cidrs" />
          <div className="dx-field__hint" id="att-cidrs-hint">{t(lang, 'attOfficeCidrsHint')}</div>
        </div>
      )}
      <Checkbox label={t(lang, 'attKeepForever')} hint={t(lang, 'attRetentionHint')} checked={keep} onChange={(e) => setDraft({ ...draft, photoRetentionDays: e.target.checked ? null : 90 })} data-testid="att-keep" />
      {!keep && <TextField label={t(lang, 'attRetentionDays')} type="number" min={1} max={3650} value={days} onChange={(e) => setDays(e.target.value)} data-testid="att-days" />}
      <Status text={notice} />
      <ErrorBox text={err} />
      <div><Button type="submit" variant="primary" data-testid="att-settings-save">{t(lang, 'attSave')}</Button></div>
    </form>
  );
}
