import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../http';
import { t, type Key, type Lang } from '../i18n';
import { LoadingState, Alert, Badge, Button, DateTimePicker, EmptyState, IconCheckCircle, IconLayoutGrid, IconPlus, IconRefresh, IconSend, Select, TextField, type Tone } from '../ui';
import { dateText, timeText } from '../ui/dates';
import { MyBalancesPanel, RequestBalanceHint, RequestBalanceNote } from './BalancesViews';
import type { Counts, DayState, HistoryDay, HrClient, HrRequest, RequestState } from './hrApi';
import { DepartmentTable, Panel, share, StatCards, todayStats } from './Board';
import { rowsOf, TodayPeople } from './TodayPeople';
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
  absent: { key: 'hrStAbsent', tone: 'danger' },
  day_off: { key: 'hrStDayOff', tone: 'neutral' },
  unscheduled: { key: 'hrStUnscheduled', tone: 'neutral' },
};
const REQ: Record<RequestState, { key: Key; tone: Tone }> = { pending: { key: 'hrReqPending', tone: 'warning' }, approved: { key: 'hrReqApproved', tone: 'success' }, rejected: { key: 'hrReqRejected', tone: 'danger' } };

/**
 * Loads once, again when `deps` change, and on demand; the error is shown as text, never as an empty result. Only the latest
 * request may set the result: an older answer arriving late (a quick month switch) is dropped, and a change of `deps` clears what
 * was shown so last month's rows never appear under this month's heading.
 */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const seq = useRef(0);
  const load = useCallback(async () => {
    const n = ++seq.current;
    try {
      const d = await fn();
      if (n !== seq.current) return;
      setData(d);
      setFailed(false);
    } catch {
      if (n === seq.current) setFailed(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    setData(null);
    setFailed(false);
    void load();
    return () => {
      seq.current++; // answers to requests of the previous deps (or after unmount) are ignored
    };
  }, [load]);
  return { data, failed, load };
}

export function Loading({ lang, failed, ready }: { lang: Lang; failed: boolean; ready: boolean }) {
  if (failed) return <Alert tone="danger">{t(lang, 'hrError')}</Alert>;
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
      <Loading lang={lang} failed={h.failed} ready={h.data !== null} />
      {days.length > 0 && <MonthSummary days={days} lang={lang} />}
      {h.data && days.length === 0 && <div className="board"><EmptyState compact title={t(lang, 'hrNoDays')} /></div>}
      {days.length > 0 && (
        <div className="hr-scroll">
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
  return (
    <tr data-testid="hr-day">
      <th scope="row">{day(d.date, lang)}</th>
      <td>
        <Badge tone={s.tone}>{t(lang, s.key)}</Badge>
        {d.corrected && <Badge>{t(lang, 'hrBadgeCorrected')}</Badge>}
        {d.absence && <Badge tone="accent">{fill(t(lang, 'hrBadgeAbsence'), { name: d.absence.typeName ?? '' })}</Badge>}
        {d.requests.map((r) => (
          <Badge key={r.id} tone={REQ[r.state].tone}>
            {t(lang, r.type === 'correction' ? 'hrBadgeCorrection' : 'hrBadgeAbsenceReq')}: {t(lang, REQ[r.state].key)}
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
  const [result, setResult] = useState<'sent' | 'failed' | null>(null);
  const [sentCount, setSentCount] = useState(0); // refreshes the balances after a request is sent

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setResult(null);
    try {
      // The wall-clock time the person picks is the attendance zone's (UTC+5, no daylight saving): the API takes an instant with an offset.
      await client.createRequest(type === 'correction' ? { type, at: `${at}:00+05:00`, reason: reason.trim() } : { type, absenceTypeId: absenceType, from, to, reason: reason.trim() });
      setResult('sent');
      setSentCount((n) => n + 1);
      setReason('');
      await list.load();
    } catch {
      setResult('failed');
    } finally {
      setBusy(false);
    }
  }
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
            <DateTimePicker label={t(lang, 'hrReqTo')} mode="date" lang={lang} required value={to} onChange={(e) => setTo(e.target.value)} data-testid="hr-to" />
          </>
        )}
        <TextField label={t(lang, 'hrReqReason')} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="hr-reason" />
        <Button type="submit" variant="primary" loading={busy} disabled={busy || !ready} data-testid="hr-send">{t(lang, 'hrReqSend')}</Button>
      </form>
      {type === 'absence' && types.data?.items.length === 0 && <p className="muted">{t(lang, 'hrNoAbsenceTypes')}</p>}
      {type === 'absence' && picked?.tracksBalance && from && to && to >= from && <RequestBalanceHint client={client} lang={lang} absenceTypeId={picked.id} from={from} to={to} version={sentCount} />}
      <div role="status">
        {result === 'sent' && <Alert tone="success">{t(lang, 'hrReqSent')}</Alert>}
        {result === 'failed' && <Alert tone="danger">{t(lang, 'hrReqFailed')}</Alert>}
      </div>
      </div>
      </Panel>
      <Panel title={t(lang, 'hrMyRequests')} icon={<IconSend size={20} />} count={mine.length}>
        {(list.data === null || list.failed) && <div className="board__body"><Loading lang={lang} failed={list.failed} ready={list.data !== null} /></div>}
        {list.data && mine.length === 0 && <EmptyState compact as="h3" title={t(lang, 'hrNoRequests')} />}
        {mine.length > 0 && (
          <div className="hr-scroll">
            <table className="data board-table">
              <thead>
                <tr>
                  <th scope="col">{t(lang, 'hrColRequest')}</th>
                  <th scope="col">{t(lang, 'hrColStatus')}</th>
                  <th scope="col">{t(lang, 'roSwapReason')}</th>
                  <th scope="col">{t(lang, 'hrNote')}</th>
                </tr>
              </thead>
              <tbody>
                {mine.map((r) => (
                  <tr key={r.id} data-testid="hr-request">
                    <th scope="row">{requestText(r, lang)}</th>
                    <td data-label={t(lang, 'hrColStatus')}><Badge tone={REQ[r.state].tone}>{t(lang, REQ[r.state].key)}</Badge></td>
                    <td data-label={r.reason ? t(lang, 'roSwapReason') : undefined}>{r.reason}</td>
                    <td data-label={r.note ? t(lang, 'hrNote') : undefined}>{r.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </section>
  );
}

/** Pending requests the person may decide, with an optional note. */
export function ApprovalsView({ client, lang }: { client: HrClient; lang: Lang }) {
  const list = useLoad(() => client.requests('pending'), [client]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<'ok' | 'failed' | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const inFlight = useRef(false); // a double click lands before the re-render that disables the buttons
  const decide = async (r: HrRequest, decision: 'approve' | 'reject') => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusyId(r.id);
    try {
      await client.decide(r.id, decision, (notes[r.id] ?? '').trim());
      setMsg('ok');
    } catch (e) {
      // Already decided (another approver, or a retry of our own request that did arrive): the request is done, not failed.
      setMsg(e instanceof ApiError && e.status === 409 && e.code === 'already_decided' ? 'ok' : 'failed');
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
      {(list.data === null || list.failed) && <div className="board__body"><Loading lang={lang} failed={list.failed} ready={list.data !== null} /></div>}
      <div role="status" className={msg ? 'board__body' : undefined}>
        {msg === 'ok' && <Alert tone="success">{t(lang, 'hrDecided')}</Alert>}
        {msg === 'failed' && <Alert tone="danger">{t(lang, 'hrDecideFailed')}</Alert>}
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
                  <td className="board-note"><TextField label={t(lang, 'hrNote')} maxLength={500} value={notes[r.id] ?? ''} onChange={(e) => setNotes({ ...notes, [r.id]: e.target.value })} /></td>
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

/** Today's arrivals as a ring: on time, late, and missing; the share and the numbers as text. */
function ArrivedRing({ c, lang }: { c: Counts; lang: Lang }) {
  // People without a schedule may check in too, so the parts are of whichever is larger.
  const whole = Math.max(c.expected, c.present + c.absent, 1);
  // Neither in nor missing: their working day has not begun yet.
  const waiting = c.expected - c.present - c.absent;
  let at = 0;
  const parts = ([['success', c.present - c.late], ['warning', c.late], ['danger', c.absent]] as const).map(([tone, n]) => {
    const p = { tone, start: at, len: (n / whole) * 100 };
    at += p.len;
    return p;
  });
  return (
    <div className="hr-ring" data-testid="hr-ring">
      <svg viewBox="0 0 120 120" aria-hidden="true">
        <circle className="hr-ring__track" cx="60" cy="60" r="50" />
        {parts.map((p) => (p.len > 0 ? <circle key={p.tone} className="hr-ring__value" data-tone={p.tone} cx="60" cy="60" r="50" pathLength="100" strokeDasharray={`${p.len} 100`} strokeDashoffset={-p.start} transform="rotate(-90 60 60)" /> : null))}
      </svg>
      <p className="hr-ring__text">
        <strong>{share(c.present, c.expected)}%</strong>
        <span>{t(lang, 'hrArrived')}</span>
        <span className="muted">{fill(t(lang, 'hrArrivedOf'), { n: c.present, m: c.expected })}</span>
        {waiting > 0 ? <span className="muted">{fill(t(lang, 'hrStillExpected'), { n: waiting })}</span> : null}
      </p>
    </div>
  );
}

/** The ring and the number cards of a day. */
export function TodayNumbers({ c, lang, testId }: { c: Counts; lang: Lang; testId?: string }) {
  return (
    <div className="hr-today">
      <ArrivedRing c={c} lang={lang} />
      <StatCards items={todayStats(c, lang)} testId={testId} />
    </div>
  );
}

/** Today's counts, the departments and the people, for what the person may see. */
export function TodayOverview({ client, lang, onAddPeople }: { client: HrClient; lang: Lang; onAddPeople?: () => void }) {
  const today = useLoad(() => client.today(), [client]);
  const [dep, setDep] = useState<{ id: string | null; name: string } | null>(null);
  const people = useRef<HTMLDivElement>(null);
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    setRefreshing(true);
    await today.load();
    setRefreshing(false);
  };
  const v = today.data;
  const rows = useMemo(() => (v ? rowsOf(v.lists) : []), [v]);
  // Nobody to expect or count: say what to do instead of a page of zeros.
  const nobody = v !== null && v.departments.length === 0;
  const pick = (id: string | null) => {
    setDep({ id, name: v?.departments.find((d) => d.departmentId === id)?.name ?? t(lang, 'hrNoDepartment') });
    people.current?.scrollIntoView?.({ block: 'start' });
  };
  return (
    <section aria-labelledby="hr-today" className="adm-stack hr-view">
      <div className="hr-head">
        <h2 id="hr-today">{t(lang, 'hrToday')}{v ? `, ${day(v.date, lang)}` : ''}</h2>
        <Button variant="secondary" size="sm" icon={<IconRefresh size={16} />} loading={refreshing} onClick={() => void refresh()}>{t(lang, 'hrRefresh')}</Button>
      </div>
      <Loading lang={lang} failed={today.failed} ready={v !== null} />
      {v && !nobody && <TodayNumbers c={v.totals} lang={lang} testId="hr-totals" />}
      {nobody && (
        <div className="board">
          <EmptyState compact title={t(lang, 'hrNoPeople')} description={onAddPeople ? t(lang, 'hrNoPeopleHint') : undefined} action={onAddPeople ? <Button variant="primary" onClick={onAddPeople}>{t(lang, 'hrAddPeople')}</Button> : undefined} />
        </div>
      )}
      {v && !nobody && (
        <>
          <Panel title={t(lang, 'hrByDepartment')} icon={<IconLayoutGrid size={20} />}>
            <DepartmentTable rows={v.departments} totals={v.totals} lang={lang} onPick={pick} />
          </Panel>
          <div ref={people} className="hr-anchor">
            <TodayPeople rows={rows} lang={lang} department={dep} onClearDepartment={() => setDep(null)} />
          </div>
        </>
      )}
    </section>
  );
}
