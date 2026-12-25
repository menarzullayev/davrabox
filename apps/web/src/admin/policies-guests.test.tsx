// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { keys } from '../data/freshness';
import { Policies } from './Policies';
import { AdminCtx } from './ui';

it('saved rules make the settings the meeting forms read old, so guests are offered at once', async () => {
  const policy = { requirePasscode: false, waitingRoomDefault: true, requireTotp: false, guestPolicy: 'off', defaultStyle: 'aurora', defaultDensity: 'comfortable', allowedStyles: null, maxParticipants: 50 };
  const client = { getPolicies: async () => policy, putPolicies: async (p: object) => ({ ...policy, ...p }) };
  const qc = new QueryClient();
  qc.setQueryData(keys.settings('u1'), { guestPolicy: 'off' });
  render(
    <QueryClientProvider client={qc}>
      <AdminCtx.Provider value={{ client, lang: 'en', report: () => 'admErrGeneric', me: undefined } as never}>
        <Policies part="security" />
      </AdminCtx.Provider>
    </QueryClientProvider>,
  );
  const box = (await screen.findAllByRole('checkbox'))[0]!;
  fireEvent.click(box);
  expect(qc.getQueryState(keys.settings('u1'))?.isInvalidated).toBe(false);
  fireEvent.submit(box.closest('form')!);
  await waitFor(() => expect(qc.getQueryState(keys.settings('u1'))?.isInvalidated).toBe(true));
});
