import { useEffect, useMemo, useState } from 'react';
import { createAdminClient, type AdminClient } from '../admin/client';
import { freshToken } from '../auth';
import { t, type Key, type Lang } from '../i18n';
import { hrPath } from '../routes';
import { navigate } from '../shell/nav';
import { Badge, Button, IconCheckCircle } from '../ui';
import { Panel } from './Board';

type Step = { id: string; label: Key; hint: Key; path: [string, string?]; done: boolean };

/** What a new organisation still needs before attendance works, in order, each with its own button. Gone once everything is set. */
export function SetupGuide({ lang, client: injected }: { lang: Lang; client?: AdminClient }) {
  const client = useMemo(() => injected ?? createAdminClient(freshToken), [injected]);
  const [steps, setSteps] = useState<Step[] | null>(null);
  useEffect(() => {
    let live = true;
    Promise.all([client.attendance.listSchedules(), client.attendance.listZones(), client.listDepartments(), client.attendance.listEmployees()]).then(
      ([s, z, d, e]) => {
        if (!live) return;
        setSteps([
          { id: 'hours', label: 'hrStepHours', hint: 'hrStepHoursHint', path: ['settings', 'schedules'], done: s.defaultScheduleId !== null },
          { id: 'zones', label: 'hrStepZones', hint: 'hrStepZonesHint', path: ['settings', 'zones'], done: z.items.length > 0 },
          { id: 'departments', label: 'hrStepDepartments', hint: 'hrStepDepartmentsHint', path: ['departments'], done: d.length > 0 },
          { id: 'people', label: 'hrStepPeople', hint: e.items.length > 0 ? 'hrStepPhotosHint' : 'hrStepPeopleHint', path: ['people'], done: e.items.some((x) => x.photoCount > 0) },
        ]);
      },
      () => undefined, // only a hint: the page works without it
    );
    return () => {
      live = false;
    };
  }, [client]);
  if (!steps || steps.every((s) => s.done)) return null;
  const next = steps.find((s) => !s.done);
  return (
    <Panel title={t(lang, 'hrGuide')} icon={<IconCheckCircle size={20} />} testId="hr-guide">
      <div className="hr-scroll">
        <table className="data board-table">
          <thead>
            <tr>
              <th scope="col" className="board-table__n">#</th>
              <th scope="col">{t(lang, 'hrGuideStep')}</th>
              <th scope="col">{t(lang, 'hrGuideWhat')}</th>
              <th scope="col">{t(lang, 'hrColStatus')}</th>
              <th scope="col" className="board-acts">{t(lang, 'admActions')}</th>
            </tr>
          </thead>
          <tbody>
            {steps.map((s, i) => (
              <tr key={s.id} data-testid="hr-guide-step">
                <td className="board-table__n">{i + 1}</td>
                <th scope="row">{t(lang, s.label)}</th>
                <td className="muted">{t(lang, s.hint)}</td>
                <td data-label={t(lang, 'hrColStatus')}><Badge tone={s.done ? 'success' : 'warning'} dot>{t(lang, s.done ? 'hrGuideDone' : 'hrGuideTodo')}</Badge></td>
                <td className="board-acts board-acts--row">
                  <Button size="sm" variant={s === next ? 'primary' : 'secondary'} onClick={() => navigate(hrPath(...s.path))}>{t(lang, 'hrGuideOpen')}<span className="dx-sr-only">{`: ${t(lang, s.label)}`}</span></Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
