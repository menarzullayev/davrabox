// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../i18n';

const calls = vi.hoisted(() => ({ myInvitations: vi.fn(), answerInvitation: vi.fn() }));
vi.mock('../api', async (real) => ({ ...(await real<object>()), api: calls }));
vi.mock('../auth', () => ({ freshToken: async () => 'tok' }));
import MyInvitations from './MyInvitations';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const show = (items: object[]) => {
  calls.myInvitations.mockResolvedValueOnce({ items }).mockResolvedValue({ items: [] });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MyInvitations lang="en" />
    </QueryClientProvider>,
  );
};
const inv = { id: 'i1', orgName: 'Acme', expiresAt: '2027-01-01T00:00:00Z', needsEmail: false };

describe('invitations on the home screen', () => {
  it('names the organisation; declining asks once more, then it is gone', async () => {
    calls.answerInvitation.mockResolvedValue({ ok: true });
    show([inv]);
    expect(await screen.findByText(t('en', 'inTitle').replace('{org}', 'Acme'))).toBeTruthy();
    fireEvent.click(screen.getByTestId('inv-decline'));
    expect(calls.answerInvitation).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('inv-decline-yes'));
    await waitFor(() => expect(screen.queryByTestId('my-invitations')).toBeNull());
    expect(calls.answerInvitation).toHaveBeenCalledWith('tok', 'i1', 'decline');
  });
  it('an address that is not verified cannot accept yet', async () => {
    show([{ ...inv, needsEmail: true }]);
    expect(await screen.findByText(t('en', 'lnJoNotVerified'))).toBeTruthy();
    expect(screen.queryByTestId('inv-accept')).toBeNull();
  });
});
