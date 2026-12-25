// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { getDisplay } from '../profile/display';
import { useMyProfile } from './useMyProfile';

const server = vi.hoisted(() => ({ profile: vi.fn(), saveProfile: vi.fn() }));
vi.mock('../auth', () => ({ freshToken: async () => 'tok' }));
vi.mock('../api', async (real) => ({ ...(await real<object>()), api: server }));

it('one request for every page; a new picture and a saved format stay when the home screen comes back', async () => {
  const me = { avatarUrl: '/a/old', timeZone: null, dateFormat: null, timeFormat: null };
  server.profile.mockResolvedValue(me);
  server.saveProfile.mockResolvedValue({ ...me, dateFormat: 'ymd' });
  const qc = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  const first = renderHook(() => useMyProfile('u1', true), { wrapper });
  await waitFor(() => expect(first.result.current.avatarUrl).toBe('/a/old'));
  await act(async () => void (await first.result.current.profileApi.save({} as never)));
  act(() => first.result.current.onAvatarChange('/a/new'));
  await waitFor(() => expect(first.result.current.avatarUrl).toBe('/a/new'));
  expect(qc.getQueryData(['photo', 'u1'])).toMatchObject({ avatarUrl: '/a/new' }); // what the admin panel's header reads
  first.unmount();
  const again = renderHook(() => useMyProfile('u1', true), { wrapper });
  expect(again.result.current.avatarUrl).toBe('/a/new'); // at once, no initials first
  expect(getDisplay().dateFormat).toBe('ymd');
  expect(server.profile).toHaveBeenCalledTimes(1);
});
