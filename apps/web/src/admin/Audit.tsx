import { EmptyState, LoadingState, Alert, Button, Combobox, DateTimePicker, Select, TextField } from '../ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import type { AuditEntry, AuditFilters, ExportFormat } from './client';
import { AUDIT_PRESETS, EMPTY_AUDIT_FORM, formatTimestamp, mergePage, presetRange, toAuditFilters, type AuditForm, type PagedState } from './helpers';
import { auditActionLabel, auditIsProblem } from './audit-labels';
import { saveBlob } from './download';
import { ErrorBox, TableWrap, tf, useAdmin } from './ui';

const PAGE = 50;
const ACTION_HINTS = ['auth.', 'user.', 'department.', 'policy.', 'meeting.', 'audit.'];
const FORMATS: Array<{ id: ExportFormat; label: string }> = [
  { id: 'csv', label: 'CSV' },
  { id: 'json', label: 'JSON Lines' },
  { id: 'cef', label: 'CEF' },
];

export function Audit() {
  const { client, lang, report } = useAdmin();
  const [form, setForm] = useState<AuditForm>(EMPTY_AUDIT_FORM);
  const [applied, setApplied] = useState<AuditFilters>({});
  const [state, setState] = useState<PagedState<AuditEntry>>({ items: [], next: null });
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyMsg, setVerifyMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [exporting, setExporting] = useState(false);
  const [format, setFormat] = useState<ExportFormat>('csv');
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

  const apply = (e: React.FormEvent) => {
    e.preventDefault();
    const { filters, error } = toAuditFilters(form);
    if (error) {
      setFormErr(t(lang, error));
      return;
    }
    setFormErr(null);
    setVerifyMsg(null);
    setApplied(filters);
  };

  const reset = () => {
    setForm(EMPTY_AUDIT_FORM);
    setFormErr(null);
    setApplied({});
  };

  // A quick range fills the form and applies at once (the other filters stay as typed).
  const preset = (hours: number) => {
    const next = { ...form, ...presetRange(hours) };
    setForm(next);
    const { filters } = toAuditFilters(next);
    setFormErr(null);
    setVerifyMsg(null);
    setApplied(filters);
  };

  const doExport = async () => {
    setExporting(true);
    setErr(null);
    setNotice('');
    try {
      const { blob, filename } = await client.exportAudit(format, applied);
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

  const set = (k: keyof AuditForm) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  return (
    <section aria-labelledby="sec-audit">
      {/* Export and the integrity check sit beside the heading: they act on the whole log, not on the filters. */}
      <div className="sec-head">
        <h2 id="sec-audit" className="sec-title">{t(lang, 'admAudit')}</h2>
        <div className="toolbar">
          <div className="row export-row">
            <Select aria-label={t(lang, 'admExportFormat')} value={format} onChange={(e) => setFormat(e.target.value as ExportFormat)} data-testid="audit-export-format">
              {FORMATS.map((f) => (
                <option key={f.id} value={f.id}>{f.label}</option>
              ))}
            </Select>
            <Button type="button" onClick={() => void doExport()} loading={exporting} data-testid="audit-export">{t(lang, 'admExport')}</Button>
          </div>
          <Button type="button" onClick={() => void verify()} loading={verifyBusy}>{t(lang, 'admVerify')}</Button>
        </div>
      </div>
      {/* The common questions first (a period, a person); the exact dates, action and object wait under "More filters". */}
      <form onSubmit={apply} className="filters audit-filters" role="search">
        <div className="row audit-presets" role="group" aria-label={t(lang, 'admPresetsLabel')}>
          {AUDIT_PRESETS.map((p) => (
            <Button key={p.id} type="button" size="sm" variant="secondary" onClick={() => preset(p.hours)} data-testid={`audit-${p.id}`}>{t(lang, p.id)}</Button>
          ))}
        </div>
        <TextField label={t(lang, 'admActor')} maxLength={254} value={form.actor} onChange={set('actor')} autoComplete="off" />
        <div className="row filter-actions">
          <Button type="submit" variant="primary">{t(lang, 'admApply')}</Button>
          <Button type="button" onClick={reset}>{t(lang, 'admReset')}</Button>
        </div>
        <details className="adm-more audit-more" open={Boolean(form.from || form.to || form.action || form.target) || undefined}>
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
                <td data-label={t(lang, 'admActor')}>{(r.actorEmail === 'platform administrator' ? t(lang, 'admActorPlatform') : r.actorEmail) ?? (r.actorId ? <span className="code">{r.actorId}</span> : <span className="muted">{t(lang, 'admSystem')}</span>)}</td>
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
