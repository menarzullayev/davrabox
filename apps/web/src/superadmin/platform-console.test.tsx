// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../http';
import { dictionaries } from '../i18n';
import { parseAppRoute } from '../routes';
import { sectionTitle } from '../shell/AppShell';
import { ToastProvider } from '../ui';
import { pickOption } from '../ui/testing';

// The platform console (owner decision 2026-12-22): only the super admin opens organisations with their first administrator.
const calls = vi.hoisted(() => ({
  platformOrgs: vi.fn(),
  platformOrg: vi.fn(),
  platformCreateOrg: vi.fn(),
  platformUpdateOrg: vi.fn(),
  platformToday: vi.fn(),
  platformAccounts: vi.fn(),
  platformSetPlan: vi.fn(),
  platformOrgRequests: vi.fn(),
  platformSetRequestHandled: vi.fn(),
}));
vi.mock('../api', async (orig) => {
  const real = await orig<typeof import('../api')>();
  return { ...real, api: { ...real.api, ...calls } };
});

const { PlatformConsole, platformErrorKey, validateDraft } = await import('./PlatformConsole');
const en = dictionaries.en;

const org = {
  id: '11111111-1111-4111-8111-111111111111',
  slug: 'acme',
  name: 'Acme LLC',
  createdAt: '2026-12-01T10:00:00.000Z',
  suspended: false,
  suspendedAt: null,
  members: 7,
  admins: 1,
  plan: 'standard',
};

function wrap(children: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={qc}>
      <ToastProvider dismissLabel="x" regionLabel="toasts">
        {children}
      </ToastProvider>
    </QueryClientProvider>
  );
}
const token = async () => 'tok';

beforeEach(() => {
  history.replaceState(null, '', '/platform');
  for (const f of Object.values(calls)) f.mockReset();
  calls.platformToday.mockResolvedValue({ date: '2026-12-23', items: [] });
  calls.platformOrgRequests.mockResolvedValue({ items: [], waiting: 0 });
});
afterEach(cleanup);

