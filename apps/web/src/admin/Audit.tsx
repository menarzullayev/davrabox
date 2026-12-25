import { PageHead } from '../pages/PageHead';
import { settingsBack } from './settings-back';
import { EmptyState, IconX, LoadingState, Alert, Button, Combobox, DateTimePicker, Select, TextField } from '../ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { t, type Lang } from '../i18n';
import type { AuditEntry, AuditFilters, ExportFormat } from './client';
import { AUDIT_PRESETS, EMPTY_AUDIT_FORM, formatTimestamp, mergePage, presetRange, toAuditFilters, type AuditForm, type PagedState } from './helpers';
import { auditActionLabel, auditIsProblem } from './audit-labels';
import { saveBlob } from './download';
import { ErrorBox, TableWrap, tf, useAdmin } from './ui';

const PAGE = 50;
const ACTION_HINTS = ['auth.', 'user.', 'department.', 'policy.', 'meeting.', 'audit.'];
/** Excel is made here from the JSON export, so it has the plain-language action names; the other two are for log systems. */
const FORMATS: Array<{ id: 'xlsx' | ExportFormat; label: string }> = [
  { id: 'xlsx', label: 'Excel (.xlsx)' },
  { id: 'json', label: 'JSON Lines' },
  { id: 'cef', label: 'CEF' },
];

/** More rows than this would make a very heavy file in the browser: the period has to be narrowed. */
const EXCEL_ROWS = 100_000;

const actorText = (r: AuditEntry, lang: Lang) => (r.actorEmail === 'platform administrator' ? t(lang, 'admActorPlatform') : (r.actorEmail ?? r.actorId ?? t(lang, 'admSystem')));

