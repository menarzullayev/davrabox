import { useEffect, useState } from 'react';
import { saveBlob } from '../admin/download';
import { t, type Key, type Lang } from '../i18n';
import { ActionBar, Alert, Button, ConfirmDialog, DateTimePicker, EmptyState, IconCheck, IconDownload, IconX, Select } from '../ui';
import { dateText } from '../ui/dates';
import { num } from './BalancesViews';
import type { HrClient, TimesheetFile, TimesheetRow } from './hrApi';
import { fill, Loading, thisMonth, useLoad } from './HrViews';
import { useShowToday, zoneToday } from './useShowToday';
import './attendance.css';
import './timesheet.css';

const CODE_CLASS: Record<string, string> = { '': '', P: 'ts-P', L: 'ts-L', A: 'ts-A', '-': 'ts-off' };
const codeClass = (c: string) => CODE_CLASS[c] ?? 'ts-leave';
/** The signs of the grid, the same as in the files (owner's choice from mockups, 2026-12-24): the API's codes stay as they are. */
const SIGN: Record<Lang, { late: string; leave: string }> = { uz: { late: 'K', leave: 'T' }, en: { late: 'L', leave: 'E' }, ru: { late: 'О', leave: 'У' } };
/** A tick and a cross are drawn (their meaning is read out), the other signs are letters. */
function Sign({ c, lang, bare }: { c: string; lang: Lang; /** The meaning stands beside it already. */ bare?: boolean }) {
  if (c === '' || c === '-') return null;
  if (c !== 'P' && c !== 'A') return <>{SIGN[lang][c === 'L' ? 'late' : 'leave']}</>;
  const Icon = c === 'P' ? IconCheck : IconX;
  return (
    <>
      <Icon size={14} />
      {bare ? null : <span className="dx-sr-only">{t(lang, MEANING[c]!)}</span>}
    </>
  );
}
const MEANING: Record<string, Key> = { P: 'tsCodeP', L: 'tsCodeL', A: 'tsCodeA', '-': 'tsCodeOff' };
/** What the signs mean, in the colours of the grid, above it. 'ABC' stands for the code of any absence type. */
const LEGEND = ['P', 'L', 'A', 'ABC', '-'] as const;
/** Saturday or Sunday of day `d` of `month` ("2026-12"): the grid shades those columns so the weeks read at a glance. */
export function isWeekend(month: string, d: number): boolean {
  const [y, m] = month.split('-').map(Number);
  if (!y || !m) return false;
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return wd === 0 || wd === 6;
}

/** The month's timesheet on screen for org admins: employees by days with the status codes and the totals, the department filter
 * and the same files as before (Excel, PDF), with headers in the admin's language. */
