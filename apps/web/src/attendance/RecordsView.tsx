import { useCallback, useEffect, useRef, useState } from 'react';
import { t, type Lang } from '../i18n';
import { ActionBar, Alert, Badge, Button, DateTimePicker, Dialog, EmptyState, IconImage, LoadingState, Select } from '../ui';
import { STATUS } from './CheckInPanel';
import type { CheckinRecord, HrClient, RecordsPage } from './hrApi';
import { day, fill, Loading, thisMonth, time } from './HrViews';
import { share, StatCards } from './Board';
import './attendance.css';

/** The check-in log: every arrival of the people this person looks after, with the photo taken at that moment. */
export function RecordsView({ client, lang }: { client: HrClient; lang: Lang }) {
  const [month, setMonth] = useState(thisMonth());
  const [employeeId, setEmployeeId] = useState('');
  const [page, setPage] = useState<RecordsPage | null>(null);
  const [people, setPeople] = useState<RecordsPage['employees']>([]);
  const [summary, setSummary] = useState<RecordsPage['summary']>(null);
  const part = (n: number) => fill(t(lang, 'hrPartOfAll'), { p: share(n, summary?.total ?? 0) });
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<CheckinRecord | null>(null);
  const seq = useRef(0); // an answer to an older month or person is dropped

  const load = useCallback(
    async (before?: string) => {
      const n = ++seq.current;
      setFailed(false);
      setBusy(true);
      try {
        const r = await client.records({ month, employeeId: employeeId || undefined, before });
        if (n !== seq.current) return;
        if (!before) {
          setPeople(r.employees);
          setSummary(r.summary);
        }
        setPage((p) => (before && p ? { ...r, items: [...p.items, ...r.items] } : r));
      } catch {
        if (n === seq.current) setFailed(true);
      } finally {
        if (n === seq.current) setBusy(false);
      }
    },
    [client, month, employeeId],
  );
  useEffect(() => {
    setPage(null);
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  return (
    <section aria-label={t(lang, 'hrTabRecords')} className="adm-stack hr-view">
      <div className="hr-filters">
        <DateTimePicker label={t(lang, 'hrMonth')} mode="month" lang={lang} value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} data-testid="hr-rec-month" />
        <Select label={t(lang, 'hrRecEmployee')} value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} data-testid="hr-rec-employee">
          <option value="">{t(lang, 'hrRecAll')}</option>
          {people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
      </div>
      {summary && summary.total > 0 && (
        <StatCards
          testId="hr-rec-summary"
          items={[
            { label: t(lang, 'hrRecTotal'), value: summary.total, sub: t(lang, 'hrRecTotalSub'), tone: 'accent' },
            { label: t(lang, 'hrRecOnTime'), value: summary.onTime, sub: part(summary.onTime), tone: 'success' },
            { label: t(lang, 'hrLate'), value: summary.late, sub: part(summary.late), tone: 'warning' },
            { label: t(lang, 'hrRemote'), value: summary.outside, sub: part(summary.outside), tone: 'neutral' },
          ]}
        />
      )}
      <Loading lang={lang} failed={failed} ready={page !== null} retry={() => load(page?.items[page.items.length - 1]?.id)} />
      {page && page.items.length === 0 && (
        <div className="board">
          <EmptyState compact title={t(lang, 'hrRecEmpty')} description={t(lang, 'hrRecEmptyHint')} />
        </div>
      )}
      {page && page.items.length > 0 && (
        <div className="hr-scroll">
          <table className="data hr-recs">
            <thead>
              <tr>
                {(['hrColDate', 'hrRecTime', 'hrRecEmployee', 'hrColStatus', 'hrRecPlace', 'hrRecPhoto'] as const).map((k) => (
                  <th key={k} scope="col">{t(lang, k)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {page.items.map((r) => (
                <tr key={r.id} data-testid="hr-rec">
                  <td className="hr-recs__date">{day(r.at, lang)}</td>
                  <td className="hr-recs__time">{time(r.at, lang)}</td>
                  <th scope="row">{r.name}</th>
                  <td className="hr-recs__kind">
                    {r.scheduleStatus && STATUS[r.scheduleStatus] && <Badge tone={r.scheduleStatus === 'on_time' ? 'success' : r.scheduleStatus === 'late' ? 'warning' : 'neutral'}>{t(lang, STATUS[r.scheduleStatus]!)}</Badge>}
                  </td>
                  <td className="hr-recs__place">{placeText(r, lang)}</td>
                  <td className="hr-recs__photo">
                    {r.hasPhoto ? (
                      <Button variant="secondary" size="sm" icon={<IconImage size={16} />} aria-label={`${t(lang, 'hrRecView')}: ${r.name}, ${day(r.at, lang)} ${time(r.at, lang)}`} onClick={() => setOpen(r)} data-testid="hr-rec-photo">
                        {t(lang, 'hrRecPhoto')}
                      </Button>
                    ) : (
                      <span className="muted">–</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {page?.more && (
        <ActionBar align="start">
          <Button variant="secondary" loading={busy} disabled={busy} onClick={() => void load(page.items[page.items.length - 1]!.id)} data-testid="hr-rec-more">
            {t(lang, 'hrRecMore')}
          </Button>
        </ActionBar>
      )}
      <Dialog open={open !== null} onClose={() => setOpen(null)} title={t(lang, 'hrRecPhotoTitle')} closeLabel={t(lang, 'uiClose')}>
        {open && <RecordPhoto key={open.id} r={open} client={client} lang={lang} />}
      </Dialog>
    </section>
  );
}

function placeText(r: CheckinRecord, lang: Lang): string {
  const place = r.outsideZone ? t(lang, 'chkRemoteTag') : (r.zone ?? '–');
  const text = r.kiosk ? `${place}, ${t(lang, 'hrRecKiosk')}` : place;
  return text.charAt(0).toLocaleUpperCase() + text.slice(1);
}

/** Fetched only when opened (each view of a face is written to the audit log), with the Authorization header an <img> cannot send. */
function RecordPhoto({ r, client, lang }: { r: CheckinRecord; client: HrClient; lang: Lang }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let url: string | null = null;
    let live = true;
    client.recordPhoto(r.id).then(
      (b) => {
        if (!live) return;
        url = URL.createObjectURL(b);
        setSrc(url);
      },
      () => live && setFailed(true),
    );
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [client, r.id]);
  return (
    <figure className="hr-photo">
      {failed ? <Alert tone="danger">{t(lang, 'hrRecNoPhoto')}</Alert> : src ? <img src={src} alt={`${t(lang, 'hrRecPhotoTitle')}: ${r.name}`} data-testid="hr-photo-img" /> : <LoadingState label={t(lang, 'hrLoading')} />}
      <figcaption>
        <strong>{r.name}</strong>
        <span>
          {t(lang, 'chkKindIn')}: {day(r.at, lang)}, {time(r.at, lang)}
        </span>
        <span className="muted">{placeText(r, lang)}</span>
      </figcaption>
    </figure>
  );
}
