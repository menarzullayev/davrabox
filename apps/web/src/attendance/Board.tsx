import type { ReactNode } from 'react';
import { t, type Key, type Lang } from '../i18n';
import { Button } from '../ui';
import type { Counts, TodayView } from './hrApi';
import './attendance.css';

// The building blocks of the overview screens (HR today, the check-in log, the platform's organisations): number cards, a
// titled panel, the share bar and the table of departments. One look everywhere, colours from the theme's tokens.

export type StatTone = 'accent' | 'success' | 'warning' | 'danger' | 'neutral';
export interface Stat {
  label: string;
  value: number | string;
  /** A short line under the number: the share, or what it is a part of. */
  sub?: string;
  tone?: StatTone;
}
export const share = (n: number, of: number) => (of > 0 ? Math.min(100, Math.round((n / of) * 100)) : 0);
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ''));

export function StatCards({ items, testId }: { items: Stat[]; testId?: string }) {
  return (
    <dl className="hr-stats hr-stats--cards" data-testid={testId}>
      {items.map((s) => (
        <div key={s.label} data-tone={s.tone && s.value !== 0 ? s.tone : undefined}>
          <dt>{s.label}</dt>
          <dd data-words={typeof s.value === 'string' && /\D/.test(s.value) ? '' : undefined}>{s.value}</dd>
          {s.sub ? <dd className="hr-stats__sub">{s.sub}</dd> : null}
        </div>
      ))}
    </dl>
  );
}

/** Today's numbers as cards, each with its share of the people expected. */
export function todayStats(c: Counts, lang: Lang): Stat[] {
  const part = (n: number) => fill(t(lang, 'hrPartOf'), { p: share(n, c.expected) });
  return [
    { label: t(lang, 'hrExpected'), value: c.expected, sub: t(lang, 'hrExpectedSub'), tone: 'accent' },
    { label: t(lang, 'hrPresent'), value: c.present, sub: part(c.present), tone: 'success' },
    { label: t(lang, 'hrLate'), value: c.late, sub: part(c.late), tone: 'warning' },
    { label: t(lang, 'hrAbsent'), value: c.absent, sub: part(c.absent), tone: 'danger' },
    { label: t(lang, 'hrOnAbsence'), value: c.onAbsence, sub: t(lang, 'hrOnAbsenceSub'), tone: 'neutral' },
    { label: t(lang, 'hrRemote'), value: c.remote, sub: t(lang, 'hrRemoteSub'), tone: 'neutral' },
  ];
}

export function Panel({ title, icon, count, tools, children, testId }: { title: string; icon?: ReactNode; /** How many rows the table has. */ count?: number; tools?: ReactNode; children: ReactNode; testId?: string }) {
  return (
    <section className="board" aria-label={title} data-testid={testId}>
      <header className="board__head">
        {icon ? <span className="board__icon">{icon}</span> : null}
        <h2 className="board__title">{title}{count ? <span className="board__count">{count}</span> : null}</h2>
        {tools ? <div className="board__tools">{tools}</div> : null}
      </header>
      {children}
    </section>
  );
}

/** The share of the expected people who arrived, as a bar and a number. */
export function ShareBar({ n, of }: { n: number; of: number }) {
  const p = share(n, of);
  return (
    <span className="board-share">
      <progress max={100} value={p} aria-hidden="true" />
      <span>{p}%</span>
    </span>
  );
}

const COLS: Array<[keyof Counts, Key]> = [['expected', 'hrExpected'], ['present', 'hrPresent'], ['late', 'hrLate'], ['absent', 'hrAbsent'], ['onAbsence', 'hrOnAbsence'], ['remote', 'hrRemote']];
const TONE: Partial<Record<keyof Counts, StatTone>> = { present: 'success', late: 'warning', absent: 'danger' };

/** The numbers of one table row, in the order of COLS, then the share. */
export function CountCells({ c, lang, cols = COLS }: { c: Counts | undefined; lang: Lang; cols?: typeof COLS }) {
  return (
    <>
      {cols.map(([k, label]) => (
        <td key={k} className="num" data-label={t(lang, label)} data-tone={c && c[k] > 0 ? TONE[k] : undefined}>
          {c ? c[k] : '–'}
        </td>
      ))}
      <td data-label={t(lang, 'hrShare')}>{c ? <ShareBar n={c.present} of={c.expected} /> : '–'}</td>
    </>
  );
}
export function CountHeads({ lang, cols = COLS }: { lang: Lang; cols?: typeof COLS }) {
  return (
    <>
      {cols.map(([k, label]) => (
        <th key={k} scope="col" className="num">{t(lang, label)}</th>
      ))}
      <th scope="col">{t(lang, 'hrShare')}</th>
    </>
  );
}
/** The columns every organisation shows; leave and outside the office are in its own departments. */
export const MAIN_COLS = COLS.slice(0, 4);

/** Attendance per department. With `onPick` a name shows that department's people. */
export function DepartmentTable({ rows, totals, lang, onPick }: { rows: TodayView['departments']; totals?: Counts; lang: Lang; onPick?: (id: string | null) => void }) {
  return (
    <div className="hr-scroll">
      <table className="data board-table" data-testid="hr-departments">
        <thead>
          <tr>
            <th scope="col" className="board-table__n">#</th>
            <th scope="col">{t(lang, 'hrDepartment')}</th>
            <CountHeads lang={lang} />
          </tr>
        </thead>
        <tbody>
          {rows.map((d, i) => {
            const name = d.name ?? t(lang, 'hrNoDepartment');
            return (
              <tr key={d.departmentId ?? 'none'}>
                <td className="board-table__n">{i + 1}</td>
                <th scope="row">
                  {onPick ? (
                    <Button variant="ghost" className="board-link" onClick={() => onPick(d.departmentId)}>{name}</Button>
                  ) : (
                    name
                  )}
                </th>
                <CountCells c={d} lang={lang} />
              </tr>
            );
          })}
        </tbody>
        {totals && rows.length > 1 ? (
          <tfoot>
            <tr>
              <td className="board-table__n" />
              <th scope="row">{t(lang, 'hrTotalRow')}</th>
              <CountCells c={totals} lang={lang} />
            </tr>
          </tfoot>
        ) : null}
      </table>
    </div>
  );
}
