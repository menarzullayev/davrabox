// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { managedOrg, onOrgScreens, setManagedOrg } from '../platform/manage';
import { optionValues } from '../ui/testing';
import { OrgBar, OrgName } from './OrgBar';
import { PlatformOwner } from './platform-owner';

const own = { orgId: 'o1', slug: 'home', name: 'Home LLC', role: 'org_admin', disabled: false, active: true };
const ORGS = [own, { slug: 'acme', name: 'Acme LLC' }];

function show(owner: boolean) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(['orgs'], [own]);
  if (owner) qc.setQueryData(['platform', 'orgs'], ORGS);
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

  it('the platform administrator chooses among all of them', () => {
    show(true);
    const pick = screen.getByTestId('org-bar-select');
    expect(pick.textContent).toContain('Home LLC');
    expect(optionValues(pick)).toEqual(['*', 'home', 'acme']);
  });

  it('the opened organisation is named, and in force on the HR and administration screens only', () => {
    setManagedOrg({ slug: 'acme', name: 'Acme LLC' });
    expect(managedOrg()).toBeNull(); // on "/"
    for (const p of ['/hr', '/hr/people', '/admin/audit']) expect(onOrgScreens(p)).toBe(true);
    for (const p of ['/', '/meetings', '/platform', '/hrx']) expect(onOrgScreens(p)).toBe(false);
    history.replaceState({}, '', '/hr/people');
    show(true);
    expect(screen.getByTestId('org-name').textContent).toBe('Acme LLC');
    expect(screen.getByTestId('org-bar-select').textContent).toContain('Acme LLC');
  });
});
