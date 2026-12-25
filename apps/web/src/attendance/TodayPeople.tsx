import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { t, type Key, type Lang } from '../i18n';
import { Badge, Button, EmptyState, IconUsers, TextField, type Tone } from '../ui';
import { timeText } from '../ui/dates';
import { Panel, share } from './Board';
import type { Counts, Person, TodayView } from './hrApi';
import { useNarrow } from './useNarrow';
import './people.css';

const TZ = 'Asia/Tashkent';
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ''));
const hhmm = (iso: string, lang: Lang) => timeText(lang, new Date(iso), { timeZone: TZ });
const minutes = (n: number, lang: Lang) => (n >= 60 ? fill(t(lang, 'hrHM'), { h: Math.floor(n / 60), m: n % 60 }) : fill(t(lang, 'hrMin'), { n }));

/** Rows shown at first, and added by "Show more". */
export const PAGE = 50;

type State = 'onTime' | 'late' | 'absent' | 'waiting' | 'away';
const STATE: Record<State, { key: Key; tone: Tone }> = {
  onTime: { key: 'hrStPresent', tone: 'success' },
  late: { key: 'hrStLate', tone: 'warning' },
  absent: { key: 'hrStAbsent', tone: 'danger' },
  waiting: { key: 'hrWaiting', tone: 'neutral' },
  away: { key: 'hrOnAbsence', tone: 'accent' },
};
export type Filter = 'all' | 'present' | 'late' | 'waiting' | 'absent' | 'onAbsence' | 'remote';
const FILTERS: Array<{ id: Filter; label: Key; tone?: Tone }> = [
  { id: 'all', label: 'hrAll', tone: 'accent' },
  { id: 'present', label: 'hrPresent', tone: 'success' },
  { id: 'late', label: 'hrLate', tone: 'warning' },
  { id: 'waiting', label: 'hrWaiting' },
  { id: 'absent', label: 'hrAbsent', tone: 'danger' },
  { id: 'onAbsence', label: 'hrOnAbsence' },
  { id: 'remote', label: 'hrRemote' },
];
export interface Row extends Person {
  state: State;
  remote: boolean;
  org?: string;
}

