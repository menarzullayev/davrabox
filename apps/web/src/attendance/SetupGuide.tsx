import { useEffect, useState } from 'react';
import type { AdminClient } from '../admin/client';
import { pt } from '../admin/i18n-panel';
import { t, type Lang } from '../i18n';
import { hrPath } from '../routes';
import { navigate } from '../shell/nav';
import { Button, IconSettings } from '../ui';
import { Panel } from './Board';

type Step = { id: string; label: string; hint: string; path: string; done: boolean };

/** What a new organisation still needs before attendance works, in order, each with its own button. Gone once everything is set. */
export function SetupGuide({ lang, client, letterhead }: { lang: Lang; client: AdminClient; /** null = not known: not asked for. */ letterhead: boolean | null }) {
  const [have, setHave] = useState<{ hours: boolean; zones: boolean; departments: boolean; people: boolean; photos: boolean } | null>(null);
  useEffect(() => {
    let live = true;
    Promise.all([client.attendance.listSchedules(), client.attendance.listZones(), client.listDepartments(), client.attendance.listEmployees()]).then(
      ([s, z, d, e]) => {
        if (!live) return;
        setHave({ hours: s.defaultScheduleId !== null, zones: z.items.length > 0, departments: d.length > 0, people: e.items.length > 0, photos: e.items.some((x) => x.photoCount > 0) });
      },
      () => undefined, // only a hint: the page works without it
    );
    return () => {
      live = false;
    };
  }, [client]);
  if (!have) return null;
  const steps: Step[] = [
    { id: 'departments', label: t(lang, 'hrStepDepartments'), hint: t(lang, 'hrStepDepartmentsHint'), path: hrPath('departments'), done: have.departments },
    { id: 'hours', label: t(lang, 'hrStepHours'), hint: t(lang, 'hrStepHoursHint'), path: hrPath('settings', 'schedules'), done: have.hours },
    { id: 'zones', label: t(lang, 'hrStepZones'), hint: t(lang, 'hrStepZonesHint'), path: hrPath('settings', 'zones'), done: have.zones },
    { id: 'people', label: t(lang, 'hrStepPeople'), hint: t(lang, have.people ? 'hrStepPhotosHint' : 'hrStepPeopleHint'), path: hrPath('people'), done: have.photos },
    { id: 'letterhead', label: pt(lang, 'stepLetterhead'), hint: pt(lang, 'stepLetterheadHint'), path: `${hrPath('orders')}#templates`, done: letterhead !== false },
  ];
  const left = steps.filter((s) => !s.done);
  if (left.length === 0) return null;
  return (
    <Panel title={t(lang, 'hrGuide')} icon={<IconSettings size={20} />} count={left.length} testId="hr-guide">
      <div className="hr-scroll">
        <table className="data board-table">
          <thead>
            <tr>
              <th scope="col" className="board-table__n">#</th>
              <th scope="col">{t(lang, 'hrGuideStep')}</th>
              <th scope="col">{t(lang, 'hrGuideWhat')}</th>
              <th scope="col" className="board-acts">{t(lang, 'admActions')}</th>
            </tr>
          </thead>
          <tbody>
            {left.map((s, i) => (
              <tr key={s.id} data-testid="hr-guide-step">
                <td className="board-table__n">{i + 1}</td>
                <th scope="row">{s.label}</th>
                <td className="muted">{s.hint}</td>
                <td className="board-acts board-acts--row">
                  <Button size="sm" variant="secondary" onClick={() => navigate(s.path)}>{t(lang, 'hrGuideOpen')}<span className="dx-sr-only">{`: ${s.label}`}</span></Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
