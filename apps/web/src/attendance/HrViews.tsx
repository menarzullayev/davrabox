import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../http';
import { t, type Key, type Lang } from '../i18n';
import { LoadingState, Alert, Badge, Button, ConfirmDialog, DateTimePicker, EmptyState, IconCheckCircle, IconLayoutRing, IconPlus, IconRefresh, IconSend, Select, Tabs, TextField, type Tone } from '../ui';
import { dateText, timeText } from '../ui/dates';
import { PageHead } from '../pages/PageHead';
import { useRefreshOnReturn } from '../ui/useRefreshOnReturn';
import { MyBalancesPanel, RequestBalanceHint, RequestBalanceNote } from './BalancesViews';
import type { DayState, HistoryDay, HrClient, HrRequest, RequestState } from './hrApi';
import { DepartmentTable, Panel, StatCards } from './Board';
import { refusedText, rt } from './i18n-requests';
import { LoadError } from './LoadError';
import { RowMenu } from './RowMenu';
import { NumberTiles, rowsOf, ShareLine, TodayPeople, type Filter } from './TodayPeople';
import './attendance.css';

// The attendance time zone of the server (one place there too: schedule.ts); days are grouped by it.
const TZ = 'Asia/Tashkent';
export const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ''));
export const time = (iso: string | null, lang: Lang) => (iso ? timeText(lang, new Date(iso), { timeZone: TZ }) : '–');
const dateTime = (iso: string, lang: Lang) => dateText(lang, new Date(iso), { time: true, timeZone: TZ });
export const day = (iso: string, lang: Lang) => dateText(lang, new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso), { timeZone: iso.length === 10 ? 'UTC' : TZ });
const minutes = (n: number, lang: Lang) => (n >= 60 ? fill(t(lang, 'hrHM'), { h: Math.floor(n / 60), m: n % 60 }) : fill(t(lang, 'hrMin'), { n }));
export const thisMonth = (now = new Date()) => now.toLocaleDateString('en-CA', { timeZone: TZ }).slice(0, 7);

const STATE: Record<DayState, { key: Key; tone: Tone }> = {
  present: { key: 'hrStPresent', tone: 'success' },
  late: { key: 'hrStLate', tone: 'warning' },
  waiting: { key: 'hrWaiting', tone: 'neutral' },
  absent: { key: 'hrStAbsent', tone: 'danger' },
  day_off: { key: 'hrStDayOff', tone: 'neutral' },
  unscheduled: { key: 'hrStUnscheduled', tone: 'neutral' },
};
const REQ: Record<Exclude<RequestState, 'withdrawn'>, { key: Key; tone: Tone }> = { pending: { key: 'hrReqPending', tone: 'warning' }, approved: { key: 'hrReqApproved', tone: 'success' }, rejected: { key: 'hrReqRejected', tone: 'danger' } };
const reqState = (s: RequestState, lang: Lang): { text: string; tone: Tone } => (s === 'withdrawn' ? { text: rt(lang, 'withdrawn'), tone: 'neutral' } : { text: t(lang, REQ[s].key), tone: REQ[s].tone });

