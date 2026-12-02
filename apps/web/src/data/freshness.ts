import { QueryClient } from '@tanstack/react-query';
import { ApiError } from '../api';

// One place that says how fresh each kind of data stays (decisions 67-69, 2026-12-02). A screen picks a class instead of
// inventing its own timers. Intervals run only for a visible tab (refetchIntervalInBackground is off) and the data is also
// reloaded when the tab comes back to the front or the network returns. After an action, call
// `queryClient.invalidateQueries({ queryKey })` and the same key reloads at once.

export const FRESH = {
  /** Someone is waiting for the answer (waiting room, join requests): every 3 s. */
  live: { staleTime: 0, refetchInterval: 3_000 },
  /** What the person looks at all day (home meetings, trial): every 30 s. */
  active: { staleTime: 15_000, refetchInterval: 30_000 },
  /** Admin lists (users, invitations): every 60 s. */
  admin: { staleTime: 30_000, refetchInterval: 60_000 },
  /** Settings that rarely change (profile, policies, plan): reloaded when the tab returns and the data is older than 5 min. */
  quiet: { staleTime: 5 * 60_000, refetchInterval: false as const },
} as const;

/** Query keys. `scope` is the signed-in user id, so a different account never sees the previous account's cache. */
export const keys = {
  meetings: (scope: string) => ['meetings', scope] as const,
  trial: (scope: string) => ['trial', scope] as const,
  settings: (scope: string) => ['settings', scope] as const,
  onboarding: (scope: string) => ['onboarding', scope] as const,
  invitations: (scope: string) => ['admin', 'invitations', scope] as const,
};

/** Answers that retrying cannot change: the person lost access or the thing is gone. */
export function retryable(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiError && [400, 401, 402, 403, 404, 409, 410, 422].includes(error.status)) return false;
  return failureCount < 3;
}

export const retryDelay = (attempt: number): number => Math.min(1_000 * 2 ** attempt, 8_000);

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        refetchOnWindowFocus: true,
        refetchOnReconnect: true,
        refetchIntervalInBackground: false,
        gcTime: 10 * 60_000,
        retry: retryable,
        retryDelay,
      },
    },
  });
}
