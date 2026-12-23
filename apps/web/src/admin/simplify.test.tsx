// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { AdminClient } from './client';
import { GROUPS } from './AdminApp';
import { OPEN_INVITE } from './helpers';
import { Overview } from './Overview';
import { AdminCtx } from './ui';

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

const OVERVIEW = { org: { name: 'Namuna MChJ', slug: 'namuna' }, users: 8, seatsLimit: 25, meetingsLast30d: 42, liveMeetings: 2, pendingInvitations: 0, kmsStatus: null, failedWebhooks7d: 0 };

function renderOverview() {
  const client = { overview: async () => OVERVIEW } as unknown as AdminClient;
  return render(
    <AdminCtx.Provider value={{ client, lang: 'uz', report: () => 'admErrGeneric', me: undefined } as never}>
      <Overview />
    </AdminCtx.Provider>,
  );
}

describe('admin, simpler for a manager (2026-12-09)', () => {
  it('the overview names the organization without its technical slug', async () => {
    renderOverview();
    await waitFor(() => expect(screen.getByTestId('ov-org').textContent).toContain('Namuna MChJ'));
    expect(screen.getByTestId('ov-org').textContent).not.toContain('namuna');
  });

  it('the overview offers the everyday jobs as buttons; "Invite" opens the invite dialog on the users page', async () => {
    renderOverview();
    const invite = await screen.findByTestId('ov-invite');
    expect(invite.getAttribute('href')).toBe('/hr/people');
    invite.click();
    expect(sessionStorage.getItem(OPEN_INVITE)).toBe('1');
    expect(screen.getByTestId('ov-actions').querySelectorAll('a')).toHaveLength(4);
  });

  it('keys and connected systems wait in the last menu group', () => {
    expect([...GROUPS[GROUPS.length - 1]!.sections]).toEqual(['integrations', 'encryption', 'assistant']);
    expect([...GROUPS[0]!.sections]).toEqual(['overview', 'settings', 'audit']);
  });
});
