// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { managedOrg, onOrgScreens, setManagedOrg } from '../platform/manage';
import { OrgBar, OrgName } from './OrgBar';
import { PlatformOwner } from './platform-owner';

const own = { orgId: 'o1', slug: 'home', name: 'Home LLC', role: 'org_admin', disabled: false, active: true };

function show(owner: boolean, mine: object = own) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(['orgs'], [mine]);
  return render(
    <PlatformOwner.Provider value={owner}>
      <QueryClientProvider client={qc}>
        <OrgName />
        <OrgBar lang="en" />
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

  it('with no organisation open they are taken to the table; a personal account is not an organisation', () => {
    history.replaceState({}, '', '/hr');
    show(true, { ...own, kind: 'personal' });
    expect(location.pathname).toBe('/platform');
    expect(screen.queryByTestId('org-bar')).toBeNull();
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
