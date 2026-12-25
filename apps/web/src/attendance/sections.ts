import type { Key } from '../i18n';
import { IconActivity, IconCalendar, IconCamera, IconCheckCircle, IconClock, IconFile, IconLayoutGrid, IconLayoutRing, IconRefresh, IconSend, IconSettings, IconPaperclip, IconUsers, type IconComponent } from '../ui';
import type { HrAccess } from './hrApi';

// The sections of HR, their names and who has them: the HR page and the side panel (shell/SidePanel.tsx) read the same list.
export type HrSection = 'checkin' | 'history' | 'requests' | 'schedule' | 'today' | 'team' | 'records' | 'timesheet' | 'roster' | 'orders' | 'files' | 'people' | 'departments' | 'settings' | 'shifts';
export const HR_ITEM: Record<HrSection, { label: Key; icon: IconComponent }> = {
  checkin: { label: 'hrTabCheckin', icon: IconCamera },
  history: { label: 'hrTabHistory', icon: IconClock },
  requests: { label: 'hrTabRequests', icon: IconSend },
  schedule: { label: 'roTabSchedule', icon: IconCalendar },
  today: { label: 'hrTabDashboard', icon: IconActivity },
  team: { label: 'hrTabTeam', icon: IconCheckCircle },
  records: { label: 'hrTabRecords', icon: IconClock },
  timesheet: { label: 'hrTabTimesheet', icon: IconLayoutGrid },
  roster: { label: 'roTabRoster', icon: IconCalendar },
  orders: { label: 'hrTabOrders', icon: IconFile },
  files: { label: 'hrTabFiles', icon: IconPaperclip },
  people: { label: 'admUsers', icon: IconUsers },
  departments: { label: 'admDepartments', icon: IconLayoutRing },
  settings: { label: 'hrTabSettings', icon: IconSettings },
  shifts: { label: 'roTabSetup', icon: IconRefresh },
};
/** The employee's own pages: they stay in the main panel, an administrator's too. */
export const MINE: readonly HrSection[] = ['checkin', 'history', 'requests', 'schedule'];
export interface HrGroup {
  label: Key;
  items: HrSection[];
}

/**
 * What a person gets in HR: employees check in and see their own days and requests; managers see today, decide on requests and
 * plan shifts; administrators also have the timesheet, the employees and the settings.
 */
export function groupsFor(a: HrAccess): HrGroup[] {
  const lead = a.isManager || a.isAdmin;
  const groups: HrGroup[] = [
    { label: 'hrGroupMine', items: a.isEmployee ? ['checkin', 'history', 'requests', 'schedule'] : [] },
    { label: 'hrGroupTeam', items: [...(lead ? (['today', 'team', 'records'] as const) : []), ...(a.isAdmin ? (['timesheet'] as const) : []), ...(lead ? (['roster'] as const) : [])] },
    { label: 'hrGroupStaff', items: a.isAdmin ? ['orders', 'files', 'people', 'departments'] : [] },
    { label: 'hrGroupSetup', items: a.isAdmin ? ['settings', 'shifts'] : [] },
  ];
  return groups.filter((g) => g.items.length > 0);
}