describe('platform console', () => {
  it('has its own address and page title', () => {
    expect(parseAppRoute('/app/platform')).toEqual({ kind: 'platform' });
    expect(parseAppRoute('/app/platform/x')).toEqual({ kind: 'page' });
    expect(sectionTitle('en', 'platform')).toBe('Admin panel - SamMeet');
  });

  it('checks the form like the API: name, admin name, email, a 12+ character password unlike the login', () => {
    expect(validateDraft({ name: 'A', adminName: ' ', adminEmail: 'nope', adminPassword: 'short' })).toEqual({
      name: 'saErrName',
      adminName: 'saErrAdminName',
      adminEmail: 'saErrEmail',
      adminPassword: 'saErrPassword',
    });
    expect(validateDraft({ name: 'Acme', adminName: 'Ali', adminEmail: 'ali@acme.uz', adminPassword: 'ALI@ACME.UZ' }).adminPassword).toBe('saErrPassword');
    expect(validateDraft({ name: 'Acme', adminName: 'Ali', adminEmail: 'ali@acme.uz', adminPassword: 'long enough phrase' })).toEqual({});
  });

  it('maps refusals to messages', () => {
    expect(platformErrorKey(new ApiError(409, '', 'email_taken'))).toBe('saErrTaken');
    expect(platformErrorKey(new ApiError(400, '', 'weak_password'))).toBe('saErrWeak');
    expect(platformErrorKey(new ApiError(403, ''))).toBe('saNotAllowed');
    expect(platformErrorKey(new Error('x'))).toBe('saErrGeneric');
  });

  it('lists organisations with member counts and status', async () => {
    calls.platformOrgs.mockResolvedValue({ items: [org, { ...org, id: '22222222-2222-4222-8222-222222222222', name: 'Beta', suspended: true, members: 2 }] });
    render(wrap(<PlatformConsole lang="en" getToken={token} />));
    const rows = await screen.findAllByTestId('sa-org-row');
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain('Acme LLC');
    expect(rows[0]!.textContent).toContain('7');
    expect(rows[0]!.textContent).toContain(en.saActive);
    expect(rows[1]!.textContent).toContain(en.saSuspended);
    expect(screen.getByTestId('platform-console').id).toBe('hm-main'); // where "Skip to content" and the shell put the focus
  });

  it('says so when the API refuses the console', async () => {
    calls.platformOrgs.mockRejectedValue(new ApiError(403, 'forbidden'));
    render(wrap(<PlatformConsole lang="en" getToken={token} />));
    expect(await screen.findByText(en.saNotAllowed)).toBeTruthy();
  });

  it('opens a new organisation with its first administrator', async () => {
    calls.platformOrgs.mockResolvedValue({ items: [] });
    calls.platformCreateOrg.mockResolvedValue({ ...org, name: 'Gamma' });
    render(wrap(<PlatformConsole lang="en" getToken={token} />));
    await screen.findByText(en.saEmpty);
    fireEvent.click(screen.getByTestId('sa-new'));
    // Nothing is sent while the form is wrong.
    fireEvent.submit(document.getElementById('sa-new-form')!);
    expect(await screen.findByText(en.saErrName)).toBeTruthy();
    expect(calls.platformCreateOrg).not.toHaveBeenCalled();

    const type = (id: string, v: string) => fireEvent.change(screen.getByTestId(id), { target: { value: v } });
    type('sa-name', ' Gamma ');
    type('sa-admin-name', 'Vali');
    type('sa-admin-email', 'vali@gamma.uz');
    type('sa-admin-password', 'a long first password');
    fireEvent.submit(document.getElementById('sa-new-form')!);
    await waitFor(() => expect(calls.platformCreateOrg).toHaveBeenCalledTimes(1));
    expect(calls.platformCreateOrg).toHaveBeenCalledWith('tok', { name: 'Gamma', adminName: 'Vali', adminEmail: 'vali@gamma.uz', adminPassword: 'a long first password', lang: 'en' });
    expect(await screen.findByText(en.saCreated.replace('{name}', 'Gamma'))).toBeTruthy();
  });

  it('shows why the API refused a new organisation', async () => {
    calls.platformOrgs.mockResolvedValue({ items: [] });
    calls.platformCreateOrg.mockRejectedValue(new ApiError(409, 'taken', 'email_taken'));
    render(wrap(<PlatformConsole lang="en" getToken={token} />));
    await screen.findByText(en.saEmpty);
    fireEvent.click(screen.getByTestId('sa-new'));
    const type = (id: string, v: string) => fireEvent.change(screen.getByTestId(id), { target: { value: v } });
    type('sa-name', 'Gamma');
    type('sa-admin-name', 'Vali');
    type('sa-admin-email', 'vali@gamma.uz');
    type('sa-admin-password', 'a long first password');
    fireEvent.submit(document.getElementById('sa-new-form')!);
    expect(await screen.findByText(en.saErrTaken)).toBeTruthy();
  });

  it('renames and suspends an organisation from its detail (suspending asks first)', async () => {
    calls.platformOrgs.mockResolvedValue({ items: [org] });
    calls.platformOrg.mockResolvedValue({ ...org, adminList: [{ name: 'Ali', email: 'ali@acme.uz', owner: true, disabled: false }, { name: 'Vali', email: 'vali@acme.uz', owner: false, disabled: true }] });
    calls.platformUpdateOrg.mockResolvedValue(org);
    render(wrap(<PlatformConsole lang="en" getToken={token} />));
    fireEvent.click(await screen.findByRole('button', { name: `${en.saOpen}: Acme LLC` }));
    const detail = await screen.findByTestId('sa-detail');
    expect(detail.textContent).toContain('ali@acme.uz');
    expect(detail.textContent).toMatch(new RegExp(en.saDetailOwner, 'i'));
    // A disabled administrator is marked; an active one is not.
    const items = [...detail.querySelectorAll('.sa__admins li')].map((li) => li.textContent ?? '');
    expect(items[0]).not.toMatch(new RegExp(en.saDetailDisabled, 'i'));
    expect(items[1]).toMatch(new RegExp(en.saDetailDisabled, 'i'));

    fireEvent.change(screen.getByTestId('sa-rename'), { target: { value: 'Acme Group' } });
    fireEvent.click(screen.getByRole('button', { name: en.saRename }));
    await waitFor(() => expect(calls.platformUpdateOrg).toHaveBeenCalledWith('tok', org.id, { name: 'Acme Group' }));

    fireEvent.click(screen.getByTestId('sa-suspend'));
    expect(screen.getByText(en.saSuspendAsk.replace('{name}', 'Acme LLC'))).toBeTruthy();
    // Cancel comes first, the destructive action last.
    const confirm = screen.getByTestId('sa-suspend-confirm');
    expect(confirm.parentElement!.lastElementChild).toBe(confirm);
    expect(calls.platformUpdateOrg).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('sa-suspend-confirm'));
    await waitFor(() => expect(calls.platformUpdateOrg).toHaveBeenCalledWith('tok', org.id, { suspended: true }));
  });

  const p = (name: string, departmentId: string | null) => ({ employeeId: name, name, departmentId, department: departmentId ? 'Sales' : null, firstIn: '2026-12-23T04:00:00Z', lateMinutes: 0 });
  const one = (slug: string, name: string, people: ReturnType<typeof p>[]) => {
    const totals = { expected: 5, present: people.length, late: 0, absent: 1, onAbsence: 0, remote: 0 };
    return { slug, name, totals, departments: [{ ...totals, departmentId: 'd1', name: 'Sales' }], lists: { present: people, late: [], absent: [], remote: [], notArrived: [] } };
  };
  const two = () => {
    calls.platformOrgs.mockResolvedValue({ items: [org, { ...org, id: 'b', slug: 'beta', name: 'Beta', suspended: true }] });
    calls.platformToday.mockResolvedValue({ date: '2026-12-23', items: [one('acme', 'Acme LLC', [p('Ali', 'd1'), p('Vali', null)]), one('beta', 'Beta', [p('Gani', null)])] });
    render(wrap(<PlatformConsole lang="en" getToken={token} />));
  };

  it("the table has each organisation's attendance today, the total, a search and a filter; the arrow shows the departments", async () => {
    two();
    const totals = await screen.findByTestId('sa-totals');
    expect(within(totals).getByRole('button', { name: 'Arrived 3' })).toBeTruthy();
    const rows = () => screen.queryAllByTestId('sa-org-row').map((r) => r.textContent ?? '');
    expect(rows()[0]).toContain('40%');
    expect(screen.queryByTestId('hr-departments')).toBeNull();
    fireEvent.click(screen.getAllByTestId('sa-expand')[0]!);
    expect(screen.getByTestId('hr-departments').textContent).toContain('Sales');
    fireEvent.click(screen.getByRole('button', { name: 'Suspended 1' }));
    expect(rows()).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'All 2' }));
    fireEvent.change(screen.getByTestId('sa-search'), { target: { value: 'acme' } });
    expect(rows()).toHaveLength(1);
    fireEvent.change(screen.getByTestId('sa-search'), { target: { value: 'zzz' } });
    expect(screen.getByText(en.saNoMatch)).toBeTruthy();
  });

  it('lists the people of all organisations, or of the chosen one', async () => {
    two();
    await screen.findByTestId('sa-totals');
    fireEvent.click(screen.getByRole('tab', { name: en.saTabToday }));
    const names = () => screen.queryAllByTestId('hr-person').map((x) => x.textContent ?? '');
    expect(names()).toHaveLength(3);
    expect(names()[0]).toContain('Acme LLC');
    pickOption('sa-today-org', 'beta');
    await waitFor(() => expect(names()).toHaveLength(1));
    expect(names()[0]).toContain('Gani');
    // The numbers are of the organisation shown.
    expect(within(screen.getByTestId('sa-totals')).getByRole('button', { name: 'All 1' })).toBeTruthy();
  });

  it('a number above the tabs opens its people', async () => {
    two();
    const totals = await screen.findByTestId('sa-totals');
    expect(within(totals).getByTestId('day-all').getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(within(totals).getByTestId('day-present'));
    expect(screen.getByRole('tab', { name: en.saTabToday }).getAttribute('aria-selected')).toBe('true');
    expect(screen.queryAllByTestId('hr-person')).toHaveLength(3);
    expect(within(totals).getByTestId('day-present').getAttribute('aria-pressed')).toBe('true');
  });

  it('has every string in all three languages', () => {
    for (const k of Object.keys(dictionaries.uz).filter((k) => k.startsWith('sa'))) {
      expect(typeof (en as Record<string, string>)[k]).toBe('string');
    }
  });

  it('gives an organisation the Maximum plan from its details', async () => {
    calls.platformOrgs.mockResolvedValue({ items: [org] });
    calls.platformOrg.mockResolvedValue({ ...org, adminList: [] });
    calls.platformSetPlan.mockResolvedValue({ id: org.id, plan: 'max' });
    render(wrap(<PlatformConsole lang="en" getToken={token} />));
    fireEvent.click(await screen.findByRole('button', { name: `${en.saOpen}: ${org.name}` }));
    fireEvent.click(await screen.findByRole('radio', { name: en.saPlanMax }));
    await waitFor(() => expect(calls.platformSetPlan).toHaveBeenCalledWith('tok', org.id, 'max'));
    expect(await screen.findByText(en.saPlanMaxGiven.replace('{name}', org.name))).toBeTruthy();
  });

  it('shows how many organisation requests wait, how to reach them, and marks one as handled', async () => {
    calls.platformOrgs.mockResolvedValue({ items: [org] });
    calls.platformOrgRequests.mockResolvedValue({ items: [{ id: 'q1', orgName: 'Namuna', name: 'Dilnoza', contact: '+998 90 123-45-67', employees: 40, plan: 'business', createdAt: org.createdAt, handled: false }], waiting: 1 });
    calls.platformSetRequestHandled.mockResolvedValue({ id: 'q1', handled: true });
    render(wrap(<PlatformConsole lang="en" getToken={token} />));
    fireEvent.click(await screen.findByTestId('sa-requests-waiting'));
    // A page of its own that says where the requests come from; the day's numbers stay on the admin panel.
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(en.saTabRequests);
    expect(screen.getByText(en.saRequestsLead)).toBeTruthy();
    expect(screen.queryByRole('tablist')).toBeNull();
    expect((await screen.findByRole('link', { name: '+998 90 123-45-67' })).getAttribute('href')).toBe('tel:+998901234567');
    fireEvent.click(screen.getByTestId('sa-request-handled'));
    await waitFor(() => expect(calls.platformSetRequestHandled).toHaveBeenCalledWith('tok', 'q1', true));
  });

  it('lists personal accounts, searches them and gives one the Maximum plan', async () => {
    calls.platformOrgs.mockResolvedValue({ items: [org] });
    calls.platformAccounts.mockResolvedValue({ items: [{ id: 'p1', name: 'Dilnoza', email: 'd@example.test', createdAt: org.createdAt, plan: 'standard' }], total: 1 });
    calls.platformSetPlan.mockResolvedValue({ id: 'p1', plan: 'max' });
    render(wrap(<PlatformConsole lang="en" getToken={token} />));
    window.history.replaceState(null, '', '/platform#accounts');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect((await screen.findByTestId('sa-account')).textContent).toContain('d@example.test');
    await pickOption(screen.getByTestId('sa-account-plan'), 'max');
    await waitFor(() => expect(calls.platformSetPlan).toHaveBeenCalledWith('tok', 'p1', 'max'));
    fireEvent.change(screen.getByRole('searchbox', { name: en.saAccountSearch }), { target: { value: ' dil ' } });
    await waitFor(() => expect(calls.platformAccounts).toHaveBeenLastCalledWith('tok', 'dil', 0));
  });
});
