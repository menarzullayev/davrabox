import { Fragment, useMemo, useState } from 'react';
import type { PlatformOrg, PlatformToday } from '../api';
import { CountCells, CountHeads, DepartmentTable, MAIN_COLS, Panel } from '../attendance/Board';
import type { Counts } from '../attendance/hrApi';
import { norm } from '../attendance/TodayPeople';
import { t, type Lang } from '../i18n';
import { Badge, Button, EmptyState, IconButton, IconChevronDown, IconChevronRight, IconLayoutGrid, Segmented, TextField } from '../ui';

type Filter = 'all' | 'active' | 'suspended';
const ZERO: Counts = { expected: 0, present: 0, late: 0, absent: 0, onAbsence: 0, remote: 0 };
export const sumCounts = (items: Counts[]): Counts =>
  items.reduce((a, b) => ({ expected: a.expected + b.expected, present: a.present + b.present, late: a.late + b.late, absent: a.absent + b.absent, onAbsence: a.onAbsence + b.onAbsence, remote: a.remote + b.remote }), ZERO);

/** Every organisation with today's attendance. The name opens the organisation; the arrow shows its departments in place. */
export function OrgsTable({ lang, orgs, today, onManage, onDetail }: { lang: Lang; orgs: PlatformOrg[]; today: PlatformToday['items'] | undefined; onManage: (o: PlatformOrg) => void; onDetail: (id: string) => void }) {
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const bySlug = useMemo(() => new Map(today?.map((x) => [x.slug, x])), [today]);
  const keep = (f: Filter) => (o: PlatformOrg) => f === 'all' || o.suspended === (f === 'suspended');
  const shown = orgs.filter((o) => keep(filter)(o) && norm(o.name).includes(norm(q.trim())));
  const toggle = (id: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  const filters: Array<[Filter, string]> = [['all', t(lang, 'hrAll')], ['active', t(lang, 'saActive')], ['suspended', t(lang, 'saSuspended')]];
  const total = sumCounts(shown.flatMap((o) => bySlug.get(o.slug)?.totals ?? []));
  return (
    <Panel
      title={t(lang, 'saByOrg')}
      icon={<IconLayoutGrid size={20} />}
      tools={<TextField type="search" label={t(lang, 'saSearch')} placeholder={t(lang, 'saSearch')} value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" data-testid="sa-search" />}
    >
      <div className="board__bar">
        <Segmented label={t(lang, 'saColStatus')} mode="pressed" variant="pill" className="board-filter" value={filter} onChange={setFilter} options={filters.map(([id, label]) => ({ id, label, count: orgs.filter(keep(id)).length }))} />
      </div>
      {shown.length === 0 ? (
        <div role="status">
          <EmptyState compact title={t(lang, 'saNoMatch')} />
        </div>
      ) : (
        <div className="hr-scroll">
          <table className="data board-table sa-orgs" data-testid="sa-orgs">
            <thead>
              <tr>
                <th scope="col" className="board-table__n">#</th>
                <th scope="col">{t(lang, 'saColName')}</th>
                <th scope="col" className="num">{t(lang, 'saColMembers')}</th>
                <CountHeads lang={lang} cols={MAIN_COLS} />
                <th scope="col">{t(lang, 'saColStatus')}</th>
                <th scope="col">
                  <span className="dx-sr-only">{t(lang, 'saOpen')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((o, i) => {
                const now = bySlug.get(o.slug);
                const isOpen = open.has(o.id);
                return (
                  <Fragment key={o.id}>
                    <tr data-testid="sa-org-row" data-open={isOpen ? '' : undefined}>
                      <td className="board-table__n">{i + 1}</td>
                      <th scope="row">
                        <span className="sa-orgs__name">
                          <IconButton tooltip={false} size="sm" variant="ghost" label={`${t(lang, 'saDepartments')}: ${o.name}`} aria-expanded={isOpen} disabled={!now} icon={isOpen ? <IconChevronDown size={16} /> : <IconChevronRight size={16} />} onClick={() => toggle(o.id)} data-testid="sa-expand" />
                          <Button variant="ghost" className="board-link" onClick={() => onManage(o)} data-testid="sa-org-name">{o.name}</Button>
                          {o.plan === 'max' ? <Badge tone="gold" data-testid="sa-org-max">{t(lang, 'saPlanMax')}</Badge> : null}
                        </span>
                      </th>
                      <td className="num" data-label={t(lang, 'saColMembers')}>{o.members}</td>
                      <CountCells c={now?.totals} lang={lang} cols={MAIN_COLS} />
                      <td data-label={t(lang, 'saColStatus')}>
                        <Badge tone={o.suspended ? 'warning' : 'success'} dot>{t(lang, o.suspended ? 'saSuspended' : 'saActive')}</Badge>
                      </td>
                      <td className="sa__open">
                        <Button size="sm" variant="secondary" className="sa__manage" onClick={() => onManage(o)} aria-label={`${t(lang, 'saManage')}: ${o.name}`} data-testid="sa-manage">{t(lang, 'saManage')}</Button>
                        <Button size="sm" variant="ghost" onClick={() => onDetail(o.id)} aria-label={`${t(lang, 'saOpen')}: ${o.name}`}>{t(lang, 'saOpen')}</Button>
                      </td>
                    </tr>
                    {isOpen && now ? (
                      <tr className="sa-orgs__in" data-testid="sa-org-departments">
                        <td colSpan={10}>{now.departments.length ? <DepartmentTable rows={now.departments} lang={lang} /> : <EmptyState compact title={t(lang, 'hrNoPeople')} />}</td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
            {shown.length > 1 ? (
              <tfoot>
                <tr>
                  <td className="board-table__n" />
                  <th scope="row">{t(lang, 'hrTotalRow')}</th>
                  <td className="num" data-label={t(lang, 'saColMembers')}>{shown.reduce((n, o) => n + o.members, 0)}</td>
                  {today ? <CountCells c={total} lang={lang} cols={MAIN_COLS} /> : <td colSpan={5} />}
                  <td colSpan={2} />
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>
      )}
    </Panel>
  );
}