export function TimesheetView({ client, lang }: { client: HrClient; lang: Lang }) {
  const [month, setMonth] = useState(thisMonth());
  const [dept, setDept] = useState('');
  const [format, setFormat] = useState<TimesheetFile>('xlsx');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(false);
  const [version, setVersion] = useState(0);
  const [ask, setAsk] = useState(false);
  const [saving, setSaving] = useState(false);
  const g = useLoad(() => client.timesheet(month, dept || undefined), [client, month, dept, version]);
  const sheet = g.data;
  /** The absence the admin asked about: whose, which day, what kind. */
  const [note, setNote] = useState('');
  useEffect(() => setNote(''), [month, dept]);

  const download = async () => {
    setBusy(true);
    setErr(false);
    try {
      const f = await client.exportTimesheet(month, format, lang, dept || undefined);
      saveBlob(f.blob, f.filename);
    } catch {
      setErr(true);
    } finally {
      setBusy(false);
    }
  };

  const closed = Boolean(sheet?.closedAt);
  const toggleClosed = async () => {
    setAsk(false);
    setSaving(true);
    setErr(false);
    try {
      await (closed ? client.reopenMonth(month) : client.closeMonth(month));
      setVersion((v) => v + 1);
    } catch {
      setErr(true);
    } finally {
      setSaving(false);
    }
  };

  const box = useShowToday<HTMLDivElement>(sheet && sheet.rows.length > 0 ? sheet.month : '');
  const today = zoneToday();
  return (
    <section aria-labelledby="ts-h" className="adm-stack hr-view" data-testid="hr-timesheet">
      <h3 id="ts-h" className="dx-sr-only">{t(lang, 'hrTabTimesheet')}</h3>
      <ActionBar align="start" context="form">
        <DateTimePicker label={t(lang, 'hrMonth')} mode="month" lang={lang} value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} data-testid="ts-month" />
        <Select label={t(lang, 'tsDepartment')} value={dept} onChange={(e) => setDept(e.target.value)} data-testid="ts-dept">
          <option value="">{t(lang, 'tsAllDepartments')}</option>
          {(sheet?.departments ?? []).map((d) => (
            <option key={d.id} value={d.id}>{d.name}</option>
          ))}
        </Select>
        <Select label={t(lang, 'tsFormat')} value={format} onChange={(e) => setFormat(e.target.value as TimesheetFile)} data-testid="ts-format">
          <option value="xlsx">Excel (.xlsx)</option>
          <option value="pdf">PDF</option>
        </Select>
        <Button variant="secondary" icon={<IconDownload size={18} />} loading={busy} disabled={busy} data-testid="ts-download" onClick={() => void download()}>
          {t(lang, 'tsDownload')}
        </Button>
        {sheet && sheet.month === month && (closed || month < thisMonth()) ? (
          <Button variant="secondary" loading={saving} disabled={saving} data-testid="ts-close" onClick={() => setAsk(true)}>
            {t(lang, closed ? 'tsReopen' : 'tsClose')}
          </Button>
        ) : null}
      </ActionBar>
      <ConfirmDialog
        open={ask}
        onCancel={() => setAsk(false)}
        onConfirm={() => void toggleClosed()}
        title={t(lang, closed ? 'tsReopenTitle' : 'tsCloseTitle')}
        message={t(lang, closed ? 'tsReopenAsk' : 'tsCloseAsk')}
        confirmLabel={t(lang, closed ? 'tsReopen' : 'tsClose')}
        cancelLabel={t(lang, 'roCancel')}
        closeLabel={t(lang, 'roClose')}
        confirmTestId="ts-close-yes"
      />
      {sheet?.closedAt ? <Alert tone="info"><span data-testid="ts-closed">{fill(t(lang, 'tsClosedNote'), { date: dateText(lang, new Date(sheet.closedAt)) })}</span></Alert> : null}
      {err && <Alert tone="danger">{t(lang, 'hrError')}</Alert>}
      <Loading lang={lang} failed={g.failed} ready={sheet !== null} retry={g.load} />
      {sheet && sheet.rows.length === 0 && <div className="board"><EmptyState compact title={t(lang, 'tsEmpty')} /></div>}
      {sheet && sheet.rows.length > 0 && (
        <>
          <ul className="ts-legend" aria-label={t(lang, 'tsLegendTitle')}>
            {LEGEND.map((code) => (
              <li key={code}>
                <b className={codeClass(code)}>{code === '-' ? '\u00a0' : <Sign c={code} lang={lang} bare />}</b> {t(lang, MEANING[code] ?? 'tsCodeLeave')}
              </li>
            ))}
          </ul>
          <p className="ts-note" role="status" data-testid="ts-note">{note}</p>
          <div ref={box} className="hr-scroll ts-scroll" role="region" aria-label={fill(t(lang, 'tsCaption'), { month: sheet.month })} tabIndex={0}>
            <table className="ts-grid" data-testid="ts-grid">
              <caption className="dx-sr-only">{fill(t(lang, 'tsCaption'), { month: sheet.month })}</caption>
              <thead>
                <tr>
                  <th scope="col">{t(lang, 'tsEmployee')}</th>
                  {sheet.days.map((d) => (
                    <th key={d} scope="col" className={isWeekend(sheet.month, d) ? 'ts-day ts-we' : 'ts-day'} data-today={`${sheet.month}-${String(d).padStart(2, '0')}` === today ? '' : undefined}>{d}</th>
                  ))}
                  <th scope="col">{t(lang, 'tsColDays')}</th>
                  <th scope="col">{t(lang, 'tsColLate')}</th>
                  <th scope="col">{t(lang, 'tsColAbsent')}</th>
                  <th scope="col">{t(lang, 'tsColLeave')}</th>
                  <th scope="col">{t(lang, 'tsColWorked')}</th>
                </tr>
              </thead>
              <tbody>
                {sheet.rows.map((r, i) => (
                  <GridRow key={`${r.employee}-${i}`} r={r} month={sheet.month} lang={lang} onNote={setNote} />
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

function GridRow({ r, month, lang, onNote }: { r: TimesheetRow; month: string; lang: Lang; onNote: (s: string) => void }) {
  return (
    <tr data-testid="ts-row">
      <th scope="row">
        <span className="ts-name">{r.employee}</span>
        {r.department ? <span className="ts-dept"><span className="dx-sr-only">, </span>{r.department}</span> : null}
      </th>
      {r.cells.map((c, i) => {
        const leave = codeClass(c) === 'ts-leave';
        const kind = leave ? (r.leaves?.[i + 1] ?? t(lang, 'tsCodeLeave')) : MEANING[c] ? t(lang, MEANING[c]) : undefined;
        const [y, m] = month.split('-').map(Number);
        return (
          <td key={i} className={`ts-day ${codeClass(c)}`} title={kind}>
            {leave ? (
              <Button variant="ghost" aria-label={`${SIGN[lang].leave}: ${kind}`} onClick={() => onNote(`${r.employee}, ${dateText(lang, new Date(y!, m! - 1, i + 1))}: ${kind}`)}><Sign c={c} lang={lang} /></Button>
            ) : (
              <Sign c={c} lang={lang} />
            )}
          </td>
        );
      })}
      <td>{r.workedDays}</td>
      <td>{r.lateMinutes}</td>
      <td>{r.absentDays}</td>
      <td>{r.leaveDays}</td>
      <td>{num(r.workedHours, lang)}</td>
    </tr>
  );
}