/** Lower-case, without the Uzbek apostrophes, so "Bo‘lim", "Bo'lim" and "bolim" all match. */
export const norm = (s: string) => s.toLocaleLowerCase().replace(/[‘’ʻʼ'`]/g, '');
export function matches(p: Pick<Row, 'name' | 'department' | 'org'>, q: string): boolean {
  const n = norm(q.trim());
  return !n || norm(p.name).includes(n) || norm(p.department ?? '').includes(n) || norm(p.org ?? '').includes(n);
}

/** Everybody the overview knows about today, once each, with where they stand. */
export function rowsOf(lists: TodayView['lists'], org?: string): Row[] {
  const absent = new Set(lists.absent.map((p) => p.employeeId));
  const remote = new Set(lists.remote.map((p) => p.employeeId));
  const out = new Map<string, Row>();
  const add = (p: Person, state: State) => void (out.has(p.employeeId) || out.set(p.employeeId, { ...p, state, remote: remote.has(p.employeeId), org }));
  for (const p of [...lists.present, ...lists.late, ...lists.remote]) add(p, p.lateMinutes > 0 ? 'late' : 'onTime');
  for (const p of [...lists.notArrived, ...lists.absent]) add(p, absent.has(p.employeeId) ? 'absent' : 'waiting');
  for (const p of lists.onAbsence ?? []) add(p, 'away');
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}
const IN: Record<Filter, (r: Row) => boolean> = {
  all: () => true,
  present: (r) => r.state === 'onTime' || r.state === 'late',
  late: (r) => r.state === 'late',
  waiting: (r) => r.state === 'waiting',
  absent: (r) => r.state === 'absent',
  onAbsence: (r) => r.state === 'away',
  remote: (r) => r.remote,
};

function sourceText(p: Person, lang: Lang): string {
  const s = p.source;
  if (!s) return '–';
  if (s.kind === 'kiosk') return fill(t(lang, 'hrViaKiosk'), { name: s.name ?? '' });
  if (s.kind === 'zone') return fill(t(lang, 'hrViaZone'), { name: s.name ?? '' });
  if (s.kind === 'remote') return t(lang, 'hrRemote');
  return t(lang, 'hrViaCorrection');
}

/** The day in one line: the bar of arrived, late and absent, the share and "31 / 42 arrived". */
export function ShareLine({ c, lang }: { c: Counts; lang: Lang }) {
  // People without a schedule may check in too, so the parts are of whichever is larger.
  const whole = Math.max(c.expected, c.present + c.absent, 1);
  const parts = [['success', c.present - c.late], ['warning', c.late], ['danger', c.absent]] as const;
  return (
    <p className="day-share" data-testid="hr-share">
      <span className="day-share__bar" aria-hidden="true">
        {parts.map(([tone, n]) => (n > 0 ? <span key={tone} data-tone={tone} style={{ inlineSize: `${(n / whole) * 100}%` }} /> : null))}
      </span>
      <strong>{c.expected > 0 ? `${share(c.present, c.expected)}%` : '–'}</strong>
      <span className="muted">{fill(t(lang, 'hrArrivedOf'), { n: c.present, m: c.expected })}</span>
    </p>
  );
}

/** The day's numbers, which are also the filter of the table under them (owner's choice from mockups, 2026-12-24). */
export function NumberTiles({ rows, lang, value, onChange, testId }: { rows: Row[]; lang: Lang; /** The chosen number; null = none is (another page is shown). */ value: Filter | null; onChange: (f: Filter) => void; testId?: string }) {
  return (
    <div className="day-tiles" role="group" aria-label={t(lang, 'hrPeople')} data-testid={testId}>
      {FILTERS.map((f) => {
        const n = rows.filter(IN[f.id]).length;
        return (
          <Button key={f.id} variant="secondary" className="day-tile" aria-pressed={value === f.id} data-tone={n > 0 ? f.tone : undefined} data-none={n === 0 && f.id !== 'all' && value !== f.id ? '' : undefined} data-testid={`day-${f.id}`} onClick={() => onChange(f.id)}>
            <span>{t(lang, f.label)}</span> <strong>{n}</strong>
          </Button>
        );
      })}
    </div>
  );
}

/** Phones: a person is two lines, the name with the state and the department with the time; a tap opens the rest. */
function PeopleList({ rows, lang, orgs }: { rows: Row[]; lang: Lang; orgs?: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <ul className="people">
      {rows.map((r) => {
        const shown = open === r.employeeId;
        const dept = r.department ?? t(lang, 'hrNoDepartment');
        return (
          <li key={r.employeeId} data-testid="hr-person">
            <Button variant="ghost" className="people__row" aria-expanded={shown} onClick={() => setOpen(shown ? null : r.employeeId)}>
              <span className="people__name">{r.name}</span>
              <Badge tone={STATE[r.state].tone} dot>{t(lang, STATE[r.state].key)}</Badge>
              <span className="people__sub">{orgs && r.org ? `${r.org}, ${dept}` : dept}</span>
              <span className="people__time">{r.firstIn ? hhmm(r.firstIn, lang) : ''}{r.lateMinutes > 0 ? ` (+${minutes(r.lateMinutes, lang)})` : ''}</span>
            </Button>
            {shown ? (
              <dl className="people__more">
                {orgs ? <div><dt>{t(lang, 'shOrg')}</dt><dd>{r.org}</dd></div> : null}
                <div><dt>{t(lang, 'hrDepartment')}</dt><dd>{dept}</dd></div>
                <div><dt>{t(lang, 'hrStart')}</dt><dd>{r.expectedAt ? hhmm(r.expectedAt, lang) : '–'}</dd></div>
                <div><dt>{t(lang, 'hrRecPlace')}</dt><dd>{sourceText(r, lang)}</dd></div>
              </dl>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/** The people behind the numbers: one table, a search, and whatever pickers the page adds. The numbers above choose who is in it. */
export function TodayPeople({ rows, lang, filter, orgs, tools }: { rows: Row[]; lang: Lang; filter: Filter; orgs?: boolean; tools?: ReactNode }) {
  const [q, setQ] = useState('');
  const [max, setMax] = useState(PAGE);
  const narrow = useNarrow();
  useEffect(() => setMax(PAGE), [filter]);
  const shown = useMemo(() => rows.filter((r) => IN[filter](r) && matches(r, q)), [rows, filter, q]);
  return (
    <Panel
      title={t(lang, 'hrPeople')}
      icon={<IconUsers size={20} />}
      count={shown.length}
      testId="hr-people"
      tools={<>{tools}<TextField type="search" label={t(lang, 'hrSearchPeople')} placeholder={t(lang, 'hrSearchPeople')} value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" /></>}
    >
      {shown.length === 0 ? (
        <div role="status">
          <EmptyState compact title={t(lang, q.trim() ? 'hrNoMatch' : 'hrNobody')} />
        </div>
      ) : narrow ? (
        <PeopleList rows={shown.slice(0, max)} lang={lang} orgs={orgs} />
      ) : (
        <div className="hr-scroll" role="region" aria-label={t(lang, 'hrPeople')} tabIndex={0}>
          <table className="data board-table">
            <thead>
              <tr>
                <th scope="col" className="board-table__n">#</th>
                <th scope="col">{t(lang, 'hrRecEmployee')}</th>
                {orgs ? <th scope="col">{t(lang, 'shOrg')}</th> : null}
                <th scope="col">{t(lang, 'hrDepartment')}</th>
                <th scope="col">{t(lang, 'hrStart')}</th>
                <th scope="col">{t(lang, 'hrColIn')}</th>
                <th scope="col">{t(lang, 'hrColLate')}</th>
                <th scope="col">{t(lang, 'hrRecPlace')}</th>
                <th scope="col">{t(lang, 'hrColStatus')}</th>
              </tr>
            </thead>
            <tbody>
              {shown.slice(0, max).map((r, i) => (
                <tr key={r.employeeId} data-testid="hr-person">
                  <td className="board-table__n">{i + 1}</td>
                  <th scope="row">{r.name}</th>
                  {orgs ? <td data-label={t(lang, 'shOrg')}>{r.org}</td> : null}
                  <td data-label={t(lang, 'hrDepartment')}>{r.department ?? t(lang, 'hrNoDepartment')}</td>
                  <td data-label={t(lang, 'hrStart')}>{r.expectedAt ? hhmm(r.expectedAt, lang) : '–'}</td>
                  <td data-label={t(lang, 'hrColIn')}>{r.firstIn ? <strong>{hhmm(r.firstIn, lang)}</strong> : '–'}</td>
                  <td data-label={t(lang, 'hrColLate')}>{r.lateMinutes > 0 ? minutes(r.lateMinutes, lang) : '–'}</td>
                  <td data-label={t(lang, 'hrRecPlace')}>{sourceText(r, lang)}</td>
                  <td data-label={t(lang, 'hrColStatus')}>
                    <Badge tone={STATE[r.state].tone} dot>{t(lang, STATE[r.state].key)}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {shown.length > max ? (
        <div className="board__more">
          <span className="muted">{fill(t(lang, 'hrShown'), { m: max, n: shown.length })}</span>
          <Button size="sm" variant="secondary" onClick={() => setMax((n) => n + PAGE)}>{t(lang, 'hrRecMore')}</Button>
        </div>
      ) : null}
    </Panel>
  );
}