export function Audit() {
  const { client, lang, report } = useAdmin();
  const [form, setForm] = useState<AuditForm>(EMPTY_AUDIT_FORM);
  const [range, setRange] = useState<string | null>(null); // the quick range in use
  const [applied, setApplied] = useState<AuditFilters>({});
  const [state, setState] = useState<PagedState<AuditEntry>>({ items: [], next: null });
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyMsg, setVerifyMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [exporting, setExporting] = useState(false);
  const [format, setFormat] = useState<'xlsx' | ExportFormat>('xlsx');
  const reqId = useRef(0);

  const load = useCallback(
    async (filters: AuditFilters, cursor: string | null) => {
      const id = ++reqId.current;
      setLoading(true);
      setErr(null);
      try {
        const page = await client.listAudit({ ...filters, limit: PAGE, cursor });
        if (id !== reqId.current) return;
        setState((prev) => mergePage(prev, page, cursor !== null));
      } catch (e) {
        if (id === reqId.current) setErr(t(lang, report(e)));
      } finally {
        if (id === reqId.current) setLoading(false);
      }
    },
    [client, lang, report],
  );

  useEffect(() => {
    void load(applied, null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applied, client]);

  // The table follows the filters by itself: a short pause after typing applies them, a quick range at once.
  const apply = (next: AuditForm) => {
    const { filters, error } = toAuditFilters(next);
    setFormErr(error ? t(lang, error) : null);
    if (error || JSON.stringify(filters) === JSON.stringify(applied)) return;
    setVerifyMsg(null);
    setApplied(filters);
  };
  useEffect(() => {
    const id = setTimeout(() => apply(form), 300);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form]);

  const update = (next: AuditForm, preset: string | null) => {
    setForm(next);
    setRange(preset);
  };
  const reset = () => {
    update(EMPTY_AUDIT_FORM, null);
    apply(EMPTY_AUDIT_FORM);
  };
  /** A quick range; pressing the chosen one again takes it off. The other filters stay as typed. */
  const preset = (id: string, hours: number) => {
    const off = range === id;
    const next = { ...form, ...(off ? { from: '', to: '' } : presetRange(hours)) };
    update(next, off ? null : id);
    apply(next);
  };

  const doExport = async () => {
    setExporting(true);
    setErr(null);
    setNotice('');
    try {
      const file = await client.exportAudit(format === 'xlsx' ? 'json' : format, applied);
      let { blob, filename } = file;
      if (format === 'xlsx') {
        const rows = (await blob.text()).split('\n').filter(Boolean).map((l) => JSON.parse(l) as AuditEntry);
        if (rows.length > EXCEL_ROWS) return setErr(tf(lang, 'admExcelTooMany', { n: EXCEL_ROWS }));
        const { xlsxFile } = await import('../xlsx');
        blob = xlsxFile(t(lang, 'admAudit'), [t(lang, 'admTime'), t(lang, 'admActor'), t(lang, 'admAction'), t(lang, 'admTarget')], rows.map((r) => [new Date(r.at), actorText(r, lang), auditActionLabel(r.action, lang), r.target]));
        filename = filename.replace(/\.[^.]*$/, '') + '.xlsx';
      }
      saveBlob(blob, filename);
      setNotice(tf(lang, 'admExported', { name: filename }));
    } catch (e) {
      setErr(t(lang, report(e)));
    } finally {
      setExporting(false);
    }
  };

  const verify = async () => {
    setVerifyBusy(true);
    setVerifyMsg(null);
    setErr(null);
    try {
      const r = await client.verifyAudit();
      setVerifyMsg(
        r.ok
          ? { ok: true, text: tf(lang, 'admVerifyOk', { n: r.checked }) }
          : { ok: false, text: tf(lang, 'admVerifyBroken', { id: r.firstBrokenId ?? '?', n: r.checked }) },
      );
    } catch (e) {
      setErr(t(lang, report(e)));
    } finally {
      setVerifyBusy(false);
    }
  };

  const set = (k: keyof AuditForm) => (e: { target: { value: string } }) => update({ ...form, [k]: e.target.value }, k === 'from' || k === 'to' ? null : range);

  return (
    <section aria-labelledby="sec-audit">
      {/* Export and the integrity check sit beside the heading: they act on the whole log, not on the filters. */}
      <PageHead title={t(lang, 'admAudit')} titleId="sec-audit" back={settingsBack(lang)} actions={
        <div className="toolbar">
          <div className="row export-row">
            <Select aria-label={t(lang, 'admExportFormat')} value={format} onChange={(e) => setFormat(e.target.value as typeof format)} data-testid="audit-export-format">
              {FORMATS.map((f) => (
                <option key={f.id} value={f.id}>{f.label}</option>
              ))}
            </Select>
            <Button type="button" onClick={() => void doExport()} loading={exporting} data-testid="audit-export">{t(lang, 'admExport')}</Button>
          </div>
          <Button type="button" onClick={() => void verify()} loading={verifyBusy}>{t(lang, 'admVerify')}</Button>
        </div>
      } />
      {/* The common questions first (a period, a person); the exact dates, action and object wait under "More filters". */}
      <form onSubmit={(e) => { e.preventDefault(); apply(form); }} className="filters audit-filters" role="search">
        <TextField label={t(lang, 'admActor')} maxLength={254} value={form.actor} onChange={set('actor')} autoComplete="off" />
        <div className="row audit-presets" role="group" aria-label={t(lang, 'admPresetsLabel')}>
          {AUDIT_PRESETS.map((p) => (
            <Button key={p.id} type="button" variant="secondary" aria-pressed={range === p.id} onClick={() => preset(p.id, p.hours)} data-testid={`audit-${p.id}`}>{t(lang, p.id)}</Button>
          ))}
          {Object.values(form).some(Boolean) && <Button type="button" variant="ghost" icon={<IconX size={16} />} onClick={reset} data-testid="audit-reset">{t(lang, 'admReset')}</Button>}
        </div>
        <details className="adm-more audit-more" open={Boolean((!range && (form.from || form.to)) || form.action || form.target) || undefined}>
          <summary>{t(lang, 'admMoreFilters')}</summary>
          <div className="audit-more__grid">
            <DateTimePicker label={t(lang, 'admFrom')} lang={lang} value={form.from} onChange={set('from')} />
            <DateTimePicker label={t(lang, 'admTo')} lang={lang} value={form.to} onChange={set('to')} />
            <Combobox label={t(lang, 'admAction')} hint={t(lang, 'admActionHint')} maxLength={100} value={form.action} onChange={set('action')} options={ACTION_HINTS} />
            <TextField label={t(lang, 'admTarget')} maxLength={200} value={form.target} onChange={set('target')} autoComplete="off" />
          </div>
        </details>
      </form>
      {formErr && <Alert tone="danger">{formErr}</Alert>}

      <div className="status-row" role="status" aria-live="polite">
        {verifyMsg && <span className={verifyMsg.ok ? 'ok' : 'bad'}>{verifyMsg.text}</span>}
        {notice && <span>{notice}</span>}
      </div>
      <ErrorBox text={err} />

      <TableWrap label={t(lang, 'admTableScroll')}>
        <table className="data data--cards">
          <thead>
            <tr>
              <th scope="col">{t(lang, 'admTime')}</th>
              <th scope="col">{t(lang, 'admActor')}</th>
              <th scope="col">{t(lang, 'admAction')}</th>
              <th scope="col">{t(lang, 'admTarget')}</th>
            </tr>
          </thead>
          <tbody>
            {state.items.map((r) => (
              <tr key={r.id}>
                <td data-label={t(lang, 'admTime')}><time dateTime={r.at}>{formatTimestamp(r.at, lang)}</time></td>
                <td data-label={t(lang, 'admActor')}>{r.actorEmail ? actorText(r, lang) : <span className={r.actorId ? 'code' : 'muted'}>{actorText(r, lang)}</span>}</td>
                <td data-label={t(lang, 'admAction')}>
                  {/* The plain-language name; the technical code stays in the tooltip and the export. */}
                  <span className={auditIsProblem(r.action) ? 'bad' : undefined} title={r.action}>{auditActionLabel(r.action, lang)}</span>
                </td>
                <td className="code" data-label={t(lang, 'admTarget')} title={r.target ?? undefined}>{r.target ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
      {loading && <LoadingState label={t(lang, 'admLoading')} />}
      {!loading && !err && state.items.length === 0 && <EmptyState compact title={t(lang, Object.keys(applied).length > 0 ? 'admNoMatches' : 'admNoItems')} />}
      {state.next && !loading && <Button onClick={() => void load(applied, state.next)}>{t(lang, 'admLoadMore')}</Button>}
    </section>
  );
}
