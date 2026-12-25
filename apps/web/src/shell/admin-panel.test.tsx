// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import type { HrAccess } from '../attendance/hrApi';
import { AppShell } from './AppShell';
import { PlatformOwner } from './platform-owner';

afterEach(() => {
  cleanup();
  history.replaceState({}, '', '/');
});
const no = () => undefined;
const access = (o: Partial<HrAccess>): HrAccess => ({ isEmployee: false, isManager: false, isAdmin: false, managedDepartments: [], ...o });

function panel(path: string, current: 'home' | 'attendance' | 'admin' | 'platform', o: { isAdmin?: boolean; owner?: boolean; access?: HrAccess } = {}) {
  history.replaceState({}, '', path);
  render(
    <PlatformOwner.Provider value={o.owner === true}>
      <AppShell lang="en" onLang={no} theme="dark" onTheme={no} current={current} isAdmin={o.isAdmin === true} access={o.access} who="A" onSignOut={no} onNew={no}>
        <p />
      </AppShell>
    </PlatformOwner.Provider>,
  );
  return within(screen.getByRole('navigation', { name: 'Main menu' })).getAllByRole('link').map((a) => a.textContent);
}

const ADMIN = ['Back to meetings', 'Dashboard', 'Today overview', 'Approvals', 'Check-in log', 'Timesheet', 'Shift roster', 'Orders', 'Employees', 'Departments', 'Attendance settings', 'Organisation settings', 'Shift setup'];

describe('the admin panel is a place of its own', () => {
  it('has administration only, the same on each of its pages', () => {
    const rows = panel('/admin', 'admin', { isAdmin: true });
    expect(rows).toEqual([...ADMIN, 'Audit log', 'Integrations', 'Encryption keys', 'Help']);
    expect(screen.queryByTestId('nav-meetings')).toBeNull();
    cleanup();
    expect(panel('/hr/timesheet', 'attendance', { isAdmin: true, access: access({ isAdmin: true }) })).toEqual(rows);
  });
  it("gives the platform administrator the same rows and the platform's own, with no organisation open", () => {
    const rows = panel('/platform', 'platform', { owner: true });
    expect(rows.slice(0, ADMIN.length)).toEqual(ADMIN);
    expect(rows.slice(-4)).toEqual(['Personal accounts', 'Organisation requests', 'Assistant conversations', 'Help']);
  });
  it('keeps the meetings panel free of administration: one row leads there', () => {
    expect(panel('/', 'home', { isAdmin: true, access: access({ isAdmin: true }) })).toEqual(['Home', 'Meetings', 'Library', 'Admin panel', 'Settings', 'Help']);
  });
  it("an administrator's own check-in stays beside the meetings", () => {
    const rows = panel('/hr/checkin', 'attendance', { isAdmin: true, access: access({ isAdmin: true, isEmployee: true }) });
    expect(rows).toContain('Meetings');
    expect(rows).toContain('Check in');
    expect(rows).not.toContain('Timesheet');
  });
  it('the manager of a department, who has no admin panel, finds their people in the main one', () => {
    const rows = panel('/hr/today', 'attendance', { access: access({ isManager: true }) });
    expect(rows).toContain('Meetings');
    expect(rows).toContain('Approvals');
    expect(rows).not.toContain('Orders');
    expect(rows).not.toContain('Admin panel');
  });
});
