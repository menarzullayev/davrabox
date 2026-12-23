import { useState } from 'react';
import { saveBlob } from '../admin/download';
import { t, type Lang } from '../i18n';
import { ActionBar, Alert, Button, DateTimePicker, EmptyState, IconDownload, Select } from '../ui';
import type { HrClient, TimesheetFile, TimesheetRow } from './hrApi';
import { fill, Loading, thisMonth, useLoad } from './HrViews';
import './attendance.css';

const CODE_CLASS: Record<string, string> = { '': '', P: 'ts-P', L: 'ts-L', A: 'ts-A', '-': 'ts-off' };
const codeClass = (c: string) => CODE_CLASS[c] ?? 'ts-leave';
/** What the letters mean, in the colours of the grid, above it. 'ABC' stands for the three-letter code of an absence type. */
const LEGEND = [['P', 'tsCodeP'], ['L', 'tsCodeL'], ['A', 'tsCodeA'], ['ABC', 'tsCodeLeave'], ['-', 'tsCodeOff']] as const;
/** Saturday or Sunday of day `d` of `month` ("2026-12"): the grid shades those columns so the weeks read at a glance. */
export function isWeekend(month: string, d: number): boolean {
  const [y, m] = month.split('-').map(Number);
  if (!y || !m) return false;
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return wd === 0 || wd === 6;
}

/** The month's timesheet on screen for org admins: employees by days with the status codes and the totals, the department filter
 * and the same files as before (Excel, CSV, PDF), with headers in the admin's language. */
export function TimesheetView({ client, lang }: { client: HrClient; lang: Lang }) {
  const [month, setMonth] = useState(thisMonth());
  const [dept, setDept] = useState('');
  const [format, setFormat] = useState<TimesheetFile>('xlsx');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(false);
  const g = useLoad(() => client.timesheet(month, dept || undefined), [client, month, dept]);
  const sheet = g.data;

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
          <option value="csv">CSV</option>
          <option value="pdf">PDF</option>
        </Select>
        <Button variant="secondary" icon={<IconDownload size={18} />} loading={busy} disabled={busy} data-testid="ts-download" onClick={() => void download()}>
          {t(lang, 'tsDownload')}
        </Button>
      </ActionBar>
      {err && <Alert tone="danger">{t(lang, 'hrError')}</Alert>}
      <Loading lang={lang} failed={g.failed} ready={sheet !== null} />
      {sheet && sheet.rows.length === 0 && <div className="board"><EmptyState compact title={t(lang, 'tsEmpty')} /></div>}
      {sheet && sheet.rows.length > 0 && (
        <>
          <ul className="ts-legend" aria-label={t(lang, 'tsLegendTitle')}>
            {LEGEND.map(([code, k]) => (
              <li key={k}>
                <b className={codeClass(code)}>{code}</b> {t(lang, k)}
              </li>
            ))}
          </ul>
          <div className="hr-scroll ts-scroll" role="region" aria-label={fill(t(lang, 'tsCaption'), { month: sheet.month })} tabIndex={0}>
            <table className="ts-grid" data-testid="ts-grid">
              <caption className="dx-sr-only">{fill(t(lang, 'tsCaption'), { month: sheet.month })}</caption>
              <thead>
                <tr>
                  <th scope="col">{t(lang, 'tsEmployee')}</th>
                  {sheet.days.map((d) => (
                    <th key={d} scope="col" className={isWeekend(sheet.month, d) ? 'ts-day ts-we' : 'ts-day'}>{d}</th>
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
                  <GridRow key={`${r.employee}-${i}`} r={r} />
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

function GridRow({ r }: { r: TimesheetRow }) {
  return (
    <tr data-testid="ts-row">
      <th scope="row">
        <span className="ts-name">{r.employee}</span>
        {r.department ? <span className="ts-dept"><span className="dx-sr-only">, </span>{r.department}</span> : null}
      </th>
      {r.cells.map((c, i) => (
        <td key={i} className={`ts-day ${codeClass(c) ?? ''}`}>{c}</td>
      ))}
      <td>{r.workedDays}</td>
      <td>{r.lateMinutes}</td>
      <td>{r.absentDays}</td>
      <td>{r.leaveDays}</td>
      <td>{r.workedHours}</td>
    </tr>
  );
}
