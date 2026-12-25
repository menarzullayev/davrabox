// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { managedOrg, onOrgScreens, setManagedOrg } from '../platform/manage';
import { OrgBar, OrgGate, OrgName } from './OrgBar';
import { PlatformOwner } from './platform-owner';

const own = { orgId: 'o1', slug: 'home', name: 'Home LLC', role: 'org_admin', disabled: false, active: true };

function show(owner: boolean, mine: object = own, ownPage = false) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(['orgs'], [mine]);
  qc.setQueryData(['platform', 'orgs'], [{ id: 'a', slug: 'acme', name: 'Acme LLC', suspended: false }, { id: 'b', slug: 'closed', name: 'Closed LLC', suspended: true }]);
  return render(
    <PlatformOwner.Provider value={owner}>
      <QueryClientProvider client={qc}>
        <OrgName />
        <OrgBar lang="en" />
        <OrgGate lang="en" own={ownPage}><p data-testid="page" /></OrgGate>
      </QueryClientProvider>
    </PlatformOwner.Provider>,
  );
}

afterEach(() => {
  cleanup();
  history.replaceState({}, '', '/hr');
  setManagedOrg(null);
  history.replaceState({}, '', '/');
});

describe('whose HR and administration is shown', () => {
  it("an organisation's administrator sees its name and no choice of organisations", () => {
    show(false);
    expect(screen.getAllByTestId('org-name')[0]!.textContent).toBe('Home LLC');
    expect(screen.queryByTestId('org-bar')).toBeNull();
  });

  it('the platform administrator gets the way back to the table of organisations, and no picker', () => {
    setManagedOrg({ slug: 'acme', name: 'Acme LLC' });
    history.replaceState({}, '', '/hr');
    show(true);
    expect(screen.getByTestId('org-bar').textContent).toContain('Acme LLC');
    expect(screen.getByTestId('org-bar-back').getAttribute('href')).toBe('/platform');
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.getAllByTestId('org-name')).toHaveLength(1); // not named a second time in the side panel
  });

  it('with no organisation open they choose one instead of the page; a personal account is not an organisation', async () => {
    history.replaceState({}, '', '/hr');
    show(true, { ...own, kind: 'personal' });
    expect(location.pathname).toBe('/hr'); // still where they wanted to go
    expect(screen.queryByTestId('page')).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Acme LLC' }));
    expect(managedOrg()).toEqual({ slug: 'acme', name: 'Acme LLC' });
    expect(screen.queryByRole('button', { name: 'Closed LLC' })).toBeNull();
    expect(screen.queryByTestId('org-bar')).toBeNull();
  });

  it("a platform administrator who works somewhere as an employee gets their own pages, not the choice", () => {
    history.replaceState({}, '', '/hr/checkin');
    show(true, { ...own, role: 'member' }, true);
    expect(screen.getByTestId('page')).toBeTruthy();
    expect(screen.queryByTestId('org-chooser')).toBeNull();
  });

  it('the opened organisation is named, and in force on the HR and administration screens only', () => {
    setManagedOrg({ slug: 'acme', name: 'Acme LLC' });
    expect(managedOrg()).toBeNull(); // on "/"
    for (const p of ['/hr', '/hr/people', '/admin/audit']) expect(onOrgScreens(p)).toBe(true);
    for (const p of ['/', '/meetings', '/platform', '/hrx']) expect(onOrgScreens(p)).toBe(false);
    history.replaceState({}, '', '/hr/people');
    show(true);
    expect(screen.getByTestId('org-name').textContent).toBe('Acme LLC');
  });
});