/**
 * Loads once, again when `deps` change, and on demand; the error is shown as text, never as an empty result. Only the latest
 * request may set the result: an older answer arriving late (a quick month switch) is dropped, and a change of `deps` clears what
 * was shown so last month's rows never appear under this month's heading.
 */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const [loadedAt, setLoadedAt] = useState<number | null>(null);
  const seq = useRef(0);
  const load = useCallback(async () => {
    const n = ++seq.current;
    try {
      const d = await fn();
      if (n !== seq.current) return;
      setData(d);
      setLoadedAt(Date.now());
      setFailed(false);
    } catch {
      if (n === seq.current) setFailed(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    setData(null);
    setLoadedAt(null);
    setFailed(false);
    void load();
    return () => {
      seq.current++; // answers to requests of the previous deps (or after unmount) are ignored
    };
  }, [load]);
  return { data, failed, load, loadedAt };
}

export function Loading({ lang, failed, ready, retry }: { lang: Lang; failed: boolean; ready: boolean; retry: () => Promise<unknown> | void }) {
  if (failed) return <LoadError lang={lang} text={t(lang, 'hrError')} retry={retry} />;
  return ready ? null : <LoadingState label={t(lang, 'hrLoading')} />;
}

export function HistoryView({ client, lang }: { client: HrClient; lang: Lang }) {
  const [month, setMonth] = useState(thisMonth());
  const h = useLoad(() => client.history(month), [client, month]);
  const days = h.data?.days.slice().reverse() ?? [];
  return (
    <section aria-labelledby="hr-hist" className="adm-stack hr-view">
      <h3 id="hr-hist" className="dx-sr-only">{t(lang, 'hrTabHistory')}</h3>
      <div className="hr-filters">
        <DateTimePicker label={t(lang, 'hrMonth')} mode="month" lang={lang} value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} data-testid="hr-month" />
      </div>
      <Loading lang={lang} failed={h.failed} ready={h.data !== null} retry={h.load} />
      {days.length > 0 && <MonthSummary days={days} lang={lang} />}
      {h.data && days.length === 0 && <div className="board"><EmptyState compact title={t(lang, 'hrNoDays')} /></div>}
      {days.length > 0 && (
        <div className="hr-scroll" role="region" aria-label={t(lang, 'hrTabHistory')} tabIndex={0}>
          <table className="data hr-days">
            <thead>
              <tr>
                {(['hrColDate', 'hrColStatus', 'hrColIn', 'hrColLate'] as const).map((k) => (
                  <th key={k} scope="col">{t(lang, k)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {days.map((d) => (
                <DayRow key={d.date} d={d} lang={lang} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** The month in four numbers: days at work, days late, days absent, total lateness in minutes. */
export function monthTotals(days: HistoryDay[]) {
  return {
    present: days.filter((d) => d.state === 'present' || d.state === 'late').length,
    late: days.filter((d) => d.lateMinutes > 0).length,
    absent: days.filter((d) => d.state === 'absent' && !d.absence).length,
    lateMinutes: days.reduce((n, d) => n + d.lateMinutes, 0),
  };
}

function MonthSummary({ days, lang }: { days: HistoryDay[]; lang: Lang }) {
  const s = monthTotals(days);
  return (
    <section aria-labelledby="hr-sum" data-testid="hr-month-summary">
      <h4 id="hr-sum" className="dx-sr-only">{t(lang, 'hrSumTitle')}</h4>
      <StatCards
        items={[
          { label: t(lang, 'hrSumPresent'), value: s.present, tone: 'success' },
          { label: t(lang, 'hrSumLate'), value: s.late, tone: 'warning' },
          { label: t(lang, 'hrSumAbsent'), value: s.absent, tone: 'danger' },
          { label: t(lang, 'hrSumLateTime'), value: s.lateMinutes ? minutes(s.lateMinutes, lang) : 0, tone: 'neutral' },
        ]}
      />
    </section>
  );
}

function DayRow({ d, lang }: { d: HistoryDay; lang: Lang }) {
  const s = STATE[d.state];
  // A day of approved leave is not a day missed: the leave is its status.
  const onLeave = d.absence !== null && (d.state === 'absent' || d.state === 'waiting');
  return (
    <tr data-testid="hr-day">
      <th scope="row">{day(d.date, lang)}</th>
      <td>
        {!onLeave && <Badge tone={s.tone}>{t(lang, s.key)}</Badge>}
        {d.corrected && <Badge>{t(lang, 'hrBadgeCorrected')}</Badge>}
        {d.absence && <Badge tone="accent">{fill(t(lang, 'hrBadgeAbsence'), { name: d.absence.typeName ?? '' })}</Badge>}
        {d.requests.map((r) => (
          <Badge key={r.id} tone={reqState(r.state, lang).tone}>
            {t(lang, r.type === 'correction' ? 'hrBadgeCorrection' : 'hrBadgeAbsenceReq')}: {reqState(r.state, lang).text}
          </Badge>
        ))}
      </td>
      <td data-label={t(lang, 'hrColIn')}>{time(d.firstIn, lang)}</td>
      <td data-label={t(lang, 'hrColLate')}>{d.lateMinutes ? minutes(d.lateMinutes, lang) : '–'}</td>
    </tr>
  );
}

/** What is asked for: the corrected time, or the kind of leave and its days. */
const requestText = (r: HrRequest, lang: Lang) => (r.type === 'correction' ? fill(t(lang, 'hrCorrectionOf'), { at: dateTime(r.from, lang) }) : `${r.absenceName ?? ''}, ${day(r.from, lang)} – ${day(r.to, lang)}`);

export function RequestsView({ client, lang }: { client: HrClient; lang: Lang }) {
  const list = useLoad(() => client.requests(), [client]);
  const types = useLoad(() => client.absenceTypes(), [client]);
  const [type, setType] = useState<'correction' | 'absence'>('correction');
  const [at, setAt] = useState('');
  const [absenceType, setAbsenceType] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [sentCount, setSentCount] = useState(0); // refreshes the balances after a request is sent or withdrawn
  const [doomed, setDoomed] = useState<HrRequest | null>(null);
  const back = useWithdraw(client, lang);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setResult(null);
    try {
      // The wall-clock time the person picks is the attendance zone's (UTC+5, no daylight saving): the API takes an instant with an offset.
      await client.createRequest(type === 'correction' ? { type, at: `${at}:00+05:00`, reason: reason.trim() } : { type, absenceTypeId: absenceType, from, to, reason: reason.trim() });
      setResult({ ok: true, text: t(lang, 'hrReqSent') });
      setSentCount((n) => n + 1);
      // The days are cleared too: with them kept, a second press sent the same request again.
      setReason('');
      setAt('');
      setFrom('');
      setTo('');
      await list.load();
    } catch (x) {
      setResult({ ok: false, text: overlaps(x) ? t(lang, 'hrReqOverlap') : (refusedText(x, lang) ?? t(lang, 'hrReqFailed')) });
    } finally {
      setBusy(false);
    }
  }
  const endFirst = Boolean(from && to && to < from);
  const ready = type === 'correction' ? Boolean(at) : Boolean(absenceType && from && to && to >= from);
  const mine = list.data?.items.filter((r) => r.mine) ?? [];
  const picked = types.data?.items.find((x) => x.id === absenceType);
  return (
    <section aria-labelledby="hr-req" className="adm-stack hr-view">
      <MyBalancesPanel client={client} lang={lang} version={sentCount} />
      <h3 id="hr-req" className="dx-sr-only">{t(lang, 'hrTabRequests')}</h3>
      <Panel title={t(lang, 'hrNewRequest')} icon={<IconPlus size={20} />}>
      <div className="board__body">
      <form onSubmit={(e) => void submit(e)} className="board-form" data-testid="hr-request-form">
        <Select label={t(lang, 'hrReqType')} value={type} onChange={(e) => setType(e.target.value as typeof type)} data-testid="hr-req-type">
          <option value="correction">{t(lang, 'hrTypeCorrection')}</option>
          <option value="absence">{t(lang, 'hrTypeAbsence')}</option>
        </Select>
        {type === 'correction' ? (
          <DateTimePicker label={t(lang, 'hrReqAt')} required lang={lang} value={at} onChange={(e) => setAt(e.target.value)} data-testid="hr-at" />
        ) : (
          <>
            <Select label={t(lang, 'hrReqAbsenceType')} required value={absenceType} onChange={(e) => setAbsenceType(e.target.value)} data-testid="hr-absence-type">
              <option value="">{t(lang, 'hrReqAbsenceType')}</option>
              {types.data?.items.map((x) => (
                <option key={x.id} value={x.id}>{x.name}</option>
              ))}
            </Select>
            <DateTimePicker label={t(lang, 'hrReqFrom')} mode="date" lang={lang} required value={from} onChange={(e) => setFrom(e.target.value)} data-testid="hr-from" />
            <DateTimePicker label={t(lang, 'hrReqTo')} mode="date" lang={lang} required error={endFirst ? rt(lang, 'endFirst') : undefined} value={to} onChange={(e) => setTo(e.target.value)} data-testid="hr-to" />
          </>
        )}
        <TextField label={t(lang, 'hrReqReason')} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="hr-reason" />
        <Button type="submit" variant="primary" loading={busy} disabled={busy || !ready} data-testid="hr-send">{t(lang, 'hrReqSend')}</Button>
      </form>
      {type === 'absence' && types.data?.items.length === 0 && <p className="muted">{t(lang, 'hrNoAbsenceTypes')}</p>}
      {type === 'absence' && picked?.tracksBalance && from && to && to >= from && <RequestBalanceHint client={client} lang={lang} absenceTypeId={picked.id} from={from} to={to} version={sentCount} />}
      <div role="status">
        {result && <Alert tone={result.ok ? 'success' : 'danger'}>{result.text}</Alert>}
      </div>
      </div>
      </Panel>
      <Panel title={t(lang, 'hrMyRequests')} icon={<IconSend size={20} />} count={mine.length}>
        {(list.data === null || list.failed) && <div className="board__body board__wait"><Loading lang={lang} failed={list.failed} ready={list.data !== null} retry={list.load} /></div>}
        <div role="status" className={back.done ? 'board__body' : undefined}>{back.done && <Alert tone="success">{rt(lang, 'done')}</Alert>}</div>
        {list.data && mine.length === 0 && <EmptyState compact as="h3" title={t(lang, 'hrNoRequests')} />}
        {mine.length > 0 && (
          <div className="hr-scroll">
            <table className="data board-table">
              <thead>
                <tr>
                  <th scope="col">{t(lang, 'hrColRequest')}</th>
                  <th scope="col">{t(lang, 'hrColStatus')}</th>
                  <th scope="col">{t(lang, 'roSwapReason')}</th>
                  <th scope="col">{t(lang, 'hrNoteGiven')}</th>
                  {mine.some((r) => r.canWithdraw) && <th scope="col" className="board-acts">{t(lang, 'admActions')}</th>}
                </tr>
              </thead>
              <tbody>
                {mine.map((r) => (
                  <tr key={r.id} data-testid="hr-request">
                    <th scope="row">{requestText(r, lang)}</th>
                    <td data-label={t(lang, 'hrColStatus')}><Badge tone={reqState(r.state, lang).tone}>{reqState(r.state, lang).text}</Badge></td>
                    <td data-label={r.reason ? t(lang, 'roSwapReason') : undefined}>{r.reason}</td>
                    <td data-label={r.note ? t(lang, 'hrNoteGiven') : undefined}>{r.note}</td>
                    {mine.some((x) => x.canWithdraw) && (
                      <td className="board-acts">
                        {r.canWithdraw && <Button size="sm" variant="secondary" onClick={() => { back.reset(); setDoomed(r); }} data-testid="hr-withdraw">{rt(lang, 'withdraw')}</Button>}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <ConfirmDialog
        open={doomed !== null}
        title={rt(lang, 'mineTitle')}
        message={doomed ? rt(lang, 'mineAsk', { what: requestText(doomed, lang) }) : ''}
        confirmLabel={rt(lang, 'withdraw')}
        cancelLabel={rt(lang, 'keep')}
        closeLabel={t(lang, 'uiClose')}
        danger
        busy={back.busy}
        error={back.error}
        onCancel={() => setDoomed(null)}
        onConfirm={async () => {
          if (!doomed || !(await back.run(doomed.id))) return;
          setDoomed(null);
          setSentCount((n) => n + 1);
          await list.load();
        }}
        confirmTestId="hr-withdraw-yes"
      />
    </section>
  );
}

/** Takes one request back; run() says whether it worked, and `error` why not. */
function useWithdraw(client: HrClient, lang: Lang) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const run = async (id: string): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await client.withdrawRequest(id);
      setDone(true);
      return true;
    } catch (e) {
      setError(refusedText(e, lang) ?? rt(lang, 'failed'));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, done, run, reset: () => { setError(null); setDone(false); } };
}

/**
 * Administrators: approved absences that can still be taken back (the leave was moved or called off). Only recent ones, as with
 * requests; one written by an order is cancelled in the register, and the server does not offer it here.
 */
export function ApprovedAbsences({ client, lang, version = 0, onDone }: { client: HrClient; lang: Lang; version?: number; onDone: () => void }) {
  const list = useLoad(() => client.requests('approved'), [client, version]);
  const [doomed, setDoomed] = useState<HrRequest | null>(null);
  const back = useWithdraw(client, lang);
  const oldest = Date.now() - 45 * 86_400_000;
  const items = list.data?.items.filter((r) => r.type === 'absence' && r.canWithdraw && Date.parse(r.to) >= oldest) ?? [];
  return (
    <Panel title={rt(lang, 'approved')} icon={<IconCheckCircle size={20} />} count={items.length} testId="hr-approved">
      {(list.data === null || list.failed) && <div className="board__body board__wait"><Loading lang={lang} failed={list.failed} ready={list.data !== null} retry={list.load} /></div>}
      <div role="status" className={back.done ? 'board__body' : undefined}>{back.done && <Alert tone="success">{rt(lang, 'done')}</Alert>}</div>
      {list.data && items.length === 0 && <EmptyState compact as="h3" title={rt(lang, 'noApproved')} />}
      {items.length > 0 && (
        <div className="hr-scroll">
          <table className="data board-table">
            <thead>
              <tr>
                <th scope="col">{t(lang, 'hrRecEmployee')}</th>
                <th scope="col">{t(lang, 'hrColRequest')}</th>
                <th scope="col">{t(lang, 'roSwapReason')}</th>
                <th scope="col" className="board-acts">{t(lang, 'admActions')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((r) => (
                <tr key={r.id} data-testid="hr-approved-row">
                  <th scope="row">{r.employee.name}</th>
                  <td className="board-wide">{requestText(r, lang)}</td>
                  <td data-label={r.reason ? t(lang, 'roSwapReason') : undefined}>{r.reason}</td>
                  <td className="board-acts board-acts--row">
                    <RowMenu lang={lang} name={r.employee.name} items={[{ id: 'withdraw', label: rt(lang, 'withdraw'), tone: 'danger', testId: 'hr-back', onSelect: () => { back.reset(); setDoomed(r); } }]} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ConfirmDialog
        open={doomed !== null}
        title={rt(lang, 'backTitle')}
        message={doomed ? rt(lang, 'backAsk', { name: doomed.employee.name, what: requestText(doomed, lang) }) : ''}
        confirmLabel={rt(lang, 'withdraw')}
        cancelLabel={rt(lang, 'keep')}
        closeLabel={t(lang, 'uiClose')}
        danger
        busy={back.busy}
        error={back.error}
        onCancel={() => setDoomed(null)}
        onConfirm={async () => {
          if (!doomed || !(await back.run(doomed.id))) return;
          setDoomed(null);
          onDone();
        }}
        confirmTestId="hr-back-yes"
      />
    </Panel>
  );
}

/** The days are already covered by another absence of the same person. */
const overlaps = (e: unknown) => e instanceof ApiError && e.code === 'absence_overlap';

/** Pending requests the person may decide, with an optional note. `onDecided`: the leave balances on the same page changed. */
export function ApprovalsView({ client, lang, onDecided }: { client: HrClient; lang: Lang; onDecided?: () => void }) {
  const list = useLoad(() => client.requests('pending'), [client]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const inFlight = useRef(false); // a double click lands before the re-render that disables the buttons
  const decide = async (r: HrRequest, decision: 'approve' | 'reject') => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusyId(r.id);
    try {
      await client.decide(r.id, decision, (notes[r.id] ?? '').trim());
      setMsg({ ok: true, text: t(lang, 'hrDecided') });
      onDecided?.();
    } catch (e) {
      // Already decided (another approver, or a retry of our own request that did arrive): the request is done, not failed.
      const already = e instanceof ApiError && e.status === 409 && e.code === 'already_decided';
      setMsg({ ok: already, text: already ? t(lang, 'hrDecided') : overlaps(e) ? t(lang, 'hrDecideOverlap') : (refusedText(e, lang) ?? t(lang, 'hrDecideFailed')) });
    }
    try {
      await list.load();
    } finally {
      inFlight.current = false;
      setBusyId(null);
    }
  };
  const items = list.data?.items.filter((r) => r.canDecide) ?? [];
  return (
    <Panel title={t(lang, 'hrApprovals')} icon={<IconCheckCircle size={20} />} count={items.length}>
      {(list.data === null || list.failed) && <div className="board__body board__wait"><Loading lang={lang} failed={list.failed} ready={list.data !== null} retry={list.load} /></div>}
      <div role="status" className={msg ? 'board__body' : undefined}>
        {msg && <Alert tone={msg.ok ? 'success' : 'danger'}>{msg.text}</Alert>}
      </div>
      {list.data && items.length === 0 && <EmptyState compact as="h3" title={t(lang, 'hrNoApprovals')} />}
      {items.length > 0 && (
        <div className="hr-scroll">
          <table className="data board-table">
            <thead>
              <tr>
                <th scope="col">{t(lang, 'hrRecEmployee')}</th>
                <th scope="col">{t(lang, 'hrColRequest')}</th>
                <th scope="col">{t(lang, 'roSwapReason')}</th>
                <th scope="col">{t(lang, 'hrNote')}</th>
                <th scope="col" className="board-acts">{t(lang, 'admActions')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((r) => (
                <tr key={r.id} data-testid="hr-request">
                  <th scope="row">{r.employee.name}</th>
                  <td className="board-wide"><span>{requestText(r, lang)}</span>{r.type === 'absence' && <RequestBalanceNote r={r} lang={lang} />}</td>
                  <td data-label={r.reason ? t(lang, 'roSwapReason') : undefined}>{r.reason}</td>
                  <td className="board-note"><TextField label={t(lang, 'hrNote')} placeholder={t(lang, 'hrNote')} maxLength={500} value={notes[r.id] ?? ''} onChange={(e) => setNotes({ ...notes, [r.id]: e.target.value })} /></td>
                  <td className="board-acts">
                    <Button size="sm" variant="danger-ghost" disabled={busyId !== null} loading={busyId === r.id} onClick={() => void decide(r, 'reject')} data-testid="hr-reject">{t(lang, 'hrReject')}</Button>
                    <Button size="sm" variant="primary" disabled={busyId !== null} loading={busyId === r.id} onClick={() => void decide(r, 'approve')} data-testid="hr-approve">{t(lang, 'hrApprove')}</Button>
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

/** Today: the share, the numbers (each filters the table) and the people, of one department or of all the person may see. The second tab compares the departments. */
export function TodayOverview({ client, lang, onAddPeople }: { client: HrClient; lang: Lang; onAddPeople?: () => void }) {
  const today = useLoad(() => client.today(), [client]);
  useRefreshOnReturn(today.load, today.loadedAt); // left open overnight it showed yesterday
  const [dep, setDep] = useState(''); // '' = every department, 'none' = people without one
  const [filter, setFilter] = useState<Filter>('all');
  const [tab, setTab] = useState<'people' | 'departments'>('people');
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    setRefreshing(true);
    await today.load();
    setRefreshing(false);
  };
  const v = today.data;
  const picked = v?.departments.find((d) => (d.departmentId ?? 'none') === dep);
  const rows = useMemo(() => (v ? rowsOf(v.lists).filter((r) => !dep || (r.departmentId ?? 'none') === dep) : []), [v, dep]);
  const openPeople = (f: Filter, department: string) => {
    setFilter(f);
    setDep(department);
    setTab('people');
  };
  const people = v ? (
    <TodayPeople
      rows={rows}
      lang={lang}
      filter={filter}
      tools={
        v.departments.length > 1 ? (
          <Select label={t(lang, 'hrDepartment')} value={dep} onChange={(e) => setDep(e.target.value)} data-testid="hr-today-dep">
            <option value="">{t(lang, 'tsAllDepartments')}</option>
            {v.departments.map((d) => (
              <option key={d.departmentId ?? 'none'} value={d.departmentId ?? 'none'}>{d.name ?? t(lang, 'hrNoDepartment')}</option>
            ))}
          </Select>
        ) : undefined
      }
    />
  ) : null;
  // Nobody to expect or count: say what to do instead of a page of zeros.
  const nobody = v !== null && v.departments.length === 0;
  return (
    <section aria-labelledby="hr-today" className="adm-stack hr-view">
      <PageHead
        title={t(lang, 'hrTabDashboard')}
        titleId="hr-today"
        lead={v && today.loadedAt ? `${day(v.date, lang)}. ${rt(lang, 'updated', { time: time(new Date(today.loadedAt).toISOString(), lang) })}` : '\u00a0'}
        actions={<Button variant="secondary" icon={<IconRefresh size={18} />} loading={refreshing} onClick={() => void refresh()}>{t(lang, 'hrRefresh')}</Button>}
      />
      <Loading lang={lang} failed={today.failed} ready={v !== null} retry={today.load} />
      {nobody && (
        <div className="board">
          <EmptyState compact title={t(lang, 'hrNoPeople')} description={onAddPeople ? t(lang, 'hrNoPeopleHint') : undefined} action={onAddPeople ? <Button variant="primary" onClick={onAddPeople}>{t(lang, 'hrAddPeople')}</Button> : undefined} />
        </div>
      )}
      {v && !nobody && (
        <>
          <ShareLine c={(tab === 'people' && picked) || v.totals} lang={lang} />
          <NumberTiles rows={tab === 'people' ? rows : rowsOf(v.lists)} lang={lang} value={tab === 'people' ? filter : null} onChange={(f) => openPeople(f, tab === 'people' ? dep : '')} testId="hr-totals" />
          {v.departments.length > 1 ? (
            <Tabs
              label={t(lang, 'hrTabDashboard')}
              value={tab}
              onChange={(id) => setTab(id as typeof tab)}
              tabs={[
                { id: 'people', label: t(lang, 'hrPeople'), panel: tab === 'people' ? people : null },
                { id: 'departments', label: t(lang, 'admDepartments'), panel: tab !== 'departments' ? null : (
                  <Panel title={t(lang, 'admDepartments')} icon={<IconLayoutRing size={20} />} count={v.departments.length}>
                    <DepartmentTable rows={v.departments} totals={v.totals} lang={lang} onPick={(id) => openPeople('all', id ?? 'none')} />
                  </Panel>
                ) },
              ]}
            />
          ) : people}
        </>
      )}
    </section>
  );
}
