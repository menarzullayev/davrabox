// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { HrAccess } from '../attendance/hrApi';
import { AppShell } from './AppShell';
import { PlatformOwner } from './platform-owner';

afterEach(() => {
  cleanup();
  history.replaceState({}, '', '/');
});
const no = () => undefined;
const access = (o: Partial<HrAccess>): HrAccess => ({ isEmployee: false, isManager: false, isAdmin: false, managedDepartments: [], ...o });

function panel(path: string, current: 'home' | 'attendance' | 'admin' | 'platform', o: { isAdmin?: boolean; owner?: boolean; access?: HrAccess; pending?: number } = {}) {
  history.replaceState({}, '', path);
  render(
    <PlatformOwner.Provider value={o.owner === true}>
      <AppShell lang="en" onLang={no} theme="dark" onTheme={no} current={current} isAdmin={o.isAdmin === true} access={o.access} pending={o.pending} who="A" onSignOut={no} onNew={no}>
        <p />
      </AppShell>
    </PlatformOwner.Provider>,
  );
  return within(screen.getByRole('navigation', { name: 'Main menu' })).getAllByRole('link').map((a) => a.textContent);
}

const ADMIN = ['Back to meetings', 'Dashboard', 'Today overview', 'Approvals', 'Check-in log', 'Timesheet', 'Shift roster', 'Orders', 'Employee documents', 'Employees', 'Departments', 'Settings'];

describe('the admin panel is a place of its own', () => {
  it('has administration only, the same on each of its pages', () => {
    const rows = panel('/admin', 'admin', { isAdmin: true });
    expect(rows).toEqual([...ADMIN, 'Help']);
    expect(screen.queryByTestId('nav-meetings')).toBeNull();
    cleanup();
    expect(panel('/hr/timesheet', 'attendance', { isAdmin: true, access: access({ isAdmin: true }) })).toEqual(rows);
  });
  it("gives the platform administrator the same rows and the platform's own, with no organisation open", () => {
    const rows = panel('/platform', 'platform', { owner: true });
    expect(rows.slice(0, ADMIN.length + 1)).toEqual([...ADMIN.slice(0, 2), 'Organisation', ...ADMIN.slice(2)]);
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

  it('names the open page from the address, also when no page is there to report it', () => {
    const scroll = vi.fn(() => Promise.resolve()); // what newer browsers return: it must not reach React as the effect's cleanup
    Element.prototype.scrollIntoView = scroll as unknown as typeof Element.prototype.scrollIntoView;
    panel('/hr/orders', 'attendance', { owner: true });
    expect(screen.getByTestId('hr-nav-orders').getAttribute('aria-current')).toBe('page');
    expect(within(screen.getByTestId('admin-picker')).getByRole('combobox').textContent).toBe('Orders');
    expect(document.title).toBe('Orders - SamMeet');
    expect(scroll).toHaveBeenCalled(); // the lit row may be below the edge of the panel
    fireEvent.click(screen.getByTestId('hr-nav-people'));
    expect(screen.getByTestId('hr-nav-people').getAttribute('aria-current')).toBe('page');
    cleanup();
    panel('/admin/audit', 'admin', { isAdmin: true });
    expect(document.title).toBe('Audit log - SamMeet');
    expect(screen.getByTestId('admin-settings').getAttribute('aria-current')).toBe('page');
    cleanup();
    panel('/hr/shifts', 'attendance', { isAdmin: true, access: access({ isAdmin: true }) });
    expect(document.title).toBe('Shift setup - SamMeet');
    expect(screen.getByTestId('admin-settings').getAttribute('aria-current')).toBe('page');
    expect(within(screen.getByTestId('admin-picker')).getByRole('combobox').textContent).toBe('Settings');
  });
  it("phones: \"Attendance\" is one's own; the admin panel is lit on \"More\", with the number of waiting requests", () => {
    const tab = (id: string) => screen.queryByTestId(`tab-${id}`);
    panel('/hr/today', 'attendance', { isAdmin: true, access: access({ isAdmin: true, isEmployee: true }), pending: 3 });
    expect(tab('attendance')!.getAttribute('aria-current')).toBeNull();
    expect(tab('attendance')!.textContent).not.toContain('3');
    expect(tab('more')!.getAttribute('aria-current')).toBe('page');
    expect(tab('more')!.textContent).toContain('3');
    fireEvent.click(within(screen.getByTestId('admin-picker')).getByRole('combobox'));
    expect(screen.getByRole('option', { name: 'Approvals (3)' })).toBeTruthy();
    cleanup();
    // An organisation opened by the platform administrator: no tab leads into it.
    panel('/hr/today', 'attendance', { owner: true, access: access({ isAdmin: true }) });
    expect(tab('attendance')).toBeNull();
    cleanup();
    panel('/hr/checkin', 'attendance', { isAdmin: true, access: access({ isAdmin: true, isEmployee: true }) });
    expect(tab('attendance')!.getAttribute('aria-current')).toBe('page');
    expect(tab('more')!.getAttribute('aria-current')).toBeNull();
    cleanup();
    panel('/', 'home', { access: access({ isManager: true }), pending: 2 });
    expect(tab('attendance')!.textContent).toContain('2');
    expect(tab('more')!.textContent).not.toContain('2');
  });
});
